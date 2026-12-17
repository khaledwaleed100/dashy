# Protocol (v0)

One WebSocket, JSON text messages, plain `ws://` on the LAN.

1. Client connects and must send `{"type":"hello","token":"<token>"}` within 3 s.
   Wrong token, bad message or timeout: server closes the socket (code 1008).
2. Server replies `{"type":"ready"}`.
3. Server then pushes `{"type":"stats","ts":<ms>,"cpu":{"load":0-100},"ram":{"used":bytes,"total":bytes},"gpu":{"load":0-100,"temp":celsius}}` every second.

Messages over 4096 bytes close the socket. Commands (`{id, cmd, args}` -> `{id, ok, error?}`) arrive in Phase 2.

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

Each command times out after 5 s with an error reply.

## Later additions
| cmd | args | data |
|---|---|---|
| `pc.sleep`, `pc.shutdown` | | 5 s cooldown. Shutdown waits 10 s so it can be cancelled |
| `pc.cancelShutdown` | | |
| `pc.boost` | | `{freed: bytes}` (asks Windows to trim background apps' memory) |
| `media.shuffle`, `media.repeat` | | toggles shuffle; cycles repeat off → all → one. Only for players that support it (`nowPlaying.shuffle` / `.repeat` are `null` when they don't) |
| `yt.state`, `yt.open`, `yt.search`, `yt.playPause`, `yt.seek`, `yt.volume`, `yt.fullscreen`, `yt.next`, `yt.prev`, `yt.signin`, `yt.account` | see agent/src/controls.ts | YouTube remote |
| `yt.jump` | `videoId` | plays that video from the current playlist (`yt.state.playlist` lists the queue) |
| `clip.send`, `clip.use`, `clip.delete` | `kind`+`text`/`image`, `id` | shared clipboard; server pushes `clipList` / `clipAdd` / `clipDel` |

Before login only 4 KB messages are accepted; after login up to 16 MB (clipboard pictures).
