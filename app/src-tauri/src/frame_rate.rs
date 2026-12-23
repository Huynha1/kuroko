//! Up to 120 frames a second. WebKit draws an app's pages at about 60 however fast the screen is,
//! with a switch of its own for that ("PreferPageRenderingUpdatesNear60FPSEnabled") that only
//! Safari's settings offer. It's private: looked for first, and left alone if macOS no longer has
//! it (then it's 60, as before). Off unless turned on in Settings → Appearance.

use tauri::{AppHandle, Manager, Webview};

/// There when it's on: read at launch, before the app's own page can ask.
fn flag(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("high-frame-rate"))
}

pub fn is_on(app: &AppHandle) -> bool {
    flag(app).is_some_and(|f| f.exists())
}

/// Sets WebKit's switch on one page. False: this macOS doesn't have it.
fn set(webview: &Webview, fast: bool) -> bool {
    #[cfg(target_os = "macos")]
    {
        use objc2::runtime::{AnyObject, Bool};
        use objc2::{class, msg_send, sel};
        use std::ffi::{c_char, CStr};
        let (tx, rx) = std::sync::mpsc::channel();
        let asked = webview.with_webview(move |w| unsafe {
            let page = w.inner() as *mut AnyObject;
            let config: *mut AnyObject = msg_send![page, configuration];
            let prefs: *mut AnyObject = msg_send![config, preferences];
            let mut found = false;
            let has_list: Bool = msg_send![class!(WKPreferences), respondsToSelector: sel!(_features)];
            let can_set: Bool = msg_send![prefs, respondsToSelector: sel!(_setEnabled:forFeature:)];
            if has_list.as_bool() && can_set.as_bool() {
                let features: *mut AnyObject = msg_send![class!(WKPreferences), _features];
                let count: usize = if features.is_null() { 0 } else { msg_send![features, count] };
                for i in 0..count {
                    let feature: *mut AnyObject = msg_send![features, objectAtIndex: i];
                    let has_key: Bool = msg_send![feature, respondsToSelector: sel!(key)];
                    if !has_key.as_bool() {
                        break;
                    }
                    let key: *mut AnyObject = msg_send![feature, key];
                    let text: *const c_char = if key.is_null() { std::ptr::null() } else { msg_send![key, UTF8String] };
                    if !text.is_null() && CStr::from_ptr(text).to_bytes() == b"PreferPageRenderingUpdatesNear60FPSEnabled" {
                        let _: () = msg_send![prefs, _setEnabled: Bool::new(!fast), forFeature: feature];
                        found = true;
                        break;
                    }
                }
            }
            let _ = tx.send(found);
        });
        // On the main thread the answer is there already; elsewhere it's waited for.
        asked.is_ok() && rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap_or(false)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (webview, fast);
        false
    }
}

/// A page just made (or the app's own, at launch): fast if that's on.
pub fn apply(app: &AppHandle, webview: &Webview) {
    if is_on(app) {
        set(webview, true);
    }
}

#[tauri::command]
pub async fn frame_rate_get(app: AppHandle) -> bool {
    is_on(&app)
}

/// Turns it on or off, for every page open now and from here on.
#[tauri::command]
pub async fn frame_rate_set(app: AppHandle, on: bool) -> Result<(), String> {
    let main = app.get_webview("main").ok_or("main webview not found")?;
    if !set(&main, on) && on {
        return Err("This version of macOS doesn't offer it.".into());
    }
    for (label, webview) in app.webviews() {
        if label != "main" {
            set(&webview, on);
        }
    }
    let file = flag(&app).ok_or("no config folder")?;
    if on {
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(&file, "").map_err(|e| e.to_string())
    } else {
        match std::fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}
