# Dashy v2 Phase 2: Fixes — Design

Date: 2026-12-21. Expands the Phase 2 section of `2026-12-20-dashy-v2-design.md`; where they differ, this document wins. Phase 1 (new look) is done and published as test build `v0.5.0-beta.1`.

## Intent and why
Three things the owner hits in everyday use don't work well:
- **Clipboard pictures:** text goes both ways and phone → laptop pictures work, but pictures copied on the laptop never reach the phone.
- **Pairing:** it's a bare list of steps with one generic error. When something goes wrong (different Wi‑Fi, firewall, an old code, the laptop's address changed), the phone doesn't say which, or what to do.
- **YouTube sign-in:** you can't see from the phone whether it worked. The remote is also tied to Chrome (or Edge, if Chrome isn't installed); the owner wants to choose the browser.

Success: a screenshot copied on the laptop shows up on the phone within about two seconds; pairing tells you exactly what's wrong and how to fix it; YouTube sign-in shows "Signed in ✓" on the phone the moment it finishes, in the browser the owner picked.

## Goals
1. Laptop → phone clipboard pictures work, without slowing volume, music or other controls.
2. A guided pairing flow on the phone with live status and a specific fix-it message for each failure.
3. The laptop's pairing page shows live when the phone has connected.
4. Settings → Pairing: laptop name and address, Re-pair, Unpair.
5. YouTube sign-in as a step card with the result pushed to the phone.
6. Choose which installed browser the YouTube remote uses.

