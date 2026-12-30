//! Safe filename, folder name, and relative path validation (Windows-aware).

use crate::{CoreError, CoreResult};

const WINDOWS_RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn is_doc_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

pub fn check_component(raw: &str) -> CoreResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(CoreError::InvalidPath("이름이 비어 있습니다".into()));
    }
    if trimmed == "." || trimmed == ".." {
        return Err(CoreError::InvalidPath(format!("허용되지 않는 이름: {trimmed}")));
    }
    if trimmed.ends_with('.') || trimmed.ends_with(' ') {
        return Err(CoreError::InvalidPath(format!(
            "이름 끝에는 공백이나 마침표를 사용할 수 없습니다: {trimmed}"
        )));
    }
    if trimmed
        .chars()
        .any(|c| matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control())
    {
        return Err(CoreError::InvalidPath(format!(
            "파일 이름에 사용할 수 없는 문자가 포함되어 있습니다: {trimmed}"
        )));
    }
    let stem = trimmed.split('.').next().unwrap_or(trimmed).to_ascii_uppercase();
    if WINDOWS_RESERVED.contains(&stem.as_str()) {
        return Err(CoreError::InvalidPath(format!(
            "Windows 예약 이름은 사용할 수 없습니다: {trimmed}"
        )));
    }
    Ok(trimmed.to_string())
}

pub fn doc_file_name(raw: &str) -> CoreResult<String> {
    let clean = check_component(raw)?;
    if is_doc_name(&clean) {
        Ok(clean)
    } else {
        Ok(format!("{clean}.md"))
    }
}

pub fn folder_name(raw: &str) -> CoreResult<String> {
    check_component(raw)
}

pub fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

pub fn normalize_rel(raw: &str) -> CoreResult<String> {
    let replaced = raw.replace('\\', "/");
    let mut parts = Vec::new();
    for seg in replaced.split('/') {
        match seg {
            "" | "." => {}
            ".." => return Err(CoreError::OutsideRoot(raw.to_string())),
            s => {
                if s.contains(':') || s.chars().any(char::is_control) {
                    return Err(CoreError::InvalidPath(raw.to_string()));
                }
                parts.push(s);
            }
        }
    }
    Ok(parts.join("/"))
}

pub fn join_rel(dir: &str, name: &str) -> String {
    let d = dir.trim_matches('/');
    let n = name.trim_matches('/');
    if d.is_empty() {
        n.to_string()
    } else if n.is_empty() {
        d.to_string()
    } else {
        format!("{d}/{n}")
    }
}

pub fn parent_rel(rel: &str) -> &str {
    match rel.rfind('/') {
        Some(idx) => &rel[..idx],
        None => "",
    }
}

pub fn base_name(rel: &str) -> &str {
    rel.rsplit('/').next().unwrap_or(rel)
}

pub fn within(rel: &str, folder: &str) -> bool {
    if folder.is_empty() {
        return true;
    }
    rel == folder || (rel.starts_with(folder) && rel.as_bytes().get(folder.len()) == Some(&b'/'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_doc_and_folder_names() {
        assert_eq!(doc_file_name("새 노트").unwrap(), "새 노트.md");
        assert_eq!(doc_file_name("readme.MD").unwrap(), "readme.MD");
        assert!(doc_file_name("CON").is_err());
        assert!(doc_file_name("a/b").is_err());
        assert!(doc_file_name("bad*name").is_err());
        assert!(normalize_rel("../outside.md").is_err());
        assert_eq!(normalize_rel("sub\\note.md").unwrap(), "sub/note.md");
    }
}
