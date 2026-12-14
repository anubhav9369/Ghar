//! The webview's window onto the OS.
//!
//! Kept deliberately thin. Each command does one concrete thing and returns a
//! `Result<_, String>` so failures surface in the console instead of panicking
//! the app.

use std::sync::atomic::Ordering;

use tauri::{AppHandle, State, Wry};

use crate::activity;
use crate::overlay;
use crate::settings::Settings;
use crate::tray;
use crate::triggers::{self, ReminderPayload};
use crate::AppState;

/// Push the frontend's settings document into Rust.
///
/// The webview is the source of truth (it owns the store file); this keeps the
/// trigger thread's copy current. Called on startup and after every change.
#[tauri::command]
pub fn sync_settings(
    app: AppHandle<Wry>,
    state: State<'_, AppState>,
    settings: Settings,
) -> Result<(), String> {
    let paused = settings.paused;

    {
        let mut guard = state
            .settings
            .lock()
            .map_err(|_| "settings lock poisoned".to_string())?;
        *guard = settings;
    }

    state.paused.store(paused, Ordering::Relaxed);
    // From here the trigger loop is looking at the user's real configuration
    // rather than Rust's defaults, so it may start acting on it.
    state.synced.store(true, Ordering::Relaxed);
    tray::sync_pause_label(&app, paused);

    // The trigger thread only ever sees what arrives here. If a change made in the
    // settings window does not appear in this line, the problem is on the way in,
    // not in the scheduling.
    #[cfg(debug_assertions)]
    {
        let guard = state.settings.lock().ok();
        if let Some(guard) = guard {
            eprintln!(
                "[ghar] sync_settings: bedtime={:02}:{:02} morning={:02}:{:02} \
                 quiet={} paused={}",
                guard.bedtime_at.hour,
                guard.bedtime_at.minute,
                guard.morning_at.hour,
                guard.morning_at.minute,
                guard.quiet_hours.enabled,
                guard.paused
            );
        }
    }

    Ok(())
}

/// Reveal the character. The frontend calls this once it has rendered a line, so
/// she never flashes an empty bubble.
#[tauri::command]
pub fn show_overlay(app: AppHandle<Wry>) -> Result<(), String> {
    #[cfg(debug_assertions)]
    eprintln!("[ghar] show_overlay invoked by frontend");

    let window = overlay::overlay_window(&app).ok_or("overlay window missing")?;
    let result = overlay::show(&window);

    // Only the failure is worth a line. A successful reveal is already implied by
    // the "sent <reminder>" entry immediately above it, and logging both would
    // double the size of the file for no extra information.
    if let Err(reason) = &result {
        activity::note(&app, &format!("could not show her: {reason}"));
    }

    #[cfg(debug_assertions)]
    eprintln!("[ghar] show_overlay result: {result:?}");

    result
}

#[tauri::command]
pub fn hide_overlay(app: AppHandle<Wry>) -> Result<(), String> {
    let window = overlay::overlay_window(&app).ok_or("overlay window missing")?;
    overlay::hide(&window).map_err(|error| error.to_string())
}

/// Let the webview add a line to the activity log.
///
/// Delivery finishes in the webview: whether a system notification actually went
/// out, and whether permission was granted, is only knowable there. Without this
/// the log would end at "could not show her" and leave the interesting half of
/// the story out.
#[tauri::command]
pub fn note_activity(app: AppHandle<Wry>, event: String) {
    // Bounded so a loop in the frontend cannot write a huge line into the file.
    let trimmed: String = event.chars().take(200).collect();
    activity::note(&app, &trimmed);
}

/// Hear this one again in ten minutes.
///
/// The timer belongs in Rust: the overlay webview is hidden between reminders
/// and WebKit throttles timers in hidden windows, so a `setTimeout` there would
/// fire late by an unpredictable amount. Returns the delay in seconds so the
/// caller can confirm what it actually got rather than assume.
#[tauri::command]
pub fn snooze_reminder(
    state: State<'_, AppState>,
    reminder: ReminderPayload,
) -> Result<u64, String> {
    let mut entries = state
        .snoozed
        .lock()
        .map_err(|_| "snooze queue lock poisoned".to_string())?;
    triggers::push_snooze(&mut entries, reminder, triggers::SNOOZE);
    Ok(triggers::SNOOZE.as_secs())
}

#[tauri::command]
pub fn open_settings_window(app: AppHandle<Wry>) {
    overlay::open_settings(&app);
}

/// Show the activity log in Finder.
///
/// Ghar has no window of its own while it runs, so "she did not remind me" has no
/// obvious next step. This gives the user the same file that made this bug
/// findable, without asking them to type a path into the terminal.
#[tauri::command]
pub fn reveal_activity_log(app: AppHandle<Wry>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;

    let path = activity::location(&app).ok_or("no log location on this system")?;
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|error| error.to_string())
}

/// Pause or resume from the settings window, keeping the tray in agreement.
#[tauri::command]
pub fn set_paused(
    app: AppHandle<Wry>,
    state: State<'_, AppState>,
    paused: bool,
) -> Result<(), String> {
    state.paused.store(paused, Ordering::Relaxed);
    if let Ok(mut guard) = state.settings.lock() {
        guard.paused = paused;
    }
    tray::sync_pause_label(&app, paused);

    if paused {
        if let Some(window) = overlay::overlay_window(&app) {
            let _ = overlay::hide(&window);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn quit(app: AppHandle<Wry>) {
    app.exit(0);
}
