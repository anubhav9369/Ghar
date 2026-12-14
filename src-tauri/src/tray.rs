//! The menu bar / system tray entry point.
//!
//! This is the app's only permanent UI. The overlay is transient and there is no
//! Dock or taskbar icon, so everything a user needs to reach must be here.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Wry};

use crate::overlay;
use crate::settings::SharedSettings;

/// The menu bar glyph: a small heart, not the app icon.
///
/// Embedded in the binary rather than loaded from disk so the menu bar can never
/// end up empty because a resource path moved. Regenerate with
/// `node scripts/render-brand.mjs build-assets`.
const TRAY_HEART_PNG: &[u8] = include_bytes!("../assets/tray-heart.png");

fn tray_icon() -> tauri::Result<tauri::image::Image<'static>> {
    tauri::image::Image::from_bytes(TRAY_HEART_PNG)
}

/// Build the tray icon and its menu.
pub fn build(
    app: &AppHandle,
    settings: SharedSettings,
    paused: Arc<AtomicBool>,
) -> tauri::Result<()> {
    let pause_item = MenuItem::with_id(app, "pause", "Pause reminders", true, None::<&str>)?;
    let say_something = MenuItem::with_id(app, "preview", "Say something now", true, None::<&str>)?;
    let settings_item =
        MenuItem::with_id(app, "settings", "Settings...", true, Some("CmdOrCtrl+,"))?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit Ghar", true, Some("CmdOrCtrl+Q"))?;

    let menu = Menu::with_items(
        app,
        &[
            &say_something,
            &PredefinedMenuItem::separator(app)?,
            &pause_item,
            &settings_item,
            &PredefinedMenuItem::separator(app)?,
            &quit_item,
        ],
    )?;

    let pause_for_menu = pause_item.clone();

    TrayIconBuilder::with_id("ghar-tray")
        .icon(tray_icon()?)
        // macOS renders a template image as a monochrome menu bar glyph that
        // follows light/dark mode. Ignored on Windows.
        .icon_as_template(true)
        .tooltip("Ghar")
        .menu(&menu)
        // Left click should not pop the menu on macOS; it opens Settings below.
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "pause" => {
                let now_paused = !paused.load(Ordering::Relaxed);
                paused.store(now_paused, Ordering::Relaxed);

                if let Ok(mut guard) = settings.lock() {
                    guard.paused = now_paused;
                }

                let _ = pause_for_menu.set_text(if now_paused {
                    "Resume reminders"
                } else {
                    "Pause reminders"
                });

                // Persisting is the frontend's job, so tell it what changed.
                let _ = app.emit_to(overlay::SETTINGS_LABEL, "ghar://paused-changed", now_paused);

                if now_paused {
                    if let Some(window) = overlay::overlay_window(app) {
                        let _ = overlay::hide(&window);
                    }
                }
            }
            "preview" => {
                // Let the frontend pick a line; it owns the language packs.
                let _ = app.emit("ghar://preview", ());
            }
            "settings" => overlay::open_settings(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { .. } = event {
                overlay::open_settings(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

/// Re-label the pause item after the frontend changes `paused` from Settings,
/// so the tray and the settings window never disagree.
pub fn sync_pause_label(app: &AppHandle<Wry>, paused: bool) {
    if let Some(tray) = app.tray_by_id("ghar-tray") {
        let _ = tray.set_tooltip(Some(if paused { "Ghar - paused" } else { "Ghar" }));
    }
}
