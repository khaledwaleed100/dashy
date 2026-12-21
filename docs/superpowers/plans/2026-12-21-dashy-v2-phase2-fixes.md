# Dashy v2 Phase 2: Fixes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make laptop → phone clipboard pictures work, give pairing a guided flow with specific fix-it messages and live status on both devices, and show YouTube sign-in results on the phone in a browser the owner chooses.

**Architecture:** On the agent, clipboard pictures live as temp files made by the PowerShell helper (full PNG + JPEG preview); only paths cross the helper's JSON pipe, phones get previews, and the full picture is fetched with `clip.get`. The server's `ready` message gains the laptop's name, the pairing page polls a loopback `/status`, and a short-lived "probe" on the phone classifies pairing failures. YouTube gets a browser registry (detection + per-browser Dashy profile), a sign-in watcher, and a broadcast hook so the agent can push `ytAccount` to phones.

**Tech Stack:** Node + TypeScript agent (`node:test` via tsx, PowerShell helper), Angular 22 + Capacitor 9 phone app (vitest via `ng test`), Playwright layout check.

**Spec:** `docs/superpowers/specs/2026-12-21-dashy-v2-phase2-design.md` (expands the Phase 2 section of `docs/superpowers/specs/2026-12-20-dashy-v2-design.md`).

## Global Constraints

