# Dashy redesign: clear glass on the phone, a real window on the laptop

**Status:** awaiting the owner's approval. **Mock-ups:** https://claude.ai/artifact/AhMNR17zfzQ1bq2qxXTBTh (C and 2).

## Why

The owner tested v0.10.0-beta.1 on his own laptop and phone. In his words: the app has a lag "just using it"; the dock repeats the panel's icons; he can't see what he types in the app search; he can't add apps to Quick actions ("it opens it already"); only Previous, Next and Black screen are useful for slides; the touchpad is "a little bit laggy"; and he wants "a better interface instead of the terminal and web pop up".

## Goals

1. The app feels immediate on his phone.
2. One way home, with its own shape and motion, instead of a dock.
3. Searching, opening and adding programs is obvious without instructions.
4. The laptop side looks like a program, not a script.

**Non-goals:** new remote features, a phone redesign beyond this look, an installer, signing the Windows program, light/dark redesign of the themes.

**Would make it a failure:** losing his photo background, themes, pairing or Quick actions; a prettier app that still lags; a hidden laptop program he can't close or can't diagnose.

## Approaches

- **Phone.** A Keycaps (lightest, loses the photo), B The lid (laptop drawn on Home, smaller buttons), **C Clear glass (chosen by the owner)**: today's look without its cost, keeps photo and themes.
- **Laptop.** 1 Corner panel (small, little room), **2 Full window (chosen by the owner)**, which also sits beside the clock.
- **How the window is made** (our call): **the laptop's own Edge or Chrome in app mode**, showing pages the agent serves to this laptop only. No address bar or tabs, own taskbar entry, nothing extra to download. Rejected: Electron (about 100 MB more and a second runtime) and a native Windows program (a second code base that can't be tested here). If no such browser exists, the page opens in the default browser.

## Part 1: the phone

### Speed

- No live blur (`backdrop-filter`) and no large `filter: blur` anywhere. The photo is blurred **once** when it is chosen or its blur is changed, and stored; cards are translucent tints with a light top edge over it.
- Page changes animate only `transform` and `opacity`, at most 260 ms. The browser's whole-page view transitions are removed. The one exception is going Home (below): a canvas and a stepped `clip-path`, at most 700 ms, kept only if it passes the smoothness check.
- Pages open at once with what is already known and fill in; no page waits for the laptop before it appears.
- Lists stay light: app icons keep loading on demand, and off-screen rows are skipped (`content-visibility`).
- **Measured, not assumed:** a script opens and scrolls Home, Apps and Tasks in Chromium at 6x CPU slowdown, before and after, and records dropped frames and slowest frame. The after must be clearly better, and the owner's phone has the last word.

### Home and the Home button

