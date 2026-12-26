# Encrypted link (stage A1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every connection between phone and laptop is encrypted and mutually authenticated, ready for the relay.

**Architecture:** Noise_NNpsk0_25519_AESGCM_SHA256 inside the existing WebSocket. Laptop uses `node:crypto`, app WebView uses noble, Android services use Tink X25519 + `javax.crypto`; all three pass the same official test vector. The JSON protocol above the encryption is unchanged except that `hello` loses its token.

**Tech Stack:** Node 22 TypeScript (no new dependency), `@noble/curves` `@noble/ciphers` `@noble/hashes` (exact versions), `com.google.crypto.tink:tink-android:1.20.0`.

**Spec:** docs/superpowers/specs/2026-12-26-dashy-website-and-away-design.md

## Global Constraints
- Noise protocol name exactly `Noise_NNpsk0_25519_AESGCM_SHA256`; vector: cacophony.txt.
- Fresh ephemeral keys on every connection. No plaintext fallback, also not from localhost.
- Secrets (pairing secret, phone keys, token) never logged, shown in errors, notifications or backups.
- Home use keeps working with no server. Android 7 (API 24) stays the floor.
- Release as `v0.16.0-beta.1`, only after the owner agrees.

## Wire format
- Phone's first frame (binary): `0x02 | len(1) | id (ascii) | Noise message 1`. `id` is `pair`, `local`, or 12 hex. Prologue: `dashy/2|<id>`.
- Laptop answers: Noise message 2 (binary). Empty payloads in both.
- Then each application message is 1..n binary records, each one Noise transport message of `flag(1) | up to 65518 bytes`; flag 1 = more follows, 0 = last.
- Phone's first record is `{"type":"hello",...}` without a token. Only after it decrypts is the phone signed in (message 1 alone can be replayed).
- Close codes: 1008 `unauthorized` (unknown id or wrong key), 4001 `update` (a text first frame: an old app).
- Keys: `pair` = the QR secret; `local` = SHA-256(`dashy local` + token), loopback only; a phone = its own 32 bytes.
- QR: `{"v":2,"url":"ws://ip:port","secret":"<64 hex>"}`.
- Enrolment: signed in as `pair` with `can` containing `key` → laptop sends `{"type":"key","id","key"}`; the phone saves it and reconnects; that first sign-in with the new id replaces the QR secret.

## Review Focus
- Laptop sleeps mid-message: a half-received message must be dropped with the connection, never joined to the next one.
- Phone updated, laptop not (or the reverse): the person is told which side to update, not just "scan again".
- Connection lost between `key` and reconnect: scanning the same QR still works.
- A 16 MB clipboard picture: heartbeats still pass between records and memory stays bounded.
- Restored config from `config.json.tmp` or a damaged `phones` list: Dashy starts, and at worst asks to pair again.

---

### Task 1: Noise on the laptop
**Files:** Create `agent/src/noise.ts`, `agent/test/noise.test.ts`, `agent/test/noise-vector.json`.
**Produces:** `Session = { seal(plain: Uint8Array): Buffer; open(data: Uint8Array): Buffer; hash: Buffer }`; `initiate(psk, o?: NoiseOpts): { message: Buffer; finish(reply: Uint8Array): Session }`; `respond(psk, message: Uint8Array, o?: NoiseOpts): { message: Buffer; session: Session }`; `NoiseOpts = { prologue?: Uint8Array; ephemeral?: Buffer; payload?: Uint8Array }`. `open`/`finish`/`respond` throw on any tampering.
- [ ] Failing test: the vector's messages byte for byte in both roles, `hash` equals `handshake_hash`; wrong psk, wrong prologue, one flipped bit and a replayed record all throw.
- [ ] Implement; `node --test test/noise.test.ts` passes; commit.

### Task 2: Records on the laptop
**Files:** Create `agent/src/secure.ts`, `agent/test/secure.test.ts`.
**Produces:** `CHUNK = 65518`; `records(message: Buffer): Buffer[]` (plain, flag first); `createJoiner(max: number): (record: Buffer) => Buffer | null` (throws past `max`); `helloFrame(id, message): Buffer`; `parseHello(frame): { id, message } | null`; `prologue(id): Buffer`.
- [ ] Failing test: round trip at 0, 1, CHUNK, CHUNK+1 and 1 000 000 bytes; over-max throws; bad hello frames give null (short, wrong version, id not `pair|local|[0-9a-f]{12}`).
- [ ] Implement; run; commit.

