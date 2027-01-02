# Protocol (v2)

One WebSocket on the LAN (`ws://`). Everything after the first two frames is encrypted: `Noise_NNpsk0_25519_AESGCM_SHA256` (`agent/src/noise.ts`, `app/src/app/noise.ts`, `net/Noise.java`; all three pass the same published test vector). The JSON messages described below travel inside it.

## The encrypted link

1. The phone's first frame is binary: `0x02 | length of id (1 byte) | id | Noise message 1`, within 3 s. The id is `pair`, `local` or a phone's 12 hex characters. The prologue is `dashy/2|<id>`.
2. The laptop answers with Noise message 2, one binary frame. An unknown id, a wrong key or anything else: close 1008 `unauthorized`. A text first frame is an app from before encryption: close 4001 `update`.
3. After that each JSON message is one or more binary frames, each one Noise transport message of `flag | at most 65518 bytes` (1 = more follows, 0 = last).

**Keys** (32 bytes each, never logged):
- `pair`: the secret in the QR code, `{"v":2,"url":"ws://<ip>:8787","secret":"<64 hex>"}`.
- A phone's own id: its own key. A connection made with `pair` can do one thing: if its `hello` lists `key` in `can`, it is sent `{"type":"key","id","key"}` and nothing else (without `key`, only `ready`: a test of the code). Any `role` is refused, and it is closed after 10 s. The phone saves the key and connects again with it. The first sign-in with a new key replaces the QR secret, removes every other key not yet used, cuts `pair` connections and shows a notice on the laptop. At most 8 phones; the one unused longest makes room.
- `local`: SHA-256 of `dashy local` followed by the token in `config.json`. Only for asking whether Rabtix is already running (`role: "watch"`), from loopback and without an `Origin` header. The token is replaced on updating from a version without encryption.

Before sign-in the laptop allows 8 connections from one address and 32 in all.

## Away from home (the relay)

Off until **Use away from home** is on. The same encrypted link, carried by a relay that cannot open it (`relay/`, on Cloudflare beside the website).

- **Tokens** (hex of HMAC-SHA256): the laptop's `host` = HMAC(away secret, `rabtix away host`), `room` = SHA-256(host); a phone's `guest` = HMAC(its own key, `rabtix away guest`). The laptop lists SHA-256(guest) of its confirmed phones.
- **Connect:** `wss://<relay>/away/<room>` with `Sec-WebSocket-Protocol: rabtix, <token>`. Anything else is a plain 404.
- **Laptop to relay:** text `{"t":"allow","hashes":[…]}` and `{"t":"close","n","code"}`; binary `n | frame`. **Relay to laptop:** `{"t":"open","n"}`, `{"t":"close","n"}`, binary `n | frame`. **Phone:** binary frames only. The text `ping` is answered `pong`.
- **Refusals** are said first, as text `{"t":"bye","code":N}`, then the socket closes: 4001 not allowed, 4004 laptop not there, 4008 two phones already, 4009 too big (70 000 bytes), 4029 day limit (2 000 000 messages or 2 GB per laptop).
- **Handshake:** as at home with the prologue `dashy/2|away|<id>`, only with a phone's own key (never `pair` or `local`), and no `role`.
- **The phone** tries home first and the relay after 2.5 s. Away it sends `{"type":"ping"}` every 2 s, merges pointer moves to 30 a second, asks for smaller pictures, and looks for home every 30 s.
- **The laptop** tells a signed-in phone `"away": {"url","room"}` (or `null`) in `ready`. Away it accepts only the commands listed in `agent/src/away/policy.ts`; the rest answer "That works at home only."

## Messages

1. The first message is `{"type":"hello"}` (with `name`, `can` and `role` as described below).
2. Server replies `{"type":"ready","name":"<laptop's computer name>","version":"<agent version>"}` (`name` and `version` are optional). A 1008 close with reason `unauthorized` before `ready` means the key is no longer accepted, and the phone reads it as "that code is old".
3. Server then pushes `{"type":"stats","ts":<ms>,"cpu":{"load":0-100},"ram":{"used":bytes,"total":bytes},"gpu":{"load":0-100,"temp":celsius}}` every second.

A message before sign-in over 4096 bytes closes the socket. Commands (`{id, cmd, args}` -> `{id, ok, error?}`) are described below.

## Commands (Phase 2)
After `ready`, the client may send `{"type":"cmd","id":<int>,"cmd":"<name>","args":{"level":0-100}}`; the server answers `{"type":"result","id":<same>,"ok":true,"data":...}` or `{"ok":false,"error":"<message for the user>"}`. A command with an unknown name or non-integer id is ignored; a bad `level` gets an error reply.

