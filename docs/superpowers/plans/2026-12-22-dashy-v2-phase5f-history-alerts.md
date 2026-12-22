# Dashy v2 Phase 5, Round F: History, Alerts, Start with Windows — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The laptop records its last 24 hours and tells the phone, even with the app closed, when it is hot, low on battery, charged, or going to sleep or off.

**Architecture:** A recorder on the agent samples without a phone connected and feeds a history buffer and a pure alert engine. Alerts travel over a separate, near-silent `watch` connection to a native Java foreground service on the phone; a small Capacitor plugin lets the Settings page control it.

**Tech Stack:** Node 22 + TypeScript agent (`node:test` via tsx), PowerShell/C# 5 for the Windows watcher, Angular 22 + Capacitor 9, Java + OkHttp for the service, JUnit 4.

**Spec:** `docs/superpowers/specs/2026-12-22-dashy-v2-phase5-alerts-history-widget-design.md`. Its tables, wording, limits and timings are binding; this plan doesn't repeat them.

## Global Constraints

- Branch `claude/affectionate-hopper-7s40sv`; never push tags; publishing `v0.11.0-beta.1` waits for the owner's yes.
- Checks: `cd agent && npm test && npx tsc --noEmit`; `cd app && npx ng test --watch=false && npx ng build && npx ng build --configuration development && npm run check:layout`; `app/android/test-java.sh` (Task 6).
- The agent runs `.ts` directly under Node 22 in the Windows zip: only syntax type-stripping supports (no enums, no parameter properties).
- Windows code can't run here: text tests plus fixture processes. C# must be C# 5 with no `$` or backtick in the C#, and `"@` at column 0. New Windows code runs in its own process and never edits `WORKER_PS1`.
- `minSdk 24`, `targetSdk 36`. Service type `connectedDevice`. No Google services.
- The pairing token never appears in a log, notification, exception text or backup.
- Phone rules as before: 48 px targets, glass look, nothing under the dock, styles under 8 kB per component, reduced motion, text through `{{ }}`, polling stops on destroy.
- Existing behaviour of ordinary phones (2 s ping, held-button release, 1 Hz stats) must not change; existing server tests stay unedited.

## Review Focus

1. **Readings that vanish or lie:** temperature becomes `null` mid-run, battery missing on a desktop, laptop sleeps 3 hours, or the clock jumps. No alert, no joined line, no crash. Tasks 1–3.
2. **Repeats and floods:** a value wobbling at the limit; phone reconnecting every minute; two paired phones; agent restarted while hot. Each alert is seen once. Tasks 3, 4, 6.
3. **A watcher treated as a phone** (or the reverse): it must not start polling, keep a mouse button from being released, or receive clipboard data. Task 4.
4. **The service outliving its purpose:** unpaired, paired with another laptop, alerts off, permission withdrawn, app updated. Tasks 6, 7.
5. **Starting with Windows** before the network is up, twice, or after the Dashy folder was moved. Task 5.

---

### Task 1: Readings without a phone, and temperatures on every CPU

**Files:** Modify `agent/src/lhm.ts`, `agent/src/collect.ts`, `agent/src/protocol.ts`, `app/src/app/protocol.ts`, `agent/test/sensors.test.ts`. Create `agent/test/collect.test.ts`.

**Interfaces — Produces:**
- `parseLhmCpu(tree)`: temperature from the first present of `CPU Package`, `Core (Tctl/Tdie)`, `Core (Tdie)`, `Core (Tctl)`, `Core Average`, only under a hardware node that is a CPU; power from `CPU Package` or `Package` under the same node; values ending `°F` converted to °C.
- `type Reading = { t: number; cpu: number; cpuTemp: number|null; gpu: number|null; gpuTemp: number|null; ram: number; battery: { percent: number; plugged: boolean }|null }`
- `createCollector(deps?)` returns `{ full(): Promise<Stats>; light(o: { gpu: boolean }): Promise<Reading>; topProgram(): Promise<string|null> }`. `Stats.battery` gains `plugged?: boolean`. `deps` injects `si`, `readGpu`, `readLhm`, `now`.

