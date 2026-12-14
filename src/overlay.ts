/**
 * The character overlay.
 *
 * Listens for reminder events from Rust, looks up what she should say in the
 * user's language, shows her, and retracts her again. A four-phase state machine
 * (rest -> enter -> show -> out -> rest) keeps the animation and the window
 * visibility in agreement; the window is only actually shown during the visible
 * phases so a hidden overlay costs nothing.
 *
 * The window is click-through while hidden and interactive while visible. A
 * whole-window click-through toggle cannot depend on pointerenter (an ignored
 * window never receives that event), so Rust owns that lifecycle alongside
 * show/hide.
 */

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";

import { renderCharacter } from "./character";
import { languageOf, overrideFor, shippedLine } from "./copy";
import { APPEARANCE_BY_ID, APPEARANCES } from "./data/appearances";
import { REMINDER_BY_ID } from "./data/reminders";
import type { Appearance, Expression, LanguagePack, ReminderId } from "./data/types";
import {
  loadSettings,
  loadSettingsForStartup,
  pushToBackend,
  saveSettings,
  type Settings,
} from "./store";

/** Payload emitted by src-tauri/src/triggers.rs. */
interface ReminderEvent {
  id: ReminderId;
  message?: string;
  detail?: string;
}

type Phase = "rest" | "enter" | "show" | "out";

const REMINDER_EVENT = "ghar://reminder";
const PREVIEW_EVENT = "ghar://preview";

/** Animation durations, kept in step with overlay.css. */
const ENTER_MS = 420;
const EXIT_MS = 320;

/**
 * How long she waits for an answer when the notification has buttons.
 *
 * The reading times below are tuned for a banner you only read. Once there is a
 * decision to make, vanishing after five seconds means the buttons might as well
 * not exist. This is still bounded: the overlay sits over the top of the screen
 * and captures clicks while visible, so it must not become permanent furniture.
 * Letting it time out is the same as ignoring it, which is what happened before.
 */
const ACTION_DWELL_MS = 30_000;

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

const stage = document.getElementById("stage") as HTMLDivElement;
const portrait = document.getElementById("portrait") as HTMLDivElement;
const bubble = document.getElementById("bubble") as HTMLDivElement;
const lineEl = document.getElementById("line") as HTMLParagraphElement;
const translationEl = document.getElementById("translation") as HTMLParagraphElement;
const dismissButton = document.getElementById("dismiss") as HTMLButtonElement;
const actionsEl = document.getElementById("actions") as HTMLDivElement;
const snoozeButton = document.getElementById("snooze") as HTMLButtonElement;
const acknowledgeButton = document.getElementById("acknowledge") as HTMLButtonElement;

// The overlay boots before the settings window exists, so it owns the one-time
// upgrade of a settings file written by an older version.
let settings: Settings = await loadSettingsForStartup();
let phase: Phase = "rest";
/** Cancels a pending phase transition when a new reminder interrupts the old one. */
let phaseTimer: number | undefined;
/** Guards against the retract timer firing after the user hovers to keep reading. */
let hovering = false;
/**
 * What is on screen right now, so the snooze button knows what to postpone.
 * Cleared on retract: a stale value would let a late click re-queue a reminder
 * the user already dealt with.
 */
let current: ReminderEvent | undefined;

/* -------------------------------------------------------------------------- */
/* Reading time                                                               */
/* -------------------------------------------------------------------------- */

/**
 * How long she stays out, scaled to how much there is to read.
 * Romanised Indian-language text is longer per idea than English, so this leans
 * generous rather than clipping her mid-sentence.
 */
function readingTime(primary: string, secondary: string): number {
  const characters = primary.length + secondary.length;
  if (characters <= 60) return 4200;
  if (characters <= 110) return 5600;
  return 7000;
}

/* -------------------------------------------------------------------------- */
/* Phase machine                                                              */
/* -------------------------------------------------------------------------- */

function setPhase(next: Phase): void {
  phase = next;
  stage.dataset.phase = next;
}

function clearPhaseTimer(): void {
  if (phaseTimer !== undefined) {
    clearTimeout(phaseTimer);
    phaseTimer = undefined;
  }
}

function after(ms: number, run: () => void): void {
  clearPhaseTimer();
  phaseTimer = window.setTimeout(run, reduceMotion.matches ? Math.min(ms, 60) : ms);
}

/** Retract her, then hide the window once the animation has finished. */
function retract(): void {
  if (phase === "out" || phase === "rest") return;
  current = undefined;
  setPhase("out");
  after(EXIT_MS, async () => {
    setPhase("rest");
    await invoke("hide_overlay").catch(() => {});
  });
}

/* -------------------------------------------------------------------------- */
/* Delivering a reminder                                                      */
/* -------------------------------------------------------------------------- */

function currentLanguage(): LanguagePack {
  return languageOf(settings);
}

