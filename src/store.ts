/**
 * Settings persistence.
 *
 * The webview owns the settings document: it reads and writes a single JSON blob
 * through `tauri-plugin-store`, then pushes the result into Rust via
 * `sync_settings` so the trigger thread sees the same numbers. Rust never writes
 * settings, which keeps "who owns this value" answerable.
 */

import { invoke } from "@tauri-apps/api/core";
import { load, type Store } from "@tauri-apps/plugin-store";

import { detectLanguage } from "./data/languages";
import { REMINDERS } from "./data/reminders";
import { DEFAULT_APPEARANCE_ID } from "./data/appearances";
import type { ReminderId } from "./data/types";

const STORE_FILE = "settings.json";
const STORE_KEY = "settings";

export interface TimeOfDay {
  hour: number;
  minute: number;
}

export interface Intervals {
  water: number;
  breaks: number;
  posture: number;
  screenTime: number;
}

export interface QuietHours {
  enabled: boolean;
  start: TimeOfDay;
  end: TimeOfDay;
}

export interface CustomReminder {
  id: string;
  message: string;
  everyMinutes?: number | null;
  at?: TimeOfDay | null;
  enabled: boolean;
}

/**
 * Longest line she will accept. Generous enough for two sentences, short enough
 * that the notification cannot grow into a wall of text.
 */
export const MAX_MESSAGE_LENGTH = 180;

/**
 * Key for one rewritten line.
 *
 * Language is part of the key on purpose. A line is written *in* a language, so
 * a Hinglish rewrite of the bedtime nag must not leak into the Tamil pack when
 * the user switches. Switching away and back returns their own words.
 */
export function overrideKey(language: string, id: ReminderId | string): string {
  return `${language}:${id}`;
}

export interface Settings {
  language: string;
  appearance: string;
  paused: boolean;
  enabled: Record<string, boolean>;
  intervals: Intervals;
  quietHours: QuietHours;
  morningAt: TimeOfDay;
  bedtimeAt: TimeOfDay;
  breakfastAt: TimeOfDay;
  lunchAt: TimeOfDay;
  dinnerAt: TimeOfDay;
  gymAt: TimeOfDay;
  idleSkipMinutes: number;
  showTranslation: boolean;
  fallbackToNotification: boolean;
  /**
   * Post a system notification alongside her, every time.
   *
   * Off by default, because two of everything is worse than one. This is only an
   * optional second channel for someone who explicitly wants both; Maa's native
   * panel itself now follows every normal and fullscreen Space.
   */
  alsoNotify: boolean;
  launchAtLogin: boolean;
  /** Full ISO date; only month/day are used by the scheduler. */
  birthday: string | null;
  customReminders: CustomReminder[];
  /**
   * The date she last said good morning, as YYYY-MM-DD.
   *
   * The trigger loop's "already fired today" memory is in-process, so without
   * this a restart at lunchtime would greet you all over again. Now that the
   * greeting fires at the first opportunity after a floor time rather than in a
   * narrow window, that would happen on every single launch.
   */
  lastGreetedOn: string | null;
  /**
   * Her lines, rewritten by the user. Keyed by `overrideKey`, so only the lines
   * actually changed are stored and everything else keeps following the shipped
   * pack (including improvements in a later version).
   */
  messageOverrides: Record<string, string>;
  onboarded: boolean;
}

/**
 * Must stay in step with `Settings::default()` in src-tauri/src/settings.rs.
 * Rust's copy is what runs when the settings file is missing or unreadable.
 */
export function defaultSettings(): Settings {
  const enabled: Record<string, boolean> = {};
  for (const reminder of REMINDERS) {
    enabled[reminder.id] = reminder.defaultEnabled;
  }

  return {
    language: detectLanguage(),
    appearance: DEFAULT_APPEARANCE_ID,
    paused: false,
    enabled,
    intervals: { water: 45, breaks: 60, posture: 90, screenTime: 120 },
    quietHours: {
      enabled: true,
      start: { hour: 23, minute: 30 },
      end: { hour: 7, minute: 0 },
    },
    // A floor, not an appointment: she greets you the first time you are at the
    // machine at or after this. Mirrors `Settings::default` in Rust.
    morningAt: { hour: 5, minute: 0 },
    bedtimeAt: { hour: 23, minute: 0 },
    breakfastAt: { hour: 9, minute: 30 },
    lunchAt: { hour: 13, minute: 30 },
    dinnerAt: { hour: 20, minute: 30 },
    gymAt: { hour: 17, minute: 30 },
    idleSkipMinutes: 10,
    showTranslation: true,
    fallbackToNotification: true,
    alsoNotify: false,
    launchAtLogin: false,
    birthday: null,
    customReminders: [],
    lastGreetedOn: null,
    messageOverrides: {},
    onboarded: false,
  };
}