- [ ] **Step 1:** Failing parser tests: real-shaped trees for Intel, Ryzen (`Core (Tctl/Tdie)` + power `Package`), an NVIDIA GPU node that also has a `GPU Package` power (must not be used), `176,0 °F` → 80, an empty tree. Look at the current `data.json` layout in LibreHardwareMonitor's `HttpServer.cs` for how a CPU node is recognised (`ImageURL` contains `cpu`).
- [ ] **Step 2:** Failing collector tests: `light({gpu:false})` never calls `readGpu`; battery is read at most every 60 s across `light` calls; a failing sensor gives `null`, not a rejection; `topProgram()` strips `.exe`; `full()` returns exactly today's fields.
- [ ] **Step 3:** Implement; update `main.ts` to pass `collector.full`. Run the agent checks. Commit `agent: readings without a phone; CPU temperature on AMD and in Fahrenheit`.

### Task 2: History

**Files:** Create `agent/src/history.ts`, `agent/src/recorder.ts`, tests for both. Modify `protocol.ts` (`history.get`, `CmdArgs.hours`), `controls.ts`, `main.ts`, `.gitignore` (`agent/history.json`).

**Interfaces:**
- Consumes `Reading`, `light`, `topProgram`.
- Produces `type Point = [t: number, cpu: number, cpuTemp: number|null, gpu: number|null, gpuTemp: number|null, ram: number, battery: number|null, top: string|null]`
- `createHistory({ now, load?, save? })` → `{ add(r: Reading, top?: string|null): void; get(hours: 1|6|24): { step: number; points: Point[] }; flush(): Promise<void> }`; `fileHistoryStore(path)` → `{ load, save }`.
- `createRecorder({ light, topProgram, phones, now, setTimer, clearTimer })` → `{ onReading(fn), start(), stop() }` owning the cadence rules.

- [ ] **Step 1:** Failing history tests: a minute of readings becomes one point (average load, maximum temperature, last battery); 1440 cap; 24 h returns ≤ 360 points with `step` 240000 and keeps each bucket's highest temperature and the program of its busiest minute; a 3-hour gap stays a gap; a clock moved backwards doesn't corrupt order; loading a damaged, future-dated or hand-edited file yields valid points only; save is temp-then-rename and a failed save is logged once and never throws.
- [ ] **Step 2:** Failing recorder tests (fake timers): 15 s plugged in; 30 s and `gpu:false` on battery with no phone; `gpu:true` on battery with a phone; `topProgram` once per minute at most and only at ≥ 50%; readings never overlap when one is slow; after a long pause it resumes without a burst.
- [ ] **Step 3:** Dispatcher: `history.get {hours}`; anything but 1, 6, 24 → "Pick 1, 6 or 24 hours."; missing hub → "History is not available on this laptop."
- [ ] **Step 4:** Wire: start only after the server owns the port; save every 10 minutes and inside the existing 1 s shutdown window. FAKE mode seeds 24 h of believable data including a gap. Run checks. Commit `agent: 24 hours of history, recorded without a phone`.

### Task 3: The alert engine and its settings

**Files:** Create `agent/src/alerts.ts`, `agent/test/alerts.test.ts`. Modify `config.ts` (+ test), `protocol.ts`, `controls.ts`, `main.ts`.

**Interfaces — Produces:**
- `type AlertKind = 'hot'|'low'|'charged'|'sleep'|'shutdown'|'test'`
- `type AlertSettings = { hot:{on:boolean;limit:number}; low:{on:boolean;limit:number}; charged:{on:boolean;limit:number}; power:{on:boolean} }`
- `type Alert = { id:number; at:number; kind:AlertKind; title:string; text:string }`
- `createAlerts({ settings, saveSettings, now, startId })` → `{ reading(r: Reading, top: string|null): void; event(k:'sleep'|'shutdown'): void; ownPowerAction(): void; test(): void; missed(since:number): Alert[]; get(): { settings:AlertSettings; temps:boolean }; set(patch: unknown): AlertSettings; onAlert(fn:(a:Alert)=>void): void }`. `startId` is the start time in ms, so numbers keep rising across restarts.
- Commands `alerts.get`, `alerts.set {alerts}`, `alerts.test`.

