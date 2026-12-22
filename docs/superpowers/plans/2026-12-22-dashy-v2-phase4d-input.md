# Dashy v2 Phase 4, Round D: Presentation remote, Touchpad and Keyboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drive the laptop from the phone: a presentation remote (Previous/Next, timer, black screen), a full-screen touchpad (move, click, right-click, scroll, drag), and a keyboard (any text including Arabic, special keys, sticky modifiers), with nothing ever left stuck.

**Architecture:** The agent gets an `input.ts` hub (validation, clamping, allow-list, ordering, coalescing, release-on-disconnect) in front of an `InputSink`; the Windows sink is a **second, input-only PowerShell helper** (own process, started lazily, closed when idle) so input can never delay the existing serial helper. Mouse movement travels as a new fire-and-forget WebSocket message `{type:'in', …}`; key presses, text and buttons are normal request/reply commands. On the phone, a pure gesture recogniser and a move batcher feed a Touchpad page; a Presentation page sends keys.

**Tech Stack:** Node + TypeScript agent (`node:test` via tsx, a PowerShell `SendInput` helper), Angular 22 + Capacitor 9 app (vitest via `ng test`), Playwright (layout check + a real touch end-to-end check).

**Spec:** `docs/superpowers/specs/2026-12-22-dashy-v2-phase4d-input-design.md`.

## Global Constraints

- Agent tests: `cd agent && npm test` (focused: `npx tsx --test test/<file>.test.ts`; `npx tsc --noEmit` stays clean). App tests: `cd app && npx ng test --watch=false` (focused: `--include src/app/<file>.spec.ts`); builds `npx ng build` and `npx ng build --configuration development`; `npm run check:layout` must pass (development build first).
- **Windows code cannot run here.** It is tested through injected fakes, a fixture worker, and text checks of the script, then by the owner on the real laptop. Any C# in the helper must compile under Windows PowerShell 5.1 (C# 5, no unused variables/fields, no `$` or backticks inside the C#, `"@` at column 0); a compile error there must never break the *existing* helper, which is why the input helper is a separate process and separate script.
- **Protocol (exact):**
  - Fast path, no reply, accepted only after login: `{ type:'in', k:'move', dx:int, dy:int }`, `{ type:'in', k:'scroll', dx:int, dy:int }`, `{ type:'in', k:'btn', b:'left'|'right', down:boolean }`. `dx`/`dy` clamped to ±1000 (scroll ±50). A message that fails validation is ignored: no error reply, no disconnect.
  - Commands (reply, default timeouts agent 5 s / phone 6 s): `input.key {key, mods?}`, `input.text {text}` (≤ 500 characters), `input.click {b:'left'|'right', double?:boolean}`, `input.release` (no arguments). `CmdArgs` gains `key?: string; mods?: string[]; b?: string; double?: boolean`.
  - `key` allow-list (exact ids): `a`–`z`, `0`–`9`, `Space`, `Enter`, `Tab`, `Esc`, `Backspace`, `Delete`, `Up`, `Down`, `Left`, `Right`, `Home`, `End`, `PageUp`, `PageDown`, `F1`–`F12`; `mods` any of `ctrl`, `alt`, `shift`, `win` (no duplicates).
  - Messages (exact): "Which key?" (bad/missing key), "That key isn't allowed." (not in the allow-list), "Which modifier keys?" (bad `mods`), "Type something first." (empty `text`), "That's too much to type at once." (> 500 characters), "Which button?" (bad `b`), "The laptop can't keep up with typing — wait a moment." (typing queue full), "Remote input isn't available on this laptop." (no sink).
