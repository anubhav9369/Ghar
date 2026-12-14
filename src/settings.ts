/**
 * The settings window.
 *
 * Reads the settings document, renders controls from the reminder catalogue
 * rather than hardcoded markup, and writes back on every change. Each save also
 * pushes the document into Rust and broadcasts `ghar://settings-changed` so the
 * overlay picks up a new language or appearance without a restart.
 */

import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { disable as disableAutostart, enable as enableAutostart } from "@tauri-apps/plugin-autostart";

import { houseMark } from "./brand";
import { renderCharacter } from "./character";
import { languageOf, lineFor, overrideFor, shippedLine } from "./copy";
import { APPEARANCES, APPEARANCE_BY_ID } from "./data/appearances";
import { LANGUAGES, LANGUAGE_BY_CODE } from "./data/languages";
import { REMINDERS } from "./data/reminders";
import type { Reminder, ReminderId } from "./data/types";
import {
  loadSettings,
  overrideKey,
  saveSettings,
  MAX_MESSAGE_LENGTH,
  type CustomReminder,
  type Settings,
} from "./store";

/** Interval bounds. Below five minutes she stops being kind and starts nagging. */
const MIN_INTERVAL = 5;
const MAX_INTERVAL = 600;

/**
 * Read a minutes field, keeping it inside the supported range.
 *
 * An out-of-range or empty field falls back to the current value rather than
 * writing something the scheduler cannot honour.
 */
function clampInterval(raw: string, fallback: number): number {
  const minutes = Math.round(Number(raw));
  if (!Number.isFinite(minutes) || minutes <= 0) return fallback;
  return Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, minutes));
}

/** Reminders whose cadence the user can set, and which interval key they use. */
const INTERVAL_KEYS: Partial<Record<ReminderId, keyof Settings["intervals"]>> = {
  water: "water",
  breaks: "breaks",
  posture: "posture",
  screenTime: "screenTime",
};

/** Reminders that fire from a clock time rather than an interval. */
const TIMED: Partial<Record<ReminderId, string>> = {
  greeting: "when you're back, after your morning time",
  bedtime: "at your bedtime",
  breakfast: "at your breakfast time",
  lunch: "at your lunch time",
  dinner: "at your dinner time",
  gym: "at your gym time",
  call: "once a day, early evening",
};

/** Reminders driven by an OS event, with no schedule to configure. */
const EVENT_DRIVEN: Partial<Record<ReminderId, string>> = {
  battery: "when the battery runs low",
  charger: "when you plug in",
  birthday: "on the day",
  festival: "on the day",
  weather: "coming later",
  custom: "see below",
};

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

const els = {
  brandMark: $<HTMLDivElement>("brand-mark"),
  subtitle: $<HTMLParagraphElement>("subtitle"),
  preview: $<HTMLButtonElement>("preview"),
  language: $<HTMLSelectElement>("language"),
  appearanceGrid: $<HTMLDivElement>("appearance-grid"),
  showTranslation: $<HTMLInputElement>("show-translation"),
  reminderList: $<HTMLDivElement>("reminder-list"),
  customList: $<HTMLDivElement>("custom-list"),
  customForm: $<HTMLFormElement>("custom-form"),
  customMessage: $<HTMLInputElement>("custom-message"),
  customMode: $<HTMLSelectElement>("custom-mode"),
  customEvery: $<HTMLInputElement>("custom-every"),
  customAt: $<HTMLInputElement>("custom-at"),
  birthday: $<HTMLInputElement>("birthday"),
  morning: $<HTMLInputElement>("morning"),
  breakfast: $<HTMLInputElement>("breakfast"),
  lunch: $<HTMLInputElement>("lunch"),
  dinner: $<HTMLInputElement>("dinner"),
  gym: $<HTMLInputElement>("gym"),
  bedtime: $<HTMLInputElement>("bedtime"),
  quietEnabled: $<HTMLInputElement>("quiet-enabled"),
  quietStart: $<HTMLInputElement>("quiet-start"),
  quietEnd: $<HTMLInputElement>("quiet-end"),
  quietStartRow: $<HTMLDivElement>("quiet-start-row"),
  quietEndRow: $<HTMLDivElement>("quiet-end-row"),
  quietConflict: $<HTMLParagraphElement>("quiet-conflict"),
  idleSkip: $<HTMLInputElement>("idle-skip"),
  paused: $<HTMLInputElement>("paused"),
  launchAtLogin: $<HTMLInputElement>("launch-at-login"),
  fallback: $<HTMLInputElement>("fallback"),
  alsoNotify: $<HTMLInputElement>("also-notify"),
  revealLog: $<HTMLButtonElement>("reveal-log"),
  quit: $<HTMLButtonElement>("quit"),
  saved: $<HTMLParagraphElement>("saved"),
};

