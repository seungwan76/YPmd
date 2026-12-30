pub mod config;
pub mod dialogs;
pub mod pdf_print;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, CONTROLS};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::http::{header::CONTENT_TYPE, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State};
use ypmd_core::assets;
use ypmd_core::export;
use ypmd_core::mdtable;
use ypmd_core::notefs::watch::VaultWatcher;
use ypmd_core::notefs::{relink, sha256_hex, trash, Root, Session};
use ypmd_core::render;
use ypmd_core::search;
use ypmd_core::textdelta;
use ypmd_core::{
    Backlink, DocChangeStatus, DocInfo, DocLineHit, ExportHtmlResult, ExportPdfResult, LinkItem,
    MovePlan, MoveResult, PdfOptions, RenamePlan, RenderOutput, SaveResult, SearchQuery,
    TableData, TableSpan, TagCount, TextDelta, TrashInfo, TreeNode,
};

use crate::config::AppConfig;
use crate::dialogs::FileFilter;

const ASSET_PATH_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'#')
    .add(b'?')
    .add(b'%')
    .add(b'<')
    .add(b'>');

fn root_id(root: &Root) -> String {
    let key = root.canon().to_string_lossy().to_lowercase();
    sha256_hex(key.as_bytes())[..16].to_string()
}

fn canon_key(root: &Root) -> String {
    root.canon().to_string_lossy().to_lowercase()
}

pub(crate) struct PreviewCache {
    folder_path: String,
    doc_rel: String,
    text: String,
    version: u64,
}

impl Default for PreviewCache {
    fn default() -> Self {
        Self {
            folder_path: String::new(),
            doc_rel: String::new(),
            text: String::new(),
            version: 0,
        }
    }
}

pub struct AppState {
    pub session: Mutex<Session>,
    pub roots: Mutex<Vec<Root>>,
    pub watchers: Mutex<HashMap<String, VaultWatcher>>,
    pub config: Mutex<AppConfig>,
    pub(crate) preview: Mutex<PreviewCache>,
    pub last_pdf_path: Mutex<Option<PathBuf>>,
    pub last_export_path: Mutex<Option<PathBuf>>,
}

impl AppState {
    fn new(initial_cfg: AppConfig) -> Self {
        Self {
            session: Mutex::new(Session::new()),
            roots: Mutex::new(Vec::new()),
            watchers: Mutex::new(HashMap::new()),
            config: Mutex::new(initial_cfg),
            preview: Mutex::new(PreviewCache::default()),
            last_pdf_path: Mutex::new(None),
            last_export_path: Mutex::new(None),
        }
    }

    fn resolve_root(&self, folder_path: Option<&str>) -> Result<Root, String> {
        let g = self.roots.lock().map_err(|_| "폴더 목록 잠금 오류")?;
        if let Some(req) = folder_path.filter(|s| !s.trim().is_empty()) {
            let req_path = std::path::Path::new(req);
            let req_canon = req_path
                .canonicalize()
                .map(|p| p.to_string_lossy().to_lowercase())
                .unwrap_or_else(|_| req.to_lowercase());
            if let Some(found) = g.iter().find(|r| {
                canon_key(r) == req_canon
                    || r.dir().to_string_lossy().eq_ignore_ascii_case(req)
            }) {
                return Ok(found.clone());
            }
            return Err(format!("열려 있지 않은 폴더입니다: {req}"));
        }
        g.first()
            .cloned()
            .ok_or_else(|| "노트 폴더가 열려 있지 않습니다".into())
    }

    fn all_roots(&self) -> Vec<Root> {
        self.roots.lock().map(|g| g.clone()).unwrap_or_default()
    }

    fn find_root_by_id(&self, id: &str) -> Option<Root> {
        let g = self.roots.lock().ok()?;
        g.iter().find(|r| root_id(r) == id).cloned()
    }

    fn current_doc_rel(&self) -> Option<String> {
        self.session
            .lock()
            .ok()
            .and_then(|g| g.current_path().map(ToString::to_string))
    }

    fn persist_open_folders(&self) {
        let list: Vec<String> = self
            .roots
            .lock()
            .map(|g| {
                g.iter()
                    .map(|r| r.dir().to_string_lossy().to_string())
                    .collect()
            })
            .unwrap_or_default();
        if let Ok(mut cfg) = self.config.lock() {
            cfg.last_folder = list.last().cloned();
            cfg.open_folders = list;
            let _ = config::save(&cfg);
        }
    }
}

fn preview_image_url_for_root(rid: &str, doc_rel: &str, raw_src: &str) -> Option<String> {
    let resolved = assets::resolve_src(doc_rel, raw_src)?;
    let encoded = resolved
        .split('/')
        .map(|s| utf8_percent_encode(s, ASSET_PATH_SET).to_string())
        .collect::<Vec<_>>()
        .join("/");
    Some(format!("http://ypmd-asset.localhost/r/{rid}/{encoded}"))
}