- [ ] **Step 1:** Failing engine tests, one per row of the spec's table for firing, not firing, and becoming ready again, plus: one hot reading; 30 s with one cool reading inside; 89↔91 wobble for an hour gives one alert; readings 3 hours apart don't count as "30 s"; `null` temperature mid-run resets the count; 10-minute limit per kind while other kinds still fire; first reading already at 100% is silent; desktop without a battery; sleep after `ownPowerAction()` is silent for 60 s; exact wording with and without a program name.
- [ ] **Step 2:** Failing settings tests: hostile patches (wrong types, out of range, unknown keys, `__proto__`) are refused with "That limit isn't allowed." or ignored without changing anything; a failed save restores the old values; a damaged `alerts` block in `config.json` falls back to defaults without losing the token.
- [ ] **Step 3:** `missed(since)`: only the last 10 minutes and higher ids; ids never go down after a restart.
- [ ] **Step 4:** Implement, wire to the recorder, call `ownPowerAction()` from `pc.sleep` and `pc.shutdown`. Checks. Commit `agent: alerts for heat, battery and power, decided on the laptop`.

### Task 4: The watch connection

**Files:** Modify `agent/src/server.ts`, `agent/src/protocol.ts`, `agent/src/main.ts`. Create `agent/src/watchers.ts`, `agent/test/watchers.test.ts`, `agent/test/server.watch.test.ts`.

**Interfaces — Produces:** `hello` accepts `role?: 'watch'`, `since?: number`. `ready` gains `features: string[]` (`['watch','history','alerts']`). Server → watcher: `{type:'alert', ...Alert}` and `{type:'status', cpu, temp, battery, plugged}`. `ServerOpts.watch?: { missed(since): Alert[]; status(): object; pingMs?; deadMs?; statusMs? }`; the server returns `alert(a: Alert)`.

- [ ] **Step 1:** Failing real-socket tests: a watcher gets `ready`, its missed alerts once, then `alert` and `status`, and nothing else while an ordinary phone receives stats, songs and clipboard; a lone watcher causes no `getStats`, clipboard or media calls; `phones()` ignores it; a held button is released when the last ordinary phone leaves although a watcher remains; every command and `in` message from a watcher is refused; a wrong token closes with 1008; the sixth watcher is refused and existing ones stay; a watcher silent for 6 minutes (scaled) is dropped while an ordinary phone keeps its 2 s rule; a watcher that stops reading doesn't delay others.
- [ ] **Step 2:** Implement with watchers in their own set and timer. Run the whole agent suite: existing server tests unedited. Commit `agent: a quiet watch connection for alerts`.

### Task 5: Windows: sleep, shutdown, and starting with Windows

**Files:** Create `agent/src/powerWatchScript.ts`, `agent/src/powerWatch.ts`, `agent/src/startup.ts`, tests, and a fixture process. Modify `agent/windows/Start Dashy.bat` (pass `%*`), `main.ts`, `protocol.ts` and `controls.ts` (`startup.get`, `startup.set {on}`).

**Interfaces — Produces:** `createPowerWatch({ spawn, onEvent })` → `{ start(), stop() }`, one line per event (`sleep`, `resume`, `shutdown`), restarting after a crash at 5 s, 30 s, then every 5 minutes. `createStartup({ run, folder })` → `{ get(): Promise<boolean>; set(on: boolean): Promise<boolean> }`, returning what it read back.

