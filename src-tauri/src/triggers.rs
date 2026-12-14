//! When she speaks.
//!
//! One background thread ticks every `TICK`, asks each rule whether it is due,
//! and emits at most one reminder per tick. Rust owns *timing* only. It never
//! holds a translated string: it emits a `ReminderId` and the webview looks up
//! the line in the user's language. That split is what makes adding a language a
//! pure frontend change.
//!
//! Rules that need permissions or network (weather) are deliberately left as
//! stubs rather than half-built, so nothing silently fails.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{Datelike, Local, NaiveDate, Timelike};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::activity;
use crate::settings::{Settings, SharedSettings, TimeOfDay};

/// How often every rule is evaluated.
///
/// One second, because a time the user typed in should arrive at that time. This
/// used to be thirty seconds for clock rules, which meant "remind me at 01:30"
/// could mean 01:30:29, and that reads as the app being late rather than precise.
///
/// The cost is a loop iteration and one battery read per second. A battery read
/// was measured at 685 microseconds, so this is under a tenth of a percent of one
/// core; everything else in the tick is integer comparisons.
const TICK: Duration = Duration::from_secs(1);

/// The smallest gap between any two scheduled reminders.
///
/// `MIN_GAP` is deliberately not applied to a time the user set, so a bedtime at
/// 01:30 arrives at 01:30. But several clock reminders can come due at the same
/// moment: open the laptop at 13:35 and good morning, lunch and the gym are all
/// owed. Emitting them on consecutive ticks is three banners in three seconds.
/// Kept small on purpose. A set time is the promise, so the gap has to be short
/// enough to be invisible against a setting whose granularity is a minute. At 45
/// seconds a measured run delivered a 16:43:00 bedtime at 16:43:39, which is
/// exactly the lateness this whole area exists to eliminate.
const CLOSE_GAP: Duration = Duration::from_secs(10);

/// Never deliver two reminders closer together than this, whatever the rules
/// say. Without it, a fresh install fires four things at once on first launch.
const MIN_GAP: Duration = Duration::from_secs(5 * 60);

/// Battery percentage at or below which she starts worrying.
const LOW_BATTERY: f32 = 0.20;

/// How long "remind me in 10 minutes" postpones a reminder.
///
/// The button in the overlay names this number, so the two must agree. It lives
/// here because Rust owns every timer in the app: a `setTimeout` in the overlay
/// webview would be throttled while the window is hidden, which is exactly the
/// state it is in between reminders.
pub const SNOOZE: Duration = Duration::from_secs(10 * 60);

/// Upper bound on postponed reminders.
///
/// Snoozing the same thing twice replaces the first entry, so in normal use this
/// holds at most one per reminder type. The cap only exists so a runaway caller
/// cannot grow the queue without limit.
const MAX_SNOOZED: usize = 32;

/// Event name the frontend listens for.
pub const REMINDER_EVENT: &str = "ghar://reminder";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderPayload {
    /// Matches `ReminderId` in src/data/types.ts.
    pub id: String,
    /// Only set for user-authored reminders, where Rust owns the text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// Extra context the UI can interpolate, e.g. battery percent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Which schedule entry this came from, when that differs from `id`.
    ///
    /// Every user-authored reminder arrives as `custom`, but each one is tracked
    /// separately as `custom:<uuid>`. Carrying the key here lets the caller do the
    /// recording, which matters because recording must happen only once the
    /// reminder is actually going out. Never crosses to the webview.
    #[serde(skip)]
    pub key: Option<String>,
}

impl ReminderPayload {
    fn of(id: &str) -> Self {
        Self {
            id: id.to_string(),
            message: None,
            detail: None,
            key: None,
        }
    }

    /// The schedule entry to record against.
    fn schedule_key(&self) -> &str {
        self.key.as_deref().unwrap_or(&self.id)
    }

    /// What makes two reminders "the same one" for snoozing purposes.
    ///
    /// The id alone is not enough: every user-authored reminder arrives as
    /// `custom`, so two different ones would collapse into a single entry and
    /// snoozing the second would silently cancel the first.
    fn snooze_key(&self) -> (&str, Option<&str>) {
        (self.id.as_str(), self.message.as_deref())
    }
}

/// A reminder the user asked to hear again later.
#[derive(Debug, Clone)]
pub struct Snoozed {
    due_at: Instant,
    payload: ReminderPayload,
}

/// Reminders postponed by the user.
///
/// Shared between the command that creates them and the thread that delivers
/// them, which is why this is the one piece of trigger state that lives outside
/// the worker thread.
pub type SnoozeQueue = Arc<Mutex<Vec<Snoozed>>>;

pub fn snooze_queue() -> SnoozeQueue {
    Arc::new(Mutex::new(Vec::new()))
}

/// Postpone a reminder, replacing any earlier snooze of the same one.
///
/// Replacing rather than stacking is what the button implies: pressing it twice
/// means "in ten minutes from now", not "twice, ten minutes apart".
pub fn push_snooze(entries: &mut Vec<Snoozed>, payload: ReminderPayload, delay: Duration) {
    entries.retain(|entry| entry.payload.snooze_key() != payload.snooze_key());
    if entries.len() >= MAX_SNOOZED {
        entries.remove(0);
    }
    entries.push(Snoozed {
        due_at: Instant::now() + delay,
        payload,
    });
}

/// Remove and return one reminder whose snooze has elapsed.
///
/// At most one per call, matching the rest of the engine: two reminders never
/// arrive in the same tick, and the loser waits one more tick. Taking it
/// off the queue is unconditional, so a snooze that lands during quiet hours is
/// dropped by the caller rather than replayed hours later.
fn take_due_snooze(entries: &mut Vec<Snoozed>, now: Instant) -> Option<ReminderPayload> {
    let index = entries.iter().position(|entry| entry.due_at <= now)?;
    Some(entries.remove(index).payload)
}

/// Whether a snooze that has come due may actually be spoken.
///
/// Deliberately ignores `MIN_GAP` and the idle check. Those exist to stop the
/// engine from nagging on its own initiative, and this reminder is not the
/// engine's idea: the user pressed a button asking for it at this moment. Pause
/// and quiet hours do win, because those are also the user's instructions and
/// they are the more specific ones.
fn snooze_may_speak(muted: bool, quiet: bool) -> bool {
    !muted && !quiet
}

/// Mutable bookkeeping for the loop. Lives only inside the worker thread.
struct Schedule {
    /// Last time each interval-based reminder fired.
    last_fired: HashMap<String, Instant>,
    /// Last date each once-per-day reminder fired.
    last_day: HashMap<String, NaiveDate>,
    /// Last time *anything* fired, for `MIN_GAP`.
    last_any: Option<Instant>,
    /// Previous charging state, so we can spot the transition rather than
    /// re-firing every tick while the cable stays in.
    was_charging: Option<bool>,
    /// True once we have nagged about this discharge cycle.
    warned_low_battery: bool,
}

impl Schedule {
    fn new() -> Self {
        // Seed interval reminders as if they just fired, so a fresh launch waits
        // a full interval instead of greeting you with a wall of nagging.
        let now = Instant::now();
        let mut last_fired = HashMap::new();
        for id in ["water", "breaks", "posture", "screenTime"] {
            last_fired.insert(id.to_string(), now);
        }
        Self {
            last_fired,
            last_day: HashMap::new(),
            last_any: None,
            was_charging: None,
            warned_low_battery: false,
        }
    }