fn start_watcher_for(app: &AppHandle, state: &AppState, root: &Root) {
    let key = canon_key(root);
    if let Ok(wg) = state.watchers.lock() {
        if wg.contains_key(&key) {
            return;
        }
    }
    let app_handle = app.clone();
    if let Ok(watcher) = VaultWatcher::start(root.dir(), move |ev| {
        let _ = app_handle.emit("notes:changed", ev);
    }) {
        if let Ok(mut wg) = state.watchers.lock() {
            wg.insert(key, watcher);
        }
    }
}

fn owner_hwnd(app: &AppHandle) -> isize {
    #[cfg(target_os = "windows")]
    {
        if let Some(w) = app.get_webview_window("main") {
            if let Ok(hwnd) = w.hwnd() {
                return hwnd.0 as isize;
            }
        }
    }
    let _ = app;
    0
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FolderInfo {
    path: String,
    name: String,
    tree: Vec<TreeNode>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MultiSearchHit {
    folder_path: String,
    folder_name: String,
    path: String,
    name: String,
    title_match: bool,
    path_marks: Vec<ypmd_core::TextMark>,
    line: usize,
    snippet: String,
    marks: Vec<ypmd_core::TextMark>,
    match_count: usize,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MultiSearchResponse {
    hits: Vec<MultiSearchHit>,
    total_docs: usize,
    scan_ms: f64,
    truncated: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DropOpenResult {
    kind: String, // "folder" | "doc" | "image"
    folder: Option<FolderInfo>,
    doc_rel: Option<String>,
    image_link: Option<String>,
    image_alt: Option<String>,
}

// =========================================================================
// Config & Multi-Folder commands
// =========================================================================

#[tauri::command]
fn get_config(state: State<'_, Arc<AppState>>) -> Result<AppConfig, String> {
    state.config.lock().map(|g| g.clone()).map_err(|_| "설정 잠금 오류".into())
}

#[tauri::command]
fn save_config(state: State<'_, Arc<AppState>>, config: AppConfig) -> Result<AppConfig, String> {
    let mut clean = config;
    clean.pdf = clean.pdf.validate();
    config::save(&clean)?;
    if let Ok(mut g) = state.config.lock() {
        *g = clean.clone();
    }
    Ok(clean)
}

#[tauri::command]
async fn choose_folder(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Option<FolderInfo>, String> {
    let hwnd = owner_hwnd(&app);
    let picked = tokio::task::spawn_blocking(move || {
        dialogs::pick_folder_dialog(hwnd, "노트 폴더 추가 열기 (YPmd)")
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(dir) = picked else {
        return Ok(None);
    };
    open_folder_impl(&app, &state, dir.to_string_lossy().to_string()).map(Some)
}

#[tauri::command]
fn open_folder(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<FolderInfo, String> {
    open_folder_impl(&app, &state, path)
}

fn open_folder_impl(
    app: &AppHandle,
    state: &AppState,
    path: String,
) -> Result<FolderInfo, String> {
    let root = Root::open(&path).map_err(|e| e.to_string())?;
    let key = canon_key(&root);
    let is_new;
    {
        let mut roots = state.roots.lock().map_err(|_| "폴더 목록 잠금 오류")?;
        if let Some(existing) = roots.iter().find(|r| canon_key(r) == key) {
            let info = FolderInfo {
                path: existing.dir().to_string_lossy().to_string(),
                name: existing.name().to_string(),
                tree: existing.tree(),
            };
            return Ok(info);
        }
        roots.push(root.clone());
        is_new = true;
    }
    if is_new {
        if let Ok(mut sess) = state.session.lock() {
            if sess.root().is_none() {
                let _ = sess.open_root(root.dir());
            }
        }
        start_watcher_for(app, state, &root);
        state.persist_open_folders();
    }
    Ok(FolderInfo {
        path: root.dir().to_string_lossy().to_string(),
        name: root.name().to_string(),
        tree: root.tree(),
    })
}

#[tauri::command]
fn close_folder(state: State<'_, Arc<AppState>>, path: String) -> Result<Vec<FolderInfo>, String> {
    let req_canon = std::path::Path::new(&path)
        .canonicalize()
        .map(|p| p.to_string_lossy().to_lowercase())
        .unwrap_or_else(|_| path.to_lowercase());
    let removed_key = {
        let mut roots = state.roots.lock().map_err(|_| "폴더 목록 잠금 오류")?;
        let mut rk = None;
        roots.retain(|r| {
            let hit = canon_key(r) == req_canon
                || r.dir().to_string_lossy().eq_ignore_ascii_case(&path);
            if hit {
                rk = Some(canon_key(r));
            }
            !hit
        });
        rk
    };
    if let Some(k) = removed_key {
        if let Ok(mut wg) = state.watchers.lock() {
            wg.remove(&k);
        }
    }
    state.persist_open_folders();
    let list = state
        .all_roots()
        .into_iter()
        .map(|r| FolderInfo {
            path: r.dir().to_string_lossy().to_string(),
            name: r.name().to_string(),
            tree: r.tree(),
        })
        .collect();
    Ok(list)
}

#[tauri::command]
fn get_folders(state: State<'_, Arc<AppState>>) -> Vec<FolderInfo> {
    state
        .all_roots()
        .into_iter()
        .map(|r| FolderInfo {
            path: r.dir().to_string_lossy().to_string(),
            name: r.name().to_string(),
            tree: r.tree(),
        })
        .collect()
}

#[tauri::command]
fn get_tree(
    state: State<'_, Arc<AppState>>,
    folder_path: Option<String>,
) -> Result<Vec<TreeNode>, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    Ok(root.tree())
}

#[tauri::command]
fn open_data_folder(
    state: State<'_, Arc<AppState>>,
    folder_path: Option<String>,
) -> Result<(), String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    dialogs::open_folder_in_explorer(root.dir())
}

#[tauri::command]
fn open_dropped_path(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
    active_folder: Option<String>,
    active_doc: Option<String>,
) -> Result<DropOpenResult, String> {
    let p = std::path::PathBuf::from(&path);
    if !p.exists() {
        return Err("파일 또는 폴더를 찾을 수 없습니다".into());
    }
    if p.is_dir() {
        let info = open_folder_impl(&app, &state, p.to_string_lossy().to_string())?;
        return Ok(DropOpenResult {
            kind: "folder".into(),
            folder: Some(info),
            doc_rel: None,
            image_link: None,
            image_alt: None,
        });
    }
    let file_name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    if ypmd_core::notefs::names::is_doc_name(&file_name) {
        let canon_file = p.canonicalize().unwrap_or_else(|_| p.clone());
        // Prefer an already-open folder that contains this file
        for r in state.all_roots() {
            if let Ok(rel) = canon_file.strip_prefix(r.canon()) {
                return Ok(DropOpenResult {
                    kind: "doc".into(),
                    folder: Some(FolderInfo {
                        path: r.dir().to_string_lossy().to_string(),
                        name: r.name().to_string(),
                        tree: r.tree(),
                    }),
                    doc_rel: Some(rel.to_string_lossy().replace('\\', "/")),
                    image_link: None,
                    image_alt: None,
                });
            }
        }
        // Otherwise open parent directory as an additional folder
        let parent = p
            .parent()
            .ok_or_else(|| "상위 폴더를 찾을 수 없습니다".to_string())?;
        let info = open_folder_impl(&app, &state, parent.to_string_lossy().to_string())?;
        return Ok(DropOpenResult {
            kind: "doc".into(),
            folder: Some(info),
            doc_rel: Some(file_name),
            image_link: None,
            image_alt: None,
        });
    }
    if assets::is_image_name(&file_name) {
        let root = state.resolve_root(active_folder.as_deref())?;
        let doc_rel = active_doc
            .or_else(|| state.current_doc_rel())
            .ok_or_else(|| "이미지를 삽입하려면 먼저 문서를 열어 주세요".to_string())?;
        let bytes = std::fs::read(&p).map_err(|e| format!("이미지 읽기 실패: {e}"))?;
        let link = root
            .save_image(&doc_rel, &bytes, Some(&file_name))
            .map_err(|e| e.to_string())?;
        let alt = p
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "이미지".into());
        return Ok(DropOpenResult {
            kind: "image".into(),
            folder: None,
            doc_rel: None,
            image_link: Some(link),
            image_alt: Some(alt),
        });
    }
    Err("폴더, Markdown(.md), 또는 이미지 파일만 드래그 앤 드롭으로 열 수 있습니다.".into())
}

// =========================================================================
// Document CRUD & Conflict commands
// =========================================================================

#[tauri::command]
fn open_doc(
    state: State<'_, Arc<AppState>>,
    path: String,
    folder_path: Option<String>,
) -> Result<DocInfo, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    let info = root.read_doc_info(&path).map_err(|e| e.to_string())?;
    if let Ok(mut pv) = state.preview.lock() {
        pv.folder_path = root.dir().to_string_lossy().to_string();
        pv.doc_rel = info.path.clone();
        pv.text = info.text.clone();
        pv.version = 1;
    }
    if let Ok(mut sess) = state.session.lock() {
        let _ = sess.open_root(root.dir());
        let _ = sess.open_doc(&info.path);
    }
    Ok(info)
}

#[tauri::command]
fn close_doc(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    if let Ok(mut sess) = state.session.lock() {
        sess.close_doc();
    }
    if let Ok(mut pv) = state.preview.lock() {
        *pv = PreviewCache::default();
    }
    Ok(())
}

#[tauri::command]
fn new_doc(
    state: State<'_, Arc<AppState>>,
    parent_dir: String,
    name: String,
    initial_text: Option<String>,
    folder_path: Option<String>,
) -> Result<DocInfo, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    let body = initial_text.unwrap_or_else(|| {
        let title = name.trim().trim_end_matches(".md").trim_end_matches(".markdown");
        format!("# {title}\n\n")
    });
    let info = root
        .create_doc(&parent_dir, &name, &body)
        .map_err(|e| e.to_string())?;
    Ok(info)
}

#[tauri::command]
fn new_folder(
    state: State<'_, Arc<AppState>>,
    parent_dir: String,
    name: String,
    folder_path: Option<String>,
) -> Result<String, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    root.create_folder(&parent_dir, &name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn save_doc_at(
    state: State<'_, Arc<AppState>>,
    path: String,
    text: String,
    expected_digest: Option<String>,
    force: Option<bool>,
    folder_path: Option<String>,
) -> Result<SaveResult, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    let abs = root.abs_checked(&path).map_err(|e| e.to_string())?;
    if !force.unwrap_or(false) {
        if let Some(exp) = expected_digest.as_deref() {
            if let Ok(bytes) = std::fs::read(&abs) {
                let disk_digest = sha256_hex(&bytes);
                if disk_digest != exp {
                    return Err(format!("CONFLICT:{disk_digest}"));
                }
            }
        }
    }
    let bytes = text.as_bytes();
    ypmd_core::notefs::write_atomic(&abs, bytes).map_err(|e| e.to_string())?;
    let digest = sha256_hex(bytes);
    let modified_ms = ypmd_core::notefs::file_modified_ms(&abs);
    Ok(SaveResult {
        path,
        digest,
        modified_ms,
    })
}

#[tauri::command]
fn check_doc_change(
    state: State<'_, Arc<AppState>>,
    path: String,
    expected_digest: String,
    folder_path: Option<String>,
) -> Result<DocChangeStatus, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    let Ok(abs) = root.abs_checked(&path) else {
        return Ok(DocChangeStatus {
            status: "missing".to_string(),
            disk_digest: None,
        });
    };
    if !abs.is_file() {
        return Ok(DocChangeStatus {
            status: "missing".to_string(),
            disk_digest: None,
        });
    }
    let Ok(bytes) = std::fs::read(&abs) else {
        return Ok(DocChangeStatus {
            status: "missing".to_string(),
            disk_digest: None,
        });
    };
    let disk_digest = sha256_hex(&bytes);
    if disk_digest != expected_digest {
        Ok(DocChangeStatus {
            status: "modified".to_string(),
            disk_digest: Some(disk_digest),
        })
    } else {
        Ok(DocChangeStatus {
            status: "ok".to_string(),
            disk_digest: Some(disk_digest),
        })
    }
}

// =========================================================================
// Move / Rename / Trash (with relink plans)
// =========================================================================

#[tauri::command]
fn plan_rename(
    state: State<'_, Arc<AppState>>,
    path: String,
    new_name: String,
    folder_path: Option<String>,
) -> Result<RenamePlan, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    relink::plan_rename(&root, &path, &new_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn execute_rename(
    state: State<'_, Arc<AppState>>,
    src: String,
    new_path: String,
    digest: Option<String>,
    folder_path: Option<String>,
) -> Result<MoveResult, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    relink::execute_move_or_rename(&root, &src, &new_path, digest.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn plan_move(
    state: State<'_, Arc<AppState>>,
    src: String,
    dest_dir: String,
    folder_path: Option<String>,
) -> Result<MovePlan, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    relink::plan_move(&root, &src, &dest_dir).map_err(|e| e.to_string())
}

#[tauri::command]
fn execute_move(
    state: State<'_, Arc<AppState>>,
    src: String,
    new_path: String,
    digest: Option<String>,
    folder_path: Option<String>,
) -> Result<MoveResult, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    relink::execute_move_or_rename(&root, &src, &new_path, digest.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn trash_info(
    state: State<'_, Arc<AppState>>,
    path: String,
    folder_path: Option<String>,
) -> Result<TrashInfo, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    trash::trash_info(&root, &path).map_err(|e| e.to_string())
}

fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let to = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &to)?;
        } else {
            std::fs::copy(entry.path(), to)?;
        }
    }
    Ok(())
}

