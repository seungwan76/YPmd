use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use ypmd_core::notefs::write_atomic;
use ypmd_core::PdfOptions;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default)]
    pub dark: bool,
    #[serde(default)]
    pub last_folder: Option<String>,
    #[serde(default)]
    pub open_folders: Vec<String>,
    #[serde(default = "default_view_mode")]
    pub view_mode: String,
    #[serde(default = "default_true")]
    pub split_view: bool,
    #[serde(default)]
    pub preview_below: bool,
    #[serde(default = "default_scroll_speed")]
    pub scroll_speed: f64,
    #[serde(default)]
    pub show_whitespace: bool,
    #[serde(default)]
    pub side_collapsed: bool,
    #[serde(default)]
    pub outline_collapsed: bool,
    #[serde(default)]
    pub backlinks_collapsed: bool,
    #[serde(default)]
    pub pdf: PdfOptions,
}

fn default_view_mode() -> String {
    "split".to_string()
}

fn default_true() -> bool {
    true
}

fn default_scroll_speed() -> f64 {
    1.0
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            dark: false,
            last_folder: None,
            open_folders: Vec::new(),
            view_mode: "split".to_string(),
            split_view: true,
            preview_below: false,
            scroll_speed: 1.0,
            show_whitespace: false,
            side_collapsed: false,
            outline_collapsed: false,
            backlinks_collapsed: false,
            pdf: PdfOptions::default(),
        }
    }
}

/// Directory containing `ypmd-pc.exe` in release builds,
/// or the current working directory during development.
pub fn exe_dir() -> PathBuf {
    #[cfg(not(debug_assertions))]
    {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                return parent.to_path_buf();
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

/// Portable runtime folder next to the executable (stores config, WebView2 profile, temp files).
pub fn profile_dir() -> PathBuf {
    let dir = exe_dir().join("YPmd_Profile");
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Portable temporary directory next to the executable (never writes into %TEMP% or %APPDATA%).
pub fn temp_dir() -> PathBuf {
    let dir = profile_dir().join("tmp");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn config_path() -> PathBuf {
    profile_dir().join("config.json")
}

pub fn load() -> AppConfig {
    let path = config_path();
    let Ok(bytes) = fs::read(&path) else {
        return AppConfig::default();
    };
    let mut cfg: AppConfig = serde_json::from_slice(&bytes).unwrap_or_default();
    if cfg.open_folders.is_empty() {
        if let Some(ref lf) = cfg.last_folder {
            if !lf.trim().is_empty() {
                cfg.open_folders.push(lf.clone());
            }
        }
    }
    if !matches!(cfg.view_mode.as_str(), "edit" | "preview" | "split") {
        cfg.view_mode = if cfg.split_view { "split" } else { "edit" }.to_string();
    }
    cfg.pdf = cfg.pdf.validate();
    if !cfg.scroll_speed.is_finite() {
        cfg.scroll_speed = 1.0;
    } else {
        cfg.scroll_speed = cfg.scroll_speed.clamp(0.25, 4.0);
    }
    cfg
}

pub fn save(cfg: &AppConfig) -> Result<(), String> {
    let mut clean = cfg.clone();
    clean.pdf = clean.pdf.validate();
    let bytes = serde_json::to_vec_pretty(&clean).map_err(|e| e.to_string())?;
    write_atomic(&config_path(), &bytes).map_err(|e| e.to_string())
}
