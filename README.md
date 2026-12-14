# Ghar

**A little home on your screen.** Ghar is a free desktop companion for macOS and Windows. An Indian mom leans in from the top edge of the display with short, affectionate reminders in the language you grew up hearing.

The app is deliberately local-first: no account, ads, payment flow, analytics, telemetry, or cloud backend.

> The app currently ships with dimensional vector prototypes. The production 3D-art prompt, consistency process, and drop-in asset workflow are in [`docs/avatar-art-guide.md`](docs/avatar-art-guide.md).

## What works

- **11 romanized Indian language packs:** Hindi, Tamil, Malayalam, Kannada, Telugu, Bengali, Marathi, Gujarati, Punjabi, Odia, and Assamese.
- **10 mom designs:** center part, soft waves, side part, low bun, loose waves, swept-back, silver strands, traditional bun, round glasses, and chandbali earrings.
- **8 expressions per mother:** caring, cheerful, sleepy, concerned, gently scolding, delighted, approving, and affectionate.
- **Real desktop triggers:** low battery, charger connected, morning, bedtime, water, meal, movement break, posture, long screen session, daily call-home nudge, birthday, fixed-date celebrations, and custom repeating reminders.
- **Desktop-native behavior:** transparent top-edge overlay, multi-monitor placement, menu-bar/system-tray controls, quiet hours, idle detection, launch at login, and persistent settings.
- **No-notch fallback:** on every Windows display and Macs without a notch, she leans over a small top-centre ledge. On notched Macs, the same surface aligns with the cutout.

Weather copy is prepared but the trigger is visibly marked **Coming later** and disabled; it needs a privacy-conscious location/weather design. Movable lunar festivals also need a maintained yearly calendar before they should ship.

## Stack

| Layer | Choice |
|---|---|
| Cross-platform shell | Tauri 2.11 + Rust |
| UI | Vanilla TypeScript 6 + HTML/CSS + Vite 8 |
| Desktop webview | WKWebView on macOS, WebView2 on Windows |
| Local settings | `tauri-plugin-store` |
| OS integrations | Tauri tray/autostart/notifications, `starship-battery`, `user-idle` |
| Avatar rendering | Production PNG frame/atlas when installed; SVG fallback otherwise |

Tauri keeps the always-running app much smaller than an Electron bundle while preserving a shared frontend and a realistic path to iOS/Android later.

## Quick start on macOS

### Prerequisites

- macOS 10.15 or newer;
- Node.js 20.20+ and pnpm 10;
- Rust stable through `rustup`;
- Xcode Command Line Tools (`xcode-select --install`). Full Xcode is only required for iOS and Apple distribution workflows.

```sh
pnpm install
pnpm app
```

`pnpm app` is a development process and stays running. Run it in your own terminal and stop it with **Control-C**.

Ghar has no normal Dock icon. On first launch, Maa greets you once; afterward, use the **Ghar menu-bar icon** to preview a line, pause reminders, open Settings, or quit. Clicking the visible avatar also opens Settings.

## Quick start on Windows

Develop and package the Windows app on a Windows machine. Install:

1. Node.js 20.20+ and pnpm 10;
2. Rust stable with the default MSVC toolchain;
3. Microsoft C++ Build Tools with **Desktop development with C++** selected;
4. Microsoft Edge WebView2 Runtime (normally already present on Windows 10/11).

Then in PowerShell:

```powershell
pnpm install
pnpm app
```

Ghar lives in the Windows notification area rather than the taskbar. Its top-centre overlay uses the same messages, settings, and avatar renderer as macOS.

## Useful commands

```sh
# Validate/discover production avatar PNGs and regenerate their TS map
pnpm avatars:sync

# Type-check and build only the web frontend
pnpm build

# Check the Rust backend
cargo check --manifest-path src-tauri/Cargo.toml

# Run the full desktop app in development
pnpm app

# Create a release binary and native installer(s) for the current OS
pnpm app:build
```

`predev` and `prebuild` automatically run the avatar validator. A missing avatar folder is valid and uses vector art; a partial or malformed folder stops the build.

## Shipping to another machine

Both installers can be produced from a single Mac:

```sh
# macOS, universal (Apple Silicon + Intel)
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm tauri build --target universal-apple-darwin

# Windows 64-bit installer, cross-compiled from macOS
brew install nsis llvm lld
rustup target add x86_64-pc-windows-msvc
cargo install --locked cargo-xwin
export PATH="/opt/homebrew/opt/lld/bin:/opt/homebrew/opt/llvm/bin:$PATH"
pnpm tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis
```

Outputs:

```text
src-tauri/target/universal-apple-darwin/release/bundle/dmg/Ghar_<version>_universal.dmg
src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/Ghar_<version>_x64-setup.exe
```

`.msi` cannot be cross-compiled because WiX only runs on Windows; the NSIS `-setup.exe` is the better end-user installer anyway. Windows cross-compilation is officially experimental, so smoke-test the installer on a real Windows machine before wide distribution.

