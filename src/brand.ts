/**
 * Ghar's brand marks.
 *
 * The character is the product's personality, but she is not the logo. "Ghar"
 * means home, so the app mark is a small warm house with a lit window: it reads
 * at 32 px in a Dock, and it does not compete with the avatar in Settings.
 *
 * Kept as inline SVG strings so the same geometry drives the Settings header,
 * the generated platform icon set, and any future marketing page. Nothing here
 * interpolates user input.
 */

/** Which surface a mark is being drawn on. */
export interface HouseMarkOptions {
  /** Draw the rounded app-tile background. Off for in-app headers. */
  tile?: boolean;
  /** Accessible label. Empty string marks the SVG decorative. */
  label?: string;
}

/**
 * The Ghar house.
 *
 * Warm terracotta roof, cream walls, and a lit window, lifted with soft
 * dimensional shading so it sits comfortably beside macOS's own icons.
 */
export function houseMark({ tile = true, label = "Ghar" }: HouseMarkOptions = {}): string {
  const a11y = label ? `role="img" aria-label="${label}"` : `aria-hidden="true"`;

  return `
<svg viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" ${a11y}>
  <defs>
    <linearGradient id="ghar-tile" x1="18%" y1="6%" x2="84%" y2="98%">
      <stop offset="0" stop-color="#d8695f"/>
      <stop offset=".52" stop-color="#b5424a"/>
      <stop offset="1" stop-color="#7e2536"/>
    </linearGradient>
    <linearGradient id="ghar-roof" x1="14%" y1="0" x2="88%" y2="100%">
      <stop offset="0" stop-color="#f0a184"/>
      <stop offset=".45" stop-color="#d9694f"/>
      <stop offset="1" stop-color="#a83f31"/>
    </linearGradient>
    <linearGradient id="ghar-wall" x1="10%" y1="8%" x2="86%" y2="96%">
      <stop offset="0" stop-color="#fff6e8"/>
      <stop offset=".55" stop-color="#f6e3c9"/>
      <stop offset="1" stop-color="#e3c5a1"/>
    </linearGradient>
    <radialGradient id="ghar-window" cx="42%" cy="34%" r="74%">
      <stop offset="0" stop-color="#fff3c9"/>
      <stop offset=".58" stop-color="#f7c95f"/>
      <stop offset="1" stop-color="#d99a2b"/>
    </radialGradient>
    <linearGradient id="ghar-door" x1="20%" y1="0" x2="80%" y2="100%">
      <stop offset="0" stop-color="#9b5136"/>
      <stop offset="1" stop-color="#6d3222"/>
    </linearGradient>
    <filter id="ghar-drop" x="-25%" y="-25%" width="150%" height="160%">
      <feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#2a0b12" flood-opacity=".34"/>
    </filter>
    <filter id="ghar-glow" x="-70%" y="-70%" width="240%" height="240%">
      <feGaussianBlur stdDeviation="16"/>
    </filter>
  </defs>

  ${
    tile
      ? `<rect width="512" height="512" rx="114" fill="url(#ghar-tile)"/>
         <path d="M0 114C0 51 51 0 114 0h284C300 96 176 236 96 396 40 470 0 512 0 512Z"
               fill="#ffffff" opacity=".10"/>`
      : ""
  }

  <!-- Warm light spilling out of the house -->
  <ellipse cx="256" cy="330" rx="132" ry="70" fill="#ffcf7a" opacity=".38"
           filter="url(#ghar-glow)"/>

  <g filter="url(#ghar-drop)">
    <!-- Walls -->
    <path d="M136 250h240v148a26 26 0 0 1-26 26H162a26 26 0 0 1-26-26Z"
          fill="url(#ghar-wall)"/>
    <!-- Roof, slightly overhanging so the silhouette stays readable when small -->
    <path d="M256 96 92 246a20 20 0 0 0 13 35h302a20 20 0 0 0 13-35Z"
          fill="url(#ghar-roof)"/>
    <path d="M256 96 92 246a20 20 0 0 0 13 35h36L256 146Z" fill="#ffffff" opacity=".18"/>
  </g>

  <!-- Lit window: the "someone is home" cue -->
  <rect x="196" y="286" width="120" height="86" rx="18" fill="url(#ghar-window)"/>
  <path d="M256 286v86M196 329h120" stroke="#a86a1c" stroke-width="9"
        stroke-linecap="round" opacity=".55"/>
  <rect x="196" y="286" width="120" height="86" rx="18" fill="none"
        stroke="#b07a2a" stroke-width="7" opacity=".45"/>

  <!-- Door -->
  <path d="M236 424v-24a20 20 0 0 1 40 0v24Z" fill="url(#ghar-door)" opacity=".9"/>

  <!-- Ground shadow keeps it from floating -->
  <ellipse cx="256" cy="436" rx="150" ry="16" fill="#2a0b12" opacity=".16"/>
</svg>`.trim();
}

/**
 * The menu bar mark: a single small heart.
 *
 * Menu bar glyphs are rendered as template images by macOS, so this is one solid
 * shape with no gradients or colour. Detail would only turn to mush at 18 px.
 */
export function heartMark({ color = "#000000" } = {}): string {
  return `
<svg viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M22 36.5c-.9 0-1.8-.33-2.5-.94C13.4 30.2 6 24.4 6 17.1 6 11.5 10.2 7.5 15.3 7.5c2.7 0 5.2 1.2 6.7 3.2 1.5-2 4-3.2 6.7-3.2 5.1 0 9.3 4 9.3 9.6 0 7.3-7.4 13.1-13.5 18.46-.7.61-1.6.94-2.5.94Z"
        fill="${color}"/>
</svg>`.trim();
}
