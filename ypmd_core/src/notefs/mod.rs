//! Safe vault filesystem, atomic writes, session conflict detection, and image storage.
//! Mirrors `core/notefs`.

pub mod names;
pub mod relink;
pub mod trash;
pub mod watch;

use crate::assets;
use crate::{
    CoreError, CoreResult, DocChangeStatus, DocInfo, SaveResult, TreeNode,
};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

pub fn file_modified_ms(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Atomically write `data` to `path` using a sibling temp file + flush + rename.
pub fn write_atomic(path: &Path, data: &[u8]) -> CoreResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| CoreError::InvalidPath("상위 폴더가 없습니다".into()))?;
    fs::create_dir_all(parent)?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_name = format!(
        ".ypmd_tmp_{}_{}",
        std::process::id(),
        nanos
    );
    let tmp_path = parent.join(tmp_name);
    {
        let mut f = File::create(&tmp_path)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    #[cfg(target_os = "windows")]
    {
        // `std::fs::rename` replaces existing files on modern Windows Rust stdlib,
        // fallback removes target first only if rename reports PermissionDenied/AlreadyExists.
        if let Err(e) = fs::rename(&tmp_path, path) {
            if path.exists() {
                let _ = fs::remove_file(path);
                if let Err(e2) = fs::rename(&tmp_path, path) {
                    let _ = fs::remove_file(&tmp_path);
                    return Err(CoreError::Io(e2));
                }
            } else {
                let _ = fs::remove_file(&tmp_path);
                return Err(CoreError::Io(e));
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Err(e) = fs::rename(&tmp_path, path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(CoreError::Io(e));
        }
    }
    Ok(())
}

/// Safely write a brand-new file (fails if it already exists).
pub fn write_new(path: &Path, data: &[u8]) -> CoreResult<()> {
    if path.exists() {
        return Err(CoreError::AlreadyExists(
            path.file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
        ));
    }
    let parent = path
        .parent()
        .ok_or_else(|| CoreError::InvalidPath("상위 폴더가 없습니다".into()))?;
    fs::create_dir_all(parent)?;
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    f.write_all(data)?;
    f.sync_all()?;
    Ok(())
}

#[derive(Debug, Clone)]
pub struct Root {
    dir: PathBuf,
    canon: PathBuf,
    name: String,
}

impl Root {
    pub fn open(path: impl AsRef<Path>) -> CoreResult<Self> {
        let dir = path.as_ref().to_path_buf();
        if !dir.is_dir() {
            return Err(CoreError::NotFound(dir.to_string_lossy().to_string()));
        }
        let canon = dir.canonicalize().unwrap_or_else(|_| dir.clone());
        let name = dir
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| dir.to_string_lossy().to_string());
        Ok(Self { dir, canon, name })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn canon(&self) -> &Path {
        &self.canon
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    /// Resolve a relative POSIX path inside this vault and reject path traversal / symlink escapes.
    pub fn abs_checked(&self, rel: &str) -> CoreResult<PathBuf> {
        let norm = names::normalize_rel(rel)?;
        let mut candidate = self.canon.clone();
        if !norm.is_empty() {
            for seg in norm.split('/') {
                candidate.push(seg);
            }
        }
        // If target exists, verify canonicalized path stays inside `self.canon`.
        if candidate.exists() {
            let real = candidate.canonicalize()?;
            if !real.starts_with(&self.canon) {
                return Err(CoreError::OutsideRoot(rel.to_string()));
            }
            return Ok(real);
        }
        // Otherwise verify its deepest existing ancestor stays inside `self.canon`.
        let mut ancestor = candidate.as_path();
        while let Some(p) = ancestor.parent() {
            if p.exists() {
                let real = p.canonicalize()?;
                if !real.starts_with(&self.canon) {
                    return Err(CoreError::OutsideRoot(rel.to_string()));
                }
                break;
            }
            ancestor = p;
        }
        Ok(candidate)
    }

    pub fn tree(&self) -> Vec<TreeNode> {
        self.list_dir("")
    }

    fn list_dir(&self, rel_dir: &str) -> Vec<TreeNode> {
        let Ok(abs_dir) = self.abs_checked(rel_dir) else {
            return Vec::new();
        };
        let Ok(entries) = fs::read_dir(abs_dir) else {
            return Vec::new();
        };
        let mut dirs = Vec::new();
        let mut docs = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if names::is_hidden(&name) {
                continue;
            }
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            let rel = names::join_rel(rel_dir, &name);
            if ft.is_dir() {
                let children = self.list_dir(&rel);
                dirs.push(TreeNode {
                    name,
                    path: rel,
                    kind: "dir".to_string(),
                    children,
                });
            } else if ft.is_file() && names::is_doc_name(&name) {
                docs.push(TreeNode {
                    name,
                    path: rel,
                    kind: "doc".to_string(),
                    children: Vec::new(),
                });
            }
        }
        dirs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        docs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        dirs.extend(docs);
        dirs
    }

    pub fn all_doc_paths(&self) -> Vec<String> {
        let mut out = Vec::new();
        for entry in WalkDir::new(&self.canon)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 {
                    return true;
                }
                let name = e.file_name().to_string_lossy();
                !names::is_hidden(&name)
            })
            .flatten()
        {
            if entry.file_type().is_file() {
                let name = entry.file_name().to_string_lossy();
                if names::is_doc_name(&name) {
                    if let Ok(rel) = entry.path().strip_prefix(&self.canon) {
                        out.push(rel.to_string_lossy().replace('\\', "/"));
                    }
                }
            }
        }
        out.sort();
        out
    }

    pub fn read_doc_raw(&self, rel: &str) -> CoreResult<String> {
        let abs = self.abs_checked(rel)?;
        let bytes = fs::read(&abs)?;
        // Handle UTF-8 with optional BOM cleanly
        let s = String::from_utf8_lossy(&bytes);
        Ok(s.strip_prefix('\u{feff}').unwrap_or(&s).to_string())
    }

    pub fn read_doc_info(&self, rel: &str) -> CoreResult<DocInfo> {
        let norm = names::normalize_rel(rel)?;
        let abs = self.abs_checked(&norm)?;
        if !abs.is_file() {
            return Err(CoreError::NotFound(norm));
        }
        let bytes = fs::read(&abs)?;
        let digest = sha256_hex(&bytes);
        let modified_ms = file_modified_ms(&abs);
        let raw = String::from_utf8_lossy(&bytes);
        let text = raw.strip_prefix('\u{feff}').unwrap_or(&raw).to_string();
        let line_count = text.split('\n').count().max(1);
        Ok(DocInfo {
            name: names::base_name(&norm).to_string(),
            path: norm,
            text,
            digest,
            line_count,
            modified_ms,
        })
    }

    pub fn create_doc(&self, parent_rel: &str, name_raw: &str, initial_text: &str) -> CoreResult<DocInfo> {
        let parent = names::normalize_rel(parent_rel)?;
        let file_name = names::doc_file_name(name_raw)?;
        let rel = names::join_rel(&parent, &file_name);
        let abs = self.abs_checked(&rel)?;
        write_new(&abs, initial_text.as_bytes())?;
        self.read_doc_info(&rel)
    }

    pub fn create_folder(&self, parent_rel: &str, name_raw: &str) -> CoreResult<String> {
        let parent = names::normalize_rel(parent_rel)?;
        let fname = names::folder_name(name_raw)?;
        let rel = names::join_rel(&parent, &fname);
        let abs = self.abs_checked(&rel)?;
        if abs.exists() {
            return Err(CoreError::AlreadyExists(rel));
        }
        fs::create_dir_all(&abs)?;
        Ok(rel)
    }

    /// Save an image into `<doc_dir>/assets/<name>` and return its Markdown relative link path.
    pub fn save_image(
        &self,
        doc_rel: &str,
        bytes: &[u8],
        hint_name: Option<&str>,
    ) -> CoreResult<String> {
        let kind = assets::check(bytes, hint_name)?;
        let d_dir = assets::doc_dir(doc_rel);
        let assets_rel_dir = names::join_rel(d_dir, assets::assets_subdir_name());
        let assets_abs_dir = self.abs_checked(&assets_rel_dir)?;
        fs::create_dir_all(&assets_abs_dir)?;

        let file_name = match hint_name {
            Some(hint) if !hint.trim().is_empty() => {
                let stem = Path::new(hint)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("image");
                assets::numbered_filename(&assets_abs_dir, stem, kind.ext())
            }
            _ => assets::paste_name(&assets_abs_dir, kind),
        };
        let target_abs = assets_abs_dir.join(&file_name);
        write_atomic(&target_abs, bytes)?;

        let link_rel = format!("{}/{}", assets::assets_subdir_name(), file_name);
        Ok(assets::escape_link_path(&link_rel))
    }
}

