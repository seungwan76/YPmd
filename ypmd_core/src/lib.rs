//! `ypmd_core`: Pure Rust core library for YPmd Markdown note editor.
//!
//! Designed with zero Tauri dependency so it can power both the standalone
//! `YPmd_PC` app and future integration into `YPmbok_PC`.

pub mod assets;
pub mod export;
pub mod mdtable;
pub mod notefs;
pub mod render;
pub mod search;
pub mod textdelta;
pub mod types;

pub use types::*;

use thiserror::Error;

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("노트 폴더가 열려 있지 않습니다")]
    NoRootOpen,
    #[error("잘못된 경로입니다: {0}")]
    InvalidPath(String),
    #[error("노트 폴더 밖 경로는 접근할 수 없습니다: {0}")]
    OutsideRoot(String),
    #[error("이미 존재하는 이름입니다: {0}")]
    AlreadyExists(String),
    #[error("파일 또는 폴더를 찾을 수 없습니다: {0}")]
    NotFound(String),
    #[error("외부에서 변경된 파일이 있습니다 (충돌)")]
    Conflict { disk_digest: String },
    #[error("계획 검증 해시가 일치하지 않습니다 (폴더가 변경되었습니다)")]
    PlanMismatch,
    #[error("지원하지 않는 이미지 형식입니다: {0}")]
    UnsupportedImage(String),
    #[error("잘못된 정규식입니다: {0}")]
    InvalidRegex(String),
    #[error("표를 찾을 수 없습니다")]
    TableNotFound,
    #[error("입출력 오류: {0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Other(String),
}

pub type CoreResult<T> = Result<T, CoreError>;
