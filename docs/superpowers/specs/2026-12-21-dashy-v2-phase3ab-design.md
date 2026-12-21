# Dashy v2 Phase 3, Rounds A and B: Tasks, Apps, Quick Actions, per-app volume, keep awake, power mode — Design

Date: 2026-12-21. Expands the Phase 3 section of `2026-12-20-dashy-v2-design.md` for the first two rounds. Round C (wake the laptop) is left out on purpose and will be designed later. Where this document disagrees with the Phase 3 text of the parent design, this one wins.

Delivery: Round A and Round B are each their own plan and test build (`v0.7.0-beta.1`, `v0.8.0-beta.1`). This document covers both so they share one set of decisions.

## Intent and why
The phone already shows how hard the laptop is working. The owner wants to act on it from the couch: see which programs are heavy and close or jump to one, open any installed program with one tap (and keep a few favourites on Home), turn one noisy program down without touching the rest, and stop the laptop falling asleep during a long job or download.

Success: from Home, one tap opens a favourite program on the laptop; Tasks lists the running programs and ends the heavy one after a deliberate 1-second hold; Controls has a slider per program making sound; Keep awake keeps the laptop up until the owner turns it off or its timer ends, and leaves nothing changed when Dashy closes.

## Goals
**Round A**
1. **Tasks** screen: running programs grouped by name ("Chrome · 14 processes") with icon letter, CPU % and memory; sort by CPU or memory; search; refreshes every 2 s only while open; **Bring to front** and **End task** (1-second hold).
2. **Apps** screen: searchable grid of every installed program (Start menu programs and Store apps); tap opens it on the laptop; long-press adds it to Quick Actions.
3. **Quick Actions** on Home: up to 8 favourites, 5 per row, with real icons; **Edit** mode to reorder and remove; saved on the phone.

**Round B**
4. **Sound by app** on the Controls page: a slider and a mute button per program that has an audio session, refreshed every 2 s while Controls is open.
5. **Keep awake** switch (for 1 hour, 2 hours or until turned off) and **Keep screen on** switch; shows when it will end.
6. **Power mode** picker: Best power efficiency, Balanced, Best performance.

## Non-goals
- Wake the laptop (Round C), blocking lid-close sleep, ending Windows services, a full Windows Task Manager (no per-process tree, no startup apps, no disk/network columns).
- Choosing which sound device a program uses; changing the master volume differently from today.
- Syncing Quick Actions between phones.

## Anti-goals (a failure even if it works)
- Closing something by accident: ending a task is always a deliberate 1-second hold with a warning line. **The owner decided any program they can end may be ended** (no protected list); Windows itself refuses what an ordinary user may not close, and that refusal is shown plainly. The one exception is Dashy's own processes, because closing them would cut the phone off with no way back.
- Opening anything the owner didn't see: `apps.open` accepts only an id from the laptop's own scanned list, never a path or command from the phone.
- A slow scan or audio call freezing volume, music or the clipboard (the single PowerShell helper is serial): slow work gets its own short-lived process, or its own timeouts.
- Keep awake left on silently: the screen shows it clearly on Controls; it is released when the timer ends, when switched off, and whenever Dashy stops (nothing stays changed in Windows).
- A cross-layer timeout mismatch like the one Phase 2's final review found: every command whose laptop-side work can take more than 5 s gets its own server limit, and the phone's timeout is longer than that.

