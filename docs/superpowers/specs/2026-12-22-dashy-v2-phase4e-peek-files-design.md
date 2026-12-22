# Dashy v2 Phase 4, Round E: Screen peek and Send files — Design

Date: 2026-12-22. Expands the second half of Phase 4 of `2026-12-20-dashy-v2-design.md`. Delivery: Round E is its own plan and test build (`v0.10.0-beta.1`). The owner said to go straight on to Round E after Round D and to publish after testing; the choices below are my picks (the owner has said "go with your picks" throughout) and each is stated so it can be corrected.

## Intent and why
Look at the laptop and move files without getting up: see what is on the laptop's screen right now (is the download finished? what did that dialog say?) and send a photo or document to the laptop, or take a file from the laptop to the phone. Success: one tap shows the screen; picking files on the phone puts them in `Downloads\Dashy` on the laptop with a progress bar; files the owner drops in a laptop folder appear on the phone and can be saved; a half-sent file never looks like a finished one; a dropped Wi-Fi connection does not lose a transfer.

## Goals
1. **Screen peek** page: a Peek button shows a JPEG of the laptop screen sized for the phone; pinch to zoom and drag to pan; Refresh; an optional "Live" switch that refreshes about every 2 seconds while the page is open; a monitor picker when the laptop has more than one screen; Save/Share the picture to the phone.
2. **Send files to the laptop:** choose one or many files on the phone; they are saved in `Downloads\Dashy` on the laptop (never overwriting: `name (2).ext`); progress per file, cancel, and an automatic resume after a short reconnect.
3. **Files from the laptop:** the laptop folder `Downloads\Dashy\To phone` is listed on the phone ("From your laptop"); tap to save a file to the phone with progress and cancel; the list refreshes while the page is open.
4. Both live on one new section, **Files** (send and receive), and one new section **Screen** (peek).

## Non-goals
- Syncing or browsing the laptop's whole disk (only the two Dashy folders), folders/zip of folders, a laptop-side "Send to phone" right-click entry or drag-onto-pairing-page (the watched folder replaces it; builder note below), transfers while the app is closed (that is Phase 5), screen recording, remote control through the screenshot, audio.
- Files over 2 GB sent to the laptop; files over 200 MB saved to the phone (the WebView holds a download in memory).

## Anti-goals (a failure even if it works)
- **A path escape:** a name from the phone must never write or read outside `Downloads\Dashy` (`..`, absolute paths, drive letters, device names like `CON`/`NUL`, alternate streams `:`, trailing dots/spaces, reserved characters).
- **A half-sent file that looks finished:** the laptop writes `name.part` and renames only after the last byte and the size check; a cancelled or failed transfer deletes its `.part`.
- **A screenshot or a transfer freezing volume, music, the clipboard or the touchpad:** capture runs in its own short-lived process; file chunks are small and acknowledged one at a time so the socket is never flooded.
- **Filling the laptop's disk:** a free-space check before starting and a cap on parallel/unfinished transfers; stale `.part` files are cleaned at agent start and after a transfer has been idle for 10 minutes.
- **Leaking files:** only the laptop's `To phone` folder is readable by the phone, only by names the agent itself listed; no directory listing outside it.
- **A cross-layer timeout mismatch** (Phase 2/3 lesson): every command whose laptop-side work can exceed 5 s has its own agent limit and a longer phone timeout.

## Constraints
- The agent is a normal logged-in user process; the screen it can capture is the interactive desktop (not the lock screen, not UAC secure desktop — Windows shows black or fails there; say so).
- Windows code cannot run here: it is tested through fakes and text checks, then by the owner on the laptop. Capture is C#/PowerShell in its own short-lived process (like the apps scan), `System.Drawing`, DPI-aware.
- Message sizes: 16 MB maximum after login (existing limit); chunks are 256 KiB of file data sent as base64 inside a normal command (≈ 350 KB); the pre-login 4 KB limit is untouched. The existing `{type:'cmd'}` request/reply path is reused so flow control comes from the per-chunk reply.
- Phase 1–4 phone rules hold: 48 px targets, glass look, motion off under reduced motion, nothing under the dock, `overscroll-behavior` only on `html`, component styles under the 8 kB budget, `npm run check:layout` passes with the new pages.
- No new Capacitor plugin: saving to the phone uses the same `navigator.share` / anchor-download pattern the clipboard picture "Save" already uses.
- Release files carry the version in their names (already in `release.yml`).

## Approaches considered
**Screen capture.** (A) A short-lived PowerShell process per peek using `System.Drawing` `CopyFromScreen` with DPI awareness and JPEG encoding at a requested size — **chosen**: no new package, never blocks the shared helper, works from the user's session; costs about a second per shot (compile + capture). (B) A long-lived capture helper: faster Live mode but another resident process. Rejected for now (Live every 2 s is fine with A; revisit if the owner finds it slow). (C) A native package: unverifiable here. Rejected.

**Transfer protocol.** (A) Chunked request/reply commands over the existing socket with one chunk in flight — **chosen**: simple flow control, progress for free, resume = ask the laptop how many bytes it has. (B) Binary WebSocket frames with their own framing: faster but a second protocol to keep safe. Rejected. (C) A separate HTTP upload server on the laptop: a second open port and auth surface. Rejected.

**Files from the laptop.** (A) A watched folder `Downloads\Dashy\To phone`, listed by `file.list`, read by `file.read` in chunks — **chosen**: no UI needed on the laptop, works with Explorer drag and drop and any app's Save As. (B) A Windows "Send to" shortcut or a drop target on the pairing page — more entry points to build and test blind. Left for a later round.

