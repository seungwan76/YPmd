//! Automatic link rewriting (`relink`), backlinks, move/rename planning, and rollback.
//! Mirrors `core/notefs/relink.go`, `move.go`, and `doclink.go`.

use crate::assets;
use crate::notefs::{names, write_atomic, Root};
use crate::render;
use crate::{
    Backlink, CoreError, CoreResult, LinkItem, MovePlan, MoveResult, RelinkEntry, RenamePlan,
};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::sync::OnceLock;

/// Matches inline Markdown links/images: `![alt](dest)` or `[text](dest)` (including optional title).
fn link_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(!?\[[^\]]*\])\((<[^>]+>|[^)\s]+)([^)]*)\)"#).unwrap()
    })
}

fn split_fragment_query(dest: &str) -> (&str, &str) {
    let idx = dest
        .find(['#', '?'])
        .unwrap_or(dest.len());
    (&dest[..idx], &dest[idx..])
}

/// Rewrite relative destinations inside `text` according to `map_fn(old_doc_rel, target_rel) -> Option<new_target_rel>`.
fn rewrite_links_in_text<F>(
    text: &str,
    old_doc_rel: &str,
    new_doc_rel: &str,
    mut map_target: F,
) -> (String, usize)
where
    F: FnMut(&str) -> Option<String>,
{
    let new_dir = names::parent_rel(new_doc_rel);
    let mut count = 0usize;

    // Avoid rewriting inside fenced code blocks
    let re = link_regex();
    let mut fence: Option<char> = None;
    let mut out = String::with_capacity(text.len());

    for chunk in text.split_inclusive('\n') {
        let line = chunk.trim_end_matches(&['\r', '\n'][..]);
        let eol = &chunk[line.len()..];
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") {
            fence = if fence == Some('`') { None } else if fence.is_none() { Some('`') } else { fence };
            out.push_str(chunk);
            continue;
        } else if trimmed.starts_with("~~~") {
            fence = if fence == Some('~') { None } else if fence.is_none() { Some('~') } else { fence };
            out.push_str(chunk);
            continue;
        }
        if fence.is_some() {
            out.push_str(chunk);
            continue;
        }

        let replaced = re.replace_all(line, |caps: &regex::Captures<'_>| {
            let label = &caps[1];
            let raw_dest = &caps[2];
            let tail = &caps[3];
            let (wrapped, inner_dest) = if raw_dest.starts_with('<') && raw_dest.ends_with('>') {
                (true, &raw_dest[1..raw_dest.len() - 1])
            } else {
                (false, raw_dest)
            };
            let (path_part, suffix) = split_fragment_query(inner_dest);
            let Some(resolved) = assets::resolve_src(old_doc_rel, path_part) else {
                return caps[0].to_string();
            };
            let target_rel = map_target(&resolved).unwrap_or_else(|| resolved.clone());
            let desired_path = assets::relative_link(new_dir, &target_rel);
            let old_norm = assets::decode_link_path(path_part);
            let old_rel_from_new = assets::relative_link(new_dir, &resolved);
            // Only rewrite when the link target moved or the containing doc moved
            if target_rel == resolved && old_doc_rel == new_doc_rel {
                return caps[0].to_string();
            }
            if desired_path == old_norm && old_rel_from_new == desired_path {
                return caps[0].to_string();
            }
            let encoded = assets::escape_link_path(&desired_path);
            let new_dest = if wrapped {
                format!("<{encoded}{suffix}>")
            } else {
                format!("{encoded}{suffix}")
            };
            count += 1;
            format!("{label}({new_dest}{tail})")
        });
        out.push_str(&replaced);
        out.push_str(eol);
    }

    (out, count)
}

fn digest_plan(src: &str, new_path: &str, relinks: &[(String, String, usize)]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(src.as_bytes());
    hasher.update(b"\0");
    hasher.update(new_path.as_bytes());
    for (p, text, _) in relinks {
        hasher.update(b"\0");
        hasher.update(p.as_bytes());
        hasher.update(b"\0");
        hasher.update(Sha256::digest(text.as_bytes()));
    }
    hex::encode(hasher.finalize())
}

