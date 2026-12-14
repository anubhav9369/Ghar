import type { Appearance, AvatarFeatures, CharacterPalette, ReminderId } from "./types";
import { AVATAR_ASSETS } from "./avatar-assets.generated";

/**
 * Row-major cells in the 6×4 Maa sheet.
 *
 * Props are mapped to reminder meaning, so a cake can never appear for a
 * low-battery message and a water glass can never appear at bedtime.
 */
export const REMINDER_MOOD_FRAMES: Record<ReminderId, number> = {
  greeting: 0, // waving hello
  water: 1, // drinking water
  breakfast: 2, // eating
  lunch: 2, // eating
  dinner: 2, // eating
  breaks: 3, // relaxed, chin resting on hands
  // Reuses the "get up and move" cell rather than claiming an unseen one: the
  // gym nudge and the break nudge are the same gesture from her.
  gym: 3,
  screenTime: 4, // looking at the laptop
  charger: 6, // holding the charger plug
  bedtime: 8, // yawning
  call: 9, // happy phone call
  weather: 10, // glancing at the rain cloud
  birthday: 11, // birthday cake
  festival: 12, // namaste
  posture: 13, // gently telling you off
  custom: 15, // raised reminder finger
  battery: 17, // worried, low-battery icon
};

/**
 * One character, many moods.
 *
 * Every entry is the *same* Maa: identical face, hair, jewellery, lighting and
 * camera. They differ only in the expression she wears, which is exactly how the
 * uploaded sheet is built. Prop-carrying reminders keep their global cell; only
 * tone-carrying reminders (hello, break, your own reminder, posture) shift, so
 * the personality choice is felt without ever showing the wrong object.
 */
interface Personality {
  id: string;
  name: string;
  subtitle: string;
  /** Cell shown in the picker and when no specific reminder is being delivered. */
  previewFrame: number;
  /** Expression used by the built-in vector fallback. */
  expression: AvatarFeatures["previewExpression"];
  /** Tone-only reminder overrides. Never used for prop-carrying reminders. */
  moodOverrides?: Partial<Record<ReminderId, number>>;
  personality: string;
}

const PERSONALITIES: Personality[] = [
  {
    id: "classic",
    name: "Classic Maa",
    subtitle: "Warm and steady",
    previewFrame: 3,
    expression: "caring",
    personality: "Warm, composed and quietly reassuring",
  },
  {
    id: "cheerful",
    name: "Cheerful Maa",
    subtitle: "Bright and sunny",
    previewFrame: 0,
    expression: "cheerful",
    moodOverrides: { breaks: 0 },
    personality: "Bright, upbeat and encouraging",
  },
  {
    id: "loving",
    name: "Loving Maa",
    subtitle: "Full of affection",
    previewFrame: 14,
    expression: "affectionate",
    moodOverrides: { greeting: 22, breaks: 14, custom: 14 },
    personality: "Openly affectionate and tender",
  },
  {
    id: "proud",
    name: "Proud Maa",
    subtitle: "Quietly proud of you",
    previewFrame: 18,
    expression: "approving",
    moodOverrides: { greeting: 18, breaks: 18 },
    personality: "Encouraging, proud and steady",
  },
  {
    id: "serene",
    name: "Serene Maa",
    subtitle: "Calm and prayerful",
    previewFrame: 12,
    expression: "caring",
    moodOverrides: { greeting: 12, breaks: 19 },
    personality: "Serene, grounded and gentle",
  },
  {
    id: "calm",
    name: "Calm Maa",
    subtitle: "Soft and unhurried",
    previewFrame: 19,
    expression: "caring",
    moodOverrides: { greeting: 19, breaks: 19 },
    personality: "Soft-spoken, patient and unhurried",
  },
  {
    id: "strict",
    name: "Strict Maa",
    subtitle: "Firm, still loving",
    previewFrame: 13,
    expression: "scolding",
    moodOverrides: { breaks: 13, custom: 13 },
    personality: "Firm and direct, never unkind",
  },
  {
    id: "playful",
    name: "Playful Maa",
    subtitle: "Teasing and light",
    previewFrame: 22,
    expression: "delighted",
    moodOverrides: { greeting: 22, breaks: 22 },
    personality: "Playful, teasing and light-hearted",
  },
  {
    id: "thoughtful",
    name: "Thoughtful Maa",
    subtitle: "Considered and gentle",
    previewFrame: 7,
    expression: "caring",
    moodOverrides: { breaks: 7, custom: 7 },
    personality: "Thoughtful, attentive and calm",
  },
  {
    id: "easygoing",
    name: "Easygoing Maa",
    subtitle: "Relaxed about everything",
    previewFrame: 16,
    expression: "cheerful",
    moodOverrides: { breaks: 16, custom: 16 },
    personality: "Relaxed, forgiving and easy company",
  },
];

/**
 * The single shared character palette.
 *
 * One palette for every mood: the whole point is that this is one mother, not
 * ten. It only drives the built-in vector fallback used before artwork is
 * installed; the uploaded sheet supplies the real look.
 */
const SHARED_PALETTE: CharacterPalette = {
  skin: "#c78359",
  skinShadow: "#9f6041",
  skinHighlight: "#e8b58a",
  hair: "#241a15",
  hairLight: "#49352a",
  blouse: "#8f3040",
  saree: "#c34d5b",
  bindi: "#a42132",
  jewellery: "#e8b94d",
};

/**
 * Artwork resolution.
 *
 * A personality uses its own installed sheet when one exists, and otherwise
 * shares the default `classic` sheet. Dropping in a single `moods.png` therefore
 * gives every mood real artwork instead of leaving nine vector prototypes.
 */
const SHARED_MOOD_SHEET = AVATAR_ASSETS.classic?.moods;

function artworkFor(personality: Personality): Partial<Appearance> {
  const own = AVATAR_ASSETS[personality.id] ?? {};
  const sheet = own.moods ?? SHARED_MOOD_SHEET;

  return {
    portrait: own.portrait,
    atlas: own.atlas,
    frames: own.frames,
    moodSheet: sheet
      ? {
          src: sheet,
          columns: 6,
          rows: 4,
          byReminder: { ...REMINDER_MOOD_FRAMES, ...personality.moodOverrides },
          previewFrame: personality.previewFrame,
        }
      : undefined,
  };
}

export const APPEARANCES: Appearance[] = PERSONALITIES.map((personality) => ({
  id: personality.id,
  name: personality.name,
  subtitle: personality.subtitle,
  palette: SHARED_PALETTE,
  features: {
    previewExpression: personality.expression,
    personality: personality.personality,
  },
  ...artworkFor(personality),
}));

export const APPEARANCE_BY_ID = new Map(
  APPEARANCES.map((appearance) => [appearance.id, appearance]),
);

export const DEFAULT_APPEARANCE_ID = "classic";
