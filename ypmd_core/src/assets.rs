//! Image asset detection, validation, naming, and link path helpers (mirrors `core/assets`).

use crate::{CoreError, CoreResult};
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, CONTROLS};
use std::path::Path;

const MAX_IMAGE_BYTES: usize = 32 * 1024 * 1024; // 32 MB

const LINK_ENCODE_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'#')
    .add(b'?')
    .add(b'(')
    .add(b')')
    .add(b'<')
    .add(b'>');

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageKind {
    Png,
    Jpeg,
    Gif,
    Webp,
    Bmp,
    Ico,
}

impl ImageKind {
    pub fn ext(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Gif => "gif",
            Self::Webp => "webp",
            Self::Bmp => "bmp",
            Self::Ico => "ico",
        }
    }

    pub fn content_type(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Gif => "image/gif",
            Self::Webp => "image/webp",
            Self::Bmp => "image/bmp",
            Self::Ico => "image/x-icon",
        }
    }
}

/// Detect image kind from magic bytes.
pub fn detect(bytes: &[u8]) -> Option<ImageKind> {
    if bytes.len() >= 8 && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some(ImageKind::Png);
    }
    if bytes.len() >= 3 && bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some(ImageKind::Jpeg);
    }
    if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        return Some(ImageKind::Gif);
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some(ImageKind::Webp);
    }
    if bytes.len() >= 2 && bytes.starts_with(b"BM") {
        return Some(ImageKind::Bmp);
    }
    if bytes.len() >= 4 && bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) {
        return Some(ImageKind::Ico);
    }
    None
}

/// Validate image payload size and magic bytes.
pub fn check(bytes: &[u8], hint_name: Option<&str>) -> CoreResult<ImageKind> {
    if bytes.is_empty() {
        return Err(CoreError::UnsupportedImage("빈 파일입니다".into()));
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(CoreError::UnsupportedImage(format!(
            "이미지 크기가 제한(32 MB)을 초과했습니다 ({:.1} MB)",
            bytes.len() as f64 / (1024.0 * 1024.0)
        )));
    }
    detect(bytes).ok_or_else(|| {
        CoreError::UnsupportedImage(hint_name.unwrap_or("알 수 없는 형식").to_string())
    })
}

pub fn content_type_for_name(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".bmp") {
        "image/bmp"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".ico") {
        "image/x-icon"
    } else {
        "application/octet-stream"
    }
}

pub fn is_image_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

/// Generate a collision-free filename in `dir` like `image-1.png` or `photo-2.jpg`.
pub fn numbered_filename(dir: &Path, stem: &str, ext: &str) -> String {
    let clean_stem = sanitize_stem(stem);
    let clean_ext = ext.trim_start_matches('.').to_ascii_lowercase();
    let candidate = format!("{clean_stem}.{clean_ext}");
    if !dir.join(&candidate).exists() {
        return candidate;
    }
    for i in 1..=9999 {
        let name = format!("{clean_stem}-{i}.{clean_ext}");
        if !dir.join(&name).exists() {
            return name;
        }
    }
    let ts = chrono::Utc::now().timestamp_millis();
    format!("{clean_stem}-{ts}.{clean_ext}")
}

/// Default name for clipboard-pasted image: `pasted-YYYYMMDD-HHMMSS.png` (numbered if exists).
pub fn paste_name(dir: &Path, kind: ImageKind) -> String {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    numbered_filename(dir, &format!("pasted-{stamp}"), kind.ext())
}

