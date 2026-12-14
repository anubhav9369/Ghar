//! User settings: the shape, the defaults, and how they reach disk.
//!
//! Settings live in a single JSON file managed by `tauri-plugin-store`, so the
//! frontend can read and write the same document without a custom command for
//! every field. Rust keeps a typed mirror because the trigger engine needs to
//! read intervals on a background thread without touching the webview.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

// The store filename and key live in the frontend (`src/store.ts`), which owns
// reading and writing the document. Rust only receives it via `sync_settings`.

/// How often a timed reminder repeats, in minutes.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Intervals {
    pub water: u64,
    pub breaks: u64,
    pub posture: u64,
    pub screen_time: u64,
}

impl Default for Intervals {
    fn default() -> Self {
        // Chosen to be noticeable but not naggy. Water every 45 minutes is the
        // one people actually keep enabled; the rest are deliberately sparse.
        Self {
            water: 45,
            breaks: 60,
            posture: 90,
            screen_time: 120,
        }
    }
}

fn default_breakfast() -> TimeOfDay {
    TimeOfDay {
        hour: 9,
        minute: 30,
    }
}

fn default_lunch() -> TimeOfDay {
    TimeOfDay {
        hour: 13,
        minute: 30,
    }
}

fn default_dinner() -> TimeOfDay {
    TimeOfDay {
        hour: 20,
        minute: 30,
    }
}

fn default_gym() -> TimeOfDay {
    TimeOfDay {
        hour: 17,
        minute: 30,
    }
}

/// A wall-clock time of day, stored as minutes from midnight.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeOfDay {
    pub hour: u32,
    pub minute: u32,
}

impl TimeOfDay {
    pub fn minutes_from_midnight(&self) -> u32 {
        self.hour * 60 + self.minute
    }
}

/// Quiet hours: she says nothing between these two times.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuietHours {
    pub enabled: bool,
    pub start: TimeOfDay,
    pub end: TimeOfDay,
}

impl Default for QuietHours {
    fn default() -> Self {
        Self {
            enabled: true,
            start: TimeOfDay {
                hour: 23,
                minute: 30,
            },
            end: TimeOfDay { hour: 7, minute: 0 },
        }
    }
}

/// One user-authored reminder.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomReminder {
    pub id: String,
    /// What she says, in the user's own words.
    pub message: String,
    /// Repeat interval in minutes. `None` means fire once at `at`.
    #[serde(default)]
    pub every_minutes: Option<u64>,
    /// Fixed time of day, for once-a-day reminders.
    #[serde(default)]
    pub at: Option<TimeOfDay>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// Language code, e.g. "hi" or "ta".
    pub language: String,
    /// Appearance id from `src/data/appearances.ts`.
    pub appearance: String,
    /// Master switch. The tray toggles this.
    pub paused: bool,
    /// Per-reminder on/off, keyed by `ReminderId`.
    pub enabled: HashMap<String, bool>,
    pub intervals: Intervals,
    pub quiet_hours: QuietHours,
    /// Time she says good morning.
    pub morning_at: TimeOfDay,
    /// Time she tells you to sleep.
    pub bedtime_at: TimeOfDay,
    /// Mealtimes. Defaults are deliberately Indian-household hours.
    ///
    /// `serde(default)` matters here: a settings document written by an older
    /// build has no mealtimes, and a missing field must not fail the whole sync.
    #[serde(default = "default_breakfast")]
    pub breakfast_at: TimeOfDay,
    #[serde(default = "default_lunch")]
    pub lunch_at: TimeOfDay,
    #[serde(default = "default_dinner")]
    pub dinner_at: TimeOfDay,
    /// Time to head to the gym.
    #[serde(default = "default_gym")]
    pub gym_at: TimeOfDay,
    /// Skip reminders when you have not touched the machine for this long.
    pub idle_skip_minutes: u64,
    /// Show the English translation under her line.
    pub show_translation: bool,
    /// Also post a system notification when the overlay is suppressed.
    pub fallback_to_notification: bool,
    pub launch_at_login: bool,
    /// Date of birth as YYYY-MM-DD. The scheduler compares month/day only.
    #[serde(default)]
    pub birthday: Option<String>,
    pub custom_reminders: Vec<CustomReminder>,
    /// The date she last said good morning, as YYYY-MM-DD.
    ///
    /// Written by the webview when the greeting is delivered. The trigger loop's
    /// own "already fired today" memory is in-process, so without this a restart
    /// at lunchtime would greet you all over again.
    #[serde(default)]
    pub last_greeted_on: Option<String>,
    /// Set once the first-run greeting has been shown.
    pub onboarded: bool,
}

impl Default for Settings {
    fn default() -> Self {
        let mut enabled = HashMap::new();
        // Mirrors `defaultEnabled` in src/data/reminders.ts. Birthday waits for
        // a configured date; weather waits for a future location integration.
        for id in [
            "greeting",
            "water",
            "breakfast",
            "lunch",
            "dinner",
            "gym",
            "breaks",
            "posture",
            "battery",
            "charger",
            "screenTime",
            "bedtime",
            "call",
            "festival",
            "custom",
        ] {
            enabled.insert(id.to_string(), true);
        }
        enabled.insert("weather".to_string(), false);
        enabled.insert("birthday".to_string(), false);

        Self {
            language: "hi".to_string(),
            appearance: "classic".to_string(),
            paused: false,
            enabled,
            intervals: Intervals::default(),
            quiet_hours: QuietHours::default(),
            // A floor, not an appointment: she greets you the first time you are
            // at the machine at or after this.
            morning_at: TimeOfDay { hour: 5, minute: 0 },
            bedtime_at: TimeOfDay {
                hour: 23,
                minute: 0,
            },
            breakfast_at: TimeOfDay {
                hour: 9,
                minute: 30,
            },
            lunch_at: TimeOfDay {
                hour: 13,
                minute: 30,
            },
            dinner_at: TimeOfDay {
                hour: 20,
                minute: 30,
            },
            gym_at: TimeOfDay {
                hour: 17,
                minute: 30,
            },
            idle_skip_minutes: 10,
            show_translation: true,
            fallback_to_notification: true,
            launch_at_login: false,
            birthday: None,
            custom_reminders: Vec::new(),
            last_greeted_on: None,
            onboarded: false,
        }
    }
}

impl Settings {
    /// Whether a given reminder id is switched on.
    pub fn is_enabled(&self, id: &str) -> bool {
        self.enabled.get(id).copied().unwrap_or(false)
    }

    /// Whether `minutes_from_midnight` falls inside quiet hours.
    /// Handles windows that cross midnight, which is the normal case.
    pub fn in_quiet_hours(&self, now_minutes: u32) -> bool {
        if !self.quiet_hours.enabled {
            return false;
        }
        let start = self.quiet_hours.start.minutes_from_midnight();
        let end = self.quiet_hours.end.minutes_from_midnight();
        if start == end {
            return false;
        }
        if start < end {
            now_minutes >= start && now_minutes < end
        } else {
            // e.g. 23:30 -> 07:00
            now_minutes >= start || now_minutes < end
        }
    }
}

/// Shared, mutable settings for the background trigger loop.
pub type SharedSettings = Arc<Mutex<Settings>>;
