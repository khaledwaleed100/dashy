# Dashy v0.13: YouTube out of Media, Discord buttons, hidden apps

Owner approved in chat: all three as described below; he uses the Discord desktop app. (call) = our choice, he may change it.

## 1. YouTube only in the YouTube panel
- The video Dashy itself plays (its own browser, over CDP) never shows in Media: not as the current track, not as a source chip, not on Home or in the laptop window, and media keys from Media never go to it.
- Recognised by comparing the media session's title with the title Dashy's YouTube reports, and the session belonging to a browser. Everything else (Spotify, a YouTube tab the user opened himself) stays. With only Dashy's video playing, Media says nothing is playing.
- Title not known yet, or an ad: never hide something that isn't surely ours; never flicker between shown and hidden on a track change.

## 2. Discord Mute and Deafen in Quick actions
- Two built-in entries the user can add to Quick actions like an app: "Discord mute", "Discord deafen". They count towards the 8, reorder and remove the same way, survive a phone backup/restore if apps do.
- New command `discord.press` {kind: 'mute' | 'deafen'}: the laptop presses F13 (mute) or F14 (deafen) as a global key (call: no keyboard has them, so nothing clashes). Nothing else can be pressed through it. Discord not running: "Discord isn't open on your laptop."
- First use opens a short setup sheet: in Discord, Settings, Keybinds, Add a Keybind, Toggle Mute, Record Keybind, then tap **Press it for me** here; same for Toggle Deafen. "Done" is remembered on the phone; the sheet can be reopened from the tile's edit mode.
- Say plainly in the sheet that Discord doesn't tell Dashy whether you are muted. The tile never shows an on/off state.
- An older laptop without the feature (`ready.features` lacks `discord`): "Update Dashy on your laptop to use this."

## 3. Hidden apps
- The laptop looks at running programs about once a minute, cheaply (reuse the running worker; measure; under 1% CPU on average).
- A program is **hidden** when none of its processes, nor a parent of the same program, owns a visible window. A minimised window counts as a window; a tray-only program is hidden, shown as "No window".
- Tasks page: a **No window** filter chip and a small label on such programs. Parts of Windows (file under the Windows folder and signed by Microsoft) are labelled "Part of Windows". A program that uses a Windows name (svchost, explorer, lsass, csrss, services, winlogon, dwm...) from any other folder is marked "Uses a Windows name from an unusual place".
- Learns normal use per program (CPU, memory, graphics card use when Windows gives it per process) and keeps it in `agent/usage.json` (git-ignored, never in the zip, bounded to 300 programs, damaged file = start again).
- Alert (new kind `hidden`, a switch in Alerts, on by default): a hidden program, not part of Windows, over 5 minutes in a row at CPU >= 25% of the whole processor, or graphics >= 40%, or memory >= 15% of the laptop's RAM, AND at least twice its learned normal once 3 days are known. (call: these numbers.) At most one alert per program per 24 h, at most 3 a day in all; never for Dashy or its helpers.
- Text: "An app with no window: NAME used 45% CPU for 5 minutes."
- Tapping it opens the program's details on the Tasks page: publisher and whether the signature is valid, folder, starts with Windows or not, use now against normal, and buttons **End task** (hold, as today), **Scan with Windows Defender** (that file only), **This is normal** (no more alerts for that program at that path; can be undone in Alerts).
- Details never leave the laptop and phone. Wording: never call a program a virus; say it "is worth a look". One line says this isn't an antivirus.
- Defender missing or turned off: say so. Files Windows won't let us read: "Windows doesn't let Dashy see this."
- Older phone apps must not break or show nonsense on the new alert kind; older laptops simply lack the parts.
- Commands (feature flag `hidden`): `tasks.list` groups gain optional `window: boolean`, `windows: boolean`, `odd: boolean`; `tasks.info` {name}; `tasks.scan` {name}; `tasks.normal` {name, on}. The phone sends a program name only, never a path.

## Rules that stay
PowerShell 5.1 and C# 5; no new npm dependencies on the laptop; no user text in a command line; pairing token never logged; everything from the other side is untrusted; FAKE=1 runs everything on Linux.