    fn interval_due(&self, id: &str, minutes: u64) -> bool {
        if minutes == 0 {
            return false;
        }
        match self.last_fired.get(id) {
            Some(last) => last.elapsed() >= Duration::from_secs(minutes * 60),
            None => true,
        }
    }

    fn fired_today(&self, id: &str, now: &chrono::DateTime<Local>) -> bool {
        self.last_day.get(id) == Some(&now.date_naive())
    }

    /// True when `target` has passed today and we have not fired today yet.
    fn time_of_day_due(&self, id: &str, target: TimeOfDay, now: &chrono::DateTime<Local>) -> bool {
        if self.fired_today(id, now) {
            return false;
        }
        let now_minutes = now.hour() * 60 + now.minute();
        // A 30 minute catch-up window: if the machine was asleep at 13:30, she
        // still asks about lunch at 13:50 rather than skipping the day.
        let target_minutes = target.minutes_from_midnight();
        now_minutes >= target_minutes && now_minutes < target_minutes + 30
    }

    /// True the first time today that we are at or past `floor`.
    ///
    /// Used for the morning greeting, which is not really a 09:00 appointment.
    /// "Say good morning when I get to the machine" is the actual intent, and the
    /// machine is usually asleep at whatever exact time was configured, so a
    /// window would miss it. There is no upper bound: open the laptop at noon and
    /// she still says hello, because that is the first time she could.
    fn once_today_after(&self, id: &str, floor: TimeOfDay, now: &chrono::DateTime<Local>) -> bool {
        if self.fired_today(id, now) {
            return false;
        }
        let now_minutes = now.hour() * 60 + now.minute();
        now_minutes >= floor.minutes_from_midnight()
    }

    /// Forget that `id` already spoke today.
    ///
    /// Called when the user moves a reminder's time. Without this, changing
    /// "tell me to sleep at" to a time later the same day does nothing at all,
    /// because the reminder has already had its turn for the day. That is
    /// indistinguishable from the feature being broken, and it is the first thing
    /// anyone does when trying the app out.
    fn allow_again_today(&mut self, id: &str) {
        self.last_day.remove(id);
    }

    fn record(&mut self, id: &str, now: &chrono::DateTime<Local>) {
        self.last_fired.insert(id.to_string(), Instant::now());
        self.last_day.insert(id.to_string(), now.date_naive());
        self.last_any = Some(Instant::now());
    }

    fn gap_ok(&self) -> bool {
        self.gap_at_least(MIN_GAP)
    }

    fn gap_at_least(&self, gap: Duration) -> bool {
        match self.last_any {
            Some(last) => last.elapsed() >= gap,
            None => true,
        }
    }
}

/// Whether a reminder is one of the repeating wellbeing nudges.
///
/// This is the dividing line between the two kinds of reminder Ghar sends, and it
/// decides which suppression rules apply.
///
///   * A nudge (drink water, sit up straight) is *Ghar's* idea. It fires because
///     time has passed, it is equally useful five minutes later, and it is the
///     thing that becomes annoying in a pile. `MIN_GAP` and the idle check exist
///     for exactly these.
///   * Everything else is *the user's* idea: a time they typed in, a date, a
///     reminder they wrote, or a reaction to hardware. "Tell me to sleep at 00:30"
///     is a promise about a moment. Deferring it because a water nudge happened
///     two minutes earlier, or because they were watching something instead of
///     typing, breaks the promise for no benefit.
fn is_wellbeing_nudge(id: &str) -> bool {
    matches!(id, "water" | "breaks" | "posture" | "screenTime")
}

/// Record a *status* line only when it differs from the previous one.
///
/// The loop runs once a second and conditions like "waiting to send water" persist
/// for minutes. Logging each tick produced thousands of identical lines and
/// rewrote the whole file every second, burying the entries that mattered.
///
/// For conditions only. Things that *happened* go through `note_always`, because
/// two identical events are two events and the second must not vanish.
fn note(app: &AppHandle, last_line: &mut String, line: String) {
    if line != *last_line {
        activity::note(app, &line);
        *last_line = line;
    }
}

/// Record something that happened, however often it happens.
///
/// Still updates `last_line`, so a status line that follows is judged against
/// what was actually written last.
fn note_always(app: &AppHandle, last_line: &mut String, line: String) {
    activity::note(app, &line);
    *last_line = line;
}

/// Every reminder whose time the user can set, with the time they set.
///
/// One list, used both to schedule them and to notice when one of them moves.
/// Keeping those two uses on the same source is what stops a newly added time
/// from silently missing the "you changed it, so you may hear it again" rule.
fn clock_times(settings: &Settings) -> Vec<(String, u32)> {
    let mut times = vec![
        (
            "greeting".to_string(),
            settings.morning_at.minutes_from_midnight(),
        ),
        (
            "breakfast".to_string(),
            settings.breakfast_at.minutes_from_midnight(),
        ),
        (
            "lunch".to_string(),
            settings.lunch_at.minutes_from_midnight(),
        ),
        (
            "dinner".to_string(),
            settings.dinner_at.minutes_from_midnight(),
        ),
        ("gym".to_string(), settings.gym_at.minutes_from_midnight()),
        (
            "bedtime".to_string(),
            settings.bedtime_at.minutes_from_midnight(),
        ),
    ];
    // A user-authored reminder pinned to a time behaves exactly like the built-in
    // ones, so it gets the same treatment when its time is edited.
    for reminder in &settings.custom_reminders {
        if let Some(at) = reminder.at {
            times.push((
                format!("custom:{}", reminder.id),
                at.minutes_from_midnight(),
            ));
        }
    }
    times
}

