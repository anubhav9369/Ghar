/**
 * What she says.
 *
 * One place answers "which words does this reminder use", so the settings window
 * previews exactly the line the overlay will deliver. Without this shared
 * module the two would drift the moment either side changed how overrides work.
 *
 * Precedence is deliberately simple:
 *   1. the user's own rewrite for this language, if they wrote one
 *   2. the shipped line from the language pack
 *   3. the pack's `custom` line, as a last resort for an id a pack is missing
 */

import { LANGUAGES, LANGUAGE_BY_CODE } from "./data/languages";
import type { LanguagePack, ReminderId } from "./data/types";
import { overrideKey, type Settings } from "./store";

/** The pack she is currently speaking from. */
export function languageOf(settings: Settings): LanguagePack {
  return LANGUAGE_BY_CODE.get(settings.language) ?? LANGUAGES[0];
}

/** The line as shipped, before any rewrite. */
export function shippedLine(language: LanguagePack, id: ReminderId): string {
  return language.messages[id] ?? language.messages.custom;
}

/** The user's rewrite for this reminder in this language, if there is one. */
export function overrideFor(
  settings: Settings,
  language: LanguagePack,
  id: ReminderId,
): string | undefined {
  return settings.messageOverrides[overrideKey(language.code, id)];
}

/** The line she will actually deliver. */
export function lineFor(settings: Settings, language: LanguagePack, id: ReminderId): string {
  return overrideFor(settings, language, id) ?? shippedLine(language, id);
}
