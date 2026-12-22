# Dashy v2 Phase 3, Round B: Sound by app, Keep awake, Power mode — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the Controls page, add a volume slider and mute button per program that is making sound, a Keep awake switch (1 hour / 2 hours / until turned off, plus Keep screen on), and a Windows power-mode picker.

**Architecture:** Two small hubs on the laptop agent (`mixer.ts`, `power.ts`) hold the rules and talk to a `Source` interface; the Windows sources call new ops in the one long-lived PowerShell helper (Core Audio sessions, `SetThreadExecutionState`, power overlay scheme) and in-memory fakes keep the agent runnable off Windows. On the phone, two new standalone components (`sound-by-app.ts`, `power-card.ts`) are placed on the Controls page.

**Tech Stack:** Node + TypeScript agent (`node:test` via tsx, PowerShell helper in `agent/src/winScript.ts`), Angular 22 + Capacitor 9 app (vitest via `ng test`), Playwright layout check.

**Spec:** `docs/superpowers/specs/2026-12-21-dashy-v2-phase3ab-design.md` (Round B section). Round A (already built) lives in `docs/superpowers/plans/2026-12-21-dashy-v2-phase3a-tasks-apps.md`.

## Global Constraints

- Agent tests: `cd agent && npm test` (focused: `npx tsx --test test/<file>.test.ts`; `npx tsc --noEmit` stays clean). App tests: `cd app && npx ng test --watch=false` (focused: `--include src/app/<file>.spec.ts`); builds `npx ng build` and `npx ng build --configuration development`; `npm run check:layout` must pass (run the development build first).
- Windows-only code (Core Audio sessions, execution state, power overlay) cannot run here. It is tested through fakes and by text checks of the script (as `agent/test/winScript.test.ts` does), and by the owner's checklist on the real laptop. Every Windows call has a graceful "isn't available on this laptop" path: a failure removes a card, never breaks Controls and never shows an error toast.
- The agent is a normal logged-in user process. These ops are fast, so they go through the shared helper (5 s limit), **no new per-command timeouts**: every new command uses the default (agent 5 000 ms, phone 6 000 ms). Do not touch the existing `Vol` class or the master-volume ops; add new C# types beside them in the same `Add-Type` block.
- **Argument names:** `app` (string, a program name) and `level` (0–100) already exist in `CmdArgs`; add `on` (boolean), `minutes` (number), `screen` (boolean), `mode` (string). Each is validated by the dispatcher with a plain-language error.
- **Messages (exact):** "That program isn't playing sound any more." (unknown `app`), "Sound by app isn't available on this laptop." (`mixer.set`/`mixer.mute` when the audio API could not start), "This laptop doesn't allow changing the power mode from here.", "Pick 1 hour, 2 hours or until you turn it off." (bad `minutes`), "Which power mode?" (bad `mode`), "Nothing is making sound right now." (phone, empty list), "Closing the lid still puts the laptop to sleep." (phone, help text).
- **Power-mode ids:** `'efficiency' | 'balanced' | 'performance'`, mapped to the overlay GUIDs `961cc777-2547-4f9d-8174-7d86181b8a7a`, `00000000-0000-0000-0000-000000000000`, `ded574b5-45a0-4f42-8737-46345c09c238`.
- **Keep awake `minutes`:** `60`, `120`, or `0` (= until turned off). `0` is this plan's addition to the spec's `60 | 120` so a running Keep awake can be switched to "until I turn it off" without turning it off first.
- Phone rules from earlier phases: 48 px targets, glass look, lists/cards inside the page's scroll area, motion off under reduced motion, nothing under the dock, component styles under the 8 kB budget (hence the two new components), only `html` (never `body`) carries `overscroll-behavior`; polling uses `conn.send` (quiet failure), not `session.run` (which toasts), and stops when the page closes, the link drops or the app goes offline.
- Commit after every task on `claude/affectionate-hopper-7s40sv`; never push tags (publishing waits for the owner).