function currentAppearance(): Appearance {
  return APPEARANCE_BY_ID.get(settings.appearance) ?? APPEARANCES[0];
}

/**
 * Resolve what she says.
 *
 * A user-authored reminder arrives with its text already set, because Rust owns
 * those strings. Everything else is looked up in the active language pack, which
 * is why adding a language never touches Rust.
 */
function resolveCopy(event: ReminderEvent): { primary: string; secondary: string } {
  const reminder = REMINDER_BY_ID[event.id];
  const language = currentLanguage();

  if (event.message) {
    // Their own words, in their own language. No translation to show.
    return { primary: event.message, secondary: "" };
  }

  const rewritten = overrideFor(settings, language, event.id);
  const primary = rewritten ?? shippedLine(language, event.id);

  // The English line under hers is a gloss of the *shipped* wording. Once the
  // user has rewritten the line, that gloss no longer describes what is on
  // screen, so it is dropped rather than shown as a confident mistranslation.
  let secondary =
    !rewritten && settings.showTranslation ? (reminder?.translation ?? "") : "";

  // `detail` carries context Rust computed, like the exact battery percentage
  // or which festival it is.
  if (event.detail) {
    secondary = secondary ? `${secondary} (${event.detail})` : event.detail;
  }

  return { primary, secondary };
}

/**
 * Put a line on screen and run the visible phases.
 *
 * The single place that touches the DOM and the window, so the reading time is
 * always computed from the text actually displayed. Everything that shows her
 * goes through here.
 */
async function present(
  primary: string,
  secondary: string,
  expression: Expression,
  languageCode: string,
  reminderId?: ReminderId,
  withActions = false,
): Promise<boolean> {
  // textContent, never innerHTML: custom reminder text is user input.
  lineEl.textContent = primary;
  lineEl.lang = `${languageCode}-Latn`;
  translationEl.textContent = secondary;
  actionsEl.hidden = !withActions;

  renderCharacter(portrait, currentAppearance(), expression, reminderId);

  // Show the window only once the content is in place, or she flashes an empty
  // bubble on slow frames. A failed native reveal is the only reason to fall
  // back to a system notification: the overlay being hidden at rest is normal.
  try {
    await invoke("show_overlay");
  } catch (error) {
    console.error("[ghar] could not show the overlay.", error);
    await note(`could not show her for ${reminderId ?? "a preview"}: ${error}`);
    return false;
  }

  // Record that she actually reached the screen, not merely that Rust decided to
  // send something. Without this the log's "sent bedtime" is ambiguous: it covers
  // both a delivered reminder and one that died on the way to the webview, which
  // is precisely the distinction needed when someone says it never arrived.
  await note(`showed ${reminderId ?? "a preview"}`);

  setPhase("enter");
  after(ENTER_MS, () => {
    setPhase("show");
    scheduleRetract(withActions ? ACTION_DWELL_MS : readingTime(primary, secondary));
  });
  return true;
}

async function deliver(event: ReminderEvent): Promise<void> {
  const reminder = REMINDER_BY_ID[event.id];
  if (!reminder) {
    console.warn(`[ghar] unknown reminder id "${event.id}"`);
    return;
  }

  current = event;

  // Remember the day she said good morning, so restarting Ghar this afternoon
  // does not produce a second one. Rust cannot record this itself: it owns no
  // persistence, by design.
  if (event.id === "greeting") void rememberGreeting();

  const { primary, secondary } = resolveCopy(event);
  const shown = await present(
    primary,
    secondary,
    reminder.expression,
    currentLanguage().code,
    event.id,
    reminder.snoozable,
  );
  if (!shown) {
    current = undefined;
    await notifyInstead(event);
    return;
  }

  // Optional second channel for people who explicitly want both Maa and a system
  // notification. The panel itself follows normal and fullscreen Spaces.
  if (settings.alsoNotify) await alsoNotify(event);
}

/** Post a notification in addition to showing her, when the user asked for it. */
async function alsoNotify(event: ReminderEvent): Promise<void> {
  const { primary, secondary } = resolveCopy(event);
  try {
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
    if (!granted) return;
    sendNotification({ title: primary, body: secondary || undefined });
  } catch (error) {
    console.warn("[ghar] extra notification failed.", error);
  }
}

/**
 * Her signature hello.
 *
 * Used for the first run and for "Say something now". On first launch this is
 * the only proof the app is working: there is no Dock icon and the first real
 * reminder is a whole interval away.
 */
async function greet(): Promise<void> {
  const language = currentLanguage();
  await present(
    language.greeting,
    settings.showTranslation ? "I'm here now. Click me any time to change things." : "",
    "affectionate",
    language.code,
  );
}

function scheduleRetract(dwellMs: number): void {
  after(dwellMs, () => {
    // If they are still reading, or still deciding which button to press, wait
    // and check again rather than yanking it away mid-reach.
    if (hovering) {
      scheduleRetract(dwellMs);
      return;
    }
    retract();
  });
}