/// Active vault session tracking the currently open document and conflict state.
#[derive(Default)]
pub struct Session {
    root: Option<Root>,
    current_path: Option<String>,
    baseline_digest: Option<String>,
    dirty: bool,
}

impl Session {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn open_root(&mut self, path: impl AsRef<Path>) -> CoreResult<&Root> {
        let r = Root::open(path)?;
        self.root = Some(r);
        self.current_path = None;
        self.baseline_digest = None;
        self.dirty = false;
        Ok(self.root.as_ref().unwrap())
    }

    pub fn root(&self) -> Option<&Root> {
        self.root.as_ref()
    }

    pub fn root_req(&self) -> CoreResult<&Root> {
        self.root.as_ref().ok_or(CoreError::NoRootOpen)
    }

    pub fn current_path(&self) -> Option<&str> {
        self.current_path.as_deref()
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    pub fn set_dirty(&mut self, dirty: bool) {
        self.dirty = dirty;
    }

    pub fn open_doc(&mut self, rel: &str) -> CoreResult<DocInfo> {
        let root = self.root_req()?;
        let info = root.read_doc_info(rel)?;
        self.current_path = Some(info.path.clone());
        self.baseline_digest = Some(info.digest.clone());
        self.dirty = false;
        Ok(info)
    }

    pub fn close_doc(&mut self) {
        self.current_path = None;
        self.baseline_digest = None;
        self.dirty = false;
    }

    /// Update current document path after rename/move if affected.
    pub fn handle_renamed(&mut self, old_path: &str, new_path: &str, is_dir: bool) {
        if let Some(cur) = self.current_path.clone() {
            if is_dir && names::within(&cur, old_path) {
                self.current_path = Some(format!("{}{}", new_path, &cur[old_path.len()..]));
            } else if cur == old_path {
                self.current_path = Some(new_path.to_string());
            }
        }
    }

    /// Check whether the currently open document was modified or removed externally.
    pub fn check_external_change(&self) -> DocChangeStatus {
        let (Some(root), Some(path), Some(baseline)) =
            (&self.root, &self.current_path, &self.baseline_digest)
        else {
            return DocChangeStatus {
                status: "ok".to_string(),
                disk_digest: None,
            };
        };
        let Ok(abs) = root.abs_checked(path) else {
            return DocChangeStatus {
                status: "missing".to_string(),
                disk_digest: None,
            };
        };
        if !abs.is_file() {
            return DocChangeStatus {
                status: "missing".to_string(),
                disk_digest: None,
            };
        }
        let Ok(bytes) = fs::read(&abs) else {
            return DocChangeStatus {
                status: "missing".to_string(),
                disk_digest: None,
            };
        };
        let disk_digest = sha256_hex(&bytes);
        if &disk_digest != baseline {
            DocChangeStatus {
                status: "modified".to_string(),
                disk_digest: Some(disk_digest),
            }
        } else {
            DocChangeStatus {
                status: "ok".to_string(),
                disk_digest: Some(disk_digest),
            }
        }
    }

    /// Save text to current doc (checks external modification conflict unless `force == true`).
    pub fn save_current(&mut self, text: &str, force: bool) -> CoreResult<SaveResult> {
        let path = self
            .current_path
            .clone()
            .ok_or_else(|| CoreError::NotFound("열린 문서가 없습니다".into()))?;
        if !force {
            let status = self.check_external_change();
            if status.status == "modified" {
                return Err(CoreError::Conflict {
                    disk_digest: status.disk_digest.unwrap_or_default(),
                });
            }
        }
        let root = self.root_req()?;
        let abs = root.abs_checked(&path)?;
        let bytes = text.as_bytes();
        write_atomic(&abs, bytes)?;
        let digest = sha256_hex(bytes);
        let modified_ms = file_modified_ms(&abs);
        self.baseline_digest = Some(digest.clone());
        self.dirty = false;
        Ok(SaveResult {
            path,
            digest,
            modified_ms,
        })
    }

    /// Acknowledge external changes and keep the user's in-memory edits as authoritative.
    pub fn keep_mine(&mut self) -> CoreResult<()> {
        let status = self.check_external_change();
        if let Some(d) = status.disk_digest {
            self.baseline_digest = Some(d);
        } else {
            self.baseline_digest = None;
        }
        self.dirty = true;
        Ok(())
    }

    /// Reload the currently open document from disk.
    pub fn reload_current(&mut self) -> CoreResult<DocInfo> {
        let path = self
            .current_path
            .clone()
            .ok_or_else(|| CoreError::NotFound("열린 문서가 없습니다".into()))?;
        self.open_doc(&path)
    }
}