fn remap_prefix(rel: &str, old_path: &str, new_path: &str, is_dir: bool) -> String {
    if is_dir {
        if rel == old_path {
            new_path.to_string()
        } else if names::within(rel, old_path) {
            format!("{}{}", new_path, &rel[old_path.len()..])
        } else {
            rel.to_string()
        }
    } else if rel == old_path {
        new_path.to_string()
    } else {
        rel.to_string()
    }
}

pub(crate) struct PreparedRewrite {
    pub path: String,
    pub old_text: String,
    pub new_text: String,
    pub count: usize,
}

pub(crate) fn compute_rewrites(
    root: &Root,
    old_path: &str,
    new_path: &str,
    is_dir: bool,
) -> CoreResult<Vec<PreparedRewrite>> {
    let mut rewrites = Vec::new();
    for doc_rel in root.all_doc_paths() {
        let old_text = match root.read_doc_raw(&doc_rel) {
            Ok(t) => t,
            Err(_) => continue,
        };
        let new_doc_rel = remap_prefix(&doc_rel, old_path, new_path, is_dir);
        let (new_text, count) = rewrite_links_in_text(&old_text, &doc_rel, &new_doc_rel, |target| {
            let mapped = remap_prefix(target, old_path, new_path, is_dir);
            if mapped != target {
                Some(mapped)
            } else {
                None
            }
        });
        if count > 0 && new_text != old_text {
            rewrites.push(PreparedRewrite {
                path: doc_rel,
                old_text,
                new_text,
                count,
            });
        }
    }
    rewrites.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(rewrites)
}

pub fn plan_move(root: &Root, src_rel: &str, dest_dir_rel: &str) -> CoreResult<MovePlan> {
    let src = names::normalize_rel(src_rel)?;
    if src.is_empty() {
        return Err(CoreError::InvalidPath("노트 폴더 자체는 옮길 수 없습니다".into()));
    }
    let dest_dir = names::normalize_rel(dest_dir_rel)?;
    let abs_src = root.abs_checked(&src)?;
    if !abs_src.exists() {
        return Err(CoreError::NotFound(src));
    }
    let is_dir = abs_src.is_dir();
    let kind = if is_dir { "dir" } else { "doc" }.to_string();
    let name = names::base_name(&src);
    let new_path = names::join_rel(&dest_dir, name);
    if is_dir && names::within(&dest_dir, &src) {
        return Err(CoreError::InvalidPath(
            "폴더를 자기 자신이나 하위 폴더로 옮길 수 없습니다".into(),
        ));
    }
    if new_path != src {
        let abs_new = root.abs_checked(&new_path)?;
        if abs_new.exists() {
            return Err(CoreError::AlreadyExists(new_path));
        }
    }
    let rewrites = if new_path == src {
        Vec::new()
    } else {
        compute_rewrites(root, &src, &new_path, is_dir)?
    };
    let digest_input: Vec<(String, String, usize)> = rewrites
        .iter()
        .map(|r| (r.path.clone(), r.old_text.clone(), r.count))
        .collect();
    let digest = digest_plan(&src, &new_path, &digest_input);
    let total_links = rewrites.iter().map(|r| r.count).sum();
    let relinks = rewrites
        .into_iter()
        .map(|r| RelinkEntry {
            path: r.path,
            count: r.count,
        })
        .collect();

    Ok(MovePlan {
        src,
        dest_dir,
        new_path,
        kind,
        relinks,
        total_links,
        digest,
        kept_images: Vec::new(),
    })
}

