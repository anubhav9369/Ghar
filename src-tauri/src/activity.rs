//! A local record of what she did and did not say.
//!
//! Ghar has no window of its own, so when a reminder does not arrive there is
//! nothing to inspect. Debug builds print to stderr, but the build people
//! actually run is the release one, and its stderr goes nowhere. That gap cost a
//! long diagnosis: every layer could be proven correct in a debug build while the
//! real failure stayed invisible.
//!
//! This is a log, not analytics. It never leaves the machine, it is plain text
//! the user can read, and it records reminder ids and decisions, never the text
//! of a reminder and nothing about what the user was doing.

use std::fmt::Write as _;
use std::fs;
use std::path::PathBuf;

use chrono::Local;
use tauri::{AppHandle, Manager};

const FILE: &str = "activity.log";

/// Keep the file small enough to open in any editor and read end to end. At one
/// line per reminder this is weeks of history for a normal day.
const MAX_LINES: usize = 500;

fn path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    fs::create_dir_all(&dir).ok()?;
    Some(dir.join(FILE))
}

/// Append one timestamped line, trimming the file when it grows past `MAX_LINES`.
///
/// Every failure here is swallowed on purpose: a log that cannot be written must
/// never stop a reminder from being delivered.
pub fn note(app: &AppHandle, event: &str) {
    let Some(path) = path(app) else { return };

    let mut line = String::new();
    let _ = writeln!(line, "{} {event}", Local::now().format("%Y-%m-%d %H:%M:%S"));

    let existing = fs::read_to_string(&path).unwrap_or_default();
    let combined = format!("{existing}{line}");

    let trimmed = if combined.lines().count() > MAX_LINES {
        let lines: Vec<&str> = combined.lines().collect();
        let keep = &lines[lines.len() - MAX_LINES..];
        let mut out = keep.join("\n");
        out.push('\n');
        out
    } else {
        combined
    };

    let _ = fs::write(&path, trimmed);
}

/// Where the log lives, for the "Reveal log" button in Settings.
pub fn location(app: &AppHandle) -> Option<String> {
    path(app).map(|p| p.to_string_lossy().into_owned())
}