Neither artifact is notarized or code-signed with a paid certificate, so first launch shows a Gatekeeper prompt on macOS and a SmartScreen prompt on Windows. `release/Ghar-0.1.4/INSTALL.md` walks a non-technical user through both.

## Release builds

The configuration uses `"targets": "all"`, meaning Tauri chooses installer formats for the host OS.

- **macOS:** `src-tauri/target/release/bundle/macos/Ghar.app` and `bundle/dmg/*.dmg`
- **Windows:** `src-tauri\target\release\bundle\nsis\*.exe` and `bundle\msi\*.msi`

A free app still needs signing for smooth public distribution:

- macOS public downloads should use an Apple Developer ID certificate and Apple notarization. The project uses a valid ad-hoc signature (`-`) for local builds, but that is not an identity trusted for public distribution.
- Windows public installers should use a trusted code-signing certificate; otherwise SmartScreen may warn until the binary earns reputation.

See [`docs/platform-builds.md`](docs/platform-builds.md) for native prerequisites, unsigned test builds, release signing, and the mobile migration path.

## Avatar production workflow

### Your uploaded 24-mood Maa sheet

Save or drag the **original PNG file** into the workspace as:

```text
public/avatars/classic/moods.png
```

Then run `pnpm avatars:sync` and `pnpm build`. Ghar reads it as six columns × four rows and chooses a cell by reminder meaning: water uses the glass, meal uses food, screen-time uses the laptop, bedtime uses yawning, birthday uses cake, and so on. The exact row-major map is in [`public/avatars/README.md`](public/avatars/README.md).

The chat preview itself is not a project file; the original image must exist at the path above before it can be bundled.

### Fastest: upload one Maa image

Put a square transparent PNG at:

```text
public/avatars/classic/portrait.png
```

Then run `pnpm avatars:sync` and `pnpm build`. That image immediately replaces the vector Classic Maa and is reused for every message.

### Full expression family

1. Generate and approve `public/avatars/classic/caring.png` using the locked prompt in [`docs/avatar-art-guide.md`](docs/avatar-art-guide.md).
2. Use it as the family/style reference for the other nine mothers.
3. Use each approved mother as the identity reference for her seven additional expressions.
4. Export all eight transparent PNGs into `public/avatars/<appearance-id>/`.
5. Run `pnpm avatars:sync` and then `pnpm build`.

The renderer chooses:

```text
6×4 message mood sheet → individual expression PNG → 4×2 atlas PNG → one static portrait PNG → built-in SVG prototype
```

Open `http://127.0.0.1:1420/avatar-preview.html` while `pnpm dev` is running to review all ten designs side by side. This preview page is not included in the packaged application.

## Architecture

```text
Rust backend
  ├─ triggers.rs   battery, idle, clock, birthday, intervals, custom reminders
  ├─ overlay.rs    monitor selection, top-edge placement, macOS window level
  ├─ tray.rs       menu bar / notification-area menu
  ├─ settings.rs   typed settings mirror used by the trigger thread
  └─ commands.rs   narrow frontend ↔ OS bridge

TypeScript frontend
  ├─ overlay.ts    visible-state machine, copy lookup, fallback notification
  ├─ settings.ts   settings UI and avatar picker
  ├─ character.ts  mood sheet → PNG frame → atlas → portrait → SVG pipeline
  ├─ store.ts      local persistence and backend synchronization
  └─ data/         language packs, reminders, appearances, generated asset map
```

The boundary is intentional:

- **Rust decides when** a reminder is due and emits a stable reminder ID.
- **TypeScript decides what she says and how she looks.**

Adding a language does not touch the OS code. Replacing avatar artwork does not touch reminder scheduling.

## Privacy

The app stores settings, birthday, and custom reminder text in its local application-support directory. It does not send them anywhere. Battery and idle state are evaluated in-process. System notifications are requested only as a fallback if the native overlay cannot be shown.

## Mobile later

Tauri 2 provides iOS and Android project generation, but mobile should not copy a desktop notch overlay. The reusable pieces are the language packs, reminder IDs, settings model, avatar assets, and most UI. Mobile needs its own delivery layer—local notifications, widgets, live activities where available, and mobile lifecycle scheduling.

Do not initialize mobile targets until the desktop behavior and final character identity are approved; generated platform projects add substantial SDK/build-system noise.

## Language review

The language packs are product-ready structurally, but romanization is social and regional rather than purely grammatical. Before a public release, have native speakers review every pack—especially Odia and Assamese—for natural phrasing, age, and tone.

## Source licensing

“Free” currently means the application has no purchase or subscription. No open-source license has been selected yet. Add a license before publishing the source repository so reuse rights are explicit.

---

Platform prerequisites above were summarized from the [official Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/). Content was rephrased for compliance with licensing restrictions.