let settings: Settings = await loadSettings();

/* -------------------------------------------------------------------------- */
/* Time helpers                                                              */
/* -------------------------------------------------------------------------- */

const pad = (value: number) => String(value).padStart(2, "0");

function toTimeValue(time: { hour: number; minute: number }): string {
  return `${pad(time.hour)}:${pad(time.minute)}`;
}

function fromTimeValue(value: string, fallback: { hour: number; minute: number }) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return fallback;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return fallback;
  return { hour, minute };
}

const minutesOf = (time: { hour: number; minute: number }) => time.hour * 60 + time.minute;

/**
 * Whether a time falls inside the quiet window.
 *
 * Mirrors `Settings::in_quiet_hours` in src-tauri/src/settings.rs, which is the
 * authority. This copy exists only so the window can warn about a clash before
 * the user waits up until 00:30 to discover it, as happened.
 */
function insideQuietHours(settings: Settings, time: { hour: number; minute: number }): boolean {
  if (!settings.quietHours.enabled) return false;
  const start = minutesOf(settings.quietHours.start);
  const end = minutesOf(settings.quietHours.end);
  if (start === end) return false;
  const at = minutesOf(time);
  // The normal case crosses midnight, e.g. 23:30 -> 07:00.
  return start < end ? at >= start && at < end : at >= start || at < end;
}

/**
 * Warn about any reminder time the quiet window would swallow.
 *
 * Quiet hours win over everything, so a bedtime of 00:30 inside a 23:30 - 07:00
 * window simply never arrives. Nothing about the two controls makes that visible,
 * and it is the easiest mistake to make here.
 */
function renderQuietConflicts(): void {
  const clashes = (
    [
      ["Morning hello", settings.morningAt, "greeting"],
      ["Breakfast", settings.breakfastAt, "breakfast"],
      ["Lunch", settings.lunchAt, "lunch"],
      ["Dinner", settings.dinnerAt, "dinner"],
      ["Gym", settings.gymAt, "gym"],
      ["Time for bed", settings.bedtimeAt, "bedtime"],
    ] as const
  )
    .filter(([, time, id]) => (settings.enabled[id] ?? false) && insideQuietHours(settings, time))
    .map(([label, time]) => `${label} (${toTimeValue(time)})`);

  if (clashes.length === 0) {
    els.quietConflict.hidden = true;
    els.quietConflict.textContent = "";
    return;
  }

  const list = clashes.join(", ");
  const verb = clashes.length === 1 ? "falls" : "fall";
  els.quietConflict.hidden = false;
  els.quietConflict.textContent =
    `${list} ${verb} inside your quiet hours, so ${clashes.length === 1 ? "it" : "they"} ` +
    `will never arrive. Move the time, or narrow your quiet hours.`;
}

/* -------------------------------------------------------------------------- */
/* Saving                                                                     */
/* -------------------------------------------------------------------------- */

let savedTimer: number | undefined;
/** Set while a debounced write is still waiting, so it can be flushed early. */
let pendingCommit: number | undefined;
/** Resolves when the in-flight write finishes; lets flushes await real writes. */
let writing: Promise<void> = Promise.resolve();

