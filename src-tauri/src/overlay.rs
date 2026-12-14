//! Placing and revealing the character window.
//!
//! The overlay is a borderless, transparent, always-on-top window pinned to the
//! top centre of whichever display the pointer is on. On a notched MacBook this
//! lands directly under the notch, which reads as her leaning out of it. On
//! every other display it reads as her leaning in over the top edge. Same code,
//! and nothing breaks on a machine without a notch.

use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, Wry};

pub const OVERLAY_LABEL: &str = "overlay";
pub const SETTINGS_LABEL: &str = "settings";

/// Logical size of the overlay. Wide enough for two lines of a long Tamil
/// sentence plus the portrait, short enough to stay out of the way.
pub const OVERLAY_WIDTH: f64 = 460.0;
pub const OVERLAY_HEIGHT: f64 = 370.0;

pub fn overlay_window(app: &AppHandle) -> Option<WebviewWindow<Wry>> {
    app.get_webview_window(OVERLAY_LABEL)
}

pub fn settings_window(app: &AppHandle) -> Option<WebviewWindow<Wry>> {
    app.get_webview_window(SETTINGS_LABEL)
}

/// Move the overlay to the top centre of the active display.
///
/// "Active" means the display under the pointer when we can determine it, so on
/// a multi-monitor desk she appears on the screen you are actually looking at.
pub fn reposition(window: &WebviewWindow<Wry>) -> tauri::Result<()> {
    // Keep the logical size stable across displays with different scale factors.
    let _ = window.set_size(LogicalSize::new(OVERLAY_WIDTH, OVERLAY_HEIGHT));

    let monitor = active_monitor(window)?;
    let Some(monitor) = monitor else {
        return Ok(());
    };

    let monitor_position: PhysicalPosition<i32> = *monitor.position();
    let monitor_size: PhysicalSize<u32> = *monitor.size();
    let scale = monitor.scale_factor();

    let window_width = (OVERLAY_WIDTH * scale).round() as i32;

    let x = monitor_position.x + (monitor_size.width as i32 - window_width) / 2;
    // Flush against the top edge. The webview itself draws the character a few
    // pixels down, so she appears to emerge from the bezel rather than float.
    let y = monitor_position.y;

    window.set_position(PhysicalPosition::new(x, y))?;
    Ok(())
}

/// The monitor under the pointer, falling back to the window's own monitor and
/// then the primary one.
fn active_monitor(window: &WebviewWindow<Wry>) -> tauri::Result<Option<tauri::Monitor>> {
    if let Ok(position) = window.cursor_position() {
        if let Ok(Some(monitor)) = window.monitor_from_point(position.x, position.y) {
            return Ok(Some(monitor));
        }
    }
    if let Ok(Some(monitor)) = window.current_monitor() {
        return Ok(Some(monitor));
    }
    window.primary_monitor()
}

/// Turn the overlay into a non-activating panel.
///
/// This is the only thing that gets her onto another app's fullscreen Space, and
/// without it the app does not do its job: reminders appeared on the desktop and
/// were simply absent while the user was working in a fullscreen editor.
///
/// Two measured dead ends came first. `CanJoinAllSpaces` alone is not enough, and
/// neither is window level: at 26 and at 1000 the screenshot over a real
/// fullscreen app was identical, with `isOnActiveSpace()` false both times. A
/// fullscreen Space is composited separately, and an ordinary `NSWindow` owned by
/// a non-active application is not admitted to it.
///
/// An `NSPanel` carrying `NonactivatingPanel` is. It is the same mechanism behind
/// Spotlight-style overlays that appear over fullscreen apps without stealing
/// focus, which is exactly the behaviour Ghar needs: she must never interrupt what
/// the user is typing.
///
/// `NSPanel` is a direct subclass of `NSWindow`, so re-classing adds behaviour
/// rather than removing any, and both have the same instance size. The call is
/// skipped if it has already been done, and the whole thing degrades to the old
/// behaviour if the class cannot be found.
#[cfg(target_os = "macos")]
fn make_nonactivating_panel(ns_window: &objc2_app_kit::NSWindow) {
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_app_kit::NSWindowStyleMask;

    let Some(panel_class) = AnyClass::get(c"NSPanel") else {
        return;
    };

    let object: &AnyObject = ns_window.as_ref();
    if object.class() != panel_class {
        // SAFETY: NSPanel is a direct subclass of NSWindow and adds no instance
        // variables, so the two have an identical instance size. objc2 asserts
        // that in debug builds.
        unsafe { AnyObject::set_class(object, panel_class) };
    }

    // A panel that never becomes the active application, so a reminder arriving
    // mid-sentence cannot take the keystroke you were typing.
    let mask = ns_window.styleMask() | NSWindowStyleMask::NonactivatingPanel;
    ns_window.setStyleMask(mask);
}