### Task 3: Keys in the laptop's settings
**Files:** Modify `agent/src/config.ts`, `agent/test/config.test.ts`; create `agent/src/phones.ts`, `agent/test/phones.test.ts`.
**Produces:** `Config.pairSecret: string`, `Config.phones: { id: string; key: string; confirmed: boolean }[]` (at most 8, oldest unconfirmed leaves first); `createKeyring(config, save): { psk(id): Buffer | null; enrol(): { id, key }; signedIn(id): void; reset(): void }`.
- [ ] Failing tests: a config without the new fields gets a secret and `[]` and keeps its token; bad entries are dropped; `enrol` leaves the secret valid until `signedIn(id)`, which replaces it once; `reset` clears phones and replaces secret and token.
- [ ] Implement; run; commit.

### Task 4: The laptop speaks only encrypted
**Files:** Modify `agent/src/server.ts`, `protocol.ts`, `running.ts`, `network.ts`, `ui/api.ts`, `main.ts`, `log.ts`; tests that open sockets use a new `agent/test/client.ts`.
**Consumes:** Tasks 1–3. **Produces:** `ServerOpts.keys: Keyring` replaces `token`; `ServerOpts.onOldPhone?(): void`; `pairingPayload(ip, port, secret)`.
- [ ] Failing tests in `agent/test/secure-server.test.ts`: plaintext hello closes 4001 and calls `onOldPhone`; wrong key and unknown id close 1008; `local` from a non-loopback address is refused; a replayed first frame never signs in; enrol then reconnect works and the old secret is refused; a 16 MB message arrives whole with pings in between; "New code" cuts every phone off.
- [ ] Implement (records replace the FRAGMENT pump; `maxPayload` 70 000; the 4096 pre-sign-in limit applies to the joined message); tray text for an old app: `Update Dashy on your phone, then scan the code again.`
- [ ] All agent tests pass; commit.

### Task 5: The app
**Files:** Create `app/src/app/noise.ts`, `secure-socket.ts` and specs; modify `connection.ts`, `pairing.ts`, `pair-probe.ts`, `session.ts`, `watch.ts`, `native/files.ts`, `protocol.ts`.
**Produces:** `Pairing = { url: string; id: string; key: string }` (from the QR: `id: 'pair'`); `secureSocket(p, make)` with the same `send/close/onopen/onmessage/onclose` shape `Connection` already uses, strings in and out.
- [ ] Failing tests: the same vector; a fake laptop enrols the app, which saves the new pairing and reconnects without clearing files or notes; an old QR (`token`) says `Update Dashy on your laptop, then scan again.`; native plugins receive `id` and `key`, never the `pair` secret.
- [ ] Implement; all app tests, build and layout check pass; commit.

### Task 6: The Android services
**Files:** Create `net/Noise.java`, `net/SecureSocket.java`, tests; modify `LaptopNet`, `WatchService`, `WatchConfig`, `WatchPlugin`, `TransferService`, `QuickAnswer`, `Wire`, `Protocol`, `Pairing`, `FilesPlugin`, `app/build.gradle`, `test-java.sh`.
**Produces:** `SecureSocket.open(context, url, id, key, Listener)`; `send(String): boolean`; `queueSize()`; `close(code, reason)`.
- [ ] Failing tests: the same vector in Java; a record split and rejoined; `WatchConfig`/`Pairing` reject a saved token-only file as unpaired.
- [ ] Implement; `bash app/android/test-java.sh` including the live check against the laptop passes; commit.

### Task 7: Whole check and release preparation
- [ ] End-to-end run of the real laptop program with the built app; full checks; trial build of `v0.16.0-beta.1` without publishing; README and release notes say both sides must be updated and the code scanned once more.
- [ ] One fresh review of the whole branch for security, then ask the owner before publishing.
