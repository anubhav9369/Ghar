# Platform build and release guide

Ghar shares one Tauri/TypeScript codebase across macOS and Windows, but native installers must be built and smoke-tested on their target operating system. Mobile is a later delivery layer over the reusable content and character system—not a literal desktop-overlay port.

## 1. Reproducible toolchain

JavaScript and Rust direct dependencies are pinned in `package.json`, `pnpm-lock.yaml`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock`.

Recommended development baseline:

| Tool | Baseline |
|---|---|
| Node.js | 20.20 or newer compatible LTS |
| pnpm | 10.33 |
| Rust | stable, installed through rustup |
| macOS | 10.15+ deployment target |
| Windows | Windows 10 or 11 for product support |

After cloning:

```sh
pnpm install --frozen-lockfile
cargo fetch --locked --manifest-path src-tauri/Cargo.toml
```

Use `--frozen-lockfile` and `--locked` in CI so a package registry update cannot silently alter a release.

## 2. macOS development

Install Xcode Command Line Tools:

```sh
xcode-select --install
```

Full Xcode is not required for the desktop debug app. It is required later for iOS, and useful for certificate/profile management.

Run:

```sh
pnpm install
pnpm app
```

Ghar declares itself an accessory application, so it does not appear in the Dock. Use its menu-bar item to open Settings or quit.

### macOS window behavior

The overlay is not a normal app window:

- it is transparent and borderless;
- it joins all Spaces and can accompany fullscreen Spaces;
- it is ordered at `NSStatusWindowLevel + 1` without activating Ghar;
- it is positioned at physical display top-centre;
- it is interactive only while visible and click-through while hidden.

Do not replace the AppKit ordering in `src-tauri/src/overlay.rs` with a generic `always_on_top` call on macOS. Tauri's generic update can reset the native level and clamp the window below the menu bar.

### macOS local package

```sh
pnpm app:build
```

Expected outputs:

```text
src-tauri/target/release/bundle/macos/Ghar.app
src-tauri/target/release/bundle/dmg/*.dmg
```

An Apple Silicon machine produces an arm64 build by default. The checked-in
configuration uses the ad-hoc signing identity `-`, so local builds have a valid
resource seal even without an Apple Developer certificate. It does **not** make
the publisher trusted by Gatekeeper on somebody else's Mac.

For one universal app:

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm tauri build --target universal-apple-darwin
```

### macOS public distribution

For a build shared beyond your own Mac:

1. join the Apple Developer Program;
2. create a Developer ID Application certificate;
3. replace the local `"signingIdentity": "-"` setting with secure Developer ID signing configuration (prefer environment/CI secrets rather than committing identity material);
4. notarize the app/DMG with Apple;
5. staple and validate the notarization result;
6. test the downloaded DMG on a different Mac with Gatekeeper enabled.

The app can remain free. Apple signing/notarization is about executable trust, not payment.

Never commit `.p12` files, certificate passwords, App Store Connect private keys, or notarization credentials. Put them in the local keychain or encrypted CI secrets.

## 3. Windows development

Build Windows installers on Windows. Cross-compiling WebView2/MSVC bundles from macOS is not the supported release path.

Install:

1. Node.js and pnpm;
2. Rust using the default `stable-x86_64-pc-windows-msvc` toolchain;
3. Microsoft C++ Build Tools with **Desktop development with C++**;
4. Microsoft Edge WebView2 Runtime;
5. the Windows VBSCRIPT optional feature if MSI creation fails around `light.exe`.

PowerShell:

```powershell
pnpm install --frozen-lockfile
cargo fetch --locked --manifest-path src-tauri/Cargo.toml
pnpm app
```

### Windows local installers

```powershell
pnpm app:build
```

Expected outputs:

```text
src-tauri\target\release\bundle\nsis\*.exe
src-tauri\target\release\bundle\msi\*.msi
```

The NSIS installer is generally the simplest user download. Keep MSI for managed/enterprise deployment if needed.

### Windows public distribution

Unsigned installers run, but Windows SmartScreen may show a prominent warning. For public release:

1. obtain a trusted code-signing certificate;
2. keep its private key/password in a secure signing machine or CI secret store;
3. configure Tauri's Windows signing command/digest settings;
4. sign the application binary and installer;
5. verify the signature from file Properties and on a clean Windows VM;
6. test install, launch-at-login, tray behavior, overlay placement, uninstall, and upgrade.

Signing does not make the application paid. It proves publisher identity and protects package integrity.

## 4. Required validation before a release

Run on both host operating systems:

```sh
pnpm avatars:sync
pnpm build
cargo check --locked --manifest-path src-tauri/Cargo.toml
pnpm app:build
```

Then manually verify:

- first launch shows one greeting and creates local settings;
- the overlay is centred on the display under the pointer;
- a second monitor with different scaling does not offset or resize it;
- fullscreen apps do not permanently strand the overlay on another Space;
- dismiss works and focus remains in the active application;
- low-battery fires once per discharge cycle;
- charger-connected fires only on the transition;
- idle and quiet-hour suppression work;
- birthday matches month/day and never sends the stored date in an event;
- custom reminders preserve user text as text, never HTML;
- pause state agrees between Settings and the tray;
- launch at login can be enabled and disabled;
- app exits only from Quit, not when Settings closes;
- every installed production avatar passes `pnpm avatars:sync` and renders all eight expressions;
- uninstall removes the application and startup registration cleanly.

## 5. CI release matrix (recommended later)

Use separate native jobs rather than cross-compiling:

| Job | Runner | Produces |
|---|---|---|
| macOS arm64/universal | current macOS runner | `.app`, `.dmg` |
| Windows x64 | current Windows runner | NSIS `.exe`, optional `.msi` |

Each job should install the pinned pnpm version, use the checked-in lockfiles, run frontend/Rust checks, build native bundles, sign from encrypted secrets, and upload checksums alongside artifacts.

Do not enable an automated public release until signing and clean-machine smoke tests exist.

## 6. Mobile migration

Tauri 2 can generate projects with:

```sh
pnpm tauri android init
pnpm tauri ios init
```

Do this on a branch after desktop UX and final avatar identity are approved.

### Reusable without redesign

- `src/data/languages.ts`
- reminder IDs and English meanings
- `src/data/appearances.ts`
- production avatar PNGs and expression order
- most of `src/store.ts`'s settings shape
- settings controls and privacy language

### Must become a mobile adapter

| Desktop concept | Mobile equivalent |
|---|---|
| top-edge always-on-top overlay | local notification, widget, Live Activity where appropriate |
| tray/menu-bar controls | normal settings/navigation screen |
| 30-second permanent Rust thread | OS-approved background scheduling |
| desktop battery crate | native mobile battery API, only if product-justified |
| keyboard/mouse idle detection | app lifecycle / device-usage-safe behavior |
| launch at login | normal application lifecycle |

Do not attempt to keep a permanent invisible process alive on iOS or Android; both operating systems will suspend it. Schedule locally through platform APIs and treat delivery as best-effort.

### iOS prerequisites

- a Mac with full Xcode launched once to finish setup;
- Apple iOS Rust targets;
- CocoaPods if required by the generated project/plugins;
- an Apple Developer account for device and public distribution.

The current development Mac has Command Line Tools but not full Xcode, so desktop builds work now; install full Xcode before initializing iOS.

### Android prerequisites

- Android Studio;
- JDK and `JAVA_HOME`;
- Android SDK Platform, Platform-Tools, Build-Tools, Command-line Tools;
- NDK side-by-side and configured `ANDROID_HOME`/`NDK_HOME`;
- Android Rust targets through rustup.

Before mobile compilation, move `starship-battery`, `user-idle`, tray, autostart, and desktop-window code behind desktop target adapters. Only autostart is currently target-gated; mobile initialization is intentionally deferred.

## 7. Release metadata still needed

Before publishing publicly, decide and add:

- final app/product name and reverse-domain identifier;
- project website and privacy page;
- open-source license, if source will be public;
- support/contact address;
- signing identities and secure CI secret ownership;
- versioning/changelog policy;
- update channel (Tauri updater or normal download page);
- native-speaker approval for all language packs;
- final licensed 3D avatar assets.

---

System dependency details were summarized from the [official Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) and installer guidance. Content was rephrased for compliance with licensing restrictions.
