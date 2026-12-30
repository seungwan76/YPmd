//! Markdown → HTML rendering engine based on `comrak` + `ammonia` sanitization.
//!
//! Mirrors `core/render`:
//! - Frontmatter extraction (`SplitFrontMatter`) and frontmatter `tags:`
//! - GFM extensions (tables, strikethrough, tasklist, autolink)
//! - Inline `#태그` parsing (Korean/Unicode supported, skips code/links/headings-hash)
//! - Page break markers (`<!-- pagebreak -->`, `\newpage`, `<div class="pdf-pagebreak">`)
//! - Heading outline & anchor IDs
//! - Block-level `data-line` attributes for editor ↔ preview scroll synchronization
//! - Relative image rewriting & internal document link detection (`data-doclink`)
//! - Strict HTML sanitization via `ammonia` (approved policy #5)

use crate::assets;
use crate::{OutlineItem, RenderOutput};
use ammonia::Builder;
use comrak::nodes::{AstNode, NodeValue};
use comrak::{format_html, parse_document, Arena, Options};
use maplit::{hashset, hashmap};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

/// Split optional YAML frontmatter (`---\n...\n---\n`) from document body.
/// Returns `(frontmatter_opt, body, body_start_line_0_based)`.
pub fn split_front_matter(doc: &str) -> (Option<&str>, &str, usize) {
    let normalized = doc.strip_prefix('\u{feff}').unwrap_or(doc);
    let first_nl = match normalized.find('\n') {
        Some(i) => i,
        None => return (None, normalized, 0),
    };
    let first_line = normalized[..first_nl].trim_end_matches('\r');
    if first_line != "---" {
        return (None, normalized, 0);
    }
    let rest = &normalized[first_nl + 1..];
    let mut offset = 0usize;
    let mut line_no = 1usize;
    for segment in rest.split_inclusive('\n') {
        let trimmed = segment.trim_end_matches(&['\r', '\n'][..]);
        if trimmed == "---" || trimmed == "..." {
            let fm = &rest[..offset];
            let body = &rest[offset + segment.len()..];
            return (Some(fm), body, line_no + 1);
        }
        offset += segment.len();
        line_no += 1;
    }
    // Check last line without trailing newline
    let last = &rest[offset..];
    if last.trim_end_matches('\r') == "---" || last.trim_end_matches('\r') == "..." {
        return (Some(&rest[..offset]), "", line_no + 1);
    }
    (None, normalized, 0)
}

/// Extract tags declared in YAML frontmatter (`tags: [a, b]` or multiline `- a`).
pub fn front_matter_tags(fm: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let mut in_list = false;
    for raw_line in fm.lines() {
        let line = raw_line.trim_end_matches('\r');
        let trimmed = line.trim();
        if in_list {
            if let Some(item) = trimmed.strip_prefix("- ") {
                let clean = unquote(item.trim()).trim_start_matches('#').to_string();
                if is_valid_tag(&clean) {
                    tags.push(clean);
                }
                continue;
            } else if !trimmed.is_empty() {
                in_list = false;
            }
        }
        if let Some(rest) = trimmed.strip_prefix("tags:") {
            let val = rest.trim();
            if val.is_empty() {
                in_list = true;
            } else if let Some(inner) = val.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
                for part in inner.split(',') {
                    let clean = unquote(part.trim()).trim_start_matches('#').to_string();
                    if is_valid_tag(&clean) {
                        tags.push(clean);
                    }
                }
            } else {
                for part in val.split([',', ' ']) {
                    let clean = unquote(part.trim()).trim_start_matches('#').to_string();
                    if is_valid_tag(&clean) {
                        tags.push(clean);
                    }
                }
            }
        }
    }
    dedup_preserve_order(tags)
}

fn unquote(s: &str) -> &str {
    if s.len() >= 2
        && ((s.starts_with('"') && s.ends_with('"')) || (s.starts_with('\'') && s.ends_with('\'')))
    {
        &s[1..s.len() - 1]
    } else {
        s
    }
}

pub fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '-' || c == '/'
}

pub fn is_valid_tag(s: &str) -> bool {
    if s.is_empty() || s.len() > 64 {
        return false;
    }
    // Pure numeric hashtags like #123 are not tags
    if s.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    s.chars().all(is_tag_char) && !s.starts_with('/') && !s.ends_with('/')
}

fn dedup_preserve_order(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for it in items {
        let key = it.to_lowercase();
        if seen.insert(key) {
            out.push(it);
        }
    }
    out
}