- Agent tests: `cd agent && npm test` (focused: `cd agent && npx tsx --test test/<file>.test.ts`). App tests: `cd app && npx ng test --watch=false` (focused: `--include src/app/<file>.spec.ts`). App build: `cd app && npx ng build`.
- Windows-only code (PowerShell in `agent/src/winScript.ts`, `agent/src/windows.ts`, browser launch) is tested through fakes and text checks of the script, as the existing tests do; it is checked by hand on the owner's laptop.
- The PowerShell helper allows 5 s per request; no clipboard call may pass picture bytes through its JSON output.
- Messages: 4 KB before login, 16 MB after. Full pictures over 12 MB are sent as full-resolution JPEG (quality 0.92); over 16 MB even then → error "That picture is too big to send."
- Previews: JPEG, long side ≤ 1024 px, quality about 0.85. Temp folder `%TEMP%\dashy-clips\`, emptied at agent start. History: 20 items / 40 MB, counting each picture's **full file** size.
- Give up on a clipboard sequence after **3** failed reads; log `clipboard picture skipped after 3 failures`.
- Pairing probe: socket must open within **8 s**; a 1008 close with reason `unauthorized` before `ready` means "old code"; any other failure is "Something went wrong". A pairing is saved only after `ready`.
- Sign-in watch: every **1 s** for up to **5 minutes**.
- Browsers, in this order: Chrome, Edge, Brave, Opera, Vivaldi (ids `chrome`, `edge`, `brave`, `opera`, `vivaldi`). Profiles `agent/<id>-profile`, except Chrome keeps `agent/chrome-profile`. Remote-debugging port 9222; after switching, wait up to **5 s** for it to be free.
- Copy (verbatim from the spec):
  - Unreachable: "Can't reach your laptop. Make sure Dashy is running on it and both are on the same Wi‑Fi. If Windows asked about the firewall, allow Dashy on private networks. If the laptop restarted or changed Wi‑Fi, its address may have changed: scan its QR code again."
  - Old code: "That code is old. Scan the QR code on your laptop again."
  - Other: "Something went wrong while connecting. Try again."
  - Firefox line: "Firefox can't be controlled this way, so it isn't listed."
  - After a browser change: "Opens in a separate Dashy window of *{name}*. Sign in to Google there once."
  - Sign-in timeout: "Didn't see a sign-in yet. Finish it on your laptop, then tap *Check again*."
- Pairing codes from earlier versions keep working; an older agent (no `name` in `ready`) shows "Your laptop".
- Every phone screen keeps the Phase 1 rules: 48 px targets, nothing under the dock, motion off under reduced motion; `npm run check:layout` passes.
- Commit after every task on `claude/affectionate-hopper-7s40sv`; never push tags (publishing waits for the owner).

## Review Focus

1. **A copied picture while the laptop is busy** (big screenshot, helper slow): volume and music commands still answer within their normal time, and the picture either arrives or is skipped after 3 tries. Pinned in Task 1 (`poll` gives up; one failing read never blocks a second `poll` call from returning).
2. **Re-pair that fails** (wrong Wi‑Fi, old code): the existing pairing still works afterwards. Pinned in Task 5 (`pairWith` only after a successful probe; failed probe leaves `session.paired()` and storage untouched).
3. **A saved pairing whose code changed** (laptop reinstalled): the phone says "That code is old…" and shows the pair screen, instead of reconnecting forever. Pinned in Task 5 (Connection reports `badCode` on 1008/`unauthorized`; Session unpairs with that message).
4. **Switching browsers while the old Dashy window won't close:** a clear message, and the old browser keeps working. Pinned in Task 7 (`setBrowser` rejects with "Close the Dashy window of *X* and try again" when the port stays busy, and keeps the old choice).
5. **Deleting a clipboard picture or it falling off the history:** its temp files are removed; no files pile up. Pinned in Task 1 (fake file store records removals for `remove`, history overflow and `clearAll`).

---

### Task 1: Clipboard hub with picture files, previews, `clip.get` and give-up

**Files:**
- Modify: `agent/src/clipboard.ts`, `agent/src/protocol.ts`, `agent/src/controls.ts`, `agent/src/server.ts` (new option `clipFiles?: ClipFiles`, passed to the hub; without it the server uses an in-memory store, so tests and non-Windows runs keep working)
- Test: `agent/test/clipboard.test.ts`

**Interfaces:**
- Produces (in `clipboard.ts`):
  - `export type RawClip = { kind: 'text'; text: string } | { kind: 'image'; file: string; preview: string }` — `file`/`preview` are paths.
  - `export type ClipSource = { seq(): Promise<number>; read(): Promise<RawClip | null>; writeText(text: string): Promise<void>; writeImage(file: string): Promise<void>; importImage(dataUrl: string): Promise<{ file: string; preview: string }>; jpegOf(file: string): Promise<string> }`
  - `export type ClipFiles = { read(path: string): Promise<Buffer>; size(path: string): Promise<number>; remove(path: string): Promise<void>; clearAll(): Promise<void> }`
  - `createClipboardHub(o: { source: ClipSource; files: ClipFiles; emit; now?; log?: (msg: string) => void })` with `poll()`, `send(c: ClipContent)`, `use(id)`, `remove(id)`, `get(id): Promise<{ image: string }>`, `snapshot()`.
  - `createFakeClipboard()` returns `{ source, files, copy(c: ClipContent), removed: string[] }` — an in-memory source + file store (images kept as data URLs keyed by fake paths; preview = same bytes) so the agent still runs off Windows.
  - Phone-facing `ClipItem` keeps its shape: picture items carry the **preview** data URL in `image`; the agent-only `file` path never leaves the agent.
- In `protocol.ts`: add `'clip.get'` to `CMDS`. In `controls.ts`: `case 'clip.get'` validates an integer `id` ("Which item?") and returns `clip().get(id)`.

- [ ] **Step 1: Write the failing tests**

```ts
test('hub: a laptop picture arrives as its preview; the full file stays on the agent', ...)
  // fake.copy image → poll → clipAdd item.image === preview data URL; JSON.stringify(item) has no 'file'
test('hub: get(id) returns the full picture; JPEG when the file is over 12 MB; error over 16 MB', ...)
  // sizes stubbed via files.size: 5e6 → PNG data URL from file; 13e6 → source.jpegOf used; jpeg 17e6 → rejects 'That picture is too big to send.'
test('hub: a phone picture is imported to a file and listed as a preview; use() writes the full file back', ...)
  // send({kind:'image', image}) → importImage called; later use(id) → writeImage(file) with the full path
test('hub: a read that never settles does not stop later polls from returning', ...)
  // Review Focus 1: read returns a never-resolving promise → a second poll() resolves promptly (no await on the stuck read) and the server's other commands are unaffected
test('hub: three failed reads of the same sequence skip it and log once; the next copy still arrives', ...)
  // read rejects ×3 for seq 2 → log called once with 'clipboard picture skipped after 3 failures'; 4th poll doesn't read seq 2; copy seq 3 → arrives
test('hub: history counts full file sizes and removes files of items that fall off, are deleted, or at clearAll', ...)
  // 3 pictures of 15 MB each → oldest dropped (clipDel) and its file + preview in fake.removed; remove(id) removes both files
