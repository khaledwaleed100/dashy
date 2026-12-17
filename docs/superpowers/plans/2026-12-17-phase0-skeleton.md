# Phase 0: Skeleton Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Node agent streams fake stats over an authenticated WebSocket; an Angular app (also wrapped by Capacitor for Android) pairs via QR/paste and shows them live, with a CI-built debug APK.

**Architecture:** Monorepo. `agent/` is a Node+TypeScript WebSocket server that requires a `hello{token}` first message, then pushes `stats` once per second. `app/` is Angular (standalone, signals) with a plain-TS `Connection` class that owns the socket, state and reconnect; Capacitor adds the Android shell.

**Tech Stack:** Node 22, TypeScript, `ws`, `qrcode`, `tsx` + `node:test`; Angular (latest stable), Capacitor Android, `@capacitor-mlkit/barcode-scanning`, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-17-laptop-dashboard-design.md`

## Global Constraints

- Stats update 1 per second; button-press round trip target < 100 ms on LAN.
- Agent listens on the LAN only, plain `ws://`; every connection must send the token first; wrong/missing token is closed immediately.
- Pairing payload: JSON `{"url":"ws://<laptop-ip>:<port>","token":"<random>"}` shown as a QR.
- Monorepo layout: `agent/`, `app/`, `PROTOCOL.md`.
- Angular standalone components + signals; no chart library.
- Capacitor Android with cleartext traffic enabled.
- Agent idle CPU < 2%; degrade gracefully, never crash on bad input.

## Review Focus

- Non-JSON, oversized or wrong-shaped message from a client: agent ignores/closes that socket, keeps serving others.
- Client that connects and never sends `hello`: closed after 3 s.
- Laptop with several network adapters (VPN, WSL, VirtualBox): pairing URL uses the real LAN address (192.168.x / 10.x / 172.16-31.x preferred, in that order).
- Agent restarts while the app is open: app shows "reconnecting" and recovers by itself without re-pairing.
- Port already in use: agent exits with one clear message, not a stack trace.

---

### Task 1: Repo, protocol and authenticated stats server

**Files:**
- Create: `PROTOCOL.md`, `.gitignore`, `agent/package.json`, `agent/tsconfig.json`
- Create: `agent/src/protocol.ts`, `agent/src/fakeStats.ts`, `agent/src/server.ts`
- Test: `agent/test/server.test.ts`

**Interfaces:**
- Produces (`protocol.ts`):
  - `type Stats = { ts: number; cpu: { load: number }; ram: { used: number; total: number }; gpu: { load: number; temp: number } }`
  - `type ClientMsg = { type: 'hello'; token: string }`
  - `type ServerMsg = { type: 'ready' } | { type: 'stats' } & Stats`
  - `parseClientMsg(raw: string): ClientMsg | null` (null for non-JSON, wrong shape, or > 4096 chars)
- Produces (`fakeStats.ts`): `fakeStats(now?: number): Stats`, values in 0-100 (load, temp) and bytes (ram).
- Produces (`server.ts`): `startServer(opts: { port: number; token: string; intervalMs?: number; helloTimeoutMs?: number }): Promise<{ port: number; close(): Promise<void> }>`; rejects with `Error('PORT_IN_USE')` if the port is taken. `port: 0` picks a free port.

- [ ] **Step 1: Write `PROTOCOL.md`** documenting the messages above (hello → ready → stats every `intervalMs`), the 3 s hello timeout, and that commands (`{id, cmd, args}`) arrive in later phases.
- [ ] **Step 2: Scaffold `agent/`** (`npm init`, deps `ws`, `qrcode`; dev `typescript`, `tsx`, `@types/ws`, `@types/node`, `@types/qrcode`; scripts `test: tsx --test test/*.test.ts`, `start: tsx src/main.ts`, `build: tsc`). Root `.gitignore` ignores `node_modules`, `dist`, `agent/config.json`, `app/android/app/build`.
- [ ] **Step 3: Write failing tests** in `agent/test/server.test.ts` (start server on port 0, short intervals):
  - `valid token receives ready then ≥2 stats messages`
  - `wrong token: socket closed, no stats received`
  - `no hello within helloTimeoutMs: socket closed`
  - `malformed json, binary and 10 KB messages do not crash the server; a second valid client still receives stats`
  - `starting on a used port rejects with PORT_IN_USE`
  - `parseClientMsg` cases: valid hello, `"{"`, `{"type":"x"}`, hello with non-string token → null
