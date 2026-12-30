//! GFM Markdown table parsing, formatting (with CJK/Unicode display width), insertion and replacement.
//! Mirrors `core/mdtable` and incorporates Unicode width alignment ideas from `mdformat-rs`.

use crate::{CoreError, CoreResult, TableAlign, TableData, TableSpan};
use unicode_width::UnicodeWidthStr;

/// Split a Markdown table row into cells while respecting escaped pipes (`\|`) and inline code spans.
pub fn split_row(line: &str) -> Vec<String> {
    let trimmed = line.trim();
    let inner = trimmed
        .strip_prefix('|')
        .unwrap_or(trimmed);
    let inner = strip_trailing_unescaped_pipe(inner);

    let mut cells = Vec::new();
    let mut cur = String::new();
    let mut chars = inner.chars().peekable();
    let mut in_code = false;

    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(&next) = chars.peek() {
                if next == '|' || next == '\\' {
                    cur.push(c);
                    cur.push(next);
                    chars.next();
                    continue;
                }
            }
            cur.push(c);
        } else if c == '`' {
            in_code = !in_code;
            cur.push(c);
        } else if c == '|' && !in_code {
            cells.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(c);
        }
    }
    cells.push(cur.trim().to_string());
    cells
}

fn strip_trailing_unescaped_pipe(s: &str) -> &str {
    if !s.ends_with('|') {
        return s;
    }
    let bytes = s.as_bytes();
    let mut backslashes = 0usize;
    let mut i = bytes.len() - 1;
    while i > 0 {
        i -= 1;
        if bytes[i] == b'\\' {
            backslashes += 1;
        } else {
            break;
        }
    }
    if backslashes % 2 == 0 {
        &s[..s.len() - 1]
    } else {
        s
    }
}

pub fn escape_cell(raw: &str) -> String {
    raw.replace('\r', "")
        .replace('\n', "<br>")
        .replace('|', "\\|")
}

pub fn unescape_cell(raw: &str) -> String {
    raw.replace("\\|", "|")
}

fn parse_align_cell(cell: &str) -> Option<TableAlign> {
    let t = cell.trim();
    if t.is_empty() {
        return None;
    }
    let left = t.starts_with(':');
    let right = t.ends_with(':');
    let body = t
        .trim_start_matches(':')
        .trim_end_matches(':');
    if body.is_empty() || !body.chars().all(|c| c == '-') {
        return None;
    }
    Some(match (left, right) {
        (true, true) => TableAlign::Center,
        (true, false) => TableAlign::Left,
        (false, true) => TableAlign::Right,
        (false, false) => TableAlign::None,
    })
}

fn is_separator_line(line: &str) -> Option<Vec<TableAlign>> {
    if !line.contains('|') && !line.contains('-') {
        return None;
    }
    let cells = split_row(line);
    if cells.is_empty() {
        return None;
    }
    let mut aligns = Vec::with_capacity(cells.len());
    for c in cells {
        aligns.push(parse_align_cell(&c)?);
    }
    Some(aligns)
}

fn is_fenced_delim(line: &str) -> Option<char> {
    let t = line.trim_start();
    if t.starts_with("```") {
        Some('`')
    } else if t.starts_with("~~~") {
        Some('~')
    } else {
        None
    }
}

/// Find all GFM tables in `doc`, ignoring fenced code blocks.
pub fn find_all(doc: &str) -> Vec<TableSpan> {
    let lines: Vec<&str> = doc.split('\n').collect();
    let mut out = Vec::new();
    let mut i = 0usize;
    let mut fence: Option<char> = None;

    while i < lines.len() {
        let line = lines[i].trim_end_matches('\r');
        if let Some(delim) = is_fenced_delim(line) {
            if fence == Some(delim) {
                fence = None;
            } else if fence.is_none() {
                fence = Some(delim);
            }
            i += 1;
            continue;
        }
        if fence.is_some() {
            i += 1;
            continue;
        }

        if i + 1 < lines.len() && line.contains('|') {
            let next = lines[i + 1].trim_end_matches('\r');
            if let Some(mut aligns) = is_separator_line(next) {
                let mut headers = split_row(line);
                let cols = headers.len().max(aligns.len());
                if cols == aligns.len() && cols > 0 {
                    headers.resize(cols, String::new());
                    aligns.resize(cols, TableAlign::None);
                    let mut rows = Vec::new();
                    let mut j = i + 2;
                    while j < lines.len() {
                        let rline = lines[j].trim_end_matches('\r');
                        if rline.trim().is_empty() || !rline.contains('|') || is_fenced_delim(rline).is_some() {
                            break;
                        }
                        let mut r = split_row(rline);
                        r.resize(cols, String::new());
                        r.truncate(cols);
                        rows.push(r);
                        j += 1;
                    }
                    out.push(TableSpan {
                        start_line: i,
                        end_line: j,
                        table: TableData {
                            headers,
                            aligns,
                            rows,
                        },
                    });
                    i = j;
                    continue;
                }
            }
        }
        i += 1;
    }
    out
}

/// Find the table containing 0-based `line`.
pub fn find_at(doc: &str, line: usize) -> Option<TableSpan> {
    find_all(doc)
        .into_iter()
        .find(|t| line >= t.start_line && line < t.end_line)
}

fn display_width(s: &str) -> usize {
    UnicodeWidthStr::width(s)
}

