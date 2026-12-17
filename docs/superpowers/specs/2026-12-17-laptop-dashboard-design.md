# Laptop Dashboard + Remote — Design

## Intent
An Android app that shows a Windows laptop's live performance (CPU, RAM, NVIDIA GPU, disk, network, battery) and works as a remote for it (volume, brightness, music, YouTube, GPU driver reset), over home Wi‑Fi. Premium look. Open source on GitHub so others can install it from Releases.

Owner knows Angular + Node. Laptop: Windows, Intel CPU, NVIDIA GPU.

## Goals
- Live stats at 1 update/second, feels instant (<100 ms for a button press on LAN).
- Opens instantly; screens are stored on the phone.
- Anyone can install: download `agent-setup.exe` + `app.apk` from GitHub Releases, scan a QR, done.
- Agent is light (<2% CPU idle) and degrades gracefully (no LibreHardwareMonitor → CPU temp shows "—", not an error).

## Non-goals (v1)
Remote access outside home Wi‑Fi (Tailscale later), macOS/Linux, iOS, Play Store, trackpad/keyboard mode, file browser, multiple laptops, home-screen widgets / lock-screen controls.

## Anti-goals
- Anyone on the Wi‑Fi can control the laptop (must pair).
- The GPU reset flickering the screen unexpectedly (always needs an explicit confirm tap).
- A heavy or admin-hungry agent.

## Approaches considered
- **A. Angular + Capacitor APK + Node agent — chosen by owner.** Same stack they know, instant open, APK on GitHub Releases.
- B. PWA: rejected — https page can't call the laptop's plain-http address, so it can't be hosted on GitHub Pages or installed properly.
- C. Native Kotlin: rejected for now — best smoothness and widgets, but new stack and weeks to learn. Phone side could be rewritten later; the agent protocol stays.

## Architecture
```
Phone (Angular in Capacitor)  <-- WebSocket, JSON, LAN -->  Agent (Node, tray app, user session)
                                                              ├─ systeminformation  (CPU/RAM/disk/net/battery)
                                                              ├─ nvidia-smi         (GPU load/temp/VRAM/fan/power)
                                                              ├─ LibreHardwareMonitor local JSON (CPU temp/power/fan) — optional
                                                              ├─ PowerShell worker  (volume, brightness, media keys, lock/sleep, GPU reset)
                                                              └─ Chrome via DevTools Protocol (YouTube)
```
Repo layout (monorepo): `agent/` (Node + TypeScript), `app/` (Angular + Capacitor), `PROTOCOL.md`.

### Protocol
- One WebSocket, JSON messages. Agent → phone: `stats` every 1 s; `nowPlaying` on change. Phone → agent: `{id, cmd, args}`; agent replies `{id, ok, error?}`.
- Commands: `volume.set`, `mute.toggle`, `brightness.set`, `media.playPause|next|prev`, `gpu.reset`, `pc.lock|sleep`, `yt.open|play|pause|seek|volume`.

### Pairing and security
- First run: agent shows a QR (tray menu → "Pair phone") containing `ws://<laptop-ip>:<port>` + a random token.
- App scans it, stores the token. Every connection must send the token; wrong/missing token is closed immediately.
- Agent listens on the LAN only. Plain `ws://` (Capacitor cleartext enabled). Token is therefore visible to someone sniffing the Wi‑Fi — accepted for v1.
- Dangerous commands (`gpu.reset`, `pc.sleep`) require a confirm dialog in the app.

### Agent
- Runs in the logged-in desktop session (required for GPU reset key combo, brightness, media keys); NOT a Windows service. Tray icon, auto-start via Run registry key.
- One long-lived PowerShell worker process reads commands from stdin (avoids ~300 ms spawn cost per button press).
- GPU reset = send `Win+Ctrl+Shift+B` (no admin needed).
- Brightness: built-in laptop screen only.
- CPU temp/power: reads LibreHardwareMonitor's local web server if running; installer links to it, does not bundle it.
- Packaged as a single `.exe` + Inno Setup installer, built in GitHub Actions.

### App
- Angular (standalone components, signals), Capacitor Android. No heavy chart library: SVG gauges and sparklines.
- Look: dark glass cards, accent glow, large live gauges, haptics on taps. Tabs: **Dashboard · Media · Controls · YouTube**.
- Connection state banner, auto-reconnect with backoff.
- Laptop IP changes → rescan QR (v1). mDNS discovery later.

### YouTube
- Phase 1: play/pause/next via Windows media keys (Chrome already responds to them).
- Phase 2: agent launches Chrome with a debugging port; phone sends a link or search text; agent opens it and controls the player (seek, volume, fullscreen). Search results are read from the page, no API key. Fragile: breaks if YouTube changes its page.

## Build phases
0. **Skeleton:** monorepo, agent with fake stats, Angular app connects and shows them, QR pairing, a first debug APK installed on the phone (finds cleartext/network problems early).
1. **Real dashboard:** systeminformation + nvidia-smi + LibreHardwareMonitor, gauges and history.
2. **Controls:** volume, brightness, media keys, lock/sleep, GPU reset with confirm.
3. **Now playing + YouTube:** track/artwork, YouTube remote.
4. **Release:** signed APK + agent installer via GitHub Actions to Releases; README with install steps and screenshots.

## Testing
Small automated tests for: nvidia-smi output parser, protocol auth rejection, stats shape. Everything else is checked by hand on the real laptop and phone.

## Known risks
- Now-playing from PowerShell 5.1 (Windows media APIs) is fiddly; may need a small C# helper instead.
- GPU reset and brightness behave differently per laptop/driver; confirmed only on the owner's machine.
- APK signing key must be created once and kept in GitHub secrets, or updates won't install over old versions.
- Windows Firewall will prompt on first agent start; users must allow private networks.

## Left to the builder
Exact Angular/Capacitor versions, port number, QR library, visual details (exact colors, fonts, gauge style) within the look above.