- Home, top to bottom: now playing (hidden when nothing plays), the 12 sections in three columns, Quick actions. The Stats card shows the hottest temperature, Clipboard its badge.
- The dock and **Settings → Dock** are removed; a saved dock choice is ignored.
- On every other page a **pixel house** (drawn from small cubes, in the theme's main colour) rests at the **bottom centre**, above Android's buttons, over a short fade so the list behind it stays quiet. It shrinks when the page scrolls down and grows back when it scrolls up. Its press area is always at least 64 x 64 px.
- **Going Home:** press the house or pull it up. The page breaks into lit cubes that start **at the house** and spread in a circle, with the real Home behind them. Letting go of a short pull puts the page back.
- **Android's Back goes Home from every page**, with the same cubes. First it finishes what is open: a sheet, the keyboard, full-screen Screen view, adding to Quick actions, re-pairing (back to Settings). On Home it leaves the app, as today.
- Reduced motion: Home simply appears. A second press during the animation does nothing. The owner chose this look from a mock-up: https://claude.ai/artifact/86iZ2WE2cvNMh55vLqX8Hk
- The house never covers content (pages end above it), hides while the keyboard is open, and sits above the system buttons. On the Touchpad it moves to the page's top bar, so a finger can't hit it while moving the mouse. In full-screen Screen view it hides with the other controls.
- Reduced motion: it simply appears, and pages change without movement.

### Apps and Quick actions

- A tall search field that stays at the top: search icon, dark 18 px text on white in every theme, a clear button, "Search your apps".
- Rows instead of a grid: icon, name with the matched letters underlined, and a visible **+** (or ✓).
- Matching ignores case, accents, spaces and Arabic letter variants (أ إ آ ا, ى ي, ة ه, vowel marks), finds initials ("vsc" → Visual Studio Code) and forgives one typo in words of four letters or more. Order: name starts with it, a word starts with it, initials, contains it, near match. Enter on the keyboard opens the first result.
- **+ on Home** opens the same page titled "Add to Quick actions", where tapping an app **adds** it; nothing opens on the laptop. A "Done" button returns Home. Tapping again removes it. Still at most 8, and the reorder mode stays.
- The hidden long press goes.

### Slides (was Remote)

Next (top), Previous, Black screen. The timer, Start show, Start in browser and End show are removed, with their code. The page keeps the phone awake.

### Touchpad

- The first movement is sent at once, then at most once per screen frame; the laptop applies it at once when idle instead of waiting another 16 ms.
- Movements use a short text line to the Windows helper instead of a JSON object per move.
- While Touchpad or Screen is open, Android's low-latency Wi-Fi mode is on; it is released on leaving, in the background and on disconnect.
- A hidden test line in Settings → About shows the round-trip time, so "laggy" becomes a number we can compare.
- Held-button safety is unchanged.

### The rest

- Every page gets the look; features stay as they are. Alerts, Start with Windows and the CPU temperature guide go into Settings and Stats in this look.
- **History** opens from Stats ("Last 24 hours"), not as a 13th card. This replaces the "13 Home cards" of the Phase 5 plan.

## Part 2: the laptop

### Starting and closing

- `Start Dashy` shows no black window. It opens the Dashy window; starting it again brings the same window up. With Windows it starts silently.
- An icon beside the clock: click opens the window; right-click offers Open, Pair a phone, Quit. Closing the window leaves Dashy running, and the first time it says so.
- **Quit** ends everything Dashy started and releases held buttons.
- If Dashy can't start, a normal Windows message says why in plain words. Everything the black window used to print goes to `dashy.log` (at most 1 MB plus one older file; never the pairing code or address). `Diagnose.bat` stays and shows it.

### The window

- **Overview:** phone connected or not, processor, graphics and battery, processor temperature for 24 hours, what's playing.
- **Phones:** how many are connected, the QR code (hidden until "Show code"), the paste-code, and "Disconnect all phones and make a new code" with a confirmation. Dashy uses one code for all phones, so single phones can't be removed.
- **Files:** received files with Open, Show in folder.
- **Settings:** Start with Windows, alerts and limits, browser for YouTube, open the log, version.
- First run, or no phone yet: it opens on Phones with the code showing, and moves to Overview when a phone connects.
- Same clear glass look, in light and dark, readable at 900×600 and up, full keyboard use.

### Safety

- Served on 127.0.0.1 only. A new random key on every start; without it no data and no action. The `Host` and `Origin` of each request are checked, so a website open in the laptop's browser can't read the code or press buttons. This also closes the gap in today's pairing page, which checks neither.
- File actions accept only files Dashy received, by id, never a path. Programs and scripts are shown in their folder, not opened.

## Order

1. **v0.11.0-beta.1:** alerts, history, the guide, all of Part 1.
2. **v0.12.0-beta.1:** Part 2.
3. The home-screen widget, then Wake the laptop.

The owner is asked before each is published.

## Checks

The usual suites, layout check at 360×740 on every page with large text, before/after frame numbers, screenshots looked at in each theme and with a photo, and a hand checklist for the owner. Can only be proven on his devices: smoothness, touchpad feel, the icon beside the clock, the hidden console, and antivirus reactions to it.

## Left to the builder

Exact tints and curves, file layout, the wording of small labels, how the Windows icon helper talks to the agent.