## The design

### Commands (all reply; default limits unless stated)
- `screen.list` → `{ id: number; name: string; w: number; h: number; primary: boolean }[]` (cheap; computed in the short-lived process together with the first peek when needed — builder's call; may return just the primary when it cannot enumerate).
- `screen.peek { screen?: number, maxSide?: number, quality?: number }` → `{ jpeg: string /* data URL */, w: number, h: number, at: number }`; `maxSide` 400–2000 (default 1400), `quality` 40–90 (default 70). **Agent limit 10 000 ms, phone 14 000 ms.** Failure → "Couldn't capture the screen. The laptop may be locked." Errors from invalid arguments are plain sentences.
- `file.begin { name, size }` → `{ id: string, received: 0 }` (or an existing transfer's state, see resume); validates the name (rules below), size (1 byte – 2 GB), free space (size × 1.1 + 100 MB); creates `Downloads\Dashy\<name>.part`; at most 4 unfinished transfers.
- `file.chunk { id, offset, data /* base64 */ }` → `{ received }`: `offset` must equal the bytes received so far (otherwise "That file got out of order. Try again." and the reply carries `received` so the phone resumes); chunk ≤ 262 144 bytes before base64; writes are appended and flushed.
- `file.status { id }` → `{ received, size, name } | null` for resuming after a reconnect (the phone keeps the id; the agent keeps unfinished transfers for 10 minutes of idleness).
- `file.end { id }` → `{ name, path }`: size must match exactly, then `.part` is renamed to the final unique name; the final name is returned (e.g. `photo (2).jpg`).
- `file.cancel { id }` → deletes the `.part`.
- `file.list` → `{ name: string; size: number; at: number }[]` — regular files directly inside `Downloads\Dashy\To phone` (no sub-folders, no hidden/system files), newest first, ≤ 200, creating the folder on first use. **`file.read { name, offset, length }`** → `{ data /* base64 */, size, eof }` — `name` must be one the folder currently contains (resolved against a fresh listing, never joined from user text), `length` ≤ 262 144.
- Name rules (sender side names AND anything else): final path component only; characters `<>:"/\|?*` and control characters replaced by `_`; trailing dots/spaces removed; reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1–9`, `LPT1–9`, with or without an extension) get a leading underscore; empty → `file`; max 150 characters (extension kept); a name that still resolves outside the folder is rejected.

### Phone
- **Screen** page (`/screen`): Peek button, the picture inside a pinch-zoom/pan area (pointer events, `touch-action: none` only on that area), Refresh, Live switch (2 s, stops on leave/offline/hidden, never overlaps a request), monitor picker when `screen.list` has more than one, Save/Share. First peek shows a skeleton; a failure shows the agent's message in place and keeps the last picture.
- **Files** page (`/files`): two cards. **Send to laptop**: a Choose files button (`<input type=file multiple>`); a row per file with name, size, a progress bar, Cancel; failed rows show a plain reason with Retry; success shows "Saved as <name>". **From your laptop**: the list from `file.list` (refreshed every 5 s while open and online) with a Save button per file, progress and Cancel; the empty state says where to put files ("Put files in Downloads\Dashy\To phone on your laptop").
- Transfers run one chunk at a time per file (two files at once at most); on a dropped link the phone waits for `online`, calls `file.status`, and continues from `received`; after 3 failed resumes it shows Retry. Cancel on the phone sends `file.cancel`. Leaving the page does not cancel running sends (they continue while the app is open) but the page shows them again when reopened (a root service holds the queue).
- Both sections get Home cards and dock availability; Home grows to twelve cards.

## Testing
Test-first for: name sanitiser (table of hostile names), path resolution never leaving the folder, chunk ordering/offset rules, size/free-space/transfer-count limits, `.part` lifecycle (cancel, failure, idle cleanup, start-up cleanup), unique-name generation, resume via `file.status`, `file.read` only for listed names, JPEG/size argument clamps, per-command timeouts (a slow-dispatch server test for `screen.peek`), the phone transfer queue (chunking, progress, retry, cancel, resume after reconnect, two at a time), pinch-zoom maths, Live refresh (no overlap, stops on leave), page specs. Real-socket integration test: a 5 MB file sent in chunks over a real WebSocket lands byte-identical; a transfer interrupted mid-way and resumed lands byte-identical; hostile names never create a file outside the folder; a 2 GB `size` is refused when free space is short. Windows capture script by text checks (DPI awareness, `CopyFromScreen`, JPEG encoder, no `$`/backtick inside C#) and a fixture process; the layout check gains `screen` and `files`; the owner's checklist covers real captures (multi-monitor, scaling 125 %/150 %, lock screen) and real transfers.

## Known risks
- Screen capture of a protected window (some video players, DRM) shows black; the lock screen and UAC capture fail or are black.
- A big transfer over weak Wi-Fi is slow with one chunk in flight (≈ 1 round trip per 256 KiB); acceptable for photos/documents; very large videos are better served by a later faster path.
- Blob downloads of large files on the phone can fail on low-memory phones; hence the 200 MB cap with a plain message.
- `System.Drawing` capture ignores per-monitor DPI differences unless the process is DPI-aware; the script sets it, unverified here.

## Left to the builder
Exact icons, whether `screen.list` is its own call or folded into the first peek, JPEG default size/quality within the ranges above, pinch-zoom limits, chunk size within the limit, the free-space call, and where "Save" lands on the phone (share sheet vs download).
