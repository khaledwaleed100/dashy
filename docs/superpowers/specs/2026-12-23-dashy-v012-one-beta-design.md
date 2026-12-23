# Dashy v0.12.0-beta.1: everything in one beta

The owner tests once, on a real Windows laptop (Intel, NVIDIA) and Android phone. He is not a developer. Binding decisions below are his; lines marked (call) are ours and he may change them.

## Already built on the branch
Laptop window (design 2), tray icon, no black window, Copy code button, Touchpad layout B, solid keyboard strip, list fades without the dark line. Spec for those: 2026-12-22-dashy-v3-clear-glass-and-laptop-window-design.md, Part 2.

## 1. Files both ways
- Pick on either side (window: button and drag-and-drop; phone: Files page). Several files at once (call).
- The other side is asked **Receive** or **Decline**, with names and sizes. Nothing is written before Receive. No answer in 2 minutes = declined (call). An **Always accept from my own devices** switch is NOT offered (call).
- Both sides show progress, speed, time left and **Cancel**; either side can cancel; a cancelled or declined transfer leaves no part file.
- No fixed size cap; free space is checked before sending, on the receiving side, again during the transfer. Phone to laptop: the window and the phone show the receiving drive, folder and free space ("C: drive, Downloads\Dashy, 84 GB free"). Not enough room: said at once, nothing sent.
- The received folder can be changed in the window's Settings (call: folder picker on the laptop; never settable from the phone).
- Laptop to phone must stream to storage (today it gathers the file in memory, 200 MB limit). Multi-GB must not grow memory.
- A transfer goes on with the phone's screen off or the app in the background (Android foreground service with a progress notification and Cancel). Resume after a short Wi-Fi drop.
- File arrived on the laptop: a Windows notification with **Open** (same safety rule as the window: only plain documents, pictures, audio, video open; else show in folder).
- Only files the user picked can be read from the laptop; ids, never paths, from the phone.

## 2. Share to Dashy
Android share sheet target: files, photos, text and links from any app. Files go through the Receive/Decline flow; text goes to the laptop clipboard.

## 3. Send a link
Phone to laptop: a shared or pasted http(s) link offers **Open on laptop** (asks nothing on the laptop, a notification says what was opened) (call). Laptop to phone: **Send to phone** for a link in the window; the phone shows it with **Open**. Only http and https, ever.

## 4. Scan a document
Phone: camera scan with edge detection, several pages, saved as one PDF, sent to the laptop through the Receive flow. On-device only (ML Kit document scanner); say plainly if the phone lacks Google Play services.

## 5. The window: themes and animation
The phone's colour themes and an own photo as background (stored on the laptop, never sent anywhere), light/dark/system. Gentle motion on page change and on state change; transform/opacity only; reduced motion respected. Contrast 4.5:1 in every theme and over a photo.

## 6. Laptop widget (optional, off by default)
A small pill on the laptop's desktop: "Phone connected" / "No phone". Click opens the window; drag to move, position kept; closable from itself and from Settings.

## 7. Ring my phone
Button in the window. The phone rings at alarm volume with a **Found it** notification, up to 60 s, even on silent (call). Needs "Alerts on this phone" on; the window says so when it is off.

## 8. Recent copies
The window lists the last 20 things copied on the laptop while Dashy runs, each with **Send to phone** and remove. Kept in memory only, never written to disk or log; a switch turns it off; off by default (call: passwords get copied). Respect Windows' "exclude from clipboard history" mark.

## Not in this beta
Sleep timer, lock when I leave, home-screen widget, Wake the laptop.

## Rules that stay
Token and code never logged or shown in notifications; window API loopback with key, Host and Origin checks; all data from the other side is untrusted; old phone app with new laptop (and the reverse) says "update" rather than misbehaving; upgrade from 0.11 keeps pairing and settings; no new npm dependencies on the laptop.