pub fn plan_rename(root: &Root, src_rel: &str, new_name_raw: &str) -> CoreResult<RenamePlan> {
    let src = names::normalize_rel(src_rel)?;
    if src.is_empty() {
        return Err(CoreError::InvalidPath("노트 폴더 자체의 이름은 바꿀 수 없습니다".into()));
    }
    let abs_src = root.abs_checked(&src)?;
    if !abs_src.exists() {
        return Err(CoreError::NotFound(src));
    }
    let is_dir = abs_src.is_dir();
    let kind = if is_dir { "dir" } else { "doc" }.to_string();
    let new_name = if is_dir {
        names::folder_name(new_name_raw)?
    } else {
        names::doc_file_name(new_name_raw)?
    };
    let parent = names::parent_rel(&src);
    let new_path = names::join_rel(parent, &new_name);
    if new_path != src {
        let abs_new = root.abs_checked(&new_path)?;
        // Allow case-only rename on Windows
        if abs_new.exists() && new_path.to_lowercase() != src.to_lowercase() {
            return Err(CoreError::AlreadyExists(new_path));
        }
    }
    let rewrites = if new_path == src {
        Vec::new()
    } else {
        compute_rewrites(root, &src, &new_path, is_dir)?
    };
    let digest_input: Vec<(String, String, usize)> = rewrites
        .iter()
        .map(|r| (r.path.clone(), r.old_text.clone(), r.count))
        .collect();
    let digest = digest_plan(&src, &new_path, &digest_input);
    let total_links = rewrites.iter().map(|r| r.count).sum();
    let relinks = rewrites
        .into_iter()
        .map(|r| RelinkEntry {
            path: r.path,
            count: r.count,
        })
        .collect();

    Ok(RenamePlan {
        src,
        new_name,
        new_path,
        kind,
        relinks,
        total_links,
        digest,
    })
}