fn sanitize_stem(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | ' ' => '-',
            c if c.is_control() => '-',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c: char| c == '-' || c == '.' || c == '_');
    if trimmed.is_empty() {
        "image".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

/// Encode relative link path segments safely for Markdown links (`![alt](path)`).
pub fn escape_link_path(rel_path: &str) -> String {
    rel_path
        .replace('\\', "/")
        .split('/')
        .map(|seg| utf8_percent_encode(seg, LINK_ENCODE_SET).to_string())
        .collect::<Vec<_>>()
        .join("/")
}

/// Decode a Markdown link target path into a relative path string.
pub fn decode_link_path(raw: &str) -> String {
    let stripped = raw.split('#').next().unwrap_or(raw);
    let stripped = stripped.split('?').next().unwrap_or(stripped);
    percent_decode_str(stripped).decode_utf8_lossy().replace('\\', "/")
}

/// Directory prefix for a document relative path (e.g., `"notes/a.md"` -> `"notes"`).
pub fn doc_dir(doc_rel: &str) -> &str {
    let norm = doc_rel.trim_start_matches('/');
    match norm.rfind('/') {
        Some(idx) => &norm[..idx],
        None => "",
    }
}

/// Default assets subfolder relative to the document directory (matches `ezmdnote` convention).
pub fn assets_subdir_name() -> &'static str {
    "assets"
}

/// Resolve a relative image/link `src` against a document's relative path, staying inside vault root.
/// Returns `None` if `src` is external or tries to escape above the vault root (`..`).
pub fn resolve_src(doc_rel: &str, raw_src: &str) -> Option<String> {
    let trimmed = raw_src.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('#')
        || trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("data:")
        || trimmed.starts_with("blob:")
        || trimmed.starts_with("mailto:")
    {
        return None;
    }
    let decoded = decode_link_path(trimmed);
    let base_parts: Vec<&str> = if decoded.starts_with('/') {
        Vec::new()
    } else {
        doc_dir(doc_rel)
            .split('/')
            .filter(|s| !s.is_empty())
            .collect()
    };
    let mut stack = base_parts;
    for seg in decoded.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                stack.pop()?;
            }
            other => stack.push(other),
        }
    }
    if stack.is_empty() {
        return None;
    }
    Some(stack.join("/"))
}

/// Compute a relative POSIX-style link path from `from_doc_dir` to `target_rel`.
pub fn relative_link(from_doc_dir: &str, target_rel: &str) -> String {
    let from_parts: Vec<&str> = from_doc_dir.split('/').filter(|s| !s.is_empty()).collect();
    let to_parts: Vec<&str> = target_rel.split('/').filter(|s| !s.is_empty()).collect();
    let mut common = 0usize;
    while common < from_parts.len()
        && common < to_parts.len()
        && from_parts[common] == to_parts[common]
    {
        common += 1;
    }
    let mut rel = Vec::new();
    for _ in common..from_parts.len() {
        rel.push("..");
    }
    for seg in &to_parts[common..] {
        rel.push(*seg);
    }
    if rel.is_empty() {
        ".".to_string()
    } else {
        rel.join("/")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_png_and_jpeg() {
        assert_eq!(
            detect(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00]),
            Some(ImageKind::Png)
        );
        assert_eq!(detect(&[0xFF, 0xD8, 0xFF, 0xE0]), Some(ImageKind::Jpeg));
        assert_eq!(detect(b"<svg></svg>"), None);
    }

    #[test]
    fn resolves_relative_and_blocks_escape() {
        assert_eq!(
            resolve_src("sub/note.md", "./assets/pic%201.png").as_deref(),
            Some("sub/assets/pic 1.png")
        );
        assert_eq!(
            resolve_src("sub/note.md", "../shared/a.png").as_deref(),
            Some("shared/a.png")
        );
        assert_eq!(resolve_src("sub/note.md", "../../etc/passwd"), None);
        assert_eq!(resolve_src("sub/note.md", "https://example.com/a.png"), None);
    }

    #[test]
    fn computes_relative_link() {
        assert_eq!(relative_link("a/b", "a/c/note.md"), "../c/note.md");
        assert_eq!(relative_link("a/b", "a/b/assets/img.png"), "assets/img.png");
        assert_eq!(relative_link("", "guide/intro.md"), "guide/intro.md");
    }
}
