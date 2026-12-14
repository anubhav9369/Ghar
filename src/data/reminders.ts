import type { Reminder, ReminderId } from "./types";

/**
 * The reminder catalogue.
 *
 * Order here is the order shown in Settings. `expression` decides which face
 * she pulls: the battery nag gets a worried look, the birthday gets delight.
 * `snoozable` decides whether the notification offers "remind me in 10 min",
 * which only makes sense for the reminders that ask you to do something.
 */
export const REMINDERS: Reminder[] = [
  {
    id: "greeting",
    label: "Morning hello",
    expression: "cheerful",
    translation: "Good morning. Look after yourself today.",
    defaultEnabled: true,
    snoozable: false,
  },
  {
    id: "water",
    label: "Drink water",
    expression: "caring",
    translation: "Go drink some water. I'll wait.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "breakfast",
    label: "Breakfast",
    expression: "concerned",
    translation: "Have you had breakfast? Don't skip it.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "lunch",
    label: "Lunch",
    expression: "concerned",
    translation: "Time to eat. The work can wait.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "dinner",
    label: "Dinner",
    expression: "concerned",
    translation: "Have your dinner before it gets late.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "gym",
    label: "Gym",
    expression: "scolding",
    translation: "Time for the gym. Up you get.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "breaks",
    label: "Take a break",
    expression: "scolding",
    translation: "You've been sitting too long. Get up and walk a bit.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "posture",
    label: "Sit up straight",
    expression: "scolding",
    translation: "Sit up straight. Your back will thank you later.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "battery",
    label: "Low battery",
    expression: "concerned",
    translation: "Plug in the charger. The battery is almost gone.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "charger",
    label: "Charger connected",
    expression: "approving",
    translation: "There. That's better.",
    defaultEnabled: true,
    snoozable: false,
  },
  {
    id: "screenTime",
    label: "Long screen session",
    expression: "concerned",
    translation: "Still staring at that screen? Rest your eyes.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "bedtime",
    label: "Time for bed",
    expression: "sleepy",
    translation: "Still awake? You have work tomorrow.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "call",
    label: "Call home",
    expression: "affectionate",
    translation: "Call when you get a moment. I want to hear your voice.",
    defaultEnabled: true,
    snoozable: true,
  },
  {
    id: "weather",
    label: "Weather warning",
    expression: "caring",
    translation: "It looks like rain. Take an umbrella.",
    needsPermission: "location",
    defaultEnabled: false,
    snoozable: false,
  },
  {
    id: "birthday",
    label: "Birthday",
    expression: "delighted",
    translation: "Happy birthday! So much love to you.",
    defaultEnabled: false,
    snoozable: false,
  },
  {
    id: "festival",
    label: "Festival",
    expression: "delighted",
    translation: "A day to celebrate. Spend some of it with your people.",
    defaultEnabled: true,
    snoozable: false,
  },
  {
    id: "custom",
    label: "Your own reminder",
    expression: "caring",
    translation: "A little reminder, with love.",
    defaultEnabled: true,
    snoozable: true,
  },
];

/** Fast lookup by id. */
export const REMINDER_BY_ID: Record<ReminderId, Reminder> = Object.fromEntries(
  REMINDERS.map((reminder) => [reminder.id, reminder]),
) as Record<ReminderId, Reminder>;

/** All reminder ids, in catalogue order. */
export const REMINDER_IDS: ReminderId[] = REMINDERS.map(({ id }) => id);
