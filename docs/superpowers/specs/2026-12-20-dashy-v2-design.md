# Dashy v2: New Home, fixes and new features — Design

Date: 2026-12-20. Builds on `2026-12-17-laptop-dashboard-design.md` (architecture, protocol, pairing) and `2026-12-17-ui-ux-design.md` (glass look). Where this document disagrees with those, this one wins.

Mockups the owner approved (A + C): `docs/superpowers/specs/2026-12-20-dashy-v2-home-mockup.html` (open in a browser; the buttons at the top switch backgrounds).

## Intent and why
Dashy works, but on the owner's Android phone it doesn't feel finished. The bottom menu is partly covered by Android's own buttons. Spacing and alignment are uneven, so it's not always obvious where to press. Lists drag the whole page when you scroll them. Photos copied on the laptop never reach the phone. The owner wants it smoother and more polished, organised around a home screen of glass cards over a background they can personalise, including their own photo. They also want it to grow into a fuller laptop companion: a task manager, an app launcher, touchpad, files, presentations, alerts and a widget.

Success: on the owner's phone nothing is covered, every screen has the same rhythm and obvious press targets, buttons respond with clear animations, the clipboard works both ways for text and pictures, and each new feature works on their laptop.

## Goals
1. **New Home (approved mockup A + C):** a launcher of glass cards for every section, Quick Actions for laptop apps, a dock, and theme or custom-photo backgrounds.
2. **Fix the Android layout:** nothing covered by system bars, on gesture and 3-button navigation.
3. **One consistent layout system:** spacing, alignment, 48 px minimum press targets, one primary button per screen.
4. **Motion:** press, toggle, hold, page, list and loading animations, all off under "reduce motion".
5. **Scrolling lists never move the page** behind them.
6. **Clipboard pictures from laptop to phone work** as well as the other direction.
7. **Better pairing and YouTube sign-in flows** with live status, and a **choice of browser** for YouTube.
8. **New features:** Tasks (task manager), Apps + Quick Actions, per-app volume, keep awake + power mode, wake the laptop, touchpad + keyboard, presentation remote, screen peek, send files, alerts (also when the app is closed), history, Android home-screen widget.

## Non-goals
- iOS, macOS or Linux laptops, remote access outside the home Wi‑Fi, several laptops at once (unchanged from v1).
- YouTube in Firefox (see Constraints).
- A Play Store release.

The v1 non-goals "trackpad/keyboard mode", "file browser" and "home-screen widgets" are now goals (touchpad, send files, widget). "File browser" stays out: send files means sending chosen files, not browsing the laptop's disk.

## Anti-goals (failure even if it technically works)
- Ending an important process by accident: End task always needs a 1-second hold, and Windows system processes and Dashy itself can't be ended.
- Busy animation: motion must be quick (≤ 300 ms for presses and toggles, ≤ 400 ms for page changes) and never block input.
- A background photo that makes text unreadable.
- A background service that drains the battery or makes the phone hot.
- Anything that lets someone else on the Wi‑Fi control the laptop: every new command goes through the existing token check, and so does every new connection (file transfer, background service).
- A feature that silently breaks the rest: a slow laptop call must never stall volume, music or the clipboard (the photo bug below is exactly this).

## Constraints
- **Stack stays:** Angular 22 (standalone, signals, zoneless as today) + Capacitor 9 for Android, Node + TypeScript agent with one long-lived PowerShell helper (`agent/src/worker.ts`, 5 s per request). Tests: vitest on both sides, fakes for Windows.
- **The owner tests on a real Windows laptop and Android phone.** This container can't run Windows or Android, so Windows- and Android-only code must be built test-first against fakes and checked on the device. Each phase ships as a GitHub pre-release (see Decisions).
- **Android 16 (target SDK 36)** draws apps edge to edge, under the status and navigation bars.
- **YouTube remote uses Chrome's remote-debugging interface** (`agent/src/cdp.ts`, `chrome.ts`). Only Chromium browsers support it: Chrome, Edge, Brave, Opera and Vivaldi. Firefox can't be offered. Each browser gets its own Dashy profile folder (as Chrome does today), so the owner signs in to Google once per browser.
- **Wake the laptop** needs Wake-on-LAN support in the laptop's network card and BIOS. Many laptops only wake over Ethernet, not Wi‑Fi. The app must say so plainly when it doesn't work.
- **The Android widget** refreshes about every 30 minutes on its own, and more often only while the background service runs.
- **Alerts when the app is closed** need a native Android foreground service with a permanent notification. The owner accepted this.
- **Messages:** 4 KB before login and 16 MB after (`agent/src/server.ts`). Large transfers (files, full-size pictures) must not go through one giant message.