fn unique_copy_name(parent: &std::path::Path, orig_name: &str, is_dir: bool) -> String {
    let (stem, ext) = if is_dir {
        (orig_name.to_string(), String::new())
    } else if let Some((s, e)) = orig_name.rsplit_once('.') {
        (s.to_string(), format!(".{e}"))
    } else {
        (orig_name.to_string(), String::new())
    };
    let candidate = format!("{stem} (복사){ext}");
    if !parent.join(&candidate).exists() {
        return candidate;
    }
    for i in 2..=999 {
        let name = format!("{stem} (복사 {i}){ext}");
        if !parent.join(&name).exists() {
            return name;
        }
    }
    format!("{stem} (복사 {}){ext}", chrono::Utc::now().timestamp_millis())
}

#[tauri::command]
fn duplicate_doc(
    state: State<'_, Arc<AppState>>,
    path: String,
    folder_path: Option<String>,
) -> Result<String, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    let abs_src = root.abs_checked(&path).map_err(|e| e.to_string())?;
    if !abs_src.exists() {
        return Err("복사할 항목을 찾을 수 없습니다".into());
    }
    let parent_rel = ypmd_core::notefs::names::parent_rel(&path);
    let parent_abs = root.abs_checked(parent_rel).map_err(|e| e.to_string())?;
    let orig_name = ypmd_core::notefs::names::base_name(&path);
    let is_dir = abs_src.is_dir();
    let new_name = unique_copy_name(&parent_abs, orig_name, is_dir);
    let new_rel = ypmd_core::notefs::names::join_rel(parent_rel, &new_name);
    let abs_dst = root.abs_checked(&new_rel).map_err(|e| e.to_string())?;
    if is_dir {
        copy_dir_recursive(&abs_src, &abs_dst).map_err(|e| format!("폴더 복사 실패: {e}"))?;
    } else {
        std::fs::copy(&abs_src, &abs_dst).map_err(|e| format!("파일 복사 실패: {e}"))?;
    }
    Ok(new_rel)
}