pub fn is_external_link(url: &str) -> bool {
    let u = url.trim().to_ascii_lowercase();
    u.starts_with("http://") || u.starts_with("https://") || u.starts_with("mailto:")
}

pub fn is_page_break_line(line: &str) -> bool {
    let t = line.trim();
    t == "<!-- pagebreak -->"
        || t == "<!--pagebreak-->"
        || t == "\\newpage"
        || t == "---pagebreak---"
        || t == "<div class=\"pdf-pagebreak\"></div>"
        || t == "<div class=\"pdf-pagebreak\" />"
}

fn heading_slug(text: &str, counts: &mut HashMap<String, usize>) -> String {
    let mut base = String::new();
    let mut last_dash = false;
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                base.push(lc);
            }
            last_dash = false;
        } else if (ch.is_whitespace() || ch == '-' || ch == '_') && !last_dash && !base.is_empty() {
            base.push('-');
            last_dash = true;
        }
    }
    let base = base.trim_matches('-').to_string();
    let base = if base.is_empty() { "section".to_string() } else { base };
    let cnt = counts.entry(base.clone()).or_insert(0);
    let slug = if *cnt == 0 {
        base
    } else {
        format!("{base}-{}", *cnt)
    };
    *cnt += 1;
    slug
}

fn collect_text<'a>(node: &'a AstNode<'a>, buf: &mut String) {
    match &node.data.borrow().value {
        NodeValue::Text(t) => buf.push_str(t),
        NodeValue::Code(c) => buf.push_str(&c.literal),
        NodeValue::SoftBreak | NodeValue::LineBreak => buf.push(' '),
        _ => {
            for child in node.children() {
                collect_text(child, buf);
            }
        }
    }
}

fn comrak_options() -> Options<'static> {
    let mut opts = Options::default();
    opts.extension.strikethrough = true;
    opts.extension.table = true;
    opts.extension.autolink = true;
    opts.extension.tasklist = true;
    opts.extension.tagfilter = true;
    opts.extension.superscript = false;
    opts.extension.footnotes = true;
    opts.parse.smart = false;
    opts.render.unsafe_ = true; // We sanitize ALL output via `ammonia` right after!
    opts.render.escape = false;
    opts.render.sourcepos = true;
    opts
}

fn replace_page_breaks(body: &str) -> String {
    let mut out = String::with_capacity(body.len() + 64);
    let mut fence: Option<char> = None;
    for chunk in body.split_inclusive('\n') {
        let line = chunk.trim_end_matches(&['\r', '\n'][..]);
        let eol = &chunk[line.len()..];
        let t = line.trim_start();
        if t.starts_with("```") {
            fence = if fence == Some('`') { None } else if fence.is_none() { Some('`') } else { fence };
        } else if t.starts_with("~~~") {
            fence = if fence == Some('~') { None } else if fence.is_none() { Some('~') } else { fence };
        }
        if fence.is_none() && is_page_break_line(line) {
            out.push_str("\n<div class=\"pdf-pagebreak\" data-pagebreak=\"1\"></div>\n");
            out.push_str(eol);
        } else {
            out.push_str(chunk);
        }
    }
    out
}

/// Extract all unique tags (frontmatter + body `#tags`) from Markdown text.
pub fn extract_tags(doc: &str) -> Vec<String> {
    let (fm, body, _) = split_front_matter(doc);
    let mut tags = fm.map(front_matter_tags).unwrap_or_default();
    let arena = Arena::new();
    let root = parse_document(&arena, body, &comrak_options());
    collect_inline_tags(root, false, &mut tags);
    dedup_preserve_order(tags)
}

fn collect_inline_tags<'a>(node: &'a AstNode<'a>, inside_skip: bool, out: &mut Vec<String>) {
    let skip_here = inside_skip
        || matches!(
            node.data.borrow().value,
            NodeValue::CodeBlock(_)
                | NodeValue::Code(_)
                | NodeValue::Link(_)
                | NodeValue::Image(_)
                | NodeValue::HtmlBlock(_)
                | NodeValue::HtmlInline(_)
        );
    if !skip_here {
        if let NodeValue::Text(t) = &node.data.borrow().value {
            for tag in find_tags_in_text(t) {
                out.push(tag);
            }
        }
    }
    for child in node.children() {
        collect_inline_tags(child, skip_here, out);
    }
}