function showSaveState(text: string, sticky = false): void {
  els.saved.textContent = text;
  els.saved.dataset.visible = "true";
  if (savedTimer !== undefined) clearTimeout(savedTimer);
  if (sticky) return;
  savedTimer = window.setTimeout(() => {
    els.saved.dataset.visible = "false";
  }, 1400);
}

async function commit(): Promise<void> {
  // A typed value may still be sitting in a debounce when something else saves.
  if (pendingCommit !== undefined) {
    clearTimeout(pendingCommit);
    pendingCommit = undefined;
  }

  writing = (async () => {
    await saveSettings(settings);
    // Tell the overlay to re-read, so a language or mood change applies to the
    // next reminder rather than after a restart.
    await emit("ghar://settings-changed").catch(() => {});
  })();

  await writing;
  showSaveState("Saved");
}

/**
 * Save shortly after the user stops typing.
 *
 * Number and text fields only fire `change` on blur or Enter, so a value typed
 * and then abandoned (closing the window, clicking the desktop) used to be lost
 * with no warning. Debouncing on `input` means typing alone is enough to persist.
 */
function commitSoon(): void {
  showSaveState("Saving...", true);
  if (pendingCommit !== undefined) clearTimeout(pendingCommit);
  pendingCommit = window.setTimeout(() => {
    pendingCommit = undefined;
    void commit();
  }, 450);
}

