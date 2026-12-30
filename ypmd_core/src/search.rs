//! Parallel full-text search, regex search, line search, and tag aggregation (mirrors `core/search`).

use crate::notefs::Root;
use crate::render;
use crate::{
    CoreError, CoreResult, DocLineHit, SearchHit, SearchQuery, SearchResponse, TagCount, TextMark,
};
use rayon::prelude::*;
use regex::{Regex, RegexBuilder};
use std::collections::HashMap;
use std::time::Instant;

const DEFAULT_MAX_RESULTS: usize = 200;

fn build_regex(pattern: &str, is_regex: bool, case_sensitive: bool) -> CoreResult<Regex> {
    let compiled = if is_regex {
        pattern.to_string()
    } else {
        regex::escape(pattern)
    };
    RegexBuilder::new(&compiled)
        .case_insensitive(!case_sensitive)
        .build()
        .map_err(|e| CoreError::InvalidRegex(e.to_string()))
}

fn find_marks(text: &str, regexes: &[Regex]) -> Vec<TextMark> {
    let mut raw: Vec<(usize, usize)> = Vec::new();
    for re in regexes {
        for m in re.find_iter(text) {
            if m.start() < m.end() {
                raw.push((m.start(), m.end()));
            }
        }
    }
    raw.sort_by_key(|&(s, e)| (s, e));
    // Merge overlapping intervals and convert byte offsets to char offsets (JS-friendly)
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for (s, e) in raw {
        if let Some(last) = merged.last_mut() {
            if s <= last.1 {
                last.1 = last.1.max(e);
                continue;
            }
        }
        merged.push((s, e));
    }
    merged
        .into_iter()
        .map(|(s, e)| TextMark {
            start: text[..s].encode_utf16().count(),
            end: text[..e].encode_utf16().count(),
        })
        .collect()
}

fn make_snippet(line: &str, marks: &[TextMark]) -> (String, Vec<TextMark>) {
    const MAX_LEN: usize = 120;
    let total_u16 = line.encode_utf16().count();
    if total_u16 <= MAX_LEN {
        return (line.to_string(), marks.to_vec());
    }
    let first_start = marks.first().map(|m| m.start).unwrap_or(0);
    let win_start_u16 = first_start.saturating_sub(36);
    let chars: Vec<char> = line.chars().collect();
    let mut u16_pos = 0usize;
    let mut start_ci = 0usize;
    for (ci, ch) in chars.iter().enumerate() {
        if u16_pos >= win_start_u16 {
            start_ci = ci;
            break;
        }
        u16_pos += ch.len_utf16();
    }
    let prefix = if start_ci > 0 { "…" } else { "" };
    let prefix_u16 = prefix.encode_utf16().count();
    let mut cur_u16 = 0usize;
    let mut end_ci = start_ci;
    while end_ci < chars.len() {
        let w = chars[end_ci].len_utf16();
        if cur_u16 + w > MAX_LEN {
            break;
        }
        cur_u16 += w;
        end_ci += 1;
    }
    let suffix = if end_ci < chars.len() { "…" } else { "" };
    let body: String = chars[start_ci..end_ci].iter().collect();
    let actual_start_u16 = chars[..start_ci].iter().map(|c| c.len_utf16()).sum::<usize>();
    let body_u16 = body.encode_utf16().count();
    let shifted_marks: Vec<TextMark> = marks
        .iter()
        .filter_map(|m| {
            if m.end <= actual_start_u16 || m.start >= actual_start_u16 + body_u16 {
                return None;
            }
            let s = m.start.saturating_sub(actual_start_u16) + prefix_u16;
            let e = (m.end.min(actual_start_u16 + body_u16)).saturating_sub(actual_start_u16)
                + prefix_u16;
            Some(TextMark { start: s, end: e })
        })
        .collect();
    (format!("{prefix}{body}{suffix}"), shifted_marks)
}