- [ ] **Step 1:** Watcher script: C# subscribing to `Microsoft.Win32.SystemEvents.PowerModeChanged` and `SessionEnding`, writing one line each, flushed at once; it exits when stdin closes. Text tests as for the other scripts; fixture tests for restart, garbage lines, and no process left behind.
- [ ] **Step 2:** Startup shortcut `Dashy.lnk` in the user's Startup folder via `WScript.Shell`: target `Start Dashy.bat`, argument `--startup`, minimised. Paths go in as base64 on stdin, never in the script text. `get` is true only if the shortcut points at **this** folder. Failure → "Couldn't change the Windows start-up setting."
- [ ] **Step 3:** `--startup`: no browser page; wait up to 5 minutes for a network address, trying every 5 s; if Dashy already runs, exit quietly without the "press any key" pause. Tests with an injected clock and interfaces.
- [ ] **Step 4:** Checks. Commit `agent: sleep and shutdown notices, and Start with Windows`.

### Task 6: The phone's background service (Java)

**Files:** Create in `app/android/app/src/main/java/dev/laptopdashboard/app/watch/`: `Protocol.java`, `Retry.java`, `WatchConfig.java`, `WatchService.java`, `RestartReceiver.java`, `WatchPlugin.java`; tests in `app/src/test/java/.../watch/`; `app/android/test-java.sh`. Modify `MainActivity.java`, `AndroidManifest.xml`, `app/android/app/build.gradle` (OkHttp 4.12.0, `testImplementation 'org.json:json:20240303'`), `.github/workflows/release.yml` and `debug-apk.yml` (run `testReleaseUnitTest` / `testDebugUnitTest`).

**Interfaces — Produces (Capacitor plugin `Watch`):** `start({ url, token, name })`, `stop()`, `status()` → `{ running, state: 'off'|'connecting'|'watching'|'unreachable'|'old-laptop'|'refused', notifications: boolean, batteryUnrestricted: boolean }`, `askNotifications()`, `openBatterySettings()`, `openNotificationSettings()`.

`Protocol`, `Retry` and `WatchConfig` import nothing from `android.*`, so `test-java.sh` compiles and runs them with `javac` + JUnit from Maven Central.

- [ ] **Step 1:** Failing JUnit tests: `Protocol` builds the hello with JSON escaping, parses `ready`/`alert`/`status`, ignores garbage and unknown types, limits text lengths, drops an alert id already seen, and never includes the token in `toString()`; `Retry` gives 5 s, 30 s, 2 min, 15 min, resets after `ready` and when Wi-Fi returns; `WatchConfig` round-trips, survives a damaged file, and clears the last seen id when the laptop changes.
- [ ] **Step 2:** Service: `connectedDevice` type, started with its notification at once; own thread; OkHttp socket; `ConnectivityManager` callback plus an inexact alarm for retries; 7-minute silence rule; a short timed wake lock only while showing an alert; stops for good on code 1008 ("Scan the laptop's code again"). Handles `ForegroundServiceStartNotAllowedException`. Notification text never contains the address or token.
- [ ] **Step 3:** Receiver for `BOOT_COMPLETED` and `MY_PACKAGE_REPLACED`, only if alerts are on. Settings file in `getNoBackupFilesDir()`.
- [ ] **Step 4:** Run `test-java.sh`. Commit `android: background service for alerts`. **The controller then runs a CI trial build** (`publish=false`); the task is complete only when that passes.

### Task 7: Alerts and start-up in Settings

**Files:** Create `app/src/app/watch.ts` (root service around the plugin behind an injectable token), `app/src/app/alerts-card.ts`, `app/src/app/startup-card.ts`, specs. Modify `settings.page.ts`, `session.ts`, `connection.ts` (expose `features`).

**Interfaces — Consumes** the plugin, `alerts.get/set/test`, `startup.get/set`. **Produces** `Watch` with `state` signals, `enable(): Promise<void>`, `disable(): Promise<void>`.

- [ ] **Step 1:** Failing specs: enabling asks for permission first and stays off with a clear line if refused; unpairing stops the service; pairing again while on restarts it with the new details; limits are sent only when a slider is released, and the laptop's reply is what is shown; each warning in the spec appears for its state; browser and old-laptop texts; the test button; state is re-read when the app returns to the front; the start-up switch follows the laptop's answer, not the tap.
- [ ] **Step 2:** Implement, 48 px, styles in budget. Checks. Commit `app: alerts and Start with Windows in Settings`.

