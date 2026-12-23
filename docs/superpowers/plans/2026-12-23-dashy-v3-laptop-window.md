# Dashy v0.12: laptop window — Implementation Plan

> **For agentic workers:** use superpowers:subagent-driven-development. Steps: write the failing test, see it fail, implement, see it pass, commit.

**Goal:** replace the black console and the browser pairing tab with one Dashy window and an icon beside the clock.

**Architecture:** the agent serves a small page on 127.0.0.1 (new key each start) and opens it as an app window in Edge. A PowerShell helper owns the tray icon. A tiny C# `Dashy.exe` starts `node.exe` with no console.

**Tech:** Node 22 type-stripping (no new npm dependencies), plain HTML/CSS/JS for the page, Windows PowerShell 5.1 (C# 5), a .NET Framework 4.8 winexe built in the release workflow.

**Spec:** docs/superpowers/specs/2026-12-22-dashy-v3-clear-glass-and-laptop-window-design.md, "Part 2: the laptop" and "Checks". It is binding.

## Global Constraints
- The pairing token and code are never written to a log, a balloon, an error or a command line. The window key never goes to the log.
- UI server: 127.0.0.1 only; every `/api/` request needs header `X-Dashy-Key`; `Host` must be `127.0.0.1:<port>`; a present `Origin` must be `http://127.0.0.1:<port>`. Static files hold no data. `Cache-Control: no-store`, CSP `default-src 'self'; img-src 'self' data:`.
- File actions take an id the server issued, never a path or name. Only plain documents, pictures, audio, video open; everything else is shown in its folder.
- Window: clear glass, light and dark, readable at 900×600 and up, full keyboard use, no external fonts or scripts, plain short wording, all data from Windows/phone rendered with textContent.
- PowerShell helpers: no `$` or backticks inside C# here-strings, C# 5 only, request on stdin, no user text in the command line.
- `FAKE=1` must run everything on Linux (simulated tray, opener, startup). `NO_BROWSER=1` opens nothing.
- Commit trailer:
  `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01S1YabXcjCk8J3QUke1fvgC`

## Review Focus
1. A website open in the laptop's browser (or DNS rebinding) tries to read the code or press a button: refused.
2. Upgrading from v0.11: same folder, pairing kept, old Start-with-Windows shortcut still works.
3. Dashy started twice, or while starting with Windows: one instance, window comes up.
4. Antivirus blocks Dashy.exe or PowerShell (no tray): Dashy still works and there is still a way to quit and see the window.
5. A received file with a hostile name (`a.pdf.exe`, `&`, Arabic, quotes).

## The API (Tasks 1 and 2 build against this; `agent/src/ui/api.ts` holds the types)
`GET /api/state` →
```ts
type UiState = {
  version: string; name: string; phones: number;
  reading: { cpu: number; cpuTemp: number | null; gpu: number | null; gpuTemp: number | null; ram: number; battery: { percent: number; plugged: boolean | null } | null } | null;
  temps: { t: number; cpu: number | null }[];            // 24 h of processor temperature
  playing: { title: string; artist: string; status: string } | null;
  files: { id: string; name: string; size: number; at: number; open: boolean }[]; // newest first, max 100; open:false = folder only
  settings: { startup: { on: boolean; other: boolean } | null; alerts: AlertSettings; browser: string | null; browsers: { id: string; name: string }[] };
};
```
`POST` (JSON body, answer `{ok:true,data?}` or `{ok:false,error}` in plain words):
`/api/code` → `{svg, code}` · `/api/new-code` → `{svg, code}` · `/api/files/open {id}` · `/api/files/show {id}` · `/api/startup {on}` · `/api/alerts {patch}` (same patch shape as `alerts.set`) · `/api/browser {id}` · `/api/log` (opens dashy.log) · `/api/show` (bring the window up) · `/api/quit`
`GET /` , `/app.css`, `/app.js` → files in `agent/src/ui/page/`.

## Task 1: UI server and API
Files: create `agent/src/ui/api.ts`, `agent/src/ui/server.ts`, `agent/src/ui/files.ts`; modify `main.ts`, `server.ts`, `nodeFileStore.ts`; delete `pairingPage.ts` (keep `openBrowser` where it is needed); tests in `agent/test/`.
Produces: `startUiServer(deps, port = 8788): Promise<{ url: string; port: number; key: string; close() } | null>` (port taken → any free port); window URL is `http://127.0.0.1:<port>/#k=<key>`; `server.rekey(token)` on the phone server: disconnects every phone and watcher, releases held buttons; `agentDir/ui.json` `{port,key}` written when listening, removed on exit; `showWindow()` dependency (Task 4 implements; here: `openBrowser(url)`), `quit()` dependency (release input, save, exit 0).
- [ ] Tests first: no key / wrong key / wrong Host / foreign Origin → 403 and no effect; `..` paths → 404; state shape; new-code saves a new token, old token refused, new accepted, and a failed save keeps the old one; file open refused for `x.pdf.exe`, `.lnk`, unknown id; show and open pass the path on stdin only; second `saveConfig` keeps browser and alerts.
- [ ] Received files = regular files directly in the received folder (no links, no `.part`).
- [ ] Now playing is read for the window even with no phone connected, only while the window is asking (a `GET /api/state` in the last 5 s).
- [ ] Second launch: port busy and `isDashyRunning` → read `ui.json`, `POST /api/show`, exit 0 (silently with `--startup`, without asking to show).
- [ ] Commit.

## Task 2: the window page
Files: create `agent/src/ui/page/index.html`, `app.css`, `app.js`; test `agent/test/uiPage.test.ts` (and a Playwright screenshot script `agent/e2e/ui-shots.mjs` against a stub API).
- Design 2 "full window": side list Overview, Phones, Files, Settings. Title `Dashy` (the tray helper finds it).
- Key: read `location.hash`, keep in memory/sessionStorage, clear the hash. No key or 403: "Open Dashy from the icon beside the clock."
- Poll `/api/state` every 2 s while visible; not reachable → "Dashy isn't running." and keep the last values dimmed. A form being edited is not overwritten by a poll.
- Phones: code hidden until "Show code" (QR + paste-code + Copy), hidden again on leaving; "Disconnect all phones and make a new code" with a confirmation. No phone → open on Phones with the code showing; move to Overview when one connects.
- Overview: connected or not, processor, graphics, battery, 24 h processor temperature as inline SVG with gaps (no temperature → a line saying how to set it up, on the phone under Stats), now playing.
- Files: Open, Show in folder. Settings: Start with Windows, alerts and limits, browser for YouTube, open the log, version, Quit Dashy.
- [ ] Screenshots at 900×600 and 1400×900, light and dark, every page plus empty/offline; look at them; contrast 4.5:1.
- [ ] Commit.

## Task 3: no black window, the log, start with Windows
Files: create `agent/windows/Dashy.cs`, `agent/windows/Dashy.ico` (generate from the app's icon), `agent/src/log.ts`; modify `main.ts` (install log, `--quiet` from the launcher), `diagnose.ts`, `Start Dashy.bat`, `Diagnose.bat`, `startup.ts`, `scripts/make-windows-zip.sh`, `release.yml`.
- `log.ts`: `installLog(agentDir, {secrets: () => string[]})` — console.log/warn/error also to `dashy.log`, max 1 MB plus `dashy.old.log`; strips the token, the pairing code and IPv4 addresses; a failed write never throws. The QR and code are no longer printed when quiet.
- `Dashy.exe` (winexe): runs `node.exe --experimental-strip-types --disable-warning=ExperimentalWarning agent\src\main.ts <args> --quiet` with `CreateNoWindow`, from its own folder; waits; non-zero exit → MessageBox with the reason node wrote to `agent\last-error.txt` (plain words, no secrets), or a general line pointing at Diagnose.bat.
- `Start Dashy.bat`: `start "" "%~dp0Dashy.exe" %*` when Dashy.exe exists, else today's behaviour (that is the fallback if antivirus removes the exe).
- Startup shortcut targets `Dashy.exe --startup`; an existing shortcut to our `.bat` still counts as on and is rewritten to the exe at next start.
- Zip: build `Dashy.exe` on the Linux runner with the .NET SDK compiler and the `Microsoft.NETFramework.ReferenceAssemblies.net48` package (pinned version); the workflow fails if it isn't built. `SKIP_EXE=1` for local runs without dotnet.
- [ ] Tests: log rotation and redaction; startup targets for exe and old bat; zip script includes the exe or fails.
- [ ] Commit.

## Task 4: tray icon, window, quit (after 1–3)
Files: create `agent/src/tray.ts`, `agent/src/trayScript.ts`, `agent/src/ui/window.ts`; modify `main.ts`.
- Tray (PowerShell, STA, NotifyIcon): click → `open`; menu Open, Pair a phone, Quit; reads `balloon` lines; exits when stdin closes. Restarted at most 3 times.
- Window: `showWindow(page?)` — Edge, else Chrome/Brave, `--app=<url> --user-data-dir=<agentDir>/window-profile --window-size=1000,700 --no-first-run`; none → default browser. A connected window is told to close (`closeWindow: true` in state) before a new one opens, so there is one window.
- Start: opens the window unless `--startup`. First time the window goes away while Dashy runs: balloon "Dashy is still running beside the clock." (remembered in config).
- Quit stops tray, browser helper windows Dashy started, power watch, releases buttons, saves, exits 0.
- Tray fails to start: log it; a second `Start Dashy` still opens the window, and Settings has Quit.
- [ ] Tests with a fake helper and fake spawn. Commit.

## Task 5: docs and release
README, `docs/v0.12-checklist.md` (update from v0.11, no black window, tray icon, SmartScreen "More info → Run anyway", antivirus, upgrade keeps pairing), release notes text. Final whole-branch review, CI trial, ask the owner before publishing v0.12.0-beta.1.