## Review Focus

1. **The slider fighting the 2-second refresh** (Sound by app): while a finger is on a program's slider, or for ~1.5 s after the last local change to it, a refresh must not move that slider back. Pinned in Task 3.
2. **A program with many sessions** (a browser has one per tab/stream): set and mute act on all of them; a row counts as muted only when every session is muted; the mute button unmutes if all are muted, otherwise mutes all. Pinned in Tasks 1 and 3 (script text).
3. **The helper restarting or dying while Keep awake is on** (and the agent restarting): the laptop must not stay awake or the phone show a stale "on"; `power.get` reads the helper's real state, clears the timer and reports off. Pinned in Task 2.
4. **The timer firing with no phone connected, or the release failing**: Keep awake still ends at the deadline (timer lives in the agent), and a failed release still clears the agent's state. Pinned in Task 2.
5. **Bad or odd arguments and read-back**: `minutes` other than 60/120/0, `on` not a boolean, an unknown `mode`, `screen` without `on`; and a power-mode change that Windows refuses or applies differently — the phone follows the value read back, and `mode: null` hides the picker. Pinned in Tasks 2 and 4.

---

### Task 1: Sound by app on the agent

**Files:**
- Create: `agent/src/mixer.ts`, `agent/test/mixer.test.ts`
- Modify: `agent/src/protocol.ts`, `agent/src/controls.ts` (dispatcher), `agent/test/controls.test.ts`, `agent/src/winScript.ts`, `agent/src/windows.ts`, `agent/test/winScript.test.ts`, `agent/test/windows.test.ts`, `agent/src/main.ts`

**Interfaces:**
- Produces (protocol): `CMDS` gains `'mixer.list' | 'mixer.set' | 'mixer.mute'`; `export type MixerApp = { app: string; name: string; volume: number; muted: boolean; active: boolean }` (`app` = lowercase program key, `name` = display name; volume 0–100).
- Produces (`mixer.ts`):
  - `type MixerSource = { list(): Promise<MixerApp[] | null>; set(app: string, level: number): Promise<boolean>; mute(app: string): Promise<boolean | null> }` — `null` list = API unavailable; `set` returns false / `mute` returns null when no session of that program exists.
  - `type MixerHub = { list(): Promise<MixerApp[] | null>; set(app: string, level: number): Promise<void>; mute(app: string): Promise<boolean> }`
  - `createMixer({ source }): MixerHub` and `fakeMixerSource(): MixerSource` (three programs, one inactive, mutable in memory).
- Dispatcher option `mixer?: MixerHub`; missing hub → "Sound by app isn't available on this laptop."

