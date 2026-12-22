# Protocol (v0)

One WebSocket, JSON text messages, plain `ws://` on the LAN.

1. Client connects and must send `{"type":"hello","token":"<token>"}` within 3 s.
   Wrong token, bad message or timeout: server closes the socket (code 1008).
2. Server replies `{"type":"ready","name":"<laptop's computer name>","version":"<agent version>"}` (`name` and `version` are optional; an older agent sends a bare `ready`, and the phone then shows "Your laptop"). A 1008 close with reason `unauthorized` before `ready` means the token is wrong, and the phone reads it as "that code is old".
3. Server then pushes `{"type":"stats","ts":<ms>,"cpu":{"load":0-100},"ram":{"used":bytes,"total":bytes},"gpu":{"load":0-100,"temp":celsius}}` every second.

Messages over 4096 bytes close the socket. Commands (`{id, cmd, args}` -> `{id, ok, error?}`) are described below.

## Commands (Phase 2)
After `ready`, the client may send `{"type":"cmd","id":<int>,"cmd":"<name>","args":{"level":0-100}}`; the server answers `{"type":"result","id":<same>,"ok":true,"data":...}` or `{"ok":false,"error":"<message for the user>"}`. A command with an unknown name or non-integer id is ignored; a bad `level` gets an error reply.

| cmd | args | data |
|---|---|---|
| `controls.get` | | `{volume:0-100, muted:boolean, brightness:0-100\|null}` |
| `volume.set`, `brightness.set` | `level` | |
| `mute.toggle` | | new muted state (boolean) |
| `media.playPause`, `media.next`, `media.prev` | | |
| `gpu.reset`, `pc.sleep` | | 5 s cooldown between uses |
| `pc.lock` | | |

Each command times out after 5 s with an error reply, except `pc.boost` (35 s), `yt.setBrowser` (12 s), `yt.signin` (15 s), `clip.get` (25 s), `apps.list` (15 s), `apps.icons` (15 s) and `apps.open` (15 s). The phone always waits longer than the laptop (15 s, 20 s, 30 s, 20 s, 20 s and 20 s for the last six), so the laptop's own message arrives first.