| cmd | args | data |
|---|---|---|
| `controls.get` | | `{volume:0-100, muted:boolean, brightness:0-100\|null}` |
| `volume.set`, `brightness.set` | `level` | |
| `mute.toggle` | | new muted state (boolean) |
| `media.playPause`, `media.next`, `media.prev` | | |
| `discord.press` | `{kind: 'mute' \| 'deafen'}` | presses F13 (mute) or F14 (deafen) as a global key, nothing else; fails when Discord isn't running. Feature `discord` |
| `gpu.reset`, `pc.sleep` | | 5 s cooldown between uses |
| `pc.lock` | | |

Each command times out after 5 s with an error reply, except `pc.boost` (35 s), `yt.setBrowser` (12 s), `yt.signin` (15 s), `clip.get` (25 s), `apps.list` (15 s), `apps.icons` (15 s), `apps.open` (15 s), `screen.list` (10 s) and `screen.peek` (10 s). The phone always waits longer than the laptop (15 s, 20 s, 30 s, 20 s, 20 s, 20 s, 14 s and 14 s for the last eight), so the laptop's own message arrives first.

## Later additions
| cmd | args | data |
|---|---|---|
| `pc.sleep`, `pc.shutdown` | | 5 s cooldown. Shutdown waits 10 s so it can be cancelled |
| `pc.cancelShutdown` | | |
| `pc.boost` | | `{freed: bytes}` (asks Windows to trim background apps' memory) |
| `nowPlaying` | | never the video Rabtix's own YouTube is playing (that lives in the `yt.*` commands), and media keys don't reach it |
| `media.shuffle`, `media.repeat` | | toggles shuffle; cycles repeat off → all → one. Only for players that support it (`nowPlaying.shuffle` / `.repeat` are `null` when they don't) |
| `yt.state`, `yt.open`, `yt.search`, `yt.playPause`, `yt.seek`, `yt.volume`, `yt.fullscreen`, `yt.next`, `yt.prev` | see agent/src/controls.ts | YouTube remote |
| `yt.jump` | `videoId` | plays that video from the current playlist (`yt.state.playlist` lists the queue) |
| `clip.send`, `clip.use`, `clip.delete` | `kind`+`text`/`image`, `id` | shared clipboard; server pushes `clipList` / `clipAdd` / `clipDel`. `clip.use` writes the full picture (never the preview) back to the laptop's clipboard |
| `clip.get` | `id` | `{image}`: the full picture of a clipboard item as a data URL (see "Clipboard pictures"). Errors: "That item isn't a picture.", "That clipboard item is gone.", "That picture is too big to send." |
| `yt.browsers` | | `{id, name, current}[]`: the installed browsers among Chrome, Edge, Brave, Opera, Vivaldi (ids `chrome`, `edge`, `brave`, `opera`, `vivaldi`), in that order |
| `yt.setBrowser` | `browser` (an id from `yt.browsers`) | Switches the browser YouTube plays in. Errors: "That browser isn't installed on this laptop.", "Switching browser… try again in a few seconds.", "Close the Rabtix window of {name} and try again.", "Couldn't save the browser choice." The laptop allows 12 s, the phone 15 s |
| `yt.account` | | `{signedIn, avatar, name}` (`avatar` and `name` may be `null`) |
| `yt.signin` | | Opens Google's sign-in page in the chosen browser and starts the sign-in watcher (see `ytAccount`). The laptop allows 15 s (a cold browser can be slow to launch), the phone 20 s |

## Round A: Tasks, Apps and Quick actions
| cmd | args | data |
|---|---|---|
| `tasks.list` | | `{name, count, cpu, mem, canEnd}[]`: running programs grouped by name (`cpu` in %, `mem` in bytes), at most 200 groups, sorted by CPU then memory. Cached 1.5 s. `canEnd` is `false` for a group made only of Rabtix's own processes |
| `tasks.focus` | `name` (string, a program name) | Brings that program's window to the front (restores it if minimised). Errors: "That program has already closed.", "That program has no window to show." |
| `tasks.end` | `name` (string, a program name) | Force-ends every process of the group except Rabtix's own. Replies `{ended, refused}`: the phone says "(some parts Windows kept open)" when `refused` > 0. Errors: "Windows didn't allow closing that program." (every process refused), "That program has already closed.", "Rabtix can't close itself from here." Rabtix's own pids are the agent, the cmd/PowerShell that started it (only a shell, never e.g. explorer.exe) and everything below them (so its console host) |
| `apps.list` | `refresh` (boolean, optional) | `{id, name}[]` of installed programs, sorted by name. Cached 5 minutes; `refresh: true` rescans. The first scan can take several seconds |
| `apps.icons` | `appIds` (string[], at most 24) | `{[appId]: dataUrl\|null}`: 64 × 64 PNG data URLs, cached for the session; `null` means "use a letter tile" (also for ids not in the last scan). More than 24 ids: "Which programs?" |
| `apps.open` | `appId` (string) | Opens that program on the laptop. Only an id from the laptop's own last scan is launched; anything else (a path, a command, an id a refresh dropped) is rejected with "That program isn't in the list. Refresh and try again." Not `{id}`: `id` is a number elsewhere |

- **Rabtix can't be ended.** The agent's own process and every process whose parent chain reaches it (the PowerShell helper and any children) are found by process id and parent id, never by name. Ending `node` closes the user's other Node programs and never the agent; a group made only of Rabtix's own processes has `canEnd: false`. There is no protected-name list: anything else the user can end, can be ended.
- **Limits.** `apps.list` and `apps.icons` run in their own short-lived PowerShell (never the shared helper, so volume, music and the clipboard are not held up). The laptop allows 15 s for each (`apps.open` too, since a cold first scan may run inside it; the agent also scans once at start) and the phone 20 s; `apps.icons` waits for a scan when none is cached, and the agent extracts icons one request at a time, as does the phone; every other Round A command uses the default (laptop 5 s, phone 6 s).
- **Phone messages.** After `apps.open` fails with "isn't in the list", the phone says "That program isn't on this laptop any more." Quick actions are saved on the phone only (`quick-actions-v1`: `[{id, name}]`, at most 8; icons in `quick-icons-v1`).

## Round B: Sound by app, Keep awake and Power mode
| cmd | args | data |
|---|---|---|
| `mixer.list` | | `{app, name, volume, muted, active}[]` or `null`. One row per program that has a Core Audio session (`app` = lowercase program key, `name` = display name, `volume` 0-100, `active` = making sound right now). A program with several sessions (a browser has one per tab or stream) is one row: `volume` is the loudest session and `muted` is true only when every session is muted. Sorted active first, then by name. `null` means the audio API could not start (the phone hides the card) |
| `mixer.set` | `app` (string, a program key from `mixer.list`), `level` (0-100) | Sets the volume of every session of that program. Errors: "Which program?" (missing or bad `app`), "That program isn't playing sound any more." (no session of it), "Sound by app isn't available on this laptop." (the audio API could not start) |
| `mixer.mute` | `app` (string) | Mutes every session of that program, or unmutes them when all are muted. Replies the new muted state (boolean). Same errors as `mixer.set` |
| `power.get` | | `{keepAwake:boolean, screen:boolean, until:number\|null, mode:'efficiency'\|'balanced'\|'performance'\|null}`. Read from the helper's real state: if the helper restarted and no longer holds Keep awake, the agent clears its timer and replies `keepAwake:false`. `until` is the epoch ms the laptop may sleep again, `null` = until turned off. `mode: null` = this laptop has no power-mode setting (the phone hides the picker) |
| `power.keepAwake` | `on` (boolean), `minutes` (`60`, `120` or `0`), `screen` (boolean, optional) | Replies the same as `power.get`. `minutes: 0` means until turned off (this is what lets a running Keep awake change to "until I turn it off" without switching off first); when `minutes` is left out while already on, the deadline is kept. `screen: true` also keeps the display on. `on: false` always releases. A call with `on: true`, `screen` set and no `minutes` while Keep awake is off changes nothing and replies with the current state (a stale Keep screen on tap after the deadline must not start an open-ended hold); the phone's Keep awake switch always sends `minutes`. Errors: "Turn Keep awake on or off." (`on` not a boolean), "Pick 1 hour, 2 hours or until you turn it off." (bad `minutes`), "Keep screen on must be on or off." (`screen` not a boolean) |
| `power.mode` | `mode` (`'efficiency'`, `'balanced'` or `'performance'`) | Sets the Windows power mode (overlay scheme `961cc777-2547-4f9d-8174-7d86181b8a7a`, `00000000-0000-0000-0000-000000000000`, `ded574b5-45a0-4f42-8737-46345c09c238`) and replies the same as `power.get` with the mode read back, so the phone follows what Windows really applied. Errors: "Which power mode?" (bad `mode`), "This laptop doesn't allow changing the power mode from here." |

- **Argument names.** `app` (string) and `level` (0-100) already existed; Round B adds `on` (boolean), `minutes` (number), `screen` (boolean) and `mode` (string). The dispatcher validates each with a plain-language error.
- **Keep awake lives in the helper and the agent.** The helper calls `SetThreadExecutionState` from its main loop (the setting lasts only while that thread lives, so closing the helper releases it). The agent holds the deadline timer, so Keep awake still ends with no phone connected, and a failed release still clears the agent's state.
- **Limits.** No new timeouts: every Round B command goes through the shared helper and uses the default (laptop 5 s, phone 6 s). The phone polls `mixer.list` every 2 s while Controls is open, quietly (no error toast), and stops when the page closes, the link drops or the laptop says it can't (`null`). It reads `power.get` when the link comes up and after every change, and follows the values read back.
- **Phone messages.** "Nothing is making sound right now." (no rows), "Closing the lid still puts the laptop to sleep." (Keep awake help text). A Windows-only failure removes a card instead of showing an error.

## Round D: Remote input (Slides, touchpad, keyboard)
Fast path, no reply, accepted only after login (an `in` message before login is not a `hello`, so the agent closes the socket with code 1008, like any other first message that isn't a correct `hello`):

| message | fields | limits |
|---|---|---|
| `{type:'in', k:'move', dx, dy}` | whole numbers, pixels | each of `dx`, `dy` is rounded and clamped to ±1000 |
| `{type:'in', k:'scroll', dx, dy}` | whole wheel notches (`dy` positive scrolls the page down, `dx` positive scrolls right) | clamped to ±50 |
| `{type:'in', k:'btn', b:'left'\|'right', down:boolean}` | press or release a mouse button | |

- A message that fails validation is ignored: no error reply, no disconnect.
- **Pacing.** The phone sends the first movement at once, then at most one `move` per screen frame; lifting the finger sends the rest before the button goes up.
- **Size and rate.** After login an `in` message longer than 4096 characters is dropped (the other post-login messages may be up to 16 MB). Per socket, more than 300 `move`/`scroll` messages in one second are ignored (the excess only). `btn` messages are never dropped by the cap (a lost button-up would leave the button down). Typed text is a command, never an `in` message, so the cap never touches it.
- **Ordering.** Only `move` and `scroll` may be coalesced (their deltas are summed) before they reach Windows. Button events, key presses and typed text are never dropped, merged or reordered. A button event waits for the movement before it.

Commands (reply as usual, default timeouts: laptop 5 s, phone 6 s):

| cmd | args | data |
|---|---|---|
| `input.key` | `key` (an id from the list below), `mods` (optional array of `ctrl`, `alt`, `shift`, `win`; no duplicates) | Presses the key with those modifiers held, then lets go |
| `input.text` | `text` (string, 1 to 500 characters, counted in UTF-16 units) | Types the text as Unicode, so any language, emoji and newlines work. Surrogate pairs are kept together; the phone splits longer text at a safe place and sends the pieces in order |
| `input.click` | `b` (`'left'` or `'right'`), `double` (boolean, optional) | One click, or a double click |
| `input.release` | none | Lets go of every key and mouse button the helper holds. It also cancels typing queued before it. If the owner's own physical mouse button is down at that moment, Windows reports it as down and the release ends that drag too |

- **Key ids (exact):** `a` to `z`, `0` to `9`, `Space`, `Enter`, `Tab`, `Esc`, `Backspace`, `Delete`, `Up`, `Down`, `Left`, `Right`, `Home`, `End`, `PageUp`, `PageDown`, `F1` to `F12`. Anything else is refused.
- **Slides page mapping:** Next = `Right`, Previous = `Left`, Black screen = `b`.
- **Errors:** "Which key?" (missing or bad `key`), "That key isn't allowed." (not in the list), "Which modifier keys?" (bad `mods`), "Type something first." (empty `text`), "That's too much to type at once." (more than 500 characters), "Which button?" (bad `b`), "The laptop can't keep up with typing — wait a moment." (more than 200 key or text operations waiting), "Remote input isn't available on this laptop." (no input sink). Also "Typing was cancelled." (an `input.release` arrived after it was queued), "The laptop input is restarting — try again.", "The helper process stopped unexpectedly.", and the two "didn't respond" messages: "The laptop didn't respond to that key press." (an `input.key` or `input.click` not answered within 4.5 s) and "The laptop didn't respond to that typing." (an `input.text` not answered within 4.5 s)
- **Order.** `input.key`, `input.text` and `input.click` run one after another in the order they arrive; a failure only fails its own reply. The 200-operation cap is on those still waiting. An operation that the helper never answers fails after 4.5 s. `move`, `scroll` and `btn` messages do **not** go through this queue: they are applied at once, so the order between a mouse button and text or keys still waiting in the queue is not guaranteed. The phone sends a long paste one `input.text` piece at a time, each after the previous reply; if a piece fails the remaining pieces are dropped, but keys or text typed after the paste are still sent, so an Enter queued behind a failed paste still arrives. Leaving the page, hiding the app or losing the link also drops the pieces that have not gone out yet.
- **Never stuck.** The agent lets go of everything held (`releaseAll`) when the last logged-in phone disconnects, when `input.release` arrives (it cancels typing queued before it), when the input helper restarts, and when a socket that pressed a mouse button closes, even if another phone is still connected (the agent tracks which buttons each socket holds). The phone sends `input.release` as soon as the link is online (on opening the page and again after every reconnect, since the agent may not have noticed an old socket dying yet). The phone also sends `input.release` when the Touchpad or Slides page is closed, when the app goes to the background and when the link goes offline, and clears its own held state (sticky modifiers, held buttons).
- **Heartbeat.** The agent pings every signed-in socket every 2 s and terminates a socket with no sign of life for 5 s (see "Live links" below), so a dead Wi-Fi link is noticed in about 6 to 8 s and whatever that socket held is released; the phone's browser answers pings by itself. When the agent stops (Ctrl+C or closing its window) it releases first, waiting at most 1 s, and a newly started agent releases anything a killed predecessor left held before its first input.
- **The input helper.** Windows input goes through a second PowerShell helper, separate from the one used by volume, media and the rest, so typing can never delay them and a problem in it never breaks them. It starts on the first input and closes after 2 minutes without any, so the first use after a long pause takes about half a second longer. If it dies, the next one is released first before anything else is written to it. After an agent start the first helper is released first too. The first call of a new helper may take up to 20 s (PowerShell compiling its code on a slow laptop); input pressed meanwhile waits for that release and is delivered after it, never dropped.
- **Limits.** Elevated programs, the lock screen and UAC prompts do not receive injected input (Windows blocks it). Some games and remote-desktop windows ignore Unicode typing.

## Round E: Screen peek and Send files

All are ordinary commands (`{type:'cmd', id, cmd, args}` -> `result`). `id` is the request number, so a transfer is named by `fileId` (a string) and a screen by `screenId` (a number; `screen` already means "keep screen on" in `power.keepAwake`).

### Screen peek

| cmd | args | data |
|---|---|---|
| `screen.list` | none | `{id, name, w, h, primary}[]`: the laptop's screens in real pixels (`id` counts from 0, `name` is "Screen 1", "Screen 2"…). Cached 5 s; a failed `screen.peek` empties the cache |
| `screen.peek` | `screenId` (whole number, optional: the primary screen), `maxSide` (400 to 2000, default 1400), `quality` (40 to 90, default 70) | `{jpeg, w, h, at}`: `jpeg` is a `data:image/jpeg;base64,` URL, `w` × `h` its size, `at` epoch ms. `maxSide` and `quality` out of range are clamped, anything that is not a number gets the default |

- **Following the pointer** (feature `follow`; the touchpad's picture). `follow: true` shows the screen the pointer is on (`screenId` is then ignored) and adds `pointer: {x, y}` to the reply, in pixels of the picture. The phone zooms on its own side and asks for a larger `maxSide` when zoomed in. The phone asks for the next picture once the last one has arrived, about once a second when the pad has been left alone for 4 s, and gives up on one after 7 s so a dead link is still noticed.
- **Errors:** "Which screen?" (`screenId` is not a whole number of 0 or more, or there is no such screen), "Couldn't capture the screen. The laptop may be locked." (any failed capture), "Screen peek is not available on this laptop." (no capture source). A locked laptop can also give a black picture instead of the message.
- **Limits.** Agent 10 s, phone 14 s for both. Captures have a PowerShell of their own (9 s limit each), started by the first request and closed after 20 s without one, never the shared helper, so it cannot hold up volume, music or the clipboard. Captures run one at a time; identical requests that overlap share one picture. The script lowers the JPEG quality until the picture is at most 6,000,000 bytes, and the agent refuses one over 8,388,608 characters.
- **Log.** A failure prints `screen.peek failed (<stage>/<type>)` (or `screen.list`) in the Rabtix window, at most once a minute per kind, for example `screen.peek failed (capture/Win32Exception)`. No paths or message text are included.
- **Phone.** It asks for `maxSide` = its own screen width in physical pixels, between 800 and 2000. **Live** asks for the next picture 0.5 s after the previous one arrived (2 s with a laptop that lacks `follow`), never two at once, and stops when the page is left, the app is hidden or the link drops. The zoom is kept while the picture size stays the same, and goes back to fit for another size or screen.

### Send files: the old commands
Phone-to-laptop sending with `file.*` is gone (see **Transfers** below). `file.begin`, `file.chunk`, `file.status` and `file.end` answer "Update Rabtix on your phone to send files."; `file.cancel` answers `{saved: false}`. The **To phone** folder below works as before: putting a file there counts as picking it.

### Send files: laptop to phone

| cmd | args | data |
|---|---|---|
| `file.list` | none | `{name, size, at}[]`: the files in `Downloads\Rabtix\To phone`, newest first (`at` = last change, epoch ms), at most 200. Cached 1 s |
| `file.read` | `name` (exactly as listed), `offset`, `length` (1 or more; at most 262,144 is returned) | `{data, size, eof}`: base64 bytes, the file's size now, and whether this reaches the end |

- Only ordinary files directly in the folder are listed: no subfolders or links, no names starting with a dot, no `desktop.ini` or `Thumbs.db`. `file.read` serves only a listed name.
- **Errors:** "Which file?" (no `name`), "That file isn't in the To phone folder any more.", "That part of the file isn't valid." (bad `offset` or `length`), "Couldn't read the To phone folder." (`file.list` and `file.read`).
- **Phone.** It polls `file.list` every 5 s while the Files page is open. It saves files up to 209,715,200 bytes (200 MB), 2 at a time, fails if the size changes on the way, and when all bytes are in waits for a tap on **Save**. The Android app then writes the file to `Documents/Rabtix` in 786,432-byte pieces under the temporary name `dashy-<16 hex>.part`, checks its size and renames it (`name (2).ext` when the name is taken; names are cut to 255 bytes). If Android refuses that folder, the file goes to the app's cache and the share sheet opens. A browser uses its own share sheet or download.

### Big replies and live links

- Every message to a phone goes through one queue per socket, so messages never interleave. A message over 262,144 bytes is sent as WebSocket fragments of that size, each one after the previous was written, so pings travel in between. Statistics wait behind a big reply. A socket with more than 64,000,000 bytes queued is terminated.
- **The agent** counts a phone as alive when it answers a ping or sends anything, when bytes keep arriving from it, or when a backlog of queued output is actually draining. 5 s of none of those ends the socket.
- **The phone** drops the link after 8 s without any message from the laptop (statistics arrive every second), except while it waits for a command whose own timeout is longer than 8 s (for example `clip.get` or `screen.peek`) and that time has not run out. Commands with the default 6 s never hold a dead link open.

### `ytAccount` (server push)
`{"type":"ytAccount","account":{"signedIn":bool,"avatar":string|null,"name":string|null},"timedOut":bool}`. After `yt.signin` the agent checks every 1 s for up to 5 minutes and pushes this once: when the sign-in is seen (`timedOut:false`) or at the timeout (`timedOut:true`). When you are already signed in and tap **Switch account**, the watcher waits for the account to really change; if it doesn't within 5 minutes it ends with `signedIn:true, timedOut:true`.

### Clipboard pictures
- Pictures copied on the laptop reach the phone as previews only: `clipAdd` and `clipList` items carry the preview data URL (JPEG, long side up to 1024 px) in `image`. The full picture comes from `clip.get {id}` as `{image}`: a PNG data URL if it is at most 16,000,000 characters, otherwise a full-resolution JPEG (quality 0.92), otherwise the error "That picture is too big to send." The phone gives `clip.get` 30 s.
- The laptop keeps the files in `%TEMP%\dashy-clips\`. The folder is emptied when the agent starts, and a picture's files are removed when it is deleted or falls out of the history (20 items / 40 MB, counting each picture's full file).
- A clipboard read times out after 10 s. A picture that fails to read 3 times is skipped (log line `clipboard picture skipped after 3 failures`).

### Pairing page status
The pairing page server (loopback only, port 8788) also answers `GET /status` with `{"phones":<number of phones logged in>}`. The QR page polls it and shows "Phone connected ✓ — you can close this tab" once a phone is connected.

### Browser profiles
Each browser has its own Rabtix profile folder, `agent/<id>-profile` (Chrome keeps `agent/chrome-profile`). The chosen browser is saved in `agent/config.json` as `browser`.

Before login only 4 KB messages are accepted; after login up to 16 MB (clipboard pictures).

## Transfers, links and Ring my phone
`ready.features` includes `xfer`, `link`, `sent`, `ring` and `discord`. A phone that finds `xfer` missing on its `files` connection closes it and says "Update Rabtix on your laptop to send files."

`hello` may carry `name` (the phone's model, cut to 40 characters) and `can` (at most 10 short strings; the laptop only pushes what a connection lists). The app sends `["xfer","link","sent"]`, the watch connection `["xfer","link","sent","ring","discord"]`.

### The `files` connection
`{"type":"hello","role":"files","device":"<random id, required>","name","can":["xfer"]}`. The phone's native service moves the bytes over it. It gets `ready`, then only `result` and `xfer` messages, and does not count as a phone. It accepts only `xfer.*` (not `xfer.room`) and `ring.found`; others answer "That isn't allowed here." At most 4 at once (a fifth is closed with 1013 `too many`); a new one with the same `device` closes the old one (1000 `replaced`). Ping every 5 s, dropped after 20 s of silence. A message is at most 400,000 characters.

### Offers
`offerId`: 24 lower-case hex characters, made by the sender. 1 to 100 files, numbered from 0; sizes are whole numbers from 0 to 2^53-1, and so is their sum.

States: `asking` -> `running` -> `done`, or `declined`, `cancelled`, `expired` (no answer in 120 s), `failed`. The last five are final. A lost connection does not change the state; a running offer with no activity for 10 minutes becomes `failed`. Final offers are remembered for 10 minutes (at most 100). At most 4 unfinished offers per device, 8 in all. Files go one after another; the phone runs at most 2 offers at once. Cancel, decline, expire and fail delete the unfinished part; files that already arrived stay.

Room needed on the receiving side: bytes still to come (this offer plus the other accepted ones) + 268,435,456; checked at the offer and at the answer. During a transfer it is checked every 67,108,864 bytes and fails when free space is under the bytes still to come + 52,428,800.

### Commands on a `files` connection
The laptop's limit is 30 s (the phone waits 35 s); `xfer.end` 60 s and 70 s.

| cmd | args | data |
|---|---|---|
| `xfer.offer` | `offerId`, `files: {name,size}[]` | `{state, room}`; the same id from the same device gives the present state again |
| `xfer.state` | `offerId` | `{state, error?, files: {received, name?}[]}`, or `null` if unknown; `name` = the final name once saved |
| `xfer.chunk` | `offerId`, `file`, `offset`, `data` (base64, 1 to 262,144 bytes) | `{received}`; `offset` must equal what has been received |
| `xfer.end` | `offerId`, `file` | `{name}`; safe to repeat. The last file makes the offer `done` |
| `xfer.answer` | `offerId`, `accept`, `noRoom?: true` | accept: `{files: {name,size}[]}`, and the offer belongs to this `device` (safe to repeat). Otherwise `{}`. The first answer counts |
| `xfer.read` | `offerId`, `file`, `offset`, `length` (1 to 262,144), `saved` (bytes of the whole offer written so far) | `{data, size, eof}` |
| `xfer.got` | `offerId`, `file` | `{}`; the phone has saved this file. The last one makes the offer `done` |
| `xfer.cancel` | `offerId`, `reason?: "no-room" \| "failed"` | `{}`, also for an unknown one |
| `ring.found` | `id` | `{}` |

`room` is `{drive, folder, free}`, e.g. `{"drive":"C:","folder":"Downloads\\Rabtix","free":90194313216}`; `folder` is relative to the user's home folder when inside it, otherwise the path without the drive. Up to 4 chunks or reads may be on their way at once; the laptop handles them in order. After an error or a new connection the phone waits for what is on its way, asks `xfer.state` (uploads) or looks at its own file (downloads), and goes on from there; three tries in a row with no progress fail. An id that belongs to another device behaves as unknown. Received files are saved in the laptop's folder through a `dashy-<24 hex>.part` file; the final name appears only at `xfer.end` and never overwrites (`name (2).ext`).

Errors (exact): "That transfer isn't running any more." "That file got out of order. Try again." "That part of the file isn't valid." "That list of files isn't valid." "That name isn't allowed." "Your laptop doesn't have enough free space for that." "Your phone doesn't have enough free space for that." "Too many transfers are waiting. Finish or cancel one first." "That file changed while it was being sent." "The laptop couldn't save that file." "The folder for received files isn't there. Pick another in Settings on the laptop." "The connection was gone for too long." "Nobody has said yes to that yet."

### Commands on the app connection
| cmd | args | data |
|---|---|---|
| `xfer.room` | | `room` |
| `link.open` | `url` | `{host}`; at most 5 in 10 s. Errors: "That isn't a web link.", "Too many links at once. Wait a moment." |
| `sent.get` | `id` | `{kind:"text", text}` or `{kind:"link", url}`; "That isn't there any more." |

Text for the laptop's clipboard uses `clip.send`.

### Pushed by the laptop
- `{"type":"xfer","offerId","state","error"?}` to the offer's own `files` connection at each change of state.
- To app and watch connections whose `can` has `xfer`, and again to one that joins while it still applies: `{"type":"offer","offerId","count","total","files":[{name,size}],"secondsLeft"}` (the first 8 files, names cut to 80 characters) and `{"type":"offerEnd","offerId"}` (answered, cancelled or expired).
- To those whose `can` has `sent`: `{"type":"sent","id","kind":"link","url"}` or `{"type":"sent","id","kind":"text"}` (fetch with `sent.get`). The laptop keeps the last 20 for 10 minutes, in memory; a watcher that joins gets those it has not had (by `device`), the app connection is not sent old ones.
- `{"type":"ring","id","seconds":60}` and `{"type":"ringStop","id"}`: watch connections with `ring`; not repeated on joining.
- Every message to a watch connection stays under 8,192 characters.

### Links
A string of at most 2,000 characters that `new URL()` accepts, `http:` or `https:`, with a host and no user name or password. What is used is `URL.href`.

## Watch connection (alerts in the background)
A second kind of connection, for the phone's background service. The laptop's `ready` (to ordinary phones and watchers alike) carries `features: ["watch","history","alerts","xfer","link","sent","ring","discord","hidden","follow"]`. An older laptop sends no `features` and treats a watcher as an ordinary phone, so the service disconnects unless `watch` is listed.

Login: `{"type":"hello","role":"watch","since":<id>,"device":"<random id>"}`. Any other `role`, or none, is an ordinary phone.
- `since` (optional): the last alert number seen, a number of 0 or more. Left out on a first connection (or if invalid): nothing old is sent, only new alerts. Higher than every alert the laptop holds: nothing old is sent.
- `device` (optional, at most 64 characters): made up once by the phone. A new watcher with the same `device` replaces the old one (closed with 1000 `replaced`).

The laptop sends, in this order:
1. `ready`.
2. The missed alerts, oldest first (those still held: at most 20, from the last 30 minutes). Ones gone stale are left out: `sleep` once the laptop has woken, `shutdown` once the agent has started again, `low` once the laptop has been plugged in. A kept `sleep` or `shutdown` is also dropped when readings still arrive more than 2 minutes after it (a cancelled shutdown, or a short sleep with no resume notice).
3. One `status`.
4. Then live: each new `alert` once, and a `status` every 2 minutes.

`{"type":"alert","id":<int>,"at":<ms>,"kind":"hot|low|charged|sleep|shutdown|test","title":"...","text":"..."}` (`text` is empty for `sleep` and `shutdown`).
`{"type":"status","cpu":0-100|null,"temp":celsius|null,"battery":0-100|null,"plugged":bool|null}`: `temp` is the hotter of processor and graphics card; `null` means unknown.

A watcher gets nothing else besides the pushes listed under **Transfers** (no stats, songs, clipboard or files), does not count as a connected phone, and causes no polling. Nothing it sends is acted on or answered; more than 20 messages in a minute closes it (1008 `too many messages`). The laptop pings watchers every 2 minutes and drops one after 6 minutes without a message, ping, pong or any bytes. At most 5 watchers: a further one is closed with 1013 `too many`.


## History and alert settings
| cmd | args | data |
|---|---|---|
| `history.get` | `hours`: 1, 6 or 24 | `{step, points}`. `step` is ms per point (1 minute for 1 h and 6 h, 4 minutes for 24 h). Each point is `[t, cpu, cpuTemp, gpu, gpuTemp, ram, battery, top]` (`null` = unknown; `top` = busiest program). Minutes with no point were not recorded. Error: "Pick 1, 6 or 24 hours." |
| `alerts.get` | | `{settings, temps, cpuTemp, gpuTemp}`: the settings (shared by all phones) and whether temperatures can be read. Answered from memory; the phone also times it for **Reply time** in Settings → About (median of the last 10) |
| `alerts.set` | `alerts`: part of `{hot:{on,limit}, low:{on,limit}, charged:{on,limit}, power:{on}}` | the settings now. Limits: hot 70 to 105, low 5 to 50, charged 60 to 100. Errors: "That limit isn't allowed.", "Couldn't save the alert settings." |
| `alerts.test` | | sends a `test` alert to watching phones (at most one per 5 s) |

## Start with Windows
| cmd | args | data |
|---|---|---|
| `startup.get` | | `{supported, on, other?}`. `supported` is `false` on a laptop that isn't Windows (`on` is then `false`). `on` is `true` only when the shortcut in the Startup folder starts Rabtix from the folder it is running in now. `other: true` (otherwise left out): there is a `Rabtix.lnk`, but it starts another folder |
| `startup.set` | `on` (boolean) | `{supported, on}` as read back afterwards. `true` takes over a shortcut that starts another folder; `false` removes `Rabtix.lnk` whichever folder it starts. A result that differs from the request is the "Couldn't change" error. Errors: "Turn Start with Windows on or off.", "Move the Rabtix folder out of the temporary folder first." (turning it on from inside the temporary folder), "Couldn't change the Windows start-up setting.", "Start with Windows isn't available on this laptop." |

The laptop allows 12 s for each, so the phone should wait at least 15 s. An older laptop ignores both commands (no reply), so the phone times out.

## Temperature set-up
| cmd | args | data |
|---|---|---|
| `sensors.get` | | `{lhm}`: why there is or isn't a processor temperature from LibreHardwareMonitor's web server on the laptop. `ok`; `off` (nothing answers within 1 s, or what answers isn't LibreHardwareMonitor); `locked` (it asks for a password); `no-temp` (it answers without a usable processor temperature). Reads once per request; requests at the same moment share the read |

An older laptop ignores it (no reply), so the phone times out.
