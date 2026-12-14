/**
 * Shared vocabulary for the whole app.
 *
 * The Rust side owns *when* a reminder fires; the frontend owns *what she says*
 * and *how she looks*. `ReminderId` is the contract between the two, so keep it
 * in sync with `ReminderId` in `src-tauri/src/reminders.rs`.
 */

/** Every reminder the app can deliver. */
export type ReminderId =
  | "battery"
  | "charger"
  | "bedtime"
  | "breaks"
  | "water"
  | "breakfast"
  | "lunch"
  | "dinner"
  | "gym"
  | "call"
  | "posture"
  | "greeting"
  | "screenTime"
  | "weather"
  | "birthday"
  | "festival"
  | "custom";

/**
 * The eight faces she can pull, in sprite-atlas order (row-major, 4 x 2).
 * Index into this array is the atlas frame index.
 */
export const EXPRESSIONS = [
  "caring", // 0 - soft, default warmth
  "cheerful", // 1 - bright and pleased
  "sleepy", // 2 - drowsy, half-lidded
  "concerned", // 3 - worried about you
  "scolding", // 4 - affectionately telling you off
  "delighted", // 5 - celebrating
  "approving", // 6 - proud of you
  "affectionate", // 7 - full-hearted
] as const;

export type Expression = (typeof EXPRESSIONS)[number];

/** A reminder's identity, independent of language. */
export interface Reminder {
  id: ReminderId;
  /** Human label shown in Settings. */
  label: string;
  /** Which face she wears when delivering this one. */
  expression: Expression;
  /** English meaning, shown under the localised line. */
  translation: string;
  /** Pro-style extras are all free here, but some need OS permissions. */
  needsPermission?: "notifications" | "location";
  /** Whether this reminder is on by default for a fresh install. */
  defaultEnabled: boolean;
  /**
   * Whether "remind me in 10 minutes" is a sensible answer.
   *
   * True for anything asking you to *do* something, so it can wait until you
   * have finished what you are on. False for the ones that only tell you
   * something: you cannot postpone a birthday, and snoozing "charger connected"
   * would mean she announces it again long after you plugged in.
   */
  snoozable: boolean;
}

/** A character's voice in one language. */
export interface LanguagePack {
  /** BCP-47 base code. */
  code: string;
  /** Name of the language in English. */
  label: string;
  /** Endonym, shown alongside the English label. */
  endonym: string;
  /** What she is called in this language. */
  personaName: string;
  /** The informal name for this romanised register, e.g. "Hinglish". */
  register: string;
  /** Her signature greeting, used for the first-run hello. */
  greeting: string;
  /** One line per reminder. */
  messages: Record<ReminderId, string>;
}

/**
 * What distinguishes one mood from another.
 *
 * There is only one Maa. Moods differ by expression, never by face, hair or
 * jewellery, which is why no hairstyle or accessory fields exist here.
 */
export interface AvatarFeatures {
  /** Expression shown in the picker and by the built-in vector fallback. */
  previewExpression: Expression;
  /** A short design note used in the picker and the art handoff. */
  personality: string;
}

/** A message-specific sprite sheet such as the user's 6×4 mood collection. */
export interface MoodSheet {
  src: string;
  columns: number;
  rows: number;
  /** Row-major cell index for each reminder tone. */
  byReminder: Partial<Record<ReminderId, number>>;
  /** Cell shown in the appearance picker when no reminder is being delivered. */
  previewFrame: number;
}

/** A visual style for the character. */
export interface Appearance {
  id: string;
  name: string;
  /** Short label shown under the picker card. */
  subtitle: string;
  /**
   * A message-aware sheet. Its cells map to ReminderId rather than only generic
   * expressions, so props such as water, laptop, rain, and cake stay semantic.
   */
  moodSheet?: MoodSheet;
  /**
   * One static production portrait used for every expression. This is the
   * quickest path for a user-supplied avatar; richer art can replace it later.
   */
  portrait?: string;
  /** One 4×2 sprite atlas, in `EXPRESSIONS` row-major order. */
  atlas?: string;
  /** One transparent image per generic expression. */
  frames?: Partial<Record<Expression, string>>;
  palette: CharacterPalette;
  features: AvatarFeatures;
}

/** Colours driving both the built-in SVG prototype and the 3D art brief. */
export interface CharacterPalette {
  skin: string;
  skinShadow: string;
  skinHighlight: string;
  hair: string;
  hairLight: string;
  blouse: string;
  saree: string;
  bindi: string;
  jewellery: string;
}