#[tauri::command]
fn transfer_node(
    state: State<'_, Arc<AppState>>,
    src_folder: String,
    src_path: String,
    dest_folder: String,
    dest_dir: String,
    copy_only: bool,
) -> Result<String, String> {
    let src_root = state.resolve_root(Some(&src_folder))?;
    let dst_root = state.resolve_root(Some(&dest_folder))?;
    let norm_src = ypmd_core::notefs::names::normalize_rel(&src_path).map_err(|e| e.to_string())?;
    let norm_dest_dir =
        ypmd_core::notefs::names::normalize_rel(&dest_dir).map_err(|e| e.to_string())?;
    if norm_src.is_empty() {
        return Err("루트 폴더 자체는 이동하거나 복사할 수 없습니다".into());
    }
    let abs_src = src_root.abs_checked(&norm_src).map_err(|e| e.to_string())?;
    if !abs_src.exists() {
        return Err("원본 파일 또는 폴더를 찾을 수 없습니다".into());
    }
    let is_dir = abs_src.is_dir();
    let same_root = canon_key(&src_root) == canon_key(&dst_root);
    if is_dir && same_root && ypmd_core::notefs::names::within(&norm_dest_dir, &norm_src) {
        return Err("폴더를 자기 자신이나 하위 폴더로 옮길 수 없습니다".into());
    }
    let name = ypmd_core::notefs::names::base_name(&norm_src);
    let mut new_rel = ypmd_core::notefs::names::join_rel(&norm_dest_dir, name);
    let mut abs_dst = dst_root.abs_checked(&new_rel).map_err(|e| e.to_string())?;
    if abs_dst.exists() {
        if copy_only {
            let parent_abs = dst_root
                .abs_checked(&norm_dest_dir)
                .map_err(|e| e.to_string())?;
            let uname = unique_copy_name(&parent_abs, name, is_dir);
            new_rel = ypmd_core::notefs::names::join_rel(&norm_dest_dir, &uname);
            abs_dst = dst_root.abs_checked(&new_rel).map_err(|e| e.to_string())?;
        } else {
            return Err(format!("대상 위치에 이미 같은 이름이 있습니다: {new_rel}"));
        }
    }
    if let Some(parent) = abs_dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if copy_only {
        if is_dir {
            copy_dir_recursive(&abs_src, &abs_dst).map_err(|e| format!("폴더 복사 실패: {e}"))?;
        } else {
            std::fs::copy(&abs_src, &abs_dst).map_err(|e| format!("파일 복사 실패: {e}"))?;
        }
    } else if std::fs::rename(&abs_src, &abs_dst).is_err() {
        // Cross-drive move fallback: copy then remove source
        if is_dir {
            copy_dir_recursive(&abs_src, &abs_dst).map_err(|e| format!("폴더 이동 실패: {e}"))?;
            std::fs::remove_dir_all(&abs_src).map_err(|e| format!("원본 폴더 삭제 실패: {e}"))?;
        } else {
            std::fs::copy(&abs_src, &abs_dst).map_err(|e| format!("파일 이동 실패: {e}"))?;
            std::fs::remove_file(&abs_src).map_err(|e| format!("원본 파일 삭제 실패: {e}"))?;
        }
    }
    Ok(new_rel)
}