/// Apply move or rename with digest verification and rollback on failure.
pub fn execute_move_or_rename(
    root: &Root,
    src_rel: &str,
    new_path_rel: &str,
    expected_digest: Option<&str>,
) -> CoreResult<MoveResult> {
    let src = names::normalize_rel(src_rel)?;
    let new_path = names::normalize_rel(new_path_rel)?;
    let abs_src = root.abs_checked(&src)?;
    if !abs_src.exists() {
        return Err(CoreError::NotFound(src));
    }
    let is_dir = abs_src.is_dir();
    if src == new_path {
        return Ok(MoveResult {
            old_path: src,
            new_path,
            relinked_docs: 0,
            relinked_links: 0,
        });
    }
    let abs_new = root.abs_checked(&new_path)?;
    if abs_new.exists() && new_path.to_lowercase() != src.to_lowercase() {
        return Err(CoreError::AlreadyExists(new_path));
    }

    let rewrites = compute_rewrites(root, &src, &new_path, is_dir)?;
    if let Some(exp) = expected_digest {
        let digest_input: Vec<(String, String, usize)> = rewrites
            .iter()
            .map(|r| (r.path.clone(), r.old_text.clone(), r.count))
            .collect();
        let actual = digest_plan(&src, &new_path, &digest_input);
        if actual != exp {
            return Err(CoreError::PlanMismatch);
        }
    }

    if let Some(parent) = abs_new.parent() {
        fs::create_dir_all(parent)?;
    }

    // Rename file/folder first (handle case-only rename on Windows via temp hop)
    let temp_hop = if src.to_lowercase() == new_path.to_lowercase() {
        let hop_name = format!(".ypmd_tmp_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0));
        let hop = abs_src.with_file_name(hop_name);
        fs::rename(&abs_src, &hop)?;
        fs::rename(&hop, &abs_new)?;
        true
    } else {
        fs::rename(&abs_src, &abs_new)?;
        false
    };

    // Apply link rewrites with rollback list
    let mut applied: Vec<(std::path::PathBuf, String)> = Vec::new();
    let mut total_links = 0usize;
    for rw in &rewrites {
        let target_rel = remap_prefix(&rw.path, &src, &new_path, is_dir);
        let target_abs = match root.abs_checked(&target_rel) {
            Ok(p) => p,
            Err(e) => {
                rollback(&applied, &abs_new, &abs_src, temp_hop);
                return Err(e);
            }
        };
        if let Err(e) = write_atomic(&target_abs, rw.new_text.as_bytes()) {
            rollback(&applied, &abs_new, &abs_src, temp_hop);
            return Err(e);
        }
        applied.push((target_abs, rw.old_text.clone()));
        total_links += rw.count;
    }

    Ok(MoveResult {
        old_path: src,
        new_path,
        relinked_docs: applied.len(),
        relinked_links: total_links,
    })
}

fn rollback(
    applied: &[(std::path::PathBuf, String)],
    abs_new: &std::path::Path,
    abs_src: &std::path::Path,
    case_only: bool,
) {
    for (p, old_text) in applied.iter().rev() {
        let _ = write_atomic(p, old_text.as_bytes());
    }
    if case_only {
        let hop = abs_new.with_file_name(format!(".ypmd_rb_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        if fs::rename(abs_new, &hop).is_ok() {
            let _ = fs::rename(&hop, abs_src);
        }
    } else {
        let _ = fs::rename(abs_new, abs_src);
    }
}

/// Find all documents containing Markdown links pointing to `target_rel`.
pub fn backlinks(root: &Root, target_rel: &str) -> Vec<Backlink> {
    let Ok(target) = names::normalize_rel(target_rel) else {
        return Vec::new();
    };
    let mut results = Vec::new();
    for doc_rel in root.all_doc_paths() {
        let Ok(text) = root.read_doc_raw(&doc_rel) else {
            continue;
        };
        let mut matched_lines = Vec::new();
        for (line_idx, line) in text.split('\n').enumerate() {
            let clean = line.trim_end_matches('\r');
            for caps in link_regex().captures_iter(clean) {
                if caps[1].starts_with('!') {
                    continue; // Skip images
                }
                let raw = caps[2].trim_matches(|c| c == '<' || c == '>');
                if let Some(resolved) = assets::resolve_src(&doc_rel, raw) {
                    if resolved == target || resolved.to_lowercase() == target.to_lowercase() {
                        matched_lines.push((line_idx, clean.trim().to_string()));
                        break;
                    }
                }
            }
        }
        if !matched_lines.is_empty() {
            let name = names::base_name(&doc_rel).to_string();
            for (line, snippet) in matched_lines {
                results.push(Backlink {
                    path: doc_rel.clone(),
                    name: name.clone(),
                    line,
                    snippet: snippet.chars().take(120).collect(),
                });
            }
        }
    }
    results.sort_by(|a, b| a.path.cmp(&b.path).then_with(|| a.line.cmp(&b.line)));
    results
}

/// List all linkable documents relative to `from_doc_rel`.
pub fn link_items(root: &Root, from_doc_rel: &str) -> Vec<LinkItem> {
    let from_dir = names::parent_rel(from_doc_rel);
    let mut items: Vec<LinkItem> = root
        .all_doc_paths()
        .into_iter()
        .map(|p| {
            let name = names::base_name(&p).to_string();
            let link = assets::escape_link_path(&assets::relative_link(from_dir, &p));
            LinkItem { path: p, name, link }
        })
        .collect();
    items.sort_by(|a, b| a.path.cmp(&b.path));
    items
}

/// Return Markdown link syntax pointing from `from_doc_rel` to `target_doc_rel`.
pub fn doc_link(from_doc_rel: &str, target_doc_rel: &str) -> String {
    let from_dir = names::parent_rel(from_doc_rel);
    let stem = names::base_name(target_doc_rel);
    let title = stem
        .strip_suffix(".md")
        .or_else(|| stem.strip_suffix(".MD"))
        .or_else(|| stem.strip_suffix(".markdown"))
        .unwrap_or(stem);
    let rel = assets::escape_link_path(&assets::relative_link(from_dir, target_doc_rel));
    let esc_title = title.replace('[', "\\[").replace(']', "\\]");
    format!("[{esc_title}]({rel})")
}

/// Check which images referenced inside `target_rel` are NOT used by any other document.
pub fn unused_images_for(root: &Root, target_rel: &str, is_dir: bool) -> Vec<String> {
    let mut target_images: HashMap<String, bool> = HashMap::new();
    let mut used_elsewhere: std::collections::HashSet<String> = std::collections::HashSet::new();

    for doc_rel in root.all_doc_paths() {
        let Ok(text) = root.read_doc_raw(&doc_rel) else {
            continue;
        };
        let is_target = if is_dir {
            names::within(&doc_rel, target_rel)
        } else {
            doc_rel == target_rel
        };
        for raw_img in render::extract_images(&text) {
            if let Some(resolved) = assets::resolve_src(&doc_rel, &raw_img) {
                if is_target {
                    target_images.insert(resolved, true);
                } else {
                    used_elsewhere.insert(resolved);
                }
            }
        }
    }

    let mut unused: Vec<String> = target_images
        .into_keys()
        .filter(|img| !used_elsewhere.contains(img))
        .collect();
    unused.sort();
    unused
}
