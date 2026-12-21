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

Each command times out after 5 s with an error reply, except `pc.boost` (35 s), `yt.setBrowser` (12 s), `yt.signin` (15 s) and `clip.get` (25 s). The phone always waits longer than the laptop (15 s, 20 s and 30 s for the last three), so the laptop's own message arrives first.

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