- [ ] **Step 4: Run** `cd agent && npm test` — expect FAIL (modules missing).
- [ ] **Step 5: Implement** `protocol.ts`, `fakeStats.ts` (smooth sine-based values), `server.ts` (`ws` `WebSocketServer`, `maxPayload: 4096`, per-socket state `authed`, one shared interval broadcasting only to authed sockets, `clients.forEach` guarded by `readyState`, close with code 1008 on bad auth, catch `error` events per socket, map `EADDRINUSE` to `PORT_IN_USE`).
- [ ] **Step 6: Run** `npm test` — expect all PASS.
- [ ] **Step 7: Commit** `git add -A && git commit -m "agent: authenticated fake stats websocket server"`

### Task 2: Pairing config, LAN address and entry point

**Files:**
- Create: `agent/src/config.ts`, `agent/src/network.ts`, `agent/src/main.ts`
- Test: `agent/test/config.test.ts`, `agent/test/network.test.ts`

**Interfaces:**
- Consumes: `startServer` from Task 1.
- Produces (`config.ts`): `loadOrCreateConfig(dir: string): { token: string; port: number }` — creates `config.json` with a 32-hex-char random token and port `8787` on first call, returns the same values afterwards.
- Produces (`network.ts`): `pickLanAddress(ifaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>): string | null` — external IPv4 only; preference order 192.168/16, 10/8, 172.16/12; ignores 169.254.x; null if none. `pairingPayload(ip: string, port: number, token: string): string` (JSON string from Global Constraints).

- [ ] **Step 1: Write failing tests:**
  - `loadOrCreateConfig` twice on a temp dir returns identical token; token matches `/^[0-9a-f]{32}$/`.
  - `pickLanAddress` with fixture interfaces `{ 'vEthernet (WSL)': 172.20.x, 'Wi-Fi': 192.168.1.23, 'VirtualBox': 192.168.56.1... }` returns `192.168.1.23` — fixture lists Wi-Fi first among 192.168 entries; assert the first 192.168 match wins; internal and link-local addresses are skipped; empty map → null.
  - `pairingPayload('192.168.1.23', 8787, 'abc')` parses to `{url:'ws://192.168.1.23:8787', token:'abc'}`.
- [ ] **Step 2: Run** `npm test` — expect new tests FAIL.
- [ ] **Step 3: Implement** `config.ts` and `network.ts` as specified.
- [ ] **Step 4: Implement `main.ts`**: load config from the agent folder, `startServer`, print the QR with `qrcode`'s terminal output plus the payload text below it (for paste pairing), print `PORT_IN_USE` as "Port 8787 is already in use — is the agent already running?" and exit 1; if `pickLanAddress` is null print "No network connection found".
- [ ] **Step 5: Run** `npm test` (PASS) then `npm start` and confirm a QR and payload print; stop it.
- [ ] **Step 6: Commit** `git commit -am "agent: pairing config, LAN address, QR entry point"`

### Task 3: Angular app with connection logic

**Files:**
- Create: `app/` via `npx @angular/cli new app --routing=false --style=scss --ssr=false` (standalone default)
- Create: `app/src/app/connection.ts`, `app/src/app/pairing.ts`
- Modify: `app/src/app/app.ts` (+ template/styles) — current Angular names the root component file `app.ts`; keep whatever the CLI generated.
- Test: `app/src/app/connection.spec.ts`, `app/src/app/pairing.spec.ts`

**Interfaces:**
- Consumes: protocol messages from Task 1 (copy the `Stats` type into `app/src/app/protocol.ts`; no shared package in v1).
- Produces (`pairing.ts`): `parsePairing(text: string): { url: string; token: string } | null` — accepts the JSON payload; rejects non-`ws://` URLs, missing/empty token, bad JSON.
- Produces (`connection.ts`): `class Connection` with signals `state: Signal<'idle'|'connecting'|'online'|'reconnecting'>` and `stats: Signal<Stats | null>`; `connect(p: {url:string; token:string}): void`; `disconnect(): void`. Constructor takes an optional `socketFactory: (url: string) => WebSocket` (default `new WebSocket`) and `backoff: (attempt: number) => number` (default 1 s, 2 s, 4 s, capped 10 s) for tests. On open it sends `hello`; `ready` → `online`; closes/errors → `reconnecting` and retries; `disconnect()` stops retries.

