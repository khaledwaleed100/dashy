# Dashy v2 Phase 4, Round D: Presentation remote, Touchpad and Keyboard — Design

Date: 2026-12-22. Expands the first half of Phase 4 of `2026-12-20-dashy-v2-design.md`. Round E (screen peek, send files) is designed separately afterwards. Delivery: Round D is its own plan and test build (`v0.9.0-beta.1`).

## Intent and why
Run the laptop from the couch without getting up: advance slides, move the mouse, click, scroll and type from the phone. Success: the pointer follows a finger with no lag the owner notices, a presentation can be driven with big Previous/Next buttons, any text (including Arabic) can be typed, and nothing is left stuck (no held key, no held mouse button) when the phone leaves.

## Goals
1. **Presentation remote** page: big Previous and Next, a timer (start / pause / reset, counts up), Black screen toggle, Start show and End show. Works by sending keys, so PowerPoint and Google Slides both respond.
2. **Touchpad** page (full screen): one finger moves the pointer, a tap clicks, a two-finger tap right-clicks, a two-finger drag scrolls, a tap followed at once by a held drag drags (move windows, select text), and Left / Right buttons under the pad.
3. **Keyboard**: a button opens the phone's own keyboard; typed text is sent as the characters themselves; a row of special keys (Esc, Tab, Enter, Backspace, Delete, arrows) and sticky Ctrl / Alt / Shift / Win modifiers for shortcuts such as Ctrl+C.
4. A pointer-speed setting (Slow / Normal / Fast) remembered on the phone.

## Non-goals
- Phone volume buttons moving slides: Capacitor cannot intercept them without native Android code; left for a later native round.
- Remote desktop video (that is Screen peek, Round E), gestures with three or more fingers, a mouse-wheel hold, multi-monitor pointer limits, a Windows lock-screen or UAC prompt (Windows blocks injected input there).
- Games and anything needing raw input.

## Anti-goals (a failure even if it works)
- **Mouse movement delaying volume, music or the clipboard** (the existing helper is serial).
- **Stuck input**: a modifier or mouse button left down after the phone disconnects, the page closes, the app goes to the background, or the agent/helper dies.
- **Input before pairing**: nothing is accepted before the token check; the 4 KB pre-login limit still holds.
- **A flood**: a buggy or hostile client must not be able to move the pointer wildly (movement per batch is clamped), type unbounded text, or grow a queue without limit.
- **Silent loss of typed text**: typed characters are never dropped or reordered; only mouse movement may be coalesced.

## Constraints
- The agent is a normal logged-in user process: injected input reaches the user's desktop but not an elevated window, the lock screen or UAC prompts. The checklist says so.
- Windows code cannot run here: it is tested through an injected fake and by text checks of the script, then by the owner on the laptop.
- Phase 1–3 phone rules hold: 48 px targets (the touchpad itself is exempt), glass look, motion off under reduced motion, nothing under the dock, `overscroll-behavior` only on `html`, `touch-action: none` only inside the touchpad area, styles under the 8 kB budget, `npm run check:layout` passes with the new pages.
- Timeouts: no slow commands; everything uses the default (agent 5 s, phone 6 s).

## Approaches considered
**How the laptop receives input.** (A) A second, input-only PowerShell helper — **chosen by the owner**: separate process so input can never delay the existing helper; the same compile-in-PowerShell pattern as today; no new package. (B) A native-call package (`koffi`) from Node: lowest delay but a new dependency that cannot be proven to load here; if it fails the whole feature dies. Rejected. (C) Reuse the existing helper without waiting for replies: mouse moves would queue ahead of volume and clipboard requests. Rejected.

## The design