/**
 * Post a system notification instead of showing her.
 *
 * Used only if the native `show_overlay` command fails, so a reminder is not
 * silently lost. Being hidden between reminders is normal and is not a fallback
 * condition.
 */
async function notifyInstead(event: ReminderEvent): Promise<void> {
  if (!settings.fallbackToNotification) {
    await note(`${event.id} was lost: the fallback notification is switched off`);
    return;
  }
  const { primary, secondary } = resolveCopy(event);
  try {
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
    if (!granted) {
      // The one outcome the user has to act on, and the one they would otherwise
      // never learn about: she cannot appear and cannot notify either.
      await note(`${event.id} was lost: notifications are not allowed for Ghar`);
      return;
    }
    sendNotification({ title: primary, body: secondary || undefined });
    await note(`${event.id} delivered as a system notification instead`);
  } catch (error) {
    console.warn("[ghar] notification fallback failed.", error);
    await note(`${event.id} was lost: the notification failed`);
  }
}

/** Today as YYYY-MM-DD in local time, matching what Rust compares against. */
function today(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

async function rememberGreeting(): Promise<void> {
  const date = today();
  if (settings.lastGreetedOn === date) return;
  settings.lastGreetedOn = date;
  await saveSettings(settings);
}

/** Add a line to the local activity log. Never allowed to break delivery. */
async function note(text: string): Promise<void> {
  await invoke("note_activity", { event: text }).catch(() => {});
}

/* -------------------------------------------------------------------------- */
/* Pointer handling                                                           */
/* -------------------------------------------------------------------------- */

// Hovering pauses the reading timer. Rust keeps the compact window interactive
// for its short visible lifetime so these events and the dismiss button work.
for (const target of [document.getElementById("ledge")!, bubble]) {
  target.addEventListener("pointerenter", () => {
    hovering = true;
  });
  target.addEventListener("pointerleave", () => {
    hovering = false;
  });
}

dismissButton.addEventListener("click", () => {
  hovering = false;
  retract();
});

/* -------------------------------------------------------------------------- */
/* Actions                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Postpone the reminder on screen, then retract.
 *
 * The queue and its timer live in Rust. A `setTimeout` here would be throttled
 * the moment this window hides, which is one animation frame from now, so the
 * ten minutes it promises would be ten minutes plus however long WebKit felt
 * like waiting.
 */
snoozeButton.addEventListener("click", async () => {
  const reminder = current;
  hovering = false;
  if (!reminder) {
    retract();
    return;
  }

  try {
    // Await before retracting: the round trip is a mutex push, and if it fails
    // the user deserves to see it in the console rather than lose the reminder
    // silently.
    await invoke("snooze_reminder", { reminder });
  } catch (error) {
    console.error("[ghar] could not postpone this reminder.", error);
  }
  retract();
});

/** "OK" means heard, nothing more. No suppression, no reschedule. */
acknowledgeButton.addEventListener("click", () => {
  hovering = false;
  retract();
});

// Clicking her opens Settings, which is the discoverable way in given there is
// no Dock or taskbar icon.
document.getElementById("ledge")!.addEventListener("click", () => {
  void invoke("open_settings_window").catch(() => {});
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") retract();
});

/* -------------------------------------------------------------------------- */
/* Wiring                                                                     */
/* -------------------------------------------------------------------------- */

// Hand the loaded settings to Rust so the trigger thread starts with the user's
// real intervals rather than the built-in defaults.
await pushToBackend(settings);

await listen<ReminderEvent>(REMINDER_EVENT, async ({ payload }) => {
  if (settings.paused) return;

  // A reminder arriving while she is already out replaces the current one:
  // stacking two bubbles would be worse than dropping the older message.
  clearPhaseTimer();
  try {
    await deliver(payload);
  } catch (error) {
    // An exception here used to disappear into an unhandled rejection: Rust had
    // logged "sent", nothing appeared, and nothing said why.
    console.error("[ghar] delivery failed.", error);
    await note(`delivery of ${payload.id} failed: ${error}`);
  }
});

// "Say something now" from the tray or Settings, for trying out a language or
// appearance without waiting for a real reminder.
await listen(PREVIEW_EVENT, async () => {
  settings = await loadSettings();
  clearPhaseTimer();
  await greet();
});

// Settings changes are broadcast rather than polled, so the next reminder uses
// the new language or appearance immediately.
await listen("ghar://settings-changed", async () => {
  settings = await loadSettings();
});

setPhase("rest");

// First run: say hello, then remember that we did. Do not defer this with a
// timer: WebKit throttles timers in a window that starts hidden, which can leave
// a first-time user with no visible proof that the background app launched.
if (!settings.onboarded) {
  settings.onboarded = true;
  await saveSettings(settings);
  await greet();
}