- [ ] **Step 1: Scaffold the app**, confirm `npx ng test --watch=false --browsers=ChromeHeadless` runs the generated spec (set `CHROME_BIN=/opt/pw-browsers/chromium` and the `--no-sandbox` custom launcher if needed).
- [ ] **Step 2: Write failing tests** with a fake socket class:
  - `parsePairing` valid, `http://` url, empty token, `not json` → null for the last three.
  - `Connection` sends `{type:'hello',token}` on open and goes `online` after `ready`.
  - `stats` signal updates when a stats message arrives; garbage messages are ignored without throwing.
  - After the socket closes, state is `reconnecting` and a new socket is created after the backoff delay (inject `backoff: () => 0`); after reconnect + `ready`, state is `online` again.
  - `disconnect()` closes the socket and no further sockets are created.
- [ ] **Step 3: Run tests** — expect FAIL.
- [ ] **Step 4: Implement** `pairing.ts` and `connection.ts` as specified (plain class, Angular `signal`).
- [ ] **Step 5: Build the UI** in the root component: a pairing screen (textarea "Paste pairing code" + Connect button, stored in `localStorage` key `pairing`) and a dashboard screen with state banner, and cards for CPU, RAM, GPU values (text only; real gauges are Phase 1). Auto-connect from `localStorage` on start. Dark background, large numerals — styling polish is Phase 1.
- [ ] **Step 6: Run tests** — expect PASS. Then manually: `npm start` in `agent/`, `npx ng serve` in `app/`, paste the payload, confirm live numbers; kill and restart the agent and confirm the banner goes to reconnecting then back online.
- [ ] **Step 7: Commit** `git add -A && git commit -m "app: pairing and live connection"`

### Task 4: Capacitor Android shell, QR scan and CI debug APK

**Files:**
- Modify: `app/package.json` (capacitor deps), create `app/capacitor.config.ts`, generated `app/android/`
- Modify: `app/src/app/` — add a "Scan QR" button on the pairing screen
- Create: `.github/workflows/debug-apk.yml`, `README.md`

**Interfaces:**
- Consumes: `parsePairing` from Task 3.
- Produces: `scanPairing(): Promise<{url:string;token:string} | null>` in `app/src/app/scan.ts` — uses `@capacitor-mlkit/barcode-scanning`, returns `parsePairing` of the first code or null; on the web (no native platform) returns null so the button hides via `Capacitor.isNativePlatform()`.

- [ ] **Step 1: Add Capacitor** (`@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor-mlkit/barcode-scanning`); `capacitor.config.ts`: `appId: 'dev.laptopdashboard.app'`, `appName: 'Laptop Dashboard'`, `webDir: 'dist/app/browser'`, `server: { cleartext: true, androidScheme: 'http' }`. Run `npx cap add android`, `npx ng build`, `npx cap sync android`.
- [ ] **Step 2: Write a failing test** for `scanPairing` on the web returning `null` (platform mocked as non-native); then implement `scan.ts` and wire the button.
- [ ] **Step 3: Confirm the Android project** contains `android:usesCleartextTraffic="true"` in `AndroidManifest.xml` (add it if `cap sync` did not) and the `CAMERA` permission.
- [ ] **Step 4: Write `.github/workflows/debug-apk.yml`:** on push to main and manual dispatch; Node 22, Temurin Java 21, `npm ci` + `npx ng build` + `npx cap sync android` in `app/`, `./gradlew assembleDebug` in `app/android`, upload `app-debug.apk` as an artifact.
- [ ] **Step 5: Write `README.md`:** how to run the agent, how to pair, how to download and sideload the debug APK (enable "install unknown apps"), Windows Firewall "Private networks" note.
- [ ] **Step 6: Run** `npx ng test --watch=false` and `npm test` in `agent/` — expect PASS. (The APK itself can only be built by CI or a machine with the Android SDK; this environment has none.)
- [ ] **Step 7: Commit** `git add -A && git commit -m "app: capacitor android shell, QR scan, debug apk workflow"`
