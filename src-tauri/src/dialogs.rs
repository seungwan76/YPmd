use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct FileFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

pub fn sanitize_default_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if (c as u32) < 0x20 => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        "YPmd_export".to_string()
    } else {
        trimmed.to_string()
    }
}

fn resolve_default_extension(filename: &str, filters: &[FileFilter]) -> Option<String> {
    if let Some((_, ext)) = filename.rsplit_once('.') {
        let lower = ext.trim().to_ascii_lowercase();
        if !lower.is_empty() && lower.len() <= 16 && lower.chars().all(|c| c.is_ascii_alphanumeric())
        {
            return Some(lower);
        }
    }
    filters
        .first()
        .and_then(|f| f.extensions.first())
        .map(|e| e.trim_start_matches('.').to_ascii_lowercase())
        .filter(|e| !e.is_empty())
}

fn ensure_extension(mut path: PathBuf, default_ext: Option<&str>) -> PathBuf {
    if let Some(ext) = default_ext {
        if path.extension().is_none() && !ext.is_empty() {
            path.set_extension(ext);
        }
    }
    path
}

#[cfg(target_os = "windows")]
pub fn pick_folder_dialog(owner_hwnd: isize, title: &str) -> Option<PathBuf> {
    use core::ffi::c_void;
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    #[repr(C)]
    struct BrowseInfoW {
        hwnd_owner: isize,
        pidl_root: *const c_void,
        psz_display_name: *mut u16,
        lpsz_title: *const u16,
        ul_flags: u32,
        lpfn: *const c_void,
        l_param: isize,
        i_image: i32,
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHBrowseForFolderW(lpbi: *mut BrowseInfoW) -> *mut c_void;
        fn SHGetPathFromIDListW(pidl: *const c_void, psz_path: *mut u16) -> i32;
    }

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
        fn CoUninitialize();
        fn CoTaskMemFree(pv: *mut c_void);
    }

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const BIF_RETURNONLYFSDIRS: u32 = 0x0000_0001;
    const BIF_EDITBOX: u32 = 0x0000_0010;
    const BIF_NEWDIALOGSTYLE: u32 = 0x0000_0040;

    let title_wide: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
    let mut display_name = vec![0u16; 260];

    unsafe {
        let hr = CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED);
        let should_uninit = hr >= 0;

        let mut bi = BrowseInfoW {
            hwnd_owner: owner_hwnd,
            pidl_root: std::ptr::null(),
            psz_display_name: display_name.as_mut_ptr(),
            lpsz_title: title_wide.as_ptr(),
            ul_flags: BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE | BIF_EDITBOX,
            lpfn: std::ptr::null(),
            l_param: 0,
            i_image: 0,
        };

        let pidl = SHBrowseForFolderW(&mut bi);
        let result = if !pidl.is_null() {
            let mut path_buf = vec![0u16; 32768];
            let ok = SHGetPathFromIDListW(pidl, path_buf.as_mut_ptr());
            CoTaskMemFree(pidl);
            if ok != 0 {
                let len = path_buf
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(path_buf.len());
                let p = PathBuf::from(OsString::from_wide(&path_buf[..len]));
                if p.as_os_str().is_empty() { None } else { Some(p) }
            } else {
                None
            }
        } else {
            None
        };

        if should_uninit {
            CoUninitialize();
        }
        result
    }
}

#[cfg(not(target_os = "windows"))]
pub fn pick_folder_dialog(_owner_hwnd: isize, _title: &str) -> Option<PathBuf> {
    None
}

