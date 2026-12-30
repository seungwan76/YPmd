//! Standalone HTML & PDF print-page builder (mirrors `core/export`).

use crate::assets;
use crate::notefs::Root;
use crate::render;
use crate::{HeaderPos, PageBreakMode, PdfOptions};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use std::fs;

pub const DOCUMENT_CSS: &str = r#"
:root {
  color-scheme: light;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 28px 34px;
  font-family: "Malgun Gothic", "Noto Sans KR", "Apple SD Gothic Neo", "Segoe UI", -apple-system, sans-serif;
  font-size: 14.5px;
  line-height: 1.72;
  color: #1e293b;
  background: #ffffff;
}
article.ypmd-doc {
  max-width: 820px;
  margin: 0 auto;
}
h1, h2, h3, h4, h5, h6 {
  color: #0f172a;
  font-weight: 700;
  line-height: 1.32;
  margin: 1.45em 0 0.55em;
  page-break-after: avoid;
  break-after: avoid;
}
h1 { font-size: 1.9em; border-bottom: 1.5px solid #cbd5e1; padding-bottom: 0.25em; margin-top: 0.2em; }
h2 { font-size: 1.45em; border-bottom: 1px solid #e2e8f0; padding-bottom: 0.2em; }
h3 { font-size: 1.2em; }
h4 { font-size: 1.05em; }
p { margin: 0.72em 0; }
a { color: #2563eb; text-decoration: none; }
a:hover { text-decoration: underline; }
blockquote {
  margin: 0.9em 0;
  padding: 0.5em 1em;
  border-left: 3.5px solid #94a3b8;
  background: #f8fafc;
  color: #475569;
}
code {
  font-family: "Cascadia Code", "JetBrains Mono", "Consolas", monospace;
  font-size: 0.9em;
  background: #f1f5f9;
  color: #0f172a;
  padding: 0.14em 0.36em;
  border-radius: 4px;
}
pre {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 12px 14px;
  overflow-x: auto;
  line-height: 1.5;
  page-break-inside: avoid;
  break-inside: avoid;
}
pre code { background: transparent; padding: 0; font-size: 0.87em; }
table {
  border-collapse: collapse;
  width: 100%;
  margin: 1em 0;
  font-size: 0.94em;
  page-break-inside: auto;
}
th, td {
  border: 1px solid #cbd5e1;
  padding: 7px 10px;
  text-align: left;
  vertical-align: top;
}
th { background: #f1f5f9; font-weight: 600; color: #0f172a; }
tr:nth-child(even) td { background: #fafbfd; }
img {
  max-width: 100%;
  height: auto;
  border-radius: 4px;
  page-break-inside: avoid;
  break-inside: avoid;
}
hr { border: none; border-top: 1px solid #cbd5e1; margin: 1.5em 0; }
ul, ol { padding-left: 1.5em; margin: 0.6em 0; }
li.task-list-item { list-style: none; margin-left: -1.1em; }
li.task-list-item input[type="checkbox"] { margin-right: 0.45em; }
.ypmd-tag {
  display: inline-block;
  padding: 0.05em 0.42em;
  border-radius: 999px;
  font-size: 0.86em;
  background: #eff6ff;
  color: #1d4ed8;
  border: 1px solid #bfdbfe;
}
.pdf-pagebreak {
  border-top: 1px dashed #94a3b8;
  margin: 22px 0;
  height: 0;
}
.ypmd-mermaid-wrap {
  margin: 1.1em 0;
  padding: 12px;
  text-align: center;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  page-break-inside: avoid;
  break-inside: avoid;
}
.ypmd-mermaid-wrap svg {
  max-width: 100%;
  height: auto;
  display: inline-block;
}
.pagebreak-hide .pdf-pagebreak { display: none; }
@media print {
  body { padding: 0; background: #ffffff; }
  article.ypmd-doc { max-width: none; }
  .pdf-pagebreak {
    border: none;
    margin: 0;
    height: 0;
    page-break-before: always;
    break-before: page;
  }
  .pagebreak-hide .pdf-pagebreak {
    page-break-before: auto;
    break-before: auto;
    display: none;
  }
}
"#;

fn css_string(s: &str) -> String {
    let escaped = s
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', " ")
        .replace('\r', "");
    format!("\"{escaped}\"")
}

/// Generate `@page` margin-box CSS for HTML export & WebView2 PrintToPdf.
pub fn margin_box_css(opts: &PdfOptions, fallback_title: &str) -> String {
    let v = opts.validate();
    let orient = if v.landscape { "landscape" } else { "portrait" };
    let header_title = if v.header_text.trim().is_empty() {
        fallback_title
    } else {
        v.header_text.trim()
    };

    let (mut top_left, mut top_center, mut top_right) = ("none".to_string(), "none".to_string(), "none".to_string());
    if v.header && !header_title.is_empty() {
        let content = css_string(header_title);
        match v.header_pos {
            HeaderPos::Left => top_left = content,
            HeaderPos::Center => top_center = content,
            HeaderPos::Right => top_right = content,
        }
    }
    let bottom_center = if v.page_numbers {
        r#"counter(page) " / " counter(pages)"#.to_string()
    } else {
        "none".to_string()
    };

    format!(
        r#"
@page {{
  size: {paper} {orient};
  margin: {top}mm {right}mm {bottom}mm {left}mm;
  @top-left {{ content: {top_left}; font-size: 9pt; color: #64748b; }}
  @top-center {{ content: {top_center}; font-size: 9pt; color: #64748b; }}
  @top-right {{ content: {top_right}; font-size: 9pt; color: #64748b; }}
  @bottom-center {{ content: {bottom_center}; font-size: 9pt; color: #64748b; }}
}}
"#,
        paper = v.paper,
        orient = orient,
        top = v.margin.top,
        right = v.margin.right,
        bottom = v.margin.bottom,
        left = v.margin.left,
    )
}

/// Build a self-contained HTML page with embedded images (as base64 data URIs),
/// optional pre-rendered Mermaid SVG diagrams, and CSS.
/// Returns `(html_document, missing_image_paths)`.
pub fn build_page(
    markdown: &str,
    doc_rel: &str,
    title: &str,
    root: Option<&Root>,
    pdf_opts: &PdfOptions,
) -> (String, Vec<String>) {
    build_page_with_mermaid(markdown, doc_rel, title, root, pdf_opts, &[])
}

pub fn build_page_with_mermaid(
    markdown: &str,
    doc_rel: &str,
    title: &str,
    root: Option<&Root>,
    pdf_opts: &PdfOptions,
    mermaid_svgs: &[String],
) -> (String, Vec<String>) {
    let mut missing = Vec::new();
    let rendered = render::render(markdown, doc_rel, 0, |rel, raw_src| {
        if raw_src.starts_with("data:")
            || raw_src.starts_with("http://")
            || raw_src.starts_with("https://")
        {
            return None;
        }
        let Some(root_ref) = root else {
            missing.push(raw_src.to_string());
            return None;
        };
        let Some(target_rel) = assets::resolve_src(rel, raw_src) else {
            missing.push(raw_src.to_string());
            return None;
        };
        let Ok(abs) = root_ref.abs_checked(&target_rel) else {
            missing.push(raw_src.to_string());
            return None;
        };
        let Ok(bytes) = fs::read(&abs) else {
            missing.push(raw_src.to_string());
            return None;
        };
        let mime = assets::detect(&bytes)
            .map(|k| k.content_type())
            .unwrap_or_else(|| assets::content_type_for_name(&target_rel));
        Some(format!("data:{mime};base64,{}", BASE64.encode(bytes)))
    });

    let body_html = if mermaid_svgs.is_empty() {
        rendered.html
    } else {
        inject_mermaid_svgs(&rendered.html, mermaid_svgs)
    };

    let body_cls = match pdf_opts.page_break {
        PageBreakMode::Show => "",
        PageBreakMode::Hide => "pagebreak-hide",
    };
    let page_css = margin_box_css(pdf_opts, title);
    let safe_title = render::html_escape_attr(title);
    let page = format!(
        r#"<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>{safe_title}</title>
<style>
{DOCUMENT_CSS}
{page_css}
</style>
</head>
<body class="{body_cls}">
<article class="ypmd-doc">
{body}
</article>
</body>
</html>
"#,
        body = body_html
    );

    (page, missing)
}

fn inject_mermaid_svgs(html: &str, svgs: &[String]) -> String {
    use regex::Regex;
    use std::sync::OnceLock;
    static RE_MERMAID: OnceLock<Regex> = OnceLock::new();
    let re = RE_MERMAID.get_or_init(|| {
        Regex::new(r#"(?s)<pre[^>]*>\s*<code[^>]*class="[^"]*language-mermaid[^"]*"[^>]*>.*?</code>\s*</pre>"#).unwrap()
    });
    let mut idx = 0usize;
    re.replace_all(html, |caps: &regex::Captures<'_>| {
        if let Some(svg) = svgs.get(idx) {
            idx += 1;
            if svg.trim_start().starts_with("<svg") {
                return format!(r#"<div class="ypmd-mermaid-wrap">{svg}</div>"#);
            }
        }
        caps[0].to_string()
    })
    .into_owned()
}