/** Write immediately if a debounced save is still waiting. */
async function flushPendingCommit(): Promise<void> {
  if (pendingCommit !== undefined) await commit();
  await writing;
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

function renderIdentity(): void {
  const language = LANGUAGE_BY_CODE.get(settings.language) ?? LANGUAGES[0];
  const mood = APPEARANCE_BY_ID.get(settings.appearance) ?? APPEARANCES[0];

  // The header carries the product, so it shows who is speaking and in which
  // language rather than repeating the avatar shown in the mood picker below.
  els.subtitle.textContent = `${language.personaName} · ${language.label} · ${mood.name}`;
}

function renderLanguageSelect(): void {
  els.language.replaceChildren(
    ...LANGUAGES.map((pack) => {
      const option = document.createElement("option");
      option.value = pack.code;
      option.textContent = `${pack.label} (${pack.endonym}) · ${pack.personaName}`;
      option.selected = pack.code === settings.language;
      return option;
    }),
  );
}

/**
 * Visual picker for the ten-mother family. A text select hides the most important
 * difference between these options, so every choice gets a live SVG thumbnail.
 */
function renderAppearances(): void {
  const cards = APPEARANCES.map((appearance) => {
    const selected = appearance.id === settings.appearance;
    const card = document.createElement("button");
    card.type = "button";
    card.className = "appearance-card";
    card.dataset.selected = String(selected);
    card.setAttribute("role", "radio");
    card.setAttribute("aria-checked", String(selected));
    card.title = appearance.features.personality;

    const art = document.createElement("span");
    art.className = "appearance-thumb";
    art.setAttribute("aria-hidden", "true");
    // Each card wears its own mood, which is the only thing that distinguishes
    // one entry from another now that they share one character.
    renderCharacter(art, appearance, appearance.features.previewExpression);

    const copy = document.createElement("span");
    copy.className = "appearance-copy";
    const name = document.createElement("strong");
    name.textContent = appearance.name;
    const subtitle = document.createElement("small");
    subtitle.textContent = appearance.subtitle;
    copy.append(name, subtitle);

    card.append(art, copy);
    card.addEventListener("click", async () => {
      if (settings.appearance === appearance.id) return;
      settings.appearance = appearance.id;
      renderIdentity();
      renderAppearances();
      await commit();
    });
    return card;
  });

  els.appearanceGrid.replaceChildren(...cards);
}

/**
 * Size a line box to its content.
 *
 * Only meaningful once the element is in the document, so callers run this after
 * the list is mounted rather than while building it.
 */
function fitLineBox(box: HTMLTextAreaElement): void {
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight}px`;
}

/**
 * The editable version of one of her lines.
 *
 * Her words are the whole product, so they are edited in place rather than
 * behind a dialog: the row already shows the line, and clicking it is the
 * obvious way to change it.
 *
 * Two rules keep the stored document honest:
 *   - an empty box means "use the shipped line", so clearing it is the reset
 *   - typing the shipped wording back in stores nothing, so a later version can
 *     still improve that line for this user
 */
function lineEditor(reminder: Reminder, available: boolean): HTMLElement {
  const language = languageOf(settings);
  const key = overrideKey(language.code, reminder.id);
  const original = shippedLine(language, reminder.id);

  const wrap = document.createElement("div");
  wrap.className = "reminder-line-wrap";

  const box = document.createElement("textarea");
  box.className = "reminder-line";
  box.rows = 1;
  box.spellcheck = false;
  box.maxLength = MAX_MESSAGE_LENGTH;
  box.lang = `${language.code}-Latn`;
  box.value = lineFor(settings, language, reminder.id);
  box.disabled = !available;
  box.setAttribute("aria-label", `What she says for ${reminder.label}`);
  if (available) box.title = "Click to change what she says";

  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "reminder-reset";
  reset.textContent = "Reset";
  reset.title = `Go back to "${original}"`;
  reset.hidden = overrideFor(settings, language, reminder.id) === undefined;

  /** Store the box's contents, or drop the override if it adds nothing. */
  const remember = (text: string): void => {
    // `maxLength` only governs typing. A paste dropped straight into `value`, or
    // a value restored from a hand-edited file, has to be bounded here too.
    const trimmed = text.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!trimmed || trimmed === original) {
      delete settings.messageOverrides[key];
    } else {
      settings.messageOverrides[key] = trimmed;
    }
    reset.hidden = settings.messageOverrides[key] === undefined;
  };

  box.addEventListener("input", () => {
    fitLineBox(box);
    remember(box.value);
    commitSoon();
  });

  // Only tidy the field once they have finished, so trimming does not fight the
  // space they just typed between two words.
  box.addEventListener("blur", async () => {
    const stored = settings.messageOverrides[key];
    box.value = stored ?? original;
    fitLineBox(box);
    await flushPendingCommit();
  });

  // Enter is "done" for a single line, not "insert a newline". A reminder is one
  // sentence; a multi-line one would blow up the notification.
  box.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      box.blur();
    }
  });

  reset.addEventListener("click", async () => {
    delete settings.messageOverrides[key];
    box.value = original;
    fitLineBox(box);
    reset.hidden = true;
    await commit();
  });

  wrap.append(box, reset);
  return wrap;
}

/** One row per reminder, built from the catalogue so the two never drift. */
function renderReminders(): void {
  const rows = REMINDERS.map((reminder) => {
    const row = document.createElement("div");
    row.className = "reminder";
    const on = settings.enabled[reminder.id] ?? false;
    const available = reminder.id !== "weather";
    row.dataset.off = String(!on || !available);

    // Toggle
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "switch";
    toggle.checked = on;
    toggle.disabled = !available;
    toggle.id = `enable-${reminder.id}`;
    toggle.setAttribute("aria-label", `Enable ${reminder.label}`);
    if (!available) toggle.title = "Weather reminders are planned but not connected yet";
    toggle.addEventListener("change", async () => {
      settings.enabled[reminder.id] = toggle.checked;
      row.dataset.off = String(!toggle.checked);
      // Switching a timed reminder off also clears any quiet-hours warning for it.
      renderQuietConflicts();
      await commit();
    });

    // Label plus the line she says, which is editable for everything except the
    // user's own reminders: those already carry their own text, and the pack
    // entry for `custom` is only a fallback nobody normally hears.
    const copy = document.createElement("div");
    copy.className = "reminder-copy";
    const label = document.createElement("div");
    label.className = "reminder-label";
    label.textContent = reminder.label;
    if (reminder.snoozable) {
      const snoozeHint = document.createElement("span");
      snoozeHint.className = "reminder-flag";
      snoozeHint.textContent = "can be postponed";
      snoozeHint.title = "This one offers \u201cRemind in 10 min\u201d when it appears";
      label.append(" ", snoozeHint);
    }

    if (reminder.id === "custom") {
      const line = document.createElement("div");
      line.className = "reminder-line reminder-line--static";
      line.textContent = "Whatever you wrote below.";
      copy.append(label, line);
    } else {
      copy.append(label, lineEditor(reminder, available));
    }

    row.append(toggle, copy, scheduleControl(reminder));
    return row;
  });

  els.reminderList.replaceChildren(...rows);

  // scrollHeight only means anything once the boxes are in the document.
  for (const box of els.reminderList.querySelectorAll<HTMLTextAreaElement>(".reminder-line")) {
    if (box instanceof HTMLTextAreaElement) fitLineBox(box);
  }
}

/** The right-hand control: an interval box, or a note about how it fires. */
function scheduleControl(reminder: Reminder): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "reminder-interval";

  const intervalKey = INTERVAL_KEYS[reminder.id];
  if (intervalKey) {
    const every = document.createElement("span");
    every.textContent = "every";
    const input = document.createElement("input");
    input.type = "number";
    input.min = String(MIN_INTERVAL);
    input.max = String(MAX_INTERVAL);
    input.step = "5";
    input.value = String(settings.intervals[intervalKey]);
    input.setAttribute("aria-label", `${reminder.label} interval in minutes`);

    // Save while typing so a value is never lost by closing the window, and
    // only correct the field on blur so digits are not rewritten mid-edit.
    input.addEventListener("input", () => {
      const minutes = Number(input.value);
      if (!Number.isFinite(minutes) || minutes < MIN_INTERVAL || minutes > MAX_INTERVAL) return;
      settings.intervals[intervalKey] = minutes;
      commitSoon();
    });

    input.addEventListener("blur", async () => {
      const clamped = clampInterval(input.value, settings.intervals[intervalKey]);
      input.value = String(clamped);
      if (clamped === settings.intervals[intervalKey]) {
        await flushPendingCommit();
        return;
      }
      settings.intervals[intervalKey] = clamped;
      await commit();
    });
    const unit = document.createElement("span");
    unit.textContent = "min";
    wrap.append(every, input, unit);
    return wrap;
  }

  const note = document.createElement("span");
  note.className = "badge";
  note.textContent =
    reminder.id === "birthday" && !settings.birthday
      ? "set date below"
      : (TIMED[reminder.id] ?? EVENT_DRIVEN[reminder.id] ?? "");
  wrap.append(note);
  return wrap;
}

function renderCustom(): void {
  const rows = settings.customReminders.map((entry) => {
    const row = document.createElement("div");
    row.className = "custom";

    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "switch";
    toggle.checked = entry.enabled;
    toggle.setAttribute("aria-label", `Enable "${entry.message}"`);
    toggle.addEventListener("change", async () => {
      entry.enabled = toggle.checked;
      await commit();
    });

    const text = document.createElement("span");
    text.className = "custom-text";
    // User input: textContent only.
    text.textContent = entry.message;

    const every = document.createElement("span");
    every.className = "custom-every";
    every.textContent = entry.everyMinutes
      ? `every ${entry.everyMinutes} min`
      : entry.at
        ? `at ${toTimeValue(entry.at)}`
        : "daily";

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "danger";
    remove.textContent = "Remove";
    remove.addEventListener("click", async () => {
      settings.customReminders = settings.customReminders.filter(
        (candidate) => candidate.id !== entry.id,
      );
      renderCustom();
      await commit();
    });

    row.append(toggle, text, every, remove);
    return row;
  });

  els.customList.replaceChildren(...rows);
}

function renderTiming(): void {
  els.birthday.value = settings.birthday ?? "";
  els.morning.value = toTimeValue(settings.morningAt);
  els.breakfast.value = toTimeValue(settings.breakfastAt);
  els.lunch.value = toTimeValue(settings.lunchAt);
  els.dinner.value = toTimeValue(settings.dinnerAt);
  els.gym.value = toTimeValue(settings.gymAt);
  els.bedtime.value = toTimeValue(settings.bedtimeAt);
  els.quietEnabled.checked = settings.quietHours.enabled;
  els.quietStart.value = toTimeValue(settings.quietHours.start);
  els.quietEnd.value = toTimeValue(settings.quietHours.end);
  // Hidden rather than disabled. A disabled time field reads as broken: the
  // window showed two empty boxes with no hint of what they were for.
  els.quietStartRow.hidden = !settings.quietHours.enabled;
  els.quietEndRow.hidden = !settings.quietHours.enabled;
  els.idleSkip.value = String(settings.idleSkipMinutes);
  renderQuietConflicts();
}

function renderApp(): void {
  els.showTranslation.checked = settings.showTranslation;
  els.paused.checked = settings.paused;
  els.launchAtLogin.checked = settings.launchAtLogin;
  els.fallback.checked = settings.fallbackToNotification;
  els.alsoNotify.checked = settings.alsoNotify;
}

function renderAll(): void {
  renderIdentity();
  renderLanguageSelect();
  renderAppearances();
  renderReminders();
  renderCustom();
  renderTiming();
  renderApp();
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

els.language.addEventListener("change", async () => {
  settings.language = els.language.value;
  renderIdentity();
  // The message previews under each reminder are language-specific.
  renderReminders();
  await commit();
});

els.showTranslation.addEventListener("change", async () => {
  settings.showTranslation = els.showTranslation.checked;
  await commit();
});

els.birthday.addEventListener("change", async () => {
  settings.birthday = els.birthday.value || null;
  // A date is the user's explicit opt-in; clearing it disables the reminder.
  settings.enabled.birthday = Boolean(settings.birthday);
  renderReminders();
  await commit();
});

els.morning.addEventListener("change", async () => {
  settings.morningAt = fromTimeValue(els.morning.value, settings.morningAt);
  els.morning.value = toTimeValue(settings.morningAt);
  renderQuietConflicts();
  await commit();
});

els.bedtime.addEventListener("change", async () => {
  settings.bedtimeAt = fromTimeValue(els.bedtime.value, settings.bedtimeAt);
  els.bedtime.value = toTimeValue(settings.bedtimeAt);
  renderQuietConflicts();
  await commit();
});

/*
 * Mealtimes.
 *
 * `change` is enough for a native time picker: unlike a free-text number field it
 * cannot hold a half-typed value, and it commits as soon as a time is chosen.
 */
for (const meal of ["breakfast", "lunch", "dinner", "gym"] as const) {
  const field = els[meal];
  const key = `${meal}At` as const;
  field.addEventListener("change", async () => {
    settings[key] = fromTimeValue(field.value, settings[key]);
    field.value = toTimeValue(settings[key]);
    renderQuietConflicts();
    await commit();
  });
}

els.quietEnabled.addEventListener("change", async () => {
  settings.quietHours.enabled = els.quietEnabled.checked;
  renderTiming();
  await commit();
});

els.quietStart.addEventListener("change", async () => {
  settings.quietHours.start = fromTimeValue(els.quietStart.value, settings.quietHours.start);
  els.quietStart.value = toTimeValue(settings.quietHours.start);
  renderQuietConflicts();
  await commit();
});

els.quietEnd.addEventListener("change", async () => {
  settings.quietHours.end = fromTimeValue(els.quietEnd.value, settings.quietHours.end);
  els.quietEnd.value = toTimeValue(settings.quietHours.end);
  renderQuietConflicts();
  await commit();
});

els.idleSkip.addEventListener("input", () => {
  const minutes = Math.round(Number(els.idleSkip.value));
  // Zero is meaningful here: it means "always remind, even if I stepped away".
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 180) return;
  settings.idleSkipMinutes = minutes;
  commitSoon();
});

els.idleSkip.addEventListener("blur", async () => {
  const minutes = Math.round(Number(els.idleSkip.value));
  const next = Number.isFinite(minutes) ? Math.min(180, Math.max(0, minutes)) : 10;
  els.idleSkip.value = String(next);
  if (next === settings.idleSkipMinutes) {
    await flushPendingCommit();
    return;
  }
  settings.idleSkipMinutes = next;
  await commit();
});

els.paused.addEventListener("change", async () => {
  settings.paused = els.paused.checked;
  // Tell Rust directly as well, so the tray label and the atomic flag update
  // even before the store write lands.
  await invoke("set_paused", { paused: settings.paused }).catch(() => {});
  await commit();
});

els.launchAtLogin.addEventListener("change", async () => {
  const wanted = els.launchAtLogin.checked;
  try {
    if (wanted) {
      await enableAutostart();
    } else {
      await disableAutostart();
    }
    settings.launchAtLogin = wanted;
  } catch (error) {
    console.error("[ghar] could not change the launch-at-login setting.", error);
    // Reflect what actually happened, not what was asked for.
    els.launchAtLogin.checked = settings.launchAtLogin;
    return;
  }
  await commit();
});

els.alsoNotify.addEventListener("change", async () => {
  settings.alsoNotify = els.alsoNotify.checked;
  await commit();
});

els.fallback.addEventListener("change", async () => {
  settings.fallbackToNotification = els.fallback.checked;
  await commit();
});

/** Show only the field that matches the chosen mode. */
function renderCustomMode(): void {
  const timed = els.customMode.value === "at";
  els.customEvery.hidden = timed;
  els.customAt.hidden = !timed;
}

els.customMode.addEventListener("change", renderCustomMode);

els.customForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = els.customMessage.value.trim();
  if (!message) return;

  // Exactly one of the two is set. Rust reads `everyMinutes` first, so leaving
  // both would silently turn a meeting reminder into a repeating nag.
  const timed = els.customMode.value === "at";
  const minutes = Number(els.customEvery.value);
  const entry: CustomReminder = {
    id: crypto.randomUUID(),
    message,
    everyMinutes: timed ? null : Number.isFinite(minutes) && minutes >= 5 ? minutes : 120,
    at: timed ? fromTimeValue(els.customAt.value, { hour: 15, minute: 0 }) : null,
    enabled: true,
  };

  settings.customReminders = [...settings.customReminders, entry];
  els.customMessage.value = "";
  renderCustom();
  await commit();
});

els.preview.addEventListener("click", async () => {
  await emit("ghar://preview").catch(() => {});
});

els.revealLog.addEventListener("click", async () => {
  await invoke("reveal_activity_log").catch((error) => {
    console.error("[ghar] could not reveal the activity log.", error);
  });
});

els.quit.addEventListener("click", async () => {
  // Never lose a value the user typed a moment before quitting.
  await flushPendingCommit();
  await invoke("quit").catch(() => {});
});

/*
 * Last-chance writes.
 *
 * Closing the settings window only hides it, so `pagehide` does not always run.
 * Losing focus and losing visibility both mean the user has moved on, which is
 * exactly when an un-flushed debounce would otherwise be dropped.
 */
window.addEventListener("blur", () => void flushPendingCommit());
window.addEventListener("pagehide", () => void flushPendingCommit());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void flushPendingCommit();
});

// The tray can pause independently; keep the switch honest.
await listen<boolean>("ghar://paused-changed", async ({ payload }) => {
  settings.paused = payload;
  els.paused.checked = payload;
  await saveSettings(settings);
});

// Static brand mark: drawn once, never re-rendered by settings changes.
els.brandMark.innerHTML = houseMark({ tile: true, label: "" });

renderCustomMode();
renderAll();