/// Perform parallel search across all markdown documents in `root`.
pub fn search(root: &Root, query: &SearchQuery) -> CoreResult<SearchResponse> {
    let start = Instant::now();
    let doc_paths = root.all_doc_paths();
    let total_docs = doc_paths.len();
    let max_results = query.max_results.unwrap_or(DEFAULT_MAX_RESULTS).max(1);

    let trimmed = query.text.trim();
    let tag_filter = query
        .tag
        .as_deref()
        .map(|t| t.trim().trim_start_matches('#').to_lowercase())
        .filter(|t| !t.is_empty());

    let regexes: Vec<Regex> = if trimmed.is_empty() {
        Vec::new()
    } else if query.regex {
        vec![build_regex(trimmed, true, query.case_sensitive)?]
    } else {
        let mut rxs = Vec::new();
        for tok in trimmed.split_whitespace() {
            rxs.push(build_regex(tok, false, query.case_sensitive)?);
        }
        rxs
    };

    if regexes.is_empty() && tag_filter.is_none() {
        return Ok(SearchResponse {
            hits: Vec::new(),
            total_docs,
            scan_ms: start.elapsed().as_secs_f64() * 1000.0,
            truncated: false,
        });
    }

    let mut hits: Vec<SearchHit> = doc_paths
        .par_iter()
        .filter_map(|rel| {
            let text = root.read_doc_raw(rel).ok()?;
            if let Some(ref want_tag) = tag_filter {
                let doc_tags = render::extract_tags(&text);
                if !doc_tags.iter().any(|t| t.to_lowercase() == *want_tag) {
                    return None;
                }
            }
            let name = rel.rsplit('/').next().unwrap_or(rel).to_string();

            if regexes.is_empty() {
                // Tag-only search
                return Some(SearchHit {
                    path: rel.clone(),
                    name,
                    title_match: false,
                    path_marks: Vec::new(),
                    line: 0,
                    snippet: format!("#{}", tag_filter.as_deref().unwrap_or("")),
                    marks: Vec::new(),
                    match_count: 1,
                });
            }

            let title_match = regexes.iter().all(|re| re.is_match(rel));
            let path_marks = find_marks(rel, &regexes);

            if query.title_only {
                if !title_match {
                    return None;
                }
                return Some(SearchHit {
                    path: rel.clone(),
                    name,
                    title_match: true,
                    path_marks,
                    line: 0,
                    snippet: String::new(),
                    marks: Vec::new(),
                    match_count: 1,
                });
            }

            // Ensure every token matches somewhere in the document (path or body)
            if !regexes
                .iter()
                .all(|re| re.is_match(rel) || re.is_match(&text))
            {
                return None;
            }

            let mut best_line = 0usize;
            let mut best_snippet = String::new();
            let mut best_marks = Vec::new();
            let mut match_count = 0usize;

            for (idx, line) in text.split('\n').enumerate() {
                let clean = line.trim_end_matches('\r');
                if regexes.iter().any(|re| re.is_match(clean)) {
                    let marks = find_marks(clean, &regexes);
                    match_count += marks.len().max(1);
                    if best_snippet.is_empty() {
                        let (snip, sm) = make_snippet(clean, &marks);
                        best_line = idx;
                        best_snippet = snip;
                        best_marks = sm;
                    }
                }
            }

            Some(SearchHit {
                path: rel.clone(),
                name,
                title_match,
                path_marks,
                line: best_line,
                snippet: best_snippet,
                marks: best_marks,
                match_count: match_count.max(1),
            })
        })
        .collect();

    hits.sort_by(|a, b| {
        b.title_match
            .cmp(&a.title_match)
            .then_with(|| b.match_count.cmp(&a.match_count))
            .then_with(|| a.path.cmp(&b.path))
    });

    let truncated = hits.len() > max_results;
    hits.truncate(max_results);

    Ok(SearchResponse {
        hits,
        total_docs,
        scan_ms: start.elapsed().as_secs_f64() * 1000.0,
        truncated,
    })
}

/// Find matching lines inside a single document text.
pub fn doc_lines(
    text: &str,
    query: &str,
    is_regex: bool,
    case_sensitive: bool,
) -> CoreResult<Vec<DocLineHit>> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let regexes = if is_regex {
        vec![build_regex(trimmed, true, case_sensitive)?]
    } else {
        let mut rxs = Vec::new();
        for tok in trimmed.split_whitespace() {
            rxs.push(build_regex(tok, false, case_sensitive)?);
        }
        rxs
    };
    let mut out = Vec::new();
    for (idx, line) in text.split('\n').enumerate() {
        let clean = line.trim_end_matches('\r');
        if regexes.iter().any(|re| re.is_match(clean)) {
            let marks = find_marks(clean, &regexes);
            out.push(DocLineHit {
                line: idx,
                text: clean.to_string(),
                marks,
            });
            if out.len() >= 500 {
                break;
            }
        }
    }
    Ok(out)
}

/// Aggregate tag counts across all documents in `root`.
pub fn tags(root: &Root) -> Vec<TagCount> {
    let doc_paths = root.all_doc_paths();
    let per_doc: Vec<Vec<String>> = doc_paths
        .par_iter()
        .filter_map(|rel| {
            let text = root.read_doc_raw(rel).ok()?;
            Some(render::extract_tags(&text))
        })
        .collect();

    let mut counts: HashMap<String, (String, usize)> = HashMap::new();
    for list in per_doc {
        for tag in list {
            let key = tag.to_lowercase();
            let entry = counts.entry(key).or_insert_with(|| (tag, 0));
            entry.1 += 1;
        }
    }
    let mut result: Vec<TagCount> = counts
        .into_values()
        .map(|(name, count)| TagCount { name, count })
        .collect();
    result.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
    result
}
