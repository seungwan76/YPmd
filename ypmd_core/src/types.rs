use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    /// Relative path using `/` separators from vault root.
    pub path: String,
    /// `"dir"` or `"doc"`.
    pub kind: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<TreeNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocInfo {
    pub path: String,
    pub name: String,
    pub text: String,
    pub digest: String,
    pub line_count: usize,
    pub modified_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub path: String,
    pub digest: String,
    pub modified_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Backlink {
    pub path: String,
    pub name: String,
    pub line: usize,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkItem {
    pub path: String,
    pub name: String,
    pub link: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelinkEntry {
    pub path: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovePlan {
    pub src: String,
    pub dest_dir: String,
    pub new_path: String,
    pub kind: String,
    pub relinks: Vec<RelinkEntry>,
    pub total_links: usize,
    pub digest: String,
    pub kept_images: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamePlan {
    pub src: String,
    pub new_name: String,
    pub new_path: String,
    pub kind: String,
    pub relinks: Vec<RelinkEntry>,
    pub total_links: usize,
    pub digest: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashInfo {
    pub path: String,
    pub name: String,
    pub kind: String,
    pub doc_count: usize,
    pub backlinks: Vec<Backlink>,
    pub unused_images: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveResult {
    pub old_path: String,
    pub new_path: String,
    pub relinked_docs: usize,
    pub relinked_links: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocChangeStatus {
    pub status: String, // "ok" | "modified" | "missing"
    pub disk_digest: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextDelta {
    /// UTF-16 code unit offset (matches CodeMirror 6 positions).
    pub from: usize,
    pub to: usize,
    pub insert: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineItem {
    pub level: u8,
    pub text: String,
    pub id: String,
    pub line: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderOutput {
    pub html: String,
    pub outline: Vec<OutlineItem>,
    pub tags: Vec<String>,
    pub links: Vec<String>,
    pub images: Vec<String>,
    pub version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub text: String,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub title_only: bool,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub max_results: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextMark {
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub name: String,
    pub title_match: bool,
    pub path_marks: Vec<TextMark>,
    pub line: usize,
    pub snippet: String,
    pub marks: Vec<TextMark>,
    pub match_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub hits: Vec<SearchHit>,
    pub total_docs: usize,
    pub scan_ms: f64,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocLineHit {
    pub line: usize,
    pub text: String,
    pub marks: Vec<TextMark>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCount {
    pub name: String,
    pub count: usize,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TableAlign {
    None,
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TableData {
    pub headers: Vec<String>,
    pub aligns: Vec<TableAlign>,
    pub rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TableSpan {
    /// 0-based start line in document.
    pub start_line: usize,
    /// 0-based exclusive end line in document.
    pub end_line: usize,
    pub table: TableData,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PageBreakMode {
    Show,
    Hide,
}

impl Default for PageBreakMode {
    fn default() -> Self {
        Self::Show
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum HeaderPos {
    Left,
    Center,
    Right,
}

impl Default for HeaderPos {
    fn default() -> Self {
        Self::Right
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarginMm {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

impl Default for MarginMm {
    fn default() -> Self {
        Self {
            top: 18.0,
            right: 16.0,
            bottom: 18.0,
            left: 16.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOptions {
    pub paper: String, // "A4" | "A3" | "B5" | "Letter" | "Legal"
    pub landscape: bool,
    pub margin: MarginMm,
    pub header: bool,
    pub header_text: String,
    pub header_pos: HeaderPos,
    pub page_numbers: bool,
    pub page_break: PageBreakMode,
}

impl Default for PdfOptions {
    fn default() -> Self {
        Self {
            paper: "A4".to_string(),
            landscape: false,
            margin: MarginMm::default(),
            header: false,
            header_text: String::new(),
            header_pos: HeaderPos::Right,
            page_numbers: true,
            page_break: PageBreakMode::Show,
        }
    }
}

impl PdfOptions {
    pub fn paper_size_in(&self) -> (f64, f64) {
        let (w_mm, h_mm) = match self.paper.as_str() {
            "A3" => (297.0, 420.0),
            "B5" => (176.0, 250.0),
            "Letter" => (215.9, 279.4),
            "Legal" => (215.9, 355.6),
            _ => (210.0, 297.0), // A4
        };
        let (w, h) = if self.landscape {
            (h_mm, w_mm)
        } else {
            (w_mm, h_mm)
        };
        (w / 25.4, h / 25.4)
    }

    pub fn validate(&self) -> Self {
        let paper = match self.paper.as_str() {
            "A4" | "A3" | "B5" | "Letter" | "Legal" => self.paper.clone(),
            _ => "A4".to_string(),
        };
        let clamp_m = |v: f64| if v.is_finite() { v.clamp(0.0, 60.0) } else { 16.0 };
        Self {
            paper,
            landscape: self.landscape,
            margin: MarginMm {
                top: clamp_m(self.margin.top),
                right: clamp_m(self.margin.right),
                bottom: clamp_m(self.margin.bottom),
                left: clamp_m(self.margin.left),
            },
            header: self.header,
            header_text: self.header_text.clone(),
            header_pos: self.header_pos,
            page_numbers: self.page_numbers,
            page_break: self.page_break,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportHtmlResult {
    pub path: String,
    pub missing_images: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPdfResult {
    pub path: String,
    pub missing_images: Vec<String>,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchEvent {
    pub kind: String, // "changed" | "removed" | "created"
    pub paths: Vec<String>,
}
