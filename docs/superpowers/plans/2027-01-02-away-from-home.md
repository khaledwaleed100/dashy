# Away from Home (stage A2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (the owner approved building; no subagents). Steps use checkbox (`- [ ]`) syntax.

**Goal:** On mobile data, a paired phone sees stats and controls music, volume, touchpad, screen, text and links on the laptop.

**Architecture:** The existing Noise link runs unchanged inside `wss://` through a relay that only forwards bytes. The relay is a Durable Object in the same Worker as the website, so a push to `main` deploys both. The laptop connects out; each relayed phone enters `server.ts` through the same connection code as a local one, with a smaller set of permissions.

**Tech Stack:** Cloudflare Worker + Durable Object (WebSocket hibernation, SQLite class), Node 22 + `ws`, Angular 22, `@noble/hashes`.

**Spec:** `docs/superpowers/specs/2026-12-26-dashy-website-and-away-design.md`

## Global Constraints

- Away is **off** until turned on on the laptop. Laptop connects outward only while it is on.
- "Relay: forwards encrypted frames only. Room name and access token are derived from keys, so the relay never holds a key that opens messages. Caps: message size, two phones, per-day use."
- "Away limits: stats every 3 s and only while the app is open; pointer moves merged to 30 a second; live screen about 5 pictures a second, smaller; text and links work, files do not yet."
- "Ask before screen or touchpad from away (off by default)." "Relay address is a setting." "Status shows 'Home' or 'Away'."
- Keys, tokens and the pairing code are never logged, shown, put in errors or URLs.
- Home use stays as it is today. Android background services (alerts, file transfer) stay home-only in A2.
- The website keeps "Coming next" until A2 works on the owner's devices.

## Security design

| Who | Can | Cannot |
|---|---|---|
| Relay operator, or anyone who takes the relay over | see when and how much; drop or delay | read, change, forge or replay a message (Noise keys never leave the two devices) |
| Stranger on the internet | reach the public address | join a laptop's room (needs a token), learn if a room exists, use the QR secret away |
| Fake laptop or café Wi-Fi | refuse a connection | make the phone forget its pairing, read anything |
| Thief with the unlocked phone | what away allows, until the owner makes a new code. **With the touchpad and keyboard that is anything a person at the laptop could do**, unless "Ask me first" is on | send files, or use a command that stays at home (but could do the same by hand with the touchpad) |

- **Two layers:** TLS to the relay, and the Noise link end to end inside it, with fresh keys every connection.
- **Room:** `hostToken = HMAC-SHA256(awaySecret, "rabtix away host")`, `room = hex(SHA-256(hostToken))`. The relay checks the laptop by hashing its token; it stores no account or password.
- **Phones:** `guestToken = HMAC-SHA256(phoneKey, "rabtix away guest")`. The laptop gives the relay only `SHA-256(guestToken)` of confirmed phones. No laptop connected = no phone is let in.
- Tokens travel in `Sec-WebSocket-Protocol: rabtix, <hex>`, never in the URL.
- **Away prologue** `dashy/2|away|<id>` (home stays `dashy/2|<id>`): a handshake cannot be moved from one road to the other to gain home rights.
- **Away ids:** only confirmed 12-hex phone ids. `pair` and `local` are refused: no pairing from away.
- **Away permissions, enforced on the laptop:** allow-list of commands; everything else answers "That works at home only."

## Review Focus

1. Mobile network drops with a mouse button held: the laptop lets go within 10 s (Task 3).
2. Phone walks in the front door mid-session: moves to Home without asking, no double connection (Task 5).
3. Laptop sleeps or away is off: the phone says so and keeps trying quietly; pairing stays (Task 5).
4. "New code" while someone is connected away: cut at once, old token refused by the relay (Task 3).
5. Relay day limit reached: home keeps working; phone and laptop say "unavailable until tomorrow" (Tasks 2, 4).

## Scenario matrix (all automated unless marked)

Home only, away off · away on, phone at home · phone leaves home · phone returns · laptop asleep · relay unreachable · day limit · third phone · wrong token · removed/new code · QR secret away · denied command away · ask switch on: allow / refuse / no answer · relay tampers with a byte · relay replays a frame · fake laptop says 1008 · real phone on real mobile data (owner, by hand).

---

### Task 1: A refusal nobody proved never forgets the pairing (finding 4)

**Files:** Modify `app/src/app/connection.ts`, `session.ts`, `pages/home.page.ts` (notice); `app/android/.../watch/Watcher.java`, `WatchService.java`. Tests: `connection.spec.ts`, `session.spec.ts`, `app/android` Java watcher tests.

**Interfaces:** `Connection.badCode` stays a signal, now meaning "the last try was refused"; it returns to `false` on `ready`. Refused retries wait 30 s. Java: `Watcher.closed(1008,"unauthorized")` keeps running, state `REFUSED`, holds off `Retry.LONGEST`; `Out.refused()` no longer disables alerts.

- [ ] Tests: after 1008 `unauthorized` before ready, `localStorage.pairing` still set, a new socket opens after 30 s, and `ready` clears `badCode`. Java: same for the watcher.
- [ ] Run, see them fail; implement; run, see them pass.
- [ ] Copy: "Your laptop didn't accept this phone. If you made a new code, scan it again." with a "Scan again" button.
- [ ] Commit.

### Task 2: The relay

