/**
 * Drawing the Indian-mom avatar family.
 *
 * Four renderers share one entry point, in priority order:
 *
 *  1. A message-aware 6×4 mood sheet, where props and poses map directly to
 *     reminder IDs (water glass, laptop, cake, charger, and so on).
 *  2. Individual expression PNGs or a production 4×2 sprite atlas.
 *  3. One static uploaded portrait reused for every reminder.
 *  4. The built-in vector prototype, which keeps the app functional when no
 *     raster art is installed.
 *
 * A broken atlas silently falls back to SVG, so adding art can never make the
 * app unusable.
 */

import { EXPRESSIONS } from "./data/types";
import type {
  Appearance,
  AvatarFeatures,
  CharacterPalette,
  Expression,
  ReminderId,
} from "./data/types";

const ATLAS_COLUMNS = 4;
const ATLAS_ROWS = 2;
const INK = "#33231b";
const IRIS = "#6a3f28";

/** Raster URLs already known to be broken, so we probe and warn only once. */
const brokenRasters = new Set<string>();
/** SVG paint-server ids are document-global in WebKit; every portrait needs its own. */
let renderSequence = 0;

/** Paint `host` as the chosen mother wearing the requested expression. */
export function renderCharacter(
  host: HTMLElement,
  appearance: Appearance,
  expression: Expression,
  reminderId?: ReminderId,
): void {
  const frame = Math.max(0, EXPRESSIONS.indexOf(expression));
  const frameImage = appearance.frames?.[expression];

  if (appearance.moodSheet && !brokenRasters.has(appearance.moodSheet.src)) {
    const moodFrame =
      (reminderId ? appearance.moodSheet.byReminder[reminderId] : undefined) ??
      appearance.moodSheet.previewFrame;
    applyMoodSheet(host, appearance, expression, reminderId, moodFrame);
    return;
  }

  // Individual images are the friendliest format for AI/3D generation: each
  // expression can be reviewed and replaced independently.
  if (frameImage && !brokenRasters.has(frameImage)) {
    applyFrame(host, appearance, expression, frameImage);
    return;
  }

  if (appearance.atlas && !brokenRasters.has(appearance.atlas)) {
    applyAtlas(host, appearance, frame);
    return;
  }

  // A single uploaded portrait is valid for an MVP. It deliberately reuses one
  // caring pose for every reminder until expression-specific art is supplied.
  if (appearance.portrait && !brokenRasters.has(appearance.portrait)) {
    applyFrame(host, appearance, expression, appearance.portrait);
    return;
  }

  applySvg(host, appearance, expression);
}

/** Display one cell from a reminder-specific multi-mood sheet. */
function applyMoodSheet(
  host: HTMLElement,
  appearance: Appearance,
  expression: Expression,
  reminderId: ReminderId | undefined,
  requestedFrame: number,
): void {
  const sheet = appearance.moodSheet!;
  const lastFrame = sheet.columns * sheet.rows - 1;
  const frame = Math.max(0, Math.min(lastFrame, Math.trunc(requestedFrame)));
  const column = frame % sheet.columns;
  const row = Math.floor(frame / sheet.columns);
  const x = sheet.columns === 1 ? 0 : (column * 100) / (sheet.columns - 1);
  const y = sheet.rows === 1 ? 0 : (row * 100) / (sheet.rows - 1);

  host.replaceChildren();
  host.classList.remove("portrait--atlas", "portrait--frame");
  host.classList.add("portrait--mood-sheet");
  host.style.backgroundImage = `url("${sheet.src}")`;
  host.style.backgroundSize = `${sheet.columns * 100}% ${sheet.rows * 100}%`;
  host.style.backgroundPosition = `${x}% ${y}%`;
  host.style.backgroundRepeat = "no-repeat";

  const probe = new Image();
  probe.onerror = () => {
    brokenRasters.add(sheet.src);
    console.warn(`[ghar] mood sheet "${sheet.src}" failed to load; using fallback art.`);
    // Re-enter after marking the URL broken, which naturally tries expression
    // frames, an atlas, a static portrait, and finally the SVG prototype.
    renderCharacter(host, appearance, expression, reminderId);
  };
  probe.src = sheet.src;
}