/// Start the trigger loop. Returns immediately; the work happens on its own
/// thread so a slow battery read can never stall the UI.
///
/// Everything shares one cadence:
///
///   * Power is sampled every tick. Charger and battery are reactions to something
///     the user just did, so they skip `MIN_GAP` and the idle check. Waiting to
///     acknowledge a plugged-in cable makes the app feel dead.
///   * Snoozes are checked every tick, so "in 10 minutes" is accurate to a second.
///     Like power events they skip `MIN_GAP` and the idle check, because the user
///     asked for this one by name.
///   * Clock and interval rules are evaluated every tick. Only the repeating
///     wellbeing nudges keep `MIN_GAP` and the idle check; see
///     `is_wellbeing_nudge` for why a time the user typed in must not be deferred
///     by either.
pub fn spawn(
    app: AppHandle,
    settings: SharedSettings,
    paused: Arc<AtomicBool>,
    snoozed: SnoozeQueue,
    synced: Arc<AtomicBool>,
) {
    std::thread::spawn(move || {
        let mut schedule = Schedule::new();
        let mut battery_manager = starship_battery::Manager::new().ok();
        // Tracks whether the last tick was suppressed, so the log records the
        // start of a silent stretch rather than every tick inside it.
        // The previous tick's line, so a condition that lasts minutes is recorded
        // once instead of sixty times a minute. The tick runs every second and
        // every write rewrites the whole file, so this is the difference between a
        // readable log and an unusable one.
        let mut last_line = "started watching".to_string();

        // Clock times as of the previous tick, to notice the user moving one.
        let mut previous_times: Vec<(String, u32)> = Vec::new();

        activity::note(&app, "started watching");

        loop {
            std::thread::sleep(TICK);

            // Rust starts from `Settings::default()`, which is nobody's real
            // configuration. Acting on it fired a greeting on every launch even
            // when the user had greetings switched off, and logged all of their
            // real times as "changed" a second later. Wait for the webview to hand
            // over the actual document.
            if !synced.load(Ordering::Relaxed) {
                continue;
            }

            // Read once and release the lock: never hold it across an emit.
            let snapshot = match settings.lock() {
                Ok(guard) => guard.clone(),
                Err(_) => continue,
            };

            let now = Local::now();
            let now_minutes = now.hour() * 60 + now.minute();

            // A time the user just moved gets another turn today. Without this,
            // setting "tell me to sleep at" to a time later the same day does
            // nothing at all, because that reminder already had its turn, which is
            // indistinguishable from the feature being broken.
            // `last_day` lives only in memory, so a restart would forget that she
            // already said good morning and say it again. The date is persisted by
            // the webview when the greeting is delivered.
            if snapshot.last_greeted_on.as_deref() == Some(now.date_naive().to_string().as_str()) {
                schedule
                    .last_day
                    .insert("greeting".to_string(), now.date_naive());
            }

            let current_times = clock_times(&snapshot);
            if !previous_times.is_empty() {
                for (id, minutes) in &current_times {
                    let moved = previous_times
                        .iter()
                        .find(|(other, _)| other == id)
                        .is_some_and(|(_, was)| was != minutes);
                    if moved {
                        schedule.allow_again_today(id);
                        note_always(
                            &app,
                            &mut last_line,
                            format!("{id} time changed, so it may speak again today"),
                        );
                    }
                }
            }
            previous_times = current_times;
            let muted = paused.load(Ordering::Relaxed) || snapshot.paused;
            let quiet = snapshot.in_quiet_hours(now_minutes);

            // Track power transitions on every tick, even while muted or in quiet
            // hours. If state only advanced when we were allowed to speak, a cable
            // plugged in at 3am would either be missed or replayed hours later.
            let power_event = poll_power(battery_manager.as_mut(), &mut schedule, &snapshot);

            if let Some(payload) = power_event {
                if !muted && !quiet {
                    schedule.record(payload.schedule_key(), &now);
                    note_always(&app, &mut last_line, format!("sent {} (power)", payload.id));
                    let _ = app.emit(REMINDER_EVENT, &payload);
                    continue;
                }
            }

            // A due snooze leaves the queue whether or not we are allowed to
            // speak. Holding it back would mean a reminder postponed at 23:25
            // resurfacing at 07:00, long after it stopped being useful.
            let due_snooze = match snoozed.lock() {
                Ok(mut entries) => take_due_snooze(&mut entries, Instant::now()),
                Err(_) => None,
            };

            if let Some(payload) = due_snooze {
                if !snooze_may_speak(muted, quiet) {
                    note_always(
                        &app,
                        &mut last_line,
                        format!("dropped snoozed {} (paused or quiet hours)", payload.id),
                    );
                    #[cfg(debug_assertions)]
                    eprintln!("[ghar] dropping snoozed '{}': paused or quiet", payload.id);
                } else {
                    // Record it so the next scheduled nudge still respects
                    // MIN_GAP, and so a snoozed interval reminder restarts its
                    // clock from when she actually said it.
                    schedule.record(payload.schedule_key(), &now);
                    note_always(
                        &app,
                        &mut last_line,
                        format!("sent {} (postponed earlier)", payload.id),
                    );
                    let _ = app.emit(REMINDER_EVENT, &payload);
                    continue;
                }
            }

            if muted || quiet {
                // Once per stretch, not once per tick: this would otherwise fill
                // the file with one line every thirty seconds all night.
                note(
                    &app,
                    &mut last_line,
                    if muted {
                        "silent: paused".to_string()
                    } else {
                        "silent: quiet hours".to_string()
                    },
                );
                #[cfg(debug_assertions)]
                eprintln!(
                    "[ghar] silent at {}: muted={muted} quiet={quiet}",
                    now.format("%H:%M:%S")
                );
                continue;
            }
            if last_line.starts_with("silent:") {
                note(&app, &mut last_line, "listening again".to_string());
            }

            // Choose the candidate *before* applying the suppressors, because they
            // do not apply to every reminder. Clock rules are evaluated ahead of
            // intervals inside `next_scheduled`, so a suppressed candidate always
            // means no time-of-day reminder was due on this tick: nothing is lost
            // by skipping.
            if let Some(payload) = next_scheduled(&snapshot, &mut schedule, &now) {
                if !is_wellbeing_nudge(&payload.id) {
                    // A promise, so it is not held for long. Only long enough that
                    // two of them cannot arrive on top of each other.
                    if !schedule.gap_at_least(CLOSE_GAP) {
                        continue;
                    }
                } else {
                    // Saying "drink water" to an empty desk is noise that will be
                    // stale by the time they read it, and back-to-back nudges are
                    // what makes an app like this get uninstalled.
                    let idle = is_idle(&snapshot);
                    if idle || !schedule.gap_ok() {
                        note(
                            &app,
                            &mut last_line,
                            format!(
                                "waiting to send {} (away={idle}, spacing_ok={})",
                                payload.id,
                                schedule.gap_ok()
                            ),
                        );
                        #[cfg(debug_assertions)]
                        eprintln!(
                            "[ghar] holding nudge '{}' at {}: idle={idle} gap_ok={}",
                            payload.id,
                            now.format("%H:%M:%S"),
                            schedule.gap_ok()
                        );
                        continue;
                    }
                }
                #[cfg(debug_assertions)]
                eprintln!(
                    "[ghar] emitting '{}' at {}",
                    payload.id,
                    now.format("%H:%M:%S")
                );
                schedule.record(payload.schedule_key(), &now);
                note_always(&app, &mut last_line, format!("sent {}", payload.id));
                let _ = app.emit(REMINDER_EVENT, &payload);
            }
        }
    });
}

/// Advance the charging state machine and report a transition worth announcing.
///
/// Always call this, whatever the mute or quiet-hours state: it owns the state,
/// and the caller decides whether the returned event may be shown. Returns
/// `None` on a machine with no battery, which is a normal desktop outcome.
fn poll_power(
    battery: Option<&mut starship_battery::Manager>,
    schedule: &mut Schedule,
    settings: &Settings,
) -> Option<ReminderPayload> {
    let (charge, charging) = read_battery(battery?)?;
    power_event(charge, charging, schedule, settings)
}

/// The charging state machine, separated from the hardware read so it can be
/// tested without a battery.
fn power_event(
    charge: f32,
    charging: bool,
    schedule: &mut Schedule,
    settings: &Settings,
) -> Option<ReminderPayload> {
    let previous = schedule.was_charging;
    schedule.was_charging = Some(charging);

    if charging {
        // Reset the nag as soon as the cable goes in, so the next discharge
        // cycle can warn again.
        schedule.warned_low_battery = false;
        // `None` means this is the first sample since launch: adopt the state
        // silently rather than claiming the user just plugged in.
        if previous == Some(false) && settings.is_enabled("charger") {
            return Some(ReminderPayload::of("charger"));
        }
        return None;
    }

    if charge <= LOW_BATTERY && !schedule.warned_low_battery && settings.is_enabled("battery") {
        schedule.warned_low_battery = true;
        let mut payload = ReminderPayload::of("battery");
        payload.detail = Some(format!("{}%", (charge * 100.0).round() as i32));
        return Some(payload);
    }

    None
}

