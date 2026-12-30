//! OS Recycle Bin deletion and pre-delete impact info (mirrors `core/notefs/trash_windows.go`).

use crate::notefs::{names, relink, Root};
use crate::{CoreError, CoreResult, TrashInfo};

pub fn trash_info(root: &Root, rel_path: &str) -> CoreResult<TrashInfo> {
    let rel = names::normalize_rel(rel_path)?;
    if rel.is_empty() {
        return Err(CoreError::InvalidPath("노트 폴더 자체는 지울 수 없습니다".into()));
    }
    let abs = root.abs_checked(&rel)?;
    if !abs.exists() {
        return Err(CoreError::NotFound(rel));
    }
    let is_dir = abs.is_dir();
    let doc_count = if is_dir {
        root.all_doc_paths()
            .into_iter()
            .filter(|p| names::within(p, &rel))
            .count()
    } else {
        1
    };
    let backlinks = if is_dir {
        let mut bls = Vec::new();
        for p in root.all_doc_paths() {
            if names::within(&p, &rel) {
                for b in relink::backlinks(root, &p) {
                    if !names::within(&b.path, &rel) {
                        bls.push(b);
                    }
                }
            }
        }
        bls
    } else {
        relink::backlinks(root, &rel)
    };
    let unused_images = relink::unused_images_for(root, &rel, is_dir);

    Ok(TrashInfo {
        path: rel.clone(),
        name: names::base_name(&rel).to_string(),
        kind: if is_dir { "dir" } else { "doc" }.to_string(),
        doc_count,
        backlinks,
        unused_images,
    })
}

pub fn move_to_trash(root: &Root, rel_path: &str) -> CoreResult<()> {
    let rel = names::normalize_rel(rel_path)?;
    if rel.is_empty() {
        return Err(CoreError::InvalidPath("노트 폴더 자체는 지울 수 없습니다".into()));
    }
    let abs = root.abs_checked(&rel)?;
    if !abs.exists() {
        return Err(CoreError::NotFound(rel));
    }
    trash::delete(&abs)
        .map_err(|e| CoreError::Other(format!("휴지통으로 이동하지 못했습니다: {e}")))
}