/** Display one standalone transparent production frame. */
function applyFrame(
  host: HTMLElement,
  appearance: Appearance,
  expression: Expression,
  image: string,
): void {
  host.replaceChildren();
  host.classList.remove("portrait--atlas", "portrait--mood-sheet");
  host.classList.add("portrait--frame");
  host.style.backgroundImage = `url("${image}")`;
  host.style.backgroundSize = "contain";
  host.style.backgroundPosition = "center bottom";
  host.style.backgroundRepeat = "no-repeat";

  const probe = new Image();
  probe.onerror = () => {
    brokenRasters.add(image);
    console.warn(`[ghar] frame "${image}" failed to load; using vector art.`);
    applySvg(host, appearance, expression);
  };
  probe.src = image;
}

/** Position a 4x2 sprite sheet on the requested expression cell. */
function applyAtlas(host: HTMLElement, appearance: Appearance, frame: number): void {
  const atlas = appearance.atlas!;
  const column = frame % ATLAS_COLUMNS;
  const row = Math.floor(frame / ATLAS_COLUMNS);

  host.replaceChildren();
  host.classList.remove("portrait--frame", "portrait--mood-sheet");
  host.classList.add("portrait--atlas");
  host.style.backgroundImage = `url("${atlas}")`;
  host.style.backgroundSize = "";
  host.style.backgroundRepeat = "no-repeat";
  // With background-size 400% 200%, each axis advances by 100/(count - 1).
  host.style.backgroundPosition = `${(column * 100) / (ATLAS_COLUMNS - 1)}% ${
    (row * 100) / (ATLAS_ROWS - 1)
  }%`;

  const probe = new Image();
  probe.onerror = () => {
    brokenRasters.add(atlas);
    console.warn(`[ghar] atlas "${atlas}" failed to load; using vector art.`);
    applySvg(host, appearance, EXPRESSIONS[frame] ?? "caring");
  };
  probe.src = atlas;
}

function applySvg(host: HTMLElement, appearance: Appearance, expression: Expression): void {
  host.classList.remove("portrait--atlas", "portrait--frame", "portrait--mood-sheet");
  host.style.backgroundImage = "";
  host.style.backgroundSize = "";
  host.style.backgroundPosition = "";
  host.style.backgroundRepeat = "";
  const id = `ghar-avatar-${++renderSequence}`;
  // Only checked-in palette values and paths reach this markup. User reminder
  // text never does; it is always assigned with textContent in overlay.ts.
  host.innerHTML = characterSvg(id, appearance.palette, appearance.features, expression);
}

