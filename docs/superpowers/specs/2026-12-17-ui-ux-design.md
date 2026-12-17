# UI/UX Design Plan: Laptop Dashboard

Palette preview: `docs/palettes.png`. Supersedes the colors in the Phase 1 UI; the rest of the product design is unchanged.

## Subject and job
A phone app for one person who sits near their Windows laptop (Intel CPU, NVIDIA GPU). Two jobs, in this order:
1. Glance: "is my laptop OK right now?" (under 2 seconds, one-handed).
2. Act: change volume, skip a track, reset the graphics driver (under 3 taps).

The design vernacular is an instrument cluster: gauges, traces and faders. Not a SaaS admin panel.

## Color (recommended: A, Electric Signal)
The old all-yellow scheme made CPU and GPU look identical. Two data series need two hues, so the plan adds one.

| Role | Hex | Use |
|---|---|---|
| Ink | `#07080D` | Background. Slightly blue black so yellow glows. |
| Track | `#171A26` | Empty gauge rings, bar troughs |
| Yellow | `#FFD60A` | CPU, primary accent, focus ring |
| Cyan | `#29E6FF` | GPU, second data series |
| Action blue | `#2340FF` (glow `#5C74FF`) | Every main button |
| Hot | `#FF6A1A` / alert `#FF3355` | Above 80% / above 92%, and failures |
| Text / dim | `#F3F1E6` / `#8E93A3` | Contrast on ink: about 16:1 / 6:1 |

Alternatives, if A is not it: **B Sodium and Magenta** (warmer: amber `#FFB000`, magenta `#FF3D9A`, blue `#1D38F0`, ink `#0B0805`) and **C Volt Violet** (acid `#E4FF3A`, violet `#9B7BFF`, indigo `#3A33F5`, ink `#0A0714`). My ranking: A (reads fastest), B (most distinct), C (most common look).

Rule: color is never the only signal. Hot states also change the status word and add an icon.

## Type
One family, two widths, bundled in the APK (no web-font request on a home network): **Barlow Condensed** (500/700) for numbers and the status word, **Barlow** (400/600) for labels and body. Condensed numerals fit big readouts on a narrow screen, and tabular figures stop numbers jittering each second. Scale: 44 / 28 / 18 / 15 / 13. Labels are sentence case, not tracked caps.

## Layout concept
Bottom tab bar (thumb reach): Dashboard, Media, Controls, YouTube. Left-aligned text, numbers right-aligned in rows. No grid of identical cards: one hero instrument, then ruled rows.

```
Dashboard                      Media                        Controls
+----------------------+   +----------------------+   +----------------------+
| Laptop      online   |   |  [ album art  ]      |   | Volume    ====o--  62|
|                      |   |  Song title          |   | Brightness ==o----  40|
|     ( (  ) )         |   |  Artist              |   |                      |
|   concentric rings   |   |  ----o------ 1:23    |   | Lock   Sleep         |
|     "Working"        |   |   <<   ||   >>       |   |                      |
|  CPU 62%   GPU 41%   |   |  YouTube: next/seek  |   | [Hold to reset       |
|  ~~~ shared trace ~~~|   |                      |   |   graphics driver]   |
| Memory   11.2 / 16 GB|   |                      |   |                      |
| VRAM      1.3 / 6 GB |   |                      |   |                      |
| Disk     310 / 512 GB|   |                      |   |                      |
| Network  2.1 MB/s    |   |                      |   |                      |
| Top apps   chrome 12%|   |                      |   |                      |
+---[Dash][Media][Ctrl][YT]+---[Dash][Media][Ctrl][YT]+---[Dash][Media][Ctrl][YT]+
```

### The memorable thing
One hero: **concentric rings** (outer yellow CPU, inner cyan GPU) with a plain-language status word in the middle: *Cool*, *Working*, *Running hot*. It answers "is it OK?" before any number is read. Everything below it stays quiet: thin ruled rows, no boxes, one bar style.

### Interactions
- Pairing: opens straight to the camera (scan first). "Paste a code instead" is a text link. Remembered after the first pairing.
- Sliders (volume, brightness) are large faders with a 48 dp thumb and light haptic ticks. They send while dragging, throttled to 10 per second.
- **Reset graphics driver** is hold-to-confirm (hold 1 second, ring fills). It replaces a dialog and prevents accidental screen flicker.
- Button feedback: press scales to 97% with a haptic; the result appears inline ("Volume set to 62").
- One motion moment: on first load the rings sweep to their values once. Numbers update without animation. Honors reduced-motion.

### States and copy
- Connecting: rings drawn empty with "Connecting to your laptop".
- Offline: "Can't reach your laptop. Make sure it's awake and on the same Wi‑Fi." + **Try again** (blue).
- No GPU data: "NVIDIA GPU not found" (ring omitted, CPU ring grows).
- No CPU temperature: "Temperature unavailable" + link "How to turn on temperatures" (LibreHardwareMonitor steps).
- Command failed: "Couldn't change brightness. This screen may not support it."

### Accessibility
Contrast at least 4.5:1 for all text; touch targets at least 48 dp; visible yellow focus ring; status via word + icon + color; layouts survive 130% system font size; gauges have text equivalents.

## Review against the brief (what changed from my first draft)
- Dropped tracked ALL-CAPS labels and the mono-label look: they read as template chrome.
- Dropped the identical rounded-card grid; replaced with one hero plus ruled rows.
- Added the second hue (cyan) because yellow-on-black alone cannot separate CPU from GPU.
- Replaced confirm dialogs with hold-to-confirm; one load animation instead of per-section entrances.
- Kept the user's yellow, black and dark neon blue core; only the support colors are new.

## Implementation order (applies to Phase 1 UI rework, then Phase 2 screens)
1. Tokens (CSS variables) and bundled fonts (`@fontsource/barlow`, `@fontsource/barlow-condensed`).
2. Hero rings component with status word (`statusOf(stats)`: unit-tested thresholds) and shared two-series trace.
3. Ruled-row list, offline/empty states, bottom tab bar.
4. Faders and hold-to-confirm button, built alongside the Phase 2 controls.

## More theme options (same layout, only tokens change): `docs/palettes-more.png`
| Theme | Ink | CPU | GPU | Action | Hot / alert |
|---|---|---|---|---|---|
| D Mint Matrix | `#04100C` | `#2DFFB2` | `#4DB8FF` | `#1D3BFF` | `#FF8A3D` / `#FF4466` |
| E Ultraviolet | `#0A0612` | `#B388FF` | `#3DF2E0` | `#2B4DFF` | `#FF9A3D` / `#FF4D7A` |
| F Ice and Rose | `#060A12` | `#7CE7FF` | `#FF6FA5` | `#2D4BFF` | `#FFB020` / `#FF4455` |
| G Daylight (light) | `#F4F6FA` | `#E08A00` | `#0891A6` | `#2340FF` | `#E5540B` / `#D61F45` |

Implementation note: colors live in CSS variables, so the app can ship several themes and add a theme picker later with no layout change. Daylight drops the glows and uses darker accents for contrast on white.
