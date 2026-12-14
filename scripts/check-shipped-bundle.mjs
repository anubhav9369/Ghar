/**
 * Smoke-test the bundle the app actually ships.
 *
 * Every browser harness in test/ loads `/src/*.ts` through Vite's dev server.
 * That is not what runs on a user's machine: the binary embeds `dist/`, built,
 * minified and code-split. A module-level failure there is invisible in dev and
 * catastrophic in production, because the app still launches, still shows a tray
 * and a settings window, and simply never delivers a reminder.
 *
 * This builds a copy of dist/ with a mock Tauri bridge injected ahead of the
 * bundle, serves it, and reports what the real bundle did.
 *
 * Usage: node scripts/check-shipped-bundle.mjs
 */

import { createServer } from "node:http";
import { readFile, mkdtemp, writeFile, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { spawn } from "node:child_process";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 4571;
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

/** Installed before the bundle so the bundle sees a complete Tauri environment. */
const HARNESS = `
<script>
window.__ghar = { errors: [], invoked: [], listened: [], callbacks: new Map(), next: 1 };
window.addEventListener("error", (e) =>
  window.__ghar.errors.push(e.message + " @ " + (e.filename || "?") + ":" + e.lineno));
window.addEventListener("unhandledrejection", (e) =>
  window.__ghar.errors.push("rejection: " + (e.reason && e.reason.message || e.reason)));

var SETTINGS = {
  language: "hi", appearance: "classic", paused: false,
  enabled: { greeting: true, water: true, breakfast: true, lunch: true, dinner: true,
             breaks: true, posture: true, battery: true, charger: true, screenTime: true,
             bedtime: true, call: true, festival: true, custom: true,
             weather: false, birthday: false },
  intervals: { water: 20, breaks: 60, posture: 30, screenTime: 120 },
  quietHours: { enabled: false, start: { hour: 23, minute: 30 }, end: { hour: 7, minute: 0 } },
  morningAt: { hour: 8, minute: 30 }, bedtimeAt: { hour: 1, minute: 30 },
  breakfastAt: { hour: 9, minute: 0 }, lunchAt: { hour: 14, minute: 0 },
  dinnerAt: { hour: 21, minute: 0 },
  idleSkipMinutes: 10, showTranslation: true, fallbackToNotification: true,
  launchAtLogin: true, birthday: null, customReminders: [],
  messageOverrides: { "hi:bedtime": "Itni raat tak jaag rahe ho? Kal running pe nahi jana?" },
  onboarded: true
};
var DISK = { settings: SETTINGS };

window.__TAURI_INTERNALS__ = {
  transformCallback: function (fn) {
    var id = window.__ghar.next++;
    window.__ghar.callbacks.set(id, fn);
    return id;
  },
  unregisterCallback: function (id) { window.__ghar.callbacks.delete(id); },
  convertFileSrc: function (p) { return p; },
  invoke: function (cmd, args) {
    args = args || {};
    window.__ghar.invoked.push(cmd);
    if (cmd === "plugin:store|load" || cmd === "plugin:store|get_store") return Promise.resolve(1);
    if (cmd === "plugin:store|get") {
      var has = Object.prototype.hasOwnProperty.call(DISK, args.key);
      return Promise.resolve([has ? DISK[args.key] : null, has]);
    }
    if (cmd === "plugin:store|set") { DISK[args.key] = args.value; return Promise.resolve(null); }
    if (cmd === "plugin:event|listen") {
      window.__ghar.listened.push({ event: args.event, handler: args.handler });
      return Promise.resolve(window.__ghar.next++);
    }
    return Promise.resolve(null);
  }
};

// Give the bundle time to boot, then deliver a bedtime reminder the way Rust
// would and record what the bundle did with it.
setTimeout(function () {
  var g = window.__ghar;
  var hit = g.listened.filter(function (l) { return l.event === "ghar://reminder"; })[0];
  g.registered = Boolean(hit);
  g.invoked.length = 0;
  if (hit) {
    var cb = g.callbacks.get(hit.handler);
    if (cb) cb({ event: "ghar://reminder", id: hit.handler, payload: { id: "bedtime" } });
  }
  setTimeout(function () {
    var lineEl = document.getElementById("line");
    var actionsEl = document.getElementById("actions");
    var result = {
      errors: g.errors,
      listeners: g.listened.map(function (l) { return l.event; }),
      registered: g.registered,
      afterEvent: g.invoked,
      line: lineEl ? lineEl.textContent : null,
      actionsVisible: actionsEl ? actionsEl.hidden === false : null,
      stagePhase: (document.getElementById("stage") || {}).dataset
        ? document.getElementById("stage").dataset.phase : null
    };
    var sink = document.createElement("pre");
    sink.id = "ghar-result";
    sink.textContent = JSON.stringify(result, null, 2);
    document.body.appendChild(sink);
  }, 1200);
}, 1800);
</script>
`;

const root = await mkdtemp(join(tmpdir(), "ghar-dist-"));
await cp("dist", root, { recursive: true });

const original = await readFile("dist/index.html", "utf8");
if (!original.includes("<head>")) throw new Error("dist/index.html has no <head> to inject into");
await writeFile(join(root, "index.html"), original.replace("<head>", `<head>${HARNESS}`));

const server = createServer(async (req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  try {
    const body = await readFile(join(root, path === "/" ? "index.html" : path));
    res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

const chrome = spawn(CHROME, [
  "--headless=new",
  "--disable-gpu",
  "--no-sandbox",
  "--virtual-time-budget=20000",
  "--dump-dom",
  `http://127.0.0.1:${PORT}/index.html`,
]);

let dom = "";
chrome.stdout.on("data", (chunk) => (dom += chunk));
await new Promise((resolve) => chrome.on("close", resolve));
server.close();

const match = /<pre id="ghar-result">([\s\S]*?)<\/pre>/.exec(dom);
if (!match) {
  console.error("The shipped bundle never reached the reporting step.");
  console.error("That on its own means it failed to boot. Raw page follows:\n");
  console.error(dom.slice(0, 3000));
  process.exit(1);
}

const decode = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const result = JSON.parse(decode(match[1]));

const checks = [
  ["bundle booted with no errors", result.errors.length === 0, result.errors.join(" | ")],
  ["registered the reminder listener", result.registered === true, result.listeners.join(", ")],
  ["called show_overlay for a bedtime event", result.afterEvent.includes("show_overlay"),
   result.afterEvent.join(", ")],
  ["rendered the rewritten line",
   result.line === "Itni raat tak jaag rahe ho? Kal running pe nahi jana?", String(result.line)],
  ["showed the action buttons", result.actionsVisible === true, String(result.actionsVisible)],
];

let failed = 0;
for (const [name, ok, detail] of checks) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}
console.log(failed === 0 ? "\nPASS  shipped bundle is sound" : `\nFAIL  ${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