#[tauri::command]
fn move_to_trash(
    state: State<'_, Arc<AppState>>,
    path: String,
    folder_path: Option<String>,
) -> Result<(), String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    trash::move_to_trash(&root, &path).map_err(|e| e.to_string())
}

// =========================================================================
// Backlinks, Links, Multi-Folder Search, Tags
// =========================================================================

#[tauri::command]
fn get_backlinks(
    state: State<'_, Arc<AppState>>,
    path: String,
    folder_path: Option<String>,
) -> Result<Vec<Backlink>, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    Ok(relink::backlinks(&root, &path))
}

#[tauri::command]
fn get_link_items(
    state: State<'_, Arc<AppState>>,
    from_doc: String,
    folder_path: Option<String>,
) -> Result<Vec<LinkItem>, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    Ok(relink::link_items(&root, &from_doc))
}

#[tauri::command]
fn get_doc_link(from_doc: String, target_doc: String) -> String {
    relink::doc_link(&from_doc, &target_doc)
}

#[tauri::command]
async fn search_notes(
    state: State<'_, Arc<AppState>>,
    query: SearchQuery,
) -> Result<MultiSearchResponse, String> {
    let roots = state.all_roots();
    if roots.is_empty() {
        return Err("노트 폴더가 열려 있지 않습니다".into());
    }
    tokio::task::spawn_blocking(move || {
        let mut all_hits = Vec::new();
        let mut total_docs = 0usize;
        let mut scan_ms = 0.0f64;
        let mut truncated = false;
        for r in &roots {
            let res = search::search(r, &query).map_err(|e| e.to_string())?;
            total_docs += res.total_docs;
            scan_ms += res.scan_ms;
            truncated |= res.truncated;
            let fp = r.dir().to_string_lossy().to_string();
            let fn_name = r.name().to_string();
            for h in res.hits {
                all_hits.push(MultiSearchHit {
                    folder_path: fp.clone(),
                    folder_name: fn_name.clone(),
                    path: h.path,
                    name: h.name,
                    title_match: h.title_match,
                    path_marks: h.path_marks,
                    line: h.line,
                    snippet: h.snippet,
                    marks: h.marks,
                    match_count: h.match_count,
                });
            }
        }
        all_hits.sort_by(|a, b| {
            b.title_match
                .cmp(&a.title_match)
                .then_with(|| b.match_count.cmp(&a.match_count))
                .then_with(|| a.folder_name.cmp(&b.folder_name))
                .then_with(|| a.path.cmp(&b.path))
        });
        let max_res = query.max_results.unwrap_or(200);
        if all_hits.len() > max_res {
            all_hits.truncate(max_res);
            truncated = true;
        }
        Ok(MultiSearchResponse {
            hits: all_hits,
            total_docs,
            scan_ms,
            truncated,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn search_doc_lines(
    text: String,
    query: String,
    regex: bool,
    case_sensitive: Option<bool>,
) -> Result<Vec<DocLineHit>, String> {
    search::doc_lines(&text, &query, regex, case_sensitive.unwrap_or(false))
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_tags(
    state: State<'_, Arc<AppState>>,
    folder_path: Option<String>,
) -> Result<Vec<TagCount>, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    tokio::task::spawn_blocking(move || search::tags(&root))
        .await
        .map_err(|e| e.to_string())
}

// =========================================================================
// Image paste / insert
// =========================================================================

#[tauri::command]
fn paste_image(
    state: State<'_, Arc<AppState>>,
    data_base64: String,
    hint_name: Option<String>,
    folder_path: Option<String>,
    doc_rel: Option<String>,
) -> Result<String, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    let target_doc = doc_rel
        .or_else(|| state.current_doc_rel())
        .ok_or_else(|| "먼저 문서를 열어 주세요".to_string())?;
    let raw_b64 = data_base64
        .split_once(',')
        .map(|(_, rest)| rest)
        .unwrap_or(&data_base64);
    let bytes = BASE64
        .decode(raw_b64.trim())
        .map_err(|e| format!("이미지 디코딩 실패: {e}"))?;
    root.save_image(&target_doc, &bytes, hint_name.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn insert_image_file(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    folder_path: Option<String>,
    doc_rel: Option<String>,
) -> Result<Option<String>, String> {
    let root = state.resolve_root(folder_path.as_deref())?;
    let target_doc = doc_rel
        .or_else(|| state.current_doc_rel())
        .ok_or_else(|| "먼저 문서를 열어 주세요".to_string())?;
    let hwnd = owner_hwnd(&app);
    let init_dir = root.dir().to_path_buf();
    let picked = tokio::task::spawn_blocking(move || {
        dialogs::show_open_file_dialog(
            hwnd,
            "이미지 파일 삽입",
            Some(&init_dir),
            &[FileFilter {
                name: "이미지 파일 (*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp)".into(),
                extensions: vec![
                    "png".into(),
                    "jpg".into(),
                    "jpeg".into(),
                    "gif".into(),
                    "webp".into(),
                    "bmp".into(),
                ],
            }],
        )
    })
    .await
    .map_err(|e| e.to_string())??;

    let Some(img_path) = picked else {
        return Ok(None);
    };
    let bytes = std::fs::read(&img_path).map_err(|e| format!("이미지 읽기 실패: {e}"))?;
    let hint = img_path
        .file_name()
        .and_then(|n| n.to_str())
        .map(ToString::to_string);
    let link = root
        .save_image(&target_doc, &bytes, hint.as_deref())
        .map_err(|e| e.to_string())?;
    Ok(Some(link))
}

// =========================================================================
// Preview rendering (Full + UTF-16 Delta) & Table editing
// =========================================================================

#[tauri::command]
fn render_full(
    state: State<'_, Arc<AppState>>,
    doc_rel: String,
    text: String,
    version: u64,
    folder_path: Option<String>,
) -> Result<RenderOutput, String> {
    let root = state.resolve_root(folder_path.as_deref()).ok();
    let rid = root.as_ref().map(root_id).unwrap_or_default();
    let fp = root
        .as_ref()
        .map(|r| r.dir().to_string_lossy().to_string())
        .unwrap_or_default();
    if let Ok(mut pv) = state.preview.lock() {
        pv.folder_path = fp;
        pv.doc_rel = doc_rel.clone();
        pv.text = text.clone();
        pv.version = version;
    }
    Ok(render::render(&text, &doc_rel, version, |d, s| {
        preview_image_url_for_root(&rid, d, s)
    }))
}

#[tauri::command]
fn render_delta(
    state: State<'_, Arc<AppState>>,
    doc_rel: String,
    deltas: Vec<TextDelta>,
    version: u64,
    folder_path: Option<String>,
) -> Result<RenderOutput, String> {
    let root = state.resolve_root(folder_path.as_deref()).ok();
    let rid = root.as_ref().map(root_id).unwrap_or_default();
    let fp = root
        .as_ref()
        .map(|r| r.dir().to_string_lossy().to_string())
        .unwrap_or_default();
    let text = {
        let mut pv = state.preview.lock().map_err(|_| "미리보기 잠금 오류")?;
        if pv.doc_rel != doc_rel || pv.folder_path != fp {
            return Err("DESYNC".into());
        }
        let updated = textdelta::apply(&pv.text, &deltas).map_err(|e| e.to_string())?;
        pv.text = updated.clone();
        pv.version = version;
        updated
    };
    Ok(render::render(&text, &doc_rel, version, |d, s| {
        preview_image_url_for_root(&rid, d, s)
    }))
}

#[tauri::command]
fn table_at(text: String, line: usize) -> Option<TableSpan> {
    mdtable::find_at(&text, line)
}

#[tauri::command]
fn table_insert(text: String, line: usize, table: TableData) -> String {
    mdtable::insert(&text, line, &table)
}

#[tauri::command]
fn table_apply(
    text: String,
    start_line: usize,
    end_line: usize,
    table: TableData,
) -> Result<String, String> {
    mdtable::replace(&text, start_line, end_line, &table).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let lower = url.trim().to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:"))
    {
        return Err("허용되지 않는 URL 스킴입니다".into());
    }
    tauri_plugin_opener::open_url(&url, None::<&str>).map_err(|e| e.to_string())
}

// =========================================================================
// HTML & Native WebView2 PDF Export (with pre-rendered Mermaid SVGs)
// =========================================================================

fn doc_title_from_rel(doc_rel: &str) -> String {
    let name = doc_rel.rsplit('/').next().unwrap_or(doc_rel);
    name.strip_suffix(".md")
        .or_else(|| name.strip_suffix(".MD"))
        .or_else(|| name.strip_suffix(".markdown"))
        .unwrap_or(name)
        .to_string()
}

#[tauri::command]
async fn export_html(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    markdown: String,
    doc_rel: String,
    pdf_options: Option<PdfOptions>,
    folder_path: Option<String>,
    mermaid_svgs: Option<Vec<String>>,
) -> Result<Option<ExportHtmlResult>, String> {
    let root = state.resolve_root(folder_path.as_deref()).ok();
    let title = doc_title_from_rel(&doc_rel);
    let default_name = format!("{title}.html");
    let init_dir = root.as_ref().map(|r| r.dir().to_path_buf());
    let hwnd = owner_hwnd(&app);

    let target = tokio::task::spawn_blocking(move || {
        dialogs::show_save_file_dialog(
            hwnd,
            "HTML로 내보내기",
            &default_name,
            init_dir.as_deref(),
            &[FileFilter {
                name: "HTML 문서 (*.html)".into(),
                extensions: vec!["html".into()],
            }],
        )
    })
    .await
    .map_err(|e| e.to_string())??;

    let Some(out_path) = target else {
        return Ok(None);
    };
    let opts = pdf_options.unwrap_or_else(|| {
        state
            .config
            .lock()
            .map(|c| c.pdf.clone())
            .unwrap_or_default()
    });
    let svgs = mermaid_svgs.unwrap_or_default();
    let (page, missing) =
        export::build_page_with_mermaid(&markdown, &doc_rel, &title, root.as_ref(), &opts, &svgs);
    ypmd_core::notefs::write_atomic(&out_path, page.as_bytes()).map_err(|e| e.to_string())?;
    if let Ok(mut g) = state.last_export_path.lock() {
        *g = Some(out_path.clone());
    }
    Ok(Some(ExportHtmlResult {
        path: out_path.to_string_lossy().to_string(),
        missing_images: missing,
    }))
}

#[tauri::command]
async fn export_pdf(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    markdown: String,
    doc_rel: String,
    pdf_options: PdfOptions,
    folder_path: Option<String>,
    mermaid_svgs: Option<Vec<String>>,
) -> Result<Option<ExportPdfResult>, String> {
    let root = state.resolve_root(folder_path.as_deref()).ok();
    let title = doc_title_from_rel(&doc_rel);
    let default_name = format!("{title}.pdf");
    let init_dir = root.as_ref().map(|r| r.dir().to_path_buf());
    let hwnd = owner_hwnd(&app);

    let target = tokio::task::spawn_blocking(move || {
        dialogs::show_save_file_dialog(
            hwnd,
            "PDF로 내보내기",
            &default_name,
            init_dir.as_deref(),
            &[FileFilter {
                name: "PDF 문서 (*.pdf)".into(),
                extensions: vec!["pdf".into()],
            }],
        )
    })
    .await
    .map_err(|e| e.to_string())??;

    let Some(out_path) = target else {
        return Ok(None);
    };

    let valid_opts = pdf_options.validate();
    if let Ok(mut cfg) = state.config.lock() {
        cfg.pdf = valid_opts.clone();
        let _ = config::save(&cfg);
    }

    let svgs = mermaid_svgs.unwrap_or_default();
    let (html, missing) =
        export::build_page_with_mermaid(&markdown, &doc_rel, &title, root.as_ref(), &valid_opts, &svgs);
    let elapsed_ms = pdf_print::export_html_to_pdf(&app, &html, &out_path, &valid_opts).await?;

    if let Ok(mut g) = state.last_pdf_path.lock() {
        *g = Some(out_path.clone());
    }
    Ok(Some(ExportPdfResult {
        path: out_path.to_string_lossy().to_string(),
        missing_images: missing,
        elapsed_ms,
    }))
}

#[tauri::command]
fn reveal_file(path: String) -> Result<(), String> {
    dialogs::reveal_file_in_explorer(std::path::Path::new(&path))
}

#[tauri::command]
fn open_file(path: String) -> Result<(), String> {
    tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| e.to_string())
}

// =========================================================================
// App Entry
// =========================================================================

pub fn run() {
    let profile_dir = config::profile_dir();
    let _ = config::temp_dir();
    std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &profile_dir);

    let cfg = config::load();
    let state = Arc::new(AppState::new(cfg));
    let state_for_proto = Arc::clone(&state);

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .setup(move |app| {
            let mut win_builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("ypmd.html".into()),
            )
            .title("YPmd — Markdown Note Editor")
            .data_directory(profile_dir.clone())
            .inner_size(1320.0, 860.0)
            .min_inner_size(840.0, 560.0)
            .resizable(true)
            .center();
            if let Some(icon) = app.default_window_icon() {
                win_builder = win_builder.icon(icon.clone())?;
            }
            let main_win = win_builder.build()?;
            let win_for_drop = main_win.clone();
            main_win.on_window_event(move |event| {
                if let tauri::WindowEvent::DragDrop(dd) = event {
                    let payload = match dd {
                        tauri::DragDropEvent::Enter { paths, .. } => serde_json::json!({
                            "type": "enter",
                            "paths": paths.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>(),
                        }),
                        tauri::DragDropEvent::Over { .. } => serde_json::json!({
                            "type": "over",
                        }),
                        tauri::DragDropEvent::Leave => serde_json::json!({
                            "type": "leave",
                        }),
                        tauri::DragDropEvent::Drop { paths, .. } => serde_json::json!({
                            "type": "drop",
                            "paths": paths.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>(),
                        }),
                        _ => return,
                    };
                    let _ = win_for_drop.emit("ypmd:drag-drop", payload);
                }
            });
            Ok(())
        })
        .register_uri_scheme_protocol("ypmd-asset", move |_ctx, req| {
            let raw_path = req.uri().path().trim_start_matches('/');
            // Support `/r/<root_id>/<rel_path>` for multi-folder isolation
            let (root_opt, rel_raw) = if let Some(rest) = raw_path.strip_prefix("r/") {
                if let Some((rid, rel)) = rest.split_once('/') {
                    (state_for_proto.find_root_by_id(rid), rel)
                } else {
                    (None, "")
                }
            } else {
                (state_for_proto.all_roots().into_iter().next(), raw_path)
            };
            let decoded = percent_decode_str(rel_raw).decode_utf8_lossy().to_string();
            let Some(root) = root_opt else {
                return Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Vec::new())
                    .unwrap();
            };
            let Ok(abs) = root.abs_checked(&decoded) else {
                return Response::builder()
                    .status(StatusCode::FORBIDDEN)
                    .body(Vec::new())
                    .unwrap();
            };
            match std::fs::read(&abs) {
                Ok(bytes) => {
                    let mime = assets::detect(&bytes)
                        .map(|k| k.content_type())
                        .unwrap_or_else(|| assets::content_type_for_name(&decoded));
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(CONTENT_TYPE, mime)
                        .body(bytes)
                        .unwrap()
                }
                Err(_) => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Vec::new())
                    .unwrap(),
            }
        });

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }));
    }

    builder
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            choose_folder,
            open_folder,
            close_folder,
            get_folders,
            open_dropped_path,
            get_tree,
            open_data_folder,
            open_doc,
            close_doc,
            new_doc,
            new_folder,
            save_doc_at,
            check_doc_change,
            plan_rename,
            execute_rename,
            plan_move,
            execute_move,
            trash_info,
            move_to_trash,
            duplicate_doc,
            transfer_node,
            get_backlinks,
            get_link_items,
            get_doc_link,
            search_notes,
            search_doc_lines,
            get_tags,
            paste_image,
            insert_image_file,
            render_full,
            render_delta,
            table_at,
            table_insert,
            table_apply,
            open_external,
            export_html,
            export_pdf,
            reveal_file,
            open_file,
        ])
        .run(tauri::generate_context!())
        .expect("YPmd Tauri application failed to start");
}