/** A single transparent bust portrait. */
function characterSvg(
  id: string,
  p: CharacterPalette,
  features: AvatarFeatures,
  expression: Expression,
): string {
  return `
<svg viewBox="0 0 240 220" xmlns="http://www.w3.org/2000/svg" class="face"
     role="img" aria-label="${features.personality}">
  <defs>
    <radialGradient id="${id}-skin" cx="38%" cy="26%" r="76%">
      <stop offset="0" stop-color="${p.skinHighlight}"/>
      <stop offset=".48" stop-color="${p.skin}"/>
      <stop offset="1" stop-color="${p.skinShadow}"/>
    </radialGradient>
    <linearGradient id="${id}-hair" x1="20%" y1="12%" x2="78%" y2="92%">
      <stop offset="0" stop-color="${p.hairLight}"/>
      <stop offset=".32" stop-color="${p.hair}"/>
      <stop offset="1" stop-color="#120d0a"/>
    </linearGradient>
    <linearGradient id="${id}-saree" x1="12%" y1="0" x2="88%" y2="100%">
      <stop offset="0" stop-color="${p.saree}" stop-opacity=".78"/>
      <stop offset=".48" stop-color="${p.saree}"/>
      <stop offset="1" stop-color="${p.blouse}"/>
    </linearGradient>
    <radialGradient id="${id}-iris" cx="35%" cy="28%" r="68%">
      <stop offset="0" stop-color="#a16b45"/>
      <stop offset=".58" stop-color="${IRIS}"/>
      <stop offset="1" stop-color="#2a1811"/>
    </radialGradient>
    <filter id="${id}-soft-shadow" x="-30%" y="-30%" width="160%" height="180%">
      <feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#000" flood-opacity=".22"/>
    </filter>
    <filter id="${id}-face-softness" x="-15%" y="-15%" width="130%" height="140%">
      <feDropShadow dx="0" dy="2" stdDeviation="2.4" flood-color="#4b2817" flood-opacity=".18"/>
    </filter>
  </defs>

  ${hairBack(id)}

  <!-- Jewel-tone shoulders and saree, shared proportions across the family. -->
  <path d="M32 220 Q39 178 82 163 L158 163 Q201 178 208 220 Z"
        fill="${p.blouse}" filter="url(#${id}-soft-shadow)"/>
  <path d="M32 220 Q43 183 78 167 Q91 190 98 220 Z" fill="url(#${id}-saree)"/>
  <path d="M208 220 Q197 183 162 167 Q149 190 142 220 Z" fill="url(#${id}-saree)"/>
  <path d="M48 211 Q77 185 96 173" stroke="${p.skinHighlight}" stroke-width="2"
        fill="none" opacity=".22"/>

  <!-- Neck and ears. -->
  <path d="M103 137 H137 V167 Q120 176 103 167 Z" fill="url(#${id}-skin)"/>
  <ellipse cx="62" cy="104" rx="10" ry="15" fill="${p.skin}"/>
  <ellipse cx="178" cy="104" rx="10" ry="15" fill="${p.skin}"/>
  <path d="M61 100 q-5 5 0 11" stroke="${p.skinShadow}" stroke-width="1.5"
        fill="none" opacity=".55"/>
  <path d="M179 100 q5 5 0 11" stroke="${p.skinShadow}" stroke-width="1.5"
        fill="none" opacity=".55"/>

  <!-- Rounded face with soft studio-style modelling. -->
  <ellipse cx="120" cy="99" rx="57" ry="64" fill="url(#${id}-skin)"
           filter="url(#${id}-face-softness)"/>
  <ellipse cx="101" cy="83" rx="29" ry="37" fill="${p.skinHighlight}" opacity=".10"/>
  <path d="M68 112 Q77 156 120 162 Q163 156 172 112 Q165 151 120 154 Q75 151 68 112 Z"
        fill="${p.skinShadow}" opacity=".14"/>

  ${hairFront(id, p)}

  <!-- Small traditional bindi: present across the family, never oversized. -->
  <circle cx="120" cy="69" r="5" fill="${p.bindi}"/>
  <circle cx="118.5" cy="67.5" r="1.4" fill="#fff" opacity=".30"/>

  ${brows(expression)}
  ${eyes(id, expression)}

  <!-- Nose: shaped with shadow rather than a heavy outline. -->
  <path d="M120 98 Q115 111 122 115" stroke="${p.skinShadow}" stroke-width="2.7"
        fill="none" stroke-linecap="round" opacity=".78"/>
  <ellipse cx="124" cy="116" rx="3" ry="1.5" fill="${p.skinShadow}" opacity=".25"/>

  ${mouth(expression, p)}
  ${faceDetails(expression, p)}
  ${earrings(p)}

  <!-- Hands resting on the lower edge: the welcoming, leaning-in pose. -->
  <g fill="url(#${id}-skin)" stroke="${p.skinShadow}" stroke-width="1.6"
     filter="url(#${id}-soft-shadow)">
    <path d="M39 220 V213 Q39 195 58 195 Q77 195 77 213 V220 Z"/>
    <path d="M163 220 V213 Q163 195 182 195 Q201 195 201 213 V220 Z"/>
  </g>
  <g stroke="${p.skinShadow}" stroke-width="1.3" opacity=".48" stroke-linecap="round">
    <path d="M49 199 V213 M57 197 V213 M65 199 V213"/>
    <path d="M175 199 V213 M183 197 V213 M191 199 V213"/>
  </g>
  <path d="M43 205 Q58 197 73 205" stroke="${p.skinHighlight}" stroke-width="1.5"
        fill="none" opacity=".35"/>
  <path d="M167 205 Q182 197 197 205" stroke="${p.skinHighlight}" stroke-width="1.5"
        fill="none" opacity=".35"/>
</svg>`.trim();
}

/* -------------------------------------------------------------------------- */
/* Hair system                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Hair behind the head.
 *
 * One silhouette for every mood: neatly parted with a gathered bun, matching the
 * uploaded artwork so the fallback and the real sheet describe the same woman.
 */
