#!/usr/bin/env node
/**
 * Validate production avatar artwork and generate the asset map consumed by the
 * app. No image library is required: PNG dimensions live in the 24-byte IHDR
 * header, which is all this workflow needs to check.
 *
 * Missing avatar folders are valid and mean "use the vector prototype". A
 * partially supplied or malformed folder is an error; silently mixing old and
 * new frames would be much worse than stopping the build.
 */

import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const avatarRoot = join(root, "public", "avatars");
const outputPath = join(root, "src", "data", "avatar-assets.generated.ts");

/**
 * Mood ids from src/data/appearances.ts.
 *
 * `classic` is the default sheet. Any mood without its own artwork shares
 * `classic`, so one installed sheet dresses the whole set.
 */
const DEFAULT_APPEARANCE_ID = "classic";
const APPEARANCE_IDS = [
  "classic",
  "cheerful",
  "loving",
  "proud",
  "serene",
  "calm",
  "strict",
  "playful",
  "thoughtful",
  "easygoing",
];

// Row-major order in a 4 x 2 atlas. Keep in step with EXPRESSIONS in types.ts.
const EXPRESSIONS = [
  "caring",
  "cheerful",
  "sleepy",
  "concerned",
  "scolding",
  "delighted",
  "approving",
  "affectionate",
];

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MIN_CELL_SIZE = 512;