### Task 7b: The "Set up CPU temperature" guide

**Files:** Modify `agent/src/lhm.ts`, `agent/src/collect.ts`, `agent/src/protocol.ts`, `controls.ts`; create `app/src/app/cpu-temp-guide.ts` + spec; modify `pages/stats.page.ts`, `alerts-card.ts`.

**Interfaces — Produces:** command `sensors.get` → `{ lhm: 'ok'|'off'|'locked'|'no-temp' }`; `<app-cpu-temp-guide [(open)]>` using the existing `app-sheet`. Dismissal in `localStorage` key `cpu-temp-guide-v1`.

- [ ] **Step 1:** Failing agent tests against a real local HTTP server: refused, slow, 401, HTML, JSON without a CPU, CPU with 0 °C, working.
- [ ] **Step 2:** Failing app specs: hidden when a temperature exists, on an old laptop, or once dismissed; each state starts at its own step; asks again every 5 s only while the sheet is open; copies `https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases` through `clip.send`; closes the loop when a reading arrives; reopening from the Alerts card works after dismissal.
- [ ] **Step 3:** Wording follows the program's own menus (Options → Remote Web Server → Run; Run On Windows Startup; Start Minimized; Minimize To Tray), names .NET Desktop Runtime 10 x64, and says other devices can open that page if the firewall allows it. Checks. Commit `app: guide for setting up CPU temperature`.

### Task 8: The History page

**Files:** Create `app/src/app/history-util.ts`, `app/src/app/history-chart.ts`, `app/src/app/pages/history.page.ts`, specs. Modify `sections.ts` (`history`, after `stats` in `HOME_GRID`: 13 cards), `app.routes.ts`, routes spec.

**Interfaces — Produces:** `segments(points, step)` (splits where the gap exceeds 1.5 × step), `busiest(points, max = 5)` (load ≥ 50%, at least 15 minutes apart, highest first), `nearest(points, t)`.

- [ ] **Step 1:** Failing specs for the three functions (gaps, one point, all `null`, midnight and clock-change labels) and the page: range buttons, reload when online again, refresh every minute while visible, late replies for a previous range discarded, touching a chart shows time, values and program and still lets the page scroll vertically, empty and old-laptop states, a text summary for screen readers.
- [ ] **Step 2:** Implement as inline SVG with no chart library; colours from the theme, readable over a custom photo, legend by name as well as colour. Checks. Commit `app: History page`.

### Task 9: Docs, end-to-end checks, owner's checklist

**Files:** Modify `PROTOCOL.md`, `README.md` (alerts, history, start-up, LibreHardwareMonitor steps), `app/e2e/layout-check.mjs`, `scripts/make-windows-zip.sh` + `release.yml` (write the release version into the zip's `agent/package.json`, which has always said 0.1.0). Create `docs/round-f-checklist.md`.

- [ ] **Step 1:** Layout check: `history` route, 13 Home cards, Settings with both new cards; real touch on a chart changes the read-out while a vertical swipe still scrolls; screenshots looked at in the default theme and with a photo.
- [ ] **Step 2:** End-to-end: the real agent in FAKE mode with a scripted heat-up; a Java test client built from `Protocol` receives exactly one "hot" alert, is cut off, reconnects and gets a missed one once.
- [ ] **Step 3:** Checklist for a non-developer: old controls first; temperature showing on Stats; test alert with the app open, closed, and the phone locked for 30 minutes; a real low-battery alert by raising the limit; unplug and plug; sleep and shut down from Windows; Wi-Fi off and on; phone restart; phone battery use after a day; Start with Windows on, restart the laptop, then off; History after an hour and the next day. State plainly what couldn't be tested here.
- [ ] **Step 4:** Run every check; report the real numbers. Commit `docs: Round F protocol, README and checklist; end-to-end alert check`.
- [ ] **Step 5:** Final whole-branch review and one fix wave, a CI trial build, then ask the owner: "Shall I publish test build v0.11.0-beta.1?"
