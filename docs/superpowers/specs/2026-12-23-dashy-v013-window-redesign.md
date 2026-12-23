# Dashy window: Two devices, and a panel by the clock

The owner chose mock-ups 1 and 3 together (docs/design/window-designs.html; views `a` and `c`; ignore `b`). The mock-up is the look to match; the data in it is invented. Lines marked (call) are ours.

## A. The window (agent/src/ui/page/)
- Home: the laptop on the left (what is playing, processor, graphics, battery), the phone on the right, and between them the pixel stream. Under them Ring my phone, Send a link, Send files and where received files go with the free space; at the bottom the last 24 hours of processor temperature as pixels.
- The stream shows the real transfer: solid pixels up to the real percentage, a crumbling front, loose ones flying ahead, in the real direction (phone to laptop runs right to left). Name, percent, speed, time left, Cancel below it. Several at once: the newest running one, and "and 2 more" that opens Files. Nothing moving: the grid rests dark with a slow, faint pulse when a phone is connected and nothing at all when not. Arrived: one short sweep.
- The phone: its name and Connected, and a drop area. Dropping files, or clicking it, sends them. No phone: it shows **Add a phone** and leads to pairing. Two or more phones: "2 phones" and it opens Phones.
- Receive/Decline: shown large in the middle in place of the stream, on Home; on other pages the card on top as today.
- Top bar with the pixel house (the exact house from app/src/app/cubes.ts) and Home, Files, Copies, Settings. Phones is reached from the phone picture and from Settings (call). Files, Copies, Phones, Settings take the same look: fewer boxes, rows with thin lines, same buttons.
- Keep every feature, state and safety rule of today's window, the four themes, light/dark/same as Windows, own photo, all empty/offline/first-run states, and 900x600 up to 1920x1080. Barlow and Barlow Condensed are bundled as files (Latin; everything else falls back to Segoe UI, Arabic included).
- Canvas work only while the window is visible and something moves; at most 30 frames a second; reduced motion: no movement, the state is still readable. The canvas has a text equivalent. Contrast 4.5:1 in all themes and over a photo.

## B. The panel by the clock (the tray helper, WinForms, C# 5)
- Left click on the tray icon opens it at the bottom right of the screen that holds the clock, above the taskbar (also right with the taskbar on another edge, other screen scaling, several screens). Click away, Esc, or the icon again closes it. Double click opens the full window. The right-click menu stays.
- Contents as in the mock-up: connection line, Full window, the running transfer with pixels and Cancel, or a waiting offer with names, size, Receive and Decline; Send files, Send a link, Ring my phone, Add a phone; processor, graphics, battery; the last two copies with Send, only when Recent copies is on.
- Send a link and Add a phone open the full window at that place. Send files opens the Windows file dialog.
- Follows the theme and light/dark (a photo: the dark theme colours) (call). Rounded corners on Windows 11, plain on Windows 10. Everything reachable by keyboard; buttons have accessible names. Painted without flicker; repaints only while open.
- Opens in under 200 ms: the form is made once and hidden. State comes over the existing pipe to the tray helper only while the panel is open (plus one at opening); actions go back over it. Names from the phone are drawn as plain text, trimmed, never parsed. No token, code or path in those messages.
- If the panel can't be made, a click opens the full window as today.

## Rules that stay
No new npm dependencies on the laptop, PowerShell 5.1 and C# 5, no `$` or backtick inside C# here-strings, FAKE=1 runs on Linux, token never shown or logged.