- [ ] **Step 1: Write failing hub tests** (`mixer.test.ts`): `list` returns the source's rows sorted active first, then by name case-insensitively, and does not mutate the source array; `list` returns `null` when the source does; `set` with an unknown program rejects with "That program isn't playing sound any more."; `set` after the source reports unavailable (`list()` null) rejects with "Sound by app isn't available on this laptop."; `mute` returns the new state from the source and rejects the same unknown-program message when the source answers `null`; `level` is rounded to an integer and clamped 0–100 before reaching the source.
- [ ] **Step 2: Implement `createMixer`** to make them pass; add `mixer.list`/`mixer.set`/`mixer.mute` to `CMDS`; dispatcher cases: `mixer.list` → `hub.list()`; `mixer.set` validates `app` (string, 1–200 chars, else "Which program?") and `level` with the existing `level()` helper; `mixer.mute` validates `app`. Dispatcher tests: each case, bad `app`, bad `level`, missing hub.
- [ ] **Step 3: Helper ops.** In the `Add-Type` block of `winScript.ts`, beside `Vol` and not changing it, add the Core Audio session interfaces (`IAudioSessionManager2` {77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F}, `IAudioSessionEnumerator` {E2F5BB11-0570-40CA-ACDD-3AA01277DEE8}, `IAudioSessionControl` {F4B1A599-7266-4319-A8CA-E70ACB11E8CD}, `IAudioSessionControl2` {BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D}, `ISimpleAudioVolume` {87CE5498-68D6-44E5-9215-6DA47EF883D8}; the vtable order must match the Windows headers exactly, so check each against Microsoft's documentation and note UNVERIFIED in the script header as the file already does) and a static class `Mix` with `List()`, `Set(string key, float level)`, `Mute(string key)`. The default render endpoint is reached through a second `IMMDevice` declaration whose `Activate` returns `[MarshalAs(UnmanagedType.IUnknown)] out object`. Program key = lowercase process name of the session's pid (`Get-Process -Id`), system-sounds session excluded (`IsSystemSoundsSession`), `active` = session state 1; one row per key with volume = highest session volume, muted = every session muted. Ops in the switch: `mixerList` (returns an array, or `$null` if any part of the audio API fails to start), `mixerSet {app, level}` (returns whether a session existed), `mixerMute {app}` (unmute all if all are muted, otherwise mute all; returns the new state, `$null` if none).
- [ ] **Step 4: Text tests** in `winScript.test.ts`: the script contains the five GUIDs, the three ops, `IsSystemSoundsSession`, and still contains the unchanged `Vol` class and `'volume'`/`'mute'` ops.
- [ ] **Step 5: Windows source** in `windows.ts`: `windowsBackend()` also returns `mixer: MixerSource` built on `w.call('mixerList')` etc. (a one-row PowerShell result arrives as a bare object, not an array: normalise it, as `media.read` does for `sessions`; `null` stays `null`). `windows.test.ts`: normalisation of a bare object, an empty result and `null`.
- [ ] **Step 6: Wire `main.ts`** (`createMixer({ source: win ? win.mixer : fakeMixerSource() })`, pass `mixer` to the dispatcher). Run `cd agent && npm test && npx tsc --noEmit` — all pass. Commit: `git commit -m "agent: Sound by app (mixer hub, Core Audio session ops, commands)"`.

---

### Task 2: Keep awake and power mode on the agent

**Files:**
- Create: `agent/src/power.ts`, `agent/test/power.test.ts`
- Modify: `agent/src/protocol.ts`, `agent/src/controls.ts`, `agent/test/controls.test.ts`, `agent/src/winScript.ts`, `agent/src/windows.ts`, `agent/test/winScript.test.ts`, `agent/test/windows.test.ts`, `agent/src/main.ts`

**Interfaces:**
- Produces (protocol): `CMDS` gains `'power.get' | 'power.keepAwake' | 'power.mode'`; `CmdArgs` gains `on?: boolean; minutes?: number; screen?: boolean; mode?: string`; `export type PowerMode = 'efficiency' | 'balanced' | 'performance'`; `export type PowerInfo = { keepAwake: boolean; screen: boolean; until: number | null; mode: PowerMode | null }`.
- Produces (`power.ts`):
  - `type PowerSource = { state(): Promise<{ holding: boolean; screen: boolean; mode: PowerMode | null }>; hold(on: boolean, screen: boolean): Promise<void>; setMode(mode: PowerMode): Promise<PowerMode | null> }` (`setMode` returns the mode read back, `null` if unsupported).
  - `type PowerHub = { get(): Promise<PowerInfo>; keepAwake(a: { on: boolean; minutes?: number; screen?: boolean }): Promise<PowerInfo>; setMode(mode: PowerMode): Promise<PowerInfo>; close(): void }`
  - `createPower({ source, now?, setTimer?, clearTimer? }): PowerHub` (timer functions injectable so tests need no real waiting) and `fakePowerSource()`.
- Dispatcher option `power?: PowerHub`; missing hub → "Power controls are not available on this laptop."

- [ ] **Step 1: Write failing hub tests** (`power.test.ts`), each with a fake source and fake timers: turning on with `minutes: 60` calls `hold(true,false)`, sets `until = now + 3 600 000` and arms one timer; the timer firing calls `hold(false, false)` and `get()` then reports off with `until: null`; `minutes: 0` or absent when turning on from off means `until: null` and no timer; **while already on**, a call with `screen` only keeps the existing `until` and timer and re-issues `hold(true, screen)`, a call with `minutes` restarts the deadline from now (or clears it for `0`); `on: false` releases, clears the timer and `until`; `screen: true` with `on: false` is ignored (nothing held); bad `minutes` (5, -1, 61, "60", NaN) rejects with "Pick 1 hour, 2 hours or until you turn it off." and changes nothing; `on` not a boolean rejects with "Turn Keep awake on or off."; **helper restart**: when `source.state()` says `holding: false` while the hub thinks it is on, `get()` clears the timer, reports `keepAwake: false`, `until: null`; **release failure**: `hold(false)` rejecting at the deadline still leaves the hub off and its timer cleared; a `hold(true)` rejection leaves the hub off and rethrows the message; `close()` clears any timer; `setMode` returns `get()` with the read-back mode and rejects with "This laptop doesn't allow changing the power mode from here." when the source returns `null`.
- [ ] **Step 2: Implement `createPower`** to pass them; `get()` always asks `source.state()` (holding/screen/mode come from the helper, `until` from the hub) so two phones and a restarted helper agree.
- [ ] **Step 3: Dispatcher.** `power.get` → `hub.get()`; `power.keepAwake` validates `on` is a boolean, `minutes` (when present) is 0, 60 or 120, `screen` (when present) is a boolean — plain messages above; `power.mode` validates `mode` is one of the three ids ("Which power mode?"). Dispatcher tests for each case, each bad argument and the missing hub.
- [ ] **Step 4: Helper ops.** In the same `Add-Type` block add `Pwr` with P/Invokes `kernel32!SetThreadExecutionState(uint)` and `powrprof!PowerGetEffectiveOverlayScheme(out Guid)` / `PowerSetActiveOverlayScheme(Guid)`; ops `awake {on, screen}` (set `ES_CONTINUOUS | ES_SYSTEM_REQUIRED [| ES_DISPLAY_REQUIRED]`, or `ES_CONTINUOUS` alone to release; remember in `$script:awake*` what the helper holds; it runs on the helper's one main thread, so the request ends by itself if the helper dies), `awakeGet` (returns `{ holding, screen }`), `powerMode` (read the overlay GUID → mode id or `$null` on any error), `powerModeSet {mode}` (set, then read back and return the mode id; `$null` when the API is missing or the call fails).
- [ ] **Step 5: Text tests**: the script contains `SetThreadExecutionState`, the three overlay GUIDs, the four ops, and the flags `0x80000000`, `0x1`, `0x2`. Windows source in `windows.ts` (`windowsBackend()` returns `power: PowerSource` composing `awakeGet` + `powerMode` for `state()`); `windows.test.ts` covers composing a missing/`null` mode.
- [ ] **Step 6: Wire `main.ts`** (`createPower({ source: win ? win.power : fakePowerSource() })`; call `power.close()` when the agent shuts down if it has a shutdown path). `cd agent && npm test && npx tsc --noEmit` pass. Commit: `git commit -m "agent: Keep awake and power mode (power hub, execution-state and overlay ops, commands)"`.

---

### Task 3: Phone types, throttled sound rows and the Sound by app card

**Files:**
- Create: `app/src/app/sound-by-app.ts`, `app/src/app/sound-by-app.spec.ts`, `app/src/app/mixer-util.ts`, `app/src/app/mixer-util.spec.ts`
- Modify: `app/src/app/protocol.ts` (types `MixerApp`, `PowerMode`, `PowerInfo`), `app/src/app/pages/controls.page.ts`, `app/src/app/pages/controls.page.spec.ts` (if present; otherwise add one)

**Interfaces:**
- Consumes: `MixerApp`, `Fader`, `throttle`, `Session`/`Connection` (`conn.send(cmd, args)`, `conn.state()`), `NOW`-style fake timers as other specs use.
- Produces: `<app-sound-by-app />` (no inputs); `mergeMixer(rows: MixerApp[], local: ReadonlyMap<string, number>, now: number, holdMs = 1500): MixerApp[]` in `mixer-util.ts` — rows whose `app` has a local change newer than `holdMs` keep the local `volume`.

- [ ] **Step 1: `mixer-util.spec.ts` (failing first):** `mergeMixer` keeps the local volume for a program changed 500 ms ago, takes the laptop's volume for one changed 2 000 ms ago or never, drops programs that disappeared, and does not mutate its inputs.
- [ ] **Step 2: `sound-by-app.spec.ts` (failing first)**, using fake timers and a fake connection as the Tasks page spec does: opens → one `mixer.list`; polls every 2 s while online and the card is alive, stops on destroy, when the link drops, and when offline; no overlapping polls; a failed poll keeps the last rows and shows no toast; `mixer.list` answering `null` hides the whole card (no "Sound by app" heading) and keeps polling at 2 s *only until the first `null`*, then stops polling for the rest of the visit; an empty list shows "Nothing is making sound right now."; one row per program with its name, a fader labelled with the name, and a mute button whose `aria-pressed` follows `muted` and whose label is "Mute <name>" / "Unmute <name>"; moving a fader sends `mixer.set {app, level}` at most once per 100 ms per program (the existing `throttle`) and a refresh arriving within 1.5 s does not move that fader back (**Review Focus 1**); the mute button sends `mixer.mute {app}` and then shows the returned state; a failed `mixer.set` (for example "That program isn't playing sound any more.") shows the message as a red toast through `Session.run` and refreshes the list; program names render as text only.
- [ ] **Step 3: Implement** `mixer-util.ts` and the component (standalone, glass card "Sound by app" with an `h2`, rows inside the card, 48 px mute buttons, an active program shown first, an inactive one dimmed; motion off under reduced motion; component styles well under 8 kB). Put it on the Controls page directly under the master-volume card. Update the Controls page spec so existing expectations still hold.
- [ ] **Step 4: Run** `cd app && npx ng test --watch=false && npx ng build` — all pass, no budget warnings. Commit: `git commit -m "app: Sound by app card on Controls (per-program volume and mute)"`.

---

### Task 4: Keep awake and Power mode card on the phone

**Files:**
- Create: `app/src/app/power-card.ts`, `app/src/app/power-card.spec.ts`, `app/src/app/power-util.ts`, `app/src/app/power-util.spec.ts`
- Modify: `app/src/app/pages/controls.page.ts` (place the card), its spec

**Interfaces:**
- Consumes: `PowerInfo`, `PowerMode`, `Session.run`/`Connection`, the existing `.switch` and radiogroup styles from Settings/Tasks.
- Produces: `<app-power-card />`; `describeUntil(info: Pick<PowerInfo, 'keepAwake' | 'until'>, now: Date): string` in `power-util.ts` — "" when off, "Keeping your laptop awake until you turn it off." when `until` is null, otherwise "Keeping your laptop awake until 3:40 pm." (12-hour clock with am/pm of the phone's locale; add "tomorrow " before the time when the date differs from `now`'s date).

- [ ] **Step 1: `power-util.spec.ts` (failing first):** off → ""; on with `until: null` → the "until you turn it off" sentence; on with a time today → "…until 3:40 pm."; on with a time on the next day → "…until tomorrow 1:05 am.".
- [ ] **Step 2: `power-card.spec.ts` (failing first):** opens → one `power.get`, and again after every change; the Keep awake switch (`role="switch"`, `aria-checked`) reflects `keepAwake`; switching on sends `power.keepAwake {on:true, screen}` with `minutes: 0` by default; once on, a three-option radiogroup "Keep awake for" (**1 hour / 2 hours / Until I turn it off**, default the last) sends `{on:true, minutes: 60|120|0, screen}` and the card shows the `describeUntil` line from the *read-back* `until`; the **Keep screen on** switch is shown only while Keep awake is on and sends `{on:true, screen}` **without** `minutes` (so the deadline is kept); switching Keep awake off sends `{on:false}`; the help text "Closing the lid still puts the laptop to sleep." is shown; every control follows the value read back from `power.get`, not what was tapped (a laptop that answers off after an on shows off); when `mode` is `null` the Power mode picker is not rendered; otherwise a radiogroup "Power mode" (**Best power efficiency / Balanced / Best performance**) sends `power.mode {mode}` and follows the returned `mode` (a refusal shows the agent's message as a red toast and re-reads); a failed `power.get` (laptop without the feature) hides nothing that was already shown and shows no toast; all targets 48 px.
- [ ] **Step 3: Implement** `power-util.ts` and the component (separate glass card titled "Power", placed under "Sound by app" and above the existing Power buttons card — rename nothing existing); styles under budget; reduced motion respected.
- [ ] **Step 4: Run** `cd app && npx ng test --watch=false && npx ng build` — all pass. Commit: `git commit -m "app: Keep awake and Power mode card on Controls"`.

---

### Task 5: Docs, phone check, owner checklist

**Files:**
- Modify: `PROTOCOL.md` (rows for `mixer.list`, `mixer.set`, `mixer.mute`, `power.get`, `power.keepAwake`, `power.mode`; the argument names; the `minutes: 0` rule; "no new timeouts, default 5 s / 6 s"), `README.md` (Everyday use: Sound by app, Keep awake, Power mode), `app/e2e/layout-check.mjs` (the fake agent answers the new commands with a few programs and a power state so the Controls cards render; the existing checks still apply to `controls`)
- Create: `docs/round-b-checklist.md`

- [ ] **Step 1: Document** the commands, arguments and messages exactly as in the Global Constraints.
- [ ] **Step 2: Owner checklist** (`round-b-checklist.md`, same style as `round-a-checklist.md`; short numbered steps with "You should see"): install the pre-release over the current app (laptop zip extracted over the existing Dashy folder keeping `agent\config.json`); **Sound by app**: play music in one program and a video in a browser — each shows a row, moving a slider changes only that program's loudness, Mute silences only it, a program that stops playing eventually drops off or dims, system sounds don't appear, master volume still works; **Keep awake**: switch on for 1 hour → the "until" time is right, `powercfg /requests` on the laptop lists the Dashy helper under SYSTEM, a screen-saver/sleep timeout does not happen, switching off clears it, closing the Dashy window clears it, **Keep screen on** keeps the display lit, closing the lid still sleeps; **Power mode**: the picker matches Settings → System → Power, changing it from the phone changes Settings, and on a desktop or an unsupported laptop the picker is simply absent; a "look carefully" section for what can't be tested off the laptop (Core Audio sessions for Chrome with several tabs, session volume sticking, overlay scheme per power source).
- [ ] **Step 3: Run everything**

Run: `cd agent && npm test && npx tsc --noEmit && cd ../app && npx ng test --watch=false && npx ng build && npx ng build --configuration development && npm run check:layout`
Expected: all pass; `all layout checks passed` with the Controls page among the routes and no horizontal overflow or content under the dock.

- [ ] **Step 4: Commit**

```bash
git add PROTOCOL.md README.md docs/round-b-checklist.md app/e2e/layout-check.mjs
git commit -m "docs: Round B protocol, README and owner checklist; the phone check covers the new Controls cards"
```

- [ ] **Step 5: Ask the owner before publishing** — "Shall I publish test build v0.8.0-beta.1?" Only after a yes, start the release workflow (GitHub API dispatch of `release.yml` with `tag=v0.8.0-beta.1`, as for the earlier test builds).