## Later additions
| cmd | args | data |
|---|---|---|
| `pc.sleep`, `pc.shutdown` | | 5 s cooldown. Shutdown waits 10 s so it can be cancelled |
| `pc.cancelShutdown` | | |
| `pc.boost` | | `{freed: bytes}` (asks Windows to trim background apps' memory) |
| `media.shuffle`, `media.repeat` | | toggles shuffle; cycles repeat off → all → one. Only for players that support it (`nowPlaying.shuffle` / `.repeat` are `null` when they don't) |
| `yt.state`, `yt.open`, `yt.search`, `yt.playPause`, `yt.seek`, `yt.volume`, `yt.fullscreen`, `yt.next`, `yt.prev` | see agent/src/controls.ts | YouTube remote |
| `yt.jump` | `videoId` | plays that video from the current playlist (`yt.state.playlist` lists the queue) |
| `clip.send`, `clip.use`, `clip.delete` | `kind`+`text`/`image`, `id` | shared clipboard; server pushes `clipList` / `clipAdd` / `clipDel`. `clip.use` writes the full picture (never the preview) back to the laptop's clipboard |
| `clip.get` | `id` | `{image}`: the full picture of a clipboard item as a data URL (see "Clipboard pictures"). Errors: "That item isn't a picture.", "That clipboard item is gone.", "That picture is too big to send." |
| `yt.browsers` | | `{id, name, current}[]`: the installed browsers among Chrome, Edge, Brave, Opera, Vivaldi (ids `chrome`, `edge`, `brave`, `opera`, `vivaldi`), in that order |
| `yt.setBrowser` | `browser` (an id from `yt.browsers`) | Switches the browser YouTube plays in. Errors: "That browser isn't installed on this laptop.", "Switching browser… try again in a few seconds.", "Close the Dashy window of {name} and try again.", "Couldn't save the browser choice." The laptop allows 12 s, the phone 15 s |
| `yt.account` | | `{signedIn, avatar, name}` (`avatar` and `name` may be `null`) |
| `yt.signin` | | Opens Google's sign-in page in the chosen browser and starts the sign-in watcher (see `ytAccount`). The laptop allows 15 s (a cold browser can be slow to launch), the phone 20 s |

## Round A: Tasks, Apps and Quick actions
| cmd | args | data |
|---|---|---|
| `tasks.list` | | `{name, count, cpu, mem, canEnd}[]`: running programs grouped by name (`cpu` in %, `mem` in bytes), at most 200 groups, sorted by CPU then memory. Cached 1.5 s. `canEnd` is `false` for a group made only of Dashy's own processes |
| `tasks.focus` | `name` (string, a program name) | Brings that program's window to the front (restores it if minimised). Errors: "That program has already closed.", "That program has no window to show." |
| `tasks.end` | `name` (string, a program name) | Force-ends every process of the group except Dashy's own. Replies `{ended, refused}`: the phone says "(some parts Windows kept open)" when `refused` > 0. Errors: "Windows didn't allow closing that program." (every process refused), "That program has already closed.", "Dashy can't close itself from here." Dashy's own pids are the agent, the cmd/PowerShell that started it (only a shell, never e.g. explorer.exe) and everything below them (so its console host) |
| `apps.list` | `refresh` (boolean, optional) | `{id, name}[]` of installed programs, sorted by name. Cached 5 minutes; `refresh: true` rescans. The first scan can take several seconds |
| `apps.icons` | `appIds` (string[], at most 24) | `{[appId]: dataUrl\|null}`: 64 × 64 PNG data URLs, cached for the session; `null` means "use a letter tile" (also for ids not in the last scan). More than 24 ids: "Which programs?" |
| `apps.open` | `appId` (string) | Opens that program on the laptop. Only an id from the laptop's own last scan is launched; anything else (a path, a command, an id a refresh dropped) is rejected with "That program isn't in the list. Refresh and try again." Not `{id}`: `id` is a number elsewhere |

- **Dashy can't be ended.** The agent's own process and every process whose parent chain reaches it (the PowerShell helper and any children) are found by process id and parent id, never by name. Ending `node` closes the user's other Node programs and never the agent; a group made only of Dashy's own processes has `canEnd: false`. There is no protected-name list: anything else the user can end, can be ended.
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

## Round D: Remote input (presentation remote, touchpad, keyboard)
Fast path, no reply, accepted only after login (an `in` message before login is not a `hello`, so the agent closes the socket with code 1008, like any other first message that isn't a correct `hello`):

| message | fields | limits |
|---|---|---|
| `{type:'in', k:'move', dx, dy}` | whole numbers, pixels | each of `dx`, `dy` is rounded and clamped to ±1000 |
| `{type:'in', k:'scroll', dx, dy}` | whole wheel notches (`dy` positive scrolls the page down, `dx` positive scrolls right) | clamped to ±50 |
| `{type:'in', k:'btn', b:'left'\|'right', down:boolean}` | press or release a mouse button | |

- A message that fails validation is ignored: no error reply, no disconnect.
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
- **Presentation remote mapping:** Next = `Right`, Previous = `Left`, Black screen = `b`, Start show = `F5` (PowerPoint), Start in browser = `F5` with `mods:['ctrl']` (Ctrl+F5, which Google Slides uses to present; plain F5 only reloads a browser tab), End show = `Esc`.
- **Errors:** "Which key?" (missing or bad `key`), "That key isn't allowed." (not in the list), "Which modifier keys?" (bad `mods`), "Type something first." (empty `text`), "That's too much to type at once." (more than 500 characters), "Which button?" (bad `b`), "The laptop can't keep up with typing — wait a moment." (more than 200 key or text operations waiting), "Remote input isn't available on this laptop." (no input sink). Also "Typing was cancelled." (an `input.release` arrived after it was queued), "The laptop input is restarting — try again.", "The helper process stopped unexpectedly.", and the two "didn't respond" messages: "The laptop didn't respond to that key press." (an `input.key` or `input.click` not answered within 4.5 s) and "The laptop didn't respond to that typing." (an `input.text` not answered within 4.5 s)
- **Order.** `input.key`, `input.text` and `input.click` run one after another in the order they arrive; a failure only fails its own reply. The 200-operation cap is on those still waiting. An operation that the helper never answers fails after 4.5 s. `move`, `scroll` and `btn` messages do **not** go through this queue: they are applied at once, so the order between a mouse button and text or keys still waiting in the queue is not guaranteed. The phone sends a long paste one `input.text` piece at a time, each after the previous reply; if a piece fails the remaining pieces are dropped, but keys or text typed after the paste are still sent, so an Enter queued behind a failed paste still arrives. Leaving the page, hiding the app or losing the link also drops the pieces that have not gone out yet.
- **Never stuck.** The agent lets go of everything held (`releaseAll`) when the last logged-in phone disconnects, when `input.release` arrives (it cancels typing queued before it), when the input helper restarts, and when a socket that pressed a mouse button closes, even if another phone is still connected (the agent tracks which buttons each socket holds). The phone sends `input.release` as soon as the link is online (on opening the page and again after every reconnect, since the agent may not have noticed an old socket dying yet). The phone also sends `input.release` when the Touchpad or Remote page is closed, when the app goes to the background and when the link goes offline, and clears its own held state (sticky modifiers, held buttons).
- **Heartbeat.** The agent pings every signed-in socket every 2 s and closes (terminates) a socket that for 5 s neither answered a ping, nor sent anything, nor had any bytes arrive on it (a big upload delays the browser's pong, but its bytes still count as life); the phone's browser answers pings by itself. A dead Wi-Fi link is therefore noticed in about 5 to 7 s (the check runs every 2 s), and whatever that socket held is released. When the agent stops (Ctrl+C or closing its window) it releases first, waiting at most 1 s, and a newly started agent releases anything a killed predecessor left held before its first input.
- **The input helper.** Windows input goes through a second PowerShell helper, separate from the one used by volume, media and the rest, so typing can never delay them and a problem in it never breaks them. It starts on the first input and closes after 2 minutes without any, so the first use after a long pause takes about half a second longer. If it dies, the next one is released first before anything else is written to it. After an agent start the first helper is released first too. The first call of a new helper may take up to 20 s (PowerShell compiling its code on a slow laptop); input pressed meanwhile waits for that release and is delivered after it, never dropped.
- **Limits.** Elevated programs, the lock screen and UAC prompts do not receive injected input (Windows blocks it). Some games and remote-desktop windows ignore Unicode typing.

### `ytAccount` (server push)
`{"type":"ytAccount","account":{"signedIn":bool,"avatar":string|null,"name":string|null},"timedOut":bool}`. After `yt.signin` the agent checks every 1 s for up to 5 minutes and pushes this once: when the sign-in is seen (`timedOut:false`) or at the timeout (`timedOut:true`). When you are already signed in and tap **Switch account**, the watcher waits for the account to really change; if it doesn't within 5 minutes it ends with `signedIn:true, timedOut:true`.

### Clipboard pictures
- Pictures copied on the laptop reach the phone as previews only: `clipAdd` and `clipList` items carry the preview data URL (JPEG, long side up to 1024 px) in `image`. The full picture comes from `clip.get {id}` as `{image}`: a PNG data URL if it is at most 16,000,000 characters, otherwise a full-resolution JPEG (quality 0.92), otherwise the error "That picture is too big to send." The phone gives `clip.get` 30 s.
- The laptop keeps the files in `%TEMP%\dashy-clips\`. The folder is emptied when the agent starts, and a picture's files are removed when it is deleted or falls out of the history (20 items / 40 MB, counting each picture's full file).
- A clipboard read times out after 10 s. A picture that fails to read 3 times is skipped (log line `clipboard picture skipped after 3 failures`).

### Pairing page status
The pairing page server (loopback only, port 8788) also answers `GET /status` with `{"phones":<number of phones logged in>}`. The QR page polls it and shows "Phone connected ✓ — you can close this tab" once a phone is connected.

### Browser profiles
Each browser has its own Dashy profile folder, `agent/<id>-profile` (Chrome keeps `agent/chrome-profile`). The chosen browser is saved in `agent/config.json` as `browser`.

Before login only 4 KB messages are accepted; after login up to 16 MB (clipboard pictures).
