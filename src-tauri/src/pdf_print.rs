//! Native Windows WebView2 `PrintToPdf` exporter using a hidden Tauri WebviewWindow.
//!
//! Creates a short-lived invisible window (`ypmd-pdf-worker`), loads the self-contained
//! HTML exported by `ypmd_core::export::build_page` (with embedded base64 images & `@page` CSS),
//! invokes `ICoreWebView2_7::PrintToPdf` directly, and cleans up temporary files afterward.

use std::path::Path;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::oneshot;
use ypmd_core::PdfOptions;

#[cfg(target_os = "windows")]
pub async fn export_html_to_pdf(
    app: &AppHandle,
    html: &str,
    output_pdf: &Path,
    opts: &PdfOptions,
) -> Result<u64, String> {
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_7, COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE,
        COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows::core::{Interface, PCWSTR};

    static PDF_SEQ: AtomicUsize = AtomicUsize::new(1);
    let started = Instant::now();
    let seq = PDF_SEQ.fetch_add(1, Ordering::Relaxed);
    let label = format!("ypmd-pdf-worker-{seq}");

    let temp_html = crate::config::temp_dir().join(format!(
        "ypmd_pdf_{}_{}.html",
        std::process::id(),
        seq
    ));
    fs::write(&temp_html, html.as_bytes()).map_err(|e| format!("임시 HTML 생성 실패: {e}"))?;

    let html_url_str = format!(
        "file:///{}",
        temp_html
            .to_string_lossy()
            .replace('\\', "/")
            .trim_start_matches('/')
    );
    let parsed_url: tauri::Url = html_url_str
        .parse()
        .map_err(|e| format!("임시 HTML URL 변환 실패: {e}"))?;

    let (load_tx, load_rx) = oneshot::channel::<()>();
    let load_tx_shared = Arc::new(Mutex::new(Some(load_tx)));

    let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed_url))
        .title("YPmd PDF Exporter")
        .data_directory(crate::config::profile_dir())
        .visible(false)
        .focused(false)
        .inner_size(960.0, 1280.0)
        .on_page_load({
            let tx_s = Arc::clone(&load_tx_shared);
            move |_w, payload| {
                if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                    if let Ok(mut guard) = tx_s.lock() {
                        if let Some(tx) = guard.take() {
                            let _ = tx.send(());
                        }
                    }
                }
            }
        })
        .build()
        .map_err(|e| {
            let _ = fs::remove_file(&temp_html);
            format!("PDF 렌더 창 생성 실패: {e}")
        })?;

    // Wait for page load + brief settle for images/fonts
    let _ = tokio::time::timeout(Duration::from_secs(15), load_rx).await;
    tokio::time::sleep(Duration::from_millis(250)).await;

    let (done_tx, done_rx) = oneshot::channel::<Result<(), String>>();
    let done_tx_shared = Arc::new(Mutex::new(Some(done_tx)));
    let valid = opts.validate();
    let (paper_w_in, paper_h_in) = valid.paper_size_in();
    let pdf_path_str = output_pdf.to_string_lossy().to_string();

    let call_res = win.with_webview({
        let done_tx_s = Arc::clone(&done_tx_shared);
        move |platform_webview| {
            let finish = |r: Result<(), String>| {
                if let Ok(mut g) = done_tx_s.lock() {
                    if let Some(tx) = g.take() {
                        let _ = tx.send(r);
                    }
                }
            };
            unsafe {
                let controller = platform_webview.controller();
                let Ok(core) = controller.CoreWebView2() else {
                    finish(Err("CoreWebView2 접근 실패".into()));
                    return;
                };
                let Ok(core7) = core.cast::<ICoreWebView2_7>() else {
                    finish(Err("ICoreWebView2_7 인터페이스를 지원하지 않는 WebView2 버전입니다".into()));
                    return;
                };
                let env = platform_webview.environment();
                let settings_opt = env.cast::<ICoreWebView2Environment6>().ok().and_then(|env6| {
                    let s = env6.CreatePrintSettings().ok()?;
                    let orient = if valid.landscape {
                        COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE
                    } else {
                        COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT
                    };
                    let _ = s.SetOrientation(orient);
                    // Note: WebView2 expects portrait page width/height even when landscape
                    let (pw, ph) = if valid.landscape {
                        (paper_h_in, paper_w_in)
                    } else {
                        (paper_w_in, paper_h_in)
                    };
                    let _ = s.SetPageWidth(pw);
                    let _ = s.SetPageHeight(ph);
                    let _ = s.SetMarginTop(valid.margin.top / 25.4);
                    let _ = s.SetMarginRight(valid.margin.right / 25.4);
                    let _ = s.SetMarginBottom(valid.margin.bottom / 25.4);
                    let _ = s.SetMarginLeft(valid.margin.left / 25.4);
                    let _ = s.SetShouldPrintBackgrounds(true);
                    let _ = s.SetShouldPrintHeaderAndFooter(false);
                    Some(s)
                });

                let wide_path: Vec<u16> = pdf_path_str
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect();

                let handler_tx = Arc::clone(&done_tx_s);
                let handler = PrintToPdfCompletedHandler::create(Box::new(move |hr, is_success| {
                    let res = if hr.is_ok() && is_success {
                        Ok(())
                    } else {
                        Err(format!("WebView2 PrintToPdf 실패 (hr={hr:?}, ok={is_success})"))
                    };
                    if let Ok(mut g) = handler_tx.lock() {
                        if let Some(tx) = g.take() {
                            let _ = tx.send(res);
                        }
                    }
                    Ok(())
                }));

                let hr = core7.PrintToPdf(
                    PCWSTR(wide_path.as_ptr()),
                    settings_opt.as_ref(),
                    &handler,
                );
                if let Err(e) = hr {
                    finish(Err(format!("PrintToPdf 호출 오류: {e}")));
                }
            }
        }
    });

    if let Err(e) = call_res {
        let _ = win.close();
        let _ = fs::remove_file(&temp_html);
        return Err(format!("WebView2 컨텍스트 접근 실패: {e}"));
    }

    let result = match tokio::time::timeout(Duration::from_secs(30), done_rx).await {
        Ok(Ok(r)) => r,
        Ok(Err(_)) => Err("PDF 내보내기 채널이 예기치 않게 종료되었습니다".into()),
        Err(_) => Err("PDF 내보내기 시간이 초과되었습니다 (30s)".into()),
    };

    // Always clean up hidden window and temp HTML
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.close();
    } else {
        let _ = win.close();
    }
    let _ = fs::remove_file(&temp_html);

    result.map(|_| started.elapsed().as_millis() as u64)
}

#[cfg(not(target_os = "windows"))]
pub async fn export_html_to_pdf(
    _app: &AppHandle,
    _html: &str,
    _output_pdf: &Path,
    _opts: &PdfOptions,
) -> Result<u64, String> {
    Err("WebView2 PrintToPdf는 Windows 환경에서만 지원됩니다.".into())
}
