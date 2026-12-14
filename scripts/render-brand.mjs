#!/usr/bin/env node
/**
 * Render Ghar's brand marks to PNG using the app's own SVG source.
 *
 * Headless Chrome is used deliberately: the marks already live in TypeScript for
 * the UI, so rasterising the same markup keeps the icon and the in-app header
 * from drifting apart. Output feeds `pnpm tauri icon` and the tray.
 *
 * Usage: node scripts/render-brand.mjs <out-dir>
 */

import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/**
 * Pull an exported SVG-returning function out of src/brand.ts without a bundler.
 * The file is plain string templates, so evaluating the extracted body is enough.
 */
async function loadMark(name, argument) {
  const source = await readFile(join(root, "src", "brand.ts"), "utf8");
  const start = source.indexOf(`export function ${name}`);
  if (start === -1) throw new Error(`brand.ts does not export ${name}`);

  // Take the template literal returned by the function.
  const body = source.slice(start);
  const open = body.indexOf("return `");
  const close = body.indexOf("`.trim();", open);
  if (open === -1 || close === -1) throw new Error(`could not read ${name}'s template`);

  const template = body.slice(open + "return `".length, close);
  // The templates only interpolate locals we supply here.
  const build = new Function("options", `const {${Object.keys(argument).join(",")}} = options; return \`${template}\`;`);
  return build(argument);
}

async function renderPng(svg, { width, height, out, transparent }) {
  const page = join(root, "node_modules", ".cache", "ghar-brand.html");
  await mkdir(dirname(page), { recursive: true });
  await writeFile(
    page,
    `<!doctype html><meta charset="utf-8"><style>
       *{margin:0;padding:0;box-sizing:border-box}
       html,body{width:${width}px;height:${height}px;overflow:hidden;
         background:${transparent ? "transparent" : "#ffffff"}}
       svg{display:block;width:${width}px;height:${height}px}
     </style>${svg}`,
    "utf8",
  );

  await mkdir(dirname(out), { recursive: true });
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    `--window-size=${width},${height}`,
    "--force-device-scale-factor=1",
    "--virtual-time-budget=1500",
    ...(transparent ? ["--default-background-color=00000000"] : []),
    `--screenshot=${out}`,
    `file://${page}`,
  ];

  try {
    await run(CHROME, args);
  } catch (error) {
    // Chrome writes progress to stderr and still exits non-zero on some builds.
    if (!error.stderr?.includes("bytes written to file")) throw error;
  }
  console.log(`rendered ${out} (${width}x${height})`);
}

async function main() {
  const outDir = resolve(process.argv[2] ?? join(root, "build-assets"));

  const house = await loadMark("houseMark", { tile: true, label: "", a11y: 'aria-hidden="true"' });
  const heart = await loadMark("heartMark", { color: "#000000" });

  await renderPng(house, {
    width: 1024,
    height: 1024,
    out: join(outDir, "app-icon.png"),
    transparent: true,
  });

  // Menu bar template image: black shape on transparency, 2x for Retina.
  await renderPng(heart, {
    width: 44,
    height: 44,
    out: join(outDir, "tray-heart.png"),
    transparent: true,
  });
  await renderPng(heart, {
    width: 88,
    height: 88,
    out: join(outDir, "tray-heart@2x.png"),
    transparent: true,
  });
}

main().catch((error) => {
  console.error(`brand render failed: ${error.message}`);
  process.exitCode = 1;
});