function hairBack(id: string): string {
  const fill = `url(#${id}-hair)`;
  return `
    <ellipse cx="120" cy="39" rx="35" ry="27" fill="${fill}"
             filter="url(#${id}-soft-shadow)"/>
    <path d="M62 78 Q66 29 120 28 Q174 29 178 78 L168 135
             Q148 157 120 158 Q92 157 72 135 Z"
          fill="${fill}" filter="url(#${id}-soft-shadow)"/>`;
}

/** Hair over the forehead and temples, with a soft centre parting. */
function hairFront(id: string, p: CharacterPalette): string {
  const fill = `url(#${id}-hair)`;
  return `
    <path d="M63 101 Q57 42 119 33 Q108 54 91 65 Q72 76 63 101 Z" fill="${fill}"/>
    <path d="M177 101 Q183 42 121 33 Q132 54 149 65 Q168 76 177 101 Z" fill="${fill}"/>
    <path d="M119 34 Q116 48 91 65 M121 34 Q124 48 149 65"
          stroke="${p.hairLight}" stroke-width="2.8" fill="none" opacity=".46"/>
    <path d="M64 101 Q59 81 70 60" stroke="${p.hairLight}" stroke-width="3.2"
          fill="none" stroke-linecap="round" opacity=".52"/>
    <path d="M176 101 Q181 81 170 60" stroke="${p.hairLight}" stroke-width="3.2"
          fill="none" stroke-linecap="round" opacity=".52"/>`;
}

/* -------------------------------------------------------------------------- */
/* Face and expression system                                                 */
/* -------------------------------------------------------------------------- */

function brows(expression: Expression): string {
  const stroke = `stroke="${INK}" stroke-width="4.2" fill="none" stroke-linecap="round"`;
  switch (expression) {
    case "concerned":
      return `<path d="M84 82 Q98 74 112 80" ${stroke}/>
              <path d="M128 80 Q142 74 156 82" ${stroke}/>`;
    case "scolding":
      return `<path d="M84 84 Q98 73 112 78" ${stroke}/>
              <path d="M128 77 Q142 80 156 85" ${stroke}/>`;
    case "sleepy":
      return `<path d="M84 84 Q98 80 112 84" ${stroke}/>
              <path d="M128 84 Q142 80 156 84" ${stroke}/>`;
    case "cheerful":
    case "delighted":
      return `<path d="M84 80 Q98 71 112 78" ${stroke}/>
              <path d="M128 78 Q142 71 156 80" ${stroke}/>`;
    case "approving":
      return `<path d="M84 82 Q98 74 112 79" ${stroke}/>
              <path d="M128 79 Q142 72 156 81" ${stroke}/>`;
    default:
      return `<path d="M84 82 Q98 75 112 80" ${stroke}/>
              <path d="M128 80 Q142 75 156 82" ${stroke}/>`;
  }
}

function eyes(id: string, expression: Expression): string {
  switch (expression) {
    case "delighted":
      return arcEyes();
    case "sleepy":
      return droopyEyes(id);
    case "scolding":
      return narrowedEyes(id);
    case "cheerful":
      return openEyes(id, 12, 13);
    case "affectionate":
      return openEyes(id, 11.5, 12);
    default:
      return openEyes(id, 11, 12);
  }
}

function openEyes(id: string, rx: number, ry: number): string {
  const eye = (cx: number) => `
    <ellipse cx="${cx}" cy="103.5" rx="${rx}" ry="${ry}" fill="#fffaf3"/>
    <circle cx="${cx + 0.8}" cy="104.5" r="${ry * 0.59}" fill="url(#${id}-iris)"/>
    <circle cx="${cx + 1}" cy="105" r="${ry * 0.31}" fill="#21130e"/>
    <circle cx="${cx + 3.2}" cy="101.6" r="${ry * 0.2}" fill="#ffffff"/>
    <circle cx="${cx - 1.8}" cy="106.8" r="${ry * 0.08}" fill="#ffffff" opacity=".7"/>
    <path d="M${cx - rx} 96 Q${cx} ${96 - ry * 0.5} ${cx + rx} 96"
          stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`;
  return eye(98) + eye(142);
}

function arcEyes(): string {
  const arc = (cx: number) => `
    <path d="M${cx - 11} 106 Q${cx} 96 ${cx + 11} 106"
          stroke="${INK}" stroke-width="3.8" fill="none" stroke-linecap="round"/>`;
  return arc(98) + arc(142);
}