fn pad_cell(s: &str, target_w: usize, align: TableAlign) -> String {
    let w = display_width(s);
    if w >= target_w {
        return s.to_string();
    }
    let diff = target_w - w;
    match align {
        TableAlign::Right => format!("{}{}", " ".repeat(diff), s),
        TableAlign::Center => {
            let left = diff / 2;
            let right = diff - left;
            format!("{}{}{}", " ".repeat(left), s, " ".repeat(right))
        }
        TableAlign::Left | TableAlign::None => format!("{}{}", s, " ".repeat(diff)),
    }
}

/// Format a `TableData` into aligned GFM Markdown using Unicode/CJK display width.
pub fn format(table: &TableData) -> String {
    let cols = table
        .headers
        .len()
        .max(table.aligns.len())
        .max(table.rows.iter().map(|r| r.len()).max().unwrap_or(0));
    if cols == 0 {
        return String::new();
    }

    let aligns: Vec<TableAlign> = (0..cols)
        .map(|c| table.aligns.get(c).copied().unwrap_or(TableAlign::None))
        .collect();

    let norm_cell = |v: Option<&String>| -> String {
        v.map(|s| s.replace('\r', "").replace('\n', "<br>").trim().to_string())
            .unwrap_or_default()
    };

    let headers: Vec<String> = (0..cols).map(|c| norm_cell(table.headers.get(c))).collect();
    let rows: Vec<Vec<String>> = table
        .rows
        .iter()
        .map(|r| (0..cols).map(|c| norm_cell(r.get(c))).collect())
        .collect();

    let mut widths = vec![3usize; cols];
    for c in 0..cols {
        widths[c] = widths[c].max(display_width(&headers[c]));
        for r in &rows {
            widths[c] = widths[c].max(display_width(&r[c]));
        }
    }

    let mut lines = Vec::with_capacity(rows.len() + 2);

    // Header row
    let header_line = headers
        .iter()
        .enumerate()
        .map(|(c, h)| format!(" {} ", pad_cell(h, widths[c], aligns[c])))
        .collect::<Vec<_>>()
        .join("|");
    lines.push(format!("|{header_line}|"));

    // Separator row
    let sep_line = aligns
        .iter()
        .enumerate()
        .map(|(c, a)| {
            let w = widths[c];
            match a {
                TableAlign::Center => format!(" :{}: ", "-".repeat(w.saturating_sub(2).max(1))),
                TableAlign::Left => format!(" :{} ", "-".repeat(w.saturating_sub(1).max(2))),
                TableAlign::Right => format!(" {}: ", "-".repeat(w.saturating_sub(1).max(2))),
                TableAlign::None => format!(" {} ", "-".repeat(w.max(3))),
            }
        })
        .collect::<Vec<_>>()
        .join("|");
    lines.push(format!("|{sep_line}|"));

    // Body rows
    for r in rows {
        let row_line = r
            .iter()
            .enumerate()
            .map(|(c, v)| format!(" {} ", pad_cell(v, widths[c], aligns[c])))
            .collect::<Vec<_>>()
            .join("|");
        lines.push(format!("|{row_line}|"));
    }

    lines.join("\n")
}

/// Replace an existing table spanning `[start_line, end_line)` with `new_table`.
pub fn replace(doc: &str, start_line: usize, end_line: usize, new_table: &TableData) -> CoreResult<String> {
    let eol = if doc.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = doc.split('\n').map(|s| s.trim_end_matches('\r').to_string()).collect();
    if start_line >= lines.len() || end_line > lines.len() || start_line >= end_line {
        return Err(CoreError::TableNotFound);
    }
    let formatted: Vec<String> = format(new_table).lines().map(ToString::to_string).collect();
    lines.splice(start_line..end_line, formatted);
    Ok(lines.join(eol))
}

/// Insert a formatted table at 0-based `line` (adding blank lines around it when needed).
pub fn insert(doc: &str, line: usize, new_table: &TableData) -> String {
    let eol = if doc.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = doc.split('\n').map(|s| s.trim_end_matches('\r').to_string()).collect();
    let idx = line.min(lines.len());
    let mut block = Vec::new();
    if idx > 0 && !lines[idx - 1].trim().is_empty() {
        block.push(String::new());
    }
    for l in format(new_table).lines() {
        block.push(l.to_string());
    }
    if idx < lines.len() && !lines[idx].trim().is_empty() {
        block.push(String::new());
    }
    lines.splice(idx..idx, block);
    lines.join(eol)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_formats_cjk_table_and_escapes_pipes() {
        let md = "Intro\n| 이름 | 설명 | 점수 |\n| :--- | :---: | ---: |\n| 홍길동 | a\\|b | 10 |\n| Alice | test | 100 |\nOutro";
        let found = find_at(md, 2).expect("table should be found");
        assert_eq!(found.start_line, 1);
        assert_eq!(found.end_line, 5);
        assert_eq!(found.table.aligns, vec![TableAlign::Left, TableAlign::Center, TableAlign::Right]);
        assert_eq!(found.table.rows[0][1], "a\\|b");

        let out = format(&found.table);
        let out_lines: Vec<&str> = out.lines().collect();
        // Unicode display widths of each row should match
        let w0 = display_width(out_lines[0]);
        let w2 = display_width(out_lines[2]);
        let w3 = display_width(out_lines[3]);
        assert_eq!(w0, w2);
        assert_eq!(w2, w3);
    }

    #[test]
    fn ignores_table_inside_fenced_code_block() {
        let md = "```md\n| a | b |\n| - | - |\n| 1 | 2 |\n```";
        assert!(find_all(md).is_empty());
    }
}