## Non-goals
- Finding the laptop automatically when its address changes (the owner chose re-scanning; automatic discovery may come later).
- Firefox for YouTube (it doesn't support the remote-control interface the remote uses).
- Using the owner's everyday browser profile (see Constraints).
- Sending other files (Phase 4) or a general chunked transfer system (Phase 4).

## Anti-goals
- A clipboard picture blocking volume, music or the clipboard itself for more than a moment.
- Leaving picture files to pile up on the laptop.
- An error message that blames the user or doesn't say what to do.
- Losing a working pairing because a Re-pair attempt failed.
- Signing in the owner's everyday browser or touching its profile.

## Constraints
- **Stack and tests as in Phase 1:** Angular 22 phone app, Node + TypeScript agent with one long-lived PowerShell helper (`agent/src/worker.ts`, 5 s per request). Windows- and Android-only behaviour is built test-first against fakes and checked on the owner's devices.
- **Messages:** 4 KB before login, 16 MB after (`agent/src/server.ts`).
- **Browsers:** Chrome no longer allows remote debugging on a user's everyday profile, and the remote needs remote debugging. So each browser gets its own Dashy profile folder, opened as a separate Dashy window; the owner signs in to Google there once per browser (as with Chrome today, `agent/src/chrome.ts`, `chrome-profile`). Supported: Chrome, Edge, Brave, Opera, Vivaldi.
- **Pairing data:** the token and port persist in `agent/config.json` across restarts. A "wrong code" therefore means a different install or a deleted config; an unreachable laptop can't be told apart from "address changed" or "Dashy not running". The server already closes a bad login with code 1008.
- **Compatibility:** pairing codes from v1 and Phase 1 keep working. An older agent paired with the new app must not break it (the app shows less, e.g. no laptop name).

## Approaches considered
**Clipboard pictures**
1. **Helper writes the picture to a temp file and makes the preview itself; only file paths pass through JSON — chosen.** Fast (saving a PNG takes well under a second), keeps the shared helper free, and needs no new image library in Node.
2. Faster JSON in PowerShell (hand-built strings). Still pushes megabytes through the helper's stdout, so a big screenshot can still stall other controls. Rejected.
3. A separate PowerShell process per picture. Avoids the stall but costs ~300 ms start-up per copy and still needs a way to hand the bytes over. Rejected.

**Laptop address changes:** re-scan the QR code, with a clear message — **chosen by the owner** — over automatic discovery on the home network (slower, blocked by some routers).

## The design

### 1. Clipboard pictures, laptop → phone
- **Prove the cause first:** a test (on the agent, with the fake worker) showing that a slow `clipGet` currently leaves `poll()` retrying the same sequence forever and holding the helper. Then fix.
- **Helper (`winScript.ts`):** `clipGet` for an image saves the full picture as PNG and a preview as JPEG (long side ≤ 1024 px, quality ~0.85) into `%TEMP%\dashy-clips\`, and returns `{ kind: 'image', full: <path>, preview: <path>, w, h }`. Text stays as today. Files are named by a unique id, never by user data.
- **Agent (`clipboard.ts`):** a clip item for a picture holds the preview as a data URL (sent to phones) plus the full file's path (kept on the agent only). `clipList` / `clipAdd` carry previews only, so reconnecting never moves more than the previews.
- **New command `clip.get { id }`:** returns the full picture as a data URL. PNG when the file is ≤ 12 MB; otherwise the agent asks the helper for a full-resolution JPEG (quality 0.92) and sends that. Errors: "That clipboard item is gone." / "That picture is too big to send." (over 16 MB even as JPEG).
- **Phone (`clipboard-tab.ts`):** the list shows the preview. **Copy to phone** and **Save** call `clip.get` first, with a busy state on that card, then do what they do today (Android needs PNG for Copy, so a JPEG is converted on the phone as today).
- **Give up after 3 tries:** if reading the same clipboard sequence fails 3 times, the hub marks that sequence as skipped (no more retries), logs `clipboard picture skipped after 3 failures` in the Dashy window, and moves on.
- **Clean-up:** a picture's files are deleted when its item leaves the history (20 items / 40 MB rule, `clip.delete`), and `%TEMP%\dashy-clips\` is emptied when the agent starts.
- **Every picture is stored the same way** *(builder's call)*: pictures sent from the phone (`clip.send`) are also written to a temp file with a preview, so all items have one shape (preview data URL for phones, full file kept on the agent), `clip.get` is the one way to fetch any full picture, and **Put on laptop** (`clip.use`) writes the full file back to the laptop's clipboard, never the preview. Sending a photo from the phone keeps working exactly as today from the owner's side.
- **History limits count the full files on disk** *(builder's call)*: the 20-item / 40 MB rule measures each picture's full file size, so the temp folder can never hold more than about 40 MB.

### 2. Pairing
**Server**
- `ready` gains `{ name: <laptop's computer name>, version: <agent version from agent/package.json> }`. Older apps ignore it.
- A loopback-only `GET /status` on the pairing page server returns `{ phones: <number of logged-in phones> }`.

**Laptop pairing page (`pairingPage.ts`)**
- Polls `/status` once a second. Shows *Waiting for your phone…* until a phone logs in, then *Phone connected ✓ — you can close this tab* (and stays that way while the agent runs).

**Phone pairing screen (`pages/pair.page.ts`)**
- A progress bar with three steps, the current one highlighted:
  1. **Start Dashy on your laptop** — "Double-click *Start Dashy.bat*. A QR code opens in your browser."
  2. **Scan the QR code** — the Scan button, plus "Can't scan? Paste the code instead".
  3. **Connecting** — live: *Laptop found → Checking the code → Connected ✓*, then Home after a short pause.
- "Laptop found" means the socket opened; "Checking the code" is the wait for `ready`.
- **Failure messages** (each with a button: *Try again* or *Scan again*):
  - The socket never opens within 8 s: "Can't reach your laptop. Make sure Dashy is running on it and both are on the same Wi‑Fi. If Windows asked about the firewall, allow Dashy on private networks. If the laptop restarted or changed Wi‑Fi, its address may have changed: scan its QR code again."
  - Closed with code 1008 and reason `unauthorized` before `ready`: "That code is old. Scan the QR code on your laptop again." Other 1008 closes (e.g. the 3-second login timeout on a slow network) count as "Something went wrong" *(builder's call)*.
  - Anything else: "Something went wrong while connecting. Try again."
- A failed attempt never replaces a working saved pairing: the new pairing is saved only after `ready`.

**After pairing (`connection.ts`, offline notice)**
- When a saved pairing can't be reached for more than a few seconds, the existing offline notice uses the same wording as above and offers *Try now* and *Scan QR again*.
- If the saved pairing is refused with 1008 (the laptop's code changed), the app says so and goes to the pair screen, keeping nothing stale.

**Settings → Pairing**
- Shows the laptop's name (from `ready`, remembered on the phone; "Your laptop" if the agent is older), its address (host:port from the pairing URL), and two actions: **Re-pair** (opens the pair screen; the old pairing stays until the new one succeeds; Back returns to Settings) and **Unpair this laptop** (moves here from its current spot in Settings, same behaviour).

### 3. YouTube sign-in and browser choice
**Browser choice**
- **Agent:** `yt.browsers` returns the installed supported browsers in a fixed order (Chrome, Edge, Brave, Opera, Vivaldi) as `{ id, name, current }`. Detection checks the usual install folders (`Program Files`, `Program Files (x86)`, `%LOCALAPPDATA%`) as `findBrowser()` does today. `yt.setBrowser { id }` saves `browser` in `agent/config.json`, closes the previous browser's Dashy instance (the separately launched browser on its own Dashy profile, via the remote-control command that closes that browser; the owner's everyday browser is a different instance and is never touched), waits until the remote-debugging port (9222) is free before launching the new browser, and reports "Close the Dashy window of *X* and try again" if it stays busy after 5 s *(builder's call)*. The new browser is used from the next YouTube command.
- **Profiles:** each browser uses `agent/<browser>-profile` (Chrome keeps the existing `chrome-profile` folder so the owner stays signed in).
- **Default:** with nothing saved, the current behaviour (Chrome, else Edge).
- **Phone (YouTube page, account card):** "Plays in: *Chrome*" with a **Change** button opening a sheet listing the browsers (radio list) and the line: "Firefox can't be controlled this way, so it isn't listed." After a change: "Opens in a separate Dashy window of *Brave*. Sign in to Google there once."

**Sign-in**
- **Agent:** `yt.signin` opens the sign-in page as today and starts watching: once a second for up to 5 minutes, it checks whether YouTube shows a signed-in account. When it does, or when the 5 minutes pass, it pushes `{ type: 'ytAccount', signedIn, avatar?, name? }` to all phones. `avatar` is the account picture's URL from the page; `name` only if the page exposes it without opening menus (builder's call). `yt.account` returns the same shape.
- **Phone:** tapping **Sign in with Google** shows a step card:
  1. "Sign-in page opened on your laptop" ✓
  2. "Finish signing in there" (spinner)
  3. On success: "Signed in ✓" with the account picture (and name when known). On timeout: "Didn't see a sign-in yet. Finish it on your laptop, then tap *Check again*."
- The YouTube page stops checking the account every 3 seconds; it reads it once when the page opens and then relies on the pushed message.

### Protocol
New and changed messages go in `PROTOCOL.md` and both `protocol.ts` files: `ready.name/version`, `clip.get`, preview-only clip items, `yt.browsers`, `yt.setBrowser`, the `ytAccount` push, and the loopback `/status` endpoint.

## Testing
- Test-first for all logic: the clipboard hub (preview items, `clip.get`, give-up after 3 failures, file clean-up through an injectable file system), helper result parsing, browser detection (injectable `existsSync` and environment), config save, the sign-in watcher (fake clock and fake page), server `ready` fields and `/status`, the phone's connection-failure classification (open timeout, 1008, other), the pair screen's steps, Settings → Pairing, and the YouTube step card.
- The automated phone layout check (`npm run check:layout`) runs again on the changed screens.
- Windows behaviour (temp files, PowerShell image code, browser launch) is checked by hand on the owner's laptop with a short checklist; each phase ends with a pre-release test build after the owner's yes.

## Known risks
- The cause of the picture bug is a strong hypothesis; the first task proves it.
- Opera and Vivaldi install paths vary; a browser that isn't found simply isn't listed.
- YouTube can change its page, breaking the sign-in check; the 5-minute timeout and *Check again* keep the phone from waiting forever.
- Android may refuse to read some saved PNG sizes for **Copy to phone**; **Save** still works.

## Left to the builder
Exact wording polish within the voice above, the preview size and quality within the limits given, temp file naming, how the account name is read (if at all), the exact detection paths per browser, and the internal shape of helper results.