async function exists(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function directoryExists(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** Read width and height from a PNG IHDR without decoding pixel data. */
async function pngDimensions(path) {
  const data = await readFile(path);
  if (data.length < 24 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${relative(root, path)} is not a PNG file`);
  }
  if (data.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error(`${relative(root, path)} has no PNG IHDR header`);
  }
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

function assetUrl(id, filename) {
  return `/avatars/${id}/${filename}`;
}

async function inspectAppearance(id) {
  const folder = join(avatarRoot, id);
  if (!(await directoryExists(folder))) return null;

  const moodPath = join(folder, "moods.png");
  const portraitPath = join(folder, "portrait.png");
  const atlasPath = join(folder, "atlas.png");
  const hasMoods = await exists(moodPath);
  const hasPortrait = await exists(portraitPath);
  const hasAtlas = await exists(atlasPath);
  const frameState = await Promise.all(
    EXPRESSIONS.map(async (expression) => ({
      expression,
      path: join(folder, `${expression}.png`),
      exists: await exists(join(folder, `${expression}.png`)),
    })),
  );
  const presentFrames = frameState.filter((frame) => frame.exists);

  const suppliedFormats =
    Number(hasMoods) + Number(hasPortrait) + Number(hasAtlas) + Number(presentFrames.length > 0);
  if (suppliedFormats > 1) {
    throw new Error(
      `public/avatars/${id} mixes moods.png, portrait.png, atlas.png, or individual frames; keep exactly one format`,
    );
  }

  if (hasMoods) {
    const { width, height } = await pngDimensions(moodPath);
    const cellWidth = width / 6;
    const cellHeight = height / 4;
    const cellAspectError = Math.abs(cellWidth - cellHeight) / Math.max(cellWidth, cellHeight);
    if (cellWidth < 128 || cellHeight < 128) {
      throw new Error(
        `public/avatars/${id}/moods.png cells must be at least 128px; got ${cellWidth.toFixed(1)}x${cellHeight.toFixed(1)}`,
      );
    }
    // Chat/export tools sometimes trim or rescale a sheet by a few pixels, so
    // accept near-square cells while rejecting a genuinely wrong grid.
    if (cellAspectError > 0.08) {
      throw new Error(
        `public/avatars/${id}/moods.png must be a 6x4 sheet with near-square cells; got ${width}x${height}`,
      );
    }
    return { moods: assetUrl(id, "moods.png"), size: `${width}x${height}` };
  }

  if (hasPortrait) {
    const { width, height } = await pngDimensions(portraitPath);
    if (width !== height) {
      throw new Error(
        `public/avatars/${id}/portrait.png must be square; got ${width}x${height}`,
      );
    }
    if (width < MIN_CELL_SIZE) {
      throw new Error(
        `public/avatars/${id}/portrait.png must be at least ${MIN_CELL_SIZE}px; got ${width}px`,
      );
    }
    return { portrait: assetUrl(id, "portrait.png"), size: `${width}x${height}` };
  }

  if (hasAtlas) {
    const { width, height } = await pngDimensions(atlasPath);
    if (width % 4 !== 0 || height % 2 !== 0) {
      throw new Error(
        `public/avatars/${id}/atlas.png must divide cleanly into 4 columns x 2 rows; got ${width}x${height}`,
      );
    }
    const cellWidth = width / 4;
    const cellHeight = height / 2;
    if (cellWidth !== cellHeight) {
      throw new Error(
        `public/avatars/${id}/atlas.png cells must be square; got ${cellWidth}x${cellHeight}`,
      );
    }
    if (cellWidth < MIN_CELL_SIZE) {
      throw new Error(
        `public/avatars/${id}/atlas.png cells must be at least ${MIN_CELL_SIZE}px; got ${cellWidth}px`,
      );
    }
    return { atlas: assetUrl(id, "atlas.png"), size: `${width}x${height}` };
  }

  if (presentFrames.length === 0) {
    // An empty directory is the same as no directory: vector fallback.
    return null;
  }

  if (presentFrames.length !== EXPRESSIONS.length) {
    const missing = frameState
      .filter((frame) => !frame.exists)
      .map((frame) => `${frame.expression}.png`)
      .join(", ");
    throw new Error(`public/avatars/${id} is incomplete; missing ${missing}`);
  }

  let expectedSize = null;
  const frames = {};
  for (const frame of frameState) {
    const { width, height } = await pngDimensions(frame.path);
    if (width !== height) {
      throw new Error(
        `public/avatars/${id}/${frame.expression}.png must be square; got ${width}x${height}`,
      );
    }
    if (width < MIN_CELL_SIZE) {
      throw new Error(
        `public/avatars/${id}/${frame.expression}.png must be at least ${MIN_CELL_SIZE}px; got ${width}px`,
      );
    }
    if (expectedSize !== null && width !== expectedSize) {
      throw new Error(
        `public/avatars/${id} frames must share one size; expected ${expectedSize}px, got ${width}px for ${frame.expression}.png`,
      );
    }
    expectedSize = width;
    frames[frame.expression] = assetUrl(id, `${frame.expression}.png`);
  }

  return { frames, size: `${expectedSize}x${expectedSize}` };
}

function renderGenerated(assets) {
  const entries = Object.entries(assets)
    .map(([id, asset]) => {
      if (asset.moods) {
        return `  ${JSON.stringify(id)}: { moods: ${JSON.stringify(asset.moods)} },`;
      }
      if (asset.portrait) {
        return `  ${JSON.stringify(id)}: { portrait: ${JSON.stringify(asset.portrait)} },`;
      }
      if (asset.atlas) {
        return `  ${JSON.stringify(id)}: { atlas: ${JSON.stringify(asset.atlas)} },`;
      }
      const frames = EXPRESSIONS.map(
        (expression) =>
          `      ${JSON.stringify(expression)}: ${JSON.stringify(asset.frames[expression])},`,
      ).join("\n");
      return `  ${JSON.stringify(id)}: {\n    frames: {\n${frames}\n    },\n  },`;
    })
    .join("\n");

  return `// Generated by scripts/sync-avatar-assets.mjs. Do not edit by hand.\n\nimport type { Expression } from "./types";\n\nexport interface GeneratedAvatarAssets {\n  moods?: string;\n  portrait?: string;\n  atlas?: string;\n  frames?: Partial<Record<Expression, string>>;\n}\n\nexport const AVATAR_ASSETS: Partial<Record<string, GeneratedAvatarAssets>> = {\n${entries}${entries ? "\n" : ""}};\n`;
}

async function main() {
  const assets = {};
  const installed = [];

  for (const id of APPEARANCE_IDS) {
    const asset = await inspectAppearance(id);
    if (!asset) continue;
    assets[id] = asset;
    const format = asset.moods
      ? "6x4 mood sheet"
      : asset.portrait
        ? "single portrait"
        : asset.atlas
          ? "atlas"
          : "8 frames";
    installed.push(`${id} (${format}, ${asset.size})`);
  }

  // Catch a likely typo in a folder name; README.md is the only allowed extra.
  if (await directoryExists(avatarRoot)) {
    const entries = await readdir(avatarRoot, { withFileTypes: true });
    const unknown = entries
      .filter((entry) => entry.isDirectory() && !APPEARANCE_IDS.includes(entry.name))
      .map((entry) => entry.name);
    if (unknown.length > 0) {
      throw new Error(`unknown avatar folder(s): ${unknown.join(", ")}`);
    }
  }

  const output = renderGenerated(assets);
  let previous = "";
  try {
    previous = await readFile(outputPath, "utf8");
  } catch {
    // First run; write below.
  }
  if (previous !== output) await writeFile(outputPath, output, "utf8");

  if (installed.length === 0) {
    console.log("avatars: no artwork installed; every mood uses the vector fallback");
    return;
  }

  console.log(`avatars: validated ${installed.length} installed set(s)`);
  for (const line of installed) console.log(`  - ${line}`);

  const shared = APPEARANCE_IDS.filter((id) => !assets[id]);
  if (shared.length === 0) return;

  if (assets[DEFAULT_APPEARANCE_ID]) {
    console.log(`avatars: ${shared.length} mood(s) share the ${DEFAULT_APPEARANCE_ID} artwork`);
  } else {
    console.log(
      `avatars: ${shared.length} mood(s) use the vector fallback ` +
        `(add ${DEFAULT_APPEARANCE_ID} artwork to dress them all)`,
    );
  }
}

main().catch((error) => {
  console.error(`avatar asset validation failed: ${error.message}`);
  process.exitCode = 1;
});