## Constraints
- **The agent is a normal logged-in user process** (started by `Start Dashy.bat` in the user's session, as it is today): programs it opens appear on the user's desktop, and the helper's windows, audio and power calls act on that session. Not a service, not elevated.
- **Stack as before:** Node + TypeScript agent with one long-lived PowerShell helper (5 s per request, serial), Angular 22 phone app, tests first, Windows-only code tested through fakes and by text checks of the script, then by the owner on the real laptop.
- **Message sizes:** 4 KB before login, 16 MB after; icons travel as small PNGs (64 × 64) in batches.
- **Server limits** (agent): `apps.list` 15 s, `apps.icons` 15 s; everything else normal (5 s). **Phone timeouts:** `apps.list` 20 s, `apps.icons` 20 s, others default (6 s).
- **Windows APIs involved:** `Get-StartApps` (Windows 10+), shell activation `shell:AppsFolder\<AppID>`, `System.Drawing.Icon.ExtractAssociatedIcon`, Core Audio session API (`IAudioSessionManager2`, `ISimpleAudioVolume`) compiled in the helper's existing `Add-Type` block, `SetThreadExecutionState`, and the power-mode "overlay" scheme (`PowerGetEffectiveOverlayScheme` / `PowerSetActiveOverlayScheme`: Balanced `00000000-0000-0000-0000-000000000000`, Best power efficiency `961cc777-2547-4f9d-8174-7d86181b8a7a`, Best performance `ded574b5-45a0-4f42-8737-46345c09c238`). None of it can be run here; each has a graceful "isn't available on this laptop" path.
- Phase 1 and 2 rules still hold: 48 px targets, glass look, motion off under reduced motion, nothing under the dock, `npm run check:layout` passes (the check gains the new pages).

## Approaches considered
**Task list data.** (1) `systeminformation` (already used for top apps) for pid, name, CPU, memory and owner, with PowerShell only for the actions — **chosen**: no new helper work for reading, and it is testable with fake data. (2) Everything through PowerShell `Get-Process`: needs a second CPU sample per call and goes through the serial helper. Rejected.

**Installed programs.** (1) `Get-StartApps` in its own short-lived PowerShell: lists desktop shortcuts and Store apps with one id each and one way to open them — **chosen**. (2) Scan `.lnk` files and the Store manifests by hand: more code, two ways to launch, easy to miss apps. Rejected.

**Icons.** Desktop programs: extract the icon from the shortcut target and send a 64 px PNG. Store apps: the logo from the package manifest if it can be found cheaply, otherwise a letter tile. Fetched lazily for the items on screen (`apps.icons`), cached on the agent for the session and on the phone for Quick Actions. **Chosen over** sending every icon with the list (a 300-app list would be megabytes).

**Per-app volume.** (1) Core Audio session API in the existing C# block — **chosen**: no external tool. (2) A bundled command-line volume tool: licensing and one more binary. (3) A PowerShell module from the gallery: not installed on the owner's laptop. Rejected.

**Reordering Quick Actions.** Long-press then drag with pointer events (matches the mockup's edit mode); if dragging proves unreliable on the owner's phone, ◀ ▶ buttons in edit mode are the fallback — the builder's call.

## The design

### Round A

**Navigation.** Two new pages, `/tasks` and `/apps`, added to `SectionId`, `SECTIONS`, `HOME_GRID` (Home now has 8 cards) and the dock picker (7 choosable sections). Phase 1's route, guard, dock and card-zoom machinery apply unchanged.

**Tasks (agent).**
- `tasks.list` → `{ name, count, cpu, mem, canEnd }[]` (`name` is the program name without `.exe`; `cpu` in %, `mem` in bytes, summed over the group). Built from `systeminformation` processes on each call (cached ~1.5 s so two phones or a double refresh don't double the work).
- `canEnd` is true for every group except Dashy's own processes (the agent's `node.exe` — the Windows zip ships and runs plain `node.exe`, not a standalone exe — the PowerShell helper and any short-lived children), found by process id and parent id only, never by name, so the owner's other Node programs stay endable *(builder's call)*. There is **no protected-name list**: the owner chose that any task can be ended, including Explorer and other programs of their own session. The agent is an ordinary user process (not elevated), so Windows itself refuses to end SYSTEM-owned and other users' processes and the critical system parts; the agent turns that refusal into the plain message below rather than hiding those rows.
- `tasks.focus { name }` → the helper restores and raises the main window of the first window-owning process of that group (restore if minimised, then `SetForegroundWindow`, with an Alt key tap first to get past Windows' foreground rules — the builder writes this; the existing key-tap code is for media keys only); "That program has no window to show." if none.
- `tasks.end { name }` → ends every process of the group, force-style (like Task Manager's End task), skipping Dashy's own; returns `{ ended: n, refused: m }`. Errors: "Windows didn't allow closing that program." when every process of the group was refused (access denied), "That program has already closed." (gone), "Dashy can't close itself from here." (Dashy's own). Cooldown: the dispatcher's usual 5 s cooldown per name.
- Groups sorted by the phone; the agent returns at most 200 groups.

**Tasks (phone).** Search box and a **CPU / Memory** sort toggle at the top; one glass card per group: a letter tile (first letter), name and count, CPU % and memory on the right, a **Bring to front** button and a hold button **End task** (1 s, `app-hold-button`; the hint says unsaved work in that program will be lost). The one row that is Dashy itself shows no End button and a small "Dashy" label. After an end, a toast says what happened ("Closed *name*" or Windows' refusal). Polling every 2 s only while the page is open and online; an empty or failed poll keeps the last list and shows "Updating…" quietly (no toast spam). The list scrolls inside its card (`.scroll-area`).

**Apps (agent).**
- `apps.list` → `{ id, name }[]` sorted by name, from `Get-StartApps` run in its own short-lived PowerShell (never the shared helper), cached on the agent for 5 minutes and refreshed on demand (`apps.list { refresh: true }`). Duplicates by name are kept apart by id. The agent remembers the set of ids from the last scan.
- `apps.icons { ids }` (at most 24 ids per call) → `{ [id]: dataUrl | null }`: 64 × 64 PNG data URLs, extracted in a short-lived PowerShell; `null` means "use a letter tile". Icons are cached in memory on the agent for the session.
- `apps.open { id }` → opens through `shell:AppsFolder\<id>` only if `id` is in the last scan ("That program isn't in the list. Refresh and try again."); starts it detached; returns at once.

**Apps (phone).** A search box; a 4-column grid of icon + name (letter tile until its icon arrives; icons requested in batches for what is on screen); tap → "Opening *name* on your laptop" toast and `apps.open`; long-press → a small sheet: **Add to Quick actions** / **Open**. Pull the list with a **Refresh** button after installing something. The grid scrolls inside its card.

**Quick Actions (phone).** Saved in `localStorage` key `quick-actions-v1` as `[{ id, name }]` (max 8) plus icons in key `quick-icons-v1` (data URLs; icons are fetched again if missing). Home's "Quick actions" row shows them 5 per row; a final **+** tile opens `/apps`; tapping one calls `apps.open`. **Edit** (top right of the row) turns on edit mode: the icons wiggle, each shows a ✕, and the order can be changed by long-press and drag; **Done** leaves edit mode. An id that no longer exists on the laptop (program uninstalled) shows the toast "That program isn't on this laptop any more." and offers to remove it. Adding the same program twice is refused ("Already in Quick actions."); a ninth is refused ("Quick actions holds 8. Remove one first.").

### Round B

**Sound by app (agent).** In the helper (existing `Add-Type` block):
- `mixer.list` → `{ app, name, volume, muted, active }[]`: one entry per program name that has an audio session on the default playback device, volumes 0–100, `active` true while it is playing sound; sorted active first then by name; system sounds excluded.
- `mixer.set { app, level }` sets the session volume of every session of that program; `mixer.mute { app }` toggles mute on all of them and returns the new muted state. Unknown program: "That program isn't playing sound any more."
- Any failure to initialise the audio session API makes `mixer.list` return `null` ("not available"), never an error toast.

**Sound by app (phone).** A "Sound by app" card on the Controls page, under the master volume: one row per program (name, slider using the existing `app-fader` at the same 100 ms throttle as master volume, mute button). Refreshes every 2 s while Controls is open and online; "Nothing is making sound right now." when the list is empty; the card is hidden when the laptop reports "not available".

**Keep awake (agent).**
- `power.get` → `{ keepAwake: boolean, screen: boolean, until: number | null, mode: 'efficiency' | 'balanced' | 'performance' | null }` (`until` is an epoch time in ms, `null` = until switched off; `mode` is `null` when it can't be read).
- `power.keepAwake { on: boolean, minutes?: 60 | 120, screen?: boolean }`: on → the helper holds `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED [| ES_DISPLAY_REQUIRED])` from its long-lived main thread; the timer lives in the agent and calls the same op with `on: false` when it fires; off → releases. Because the request belongs to the helper's thread, it ends by itself if the helper or agent dies, so nothing stays changed. The agent's `keepAwake` state is read from the helper (which reports whether it currently holds the request), not remembered separately: if the helper restarts, `power.get` says `keepAwake: false`, clears the timer, and the phone's switch turns off *(builder's call)*. `screen: true` without `on: true` is ignored.
- Switching **Keep screen on** while Keep awake is on re-issues the request with or without the display flag.

**Keep awake (phone).** A "Keep awake" card on Controls: the switch; once on, a three-way choice **1 hour / 2 hours / Until I turn it off** (default: until I turn it off) and the line "Keeping your laptop awake until 3:40 pm." or "…until you turn it off."; a **Keep screen on** switch under it; help text: "Closing the lid still puts the laptop to sleep." State is read with `power.get` when Controls opens and after each change, so two phones agree.

**Power mode (agent + phone).** `power.mode { mode }` sets the Windows power-mode overlay (values above) for the current power source and returns the mode read back afterwards; failure → "This laptop doesn't allow changing the power mode from here.", and `power.get.mode === null` hides the picker. The phone shows a three-option segmented control in the same card; it follows the read-back value, not what was tapped.

### Protocol
New commands in `CMDS`, `CmdArgs` (`name`, `ids`, `refresh`, `mode`, `minutes`, `screen`, `on`; `app` already exists) and `PROTOCOL.md`: `tasks.list`, `tasks.focus`, `tasks.end`, `apps.list`, `apps.icons`, `apps.open`, `mixer.list`, `mixer.set`, `mixer.mute`, `power.get`, `power.keepAwake`, `power.mode`. Each new argument is validated by the dispatcher with a plain-language error.

## Testing
- Test-first for all logic: grouping, the own-process rule (Dashy is never endable), the Windows-refused message, sort/search, the app-list cache and id whitelist, icon batching, Quick Actions store (limits, duplicates, order, missing ids), mixer row mapping and the throttled slider, keep-awake timer and state, power-mode read-back, server timeouts per command (a slow dispatch per new slow command, as in Phase 2), and each new page's component spec.
- PowerShell and Core Audio code is checked by text tests of the script (as for the clipboard helper), by the injected-fake paths, and by the owner's checklist on the real laptop (one checklist per round).
- The layout check gains `tasks` and `apps` routes and the Controls additions; touch scrolling stays covered.

## Known risks
- **Bring to front** can be refused by Windows' foreground rules; the helper uses the same key-tap trick the agent already uses, and the toast says so when it still fails.
- Core Audio and power-overlay calls are blind here; both have a hidden/"not available" path so a failure removes a card instead of breaking Controls.
- Store app icons may fall back to letter tiles.
- `Get-StartApps` can take a few seconds on the first call (hence its own process and the 15 s / 20 s limits).
- Force-ending a program loses its unsaved work, and ending a part of Windows the user session depends on (for example Explorer) can leave the desktop blank until it is restarted; the hold and the warning line are the safeguards, by the owner's choice.

## Left to the builder
Exact letter-tile colours, the drag-and-drop implementation (or the ◀ ▶ fallback), icon extraction details for Store apps, the cache lifetimes within the limits above, polling cadence details, card spacing, and the internal shape of helper results.