/// Apply the native behavior that keeps Maa on every Space and above app windows.
///
/// Called both when the window is created and each time it is shown. The initial
/// call admits the panel to every normal and fullscreen Space; the second restores
/// the behavior after Tauri has ordered the native window for display.
#[cfg(target_os = "macos")]
pub fn configure_overlay_window(window: &WebviewWindow<Wry>) -> Result<(), String> {
    use objc2_app_kit::{NSStatusWindowLevel, NSWindowCollectionBehavior};

    // Tauri's own route to the same idea. Setting the collection behaviour by hand
    // was not sufficient on its own, and this also covers Windows, where the
    // equivalent concept is virtual desktops.
    let _ = window.set_visible_on_all_workspaces(true);

    let ns_window = window.ns_window().map_err(|error| error.to_string())?;
    // SAFETY: Tauri hands back the real NSWindow for this webview, and every call
    // below is an ordinary AppKit setter on the main thread.
    unsafe {
        let ns_window = &*ns_window.cast::<objc2_app_kit::NSWindow>();
        make_nonactivating_panel(ns_window);
        ns_window.setHidesOnDeactivate(false);
        // One flag from each mutually exclusive group, which is what AppKit
        // requires: CanJoinAllSpaces (not MoveToActiveSpace), Stationary (not
        // Managed or Transient), FullScreenAuxiliary (not Primary or None).
        ns_window.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::FullScreenAuxiliary,
        );
        // Above the status level, so she clears the menu bar and sits under a
        // physical notch. Raising an ordinary window from 26 to 1000 did not get
        // it onto a fullscreen Space; converting it to a panel did. Keep the
        // lowest level that reliably sits above the active app.
        ns_window.setLevel(NSStatusWindowLevel + 1);
    }
    Ok(())
}

/// Reveal the overlay without stealing focus from whatever the user is doing.
///
/// Order matters: position before showing, or she visibly jumps across the
/// screen on the first reminder after a display change.
pub fn show(window: &WebviewWindow<Wry>) -> Result<(), String> {
    // Give macOS the right level *before* positioning. A normal-level window is
    // clamped below the 30pt menu bar, so setting y=0 first and elevating later
    // still leaves a visible gap below a physical notch.
    #[cfg(target_os = "macos")]
    configure_overlay_window(window)?;

    let _ = reposition(window);

    // The dismiss button and the portrait must be clickable while she is out.
    // A whole-window click-through mode cannot be toggled by `pointerenter`:
    // once clicks pass through, the webview never receives the event that would
    // turn them back on. Keep the small overlay interactive while visible and
    // restore click-through before hiding it.
    let _ = window.set_ignore_cursor_events(false);
    window.show().map_err(|error| error.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let _ = window.set_always_on_top(true);

    // `show()` uses normal AppKit ordering. Because Ghar is an accessory app and
    // intentionally never activates, macOS can leave the window ordered out.
    // `orderFrontRegardless` reveals it without taking keyboard focus.
    // Re-apply after showing, then order front.
    //
    // Tauri's `show()` does its own AppKit ordering, and configuring the window
    // only beforehand was not enough: the overlay stayed bound to a single Space,
    // so on a Mac with more than one desktop she appeared on one of them and was
    // simply absent from the others. Setting the behaviour again once the window
    // is on screen is what actually makes it join every Space.
    #[cfg(target_os = "macos")]
    configure_overlay_window(window)?;

    #[cfg(target_os = "macos")]
    unsafe {
        let ns_window = window.ns_window().map_err(|error| error.to_string())?;
        let ns_window = &*ns_window.cast::<objc2_app_kit::NSWindow>();
        ns_window.orderFrontRegardless();

        // `isOnActiveSpace` is diagnostic only. Before conversion it was false
        // and the full-screen capture showed no overlay; after conversion it is
        // true and CoreGraphics plus a real screenshot both show Maa over Kiro.
        // It is never used to trigger a plain system-notification fallback.
        #[cfg(debug_assertions)]
        eprintln!(
            "[ghar] ordered front: isVisible={}, onActiveSpace={}, level={}",
            ns_window.isVisible(),
            ns_window.isOnActiveSpace(),
            ns_window.level()
        );
    }

    Ok(())
}

pub fn hide(window: &WebviewWindow<Wry>) -> tauri::Result<()> {
    let _ = window.set_ignore_cursor_events(true);
    window.hide()
}

/// Bring the settings window up, creating nothing: it exists from startup,
/// hidden, so opening it is instant.
pub fn open_settings(app: &AppHandle) {
    if let Some(window) = settings_window(app) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
