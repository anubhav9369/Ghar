//! Ghar - a little home on your screen.
//!
//! Responsibility split, because it is the thing most likely to get muddled:
//!   Rust    decides *when* a reminder fires, owns OS access (battery, idle,
//!           tray, windows, autostart) and persists nothing itself.
//!   Webview decides *what she says* and *how she looks*, owns the language
//!           packs, and writes settings to the store.
//!
//! Adding a language touches only `src/data/languages.ts`.

mod activity;
mod commands;
mod overlay;
mod settings;
mod tray;
mod triggers;

use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use settings::{Settings, SharedSettings};

/// App-wide state, reachable from commands via `State<AppState>`.
pub struct AppState {
    pub settings: SharedSettings,
    /// Duplicated from `Settings::paused` as an atomic so the trigger thread can
    /// check it without taking the settings lock on every tick.
    pub paused: Arc<AtomicBool>,
    /// Reminders the user postponed. Written by `snooze_reminder`, drained by the
    /// trigger thread.
    pub snoozed: triggers::SnoozeQueue,
    /// Set once the webview has handed over the real settings document. Until
    /// then the trigger loop holds off, because Rust's built-in defaults are
    /// nobody's actual configuration.
    pub synced: Arc<AtomicBool>,
}

/// Ask macOS not to put Ghar to sleep.
///
/// An app with no visible window is a prime candidate for App Nap, which
/// throttles background threads and stretches a sleeping thread well past the
/// interval it asked for. For an app whose whole job is "say this at 01:30", that
/// is fatal.
///
/// `AllowingIdleSystemSleep` is the load-bearing part of the option. The plain
/// `UserInitiated` variant also keeps the *machine* awake, which would quietly
/// stop a laptop from ever sleeping and drain the battery. Ghar wants to be
/// prompt while the Mac is awake, not to keep it awake.
///
/// The returned token has to outlive the activity, so it is deliberately leaked:
/// the activity should last as long as the process.
#[cfg(target_os = "macos")]
fn keep_awake() {
    use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};

    let reason = NSString::from_str("Delivering reminders at the time the user set");
    let token = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
        &reason,
    );
    std::mem::forget(token);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let settings: SharedSettings = Arc::new(Mutex::new(Settings::default()));
    let paused = Arc::new(AtomicBool::new(false));
    let snoozed = triggers::snooze_queue();
    let synced = Arc::new(AtomicBool::new(false));

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_store::Builder::default().build());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_autostart::init(
        tauri_plugin_autostart::MacosLauncher::LaunchAgent,
        None,
    ));

    builder
        .manage(AppState {
            settings: settings.clone(),
            paused: paused.clone(),
            snoozed: snoozed.clone(),
            synced: synced.clone(),
        })
        .invoke_handler(tauri::generate_handler![
            commands::sync_settings,
            commands::show_overlay,
            commands::hide_overlay,
            commands::open_settings_window,
            commands::set_paused,
            commands::snooze_reminder,
            commands::note_activity,
            commands::reveal_activity_log,
            commands::quit,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();

            // No Dock icon: Ghar is an accessory, like a menu bar utility. Without
            // this the app also steals focus when the overlay appears.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            // Being an accessory is exactly what makes App Nap likely, so opt out
            // immediately after asking for it.
            #[cfg(target_os = "macos")]
            keep_awake();

            tray::build(&handle, settings.clone(), paused.clone())?;

            if let Some(window) = overlay::overlay_window(&handle) {
                // Keep an ordered-out overlay click-through. `overlay::show`
                // enables pointer input only for the short visible lifetime.
                let _ = window.set_ignore_cursor_events(true);
                // Join every Space from the moment the window exists, not only
                // when a reminder arrives.
                #[cfg(target_os = "macos")]
                let _ = overlay::configure_overlay_window(&window);
                let _ = overlay::reposition(&window);
            }

            // Closing the settings window should hide it, not tear down the app.
            if let Some(window) = overlay::settings_window(&handle) {
                let hidden = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = hidden.hide();
                    }
                });
            }

            triggers::spawn(
                handle,
                settings.clone(),
                paused.clone(),
                snoozed.clone(),
                synced.clone(),
            );

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Ghar")
        .run(|_app, event| {
            // Keep running with no windows visible; the tray is the app. A `None`
            // code means the last window closed, which we survive. An explicit
            // code means the user chose Quit, which we honour.
            if let tauri::RunEvent::ExitRequested { code, api, .. } = event {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
        });
}