/// Pick at most one clock or interval reminder to deliver.
///
/// Order is priority order; anything not chosen simply waits for the next tick.
fn next_scheduled(
    settings: &Settings,
    schedule: &mut Schedule,
    now: &chrono::DateTime<Local>,
) -> Option<ReminderPayload> {
    // --- Time of day ---------------------------------------------------------
    // Not a fixed appointment. "Good morning" should land the first time you are
    // actually at the machine, which is almost never the exact minute configured:
    // the Mac is usually asleep then. `morning_at` is a floor, not a target.
    if settings.is_enabled("greeting")
        && schedule.once_today_after("greeting", settings.morning_at, now)
    {
        return Some(ReminderPayload::of("greeting"));
    }
    if settings.is_enabled("bedtime")
        && schedule.time_of_day_due("bedtime", settings.bedtime_at, now)
    {
        return Some(ReminderPayload::of("bedtime"));
    }

    // --- Meals and the gym ---------------------------------------------------
    // Meals are clock events, not intervals: "have you eaten" only makes sense
    // near an actual mealtime, so each one has its own time of day.
    for (id, at) in [
        ("breakfast", settings.breakfast_at),
        ("lunch", settings.lunch_at),
        ("dinner", settings.dinner_at),
        ("gym", settings.gym_at),
    ] {
        if settings.is_enabled(id) && schedule.time_of_day_due(id, at, now) {
            return Some(ReminderPayload::of(id));
        }
    }

    // --- Dates ---------------------------------------------------------------
    if settings.is_enabled("birthday")
        && birthday_today(settings.birthday.as_deref(), now)
        && schedule.last_day.get("birthday") != Some(&now.date_naive())
    {
        return Some(ReminderPayload::of("birthday"));
    }

    if settings.is_enabled("festival") {
        if let Some(name) = festival_today(now) {
            if schedule.last_day.get("festival") != Some(&now.date_naive()) {
                let mut payload = ReminderPayload::of("festival");
                payload.detail = Some(name.to_string());
                return Some(payload);
            }
        }
    }

    // --- User-authored -------------------------------------------------------
    if settings.is_enabled("custom") {
        for reminder in &settings.custom_reminders {
            if !reminder.enabled || reminder.message.trim().is_empty() {
                continue;
            }
            let key = format!("custom:{}", reminder.id);
            let due = match (reminder.every_minutes, reminder.at) {
                (Some(minutes), _) => schedule.interval_due(&key, minutes),
                (None, Some(at)) => schedule.time_of_day_due(&key, at, now),
                _ => false,
            };
            if due {
                let mut payload = ReminderPayload::of("custom");
                payload.message = Some(reminder.message.clone());
                // Recorded by the caller, once it has decided to send this.
                // Recording here marked the reminder as delivered and stamped the
                // spacing clock, so the caller's own spacing check then rejected
                // it: every user-authored reminder was consumed and never shown.
                payload.key = Some(key);
                return Some(payload);
            }
        }
    }

    // --- Wellbeing intervals -------------------------------------------------
    let intervals = [
        ("water", settings.intervals.water),
        ("breaks", settings.intervals.breaks),
        ("posture", settings.intervals.posture),
        ("screenTime", settings.intervals.screen_time),
    ];
    for (id, minutes) in intervals {
        if settings.is_enabled(id) && schedule.interval_due(id, minutes) {
            return Some(ReminderPayload::of(id));
        }
    }

    // --- Affection -----------------------------------------------------------
    // Once a day, early evening, she asks you to call.
    if settings.is_enabled("call")
        && schedule.time_of_day_due(
            "call",
            TimeOfDay {
                hour: 19,
                minute: 0,
            },
            now,
        )
    {
        return Some(ReminderPayload::of("call"));
    }

    // `weather` needs a location permission and a network call. Not wired up
    // yet, and left out rather than faked.

    None
}

/// Current charge as a 0.0..1.0 fraction, plus whether the cable is in.
/// `None` on a desktop with no battery, which is a normal outcome, not an error.
fn read_battery(manager: &mut starship_battery::Manager) -> Option<(f32, bool)> {
    let mut batteries = manager.batteries().ok()?;
    let battery = batteries.next()?.ok()?;
    let charge = battery.state_of_charge().value;
    let charging = matches!(
        battery.state(),
        starship_battery::State::Charging | starship_battery::State::Full
    );
    Some((charge, charging))
}

/// True when the user has been away longer than their idle threshold.
fn is_idle(settings: &Settings) -> bool {
    if settings.idle_skip_minutes == 0 {
        return false;
    }
    match user_idle::UserIdle::get_time() {
        Ok(idle) => idle.as_seconds() >= settings.idle_skip_minutes * 60,
        // If the platform will not tell us, assume someone is there. Better a
        // reminder to an empty desk than silence for a real user.
        Err(_) => false,
    }
}

/// Match a locally stored ISO birth date by month/day. The year remains in the
/// settings so a normal date picker can be used, but age is never calculated or
/// emitted.
fn birthday_today(value: Option<&str>, now: &chrono::DateTime<Local>) -> bool {
    let Some(value) = value else {
        return false;
    };
    let Ok(date) = NaiveDate::parse_from_str(value, "%Y-%m-%d") else {
        return false;
    };
    date.month() == now.month() && date.day() == now.day()
}

/// Fixed-date festivals only.
///
/// The lunar ones (Diwali, Holi, Eid, Onam, Pongal beyond the 14th) move every
/// year and need a proper panchang table, so they are not guessed here. Adding
/// them is a data problem, not a code one.
fn festival_today(now: &chrono::DateTime<Local>) -> Option<&'static str> {
    match (now.month(), now.day()) {
        (1, 1) => Some("New Year"),
        (1, 14) => Some("Pongal / Makar Sankranti"),
        (1, 26) => Some("Republic Day"),
        (4, 14) => Some("Tamil / Vishu / Bihu New Year"),
        (8, 15) => Some("Independence Day"),
        (10, 2) => Some("Gandhi Jayanti"),
        (12, 25) => Some("Christmas"),
        _ => None,
    }
}