## Approaches considered (structure of the phone app)
1. **Keep one screen that swaps sections** (today's `app.html` with a `tab` signal). Least rework, but 13 sections in one file, Back button wired by hand, card-zoom animation hand-built. Rejected.
2. **One page per section with Angular's router — chosen by the owner.** Each section is its own lazily loaded page with its own address. Android Back and swipe-back follow the router history. The card-to-page zoom uses Angular's view-transition support (`withViewTransitions`). New phases add pages without touching others.
3. **Ionic UI kit.** Ready-made pages, sheets and gestures, but its own look fights the glass design, and it's a large new dependency. Rejected.

Native-side calls (the builder's, stated to the owner, not objected to): system-bar sizes are read natively and passed to the page as CSS variables; alerts and the widget come from one small native Android foreground service (Java, like `MainActivity`); the custom photo is resized and stored on the phone, and accent colours are sampled from it with a canvas, with no extra library.

## Decisions the owner made
- Home = **mockup A** (stats strip, Quick Actions, "Everything" grid, dock) with **mockup C**'s background picker, including **a custom photo from the phone**.
- **End task** is allowed behind a 1-second hold; system processes are protected.
- **All ten new features** are in, plus **choosing the browser** for YouTube.
- **Alerts must work when the app is closed** (permanent notification accepted).
- Delivery order: the five phases below, each its own PR + test build.
- **Test builds are pre-releases** (owner accepted the builder's pick): each phase is published by `release.yml` as a GitHub pre-release (e.g. `v0.5.0-beta.1`), signed with the owner's release key so it installs over the current app and keeps all data, with the laptop zip included. `release.yml` gains a "pre-release" option (`gh release create --prerelease`), so the README's `releases/latest` links keep pointing at the last stable version. The debug-key workflow (`debug-apk.yml`) stays for quick checks that don't need to keep data.
- **Keep awake** (owner accepted the builder's pick): blocks idle sleep, with an extra "Keep screen on" switch. Closing the lid is out of scope: Windows doesn't let an app block it, and changing the power plan is too risky.

## The design

### Phase 1: New look

**Pages and navigation**
- Routes: `/home` (default), `/stats` (today's dashboard), `/media`, `/youtube`, `/clipboard`, `/controls` (volume, brightness, power, graphics), `/settings` (appearance, pairing, dock, alerts later). Later phases add `/tasks`, `/apps`, `/touchpad`, `/files`, `/present`, `/peek`, `/history`. Unpaired, every route redirects to `/pair`.
- Existing tab components (`player.ts`, `youtube-tab.ts`, `clipboard-tab.ts`) become pages with no behaviour change. The dashboard markup in `app.html` moves to the Stats page; the controls markup moves to the Controls page.
- The one `Connection` instance becomes an injectable service shared by every page, so leaving a page never drops the socket or loses history.
- Android Back: router back. On `/home`, Back leaves the app, as Android expects. Uses `@capacitor/app` (new dependency) for the back event.
- **Card zoom:** opening a section from a Home card morphs that card into the page (view transition with a shared name on the card and the page header). Back reverses it. Opening from the dock uses a plain cross-fade plus an 8 px slide in the direction of travel.

**Home (mockup A)**
- Header: "Dashy" and the Online pill (as today, with battery).
- **Stats strip:** one glass card with CPU, GPU and temperature, each with a small meter. Tapping it opens Stats.
- **Quick Actions:** up to 8 laptop-app buttons, 5 per row, with an **Add** button. In Phase 1 the row exists, but adding apps arrives with Apps in Phase 3; until then it shows one "Add apps (coming soon)" placeholder, not a broken button. **Edit** mode wiggles the icons, shows ✕, and supports drag to reorder (the order is saved on the phone).
- **Everything grid:** 4 columns of square glass cards, one per section, with a badge where useful (e.g. new clipboard items since last visit). Cards for features of later phases are not shown until those phases ship.
- *(Builder's call, differs from the mockup.)* The mockup's "Power" card is the **Controls** card: one Controls page holds volume, brightness, lock/sleep/shut down, graphics reset, and later per-app volume, Keep awake and power mode. There is no separate Power page. Appearance lives in **Settings**, not Controls.
- **Dock:** 5 slots: Home plus 4 sections. The default is Media, YouTube, Clipboard, Controls *(builder's call)*. The owner picks the 4 in Settings. The active slot has a highlight pill that slides between slots.

**Backgrounds (mockup C)**
- Settings → Appearance opens a bottom sheet: the four existing themes (Sand, Aqua, Violet, Frost), each with its matching background wash (as today), plus **+** to pick a photo.
- **Custom photo:** picked with the file input, resized to at most 1600 px on the long side, saved as JPEG in IndexedDB (localStorage is too small). Shown full-screen behind everything, fixed, `object-fit: cover`.
- **Readability:** two sliders, "Blur behind cards" (controls the glass blur, 8–40 px) and "Darken photo" (a dark overlay, 0–60%, default 30%). With a photo, text switches to the light variant, and all glass text gets a subtle shadow.
- **Accent colours from the photo:** sample the resized photo on a canvas, pick the most saturated common colours, and run them through a contrast check against the text colour. If they fail, fall back to the base theme's accents. The user can keep the photo's colours or choose a theme's accents instead.
- All glass surfaces stay translucent, so the background shows through, as in the mockup.

**Android system bars**
- `MainActivity` reads the real insets (status bar, navigation bar, display cutout) with `WindowInsetsCompat` and passes them to the WebView as CSS variables `--sat`, `--sab`, `--sal`, `--sar`, updated on change (rotation, switching navigation mode). The builder may use a Capacitor 9 system-bars feature instead if it does the same; verify on the device.
- Every place that uses `env(safe-area-inset-*)` today (`styles.scss` tab bar and toast, `app.scss` header, page and pair screen, `player.ts` height) uses `max(env(...), var(--sa*))` instead.
- The status bar icons switch between light and dark to match the theme or photo.

**Layout system**
- Spacing scale stays (4, 8, 12, 16, 24, 32 px). Page side margins 16, card padding 16, gap between cards 12, between grid cards 10.
- Every tappable element is at least 48 × 48 px (today the ✕ buttons are 36 px and the small buttons 42 px).
- Section titles, hints and card edges share one left line.
- One primary (filled) button per screen; everything else is ghost style.
- Rows of buttons divide space evenly (no stray half-width buttons such as today's "Mute laptop").
- These rules go into shared styles (`styles.scss`) so pages don't each re-declare card styles (today `clipboard-tab.ts` and `youtube-tab.ts` copy the glass recipe).

**Motion**
- Press: scale to 0.96 (cards 0.93, their icon grows to 1.12), spring back on release (~180 ms), with the existing ripple (`ripple.ts`).
- Toggles (mute, shuffle, repeat, switches): icon morph and colour fade, ~200 ms.
- Hold buttons (`hold-button.ts`): the existing fill, plus a short vibration when the hold completes (Capacitor Haptics, new dependency).
- Lists: new items slide in (8 px, fade), removed items collapse their height.
- Loading: skeleton shimmer cards instead of "Connecting to your laptop…".
- Every animation is disabled under `prefers-reduced-motion` (the pattern already used across the app).

**Scrolling**
- One shared scroll-area style: bounded height, `overscroll-behavior: contain`, soft fade at the top and bottom edges when there is more to scroll. Applies to: top apps (Stats), Up next, search results and playlist (YouTube), clipboard history, and later Tasks, Apps and Files.
- While any bottom sheet is open, the page behind it can't scroll.

### Phase 2: Fixes

**Clipboard pictures, laptop → phone ("nothing shows up")**
- Likely cause, to confirm with a test first: `clipGet` (`agent/src/winScript.ts`) turns the picture into a full-size PNG, base64-encodes it, and passes it through PowerShell's `ConvertTo-Json`, which is very slow on multi-megabyte strings. A screenshot takes more than the helper's 5 s, the call fails, and `poll()` (`agent/src/clipboard.ts`) keeps `lastSeq` unchanged, so it retries the same picture every second, never succeeding and keeping the shared helper busy.
- Fix:
  - The helper saves the picture to a temp file (PNG) and returns only its path, never the bytes through JSON.
  - The agent makes a **preview** (JPEG, long side ≤ 1024 px) for the list, and keeps the full picture on disk.
  - The phone gets previews in `clipList`/`clipAdd`. The full picture is fetched only on **Copy to phone** or **Save**, with a new command `clip.get {id}`, sent in chunks (see the transfer design in Phase 4; Phase 2 may use a simple version for pictures up to 16 MB).
  - A picture that keeps failing is given up on after 3 tries and logged, instead of retrying forever.
- Clipboard history on connect sends previews only, so reconnecting never moves tens of megabytes.

**Pairing flow**
- Phone: a three-step screen with a progress bar: 1. "Start Dashy on your laptop", 2. Scan (or paste the code), 3. live status *Laptop found → Connecting → Connected ✓*, then Home.
- Specific failure messages with a fix each: laptop not reachable (different Wi‑Fi, or firewall: "On the laptop, allow Dashy on private networks"), wrong or old code ("Scan the QR code again; the laptop's code changed"), laptop's address changed.
- Laptop pairing page (`agent/src/pairingPage.ts`): updates live, *Waiting for your phone… → Phone connected ✓ (you can close this tab)*. The page polls a loopback-only status endpoint.
- Settings → Pairing: laptop name, address, Re-pair, Unpair (moved off the dashboard).

**YouTube sign-in**
- A step card on the phone: 1. "Sign-in page opened on your laptop", 2. "Finish signing in there" (spinner), 3. "Signed in as *name* ✓" with the account picture. The agent watches the browser and pushes the result as soon as sign-in completes (a new server message), instead of the phone polling every few seconds.
- **Choose the browser:** the agent lists the installed supported browsers (Chrome, Edge, Brave, Opera, Vivaldi) with `yt.browsers`. YouTube settings lets the owner pick one (`yt.setBrowser`), saved in the agent's `config.json`. Changing browsers closes the Dashy window of the old one and needs a fresh sign-in (said on screen). Firefox isn't listed; the settings screen says why in one line.

### Phase 3: Laptop control
- **Tasks:** running apps grouped by name ("Chrome · 14 processes"), with icon, CPU % and memory, sorted by CPU or memory, with search. Refreshes every 2 s only while the page is open. Actions: **Bring to front**, and **End task** (1-second hold). System processes, services in session 0, and Dashy itself are not endable. Commands: `tasks.list`, `tasks.focus`, `tasks.end`.
- **Apps + Quick Actions:** the agent scans Start menu shortcuts and Store apps (names and icons, cached on the agent). The Apps page is a searchable grid; tap to open the app on the laptop, long-press to add to Quick Actions. Quick Actions are saved on the phone. Commands: `apps.list`, `apps.open`.
- **Per-app volume:** a slider and mute per app that is making sound, like the Windows volume mixer, on the Controls page. Commands: `mixer.list`, `mixer.set`, `mixer.mute`.
- **Keep awake + power mode:** a "Keep awake" switch (stops idle sleep while on, with optional "for 1 h / 2 h / until I turn it off") and a "Keep screen on" switch under it. The agent holds a Windows execution-state request (`SetThreadExecutionState` with system-required, plus display-required for the screen switch) and releases it when switched off, when the timer ends or when Dashy closes, so nothing is left changed. The help text says closing the lid still sleeps the laptop. Plus and a power mode picker (Best power efficiency, Balanced, Best performance). Commands: `power.keepAwake`, `power.mode`.
- **Wake the laptop:** the agent reports its network card's MAC address after pairing, and the phone stores it. When the laptop is unreachable, the offline notice offers **Wake laptop**, which sends a magic packet from the phone (broadcast on the LAN). If the laptop doesn't come back within about 60 s, say that this laptop may not support waking over Wi‑Fi, and link to the help text.

### Phase 4: Phone as remote
- **Touchpad + keyboard:** a full-screen touchpad page: one finger moves, tap clicks, two-finger tap right-clicks, two-finger drag scrolls, plus left and right buttons. A keyboard button opens the phone keyboard and sends typed text and special keys (Enter, Backspace, arrows, Esc). Movement is batched (about 60 updates a second at most) and goes through a fast path on the agent, not the 5 s request/reply helper, so the pointer feels instant.
- **Presentation remote:** big Previous/Next buttons, a timer, and black screen; works with PowerPoint and Google Slides via keyboard keys. Volume buttons on the phone also move slides while the page is open, if Capacitor allows it.
- **Screen peek:** tap to get a screenshot of the laptop's screen (JPEG, sized to the phone), pinch to zoom, save or share.
- **Send files:** choose files on the phone to send to the laptop's Downloads\Dashy folder, or send a file from the laptop (drag onto the pairing page or a "Send to phone" right-click entry, the builder's call) to the phone. Transfers are chunked with progress, can be cancelled, and survive a short reconnect. The same chunked transfer carries full-size clipboard pictures.

### Phase 5: Beyond the app
- **Background service:** a native Android foreground service, started when the owner turns on alerts. It keeps its own WebSocket to the agent (same token), with a permanent low-priority notification ("Dashy is watching your laptop"). It reconnects slowly when the laptop is away to save battery.
- **Alerts:** laptop too hot (CPU or GPU over a chosen temperature for 30 s), battery low (chosen %), charging finished, laptop going to sleep or shutting down. Each can be turned on or off with its threshold in Settings → Alerts. No repeat for the same alert within 10 minutes.
- **History:** the agent keeps the last 24 h of stats (one point a minute, in memory, plus a small file so a restart doesn't lose it). The History page shows CPU, GPU, temperature and memory graphs for 1 h / 6 h / 24 h, and the top app at each spike. Command: `history.get`.
- **Widget:** a native Android home-screen widget showing CPU, temperature, online state and up to 4 Quick Actions. It gets data from the background service when it runs, and otherwise refreshes about every 30 minutes. Tapping a Quick Action opens the app on the laptop; tapping elsewhere opens Dashy.

### Protocol
New commands and messages go in `PROTOCOL.md`, following the existing `{type:'cmd', id, cmd, args}` → `{type:'result', id, ok, data|error}` shape, and in both `protocol.ts` files. Long-running or streaming work (touchpad, transfers, sign-in result) uses server-pushed messages, not long requests.

## Testing
- Test-first for all logic on both sides, as the project does now: parsers, the clipboard hub (preview, lazy fetch, give-up after 3 tries), new command validation, the transfer chunking, alert rules (thresholds, no repeats), history down-sampling, accent-colour extraction and its contrast fallback.
- Windows behaviour (PowerShell, processes, mixer, input) is tested against fakes and checked by hand on the owner's laptop. Android-native code (insets, service, widget) is checked on the owner's phone.
- Each phase ends with a pre-release (APK signed with the release key + laptop zip) and a short checklist for the owner. The first task of Phase 1 adds the pre-release option to `release.yml`.

## Known risks
- The photo-bug cause is a strong hypothesis, not yet proven on Windows. The first Phase 2 task is a test that shows it.
- Per-app volume, power modes and Store-app listing from PowerShell 5.1 may need a small C# helper compiled at runtime (the worker already does this with `Add-Type`).
- Touchpad latency over Wi‑Fi varies; batching and a fast path should be enough, but test early in Phase 4.
- A foreground service can be killed by aggressive battery savers on some phone brands. The Settings screen should link to the phone's battery settings.
- View transitions in the Android WebView depend on the system WebView version; when unsupported, navigation still works without the zoom.

## Left to the builder
Exact icons, durations within the limits above, chunk size, how the custom photo is stored (IndexedDB is the expectation), the default dock slots, whether a Capacitor plugin or native code reads insets, the "send from laptop" entry point, and the internal shape of new commands, within the shapes above.