function droopyEyes(id: string): string {
  const eye = (cx: number) => `
    <path d="M${cx - 11} 102 Q${cx} 97 ${cx + 11} 102 Q${cx} 111 ${cx - 11} 102 Z"
          fill="#fffaf3"/>
    <circle cx="${cx}" cy="104" r="5.5" fill="url(#${id}-iris)"/>
    <circle cx="${cx}" cy="104" r="2.5" fill="#21130e"/>
    <path d="M${cx - 12} 100 Q${cx} 107 ${cx + 12} 100"
          stroke="${INK}" stroke-width="3.3" fill="none" stroke-linecap="round"/>`;
  return eye(98) + eye(142);
}

function narrowedEyes(id: string): string {
  const eye = (cx: number) => `
    <path d="M${cx - 12} 104 Q${cx} 96 ${cx + 12} 104 Q${cx} 110 ${cx - 12} 104 Z"
          fill="#fffaf3"/>
    <circle cx="${cx}" cy="103.5" r="5.4" fill="url(#${id}-iris)"/>
    <circle cx="${cx}" cy="103.5" r="2.5" fill="#21130e"/>
    <path d="M${cx - 12} 99 Q${cx} 95 ${cx + 12} 99"
          stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`;
  return eye(98) + eye(142);
}

function mouth(expression: Expression, p: CharacterPalette): string {
  const line = `stroke="${INK}" stroke-width="3.3" fill="none" stroke-linecap="round"`;
  switch (expression) {
    case "cheerful":
      return `<path d="M103 130 Q120 145 137 130 Q120 137 103 130 Z" fill="${INK}"/>
              <path d="M108 132 Q120 138 132 132" fill="#fff" opacity=".86"/>`;
    case "delighted":
      // Joyful but natural: no cavernous cartoon mouth.
      return `<path d="M102 129 Q120 148 138 129 Z" fill="${INK}"/>
              <path d="M108 132 Q120 139 132 132" fill="#fff" opacity=".88"/>
              <path d="M113 144 Q120 148 127 144" fill="${p.bindi}" opacity=".45"/>`;
    case "sleepy":
      return `<path d="M112 134 Q120 138 128 134" ${line}/>`;
    case "concerned":
      return `<path d="M107 138 Q120 130 133 138" ${line}/>`;
    case "scolding":
      return `<path d="M107 136 H133" ${line}/>
              <path d="M133 136 q3 -2 3 -5" ${line}/>`;
    case "approving":
      return `<path d="M104 132 Q120 142 136 132" ${line}/>`;
    case "affectionate":
      return `<path d="M104 131 Q120 144 136 131" ${line}/>`;
    default:
      return `<path d="M105 132 Q120 141 135 132" ${line}/>`;
  }
}

/** Blush and restrained smile lines add age and warmth without caricature. */
function faceDetails(expression: Expression, p: CharacterPalette): string {
  const smileLines = `
    <path d="M91 128 Q87 134 91 138" stroke="${p.skinShadow}" stroke-width="1.6"
          fill="none" stroke-linecap="round" opacity=".48"/>
    <path d="M149 128 Q153 134 149 138" stroke="${p.skinShadow}" stroke-width="1.6"
          fill="none" stroke-linecap="round" opacity=".48"/>`;
  const blush = `
    <ellipse cx="79" cy="120" rx="12" ry="7" fill="${p.bindi}" opacity=".13"/>
    <ellipse cx="161" cy="120" rx="12" ry="7" fill="${p.bindi}" opacity=".13"/>`;

  switch (expression) {
    case "affectionate":
    case "delighted":
    case "cheerful":
      return blush + smileLines;
    case "approving":
      return smileLines;
    default:
      return "";
  }
}

/* -------------------------------------------------------------------------- */
/* Accessories                                                                */
/* -------------------------------------------------------------------------- */

/** Small gold studs: the same jewellery in every mood. */
function earrings(p: CharacterPalette): string {
  return `
    <g fill="${p.jewellery}" stroke="#7d5a18" stroke-width=".7">
      <circle cx="62" cy="120" r="5"/><circle cx="178" cy="120" r="5"/>
      <circle cx="60.5" cy="118.5" r="1.3" fill="#fff" stroke="none" opacity=".5"/>
      <circle cx="176.5" cy="118.5" r="1.3" fill="#fff" stroke="none" opacity=".5"/>
    </g>`;
}
