# Dashy v0.12.0-beta.1: everything in one beta — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development. You see only this header and your own task. For every step: write the failing test, see it fail, implement, see it pass, commit. The header is a contract between tasks built in parallel: if it is wrong, stop and tell the coordinator; don't change it alone.

**Goal:** files of any size both ways with Receive/Decline, Android sharing, links, document scan, window themes, a laptop widget, Ring my phone and Recent copies, in one test version.

**Architecture:** transfers become offers ("xfer") on the existing WebSocket port. On the phone a native Java foreground service moves the bytes over its own connection, so the WebView may sleep; the Angular app only shows state. On the laptop the agent owns offers and files; the window drives it through the loopback API; the tray helper also draws the widget.

**Tech Stack:** Node 22 type-stripping, `ws`, plain HTML/CSS/JS, PowerShell 5.1 / C# 5, Angular 22 zoneless, Capacitor 9, Java with OkHttp 4.12, ML Kit document scanner 16.0.0.

**Spec (binding):** docs/superpowers/specs/2026-12-23-dashy-v012-one-beta-design.md

## Tasks and order

| Group | Task | Needs |
|---|---|---|
| A, parallel | 1 agent transfers and protocol · 2 agent desktop helpers · 4 window page · 5 Android transfer service · 7 phone app pages | this header only |
| B, parallel | 3 window API and wiring (after 1, 2) · 6 Android share, scan, ring, links (after 5) | |
| C | 8 joined-up check, checklist, release notes | all |

Tasks inside a group touch no file in common. To save usage they can also run one by one in the order 1, 2, 3, 4, 5, 6, 7, 8.

## Global Constraints
- The pairing token, pairing code and window key never go to a log, notification, error or command line. File names, link addresses and copied text are never logged; errors sent to the other side hold no paths.
- Everything from the other side is untrusted: check types, lengths and ranges; show with textContent / Angular text binding only.
- Only `http:` and `https:` links, both directions, checked again on the side that opens them.
- The laptop never takes a path from the phone or the page. It reads only files the user picked or dropped, named by offer id and file number.
- Laptop: no new npm dependencies; no non-erasable TypeScript (no enums, no parameter properties); `.ts` import suffixes. PowerShell helpers: request on stdin, no user text in the command line, C# 5 only, no `$` or backtick inside C# here-strings. `FAKE=1` runs everything on Linux.
- Window API: 127.0.0.1 only, `X-Dashy-Key`, `Host` and `Origin` checks on every `/api/` request including uploads.
- Android: minSdk 24, **targetSdk stays 36** (37 would need a new local-network permission and stricter background sound rules). Every new foreground service is type `connectedDevice` (already declared; `dataSync` is cut off after 6 hours). No Kotlin.
- Upgrading from 0.11 keeps pairing and settings: new config fields are optional, unknown or damaged ones fall back to defaults.
- Wording is plain and short, with no blame and no technical words. Dialog buttons: **Receive**, **Decline**, **Cancel**.
- Tests: `cd agent && npm test && npx tsc --noEmit`; `cd app && npx ng test --watch=false && npx ng build`; `app/android/test-java.sh`.
- Commits: end the message with the attribution lines your own session gives you. Don't push.

## Review Focus
1. Wi-Fi drops, or an answer is lost, at any moment of a transfer (offer, answer, a chunk, the end of a file): the file arrives once, whole, or both sides say it failed; no part file stays.
2. A hostile paired client: huge or negative numbers, wrong file numbers, another phone's offer id, names such as `..\x`, `con`, `a.pdf.exe`, right-to-left marks, 10,000 offers.
3. The disk fills, or the USB drive is pulled out, in the middle.
4. Android ends the app, the user swipes it away, or the screen is off for 30 minutes during a multi-GB file, both directions.
5. A website in the laptop's browser tries the new window routes, above all the upload and photo ones.
6. Old phone app with the new laptop, and the reverse: each says "update" and nothing else changes.
7. Another Android app shares a `file://` address or one of Dashy's own private files to Dashy.

---

# Contract A: phone and laptop

