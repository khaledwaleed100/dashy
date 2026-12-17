# dashy — Laptop Dashboard

Android app that shows your Windows laptop's live performance and (in later phases) remote-controls it, over your home Wi‑Fi.

**Status:** phases 0–4 are built (live stats, remote controls, now playing with lyrics, YouTube remote, themes). The Windows-side features and the Android APK build have not yet been tested on real hardware.

## Run the agent (laptop)
```
cd agent && npm install && npm start
```
It prints a QR code and a pairing code. Allow Node through Windows Firewall on **Private networks** when asked.

## Phone
- Download `app-debug.apk` from the latest **Debug APK** workflow run (Actions → artifacts), enable "Install unknown apps" for your browser/files app, and install it.
- Open the app → **Scan QR** (or paste the pairing code) → live numbers appear. Phone and laptop must be on the same Wi‑Fi.

## Develop
- Agent tests: `cd agent && npm test`
- App tests: `cd app && npx ng test --watch=false`; dev server: `npx ng serve`
- Protocol: see `PROTOCOL.md`

## YouTube remote
Search or paste a link in the app's YouTube tab; it opens in Chrome (or Edge) on the laptop and the app becomes its remote (seek, play/pause, volume, fullscreen).
- The agent uses its own browser profile (`agent/chrome-profile`), because Chrome blocks remote control of your everyday profile.
- **Sign in with Google** opens Google's sign-in page in that browser. You type your password on the laptop only; the choice is remembered, so Premium, history and recommendations work.
- Only YouTube links are ever opened. Search results are read from the YouTube page, so a YouTube redesign can break search until the agent is updated.
