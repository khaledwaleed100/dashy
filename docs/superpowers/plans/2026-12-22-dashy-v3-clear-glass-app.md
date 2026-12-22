# Dashy v3, Part 1: Clear Glass App — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phone app that feels immediate, with one Home button instead of the dock, an Apps page anyone can use, a three-button Slides page and a touchpad without the added delays; shipped with Round F as v0.11.0-beta.1.

**Architecture:** Live blur is replaced by one pre-blurred copy of the photo and translucent tints. The dock is replaced by a `HomeButton` component. The touchpad's two stacked 16 ms waits become "first move at once, then at most once per frame". Pages keep their logic; only what the spec names changes.

**Tech Stack:** Angular 22 (standalone, signals, zoneless), Capacitor 9, Java (small Wi-Fi plugin), Node 22 agent, PowerShell/C# 5 input helper.

**Spec:** `docs/superpowers/specs/2026-12-22-dashy-v3-clear-glass-and-laptop-window-design.md`, Part 1. Its wording, limits and behaviour are binding. Look: mock-up C in https://claude.ai/artifact/AhMNR17zfzQ1bq2qxXTBTh.

## Global Constraints

- Branch `claude/affectionate-hopper-7s40sv`; helpers commit by explicit path and don't push; no tags; publishing waits for the owner's yes.
- Checks: `cd agent && npm test && npx tsc --noEmit`; `cd app && npx ng test --watch=false && npx ng build && npx ng build --configuration development && npm run check:layout`; `app/android/test-java.sh`.
- No `backdrop-filter` and no `filter: blur` anywhere in `app/src` when Task 1 is done. Animate only `transform` and `opacity`; page changes at most 260 ms (exception: Task 6's cubes, a canvas and a stepped `clip-path`, at most 700 ms); reduced motion means no movement.
- Tap targets at least 48 px, text contrast at least 4.5:1 over every theme and over a bright and a dark photo, component styles under 8 kB.
- The owner's photo, themes, pairing and Quick actions survive the update; saved values are treated as untrusted.
- Agent code: only syntax Node's type-stripping supports. C# is C# 5, no `$` or backtick in it, `"@` at column 0. `WORKER_PS1` is not edited.
- The pairing token is never logged, shown or put in an error.
- Held-button safety (release on lift, leave, hide, disconnect, helper death) is unchanged; its tests stay unedited.

## Review Focus

1. **An update over the old app:** saved dock choice, a saved photo with no blurred copy yet, 8 Quick actions, a photo that can't be decoded. Everything opens and nothing is lost. Tasks 1, 4, 6.
2. **Adding must never open:** in add mode a tap, a keyboard Enter and a screen-reader click all add; Back and Done leave add mode, and the next normal visit opens programs again. Task 4.
3. **Search text people really type:** Arabic, accents, capitals, extra spaces, one wrong letter, symbols such as `c++`, and 400 programs without a stutter. Task 4.
4. **The Home button in the way:** keyboard open, sheet open, last list row, full-screen Screen view, a finger dragging on the touchpad, three-button and gesture phones, large text. Task 6.
5. **Movement that is lost, doubled or late:** a click right after a move, a move right after the helper restarts, the finger lifting mid-frame. Task 2.

---

### Task 1: Glass without live blur, and numbers to prove it

**Files:** Create `app/e2e/smoothness.mjs`, `app/src/app/blur-photo.ts` + spec. Modify `styles.scss`, `app.scss`, `backdrop.ts`, `photo-store.ts`, `bg-prefs.ts`, `sheet.ts`, `player.ts`, `page-head.ts`, `themes.ts`, `pages/home.page.ts`, `pages/pair.page.ts`, `package.json` (`check:smooth`), specs.

**Interfaces — Produces:** `blurPhoto(blob: Blob, px: number): Promise<Blob>` (drawn small and scaled up, never above the screen's size); CSS tokens `--glass`, `--glass-strong`, `--glass-border`, `--glass-hi` with the same names as today, so other tasks keep using `.glass` and `.tile`.

- [ ] **Step 1:** `npm run check:smooth`: Chromium 360×780, 6× CPU slowdown, fake agent, a photo background; opens Home, Apps, Tasks and Media, scrolls each and changes pages; prints frames over 20 ms and the slowest frame per step. Save the numbers from **before** any change in the report.
- [ ] **Step 2:** Failing specs: a photo saved without a blurred copy gets one at start; changing blur makes one new copy after the slider is released, not on every step; blur 0 uses the photo itself; a failed blur falls back to the plain photo; an older result never replaces a newer one; removing the photo removes both; a text test that no `backdrop-filter` or `blur(` remains in `app/src`.
- [ ] **Step 3:** Implement; tints strong enough for the contrast rule without blur. `player.ts` uses the same helper for its cover, once per song.
- [ ] **Step 4:** Checks, the **after** numbers, and screenshots of Home, Media, Settings and a sheet in every theme and over a bright and a dark photo, looked at. Commit `app: glass without live blur`.

### Task 2: Touchpad without the added waits (laptop side)

**Files:** Modify `agent/src/windowsInput.ts`, `agent/src/inputScript.ts`, tests.

- [ ] **Step 1:** Failing tests: when nothing was written for 8 ms, a move is written in the same tick; further moves are summed and written at most every 8 ms, with nothing lost; a click, key or text first writes the pending movement; close and release drop it as today; `move` and `scroll` are written as `m <dx> <dy>` and `s <dx> <dy>` (integers), all else stays JSON; the script handles those two before `ConvertFrom-Json`, ignores malformed ones and answers neither.
- [ ] **Step 2:** Implement; the line is parsed in C# (`Inp.Line(string)`). Checks. Commit `agent: move the pointer at once`.

### Task 3: Wi-Fi that stays awake (Android)

**Files:** Create `app/android/.../app/link/LinkPlugin.java`, `app/src/app/fast-link.ts` + spec; modify `MainActivity.java`, `AndroidManifest.xml` if needed, `test-java.sh`, `pages/touchpad.page.ts`, `pages/screen.page.ts`.

**Interfaces — Produces:** plugin `FastLink` with `hold()` and `release()`; `FastLink.use(destroyRef)` for pages.

- [ ] **Step 1:** Java: `WifiLock`, not reference-counted, `WIFI_MODE_FULL_LOW_LATENCY` from API 29 and `WIFI_MODE_FULL_HIGH_PERF` below; released on pause and destroy; no failure ever reaches the page as an error.
- [ ] **Step 2:** Failing specs, then the page side (after Task 1, as it touches `app/src`): held only while the page is open, the app is in front and the laptop is connected; nothing happens in a browser. Checks. Commit `app: keep Wi-Fi awake on Touchpad and Screen`.

### Task 4: Apps: search, open, add

**Files:** Create `app/src/app/app-search.ts` + spec. Modify `pages/apps.page.ts`, `pages/home.page.ts`, `quick-actions.ts`, specs, `app/e2e/layout-check.mjs`. Delete `long-press.ts` + spec if nothing else uses it.

**Interfaces — Produces:** `searchApps(list: AppEntry[], query: string): { app: AppEntry; ranges: [number, number][] }[]`; route `/apps?add=1`.

- [ ] **Step 1:** Failing specs for `searchApps`, in the spec's order: `wo` → Word before Network; `vsc` → Visual Studio Code; `exel` → Excel; `éxcel`, `EXCEL `, `ex  cel` where the name has a space; `الة` → `آلة`; `c++`; no typo tolerance under four letters; empty query gives everything by name; ranges point at the original letters; 400 names under 16 ms.
- [ ] **Step 2:** Failing page specs: tap opens in normal mode; in add mode tap, Enter and a keyboard click add or remove and never send `apps.open`; + and ✓ work in both modes with `aria-pressed`; the 9th is refused with "Quick actions holds 8. Remove one first."; Enter opens (or adds) the first result; clear empties and keeps the keyboard; Done returns Home; the field keeps its text colours in every theme.
- [ ] **Step 3:** Implement: rows, sticky field, page scroll (no inner scroller), `content-visibility: auto`, icons still on demand. Real-touch check in the layout script: arriving from Home's Add, one tap adds and nothing opens. Checks. Commit `app: a clear way to find, open and add programs`.

### Task 5: Slides

**Files:** Modify `pages/remote.page.ts`, spec, `sections.ts` (label "Slides"). Delete `presentation-timer.ts` + spec.

- [ ] **Step 1:** Failing specs: exactly three buttons, Next first; Next is `Right`, Previous `Left`, Black screen `b` with its pressed state and rollback as today; the screen is kept awake while the page is open (Screen Wake Lock, silently skipped if missing, taken again on return).
- [ ] **Step 2:** Implement. Checks. Commit `app: Slides with the three buttons that matter`.

### Task 6: Home, the Home button, no dock

**Files:** Create `app/src/app/home-button.ts` + spec. Modify `app.html`, `app.ts`, `app.scss`, `styles.scss`, `motion.ts`, `back.ts`, `app.config.ts`, `sections.ts`, `pages/home.page.ts`, `page-head.ts`, `pages/touchpad.page.ts`, `pages/screen.page.ts`, `pages/settings.page.ts`, specs, `app/e2e/layout-check.mjs`. Delete `dock.ts`, `dock-prefs.ts` + specs.

**Decided by the owner:** the pixel house at the bottom centre; cubes that start at the house; Android Back goes Home. Mock-up, whose drawing code (`grid`, `paint`, `HOUSE`) may be reused: https://claude.ai/artifact/86iZ2WE2cvNMh55vLqX8Hk

**Interfaces — Produces:** `cubes.ts`: `houseCells(): [number, number][]`, `openingPath(w: number, h: number, cx: number, cy: number, radius: number): string` (the stepped `clip-path`, `''` when nothing is open), `drawCubes(ctx, geometry, pull, colours): void`. `home-button.ts`: `HomeButton`, and `GoHome.start(): Promise<void>` used by the house, the page header arrow and `back.ts`; one run at a time.

- Home must be on screen behind the leaving page. Render it only for the length of the pull or animation, never permanently: its live readings must not run twice.
- One canvas, at most device pixel ratio 2, cubes of 20 px; no work and no animation frame while at rest. If a run is slower than two frames in ten late, the next runs use 32 px cubes for that session.
- `backAction` order: sheet, keyboard, full screen, add mode, re-pair (`/pair?again=1` returns to Settings), else Home; Home and first pairing exit.

- [ ] **Step 1:** Failing specs: absent on Home and pairing; on every other page; hidden while the keyboard or a sheet is open; in the page header on Touchpad; hidden with Screen's controls in full screen; press goes Home and Home's scroll starts at the top; double press, and Back during the animation, navigate once; a pull under the limit puts the page back; `backAction` for every page, including `/history`, returns Home, with each exception above; the opening is centred on the house and covers all four corners at the end; reduced motion goes straight Home; the canvas is cleared and the clip removed afterwards; a saved dock choice is harmless.
- [ ] **Step 2:** Implement; remove router view transitions; Home order: now playing, 12 sections in three columns, Quick actions; the Stats card shows the hottest temperature.
- [ ] **Step 3:** Layout check for 24 px and 48 px bottom insets: the button is above the inset, never over the last row at the end of a page, at least 12 px from Android's area. Checks, and smoothness numbers that include going Home from Apps and Tasks. Commit `app: one Home button instead of the dock`.

### Task 7: The "Set up CPU temperature" guide

Round F plan, Task 7b, Steps 2 and 3 (the laptop half is done). Adds: the `off` step also says "If it is already running, set its address to 127.0.0.1 or all." A timeout means an old laptop program.

### Task 8: History

Round F plan, Task 8, with these changes: it opens from Stats ("Last 24 hours") at `/history`, Back goes Home like everywhere else (a link at the top leads to Stats), and Home stays at 12 cards.

### Task 9: Touchpad on the phone, round trip, docs, final checks

**Files:** Modify `move-batcher.ts`, `pages/touchpad.page.ts`, `connection.ts`, `pages/settings.page.ts`, specs; `README.md`, `PROTOCOL.md` (also the 2-minute rule for kept sleep/shutdown alerts); Round F plan Task 9's list; create `docs/v0.11-checklist.md`.

- [ ] **Step 1:** Failing specs: the first movement is sent in the same event; later ones at most once per animation frame; lifting the finger sends the rest before the button goes up; remainders carry; coalesced events don't change the distance.
- [ ] **Step 2:** Settings → About shows "Reply time: N ms", the median of the last 10 pings, a dash before the first.
- [ ] **Step 3:** End-to-end alert check, docs and the owner's checklist (his faults first, each with what he should now see).
- [ ] **Step 4:** Whole-branch review, one fix wave, CI trial, then ask the owner before publishing.