#[cfg(target_os = "windows")]
fn build_filter_wide(filters: &[FileFilter]) -> Vec<u16> {
    let mut w = Vec::new();
    for f in filters {
        let pats: Vec<String> = f
            .extensions
            .iter()
            .map(|e| format!("*.{}", e.trim_start_matches('.')))
            .collect();
        if pats.is_empty() {
            continue;
        }
        w.extend(f.name.encode_utf16());
        w.push(0);
        w.extend(pats.join(";").encode_utf16());
        w.push(0);
    }
    w.extend("모든 파일 (*.*)".encode_utf16());
    w.push(0);
    w.extend("*.*".encode_utf16());
    w.push(0);
    w.push(0);
    w
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct OpenFileNameW {
    l_struct_size: u32,
    hwnd_owner: isize,
    h_instance: isize,
    lpstr_filter: *const u16,
    lpstr_custom_filter: *mut u16,
    n_max_custom_filter: u32,
    n_filter_index: u32,
    lpstr_file: *mut u16,
    n_max_file: u32,
    lpstr_file_title: *mut u16,
    n_max_file_title: u32,
    lpstr_initial_dir: *const u16,
    lpstr_title: *const u16,
    flags: u32,
    n_file_offset: u16,
    n_file_extension: u16,
    lpstr_def_ext: *const u16,
    l_cust_data: isize,
    lpfn_hook: isize,
    lp_template_name: *const u16,
    pv_reserved: *mut core::ffi::c_void,
    dw_reserved: u32,
    flags_ex: u32,
}

#[cfg(target_os = "windows")]
#[link(name = "comdlg32")]
extern "system" {
    fn GetSaveFileNameW(lpofn: *mut OpenFileNameW) -> i32;
    fn GetOpenFileNameW(lpofn: *mut OpenFileNameW) -> i32;
    fn CommDlgExtendedError() -> u32;
}

#[cfg(target_os = "windows")]
pub fn show_save_file_dialog(
    owner_hwnd: isize,
    title: &str,
    default_filename: &str,
    initial_dir: Option<&Path>,
    filters: &[FileFilter],
) -> Result<Option<PathBuf>, String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let filter_wide = build_filter_wide(filters);
    let safe_name = sanitize_default_filename(default_filename);
    const MAX_FILE: usize = 32768;
    let mut file_buf = vec![0u16; MAX_FILE];
    let nu: Vec<u16> = safe_name.encode_utf16().collect();
    let len = nu.len().min(MAX_FILE - 1);
    file_buf[..len].copy_from_slice(&nu[..len]);

    let title_wide = to_wide_null(title);
    let def_ext = resolve_default_extension(&safe_name, filters);
    let def_ext_wide = def_ext.as_deref().map(to_wide_null);
    let init_wide = initial_dir
        .filter(|d| d.is_dir())
        .and_then(|d| d.to_str())
        .map(to_wide_null);

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: owner_hwnd,
        h_instance: 0,
        lpstr_filter: filter_wide.as_ptr(),
        lpstr_custom_filter: std::ptr::null_mut(),
        n_max_custom_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: MAX_FILE as u32,
        lpstr_file_title: std::ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: init_wide.as_ref().map_or(std::ptr::null(), |v| v.as_ptr()),
        lpstr_title: title_wide.as_ptr(),
        flags: 0x0008_0000 | 0x0000_0002 | 0x0000_0004 | 0x0000_0800 | 0x0000_0008,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: def_ext_wide.as_ref().map_or(std::ptr::null(), |v| v.as_ptr()),
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: std::ptr::null(),
        pv_reserved: std::ptr::null_mut(),
        dw_reserved: 0,
        flags_ex: 0,
    };

    let res = unsafe { GetSaveFileNameW(&mut ofn) };
    if res == 0 {
        let code = unsafe { CommDlgExtendedError() };
        if code == 0 {
            return Ok(None);
        }
        return Err(format!("파일 저장 대화상자 오류 (코드: 0x{code:04X})"));
    }
    let end = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    if end == 0 {
        return Ok(None);
    }
    Ok(Some(ensure_extension(
        PathBuf::from(OsString::from_wide(&file_buf[..end])),
        def_ext.as_deref(),
    )))
}

#[cfg(target_os = "windows")]
pub fn show_open_file_dialog(
    owner_hwnd: isize,
    title: &str,
    initial_dir: Option<&Path>,
    filters: &[FileFilter],
) -> Result<Option<PathBuf>, String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let filter_wide = build_filter_wide(filters);
    const MAX_FILE: usize = 32768;
    let mut file_buf = vec![0u16; MAX_FILE];
    let title_wide = to_wide_null(title);
    let init_wide = initial_dir
        .filter(|d| d.is_dir())
        .and_then(|d| d.to_str())
        .map(to_wide_null);

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: owner_hwnd,
        h_instance: 0,
        lpstr_filter: filter_wide.as_ptr(),
        lpstr_custom_filter: std::ptr::null_mut(),
        n_max_custom_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: MAX_FILE as u32,
        lpstr_file_title: std::ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: init_wide.as_ref().map_or(std::ptr::null(), |v| v.as_ptr()),
        lpstr_title: title_wide.as_ptr(),
        flags: 0x0008_0000 | 0x0000_1000 | 0x0000_0800 | 0x0000_0004 | 0x0000_0008,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: std::ptr::null(),
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: std::ptr::null(),
        pv_reserved: std::ptr::null_mut(),
        dw_reserved: 0,
        flags_ex: 0,
    };

    let res = unsafe { GetOpenFileNameW(&mut ofn) };
    if res == 0 {
        let code = unsafe { CommDlgExtendedError() };
        if code == 0 {
            return Ok(None);
        }
        return Err(format!("파일 열기 대화상자 오류 (코드: 0x{code:04X})"));
    }
    let end = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    if end == 0 {
        return Ok(None);
    }
    Ok(Some(PathBuf::from(OsString::from_wide(&file_buf[..end]))))
}

#[cfg(not(target_os = "windows"))]
pub fn show_save_file_dialog(
    _owner_hwnd: isize,
    _title: &str,
    default_filename: &str,
    initial_dir: Option<&Path>,
    filters: &[FileFilter],
) -> Result<Option<PathBuf>, String> {
    let base = initial_dir
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let safe_name = sanitize_default_filename(default_filename);
    let def_ext = resolve_default_extension(&safe_name, filters);
    Ok(Some(ensure_extension(base.join(safe_name), def_ext.as_deref())))
}

#[cfg(not(target_os = "windows"))]
pub fn show_open_file_dialog(
    _owner_hwnd: isize,
    _title: &str,
    _initial_dir: Option<&Path>,
    _filters: &[FileFilter],
) -> Result<Option<PathBuf>, String> {
    Ok(None)
}

pub fn open_folder_in_explorer(dir: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(dir)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("탐색기 열기 실패: {e}"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = dir;
        Err("이 OS에서는 지원되지 않습니다".into())
    }
}

pub fn reveal_file_in_explorer(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let arg = format!("/select,\"{}\"", path.to_string_lossy());
        std::process::Command::new("explorer.exe")
            .raw_arg(&arg)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("파일 위치 열기 실패: {e}"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Ok(())
    }
}