## Who can do what
- Laptop's `ready.features` becomes `["watch","history","alerts","xfer","link","sent","ring"]`.
- `hello` gains two optional fields: `name` (the phone's model, plain text, cut to 40 characters) and `can` (array of at most 10 short strings). The new app sends `can: ["xfer","link","sent"]` on the app connection and `["xfer","link","sent","ring"]` on the watch connection.
- A new role: `{"type":"hello","token","role":"files","device":"<random id, required>","name","can":["xfer"]}`. The native service uses it for the bytes. It gets `ready`, then only `result` and `xfer` messages (no stats, songs or clipboard) and does not count in `phones()`. It accepts only commands starting `xfer.` and `ring.found`; others answer "That isn't allowed here." At most 4 at once; a new one with the same `device` closes the old one (1000 `replaced`). Ping every 5 s, dropped after 20 s of silence.
- An old laptop ignores the role and treats the phone as an ordinary one, so the phone must close the connection if `ready.features` lacks `xfer`, and say **"Update Dashy on your laptop to send files."**
- An old phone app still calls `file.*`. The sending commands (`file.begin`, `file.chunk`) are refused with **"Update Dashy on your phone to send files."** (`file.cancel` answers `{saved:false}`.) The folder **`To phone` keeps working**: putting a file there counts as picking it, so `file.list` and `file.read` stay as they are.
- (Ruling, overrides anything below that says otherwise) The new phone app keeps a **In the laptop's To phone folder** section on the Files page using `file.list` / `file.read` and today's save code, and `agent` keeps that code and its tests.
- If phones are connected but none lists the ability, the window says **"Update Dashy on your phone first."**

## Offers
`offerId`: 24 lower-case hex characters, made by the sender. An offer has 1 to 100 files, numbered from 0. Sizes are whole numbers from 0 to `Number.MAX_SAFE_INTEGER` (0 is allowed), and so is their sum.

States: `asking` → `running` → `done`, or `declined`, `cancelled`, `expired` (no answer in 120 s), `failed`. The last five are final. A lost connection does not change the state; a running offer with no activity for 10 minutes becomes `failed`. Final offers are remembered for 10 minutes so a repeated question gets the same answer.

Limits: 4 offers not yet final per device, 8 in all. Files in an offer go one after another; at most 2 offers run at once per device. Cancel, decline, expire and fail delete the unfinished part; files of the offer that had already arrived stay.

Room needed on the receiving side: bytes still to come (this offer plus the other accepted ones) + 268,435,456. Checked at the offer, at the answer, and again every 67,108,864 bytes. During a transfer it fails when free space is under the bytes still to come + 52,428,800.

### Commands on a `files` connection (`cmd` → `result`). Laptop limit 30 s, phone waits 35 s; `xfer.end` 60 s and 70 s.
| command | arguments | answer |
|---|---|---|
| `xfer.offer` | `offerId`, `files: {name,size}[]` | `{state, room}`. The same id from the same device gives the present state again |
| `xfer.state` | `offerId` | `{state, error?, files: {received, name?}[]}`, or `null` if unknown. `name`: the final name once saved |
| `xfer.chunk` | `offerId`, `file`, `offset`, `data` (base64, 1 to 262,144 bytes) | `{received}`. `offset` must equal what has been received |
| `xfer.end` | `offerId`, `file` | `{name}`. Safe to repeat: the same name again. The last file makes the offer `done` |
| `xfer.answer` | `offerId`, `accept`, `noRoom?: true` | accept: `{files: {name,size}[]}` and the offer belongs to this `device`; repeat is safe. Otherwise `{}` |
| `xfer.read` | `offerId`, `file`, `offset`, `length` (1 to 262,144), `saved` (bytes of the whole offer written so far) | `{data, size, eof}` |
| `xfer.got` | `offerId`, `file` | `{}`. The phone has saved this file. The last one makes the offer `done` |
| `xfer.cancel` | `offerId`, `reason?: 'no-room' \| 'failed'` | `{}`, also for an unknown one |
| `ring.found` | `id` | `{}` |

`room` is `{drive: string, folder: string, free: number}`, e.g. `{"drive":"C:","folder":"Downloads\\Dashy","free":90194313216}`. `folder` is relative to the user's home folder when it is inside it, otherwise the path without the drive.

Up to 4 chunks or reads may be on their way at once; the laptop handles them in order. After any error or new connection the phone stops, waits for what is on its way, asks `xfer.state` (uploads) or looks at its own file (downloads), and goes on from there. Three tries in a row with no progress: fail.

An id that belongs to another device behaves as unknown.

### Commands on the app connection
| command | arguments | answer |
|---|---|---|
| `xfer.room` | | `room` |
| `link.open` | `url` | `{host}`; at most 5 in 10 s |
| `sent.get` | `id` | `{kind:'text', text}` or `{kind:'link', url}` |

Text for the laptop's clipboard uses the existing `clip.send`.

### Exact errors
`XFER_MSG`, the same sentences on both sides: unknown "That transfer isn't running any more." · order "That file got out of order. Try again." · part "That part of the file isn't valid." · list "That list of files isn't valid." · name "That name isn't allowed." · room "Your laptop doesn't have enough free space for that." · phoneRoom "Your phone doesn't have enough free space for that." · many "Too many transfers are waiting. Finish or cancel one first." · changed "That file changed while it was being sent." · save "The laptop couldn't save that file." · folder "The folder for received files isn't there. Pick another in Settings on the laptop." · lost "The connection was gone for too long." · notYet "Nobody has said yes to that yet."
Links: "That isn't a web link." · "Too many links at once. Wait a moment." Sent items: "That isn't there any more."

### Messages pushed by the laptop
- `{"type":"xfer","offerId","state","error"?}` to the offer's own `files` connection at each change of state.
- To app and watch connections whose `can` has the ability, and again to one that joins while it still applies:
  - `{"type":"offer","offerId","count","total","files":[{name,size}],"secondsLeft"}`: at most the first 8 files, names cut to 80 characters.
  - `{"type":"offerEnd","offerId"}`: answered elsewhere, cancelled or expired.
  - `{"type":"sent","id","kind":"link","url"}` or `{"type":"sent","id","kind":"text"}` (the text itself is fetched with `sent.get`). `id` is 24 hex characters. The laptop keeps the last 20 for 10 minutes, in memory; one that joins gets those from the last 10 minutes it has not had (by `device`; the app connection gets none again).
  - `{"type":"ring","id","seconds":60}` and `{"type":"ringStop","id"}`: watch connections only; not repeated on joining.
- Every message to a watch connection stays under 8,192 characters.

### Links
A link is valid when it is a string of at most 2,000 characters, `new URL()` accepts it, the protocol is `http:` or `https:`, there is a host, and there is no user name or password. What is used is `URL.href`. In Java: `java.net.URI` with the same rules. Notifications show only the host.

# Contract B: the window API (extends `agent/src/ui/api.ts`)
`GET /api/state` gains:
```ts
type UiRoom = { drive: string; folder: string; free: number };
type UiTransfer = {
  id: string; dir: 'in' | 'out';            // in: phone to laptop
  phone: string;                            // name, '' until one has answered
  state: 'asking' | 'running' | 'waiting' | 'done' | 'declined' | 'cancelled' | 'expired' | 'failed'; // waiting: running, no connection
  files: { name: string; size: number }[]; count: number;   // files: the first 8
  total: number; done: number;              // bytes
  rate: number | null; left: number | null; // bytes a second over the last 5 s; seconds; null until 2 s are known
  secondsLeft?: number;                     // asking
  error?: string;
};
type UiStateNew = {
  transfers: UiTransfer[];                  // newest first, max 20
  room: UiRoom | null;                      // null: the folder isn't there
  can: { files: boolean; link: boolean; ring: boolean; why: { files?: string; link?: string; ring?: string } };
  ring: 'off' | 'ringing' | 'found';        // found: for 10 s
  clips: { on: boolean; items: { id: string; at: number; kind: 'text' | 'image'; text?: string; preview?: string; link?: boolean }[] }; // text cut to 300, preview a data: URL
  look: Look; widget: boolean; folderChanged: boolean; // folderChanged: not the usual folder
};
type Look = { theme: 'mint' | 'sand' | 'violet' | 'ice'; mode: 'system' | 'light' | 'dark'; photo: number | null }; // photo: its version number
```
Routes, `POST` with a JSON body unless said otherwise; answers as today (`{ok:true,data?}` / `{ok:false,error}`):

| route | body | data / effect |
|---|---|---|
| `/api/send/pick` | | Windows' file dialog, several files → `{id}` of the offer or `{cancelled:true}`. May take 10 minutes; a second one while open: "A file window is already open." |
| `/api/send/drop` | `{files:{name,size}[]}` | `{drop}`; checks a phone can receive and the laptop has room for the copy |
| `PUT /api/send/drop/<drop>/<n>` | the file's bytes | streamed to disk; the length must match the size |
| `/api/send/drop/done` | `{drop}` | `{id}` of the offer |
| `/api/send/drop/cancel` | `{drop}` | deletes the copies |
| `/api/transfers/answer` | `{id, accept}` | |
| `/api/transfers/cancel`, `/api/transfers/clear` | `{id}`, `{}` | clear removes the final ones from the list |
| `/api/link` | `{url}` | send a link to the phone |
| `/api/ring` | `{on}` | |
| `/api/clips/on`, `/api/clips/send`, `/api/clips/remove`, `/api/clips/clear` | `{on}`, `{id}`, `{id}`, `{}` | send: text as `sent`, a picture as an offer named `Copied picture.png` |
| `/api/folder/pick`, `/api/folder/reset` | | `UiRoom` or `{cancelled:true}` |
| `/api/look` | `{theme?, mode?}` | `Look` |
| `PUT /api/photo` | JPEG bytes, max 8 MB | `Look`. Stored as `agent/window-photo.jpg` |
| `GET /api/photo` | | the JPEG (key needed, so the page fetches it and makes a `blob:` address) |
| `/api/photo/remove` | | `Look` |
| `/api/widget` | `{on}` | |

The page asks for the state every 2 s while visible, and every 700 ms while a transfer is asking or running. CSP becomes `default-src 'self'; img-src 'self' data: blob:`.

`can.why`: files and link "Open Dashy on your phone, or turn on Alerts on this phone in its Settings." / "Update Dashy on your phone first."; ring "Turn on Alerts on this phone in the phone's Settings." / "Your phone isn't on this Wi-Fi right now."

# Contract C: the phone's native plugins (TypeScript side)
```ts
type Picked = { ref: string; name: string; size: number };      // ref: made by the plugin; the page never sees an address
type PhoneTransfer = {
  id: string; dir: 'up' | 'down';
  state: 'connecting' | 'asking' | 'running' | 'waiting' | 'done' | 'declined' | 'cancelled' | 'expired' | 'failed';
  files: { name: string; size: number }[]; count: number; total: number; done: number;
  rate: number | null; left: number | null; error?: string; where?: string; // where: 'Download/Dashy'
};
type PhoneOffer = { offerId: string; count: number; total: number; files: { name: string; size: number }[]; secondsLeft: number; enough: boolean };
type FilesState = { transfers: PhoneTransfer[]; offers: PhoneOffer[]; free: number };
type FilesPlugin = {                                            // registerPlugin('Files')
  setPairing(o: { url: string; token: string; name: string }): Promise<void>;
  clearPairing(): Promise<void>;                                // also cancels everything
  pick(): Promise<{ files: Picked[] }>;                         // the system's file picker; empty = cancelled
  send(o: { refs: string[] }): Promise<{ id: string }>;
  answer(o: { offerId: string; accept: boolean }): Promise<void>;
  cancel(o: { id: string }): Promise<void>;
  clear(): Promise<void>;
  state(): Promise<FilesState>;
  pushed(o: { message: string }): Promise<void>;                // raw JSON of offer / offerEnd from the app connection
  addListener(name: 'change', f: (s: FilesState) => void): Promise<{ remove(): Promise<void> }>; // at most 2 a second
};
type SharedItem = { kind: 'files'; files: Picked[] } | { kind: 'text'; text: string } | { kind: 'link'; url: string };
type ExtrasPlugin = {                                           // registerPlugin('Extras')
  shared(): Promise<{ item: SharedItem | null; error?: string }>; // what was shared to Dashy; handed over once
  scan(): Promise<{ file: Picked & { pages: number } } | { cancelled: true }>;
  openLink(o: { url: string }): Promise<void>;
  copy(o: { text: string }): Promise<void>;
  sentSeen(o: { id: string }): Promise<void>;                   // the page showed it: take its notification away
  addListener(name: 'shared', f: () => void): Promise<{ remove(): Promise<void> }>;
};
```
Rejections carry a sentence fit to show. In a browser both are `null`, unless a test put `globalThis.__dashyPlugins = { files, extras }` there.

---

## Task 1: agent transfers and protocol
**Files:** create `agent/src/xfer.ts`, `agent/src/phoneLink.ts`, `agent/src/links.ts`; modify `protocol.ts`, `server.ts`, `watchers.ts`, `controls.ts`, `nodeFileStore.ts`, `main.ts` (only what replacing `createFiles` needs), `PROTOCOL.md`; delete `files.ts` (move the `FileStore` type and the memory store into `xfer.ts`). Tests: create `agent/test/xfer.test.ts`, `xfer.integration.test.ts`, `phoneLink.test.ts`, `links.test.ts`; adapt `nodeFileStore.test.ts`, `server.test.ts`, `server.watch.test.ts`; delete `files.test.ts`, `files.integration.test.ts` after carrying over the cases that still apply (order, bad base64, lost rename races, hanging store calls).

**Interfaces. Produces:**
- `createXfer(o: { store: FileStore; room(): Promise<Room>; push(device: string, m: ServerMsg): void; announce(m: ServerMsg): void; now?; askMs? = 120_000; idleMs? = 600_000 }): Xfer`
- `Xfer`: `handle(device: string, phone: string, cmd, args): Promise<unknown>` (the commands above); `connected(device, on: boolean)`; `pending(): ServerMsg[]` (offers for a phone that joins); `offerOut(files: OutSource[]): { id: string }`; `answer(id, accept): Promise<void>`; `cancel(id)`; `clear()`; `list(): UiTransfer[]`; `busyIn(): boolean`; `onChange(f: (t: UiTransfer) => void)`; `onSaved(f: (e: { names: string[]; phone: string }) => void)` (once per offer, when it is done); `expire()`; `close()`.
- `OutSource = { name: string; size: number; read(offset, length): Promise<Uint8Array>; close(): Promise<void> }`; `fileSource(path): Promise<OutSource>` opens an ordinary file and throws `XFER_MSG.changed` when its size or modified time differs at a later read.
- `FileStore` drops `listOut` / `readOut`, gains `setDir(dir: string, own: boolean): Promise<void>` and `room(): Promise<Room>`. `own: false`: a folder the user chose is never created again when missing, it answers `XFER_MSG.folder`.
- `createPhoneLink(o: { send, now? })`: keeps each connection's `can`; `count(ability): { able: number; phones: number; watchers: number }`; `sendLink(url)`, `sendText(text)` (max 100,000 characters), `get(id)`, `ring(on: boolean)`, `ringState()`, `found(id)`.
- `parseWebLink(raw: unknown): string | null` in `links.ts`.
- `UiTransfer` and `UiRoom` (Contract B) are defined and exported in `xfer.ts` (`Room` = `UiRoom`); `ui/api.ts` imports them.
- `startServer` takes `xfer` and `phoneLink`; `createDispatcher` takes `openLink?: (url: string) => Promise<void>` and `room`.

- [ ] Tests first, in `xfer.test.ts`: `offer is saved only after yes` · `nothing touches the disk before yes` · `no answer in 120 s expires and says so` · `same offer twice is one offer` · `another device cannot see, feed or cancel it` · `chunk before yes is refused` · `wrong offset, file number, length, base64 refused` · `more bytes than promised refused` · `end repeated gives the same name` · `end lost, then state, tells the final name` · `empty file is saved` · `cancel by either side deletes the part, also in the middle of a write` · `files already saved stay after a cancel` · `room: not enough at offer, at yes, and in the middle` · `two accepted offers cannot both count the same free space` · `idle 10 minutes fails and cleans` · `first phone to say yes gets it, the others get offerEnd` · `noRoom from the phone ends the offer with phoneRoom` · `read past the end, after a change on disk` · `more than 4 waiting refused` · `rate and time left`.
- [ ] `xfer.integration.test.ts` over real sockets: 300 MB each way with 4 on their way at once, agent memory growth under 80 MB; connection cut 5 times and resumed; bytes identical (SHA-256).
- [ ] Server: `files role hears no stats and is not a phone` · `files role may only call xfer` · `role files without device is refused` · `fifth files connection is closed` · `old app's file.begin says update` · `pending offer reaches a phone that joins` · `watch message stays under 8192 characters with 100 long Arabic names`.
- [ ] Links: table of good and bad ones (`javascript:`, `file:`, `ms-settings:`, user:password, 2,001 characters, spaces, IDN host shown as punycode). `link.open` calls `openLink` with the normalised address only.
- [ ] Type check and all agent tests pass; `PROTOCOL.md` rewritten for this contract (old `file.*` section reduced to the refusal). Commit.

## Task 2: agent desktop helpers
**Files:** create `agent/src/pick.ts`, `agent/src/openLink.ts`, `agent/src/recentCopies.ts`; modify `agent/src/tray.ts`, `trayScript.ts`, `winScript.ts`, `windows.ts`. Tests: `pick.test.ts`, `openLink.test.ts`, `recentCopies.test.ts`; extend `tray.test.ts`, `winScript.test.ts`.
Do not touch `main.ts`, `config.ts` or `ui/` (Task 3 wires these). `onBalloon`, `onWidget` and the balloon tag are optional, so `main.ts` still compiles.

**Interfaces. Produces:**
- `createPicker(o: { run: RunPs }): { files(): Promise<string[]>; folder(start: string): Promise<string | null> }`. Own short-lived `-STA` PowerShell, 10 minute limit, one at a time ("A file window is already open."). `OpenFileDialog` with several files, links followed; `FolderBrowserDialog` with "New folder". Both owned by a hidden top-most form so they open in front. `folder` accepts only a path on a drive letter: "Pick a folder on one of this laptop's drives."
- `createLinkOpener(o: { run: RunPs }): (url: string) => Promise<void>`: checks http/https again, address on stdin, `ProcessStartInfo` with `UseShellExecute`.
- `createRecentCopies(o: { source: CopySource; now?; everyMs? = 1000 }): { set(on: boolean): void; on(): boolean; list(): Copy[]; get(id): Copy | null; remove(id): void; clear(): void }`; `Copy = { id: string; at: number; kind: 'text'; text: string } | { id; at; kind: 'image'; png: Buffer; preview: string }`. Newest first, 20 items and 40 MB together, the same text again moves to the top. Turning off empties the list. What is on the clipboard when it is turned on is not taken.
- `CopySource = { seq(): Promise<number>; peek(): Promise<Peek> }`, from `windowsBackend().copies`; `Peek = {kind:'text',text} | {kind:'image',png,preview} | {kind:'none'}`. New helper op `clipPeek`: works in memory, writes no file, gives nothing for pictures over 6 MB as PNG, for copied files, or text over 100,000 characters.
- `Test-ClipPrivate` in `winScript.ts`, used by `clipPeek` **and** the existing `clipGet`: true when `ExcludeClipboardContentFromMonitorProcessing` is present, or `CanIncludeInClipboardHistory` is a DWORD 0.
- Tray: `balloon(text: string, tag?: string)`; new events `onBalloon(tag)`, `onWidget(e: { kind: 'open' | 'closed' } | { kind: 'moved'; x: number; y: number })`; `widget(o: { on: boolean; x?: number; y?: number; connected: boolean })`, sent again after a helper restart.

Tray lines. In: `balloon <tag or -> <text>`, `widget on <x> <y>` (or `widget on - -`), `widget off`, `widget connected` / `widget alone`. Out, besides today's: `balloon <tag>`, `widget-open`, `widget-closed`, `widget-moved <x> <y>`. Tags match `^[a-z0-9]{1,32}$`.

Widget: a borderless WinForms pill in the same helper process, about 170 × 36 px scaled for the display, dot and text **Phone connected** / **No phone**, always on top, not in the taskbar or Alt+Tab, never takes the keyboard. Click opens (a move under 5 px is a click); drag moves; a small × on hover and a right-click menu **Open Dashy** / **Hide this** close it. It hides while another program fills that whole screen (slides, films, games), checked every 2 s. A place off every screen goes back to the bottom right. Light or dark follows Windows. An error in the widget never takes the tray icon away.

- [ ] Tests first: script rules (no `$` or backtick in C#, C# 5, no user text in arguments); pick answers with Arabic names, a cancelled dialog, a second one while open; link opener refuses `file:` and `javascript:` without starting anything; recent copies: off by default, private never listed, same text once, 20 and 40 MB limits, off empties, nothing logged (spy on console), no file written; tray line parsing including split and unknown lines; widget state sent again after a restart.
- [ ] Compile the C# in `trayScript.ts` with the .NET SDK if it is present (net48 reference assemblies as in `agent/windows/Dashy.csproj`, C# 5) and say so in the report; mark what has not run on Windows. Commit.

## Task 3: window API and wiring (after 1 and 2)
**Files:** create `agent/src/outbox.ts`, `agent/src/look.ts`; modify `agent/src/ui/api.ts`, `ui/server.ts`, `ui/files.ts`, `config.ts`, `main.ts`. Tests: `outbox.test.ts`, `look.test.ts`; extend `ui.test.ts`, `config.test.ts`.

**Interfaces. Consumes** everything Tasks 1 and 2 produce. **Produces** Contract B exactly, and:
- `Config` gains `receivedDir?: string`, `look?: Look`, `widget?: { on: boolean; x?: number; y?: number }`, `recentCopies?: boolean`. Unknown values fall back; `photo` is null when the file is missing.
- `createOutbox(dir)`: dropped files are copied to `agent/outbox/<drop>/<n>`, room checked first, deleted when the offer ends, on cancel, after 10 minutes without a byte, and all at start.
- `createReceived` takes `dir: () => string`.
- `UiServer` streams the two `PUT` routes; the JSON limit of 65,536 bytes stays for everything else.

Behaviour:
- An offer from a phone: if no window has asked for the state in the last 3 s, `showWindow('files')`; always the balloon "<phone> wants to send 3 files (1.2 GB)." with a tag that opens the window.
- Files saved: balloon "Saved photo.jpg. Click to open it." or, for a kind Dashy doesn't open, "Click to see it in its folder."; several: "Saved 3 files. Click to see them." (shows the newest in its folder). The click goes through the same `open` / `show` check as the window's buttons.
- `link.open`: open, then balloon "Opened example.com from your phone."
- Changing the folder is refused while files are arriving: "Wait until the files have arrived, then change the folder." The new folder must be writable (make and delete a test file).
- Widget: `connected` is `phones() + watchers > 0`; it is told on every change. Place and closing are saved in the config.
- Quit: cancel offers so no part stays, empty the outbox, stop the tray. FAKE: picker gives two made-up files, openers only log their kind.

- [ ] Tests first: every new route without key, wrong Host, foreign Origin → 403 and no effect, including `PUT`; body shorter or longer than promised; `..` in a drop path → 404; photo that isn't a JPEG (first bytes) or over 8 MB; look with unknown values; folder on a missing drive gives `room: null` and offers say so; a 0.11 config loads with pairing, alerts and browser kept; state shape against the types; no path in any answer.
- [ ] Run with `FAKE=1`, drive one transfer each way by hand with a small `ws` script, look at the disk. Commit.

## Task 4: the window page (parallel; uses a stub API)
**Files:** `agent/src/ui/page/index.html`, `app.css`, `app.js` (keep to these three files: `ui/server.ts` belongs to Task 3); `agent/e2e/ui-shots.mjs`; `agent/test/uiPage.test.ts`.
Use the frontend-design skill for the look; keep the present clear-glass design and its words.

- **Files page:** top: **Send files to phone** button and a drop area over the whole page while dragging; under it "Files from your phone go to C: drive, Downloads\Dashy, 84 GB free" (or "The folder isn't there. Pick another in Settings."). Then transfers: names, size, progress bar, "42% · 18 MB/s · 2 min left", **Cancel**; final ones say how they ended and can be cleared. An offer from the phone is a card at the top of every page with names, sizes, **Receive** and **Decline** and the seconds left; it does not steal the keyboard while someone types. Dropping: "Getting ready…" with progress and Cancel (uploads one file after another), then the offer. A dropped folder: "Dashy can't send folders. Zip it first."
- **Overview:** **Ring my phone** (→ **Stop ringing**, "Found it"), and **Send a link** (one field, **Send to phone**). A button that can't work is off, with `can.why` next to it.
- **Copies page** (new in the side list): switch off by default with "Dashy remembers the last 20 things you copy while it runs. Only in memory, never saved. Passwords you copy can show up here."; list with **Send to phone** and **Remove**, **Remove all**.
- **Settings:** theme (Aqua = today's look, Sand, Violet, Frost, colours from the table in `app/src/app/themes.ts`), light / dark / system, own photo (pick, remove), folder for received files (**Change**, **Use the usual folder**), **Show the small widget**.
- Themes: each of the 4 has a light and a dark set of the same variables. Photo: shrink on a canvas to at most 2,560 px, blur a little and shade so text keeps 4.5:1 (same idea as `shadeForText` in `app/src/app/accent.ts`: every pixel's channel at most 100/255), JPEG, `PUT`. Over a photo the dark set is used. Remember the look in localStorage so the page doesn't flash on opening.
- Motion: page change 180 ms, a card arriving 220 ms, connection dot and progress; only `transform` and `opacity` (progress with `scaleX`); nothing with `prefers-reduced-motion`.
- The poll never overwrites a field being edited; a transfer row is updated in place, not made again, so a focused button keeps its focus.

- [ ] Tests first (linkedom, as `uiPage.test.ts`): names with `<b>` and right-to-left marks appear as text; Receive posts the right id once even when double-clicked; buttons off with a reason; dropping two files makes the calls in the right order; Cancel in the middle of an upload; rate and time formatting; look applied and remembered.
- [ ] `ui-shots.mjs`: every page at 900×600 and 1400×900, all 4 themes light and dark, a white and a busy photo, offer card, running, failed, empty, offline. **Look at the pictures.** Contrast 4.5:1 measured in every theme and over both photos. Commit.

## Task 5: Android transfer service
**Files:** create in `app/android/app/src/main/java/dev/laptopdashboard/app/files/`: `Wire.java`, `Offer.java`, `Links.java`, `TransferEngine.java`, `Rate.java`, `Pairing.java`, `Offers.java`, `QuickAnswer.java`, `Sources.java`, `Saver.java`, `TransferService.java`, `OfferReceiver.java`, `FilesPlugin.java`, and `net/LaptopNet.java`; modify `AndroidManifest.xml`, `MainActivity.java`, `test-java.sh`, `test-stubs/` (add what is used of `Bridge`, `Plugin`, `JSArray`, androidx activity result; copy the signatures from `app/node_modules/@capacitor/android`); drawables for the notification. Tests under `app/android/app/src/test/java/dev/laptopdashboard/app/files/`.
Do not touch `watch/` (Task 6).

**Interfaces. Consumes** Contract A's `files` role. **Produces** `FilesPlugin` of Contract C, and for Task 6:
- `Offers.received(Context, JSONObject)` / `Offers.ended(Context, String offerId)`: one place for offers from the app and the watch connection, the same id once. App in view: `change` event. Otherwise a notification.
- `Sources.add(Uri, boolean ours): Picked`, `Sources.get(String ref)`; `Links.parse(String): String` (null if not allowed).
- `QuickAnswer.send(Context, String cmd, JSONObject args, Runnable done)`: a short `files` connection for one command, 8 s, without a service.
- `Pairing.load(Context)`: `files.json` in `getNoBackupFilesDir()`, written whole then renamed like `WatchConfig`; holds url, token, laptop name and this phone's own random `device`. `toString` never shows url or token.

`TransferEngine` is plain Java (no Android classes) behind small interfaces for socket, source, sink, clock and timer, so all of its behaviour is tested on the desktop.

- `TransferService`: `foregroundServiceType="connectedDevice"`, not exported, started from the app in view or from a notification button. Holds a partial wake lock and a Wi-Fi lock only while bytes move or it waits up to 10 minutes for the link. Connects over Wi-Fi/Ethernet as `WatchService` does (`LaptopNet`: network binding, VPN exception, no proxy, no redirects), tries again after 1, 2, 4, 8, then every 10 s, and at once when a network appears. `START_NOT_STICKY`; stops itself when nothing is left. Swiping the app away does not stop it.
- Notification (channel `transfers`, low, silent): "Sending 3 files to LAPTOP", bar, "42% · 18 MB/s · 2 min left", **Cancel**; at most one update a second. End: "Sent 3 files" / "Saved 3 files in Download/Dashy" / the error.
- Offer notification (channel `offers`, high): "LAPTOP wants to send 3 files (1.2 GB)", first names below, **Receive** and **Decline**, gone after `secondsLeft`. On Android 12+ Receive needs the phone unlocked (`setAuthenticationRequired`). Receive starts the service straight from the button's `PendingIntent`; Decline goes to `OfferReceiver` → `QuickAnswer`.
- Not enough room for an offer: `QuickAnswer` with `accept:false, noRoom:true` at once, and tell the user "Not enough free space on this phone for 1.2 GB (0.8 GB free)."
- `Sources`: `ACTION_OPEN_DOCUMENT`, several files, take the lasting read permission and release it at the end. Name and size from `OpenableColumns`, else the descriptor's length; unknown size: "Save that file on the phone first, then send it." Only `content://`; never this app's own provider unless `ours`. An address given by another app is passed to the service with `ClipData` and `FLAG_GRANT_READ_URI_PERMISSION`. More or fewer bytes than promised: `changed`.
- `Saver`: Android 10+: `MediaStore.Downloads`, `Download/Dashy`, `IS_PENDING` until complete, written through a file descriptor in pieces, row deleted on cancel or failure; leftover pending rows of ours deleted when the service starts with nothing to do. Android 7 to 9: `Download/Dashy/dashy-<hex>.part` then renamed, never over an existing file, storage permission asked by the plugin first. Names cleaned as `safeName` in `app/src/app/save-file.ts`. Free space from `StatFs`; margins as in Contract A.
- `clearPairing` or a new pairing with another token cancels everything; nothing queued goes to the new laptop.

- [ ] Tests first (`TransferEngineTest`, `WireTest`, `OfferTest`, `LinksTest`, `PairingTest`, `RateTest`): upload and download of several files with 4 on their way at once; connection lost before the offer's answer, while asking, between chunks, after the last chunk, after `xfer.end` was sent; answers out of order, twice, missing, odd (negative, huge, text instead of a number); laptop says declined, expired, cancelled, not enough room; cancel at each step cleans up once; old laptop without `xfer`; code refused (1008 `unauthorized`): stop, don't try again; offer with 100 files, bad ids, hostile names; no token or address in any `toString`; never more than 4 × 256 KB of file bytes held.
- [ ] `app/android/test-java.sh` passes. Say in the report what only a real phone can prove. Commit.

## Task 6: Android share, scan, ring, links (after 5)
**Files:** create in `.../app/extras/`: `ExtrasPlugin.java`, `ShareInbox.java`, `Scanner.java`, `SentNotes.java`, `Ringer.java`, `ExtrasReceiver.java`; modify `watch/Protocol.java`, `watch/WatchService.java`, `watch/Watcher.java` (only if a new message needs it), `AndroidManifest.xml`, `MainActivity.java`, `app/build.gradle`, `test-stubs/`. Tests: `extras/*Test.java`, `watch/ProtocolTest.java`.

**Interfaces. Consumes** `Offers`, `Sources`, `Links`, `QuickAnswer` from Task 5. **Produces** `ExtrasPlugin` of Contract C.

- **Watch connection:** hello gets `name` and `can: ["xfer","link","sent","ring"]`; `Protocol.parse` learns `offer`, `offerEnd`, `sent`, `ring`, `ringStop` under the same strictness and 8,192 limit; `WatchService` passes them on with its wake lock held, as for alerts.
- **Share:** intent filters on `MainActivity` for `SEND` and `SEND_MULTIPLE`, `*/*`, label "Dashy". Handle the intent in `load()` and `handleOnNewIntent`; ignore one that comes from Recents (`FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`) or was already used. Up to 100 files. Text that is only a link becomes `link`; other text up to 100,000 characters `text`, longer: "That text is too long to send."
- **Scan:** `com.google.android.gms:play-services-mlkit-document-scanner:16.0.0`; full mode, gallery import off, at most 30 pages, PDF only. Launcher registered in `load()` with `bridge.registerForActivityResult(StartIntentSenderForResult)`. Copy the PDF into the app's cache as `Scan 2026-12-23 14.05.pdf`, give it as a `Picked` that is `ours`, delete it when its transfer ends and anything older than a day at start. Without Play services, or a phone that isn't supported (under 1.7 GB memory): "Scanning needs Google Play services, and this phone doesn't have them." / "This phone can't scan documents." First use without internet: "Connect to the internet once so Google can add the scanner, then try again."
- **Ring:** started by the running `WatchService`, never by starting a new service. `USAGE_ALARM` sound (alarm tone, else ringtone, else notification tone) in a loop and vibration; alarm volume set to the highest and put back afterwards, also after the app was ended (value kept in a small file). Notification on channel `ring` (high, no sound of its own), "Your laptop is looking for this phone", **Found it**, shown on the lock screen. Ends at Found it, `ringStop`, or 60 s; a repeat of the same id does nothing. Found it sends `ring.found`.
- **From the laptop:** link: notification "Link from LAPTOP", host only, **Open** as a direct `ACTION_VIEW` `PendingIntent` (a receiver may not start an activity). Text: "Text from LAPTOP. Tap to see it.", never the text itself. App in view: no notification, the page shows it.
- Manifest: `VIBRATE`, and the Play services metadata ML Kit asks for, if any. Check the current documentation with Context7.

- [ ] Tests first: parsing of each new message, good and hostile; `ShareInbox` refuses `file://`, Dashy's own provider, an empty share, hands an item over once; ring state machine with a fake clock (stop, repeat, volume put back once); no text or full address in any notification builder's input.
- [ ] `test-java.sh` passes; if Google's Maven is reachable and an SDK is there, `./gradlew assembleDebug` too, otherwise say it was not built. Commit.

## Task 7: phone app pages (parallel; uses fake plugins)
**Files:** create `app/src/app/native/files.ts`, `native/extras.ts` (types of Contract C, injection tokens, fakes for tests), `transfers.ts` (rewrite), `offer-sheet.ts`, `sent-card.ts`, `share-sheet.ts`, `send-link.ts`; modify `pages/files.page.ts`, `connection.ts`, `session.ts`, `protocol.ts`, `clipboard-tab.ts`, `app.ts`, `app.html`, `alerts-card.ts` (one line of text), `e2e/layout-check.mjs`; delete `transfer-engine.ts` and its spec. `save-file.ts` stays for Screen and Clipboard.

- `Connection`: hello adds `can` and passes `offer`, `offerEnd` to the Files plugin as raw text, `sent` to a signal. `Session`: `setPairing` at start and after pairing, `clearPairing` on unpairing and on a refused code.
- **Files page:** **Choose files** (system picker) and **Scan a document**; "They go to C: drive, Downloads\Dashy, 84 GB free on LAPTOP" from `xfer.room`, asked when the page opens and after each transfer; if the picked files don't fit, say it at once and send nothing. Then the transfers: names, bar, "42% · 18 MB/s · 2 min left", state in words ("Waiting for a yes on LAPTOP…", "Waiting for Wi-Fi…"), **Cancel**, clear finished. "Files from your laptop are saved in Download/Dashy." Old laptop: "Update Dashy on your laptop to send files."; nothing else of the page.
- **Offer sheet** on any page (existing `Sheets`): names and sizes, count of the rest, free space, **Receive** / **Decline**, seconds left; goes away when answered elsewhere. `enough: false`: only an explanation.
- Before the first send or receive ask once for the notification permission (through the existing `Watch.askNotifications`); a no does not stop anything.
- **Share sheet:** files → send straight away, show the Files page. Text → `clip.send`, "On your laptop's clipboard." Link → **Open on laptop**, **Copy to laptop**. Not connected yet: wait up to 15 s with "Connecting to LAPTOP…", then **Try again**; the shared thing is kept. Not paired: "Pair with your laptop first.", kept until paired.
- **Clipboard page:** a pasted or typed http(s) link shows **Open on laptop** beside Send text. **From the laptop:** a card with **Open** (link, shows the whole address) or **Copy** (text); `sentSeen` when shown.
- `alerts-card`: "Also needed for files, links and Ring my phone while Dashy is closed."

- [ ] Tests first: every state's words; Receive tapped twice answers once; offer ends while the sheet is open; pairing changes while something runs; share before connected, before paired, twice in a row; `javascript:` never gets an Open button; both plugins `null` in a browser shows "Files work in the Dashy app on your phone." and nothing breaks; names as text.
- [ ] `layout-check.mjs`: replace the old Files end-to-end part by one with `__dashyPlugins` fakes (asking, running, failed, offer sheet, share sheet) at the existing phone sizes, in every theme and over a photo. **Look at the pictures.** `ng test`, `ng build` within the style budget. Commit.

## Task 8: joined-up check, checklist, release notes (last)
**Files:** create `docs/v0.12-checklist.md`; modify `README.md`, `.github/workflows/release.yml` (notes text only); create `app/android/app/src/test/java/dev/laptopdashboard/app/files/LiveAgentTest.java` and the few lines in `test-java.sh` that run it.

- [ ] `LiveAgentTest`: `test-java.sh` starts the agent with `FAKE=1 NO_BROWSER=1` in a temp folder; the real `TransferEngine` with OkHttp sends and gets 200 MB, said yes to through the window API (`ui.json` has port and key), once with the connection cut in the middle, once cancelled from each side; SHA-256 equal, no part left. Skipped when Gradle runs it without the agent's address. Fix what it finds in the file it belongs to.
- [ ] Run all tests, `layout-check`, `ui-shots`, `scripts/make-windows-zip.sh`.
- [ ] `docs/v0.12-checklist.md`, for someone who isn't a developer, in the shape of `docs/v0.11-checklist.md` ("do this", "You should see:"), honest that nothing has run on his laptop or phone. Order: update and still paired; window, tray, no black window; a small file each way with yes, no, and no answer; Cancel from each side; a file over 4 GB each way with the screen off; Wi-Fi off for a minute in the middle; free space and changing the folder; drag and drop; share a photo, text and a link; Open on laptop, Send to phone; scan 3 pages; themes and photo; widget; Ring my phone on silent; Recent copies and a password manager; Quit and start again. Ask him to write down the step number, what happened, and the speed shown.
- [ ] Known limits, in the checklist and the release notes in plain words: the list "What Android and Windows don't allow as written" below; and that both sides need this version.
- [ ] Release notes: what's new in at most 12 lines, how to update, SmartScreen and antivirus lines. Today's text "Scan the QR code that opens in your browser" is out of date: the code is in the Dashy window.
- [ ] Commit. Whole-branch review, then ask the owner before publishing v0.12.0-beta.1.

---

# What Android and Windows don't allow as written
1. **Reaching the phone while Dashy is closed.** Android only lets the laptop reach it through the running alerts service. Closest: receiving, links and Ring work with the app closed when "Alerts on this phone" is on; otherwise Dashy must be open, and the window says so.
2. **Windows notification with an Open button.** A button needs an installed, registered program. Closest: the notification itself is clicked to open the file; once it has moved into the notification centre a click may do nothing, and the window's Files page has Open.
3. **Dropping files into the window.** The page never learns where a dropped file is, so Dashy copies it first (needs that much free space for a while). The Send button uses Windows' own dialog and needs no copy.
4. **A widget on the desktop.** Real Windows 11 widgets need a store-style package. Closest: a small always-on-top pill that hides during full-screen programs; "Show desktop" may hide it.
5. **Ringing on silent.** It uses the alarm volume. "Total silence" in Do Not Disturb, or a phone not on the Wi-Fi, still keeps it quiet, and a sleeping phone can start late.
6. **Transfers after a forced stop.** Screen off, background and swiping the app away are fine. "Force stop", some brands' battery savers, and a sleeping laptop end or pause it; after 10 minutes without a link it fails and is sent again from the start.
7. **Files over 4 GB on a FAT32 USB drive.** Windows can't store them there; Dashy says it couldn't save the file.
8. **Shared items without a size** (some cloud files) can't be offered; the phone asks to save them first.
9. **Scanning** is on the phone itself, but Google Play services downloads the scanner once, so the first use needs internet, and the phone needs about 2 GB of memory.
10. **Copies "in memory only"** holds for the Recent copies list. The existing Clipboard page on the phone still keeps copied pictures in Windows' temp folder while a phone is connected, as in 0.11.
11. **Where files land on the phone:** `Download/Dashy` (was `Documents/Dashy`), because Android lets an app write very large files there step by step without a permission. Old files stay where they are.