/**
 * Keep only usable rewrites from a saved document.
 *
 * The values end up on screen, so they are treated as untrusted input even
 * though the user typed them: a hand-edited or partly-written settings file must
 * not put a number, an object, or a 10KB paragraph into the notification. Blank
 * entries are dropped rather than stored, because a blank override would
 * silence the reminder instead of resetting it.
 */
function sanitiseOverrides(saved: unknown): Record<string, string> {
  if (!saved || typeof saved !== "object") return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(saved as Record<string, unknown>)) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (trimmed) result[key] = trimmed;
  }
  return result;
}

let storePromise: Promise<Store> | null = null;

function getStore(): Promise<Store> {
  storePromise ??= load(STORE_FILE, { autoSave: false });
  return storePromise;
}

/**
 * Reduce a saved record to the keys this version knows about.
 *
 * Spreading a saved object wholesale carries removed settings forever. The
 * single meal interval became breakfast/lunch/dinner times, and a stale `meal`
 * key would otherwise sit in the file confusing anyone reading it.
 */
function pickKnown<T extends object>(defaults: T, saved: unknown): T {
  if (!saved || typeof saved !== "object") return { ...defaults };
  const source = saved as Record<string, unknown>;
  const result = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    const value = source[key as string];
    if (value !== undefined && typeof value === typeof defaults[key]) {
      result[key] = value as T[keyof T];
    }
  }
  return result;
}

/**
 * Read settings from disk, filling any gap with a default.
 *
 * Upgrades are the interesting case: a build that adds a reminder must inherit
 * its default rather than yield `undefined`, and a build that removes one must
 * drop the old key instead of preserving it.
 */
export async function loadSettings(): Promise<Settings> {
  const { settings } = await readSettings();
  return settings;
}

/**
 * Read settings and report whether normalising them changed the document.
 *
 * Startup uses this to write the upgraded shape back once. Without it the file
 * keeps its old keys until the user happens to change something, which makes the
 * on-disk document a misleading thing to inspect.
 */
async function readSettings(): Promise<{ settings: Settings; changed: boolean }> {
  const defaults = defaultSettings();
  try {
    const store = await getStore();
    const saved = await store.get<Partial<Settings>>(STORE_KEY);
    if (!saved) return { settings: defaults, changed: true };

    // Keep switches for reminders this version ships, defaulting new ones.
    const enabled: Record<string, boolean> = { ...defaults.enabled };
    for (const id of Object.keys(defaults.enabled)) {
      const value = saved.enabled?.[id];
      if (typeof value === "boolean") enabled[id] = value;
    }

    const settings: Settings = {
      ...defaults,
      ...saved,
      enabled,
      intervals: pickKnown(defaults.intervals, saved.intervals),
      quietHours: {
        ...defaults.quietHours,
        ...(saved.quietHours ?? {}),
      },
      morningAt: saved.morningAt ?? defaults.morningAt,
      bedtimeAt: saved.bedtimeAt ?? defaults.bedtimeAt,
      breakfastAt: saved.breakfastAt ?? defaults.breakfastAt,
      lunchAt: saved.lunchAt ?? defaults.lunchAt,
      dinnerAt: saved.dinnerAt ?? defaults.dinnerAt,
      gymAt: saved.gymAt ?? defaults.gymAt,
      customReminders: saved.customReminders ?? [],
      lastGreetedOn: typeof saved.lastGreetedOn === "string" ? saved.lastGreetedOn : null,
      messageOverrides: sanitiseOverrides(saved.messageOverrides),
    };

    // Key order is stable because both sides are built from the same literal.
    const changed = JSON.stringify(saved) !== JSON.stringify(settings);
    return { settings, changed };
  } catch (error) {
    console.warn("[ghar] could not read settings; using defaults.", error);
    return { settings: defaults, changed: false };
  }
}

/**
 * Load settings, and persist them if this version had to reshape the document.
 *
 * Call once at startup. Writing the upgraded shape immediately means a file left
 * behind by an older build stops carrying settings that no longer exist.
 */
export async function loadSettingsForStartup(): Promise<Settings> {
  const { settings, changed } = await readSettings();
  if (changed) {
    console.info("[ghar] upgrading the settings file to this version's shape.");
    await saveSettings(settings);
  }
  return settings;
}

/** Write settings to disk and hand them to the trigger engine. */
export async function saveSettings(settings: Settings): Promise<void> {
  try {
    const store = await getStore();
    await store.set(STORE_KEY, settings);
    await store.save();
  } catch (error) {
    console.error("[ghar] could not write settings.", error);
  }
  await pushToBackend(settings);
}

/**
 * Hand settings to Rust without touching disk. Used on startup, and whenever
 * the tray changes something the frontend already knows about.
 */
export async function pushToBackend(settings: Settings): Promise<void> {
  try {
    await invoke("sync_settings", { settings });
  } catch (error) {
    console.error("[ghar] could not sync settings to the backend.", error);
  }
}

/** Whether a reminder is switched on, tolerating ids added in a later version. */
export function isEnabled(settings: Settings, id: ReminderId): boolean {
  return settings.enabled[id] ?? false;
}
