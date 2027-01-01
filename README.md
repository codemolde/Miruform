# [Miruform](https://github.com/codemolde/Miruform)
Available at itch.io for download [https://codemolde.itch.io/miruform](https://codemolde.itch.io/miruform)

<img src="assets/icon.png" alt="Miruform Logo" width="160" />

> **A focused, local-first reference studio and gesture trainer designed for fine artists, animators, and illustrators.**

Miruform combines a high-speed observational reference viewer with intelligent spaced repetition (SM-2 variant), timed gesture drills, tactile memory flash recalls, and observational critique filters—running 100% locally on your machine with a strict 0.0% idle GPU footprint.

![Miruform Main Menu — Visual Library & Deck Dashboard](screenshot/main_menu.png)

---

## Key Features

### 1. Observational Reference Study & Spaced Repetition (SRS)
- **Anki-Style SM-2 Scheduling for Art**: Cards resurface right as visual memories begin to decay.
- **Difficulty Grading**: Rate studies as *Again (1)*, *Hard (2)*, *Good (3)*, or *Easy (4)* with mathematical mean-reversion easing to prevent ease drift.
- **Backlog Reflow & Leech Tags**: Never get overwhelmed after taking time off; overdue cards re-stagger automatically, and challenging references receive `#leech` tags for focused drilling.

![Deck Study Hub — SRS Queue, Practice Timer & Focus Filters](screenshot/deck_main_menu.png)

![Review Activity Heatmap — Daily Sketching Consistency & Streaks](screenshot/heatmap.png)

### 2. Timed Gesture & Observational Drills
- **Precision Gesture Sessions**: Configurable 30s, 60s, 2m, 5m, or custom interval timers.
- **Audible Metronome & Tones**: Low-latency synthesized Web Audio tactile feedback for start, halfway, and time-up intervals.
- **Flash & Recall (Memory Drill)**: Observe a reference for 10–30s, veil the screen into Munsell neutral blackout or heavy blur, execute a blind memory sketch, then reveal for self-critique.

![Observational Practice Stage — Distraction-Free Reference Canvas](screenshot/canvas_main.png)

### 3. Atelier Optical Filters & Critique Tools
- **Value Check (Grayscale)**: Strip hue distractions to verify big value masses and hierarchy.
- **Notan Mode (2-Tone)**: Instant black-and-white thresholding for graphic readability and silhouette strength.
- **Posterize (3–4 Steps)**: Reduce complex shading to clear light, halftone, and shadow shapes.
- **Squint Blur**: Optical softening of high-frequency detail to evaluate big form masses.
- **Proportion Grid**: 3×3 (Rule of Thirds), 4×4 (Quarters), 8×8 (Fine measure), and Diagonals.
- **Plumb Lines & Angles**: Shift-drag directly on the image to measure vertical falloffs and tilt angles.
- **Onion-Skin Sketch Critique**: Drag & drop or paste (`Cmd+V`) your drawing attempt over the photo with Difference blending.

![Atelier Tools & Critique Panel — Tonal Filters, Overlay & SRS Grading](screenshot/canvas_tools_rating.png)

### 4. Interactive Reference Board & Slideshow
- **Infinite Reference Canvas**: Group, filter by tag, and search reference photos across folders.
- **Zero SRS Contamination**: Freely explore and study images on the board without altering card review schedules.
- **Fullscreen Slideshow**: Continuous background reference flow with customizable dwell times and instant pause/resume.

![Reference Board — Searchable Multi-Tag Reference Grid](screenshot/refernce_board.png)

### 5. Native Desktop Studio Integration (Electron)
- **Always-on-Top Floating Mode**: Compact reference window floats unobtrusively beside Photoshop, Clip Studio Paint, Krita, Blender, or ZBrush.
- **Click-Through Ghost Mode (`CmdOrCtrl+Shift+G`)**: Translucent reference floating directly above your digital drawing canvas without blocking cursor pen strokes.
- **Picture-in-Picture Support**: W3C Document PiP (Chromium) and Video Canvas Streamer (Safari) fallback for browser sessions.

![Always-on-Top Floating PiP Window over Krita](screenshot/floating_pip.png)

![Click-Through Ghost Mode Active Over Drawing Canvas](screenshot/float_pip_clickthrough.png)

---

## Core Philosophy

- **100% Local-First**: Your image libraries, references, decks, and practice history stay entirely on your disk.
- **Zero Cloud & Zero Accounts**: No logins, no tracking, no subscription servers, no phone-home telemetry.
- **Zero AI Scraping**: Your private drawings and reference collections are never uploaded, analyzed, or shared.
- **0.0% Idle Footprint**: Engineered with pure Munsell neutral dark tones (`#121212`, `#1A1A1A`, `#D97706`), zero continuous CSS animations, and instant sleep when idle so creative drawing software gets 100% of your GPU and CPU.

---

## Source-Available & Free Core

Miruform is **source-available and free for personal use**. All core learning tools, spaced repetition algorithms, gesture timers, critique filters, and reference boards are permanently free, fully unlocked, and without limits.

### Building & Running from Source

Clone the repository and install dependencies:

```bash
# Install dependencies
npm install

# Start local server (browser mode at http://localhost:50860)
npm start

# Launch native desktop application (Electron mode)
npm run electron

# Run automated test suite
npm test
```

### macOS Beta Releases & Gatekeeper Setup

Pre-built macOS beta releases use **ad-hoc signing** (no paid Apple Developer certificate). Because ad-hoc builds are not notarized through Apple servers, macOS Gatekeeper blocks the application on first launch.

#### Installing the App
1. Open the downloaded `.dmg` and drag **Miruform** into your `/Applications` folder.
2. Double-click the app to open it. macOS will display a warning: *"Miruform cannot be opened because the developer cannot be verified"*.
3. Open **System Settings** → **Privacy & Security**, scroll down to the Security section, and click **Open Anyway**. *(On older macOS versions, right-click the app in Applications and select **Open**).*
4. Alternatively, remove the quarantine attribute directly in Terminal:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Miruform.app"
   ```

#### Verifying Download Integrity (SHA-256)
Ad-hoc signing ensures the bundle has not been altered after building, but does not verify developer identity. Verify your download against the published SHA-256 checksum:
```bash
shasum -a 256 dist/*.dmg
```

#### Important Limits for Beta Testers
- **Updates**: macOS treats each newly downloaded build as an unknown app; you may need to repeat step 3 after installing updates.
- **Auto-Updates**: Because ad-hoc binaries cannot be notarized, Electron's auto-updater is disabled. Update by downloading the new `.dmg` release manually.
- **Security**: The app is unnotarized by Apple. Do not assume it is verified just because it has an ad-hoc signature—always verify the published SHA-256 checksum.

### Windows Installation & SmartScreen Setup

Windows beta releases are provided as an NSIS installer (`Miruform Setup <version>.exe`) and a standalone portable executable (`Miruform <version>.exe`).

Because pre-built beta releases are unsigned, **Microsoft Defender SmartScreen** will flag the application on first launch.

#### Installing & Running on Windows
1. Download either the installer setup (`.exe`) or the portable executable (`.exe`).
2. Double-click the downloaded file.
3. When Windows SmartScreen displays *"Windows protected your PC — Microsoft Defender SmartScreen prevented an unrecognized app from starting"*:
   - Click **More info**.
   - Click **Run anyway**.
4. **Installer version**: Follow the setup prompts to install **Miruform** to your system with Start Menu and Desktop shortcuts.
5. **Portable version**: Move the `.exe` to any folder of your choice and launch directly without installation.

#### Verifying Download Integrity (SHA-256)
Verify the file checksum against published release hashes using PowerShell or Command Prompt:

```powershell
# PowerShell
Get-FileHash -Algorithm SHA256 "Miruform Setup 0.9.1.exe"
```

```cmd
:: Command Prompt
certutil -hashfile "Miruform Setup 0.9.1.exe" SHA256
```

### Building Desktop Packages (macOS & Windows)
To package the desktop applications locally from source:

```bash
# Build macOS DMG (arm64 & x64, ad-hoc signed)
npm run dist:mac

# Verify ad-hoc signature on generated macOS bundle
codesign -dv --verbose=4 "dist/mac-arm64/Miruform.app"

# Verify Gatekeeper rejection (expected for ad-hoc signing)
spctl --assess --type execute -v "dist/mac-arm64/Miruform.app"

# Build Windows installer and portable executables
npm run dist:win
```

### Add-ons & Extension Ecosystem

Miruform includes a built-in **Add-ons** manager in the top bar for installing, hot-reloading, enabling/disabling, and removing local add-ons (from a folder containing `manifest.json` or a `.zip` package). Add-ons are stored under:
```
userdata/extensions/<extension-name>/
```

- **Frontend (`clientEntry`)**: Add toolbar buttons (optionally inside the `tonal`, `critique`, or `canvas` dock categories), modal panels, custom **deck mode tabs** alongside *Study (SRS)* and *Reference Board* (`registerDeckTab`), custom **stage modes** with a built-in floating switcher pill (`registerStageMode`), deduplicated shortcuts, persisted per-add-on settings, and lifecycle hooks (`onDeckOpen`, `onSessionStart`, `onCardChange`, `onRate`, `onSessionEnd`, `onUnload`). Scripts load from same-origin routes under Content Security Policy (`script-src 'self'`).
- **Backend (`serverEntry`)**: Mount `GET`, `POST`, `PUT`, `PATCH`, and `DELETE` routes strictly under `/api/ext/<id>/*` (guarded by the Origin Gate and Host Header middleware), read/write persisted settings, and register revocable read-only image folders via `registerAllowedFolder`.
- **Desktop (`mainEntry`)**: Register native menu items under **Add-ons** and scoped Electron IPC handlers (`ext:<id>:<channel>`) callable from the renderer via `api.invokeMain(...)`.

> **Trusted add-ons only:** Installed add-ons run directly in the studio process with full local privileges—only install code you wrote or trust.

See [docs/ADDONS_API.md](docs/ADDONS_API.md) for the full developer guide, [examples/addon-template](examples/addon-template) for a starter template, and [examples/chromatic-value-filter](examples/chromatic-value-filter) for a sample optical filter add-on.

---

## License & Legal

Miruform is **source-available** software licensed under the [PolyForm Shield License 1.0.0](LICENSE).

### Plain-English Summary (Not Part of the License)

> [!NOTE]
> **Plain-English Summary (Not Part of the License)**:
> - **Permitted**: You are welcome to view, download, compile, modify, and run this software for your personal reference, educational studies, and artistic work. You can also build private extensions and customize it for your workflow.
> - **Noncompete Restriction**: You may not use this software, or works based upon it, to build or distribute a competing product or service (such as commercial redistributions, paid forks, or hosted cloud services competing with the software or licensor).
>
> *For the complete, legally binding terms, see the official license text in [LICENSE](LICENSE).*

- **Third-Party Attributions**: See [NOTICE](NOTICE) for third-party licenses and credits.
- **Contributing**: Please review [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines and our Contributor License Agreement.