### Protocol
- **Fast path, no reply:** a new client message `{ type: 'in', k: 'move', dx, dy }`, `{ type: 'in', k: 'scroll', dx, dy }` (wheel notches, vertical and horizontal), `{ type: 'in', k: 'btn', b: 'left'|'right', down: boolean }`. Only accepted after login; a message that fails validation is ignored (never an error reply, never a disconnect). `dx`/`dy` are integers clamped to ±1000 per message (scroll ±50).
- **Normal commands (reply):** `input.key {key, mods?}` taps one key from a fixed allow-list (letters, digits, Esc, Tab, Enter, Backspace, Delete, arrows, Home, End, PageUp, PageDown, F1–F12, Space) with optional `mods` (any of `ctrl|alt|shift|win`); `input.text {text}` types text (max 500 characters per call) as Unicode characters; `input.click {b, double?}` for the on-screen buttons and taps; `input.release` releases every held key and button (also done by the agent when the last phone disconnects or the helper restarts).
- The presentation remote uses `input.key`: Next = Right, Previous = Left, Black screen = `b`, Start show = F5 (PowerPoint), Start in browser = Ctrl+F5 (Google Slides presents with Ctrl+F5; plain F5 only reloads a browser tab), End show = Esc.

### Agent
- `input.ts`: `InputSink` interface `{ move(dx,dy), scroll(dx,dy), button(b, down), key(key, mods), text(s), releaseAll() }` and an in-memory fake; `createInput({ sink, ... })` validates, clamps, allow-lists and rate-limits (coalesces `move`/`scroll` while the sink is busy by summing deltas; typed text and key presses are queued in order, never coalesced or dropped, with a queue cap that rejects with "The laptop can't keep up with typing — wait a moment." instead of growing).
- A second helper script `INPUT_PS1` (own C# block: `SendInput` for mouse move relative, wheel, buttons and keyboard with `KEYEVENTF_UNICODE` for characters and virtual-key codes for the allow-listed keys), started lazily on the first input, restarted if it dies, closed after 2 minutes of no input. It is a one-line-in, no-reply-needed loop for `move`/`scroll`/`btn`, and request/reply for key/text so the phone knows they were typed.
- Lifetime: when the last authorised phone disconnects, call `releaseAll()`.

### Phone
- New sections `remote` ("Remote", presentation) and `touchpad` ("Touchpad") with icons, routes, Home cards (Home grid grows; keep two rows of four by moving the least-used into Everything only if it no longer fits — the builder's call, but nothing goes under the dock) and dock availability.
- **Touchpad page**: a large glass pad; move events batched at most every ~16 ms (coalesced deltas, rounded, remainder carried); tap = left click, two-finger tap = right click, two-finger drag = scroll (natural direction setting is not offered), tap-then-hold-drag = drag; Left/Right buttons; Keyboard button opens a hidden text input (so the OS keyboard appears) plus the special-key row and sticky modifiers; sticky modifiers clear after one key or on a second tap. A pointer-speed control (Slow 0.8× / Normal 1.4× / Fast 2.2× with a light acceleration) remembered in `localStorage`.
- **Safety on the phone**: leaving the page, the app going to the background, or the link dropping calls `input.release` (best effort) and clears all local held state.
- **Presentation page**: two big buttons (≥ 25 % of the screen height each, Previous left, Next right), timer, Black screen switch (shows its state locally), Start show, Start in browser (Ctrl+F5) and End show (a 2 x 2 grid with Black screen, 48 px targets; the big buttons are `min-height: max(25dvh, 48px)`), and "Click here first if nothing happens" help text about the slide window needing to be in front.

## Testing
Test-first for: delta clamping and coalescing, ordered typed text, allow-list rejection, queue cap, release-on-disconnect, the pre-login rejection of `in` messages, the gesture recogniser (one finger move, tap, two-finger tap, two-finger scroll, tap-hold-drag, small jitter not clicking), delta batching and remainder carry, speed multiplier, sticky modifiers, release on leave/hide/offline, presentation key mapping and timer. Windows script by text checks and the owner's checklist. The layout check gains the two pages (pad inside the screen, buttons clear of the dock).

## Known risks
- Real-laptop latency over Wi-Fi varies; the batching and a second process should be enough but are only measured by the owner. The checklist asks for a feel test.
- `SendInput` into elevated windows or the lock screen is blocked by Windows by design.
- Arabic typed through Unicode input works for most apps; a few (some games, remote-desktop windows) ignore it.
- Closing the helper after 2 idle minutes means the first touch after a pause pays a short start-up (≈ 0.5 s).

## Left to the builder
Gesture thresholds (tap time, jitter distance, scroll step), exact acceleration curve, icon art, where the two new cards sit on Home, the internal shape of the fast-path coalescing, and the idle-close timer within the limit above.