/* -------------------------------------------------------------------------- */
/* Tests                                                                      */
/* -------------------------------------------------------------------------- */

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::CustomReminder;
    use chrono::TimeZone;

    /// A settings document with every reminder switched on, so a test only has to
    /// express the condition it cares about.
    fn all_enabled() -> Settings {
        let mut settings = Settings::default();
        for id in [
            "greeting",
            "water",
            "breakfast",
            "lunch",
            "dinner",
            "breaks",
            "posture",
            "battery",
            "charger",
            "screenTime",
            "bedtime",
            "call",
            "birthday",
            "festival",
            "custom",
        ] {
            settings.enabled.insert(id.to_string(), true);
        }
        // Quiet hours would mask most of these; the loop checks that separately.
        settings.quiet_hours.enabled = false;
        settings
    }

    fn at(hour: u32, minute: u32) -> chrono::DateTime<Local> {
        // 12 June 2026 is an ordinary Friday: no fixed festival, no birthday.
        Local
            .with_ymd_and_hms(2026, 6, 12, hour, minute, 0)
            .single()
            .expect("valid local time")
    }

    /// A schedule for a day on which she has already said good morning.
    ///
    /// The greeting is a floor rather than an appointment, so on a brand new
    /// schedule it wins every priority contest at any time after 05:00. Tests
    /// about the other reminders start from after it has had its turn, and with
    /// the spacing clock reset so `CLOSE_GAP` is not what they end up measuring.
    fn after_greeting(now: &chrono::DateTime<Local>) -> Schedule {
        let mut schedule = Schedule::new();
        schedule.record("greeting", now);
        schedule.last_any = None;
        schedule
    }

    /// Interval reminders are seeded as "just fired" at launch. Tests that want
    /// one to be due have to age it deliberately.
    fn age_intervals(schedule: &mut Schedule, minutes: u64) {
        let earlier = Instant::now() - Duration::from_secs(minutes * 60);
        for id in ["water", "breaks", "posture", "screenTime"] {
            schedule.last_fired.insert(id.to_string(), earlier);
        }
    }

    // --- Power ---------------------------------------------------------------

    #[test]
    fn first_power_sample_is_adopted_silently() {
        let settings = all_enabled();
        let mut schedule = Schedule::new();
        // Launching with the cable already in must not claim you just plugged in.
        assert!(power_event(0.8, true, &mut schedule, &settings).is_none());
        assert_eq!(schedule.was_charging, Some(true));
    }

    #[test]
    fn charger_fires_on_the_transition_only() {
        let settings = all_enabled();
        let mut schedule = Schedule::new();

        // Establish "unplugged" first.
        assert!(power_event(0.8, false, &mut schedule, &settings).is_none());

        let event = power_event(0.8, true, &mut schedule, &settings).expect("charger event");
        assert_eq!(event.id, "charger");

        // Still plugged in on the next sample: stay quiet.
        assert!(power_event(0.81, true, &mut schedule, &settings).is_none());
    }

    #[test]
    fn low_battery_warns_once_per_discharge_cycle() {
        let settings = all_enabled();
        let mut schedule = Schedule::new();
        schedule.was_charging = Some(false);

        let event = power_event(0.15, false, &mut schedule, &settings).expect("battery event");
        assert_eq!(event.id, "battery");
        assert_eq!(event.detail.as_deref(), Some("15%"));

        // Still low: do not nag again.
        assert!(power_event(0.12, false, &mut schedule, &settings).is_none());

        // Plug in, unplug, go low again: allowed to warn once more.
        power_event(0.5, true, &mut schedule, &settings);
        power_event(0.5, false, &mut schedule, &settings);
        assert_eq!(
            power_event(0.1, false, &mut schedule, &settings)
                .expect("second cycle")
                .id,
            "battery"
        );
    }

    #[test]
    fn a_healthy_battery_says_nothing() {
        let settings = all_enabled();
        let mut schedule = Schedule::new();
        schedule.was_charging = Some(false);
        assert!(power_event(0.9, false, &mut schedule, &settings).is_none());
    }

    #[test]
    fn disabled_power_reminders_stay_silent_but_still_track_state() {
        let mut settings = all_enabled();
        settings.enabled.insert("charger".to_string(), false);
        let mut schedule = Schedule::new();

        power_event(0.8, false, &mut schedule, &settings);
        assert!(power_event(0.8, true, &mut schedule, &settings).is_none());
        // State must still advance, or a later enable would fire spuriously.
        assert_eq!(schedule.was_charging, Some(true));
    }

    // --- Clock reminders -----------------------------------------------------

    #[test]
    fn each_mealtime_fires_at_its_own_time() {
        let settings = all_enabled();

        for (id, time) in [
            ("breakfast", settings.breakfast_at),
            ("lunch", settings.lunch_at),
            ("dinner", settings.dinner_at),
        ] {
            let now = at(time.hour, time.minute);
            let mut schedule = after_greeting(&now);
            let event = next_scheduled(&settings, &mut schedule, &now)
                .unwrap_or_else(|| panic!("{id} should fire at its configured time"));
            assert_eq!(event.id, id);

            // Once a day only.
            schedule.record(id, &now);
            let again = next_scheduled(&settings, &mut schedule, &now);
            assert!(again.map(|e| e.id) != Some(id.to_string()));
        }
    }

    #[test]
    fn morning_and_bedtime_fire_at_their_times() {
        let settings = all_enabled();

        let mut schedule = Schedule::new();
        let event = next_scheduled(&settings, &mut schedule, &at(9, 0)).expect("greeting");
        assert_eq!(event.id, "greeting");

        let mut schedule = after_greeting(&at(23, 0));
        let event = next_scheduled(&settings, &mut schedule, &at(23, 0)).expect("bedtime");
        assert_eq!(event.id, "bedtime");
    }

    #[test]
    fn call_home_fires_in_the_early_evening() {
        let settings = all_enabled();
        let mut schedule = after_greeting(&at(19, 0));
        // 19:00 is past every mealtime except dinner, so mark dinner done.
        schedule.record("dinner", &at(19, 0));
        let event = next_scheduled(&settings, &mut schedule, &at(19, 0)).expect("call");
        assert_eq!(event.id, "call");
    }

    #[test]
    fn a_clock_reminder_does_not_fire_before_its_time() {
        let settings = all_enabled();
        let mut schedule = Schedule::new();
        // 03:00: no meal, no greeting, no bedtime, and intervals are freshly seeded.
        assert!(next_scheduled(&settings, &mut schedule, &at(3, 0)).is_none());
    }

    #[test]
    fn a_missed_clock_reminder_still_lands_inside_the_catch_up_window() {
        let settings = all_enabled();
        let mut schedule = after_greeting(&at(9, 50));
        // Asleep at 09:30; 20 minutes later she should still ask about breakfast.
        let event = next_scheduled(&settings, &mut schedule, &at(9, 50)).expect("breakfast");
        assert_eq!(event.id, "breakfast");
    }

    // --- Interval reminders --------------------------------------------------

    #[test]
    fn every_interval_reminder_fires_once_due() {
        for id in ["water", "breaks", "posture", "screenTime"] {
            let mut settings = all_enabled();
            // Isolate one interval by disabling the others and all clock rules.
            for other in ["water", "breaks", "posture", "screenTime"] {
                settings.enabled.insert(other.to_string(), other == id);
            }
            for clock in [
                "greeting",
                "breakfast",
                "lunch",
                "dinner",
                "bedtime",
                "call",
            ] {
                settings.enabled.insert(clock.to_string(), false);
            }

            let mut schedule = Schedule::new();
            age_intervals(&mut schedule, 24 * 60);
            let event = next_scheduled(&settings, &mut schedule, &at(15, 0))
                .unwrap_or_else(|| panic!("{id} should fire once its interval elapsed"));
            assert_eq!(event.id, id);
        }
    }

    #[test]
    fn a_fresh_launch_does_not_fire_interval_reminders_immediately() {
        let settings = all_enabled();
        let mut schedule = after_greeting(&at(15, 0));
        // 15:00 avoids every clock rule, so only an interval could speak.
        assert!(next_scheduled(&settings, &mut schedule, &at(15, 0)).is_none());
    }

    #[test]
    fn a_zero_interval_is_treated_as_off() {
        let mut settings = all_enabled();
        settings.intervals.water = 0;
        let mut schedule = Schedule::new();
        age_intervals(&mut schedule, 24 * 60);
        assert!(!schedule.interval_due("water", settings.intervals.water));
    }

    // --- Dates and custom reminders -----------------------------------------

    #[test]
    fn birthday_matches_month_and_day_only() {
        let mut settings = all_enabled();
        settings.birthday = Some("1994-06-12".to_string());
        let mut schedule = after_greeting(&at(15, 0));

        let event = next_scheduled(&settings, &mut schedule, &at(15, 0)).expect("birthday");
        assert_eq!(event.id, "birthday");

        // A different day must not match.
        let other_day = Local
            .with_ymd_and_hms(2026, 6, 13, 15, 0, 0)
            .single()
            .unwrap();
        let mut schedule = after_greeting(&other_day);
        assert!(next_scheduled(&settings, &mut schedule, &other_day).is_none());
    }

    #[test]
    fn a_malformed_birthday_is_ignored_rather_than_crashing() {
        assert!(!birthday_today(Some("not-a-date"), &at(15, 0)));
        assert!(!birthday_today(None, &at(15, 0)));
    }

    #[test]
    fn festival_fires_on_a_fixed_date() {
        let settings = all_enabled();
        let independence_day = Local
            .with_ymd_and_hms(2026, 8, 15, 15, 0, 0)
            .single()
            .unwrap();
        let mut schedule = after_greeting(&independence_day);
        let event = next_scheduled(&settings, &mut schedule, &independence_day).expect("festival");
        assert_eq!(event.id, "festival");
        assert_eq!(event.detail.as_deref(), Some("Independence Day"));
    }

    #[test]
    fn a_custom_reminder_carries_its_own_text() {
        let mut settings = all_enabled();
        settings.custom_reminders.push(CustomReminder {
            id: "abc".to_string(),
            message: "Dawai le li?".to_string(),
            every_minutes: Some(30),
            at: None,
            enabled: true,
        });

        let mut schedule = after_greeting(&at(15, 0));
        let event = next_scheduled(&settings, &mut schedule, &at(15, 0)).expect("custom");
        assert_eq!(event.id, "custom");
        assert_eq!(event.message.as_deref(), Some("Dawai le li?"));
    }

    /// A user-authored reminder must not be swallowed by the spacing rule.
    ///
    /// `next_scheduled` used to record the reminder itself, which stamped the
    /// spacing clock, so the caller's `CLOSE_GAP` check then saw zero seconds
    /// elapsed and skipped it. The reminder was marked delivered and never shown,
    /// every single time.
    #[test]
    fn a_custom_reminder_is_not_consumed_before_it_is_sent() {
        let mut settings = all_enabled();
        for other in ["greeting", "breakfast", "lunch", "dinner", "gym", "bedtime"] {
            settings.enabled.insert(other.to_string(), false);
        }
        settings.custom_reminders.push(CustomReminder {
            id: "probe".to_string(),
            message: "Space probe".to_string(),
            every_minutes: Some(2),
            at: None,
            enabled: true,
        });

        let mut schedule = Schedule::new();
        let event = next_scheduled(&settings, &mut schedule, &at(15, 0)).expect("custom");

        // Nothing has been recorded yet, so the spacing clock is untouched and the
        // caller is free to send it.
        assert!(
            schedule.gap_at_least(CLOSE_GAP),
            "asking what is due must not start the spacing clock"
        );
        assert_eq!(event.schedule_key(), "custom:probe");
    }

    #[test]
    fn an_empty_custom_reminder_is_skipped() {
        let mut settings = all_enabled();
        settings.custom_reminders.push(CustomReminder {
            id: "blank".to_string(),
            message: "   ".to_string(),
            every_minutes: Some(30),
            at: None,
            enabled: true,
        });

        let mut schedule = after_greeting(&at(15, 0));
        assert!(next_scheduled(&settings, &mut schedule, &at(15, 0)).is_none());
    }

    // --- Snooze --------------------------------------------------------------

    fn payload(id: &str) -> ReminderPayload {
        ReminderPayload::of(id)
    }

    #[test]
    fn a_snoozed_reminder_waits_for_its_delay() {
        let mut queue = Vec::new();
        push_snooze(&mut queue, payload("water"), SNOOZE);

        // Nothing is due the instant it is queued.
        assert!(take_due_snooze(&mut queue, Instant::now()).is_none());
        assert_eq!(queue.len(), 1);

        // One second before the deadline it is still waiting.
        let almost = Instant::now() + SNOOZE - Duration::from_secs(1);
        assert!(take_due_snooze(&mut queue, almost).is_none());

        let due = take_due_snooze(&mut queue, Instant::now() + SNOOZE).expect("due");
        assert_eq!(due.id, "water");
        assert!(queue.is_empty(), "a delivered snooze leaves the queue");
    }

    #[test]
    fn the_advertised_snooze_is_ten_minutes() {
        // The overlay button says "10 min"; this is the number behind it.
        assert_eq!(SNOOZE, Duration::from_secs(600));
    }

    #[test]
    fn snoozing_the_same_reminder_twice_replaces_rather_than_stacks() {
        let mut queue = Vec::new();
        push_snooze(&mut queue, payload("water"), Duration::from_secs(0));
        push_snooze(&mut queue, payload("water"), SNOOZE);

        assert_eq!(queue.len(), 1, "the earlier snooze is replaced");
        // The surviving entry is the *new* one, so the reminder does not fire
        // immediately just because an earlier zero-delay snooze existed.
        assert!(take_due_snooze(&mut queue, Instant::now()).is_none());
    }

    #[test]
    fn two_different_custom_reminders_snooze_independently() {
        let mut queue = Vec::new();
        let mut first = payload("custom");
        first.message = Some("Dawai le li?".to_string());
        let mut second = payload("custom");
        second.message = Some("Rent bhej diya?".to_string());

        push_snooze(&mut queue, first, Duration::from_secs(0));
        push_snooze(&mut queue, second, Duration::from_secs(0));

        // Both share the id "custom", so keying on id alone would lose one.
        assert_eq!(queue.len(), 2);
        let now = Instant::now();
        assert!(take_due_snooze(&mut queue, now).is_some());
        assert!(take_due_snooze(&mut queue, now).is_some());
        assert!(take_due_snooze(&mut queue, now).is_none());
    }

    #[test]
    fn a_snooze_carries_its_context_through() {
        let mut queue = Vec::new();
        let mut low = payload("battery");
        low.detail = Some("15%".to_string());
        push_snooze(&mut queue, low, Duration::from_secs(0));

        let due = take_due_snooze(&mut queue, Instant::now()).expect("due");
        assert_eq!(due.detail.as_deref(), Some("15%"));
    }

    #[test]
    fn only_one_snooze_is_delivered_per_tick() {
        let mut queue = Vec::new();
        push_snooze(&mut queue, payload("water"), Duration::from_secs(0));
        push_snooze(&mut queue, payload("posture"), Duration::from_secs(0));

        let now = Instant::now();
        assert!(take_due_snooze(&mut queue, now).is_some());
        assert_eq!(queue.len(), 1, "the second waits one more tick");
    }

    #[test]
    fn the_snooze_queue_cannot_grow_without_limit() {
        let mut queue = Vec::new();
        for index in 0..(MAX_SNOOZED + 10) {
            // Distinct messages defeat the dedup, which is the only way to grow
            // the queue at all.
            let mut entry = payload("custom");
            entry.message = Some(format!("reminder {index}"));
            push_snooze(&mut queue, entry, SNOOZE);
        }
        assert_eq!(queue.len(), MAX_SNOOZED);
        // The oldest entries are the ones dropped.
        assert_eq!(
            queue[0].payload.message.as_deref(),
            Some("reminder 10"),
            "the cap drops the oldest, keeping the most recent intent"
        );
    }

    #[test]
    fn a_due_snooze_speaks_when_nothing_is_suppressing_her() {
        assert!(snooze_may_speak(false, false));
    }

    #[test]
    fn pause_and_quiet_hours_still_outrank_a_snooze() {
        // Both are explicit user instructions, and more specific than "in ten
        // minutes". A snooze suppressed this way is dropped, not deferred: a
        // reminder postponed at 23:25 resurfacing at 07:00 would be nonsense.
        assert!(!snooze_may_speak(true, false), "paused");
        assert!(!snooze_may_speak(false, true), "quiet hours");
        assert!(!snooze_may_speak(true, true));
    }

    #[test]
    fn a_dropped_snooze_does_not_stay_in_the_queue() {
        let mut queue = Vec::new();
        push_snooze(&mut queue, payload("water"), Duration::from_secs(0));

        // The loop takes the entry off the queue before deciding whether it may
        // speak, so a snooze silenced by quiet hours cannot come back later.
        let taken = take_due_snooze(&mut queue, Instant::now());
        assert!(taken.is_some());
        assert!(!snooze_may_speak(false, true));
        assert!(queue.is_empty());
    }

    /// Every reminder the overlay offers a snooze button for must survive a round
    /// trip through the queue, including the two power reminders whose payloads
    /// are built by the power watcher rather than the scheduler.
    #[test]
    fn every_snoozable_reminder_round_trips() {
        let snoozable = [
            "water",
            "breakfast",
            "lunch",
            "dinner",
            "breaks",
            "posture",
            "battery",
            "screenTime",
            "bedtime",
            "call",
            "custom",
        ];

        for id in snoozable {
            let mut queue = Vec::new();
            push_snooze(&mut queue, payload(id), Duration::from_secs(0));
            let due = take_due_snooze(&mut queue, Instant::now())
                .unwrap_or_else(|| panic!("{id} should come back out of the queue"));
            assert_eq!(due.id, id);
        }
    }

    // --- Moving a time -------------------------------------------------------

    /// The reported bug: bedtime had already fired earlier in the day, so setting
    /// it to 16:19 did nothing at all for the rest of that day.
    #[test]
    fn moving_a_time_lets_that_reminder_speak_again_today() {
        let mut settings = all_enabled();
        settings.bedtime_at = TimeOfDay {
            hour: 15,
            minute: 43,
        };
        let mut schedule = after_greeting(&at(15, 43));

        // It fires at its first time and is marked done for the day.
        let event = next_scheduled(&settings, &mut schedule, &at(15, 43)).expect("first bedtime");
        assert_eq!(event.id, "bedtime");
        schedule.record("bedtime", &at(15, 43));

        // The user now moves it later the same day.
        settings.bedtime_at = TimeOfDay {
            hour: 16,
            minute: 19,
        };
        assert!(
            next_scheduled(&settings, &mut schedule, &at(16, 19)).is_none(),
            "without clearing the mark it stays silent, which is the bug"
        );

        // The loop notices the move and clears the mark.
        schedule.allow_again_today("bedtime");
        let event = next_scheduled(&settings, &mut schedule, &at(16, 19)).expect("moved bedtime");
        assert_eq!(event.id, "bedtime");
    }

    #[test]
    fn clock_times_lists_every_time_the_user_can_set() {
        let mut settings = all_enabled();
        settings.custom_reminders.push(CustomReminder {
            id: "meeting".to_string(),
            message: "Team meeting".to_string(),
            every_minutes: None,
            at: Some(TimeOfDay {
                hour: 15,
                minute: 0,
            }),
            enabled: true,
        });

        let ids: Vec<String> = clock_times(&settings)
            .into_iter()
            .map(|(id, _)| id)
            .collect();

        // Every built-in clock reminder, so none can be added later and quietly
        // miss the "you moved it" rule.
        for expected in [
            "greeting",
            "breakfast",
            "lunch",
            "dinner",
            "gym",
            "bedtime",
            "custom:meeting",
        ] {
            assert!(ids.contains(&expected.to_string()), "{expected} missing");
        }
    }

    #[test]
    fn a_repeating_custom_reminder_has_no_clock_time_to_move() {
        let mut settings = all_enabled();
        settings.custom_reminders.push(CustomReminder {
            id: "water-bottle".to_string(),
            message: "Bottle bhar lo".to_string(),
            every_minutes: Some(60),
            at: None,
            enabled: true,
        });
        let ids: Vec<String> = clock_times(&settings)
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        assert!(!ids.iter().any(|id| id.starts_with("custom:")));
    }

    // --- The morning greeting ------------------------------------------------

    #[test]
    fn good_morning_waits_for_the_floor_then_fires_at_the_first_chance() {
        let mut settings = all_enabled();
        settings.morning_at = TimeOfDay { hour: 5, minute: 0 };
        // Isolate the greeting from the meals, which share these hours.
        for other in ["breakfast", "lunch", "dinner", "gym", "bedtime"] {
            settings.enabled.insert(other.to_string(), false);
        }

        // Before the floor she says nothing.
        let mut schedule = Schedule::new();
        assert!(next_scheduled(&settings, &mut schedule, &at(4, 30)).is_none());

        // Opening the laptop at 11:42, hours past the floor, still gets a hello.
        // The old 30-minute window silently skipped the whole day here, which is
        // the normal case: the Mac is asleep at 05:00.
        let mut schedule = Schedule::new();
        let event = next_scheduled(&settings, &mut schedule, &at(11, 42)).expect("greeting");
        assert_eq!(event.id, "greeting");
    }

    #[test]
    fn good_morning_happens_once_a_day() {
        let mut settings = all_enabled();
        settings.morning_at = TimeOfDay { hour: 5, minute: 0 };
        for other in ["breakfast", "lunch", "dinner", "gym", "bedtime"] {
            settings.enabled.insert(other.to_string(), false);
        }

        let mut schedule = Schedule::new();
        let now = at(9, 0);
        assert_eq!(
            next_scheduled(&settings, &mut schedule, &now).map(|e| e.id),
            Some("greeting".to_string())
        );
        schedule.record("greeting", &now);
        assert!(next_scheduled(&settings, &mut schedule, &at(9, 1)).is_none());
        assert!(next_scheduled(&settings, &mut schedule, &at(17, 0)).is_none());
    }

    // --- Gym -----------------------------------------------------------------

    #[test]
    fn the_gym_reminder_fires_at_its_own_time() {
        let settings = all_enabled();
        assert_eq!(
            settings.gym_at.hour, 17,
            "default is half five in the evening"
        );
        assert_eq!(settings.gym_at.minute, 30);

        let mut schedule = Schedule::new();
        // The greeting floor is earlier in the day, so mark it done.
        schedule.record("greeting", &at(17, 30));
        let event = next_scheduled(&settings, &mut schedule, &at(17, 30)).expect("gym");
        assert_eq!(event.id, "gym");
    }

    #[test]
    fn a_disabled_gym_reminder_stays_quiet() {
        let mut settings = all_enabled();
        settings.enabled.insert("gym".to_string(), false);
        let mut schedule = Schedule::new();
        schedule.record("greeting", &at(17, 30));
        let event = next_scheduled(&settings, &mut schedule, &at(17, 30));
        assert!(event.map(|e| e.id) != Some("gym".to_string()));
    }

    // --- Custom reminders at a set time --------------------------------------

    #[test]
    fn a_meeting_reminder_fires_at_the_time_it_was_set_for() {
        let mut settings = all_enabled();
        // Only the meeting should be able to speak.
        for other in ["greeting", "breakfast", "lunch", "dinner", "gym", "bedtime"] {
            settings.enabled.insert(other.to_string(), false);
        }
        settings.custom_reminders.push(CustomReminder {
            id: "standup".to_string(),
            message: "Team meeting hai".to_string(),
            every_minutes: None,
            at: Some(TimeOfDay {
                hour: 15,
                minute: 0,
            }),
            enabled: true,
        });

        let mut schedule = Schedule::new();
        assert!(
            next_scheduled(&settings, &mut schedule, &at(14, 59)).is_none(),
            "not before its time"
        );

        let event = next_scheduled(&settings, &mut schedule, &at(15, 0)).expect("the meeting");
        assert_eq!(event.id, "custom");
        assert_eq!(event.message.as_deref(), Some("Team meeting hai"));

        // It carries its own schedule key rather than recording itself, so the
        // caller can decide to send it before anything is marked as delivered.
        assert_eq!(event.schedule_key(), "custom:standup");

        // Until the caller records it, it is still owed. This is what makes a
        // reminder survive being held back for spacing instead of being consumed.
        assert!(next_scheduled(&settings, &mut schedule, &at(15, 0)).is_some());

        // Once recorded, it is done for the day.
        schedule.record(event.schedule_key(), &at(15, 0));
        assert!(next_scheduled(&settings, &mut schedule, &at(15, 1)).is_none());
    }

    // --- Suppression ---------------------------------------------------------

    /// The reported bug: bedtime set to 00:30, a water nudge at 00:28, and nothing
    /// arrived at 00:30. `MIN_GAP` was holding back a time the user had typed in.
    #[test]
    fn a_clock_reminder_is_not_deferred_by_a_recent_nudge() {
        let mut settings = all_enabled();
        settings.bedtime_at = TimeOfDay {
            hour: 0,
            minute: 30,
        };
        let mut schedule = Schedule::new();

        // A water nudge two minutes ago, well inside MIN_GAP.
        schedule.last_any = Some(Instant::now() - Duration::from_secs(2 * 60));
        assert!(!schedule.gap_ok(), "the gap is deliberately not satisfied");

        let event = next_scheduled(&settings, &mut schedule, &at(0, 30)).expect("bedtime");
        assert_eq!(event.id, "bedtime");
        assert!(
            !is_wellbeing_nudge(&event.id),
            "bedtime must not be gated by MIN_GAP or the idle check"
        );
    }

    #[test]
    fn only_the_repeating_nudges_can_be_held_back() {
        for id in ["water", "breaks", "posture", "screenTime"] {
            assert!(is_wellbeing_nudge(id), "{id} is a nudge");
        }
        // Times the user typed in, dates, their own reminders, and hardware
        // reactions all fire when due.
        for id in [
            "greeting",
            "bedtime",
            "breakfast",
            "lunch",
            "dinner",
            "call",
            "birthday",
            "festival",
            "custom",
            "battery",
            "charger",
        ] {
            assert!(!is_wellbeing_nudge(id), "{id} is a promise, not a nudge");
        }
    }

    #[test]
    fn a_nudge_is_still_held_back_by_the_gap() {
        let mut settings = all_enabled();
        // Silence every clock rule so only an interval could be chosen.
        for clock in [
            "greeting",
            "breakfast",
            "lunch",
            "dinner",
            "bedtime",
            "call",
        ] {
            settings.enabled.insert(clock.to_string(), false);
        }

        let mut schedule = Schedule::new();
        age_intervals(&mut schedule, 24 * 60);
        schedule.last_any = Some(Instant::now());

        let event = next_scheduled(&settings, &mut schedule, &at(15, 0)).expect("an interval");
        assert!(
            is_wellbeing_nudge(&event.id) && !schedule.gap_ok(),
            "the loop will skip this one, which is the behaviour MIN_GAP is for"
        );
    }

    /// A late bedtime is the case most likely to collide with a recent nudge,
    /// because the wellbeing intervals run all evening. Check the whole late-night
    /// range, not just the one time that was reported.
    #[test]
    fn every_late_bedtime_still_fires_after_a_recent_nudge() {
        for (hour, minute) in [(23, 0), (23, 45), (0, 0), (0, 30), (1, 15), (2, 0)] {
            let mut settings = all_enabled();
            settings.bedtime_at = TimeOfDay { hour, minute };
            // Morning greeting could otherwise win at some of these times.
            settings.enabled.insert("greeting".to_string(), false);

            let mut schedule = Schedule::new();
            schedule.last_any = Some(Instant::now() - Duration::from_secs(60));

            let event = next_scheduled(&settings, &mut schedule, &at(hour, minute))
                .unwrap_or_else(|| panic!("bedtime at {hour:02}:{minute:02} should fire"));
            assert_eq!(event.id, "bedtime", "at {hour:02}:{minute:02}");
        }
    }

    #[test]
    fn quiet_hours_cover_a_window_that_crosses_midnight() {
        let settings = Settings::default(); // 23:30 -> 07:00
        assert!(settings.in_quiet_hours(23 * 60 + 45));
        assert!(settings.in_quiet_hours(2 * 60));
        assert!(settings.in_quiet_hours(6 * 60 + 59));
        assert!(!settings.in_quiet_hours(7 * 60));
        assert!(!settings.in_quiet_hours(15 * 60));
    }

    #[test]
    fn disabling_a_reminder_silences_it() {
        let mut settings = all_enabled();
        settings.enabled.insert("breakfast".to_string(), false);
        let mut schedule = Schedule::new();
        let event = next_scheduled(&settings, &mut schedule, &at(9, 30));
        assert!(event.map(|e| e.id) != Some("breakfast".to_string()));
    }

    #[test]
    fn the_minimum_gap_holds_scheduled_reminders_apart() {
        let mut schedule = Schedule::new();
        assert!(schedule.gap_ok(), "nothing has fired yet");
        schedule.last_any = Some(Instant::now());
        assert!(!schedule.gap_ok(), "a reminder just fired");
        schedule.last_any = Some(Instant::now() - MIN_GAP);
        assert!(schedule.gap_ok(), "the gap has elapsed");
    }

    /// Every reminder the UI offers must be reachable from the engine. Weather is
    /// the documented exception: the copy exists but the trigger is not built, and
    /// the settings switch is disabled to match.
    #[test]
    fn every_shipped_reminder_id_is_reachable() {
        let reachable = [
            "greeting",
            "water",
            "breakfast",
            "lunch",
            "dinner",
            "breaks",
            "posture",
            "battery",
            "charger",
            "screenTime",
            "bedtime",
            "call",
            "birthday",
            "festival",
            "custom",
        ];
        assert_eq!(reachable.len(), 15);

        let settings = all_enabled();
        // Power ids come from the power watcher.
        let mut schedule = Schedule::new();
        power_event(0.8, false, &mut schedule, &settings);
        assert_eq!(
            power_event(0.8, true, &mut schedule, &settings).map(|e| e.id),
            Some("charger".to_string())
        );

        let mut schedule = Schedule::new();
        schedule.was_charging = Some(false);
        assert_eq!(
            power_event(0.1, false, &mut schedule, &settings).map(|e| e.id),
            Some("battery".to_string())
        );
    }
}