pub fn find_tags_in_text(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut i = 0usize;
    while i < chars.len() {
        if chars[i].1 == '#' {
            let prev_ok = if i == 0 {
                true
            } else {
                let p = chars[i - 1].1;
                p.is_whitespace() || matches!(p, '(' | '[' | '{' | ',' | ';' | ':' | '·' | '/')
            };
            if prev_ok && i + 1 < chars.len() && is_tag_char(chars[i + 1].1) {
                let start_idx = chars[i + 1].0;
                let mut j = i + 1;
                while j < chars.len() && is_tag_char(chars[j].1) {
                    j += 1;
                }
                let end_idx = if j < chars.len() { chars[j].0 } else { text.len() };
                let candidate = &text[start_idx..end_idx];
                if is_valid_tag(candidate) {
                    out.push(candidate.to_string());
                }
                i = j;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// Extract all internal/external links referenced in a Markdown document (excluding images).
pub fn extract_links(doc: &str) -> Vec<String> {
    let (_, body, _) = split_front_matter(doc);
    let arena = Arena::new();
    let root = parse_document(&arena, body, &comrak_options());
    let mut links = Vec::new();
    walk_links(root, &mut links);
    links
}

fn walk_links<'a>(node: &'a AstNode<'a>, out: &mut Vec<String>) {
    if let NodeValue::Link(link) = &node.data.borrow().value {
        out.push(link.url.clone());
    }
    for child in node.children() {
        walk_links(child, out);
    }
}

/// Extract all image `src` values referenced in a Markdown document.
pub fn extract_images(doc: &str) -> Vec<String> {
    let (_, body, _) = split_front_matter(doc);
    let arena = Arena::new();
    let root = parse_document(&arena, body, &comrak_options());
    let mut images = Vec::new();
    walk_images(root, &mut images);
    images
}

fn walk_images<'a>(node: &'a AstNode<'a>, out: &mut Vec<String>) {
    if let NodeValue::Image(img) = &node.data.borrow().value {
        out.push(img.url.clone());
    }
    for child in node.children() {
        walk_images(child, out);
    }
}

fn sanitizer() -> &'static Builder<'static> {
    static BUILDER: OnceLock<Builder<'static>> = OnceLock::new();
    BUILDER.get_or_init(|| {
        let mut b = Builder::default();
        b.add_tags(&["input", "section", "sup", "sub", "mark", "kbd", "del", "ins", "hr"]);
        b.add_generic_attributes(&["id", "data-line", "data-pagebreak", "data-tag", "data-doclink", "data-external"]);
        b.add_tag_attributes("input", &["type", "checked", "disabled"]);
        b.add_tag_attributes("a", &["href", "title", "target"]);
        b.add_tag_attributes("img", &["src", "alt", "title", "loading"]);
        b.add_tag_attributes("code", &["class"]);
        b.add_tag_attributes("pre", &["class"]);
        b.add_tag_attributes("th", &["align", "style"]);
        b.add_tag_attributes("td", &["align", "style"]);
        b.add_tag_attributes("ol", &["start"]);
        b.url_schemes(hashset![
            "http", "https", "mailto", "data", "asset", "ypmd-asset"
        ]);
        b.allowed_classes(hashmap![
            "div" => hashset!["pdf-pagebreak"],
            "span" => hashset!["ypmd-tag"],
            "a" => hashset!["ypmd-doclink", "ypmd-extlink"],
            "li" => hashset!["task-list-item"],
            "ul" => hashset!["contains-task-list"],
        ]);
        b.link_rel(Some("noopener noreferrer"));
        b
    })
}

/// Render Markdown into sanitized HTML with outline, tags, links, images, and `data-line` markers.
///
/// `image_resolver` receives `(doc_rel, raw_src)` and returns an optional rewritten URL
/// (e.g., `ypmd-asset://localhost/...` for preview or `data:image/png;base64,...` for HTML export).
pub fn render<F>(
    doc: &str,
    doc_rel: &str,
    version: u64,
    mut image_resolver: F,
) -> RenderOutput
where
    F: FnMut(&str, &str) -> Option<String>,
{
    let (fm, body, body_start_line) = split_front_matter(doc);
    let mut tags = fm.map(front_matter_tags).unwrap_or_default();
    let prepared = replace_page_breaks(body);

    let arena = Arena::new();
    let opts = comrak_options();
    let root = parse_document(&arena, &prepared, &opts);

    let mut outline = Vec::new();
    let mut slug_counts = HashMap::new();
    let mut links = Vec::new();
    let mut images = Vec::new();

    // Mutate AST links/images & collect metadata
    visit_ast(
        root,
        doc_rel,
        body_start_line,
        &mut outline,
        &mut slug_counts,
        &mut links,
        &mut images,
        &mut image_resolver,
    );
    collect_inline_tags(root, false, &mut tags);
    let tags = dedup_preserve_order(tags);

    let mut raw_html_bytes = Vec::new();
    let _ = format_html(root, &opts, &mut raw_html_bytes);
    let raw_html = String::from_utf8_lossy(&raw_html_bytes).into_owned();

    // Post-process headings with IDs, links with classes/doclink, sourcepos -> data-line, inline #tags
    let post = post_process_html(&raw_html, body_start_line, &outline);
    let safe_html = sanitizer().clean(&post).to_string();

    RenderOutput {
        html: safe_html,
        outline,
        tags,
        links,
        images,
        version,
    }
}

#[allow(clippy::too_many_arguments)]
fn visit_ast<'a, F>(
    node: &'a AstNode<'a>,
    doc_rel: &str,
    body_start_line: usize,
    outline: &mut Vec<OutlineItem>,
    slug_counts: &mut HashMap<String, usize>,
    links: &mut Vec<String>,
    images: &mut Vec<String>,
    image_resolver: &mut F,
) where
    F: FnMut(&str, &str) -> Option<String>,
{
    let source_line = node.data.borrow().sourcepos.start.line; // 1-based
    {
        let mut data = node.data.borrow_mut();
        match &mut data.value {
            NodeValue::Heading(h) => {
                let level = h.level;
                let mut text = String::new();
                drop(data);
                collect_text(node, &mut text);
                let id = heading_slug(&text, slug_counts);
                outline.push(OutlineItem {
                    level,
                    text: text.trim().to_string(),
                    id,
                    line: body_start_line + source_line.saturating_sub(1),
                });
            }
            NodeValue::Link(link) => {
                let url = link.url.clone();
                links.push(url);
            }
            NodeValue::Image(img) => {
                let raw = img.url.clone();
                images.push(raw.clone());
                if let Some(resolved) = image_resolver(doc_rel, &raw) {
                    img.url = resolved;
                }
            }
            _ => {}
        }
    }
    for child in node.children() {
        visit_ast(
            child,
            doc_rel,
            body_start_line,
            outline,
            slug_counts,
            links,
            images,
            image_resolver,
        );
    }
}

fn post_process_html(raw: &str, body_start_line: usize, outline: &[OutlineItem]) -> String {
    static RE_SOURCEPOS: OnceLock<Regex> = OnceLock::new();
    let re_sp = RE_SOURCEPOS
        .get_or_init(|| Regex::new(r#" data-sourcepos="(\d+):\d+-\d+:\d+""#).unwrap());

    // Convert comrak data-sourcepos to 0-based data-line for scroll sync
    let html = re_sp.replace_all(raw, |caps: &regex::Captures<'_>| {
        let line1: usize = caps[1].parse().unwrap_or(1);
        let line0 = body_start_line + line1.saturating_sub(1);
        format!(r#" data-line="{line0}""#)
    });

    // Attach heading IDs matching `outline` order
    static RE_HEADING: OnceLock<Regex> = OnceLock::new();
    let re_h = RE_HEADING.get_or_init(|| Regex::new(r"<h([1-6])([^>]*)>").unwrap());
    let mut h_idx = 0usize;
    let html = re_h.replace_all(&html, |caps: &regex::Captures<'_>| {
        let level = &caps[1];
        let attrs = &caps[2];
        let out = if let Some(item) = outline.get(h_idx) {
            format!(r#"<h{level} id="{}"{attrs}>"#, html_escape_attr(&item.id))
        } else {
            format!("<h{level}{attrs}>")
        };
        h_idx += 1;
        out
    });

    // Decorate internal doclinks vs external links (attributes may precede href)
    static RE_LINK: OnceLock<Regex> = OnceLock::new();
    let re_a = RE_LINK.get_or_init(|| Regex::new(r#"<a\b([^>]*?)href="([^"]*)"([^>]*)>"#).unwrap());
    let html = re_a.replace_all(&html, |caps: &regex::Captures<'_>| {
        let before = &caps[1];
        let href = &caps[2];
        let rest = &caps[3];
        if is_external_link(href) {
            format!(r#"<a{before}href="{href}" class="ypmd-extlink" data-external="1" target="_blank" rel="noopener noreferrer"{rest}>"#)
        } else if !href.starts_with('#') && !href.is_empty() {
            let target = assets::decode_link_path(href);
            format!(
                r#"<a{before}href="{href}" class="ypmd-doclink" data-doclink="{}"{rest}>"#,
                html_escape_attr(&target)
            )
        } else {
            format!(r#"<a{before}href="{href}"{rest}>"#)
        }
    });

    // Highlight inline #tags outside HTML tags, <pre>, <code>, and <a>
    wrap_inline_tags_in_html(&html)
}

fn wrap_inline_tags_in_html(html: &str) -> String {
    let mut out = String::with_capacity(html.len() + 64);
    let mut i = 0usize;
    let mut skip_depth = 0usize;
    let bytes = html.as_bytes();

    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some(gt) = html[i..].find('>') {
                let tag = &html[i..=i + gt];
                let lower = tag.to_ascii_lowercase();
                if lower.starts_with("<code")
                    || lower.starts_with("<pre")
                    || lower.starts_with("<a ")
                    || lower == "<a>"
                    || lower.starts_with("<script")
                    || lower.starts_with("<style")
                {
                    skip_depth += 1;
                } else if lower.starts_with("</code")
                    || lower.starts_with("</pre")
                    || lower.starts_with("</a")
                    || lower.starts_with("</script")
                    || lower.starts_with("</style")
                {
                    skip_depth = skip_depth.saturating_sub(1);
                }
                out.push_str(tag);
                i += gt + 1;
                continue;
            }
        }
        let next_lt = html[i..].find('<').map(|p| i + p).unwrap_or(html.len());
        let text = &html[i..next_lt];
        if skip_depth == 0 && text.contains('#') {
            out.push_str(&replace_tags_in_text_node(text));
        } else {
            out.push_str(text);
        }
        i = next_lt;
    }
    out
}

fn replace_tags_in_text_node(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 32);
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut i = 0usize;
    while i < chars.len() {
        if chars[i].1 == '#' {
            let prev_ok = if i == 0 {
                true
            } else {
                let p = chars[i - 1].1;
                p.is_whitespace() || matches!(p, '(' | '[' | '{' | ',' | ';' | ':' | '·' | '/')
            };
            // Avoid matching HTML entities like &#39; or &#x27;
            let not_entity = !(i > 0 && chars[i - 1].1 == '&');
            if prev_ok && not_entity && i + 1 < chars.len() && is_tag_char(chars[i + 1].1) {
                let start_idx = chars[i + 1].0;
                let mut j = i + 1;
                while j < chars.len() && is_tag_char(chars[j].1) {
                    j += 1;
                }
                let end_idx = if j < chars.len() { chars[j].0 } else { text.len() };
                let tag = &text[start_idx..end_idx];
                if is_valid_tag(tag) {
                    out.push_str(&format!(
                        r#"<span class="ypmd-tag" data-tag="{0}">#{0}</span>"#,
                        html_escape_attr(tag)
                    ));
                    i = j;
                    continue;
                }
            }
        }
        out.push(chars[i].1);
        i += 1;
    }
    out
}

pub fn html_escape_attr(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_frontmatter_and_extracts_tags() {
        let md = "---\ntitle: 테스트\ntags: [rust, 한글]\n---\n\n# 제목\n\n본문 #노트/정리 및 `#코드` 무시\n";
        let (fm, body, line) = split_front_matter(md);
        assert!(fm.is_some());
        assert_eq!(line, 4);
        assert!(body.contains("# 제목"));
        let res = render(md, "a.md", 1, |_, _| None);
        assert!(res.tags.contains(&"rust".to_string()));
        assert!(res.tags.contains(&"한글".to_string()));
        assert!(res.tags.contains(&"노트/정리".to_string()));
        assert!(!res.tags.contains(&"코드".to_string()));
        assert_eq!(res.outline.len(), 1);
        assert_eq!(res.outline[0].text, "제목");
        assert!(res.html.contains("data-tag=\"노트/정리\""));
    }

    #[test]
    fn sanitizes_dangerous_html_and_keeps_pagebreak() {
        let md = "Hello <script>alert(1)</script><img src=x onerror=alert(2)>\n\n<!-- pagebreak -->\n\nAfter [doc](./other.md) [ext](https://example.com)";
        let res = render(md, "a.md", 1, |_, _| None);
        assert!(!res.html.contains("<script"));
        assert!(!res.html.contains("onerror"));
        assert!(res.html.contains("pdf-pagebreak"));
        assert!(res.html.contains("data-doclink=\"./other.md\""));
        assert!(res.html.contains("data-external=\"1\""));
    }

    #[test]
    fn preserves_mermaid_code_block_class() {
        let md = "```mermaid\ngraph LR\n  A --> B\n```\n";
        let res = render(md, "a.md", 1, |_, _| None);
        assert!(res.html.contains("language-mermaid"), "html was: {}", res.html);
        assert!(res.html.contains("A --&gt; B"), "html was: {}", res.html);
    }
}