test('dispatcher: clip.get validates the id and returns the full picture', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd agent && npx tsx --test test/clipboard.test.ts`
Expected: FAIL (new hub options / `get` missing).

- [ ] **Step 3: Implement the hub, fake, protocol and dispatcher changes**

Keep today's rules (first poll only notes the sequence; same-as-newest isn't re-added; own writes don't echo back). Item size = text length, or full file size from `files.size`. `get` returns `data:image/png;base64,…` for files ≤ 12 MB, else `jpegOf(file)` read back as `data:image/jpeg;base64,…`. Existing text tests must still pass unchanged.

- [ ] **Step 4: Run the agent suite**

Run: `cd agent && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add agent/src/clipboard.ts agent/src/protocol.ts agent/src/controls.ts agent/test/clipboard.test.ts
git commit -m "agent: clipboard pictures as temp files with previews, clip.get for the full picture, give up after 3 failures"
```

---

### Task 2: Windows clipboard backend (helper ops, files, start-up clean-up)

**Files:**
- Modify: `agent/src/winScript.ts`, `agent/src/windows.ts`, `agent/src/main.ts`
- Create: `agent/src/clipFiles.ts`
- Test: `agent/test/winScript.test.ts`, `agent/test/clipFiles.test.ts`

**Interfaces:**
- Consumes: `ClipSource`, `ClipFiles`, `RawClip` (Task 1).
- Produces:
  - Helper ops (all take/return paths, never image bytes): `clipGet` → `{ kind: 'text', text }` or `{ kind: 'image', file, preview }` (saves `<dir>\<guid>.png` and `<dir>\<guid>-p.jpg`); `clipSetImageFile { file }`; `clipPreview { file }` → preview path; `clipJpeg { file }` → full-resolution JPEG path. The temp dir is `Join-Path $env:TEMP 'dashy-clips'`, created if missing.
  - `export function nodeClipFiles(dir: string, fs = node:fs/promises): ClipFiles` in `clipFiles.ts` — `clearAll` empties `dir`; `remove` ignores a missing file.
  - `windowsBackend()`'s `clipboard` implements the new `ClipSource`: `importImage(dataUrl)` decodes the data URL in Node, writes `<dir>/<uuid>.<ext>`, then asks the helper for `clipPreview`.
  - `main.ts` passes `nodeClipFiles(join(tmpdir(), 'dashy-clips'))` on Windows and calls `clearAll()` before starting.

- [ ] **Step 1: Write the failing tests**

```ts
test('worker script: clipGet saves files and never returns image bytes', ...)
  // WORKER_PS1 contains "'clipGet'", "dashy-clips", ".Save(" with Png and Jpeg; does not contain 'ToBase64String' inside the clipGet block
test('worker script knows clipSetImageFile, clipPreview and clipJpeg; preview long side is 1024', ...)
test('nodeClipFiles: reads, sizes, removes (missing file is fine), clearAll empties the folder', ...)
  // uses a real temp dir under os.tmpdir()
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd agent && npx tsx --test test/winScript.test.ts test/clipFiles.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the helper ops, `nodeClipFiles`, the Windows `ClipSource` and the wiring**

Preview: scale to long side ≤ 1024 with high-quality bicubic, JPEG quality 85 via an `EncoderParameter`. `clipJpeg`: same encoder at quality 92, full size. Keep the `ExcludeClipboardContentFromMonitorProcessing` check.

- [ ] **Step 4: Run the agent suite and start the fake agent once**

Run: `cd agent && npm test && FAKE=1 NO_BROWSER=1 timeout 5 npx tsx src/main.ts; echo exit=$?`
Expected: tests PASS; the agent prints its pairing code and exits by timeout (`exit=124`) without errors.

- [ ] **Step 5: Commit**

```bash
git add agent/src agent/test
git commit -m "agent: Windows clipboard pictures go through temp files (PNG + JPEG preview); folder cleaned at start"
```

---

### Task 3: Phone clipboard uses previews and fetches the full picture

**Files:**
- Modify: `app/src/app/clipboard-tab.ts`, `app/src/app/protocol.ts` (nothing new in `ClipItem`; add a `ClipFull = { image: string }` type)
- Test: `app/src/app/clipboard-tab.spec.ts` (create)

**Interfaces:**
- Consumes: `clip.get { id }` → `{ image: string }` (Task 1).

- [ ] **Step 1: Write the failing tests**

```ts
it('Copy to phone fetches the full picture first and shows the card busy meanwhile', ...)
  // send('clip.get',{id}) called; card has aria-busy="true" until it resolves; clipboard.write called with a PNG blob
it('Save fetches the full picture and shares it', ...)
it('a failed fetch shows the agent message as a red toast and clears the busy state', ...)
it('text items still copy without a fetch', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/clipboard-tab.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** — `copyToPhone` / `save` call `session.run('clip.get', { id })` (via the existing `cmd` helper) for pictures, then reuse today's PNG conversion / share code on the returned data URL. One busy card at a time (`busyId` signal); its buttons are disabled while busy.

- [ ] **Step 4: Run the app suite**

Run: `cd app && npx ng test --watch=false`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/src/app
git commit -m "app: clipboard list shows previews; Copy and Save fetch the full picture"
```

---

### Task 4: Agent pairing info and live pairing page

**Files:**
- Modify: `agent/src/protocol.ts`, `agent/src/server.ts`, `agent/src/pairingPage.ts`, `agent/src/main.ts`
- Test: `agent/test/server.test.ts`, `agent/test/pairingPage.test.ts`

**Interfaces:**
- Produces:
  - `ServerMsg` `{ type: 'ready'; name?: string; version?: string }`.
  - `ServerOpts.info?: { name: string; version: string }`; `startServer` resolves `{ port, close(), phones(): number, broadcast(m: ServerMsg): void }` (`broadcast` is used by Task 8).
  - `startPairingPage(payload, port = 8788, status: () => { phones: number } = () => ({ phones: 0 }))`; `GET /status` → JSON `{ phones }` with `Cache-Control: no-store`, loopback only like `/`.
  - The page polls `/status` every 1000 ms and swaps "Waiting for your phone…" for "Phone connected ✓ — you can close this tab" when `phones > 0`.
  - `main.ts`: `info = { name: os.hostname(), version: <agent/package.json version> }`.

- [ ] **Step 1: Write the failing tests**

```ts
test('ready carries the laptop name and version', ...)       // startServer({ info: {name:'LAPTOP', version:'0.1.0'} }) → first message deepEqual {type:'ready', name:'LAPTOP', version:'0.1.0'}
test('phones() counts logged-in phones only', ...)           // 0 → hello → 1 → close → 0; a wrong-token socket never counts
test('broadcast reaches every logged-in phone', ...)
test('pairing page /status returns the phone count; the page polls it', ...)  // fetch /status → {phones: 2}; html contains "/status" and "Waiting for your phone"
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd agent && npx tsx --test test/server.test.ts test/pairingPage.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the agent suite**

Run: `cd agent && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add agent/src agent/test
git commit -m "agent: ready names the laptop; pairing page shows live when the phone connects"
```

---

### Task 5: Phone pairing flow, failure messages and code-changed handling

**Files:**
- Create: `app/src/app/pair-probe.ts`, `app/src/app/pair-probe.spec.ts`
- Modify: `app/src/app/connection.ts`, `app/src/app/connection.spec.ts`, `app/src/app/session.ts`, `app/src/app/session.spec.ts`, `app/src/app/pages/pair.page.ts`, `app/src/app/app.html` (offline notice copy), `app/src/app/protocol.ts`
- Test: `app/src/app/pages/pair.page.spec.ts` (create)

**Interfaces:**
- Consumes: `ready.name` (Task 4).
- Produces:
  - `export type ProbeStep = 'opening' | 'checking' | 'done'`; `export type ProbeResult = { ok: true; name: string | null } | { ok: false; reason: 'unreachable' | 'badCode' | 'other' }`
  - `export function probePairing(p: Pairing, onStep: (s: ProbeStep) => void, opts?: { socketFactory?: (url: string) => WebSocket; openTimeoutMs?: number /* 8000 */; readyTimeoutMs?: number /* 6000 */ }): Promise<ProbeResult>` — opens, sends `hello`, resolves on `ready`, always closes its socket.
  - `export const PAIR_MESSAGES: Record<'unreachable' | 'badCode' | 'other', string>` with the three Global Constraints strings.
  - `Connection.laptopName: Signal<string | null>` (from `ready.name`), `Connection.badCode: Signal<boolean>` (set on a 1008 close with reason `unauthorized` before `ready`; reconnecting stops).
  - `Session.pairWith(p: Pairing, name?: string | null)` stores the name under localStorage `laptop-name` (cleared on unpair); `Session.laptopName: Signal<string>` ("Your laptop" when unknown; updated from `conn.laptopName()`); when `conn.badCode()` turns true, Session calls `unpair()` and sets `error` to `PAIR_MESSAGES.badCode`.
  - Pair page: three steps with a progress bar (titles: "Start Dashy on your laptop", "Scan the QR code", "Connecting"); step 3 shows *Laptop found* (after open) → *Checking the code* → *Connected ✓*; on success waits 600 ms then goes to `/home`; on failure shows the message with **Try again** (unreachable/other) or **Scan again** (badCode). Step 1 text: "Double-click *Start Dashy.bat*. A QR code opens in your browser."
  - Offline notice body uses `PAIR_MESSAGES.unreachable`.

- [ ] **Step 1: Write the failing tests**

```ts
// pair-probe.spec.ts (fake sockets)
it('reports opening → checking → done and returns the laptop name', ...)
it('unreachable when the socket does not open within 8 s', ...)          // fake timers
it('badCode on a 1008 close with reason "unauthorized" before ready', ...)
it('other on a 1008 close with another reason (login timeout)', ...)
it('always closes its socket', ...)
// session.spec.ts
it('a failed probe leaves an existing pairing untouched', ...)          // Review Focus 2: paired() and localStorage 'pairing' unchanged
it('a changed code on the saved pairing unpairs with the old-code message', ...) // Review Focus 3
it('remembers the laptop name; "Your laptop" when unknown', ...)
// connection.spec.ts
it('stops retrying and sets badCode on a 1008 unauthorized close', ...)
// pair.page.spec.ts
it('walks the three steps and lands on Home after success', ...)
it('shows the unreachable message with Try again', ...)
it('shows the old-code message with Scan again', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/pair-probe.spec.ts --include src/app/session.spec.ts --include src/app/connection.spec.ts --include src/app/pages/pair.page.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** — the pair page calls `probePairing` for both scan and paste; `pairWith` only on `ok`.

- [ ] **Step 4: Run the app suite**

Run: `cd app && npx ng test --watch=false`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/src/app
git commit -m "app: guided pairing with live status and specific fix-it messages; old codes are caught"
```

---

### Task 6: Settings → Pairing

**Files:**
- Modify: `app/src/app/pages/settings.page.ts`, `app/src/app/pages/pair.page.ts`, `app/src/app/app.routes.ts`
- Test: `app/src/app/pages/settings.page.spec.ts`, `app/src/app/app.routes.spec.ts`

**Interfaces:**
- Consumes: `Session.laptopName`, `Session.unpair()`, pair page (Task 5).
- Produces:
  - A "Pairing" card in Settings: laptop name, address (`host:port` parsed from the saved pairing URL), **Re-pair** and **Unpair this laptop** (moved into this card; same behaviour).
  - Route `/pair?again=1` allowed while paired (guard lets it through); the pair page shows a back arrow to `/settings` in that mode; success replaces the pairing and goes to `/home`; Back leaves the old pairing in place.

- [ ] **Step 1: Write the failing tests**

```ts
it('Settings shows the laptop name and address', ...)          // "LAPTOP" and "192.168.1.20:8787"
it('Re-pair opens the pair screen without forgetting the current pairing', ...)
it('the pair screen in re-pair mode goes back to Settings', ...)
it('paired users can open /pair?again=1 but not plain /pair', ...)  // routes spec
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/pages/settings.page.spec.ts --include src/app/app.routes.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the app suite**

Run: `cd app && npx ng test --watch=false`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/src/app
git commit -m "app: Settings shows the paired laptop with Re-pair and Unpair"
```

---

### Task 7: Browser choice on the agent

**Files:**
- Create: `agent/src/browsers.ts`, `agent/test/browsers.test.ts`
- Modify: `agent/src/chrome.ts`, `agent/src/config.ts`, `agent/test/config.test.ts`, `agent/src/youtube.ts`, `agent/src/fakeYouTube.ts`, `agent/src/controls.ts`, `agent/src/protocol.ts`, `agent/src/main.ts`

**Interfaces:**
- Produces:
  - `export type BrowserId = 'chrome' | 'edge' | 'brave' | 'opera' | 'vivaldi'`; `export const BROWSER_NAMES: Record<BrowserId, string>`; `export function findBrowsers(exists: (p: string) => boolean, env: Record<string, string | undefined>): { id: BrowserId; name: string; exe: string }[]` (fixed order; first existing path per browser; covers `ProgramFiles`, `ProgramFiles(x86)`, `LOCALAPPDATA` and, for Opera, `LOCALAPPDATA\Programs\Opera\opera.exe`); `export function profileDir(agentDir: string, id: BrowserId): string` (`chrome-profile` for Chrome, else `<id>-profile`).
  - `chrome.ts`: `connectBrowser(exe: string, profileDir: string, launch = true, port = 9222): Promise<Cdp>` (the old `connectChrome` behaviour); `closeBrowser(port = 9222): Promise<void>` (Browser.close through `/json/version`'s endpoint); `portBusy(port = 9222): Promise<boolean>`.
  - `Config` gains `browser?: BrowserId`; `saveConfig(dir: string, c: Config): void`.
  - `YouTube` gains `browsers(): Promise<{ id: BrowserId; name: string; current: boolean }[]>` and `setBrowser(id: BrowserId): Promise<void>`. `createYouTube(connect, opts)` keeps its shape; `main.ts` builds `connect` from the current choice (saved, else first of Chrome/Edge found). `setBrowser`: unknown or not installed → "That browser isn't installed on this laptop."; same id → no-op; otherwise drop the current connection, `closeBrowser()`, poll `portBusy()` up to 5 s, and if still busy reject with `Close the Dashy window of ${oldName} and try again.` and keep the old choice; on success save the config.
  - Commands `yt.browsers`, `yt.setBrowser { id }` (CmdArgs gains `browser?: string`, validated against `BrowserId`).
  - `fakeYouTube` lists Chrome and Edge and accepts `setBrowser`.

- [ ] **Step 1: Write the failing tests**

```ts
test('findBrowsers: fixed order, only installed ones, first matching path', ...)
test('profileDir: chrome keeps chrome-profile; others get <id>-profile', ...)
test('config: browser is saved and loaded; an unknown browser value is ignored', ...)
test('setBrowser: closes the old Dashy browser, waits for the port, saves the choice', ...)   // fakes for closeBrowser/portBusy/save
test('setBrowser: port still busy after 5 s → friendly error and the old choice stays', ...)  // Review Focus 4, fake clock
test('dispatcher: yt.browsers and yt.setBrowser are routed and validated', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd agent && npx tsx --test test/browsers.test.ts test/config.test.ts test/youtube.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** — inject `closeBrowser`, `portBusy`, `save` and a clock into the browser-switch code so the tests run without Windows.

- [ ] **Step 4: Run the agent suite**

Run: `cd agent && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add agent/src agent/test
git commit -m "agent: choose the YouTube browser (Chrome, Edge, Brave, Opera, Vivaldi), each with its own Dashy profile"
```

---

### Task 8: Sign-in watcher and `ytAccount` push

**Files:**
- Modify: `agent/src/youtubeScripts.ts`, `agent/src/youtube.ts`, `agent/src/fakeYouTube.ts`, `agent/src/protocol.ts`, `agent/src/main.ts`
- Test: `agent/test/youtube.test.ts`

**Interfaces:**
- Consumes: `startServer(...).broadcast` (Task 4).
- Produces:
  - `export type YtAccount = { signedIn: boolean; avatar: string | null; name: string | null }`; `ACCOUNT_JS` returns a `YtAccount` (avatar from the top-bar account button image; name only if present on the page without opening menus; otherwise null).
  - `YouTube.account(): Promise<YtAccount>`; `signIn()` opens the sign-in page and starts a watcher (every 1000 ms, up to 300 000 ms, one watcher at a time) that calls `opts.onAccount?.(a)` once when `signedIn` becomes true, or with the latest state when time runs out. `createYouTube` opts gain `onAccount?: (a: YtAccount) => void`, `signInPollMs?`, `signInTimeoutMs?`.
  - `ServerMsg` gains `{ type: 'ytAccount'; account: YtAccount; timedOut: boolean }`; `main.ts` wires `onAccount` → `broadcast`.

- [ ] **Step 1: Write the failing tests**

```ts
test('ACCOUNT_JS: signed-in flag plus avatar; name null when not on the page', ...)
test('signIn: pushes the account once as soon as sign-in is seen', ...)   // fake page flips to signed in on the 3rd check → onAccount called once with signedIn true
test('signIn: after 5 minutes pushes the latest state with timedOut', ...) // fake clock
test('a second signIn while watching does not start a second watcher', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd agent && npx tsx --test test/youtube.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the agent suite**

Run: `cd agent && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add agent/src agent/test
git commit -m "agent: watch YouTube sign-in and push the result to the phone"
```

---

### Task 9: Phone YouTube sign-in card and browser picker

**Files:**
- Modify: `app/src/app/youtube-tab.ts`, `app/src/app/connection.ts` (store `ytAccount`), `app/src/app/protocol.ts`
- Test: `app/src/app/youtube-tab.spec.ts` (create)

**Interfaces:**
- Consumes: `yt.account` / `ytAccount` push (Task 8), `yt.browsers` / `yt.setBrowser` (Task 7), `app-sheet` (Phase 1).
- Produces:
  - `Connection.ytAccount: Signal<{ account: YtAccount; timedOut: boolean } | null>`.
  - Account card states: signed out → **Sign in with Google**; after tapping → step card ("Sign-in page opened on your laptop" ✓, "Finish signing in there" with a spinner); on push with `signedIn` → "Signed in ✓" with the avatar (and name when known) and **Switch account**; on `timedOut` and still signed out → the timeout copy with **Check again** (calls `yt.account`).
  - "Plays in: *{name}*" with **Change**, opening an `app-sheet` titled "Browser": a radio list of `yt.browsers`, the Firefox line, and after a change the "Opens in a separate Dashy window…" line. Errors from `yt.setBrowser` show as a red toast; the previous choice stays selected. The command argument is named `browser` (`yt.setBrowser { browser: id }`, not `id`), and the phone sends it with a **15 000 ms** timeout, because closing the old browser and waiting for the port can take about 9 s.
  - The 3-second `yt.account` polling is removed; the page reads `yt.account` once on open.

- [ ] **Step 1: Write the failing tests**

```ts
it('shows the step card after Sign in and "Signed in ✓" when the push arrives', ...)
it('shows the timeout message with Check again', ...)
it('no longer polls yt.account every few seconds', ...)              // fake timers: one yt.account call over 10 s
it('lists browsers, changes to Brave and shows the separate-window note', ...)
it('a failed browser change keeps the old choice and shows the error', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/youtube-tab.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** (keep `youtube-tab.ts` under the 8 kB component style budget; shared bits go to `styles.scss`)

- [ ] **Step 4: Run the app suite and build**

Run: `cd app && npx ng test --watch=false && npx ng build`
Expected: PASS, no budget warnings.

- [ ] **Step 5: Commit**

```bash
git add app/src
git commit -m "app: YouTube sign-in step card and browser picker"
```

---

### Task 10: Protocol docs, phone check, checklist

**Files:**
- Modify: `PROTOCOL.md`, `README.md` (Clipboard sentence: pictures now go both ways; YouTube browser choice), `app/e2e/layout-check.mjs` (only if a new screen needs a route/state to check)
- Create: `docs/phase2-checklist.md`

- [ ] **Step 1: Document the protocol** — `ready.name/version`, `clip.get`, preview-only picture items, `yt.browsers`, `yt.setBrowser`, `ytAccount`, loopback `GET /status`.

- [ ] **Step 2: Write the owner's checklist** — short numbered steps with "You should see": copy a screenshot on the laptop (preview within ~2 s; Copy and Save give the full picture; volume still responds meanwhile); send a photo from the phone and **Put on laptop**; pair from scratch (three steps, laptop page turns to "Phone connected ✓"); try a wrong Wi‑Fi (unreachable message); Settings → Pairing (name, address, Re-pair, Back keeps the old pairing); YouTube: change browser, sign in, see "Signed in ✓".

- [ ] **Step 3: Run everything**

Run: `cd agent && npm test && cd ../app && npx ng test --watch=false && npx ng build && npx ng build --configuration development && npm run check:layout`
Expected: all pass; `all layout checks passed`.

- [ ] **Step 4: Commit**

```bash
git add PROTOCOL.md README.md docs/phase2-checklist.md app/e2e/layout-check.mjs
git commit -m "docs: Phase 2 protocol, README and phone/laptop checklist"
```

- [ ] **Step 5: Ask the owner before publishing** — "Shall I publish test build v0.6.0-beta.1?" Only after a yes, start the release workflow (GitHub API dispatch of `release.yml` with `tag=v0.6.0-beta.1`, as for v0.5.0-beta.1).