**Files:** Create `relay/core.ts` (all decisions, no Cloudflare types), `relay/worker.ts` (Durable Object `Room` + routing), `relay/package.json`, `relay/test/core.test.ts`. Modify `wrangler.jsonc` (`main`, `durable_objects` binding `ROOM`, migration `v1` `new_sqlite_classes: ["Room"]`).

**Interfaces (wire):**
- `GET /away/<64 hex room>` upgrade, subprotocols `rabtix, <token hex>`. Laptop if `sha256(token) == room`, else phone.
- Laptop→relay: text `{"t":"allow","hashes":[hex]}`, `{"t":"close","n":1,"code":1008}`; binary `n | frame`.
- Relay→laptop: text `{"t":"open","n":1}`, `{"t":"close","n":1}`; binary `n | frame`.
- Phone↔relay: binary only.
- Close codes: 4004 laptop not there, 4001 not allowed, 4008 full, 4009 too big, 4029 day limit.
- Caps: frame 70 000 bytes; 2 phones; 2 000 000 messages and 2 GB per room per UTC day; a newer laptop replaces the older.
- Text `ping` is answered `pong` without waking the object.

- [ ] Tests for each rule above, including: wrong token, phone before laptop, hash removed from `allow` closes that phone, third phone, oversize, limit and next-day reset, text from a phone.
- [ ] Fail, implement, pass.
- [ ] Run under real `workerd` (`wrangler dev`) with a script client; website paths still serve.
- [ ] Commit.

### Task 3: Laptop: relayed phones and their limits

**Files:** Create `agent/src/away/tokens.ts`, `away/policy.ts`, `away/client.ts`, `away/virtualSocket.ts`. Modify `server.ts` (extract `accept(socket, {from, origin, away})`), `secure.ts` (`prologue(id, away)`), `config.ts` (`away?: {on, ask, secret}`, `relay?: string`), `phones.ts` (`confirmedIds()`), `main.ts`. Tests: `agent/test/away.test.ts`.

**Interfaces:**
- `awayTokens(secret: string): { host: string; room: string }`, `guestToken(key: Buffer): string`, `hashToken(hex): string`.
- `policy.allowed(cmd: Cmd, args): 'yes' | 'control' | 'no'` (`control` = screen or input, subject to the ask switch).
- `startAwayClient({url, host, room, hashes: () => string[], accept, onStatus}) → {refresh(), stop()}`; status `'off'|'connecting'|'ready'|'limit'|'unreachable'`.
- `ready` gains `away: {url, room} | null` for signed-in phones.

- [ ] Tests (a fake relay from `relay/core.ts` on a local `ws` server): signs in with phone key; `pair`/`local`/home prologue refused; allowed command works; `pc.shutdown`, `tasks.end`, `apps.open`, `xfer.offer`, `clip.get`, picture `clip.send` answer "That works at home only."; stats every 3 s; held button released on drop and on 10 s silence; `rekey` cuts and updates the allow list.
- [ ] Fail, implement, pass. Home tests unchanged and green.
- [ ] Commit.

### Task 4: Laptop window

**Files:** Modify `agent/src/ui/api.ts`, `ui/page/index.html`, `app.js`, `main.ts`. Test: `ui.test.ts`, `uiPage.test.ts`.

**Interfaces:** `UiState.away: {on, ask, status, asking: {id, name} | null}`; `POST /api/away {on?, ask?}`, `POST /api/away/answer {id, allow}`. An allow lasts until that phone disconnects; no answer in 30 s = no.

- [ ] Tests: switches saved; off closes the relay link and away phones; ask flow allow/refuse/timeout.
- [ ] Settings card "Use away from home" with status line and "Ask me before the screen or touchpad is used from away".
- [ ] Fail, implement, pass, screenshot, commit.

### Task 5: Phone

**Files:** Create `app/src/app/away.ts`. Modify `protocol.ts` (`Pairing.away?: {url, room}`), `pairing.ts`, `secure-socket.ts`, `connection.ts`, `session.ts`, `status.ts`, `pages/touchpad.page.ts`, `pad-screen.ts`, `pages/screen.page.ts`, file/app/task pages. Tests beside each.

**Interfaces:**
- `awaySocket(p: Pairing): WebSocket` (same face as `secureSocket`).
- `Connection.route: Signal<'home' | 'away'>`. Home is tried first; if not ready in 2.5 s the relay is tried too; first `ready` wins. While away, home is probed every 30 s and on network change. Away sends `{"type":"ping"}` every 2 s; stale after 15 s.
- Away: pointer moves at most 30/s; screen at most 5/s, `maxSide` 900, `quality` 45.
- Relay address must be `wss://` (or `ws://127.0.0.1` in tests).

- [ ] Tests: each behaviour above; `away: null` in `ready` removes the saved relay; close 4004 shows "Your laptop is off, asleep or has away turned off."; 4029 shows "Away is used up for today."
- [ ] Fail, implement, pass; layout checks; commit.

### Task 6: Attack it, then write it down

**Files:** Create `agent/e2e/away-attack.mjs`; modify `docs/PROTOCOL.md`, `README.md`, CI workflow (relay tests).

- [ ] Full run: real agent (FAKE) + real `wrangler dev` relay + app in Chromium with home address dead.
- [ ] Attacks: tampered byte, replayed frame, stolen first frame, wrong/empty/huge token, flood, oversize, room guessing, `pair` away, denied commands, fake laptop 1008, token or key appearing in any log.
- [ ] `security-review` on the branch diff; fix findings with a failing test first.
- [ ] Docs, all suites, commit, push the branch. Ask before `main` and before any release.
