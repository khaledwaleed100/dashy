# Laptop Dashboard

Android app that shows your Windows laptop's live performance and (in later phases) remote-controls it, over your home Wi‑Fi.

**Status: Phase 0 — fake stats, real pairing and connection.**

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