- **Never stuck:** `releaseAll()` runs when the last authorised phone disconnects, when `input.release` arrives, and when the input helper restarts. The phone calls `input.release` when the Touchpad or Presentation page is destroyed, when the page is hidden (`visibilitychange`) and when it goes offline; it also clears its own held state.
- **Never delayed:** only mouse `move`/`scroll` may be coalesced (deltas summed); key presses and typed text are queued in order and never dropped, coalesced or reordered; the queue cap is 200 pending key/text operations.
- **Flood limits:** per socket, more than 300 `in` messages in one second → the excess are ignored (typed text is not an `in` message, so never affected).
- Presentation key mapping (exact): Next = `Right`, Previous = `Left`, Black screen = `b`, Start show = `F5`, End show = `Esc`.
- Phone rules from earlier phases: 48 px targets (the touchpad surface itself is exempt), glass look, motion off under reduced motion, nothing under the dock, component styles under the 8 kB budget, `overscroll-behavior` only on `html` (never `body`), `touch-action: none` only on the touchpad surface (not on the page), text rendered with `{{ }}` only, polling/timers stop on destroy.
- Commit after every task on `claude/affectionate-hopper-7s40sv`; never push tags (publishing waits for the owner's yes).

## Testing strategy (the owner asked for this to be tested well)

1. **Pure logic first, table-driven:** the gesture recogniser and move batcher are plain classes tested with scripted pointer sequences (including jitter, slow taps, two fingers, a finger lifted early); the agent hub with a fake sink.
2. **Real-socket integration on the agent:** a real `startServer` with the fake sink — pre-login `in` is ignored, garbage never crashes or moves, ordering of typed text across many messages, coalescing conserves the total delta, flood cap, release on last disconnect.
3. **A fuzz-style test:** several thousand random/hostile messages (huge numbers, NaN, strings, nested objects, wrong types) thrown at parse + hub + dispatcher; the agent stays alive, the sink only ever sees clamped integers and allow-listed keys.
4. **Windows script:** text checks (functions, flags, allow-list ids, Unicode flag, no `$`/backtick in the C#) plus a fixture worker that proves the lazy-start / idle-close / restart-releases logic without Windows.
5. **Phone components:** specs with synthetic pointer events and fake timers; release-on-leave/hide/offline asserted.
6. **A real touch end-to-end check** in `app/e2e/layout-check.mjs` using Chromium's touch input (`Input.dispatchTouchEvent`) against the agent running in FAKE mode with a fake input log: finger move → the log shows summed `move` deltas; tap → click; two-finger drag → scroll; leaving the page → release. A lost or stuck event fails the check.
7. **The owner's checklist** (`docs/round-d-checklist.md`) includes a "feel" test for latency and a stuck-key test.

## Review Focus

1. **A modifier or mouse button stuck down** after the phone leaves, the page closes, the app backgrounds, the link drops or the helper dies. Pinned in Tasks 2, 3 and 5.
2. **A tap that moves the pointer, or a scroll that clicks**: finger jitter below the threshold must not move or click wrongly; a two-finger tap must not also produce a left click; the second finger landing must cancel a pending single-finger click. Pinned in Task 4.
3. **Typed text corrupted or reordered** (fast typing, Arabic, emoji/surrogate pairs, newlines, characters sent while the helper restarts). Pinned in Tasks 1 and 3.
4. **A hostile or buggy client**: wild numbers, floods, unknown keys, oversized text, `in` before login. Pinned in Tasks 1 and 2.
5. **The page itself fighting the finger**: pull-to-refresh, text selection, long-press menu, page scroll or the dock stealing touches over the pad; the keyboard covering the special-key row. Pinned in Tasks 5 and 7.

---

### Task 1: The input hub on the agent

**Files:**
- Create: `agent/src/input.ts`, `agent/test/input.test.ts`
- Modify: `agent/src/protocol.ts` (CMDS `'input.key' | 'input.text' | 'input.click' | 'input.release'`, `CmdArgs` additions, the `InMsg` type), `agent/src/controls.ts` (dispatcher option `input?: InputHub`, four cases), `agent/test/controls.test.ts`

**Interfaces:**
- Produces (`protocol.ts`): `export type InMsg = { type:'in'; k:'move'|'scroll'; dx:number; dy:number } | { type:'in'; k:'btn'; b:'left'|'right'; down:boolean }`; `export type KeyId` (the allow-list as a string-literal union) and `export const KEYS: readonly KeyId[]`, `export const MODS = ['ctrl','alt','shift','win'] as const`.
- Produces (`input.ts`):
  - `type InputSink = { move(dx:number, dy:number): void; scroll(dx:number, dy:number): void; button(b:'left'|'right', down:boolean): void; key(key:KeyId, mods:string[]): Promise<void>; text(s:string): Promise<void>; releaseAll(): Promise<void> }` (`move`/`scroll`/`button` are fire-and-forget).
  - `type InputHub = { fast(m: unknown): void; key(a:{key:unknown; mods?:unknown}): Promise<void>; text(t:unknown): Promise<void>; click(a:{b:unknown; double?:unknown}): Promise<void>; release(): Promise<void> }`
  - `createInput({ sink, now?, queueMax?: number }): InputHub` and `fakeInputSink(): InputSink & { log: unknown[] }`.

- [ ] **Step 1: Failing hub tests** (`input.test.ts`, fake sink): `fast` with a valid move forwards **integers** clamped to ±1000 (e.g. `dx: 99999` → `1000`, `dx: 3.7` → `4`, NaN/Infinity/strings/objects → ignored, nothing reaches the sink); scroll clamps to ±50; `btn` forwards only `left`/`right` with a boolean `down`, everything else ignored; unknown `k`, missing fields, arrays, `null`, strings are ignored without throwing; more than 300 `fast` calls within one fake second → the excess ignored and the count resets the next second; `key({key:'a', mods:['ctrl']})` reaches the sink with `('a', ['ctrl'])`; unknown key → "That key isn't allowed."; missing/non-string key → "Which key?"; duplicate or unknown mods or non-array → "Which modifier keys?"; `text` rejects empty → "Type something first.", > 500 characters → "That's too much to type at once.", non-string → "Type something first."; typed text of `"مرحبا 👋\nhi"` reaches the sink unchanged and whole; `click({b:'left'})` produces `button(left,true)` then `button(left,false)` in order, `double:true` produces that pair twice; bad `b` → "Which button?"; **ordering**: 50 mixed `key`/`text`/`click` calls started without awaiting reach the sink in call order; **queue cap**: with a sink whose `key` never resolves and `queueMax: 3`, the fourth pending call rejects with "The laptop can't keep up with typing — wait a moment." and the earlier three are untouched; a sink that rejects does not block the next queued call (error surfaces to its own caller only); `release()` calls `sink.releaseAll()` even while a key promise is pending.
- [ ] **Step 2: Implement** `createInput`, the protocol additions and the dispatcher cases (`input.key`, `input.text`, `input.click`, `input.release`; missing hub → "Remote input isn't available on this laptop."). Dispatcher tests for each case, each bad argument and the missing hub; assert `input.release` and `input.click` are NOT subject to the disruptive-command cooldown (typing a double-click twice quickly must work).
- [ ] **Step 3: Fuzz test** (`input.test.ts`, deterministic seeded generator, ≥ 5 000 iterations): random values of every type thrown at `fast`, `key`, `text`, `click` through the dispatcher; assert no uncaught exception, and that every call the sink saw has integer deltas within the clamp, a key from the allow-list and text ≤ 500 characters.
- [ ] **Step 4: Run** `cd agent && npm test && npx tsc --noEmit` — all pass. Commit: `git commit -m "agent: input hub (validated, clamped, ordered remote input) and its commands"`.

---

### Task 2: The fast path on the server, and never stuck

**Files:**
- Modify: `agent/src/protocol.ts` (`ClientMsg` gains the `in` variant; `parseClientMsg` parses it), `agent/src/server.ts` (route `in` messages for authed sockets; release when the last phone disconnects), `agent/src/main.ts` (create the hub with the fake sink off-Windows; pass it to the dispatcher and the server), `agent/test/server.test.ts`

**Interfaces:**
- Consumes: `InputHub` (Task 1).
- Produces: `ServerOpts.input?: InputHub`; the server calls `input.fast(msg)` for each authed `in` message and `input.release()` when `authed` becomes empty.

- [ ] **Step 1: Failing server tests** (real `startServer`, real WebSocket client, fake sink via `createInput`): an `in` message **before hello** is ignored and the socket is closed as unauthorized exactly like any other pre-login message; after login `move` messages reach the sink; **coalescing conserves the total**: 600 `move {dx:1, dy:2}` messages sent back-to-back arrive as fewer-or-equal sink calls whose summed dx is 600 and dy 1200 (no loss, no invention); garbage JSON, wrong types, huge numbers and a 5 KB `in` message from an authed socket never close the socket or reach the sink; an `in` message larger than 4 KB before login is still refused by the pre-login size limit; typed `input.text` messages sent over the socket while 2 000 `move` messages stream arrive complete and in order; **disconnect releases**: press `btn left down`, close the socket → the sink's `releaseAll` was called; with two phones connected, closing one does **not** release, closing the last does; the flood cap (300/s) drops excess `in` messages but never an `input.text` command.
- [ ] **Step 2: Implement** the parse + routing + release-on-last-disconnect. `parseClientMsg` returns `{type:'in', …}` only for the three valid shapes (shape check only — values are validated by the hub).
- [ ] **Step 3: Wire `main.ts`** (`createInput({ sink: win ? win.input : fakeInputSink() })`); in FAKE mode, when the environment variable `DASHY_FAKE_INPUT_LOG` names a file, the fake sink appends one JSON line per sink call to it (used by the end-to-end check in Task 7).
- [ ] **Step 4: Run** `cd agent && npm test && npx tsc --noEmit` — all pass. Commit: `git commit -m "agent: fast input path (in messages), flood cap and release on last disconnect"`.

---

### Task 3: The Windows input helper

**Files:**
- Create: `agent/src/inputScript.ts` (exports `INPUT_PS1`), `agent/src/windowsInput.ts`, `agent/test/inputScript.test.ts`, `agent/test/windowsInput.test.ts`, `agent/test/fixtures/input-worker.mjs`
- Modify: `agent/src/worker.ts` (add `fire(op, extra?)` — writes one JSON line and returns immediately, no pending entry, no timeout), `agent/test/worker.test.ts`, `agent/src/windows.ts` (`windowsBackend()` also returns `input: InputSink`), `agent/test/windows.test.ts`

**Interfaces:**
- Consumes: `InputSink`, `KeyId`, `createWorker`.
- Produces: `windowsInputSink(o: { spawn: () => Worker; idleMs?: number; setTimer?; clearTimer? }): InputSink` — starts the helper lazily on the first call, restarts it if it died (and calls its `releaseAll` first thing), closes it after `idleMs` (default 120 000) with no input.

- [ ] **Step 1: `worker.ts` `fire`** — failing test first: `fire` writes a line, never rejects, never adds a pending entry (a later `call` still matches its own id), and writing to a dead helper does not crash.
- [ ] **Step 2: `INPUT_PS1` script** with its own `Add-Type` block (separate from `WORKER_PS1`): `SendInput` P/Invoke with the `INPUT`/`MOUSEINPUT`/`KEYBDINPUT` structs; ops `move {dx,dy}` (relative, `MOUSEEVENTF_MOVE`), `scroll {dx,dy}` (`MOUSEEVENTF_WHEEL` / `HWHEEL`, notches × 120), `btn {b,down}`, `key {id, key, mods}` (virtual-key table for exactly the allow-list; modifiers pressed first, released after), `text {id, text}` (each UTF-16 code unit as a `KEYEVENTF_UNICODE` key down/up pair so Arabic and surrogate pairs work; `\n` becomes Enter), `release {id}` (releases ctrl/alt/shift/win and both mouse buttons). `move`/`scroll`/`btn` write **no reply**; `key`/`text`/`release` reply `{id, ok}`; any exception in a reply op returns `{id, ok:false, error}` and the loop continues. UTF-8 stdin/stdout like the existing script. Header comment says UNVERIFIED on real hardware, like `winScript.ts`.
- [ ] **Step 3: Text tests** (`inputScript.test.ts`): contains `SendInput`, `KEYEVENTF_UNICODE`, `MOUSEEVENTF_WHEEL`, `MOUSEEVENTF_HWHEEL`; has a virtual-key mapping for **every** id in `KEYS` (assert by iterating `KEYS`); modifiers and both mouse buttons released in `release`; **no `$` and no backtick between the C# `@"` and `"@`**, `"@` at column 0, no `using` of a namespace not referenced (unused-warning guard), braces balance; it does not touch `WORKER_PS1`.
- [ ] **Step 4: `windowsInputSink`** with the fixture worker (`input-worker.mjs`: records every line to stdout as a reply or to a file, can be told to die): tests for lazy start (no process before the first call), one process reused across calls, ordering of `key`/`text` replies, `releaseAll` sent on restart after a death, idle close after `idleMs` (fake timers) and a fresh start afterwards, a call during a restart waits for the new helper, `move` after idle close restarts without losing the delta, a helper that never replies to `key` rejects within the worker's 5 s limit with the plain message and the next call still works.
- [ ] **Step 5: Wire** `windowsBackend().input`; `windows.test.ts` checks it exists and uses `INPUT_PS1` (not `WORKER_PS1`).
- [ ] **Step 6: Run** `cd agent && npm test && npx tsc --noEmit` — all pass. Commit: `git commit -m "agent: Windows input helper (SendInput, Unicode typing, lazy start, idle close, release on restart)"`.

---

### Task 4: Phone fast send, the gesture recogniser and the move batcher

**Files:**
- Create: `app/src/app/gestures.ts`, `app/src/app/gestures.spec.ts`, `app/src/app/move-batcher.ts`, `app/src/app/move-batcher.spec.ts`
- Modify: `app/src/app/connection.ts` (+ `connection.spec.ts`)

**Interfaces:**
- Produces: `Connection.sendFast(msg: object): boolean` — sends `JSON.stringify(msg)` when `state() === 'online'` and the socket is open, returns whether it sent; no id, no pending entry, no timeout.
- Produces (`gestures.ts`): `type PadEvent = { type:'down'|'move'|'up'|'cancel'; id:number; x:number; y:number; t:number }`; `type PadAction = { a:'move'; dx:number; dy:number } | { a:'scroll'; dx:number; dy:number } | { a:'click'; b:'left'|'right' } | { a:'down'; b:'left' } | { a:'up'; b:'left' }`; `createGestures(opts?: { tapMs?: number; slop?: number; dragHoldMs?: number; scrollStep?: number }, emit: (a: PadAction) => void): { feed(e: PadEvent): void; reset(): void }`. Defaults (builder may tune within reason, tests use the defaults): `tapMs` 220, `slop` 6 px, `dragHoldMs` 350 (the window after a tap in which touching again starts a drag), `scrollStep` 14 px per notch.
- Produces (`move-batcher.ts`): `createBatcher(o: { send:(dx:number, dy:number)=>void; speed:()=>number; intervalMs?:number; schedule?: (fn:()=>void, ms:number)=>unknown; cancel?:(h:unknown)=>void }): { add(dx:number, dy:number): void; flush(): void; stop(): void }` — accumulates float deltas × speed (× a light acceleration for fast moves), sends integer deltas at most every ~16 ms, carries the fractional remainder to the next batch so slow movement is not lost, never sends `0,0`.

- [ ] **Step 1: `connection.spec.ts` (failing first):** `sendFast` sends the JSON while online, returns `false` and sends nothing while not online, never adds to `pending`.
- [ ] **Step 2: `gestures.spec.ts` (failing first, scripted sequences with the defaults):** one finger drag of 40 px → `move` actions whose summed dx/dy equal the finger delta; a down/up under `tapMs` with < `slop` movement → exactly one `click left` and no `move`; a down/up with 3 px of jitter → a click and no moves, with 8 px of movement → moves and **no** click; a slow press (> `tapMs`) and release without movement → no click; two fingers down together and up together within `tapMs` with little movement → exactly one `click right` and **no** left click even though the first finger touched first; the second finger landing while one finger is down cancels any pending single-finger click; two fingers dragging vertically 28 px → `scroll` with dy of 2 notches (and dx 0), horizontal → dx; two-finger scroll never emits `move`; **drag**: tap, then touch again within `dragHoldMs` and move → `down left`, `move`s, and `up left` on release; touching again after `dragHoldMs` is an ordinary move; a `cancel` event during a drag emits `up left` (never leaves the button down); `reset()` during a drag emits `up left`; three fingers → ignored (no actions); lifting fingers out of order never throws and never emits a click with a stale position.
- [ ] **Step 3: `move-batcher.spec.ts` (failing first, fake scheduler):** 100 `add(0.4, 0)` calls → summed sent dx is exactly 40 (remainder carried, none lost); sends at most one batch per interval; a speed of 2 doubles the total; acceleration makes a fast flick move farther than the same distance slowly (state the rule in the test name); `flush()` sends immediately; `stop()` cancels the timer and sends nothing more; never sends `0,0`.
- [ ] **Step 4: Implement** `sendFast`, `createGestures`, `createBatcher` to pass. Commit: `git commit -m "app: sendFast, gesture recogniser and move batcher (fully unit-tested)"`.

---

### Task 5: The Touchpad page and keyboard

**Files:**
- Create: `app/src/app/pages/touchpad.page.ts`, `app/src/app/pages/touchpad.page.spec.ts`, `app/src/app/keyboard-keys.ts`, `app/src/app/keyboard-keys.spec.ts`
- Modify: `app/src/app/sections.ts` (`SectionId` gains `touchpad` ("Touchpad", path `/touchpad`); `HOME_GRID` gains `'touchpad'` before `'controls'`), `app/src/app/app.routes.ts` (+ `app.routes.spec.ts`), `app/src/app/dock-prefs.spec.ts` / `home.page.spec.ts` as needed for the new grid length, `app/src/app/protocol.ts` (types)

**Interfaces:**
- Consumes: `createGestures`, `createBatcher`, `Connection.sendFast`, `Session.run`, `PageHead`.
- Produces: `keyboard-keys.ts`: `type Sticky = { ctrl:boolean; alt:boolean; shift:boolean; win:boolean }`; `createSticky(): { state: Sticky; tap(m: keyof Sticky): void; consume(): string[]; clear(): void }` (a modifier tapped once is armed for exactly one key then clears; tapped twice cancels).

- [ ] **Step 1: `keyboard-keys.spec.ts` (failing first):** arm ctrl → `consume()` returns `['ctrl']` once, then `[]`; arm ctrl+shift → both; tap twice → disarmed; `clear()` clears all.
- [ ] **Step 2: `touchpad.page.spec.ts` (failing first, synthetic pointer events, fake timers, fake connection):** a one-finger drag over the pad sends `{type:'in',k:'move',…}` through `sendFast` with summed deltas equal to the (speed-scaled) finger movement; a tap sends `input.click {b:'left'}`; a two-finger tap sends `input.click {b:'right'}`; a two-finger vertical drag sends `scroll`; the on-screen Left/Right buttons send `btn down` on pointerdown and `btn up` on pointerup/cancel/leave and **never leave a button down** (pointercancel and lostpointercapture release it); the speed control (Slow/Normal/Fast, `role="radiogroup"`) changes the multiplier and is remembered in `localStorage`; the Keyboard button reveals a text input whose typed characters are sent with `input.text` (one call per input event, Arabic/emoji preserved) and clears the field; Enter/Backspace/Tab/Esc/Delete/arrow buttons send `input.key`; with Ctrl armed, tapping a key sends `mods:['ctrl']` once; **release**: destroying the page, a `visibilitychange` to hidden, and the link going offline each send `input.release` (when possible) and reset the gestures; the pad has `touch-action: none` and the page outside the pad does not; targets other than the pad are ≥ 48 px; the pad renders no program text; `Session.run` failures show the agent's message as a toast (not for fast sends).
- [ ] **Step 3: Implement** the page (full-height glass pad inside the page scroll area; Left/Right buttons under it; Keyboard + special-key row + sticky modifiers; speed control; short help line "Two fingers scroll or right-click. Tap, then touch again and drag to drag."), the `touchpad` section (icon path of your choosing), route, Home grid card, dock availability. Keep `user-select: none`, `-webkit-touch-callout: none` and `touch-action: none` on the pad only; when the keyboard is open, make sure the special-key row stays visible above the on-screen keyboard (use `visualViewport` resize to lift it).
- [ ] **Step 4: Run** `cd app && npx ng test --watch=false && npx ng build` — all pass, no budget warnings. Commit: `git commit -m "app: Touchpad page with keyboard, sticky modifiers and release-on-leave"`.

---

### Task 6: The Presentation remote

**Files:**
- Create: `app/src/app/pages/remote.page.ts`, `app/src/app/pages/remote.page.spec.ts`, `app/src/app/presentation-timer.ts`, `app/src/app/presentation-timer.spec.ts`
- Modify: `app/src/app/sections.ts` (`SectionId` gains `remote` ("Remote", path `/remote`); `HOME_GRID` gains `'remote'` before `'touchpad'`), `app/src/app/app.routes.ts` (+ spec), grid-length specs as in Task 5

**Interfaces:**
- Produces: `PresentationTimer` (root service, so it keeps running while you navigate): `elapsed: Signal<number>` (seconds), `running: Signal<boolean>`, `start()`, `pause()`, `reset()`; `formatTimer(seconds: number): string` ("0:00", "12:05", "1:02:03") in `presentation-timer.ts`.

- [ ] **Step 1: `presentation-timer.spec.ts` (failing first, fake timers):** `formatTimer` for 0, 59, 60, 3599, 3600, 3661; start → elapsed counts up once a second; pause keeps the value; reset zeroes it and stops; start twice doesn't double-count; elapsed survives the page being destroyed (service is root).
- [ ] **Step 2: `remote.page.spec.ts` (failing first):** Next sends `input.key {key:'Right'}`, Previous `{key:'Left'}`, Black screen `{key:'b'}` (and its switch label/aria-pressed toggles locally), Start show `{key:'F5'}`, End show `{key:'Esc'}`; Previous and Next are each at least 25 % of the page's height region (assert via CSS class/size contract used by the layout check, e.g. `min-height: 22dvh`) and ≥ 48 px; a rapid triple tap on Next sends three keys in order; a failed key shows the agent's message as a toast and does not freeze the buttons; the timer shows and its Start/Pause/Reset work; leaving the page calls `input.release`; help text "Click the slide window on the laptop first if nothing happens." is shown.
- [ ] **Step 3: Implement** the page and service (big Previous on the left, Next on the right, timer row, Black screen switch, Start/End show buttons), the `remote` section, route and Home card; styles under budget.
- [ ] **Step 4: Run** `cd app && npx ng test --watch=false && npx ng build` — all pass. Commit: `git commit -m "app: Presentation remote page with a timer that outlives the page"`.

---

### Task 7: Docs, the real touch check, the owner's checklist

**Files:**
- Modify: `PROTOCOL.md` (the `in` messages with their limits, the four `input.*` commands, the allow-list, the messages, the release rules), `README.md` (Everyday use: Presentation remote, Touchpad, Keyboard), `app/e2e/layout-check.mjs` (`ROUTES` gains `remote` and `touchpad`; new check 9, below)
- Create: `docs/round-d-checklist.md`

- [ ] **Step 1: Document** exactly as in the Global Constraints.
- [ ] **Step 2: The end-to-end touch check** (new function in `layout-check.mjs`, uses the agent's FAKE mode with `DASHY_FAKE_INPUT_LOG=<temp file>`, a touch-enabled Playwright context and CDP `Input.dispatchTouchEvent`): open `/touchpad`; (a) one finger drag of ~120 px → the log's summed `move` deltas are non-zero and roughly proportional (within the speed multiplier ± 25 %); (b) a quick tap → one `down`/`up` left pair; (c) a two-finger tap → one right click and no left click; (d) a two-finger vertical drag → `scroll` entries and no `move`; (e) with the finger held down on the Left button then navigating away → the log ends with a release (no button left down); (f) the page does not scroll or pull-to-refresh while dragging on the pad, but a finger swipe on the page **outside** the pad still scrolls; (g) the keyboard button shows the text input and typing a string (including Arabic) puts exactly that text in the log in order; also `/remote` renders with Previous/Next each ≥ 25 % of the viewport height and clear of the dock, and the existing layout checks (no horizontal overflow, nothing under the dock, touch-scroll) pass on both new routes. If the check fails because of the new UI, fix the real cause (smallest change) and say so.
- [ ] **Step 3: Owner checklist** (`round-d-checklist.md`, same style as `round-c`-less earlier checklists: numbered steps with "You should see"): install over the current build (extract the laptop zip over the existing Dashy folder, keep `agent\config.json`); first confirm volume/mute/media still work (the existing helper is untouched); Presentation: open a PowerPoint or Google Slides show, Start show, Next/Previous move slides, Black screen toggles, End show, timer; Touchpad: pointer follows the finger with no noticeable lag ("feel" test: write your name on screen), tap clicks, two-finger tap right-clicks, two-finger drag scrolls a web page, tap-then-drag moves a window and selects text, speed Slow/Normal/Fast, Left/Right buttons; Keyboard: type English, Arabic, an emoji, Enter; Ctrl then C / V; Win then (nothing breaks); **stuck-key test**: hold Ctrl armed, leave the page, close the app mid-drag, turn off Wi-Fi mid-drag — the laptop's pointer and keys behave normally afterwards; first use after 3 minutes idle takes about half a second longer; things that cannot work (an app run as administrator, the lock screen, UAC) are listed; a "look carefully" section for what could not be tested off the laptop (SendInput, Unicode typing, wheel direction, the 2-minute idle close, restart release).
- [ ] **Step 4: Run everything**

Run: `cd agent && npm test && npx tsc --noEmit && cd ../app && npx ng test --watch=false && npx ng build && npx ng build --configuration development && npm run check:layout`
Expected: all pass; `all layout checks passed` including the touch end-to-end check and the `remote` and `touchpad` routes.

- [ ] **Step 5: Commit**

```bash
git add PROTOCOL.md README.md docs/round-d-checklist.md app/e2e/layout-check.mjs
git commit -m "docs: Round D protocol, README, owner checklist; a real touch end-to-end check for the touchpad"
```

- [ ] **Step 6: Ask the owner before publishing** — "Shall I publish test build v0.9.0-beta.1?" Only after a yes, start the release workflow (GitHub API dispatch of `release.yml` with `tag=v0.9.0-beta.1`, as for the earlier test builds).
