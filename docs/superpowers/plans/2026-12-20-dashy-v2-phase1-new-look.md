# Dashy v2 Phase 1: New Look — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the phone app's shell around one page per section with a glass-card Home launcher, a dock, theme or custom-photo backgrounds, correct Android insets, one layout system, motion, and lists that never drag the page, with no change to what each existing section does.

**Architecture:** Angular router with hash URLs and lazily loaded standalone pages; one `Session` service owns the single `Connection`, the pairing and the toast, so pages come and go without touching the socket. Shared visual rules live in `styles.scss`; small pure helpers (dock prefs, accents, back action, nav direction) carry the logic and the tests. Capacitor 9's built-in SystemBars plugin supplies the real system-bar sizes as CSS variables.

**Tech Stack:** Angular 22 (standalone, signals, zoneless), Capacitor 9 (`@capacitor/core` SystemBars, new `@capacitor/app`, new `@capacitor/haptics`), vitest via `ng test`, Playwright (preinstalled) for the layout check, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-20-dashy-v2-design.md` (Phase 1 section, plus Decisions). Approved mockup: `docs/superpowers/specs/2026-12-20-dashy-v2-home-mockup.html`, option A for Home, option C for the background sheet.

## Global Constraints

- No behaviour change inside the existing sections (Player, YouTube, Clipboard, Controls, Stats): only where they live, their spacing and their motion.
- Routes: `/home` (default), `/stats`, `/media`, `/youtube`, `/clipboard`, `/controls`, `/settings`; unpaired, every route goes to `/pair`. Hash URLs (`#/home`), because the Capacitor WebView serves files, not routes.
- Spacing scale 4, 8, 12, 16, 24, 32 px. Page side margin 16, card padding 16, gap between cards 12, between grid cards 10.
- Every tappable element is at least 48 × 48 px.
- One primary (filled) button per screen; everything else ghost.
- Motion: presses and toggles ≤ 300 ms, page changes ≤ 400 ms; press scale 0.96, cards 0.93 with icon 1.12, spring back ~180 ms; toggles ~200 ms. All motion off under `prefers-reduced-motion: reduce`.
- Dock: Home + 4 sections, default `media, youtube, clipboard, controls`, chosen in Settings.
- Custom photo: long side ≤ 1600 px, JPEG, stored in IndexedDB. Blur slider 8–40 px (default 24), Darken slider 0–60 % (default 30). With a photo, text uses the light (dark-theme) colours.
- Home shows cards only for sections that exist now; Quick Actions shows one "Add apps (coming soon)" placeholder until Phase 3. Quick Actions edit mode (wiggle, ✕, drag to reorder) moves to Phase 3, where there are apps to edit; building it now would edit an empty row.
- Android Back: closes an open sheet first; on `/home` exits the app; otherwise goes back one page.
- Copy follows the app's existing voice: plain sentences, no jargon, errors say what to do.
- App tests: `cd app && npx ng test --watch=false`. Build: `cd app && npx ng build` (component style budget: warn 8 kB, error 12 kB per component).
- Commit after every task, on branch `claude/affectionate-hopper-7s40sv`, messages ending with the session's attribution lines.

## Review Focus

1. **Content hidden under the dock** at the end of long pages (Stats with top apps, Controls, Settings) on a phone with a 48 px gesture bar: the last element must sit fully above the dock. Pinned by the layout check in Task 11.
2. **Moving between pages must not reconnect or lose history:** the socket, the 60 s graph history and the clipboard list survive any navigation. Pinned in Task 2 (`Session` keeps one `Connection`, `connect` called once).
3. **A saved pairing that is missing or broken** must land on the pair screen, never a blank page or a page that throws. Pinned in Task 3 (guard tests).
4. **Android Back while a sheet is open** closes the sheet, and doesn't leave the page or exit. Pinned in Task 8 (`backAction`).
5. **A photo the phone can't decode or a huge photo** (HEIC on an older WebView, a 12 MP JPEG, a PNG with transparency) either becomes a ≤ 1600 px JPEG or shows "Couldn't read that picture. Try a JPEG or PNG." without changing the current background. Pinned in Task 9.

## Status (paused 2026-12-20)

- **Tasks 1–10:** done, each reviewed and fixed until clean.
- **Task 11 (phone layout check):** script and fixes committed; `npm run check:layout` passed at 360 × 780. The last change (Media title clamps to one line on screens ≤ 820 px tall, plus a long-title check) passed the unit tests but **has not been re-run through `npm run check:layout` or task-reviewed yet**. Resume here: build, run the layout check, then review Task 11 as a whole (`git diff 8e34daa..HEAD`).
- **Task 12 (checklist, README, test build):** not started.
- **Known limit:** on 360 × 640 phones the Media play buttons need a scroll (`LAYOUT_HEIGHT=640` shows it).
- **Open minor findings** from the task reviews, to triage in the final whole-branch review: Back on a deep-linked first page can't exit the app; a brief storage error at startup turns the photo background off for good; edge fades may look like a dark band inside cards; reduced-motion and rapid-tap leftovers in page transitions; dock blur during page changes (check on the phone); Sand accents used as the fallback on photos.

---

### Task 1: Pre-release test builds

**Files:**
- Modify: `.github/workflows/release.yml`

**Interfaces:**
- Produces: pushing a tag that contains a hyphen (e.g. `v0.5.0-beta.1`) publishes a GitHub **pre-release**; plain tags (`v0.5.0`) publish normal releases as today. Manual runs get the same rule from the `tag` input.

- [x] **Step 1: Mark hyphenated tags as pre-releases**

In the `gh release create` step add `--prerelease` when `$TAG` contains `-` (`PRE=""; case "$TAG" in *-*) PRE="--prerelease";; esac`, then pass `$PRE`). Update the release notes heading to say "Test build (pre-release)" in that case. Leave everything else in the workflow alone.

- [x] **Step 2: Check the workflow still parses**

Run: `python3 -c "import yaml,sys; yaml.safe_load(open('.github/workflows/release.yml'))" && echo ok`
Expected: `ok`

- [x] **Step 3: Commit**

```bash
git add .github/workflows/release.yml
git commit -m "ci: tags with a hyphen publish as pre-releases (test builds keep the release key)"
```

Do **not** push a tag. Tagging publishes a build, and the owner approves each one (Task 12).

---

### Task 2: Session service (one connection, pairing, toast)

**Files:**
- Create: `app/src/app/session.ts`
- Test: `app/src/app/session.spec.ts`

**Interfaces:**
- Consumes: `Connection` (`connection.ts`), `parsePairing` (`pairing.ts`), `Pairing` (`protocol.ts`).
- Produces:
  - `export const CONNECTION = new InjectionToken<Connection>('connection', { providedIn: 'root', factory: () => new Connection() })`
  - `export type Notice = { text: string; bad: boolean }`
  - `@Injectable({ providedIn: 'root' }) export class Session` with:
    - `readonly conn: Connection`
    - `readonly paired: Signal<boolean>`
    - `readonly error: WritableSignal<string>`
    - `readonly notice: Signal<Notice | null>`
    - `say(text: string, bad = false): void` — keeps today's timings: 2800 ms, or 6000 ms for errors
    - `run(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<{ ok: boolean; data?: unknown }>` — failures become `say(message, true)`
    - `pairFromText(text: string): boolean` — invalid text sets `error` to `'That is not a valid pairing code.'`
    - `pairWith(p: Pairing): void` — saves under localStorage key `pairing`, connects
    - `unpair(): void`
  - The constructor restores a saved pairing (same key `pairing`) and connects.

- [x] **Step 1: Write the failing tests**

```ts
// session.spec.ts — provide CONNECTION with a stub { connect: vi.fn(), disconnect: vi.fn(), send: vi.fn(), state: signal('idle') }
it('restores a saved pairing and connects once', ...)            // localStorage 'pairing' = valid JSON → paired() true, connect called 1×
it('treats a broken saved pairing as unpaired', ...)             // 'pairing' = '{oops' → paired() false, connect not called
it('rejects an invalid code with the user-facing message', ...)  // pairFromText('nope') === false, error() === 'That is not a valid pairing code.'
it('pairs from valid text and saves it', ...)                    // pairFromText('{"url":"ws://1.2.3.4:8787","token":"t"}') === true; stored; connect called
it('unpair disconnects and forgets', ...)                        // paired() false, storage key removed, disconnect called
it('run turns a failure into a red toast', ...)                  // send rejects Error('x') → { ok: false }, notice() == { text: 'x', bad: true }
it('error toasts stay 6 s, others 2.8 s', ...)                   // vi.useFakeTimers; advance 2800 → ok toast null; bad toast still set until 6000
```

- [x] **Step 2: Run them to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/session.spec.ts`
Expected: FAIL, `session` module not found.

- [x] **Step 3: Implement `Session` in `app/src/app/session.ts`**

Move the logic as it is from `App` (`submit`, `save`, `start`, `unpair`, `run`, `say`, `toast`) into the service. `App` keeps working for now by injecting `Session` and delegating (Task 3 then removes the old template).

- [x] **Step 4: Run all app tests**

Run: `cd app && npx ng test --watch=false`
Expected: PASS (all existing tests plus the new ones; `app.spec.ts` still passes).

- [x] **Step 5: Commit**

```bash
git add app/src/app/session.ts app/src/app/session.spec.ts app/src/app/app.ts
git commit -m "app: Session service owns the connection, pairing and toast"
```

---

### Task 3: Router, pages and shell

**Files:**
- Create: `app/src/app/app.routes.ts`, `app/src/app/app.routes.spec.ts`
- Create: `app/src/app/sections.ts`
- Create: `app/src/app/page-head.ts`
- Create pages: `app/src/app/pages/pair.page.ts`, `home.page.ts` (temporary: a plain list of links, replaced in Task 7), `stats.page.ts`, `media.page.ts`, `youtube.page.ts`, `clipboard.page.ts`, `controls.page.ts`, `settings.page.ts`
- Modify: `app/src/app/app.ts`, `app/src/app/app.html`, `app/src/app/app.scss`, `app/src/app/app.config.ts`, `app/src/app/app.spec.ts`
- Modify: `app/src/app/youtube-tab.ts`, `app/src/app/clipboard-tab.ts` (take `Session` by injection instead of the `conn` input and the `say` output)

**Interfaces:**
- Consumes: `Session` (Task 2).
- Produces:
  - `export type SectionId = 'stats' | 'media' | 'youtube' | 'clipboard' | 'controls' | 'settings'`
  - `export const SECTIONS: Record<SectionId, { label: string; icon: string; path: string }>`. Labels: Stats, Media, YouTube, Clipboard, Controls, Settings. Icons: reuse the SVG paths from today's `tabs` array and the mockup.
  - `export const HOME_GRID: SectionId[] = ['stats', 'media', 'youtube', 'clipboard', 'controls', 'settings']`
  - `export const routes: Routes`, `export const pairedGuard: CanMatchFn`, `export const unpairedGuard: CanMatchFn` (unpaired → `/pair`, paired → `/home`)
  - `app-page-head` with `section = input.required<SectionId>()`: a 48 × 48 back button (`aria-label="Back to Home"`, navigates to `/home`) and the section title as `h1`
  - `app.config.ts`: `provideRouter(routes, withHashLocation(), withViewTransitions({ skipInitialTransition: true }))` (Task 10 adds the transition callback)

- [x] **Step 1: Write the failing route tests**

```ts
// app.routes.spec.ts — RouterTestingHarness with a stub Session { paired: signal(x) }
it('sends an unpaired visitor from /stats to /pair', ...)   // navigateByUrl('/stats') → router.url === '/pair'
it('sends a paired visitor from /pair to /home', ...)
it('opens /home by default when paired', ...)               // '' → '/home'
it('sends unknown paths to /home', ...)                     // '/nope' → '/home'
it('lazy-loads each section page', ...)                     // for each HOME_GRID id: navigate to SECTIONS[id].path, the page's app-page-head h1 shows SECTIONS[id].label
```

- [x] **Step 2: Run them to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/app.routes.spec.ts`
Expected: FAIL, `app.routes` module not found.

- [x] **Step 3: Build the routes, pages and shell**

- Pages are moves, not rewrites: Stats gets today's `@case ('dash')` markup and the Boost logic; Controls gets volume, brightness, power and graphics with their logic; Settings gets Appearance (theme chips, as today until Task 9) and "Unpair this laptop" (moved off the dashboard). Media, YouTube and Clipboard wrap the existing components.
- The pair page takes today's `!paired()` markup, scan and paste; on success it navigates to `/home`.
- `App` template: header (title, battery, Online pill, as today), the offline notice and the toast (from `Session`), `<router-outlet />`. The old `<nav class="tabs">` stays until Task 6 replaces it with the dock; its buttons become `routerLink`s to `/home`, `/media`, `/youtube`, `/clipboard`, `/controls`.
- `app.spec.ts`: keep the two existing behaviours (pairing screen shows "Dashy"; invalid code shows "not a valid"), now via the router and `/pair`.

- [x] **Step 4: Run all app tests and the build**

Run: `cd app && npx ng test --watch=false && npx ng build`
Expected: tests PASS; build succeeds with no budget errors.

- [x] **Step 5: Commit**

```bash
git add app/src
git commit -m "app: one page per section with the Angular router (hash URLs), pair screen and shell"
```

---

### Task 4: Android system bars

**Files:**
- Modify: `app/capacitor.config.ts`
- Create: `app/src/app/system-bars.ts`, `app/src/app/system-bars.spec.ts`
- Modify: `app/src/styles.scss`, `app/src/app/app.scss`, `app/src/app/player.ts`, `app/src/app/themes.ts`

**Interfaces:**
- Produces:
  - Capacitor config `plugins: { SystemBars: { insetsHandling: 'css' } }`: Capacitor then writes `--safe-area-inset-top|right|bottom|left` on `<html>` (0 when it pads the WebView natively on older WebViews).
  - In `styles.scss` `:root`: `--sat: max(env(safe-area-inset-top), var(--safe-area-inset-top, 0px))`, and the same for `--sab`, `--sal`, `--sar`. Every current `env(safe-area-inset-*)` use (`.tabs`, `.toast`, `.top`, `.page`, `.pair`, the Player height) uses these variables instead.
  - `export async function setBarStyle(lightBackground: boolean, plugin = SystemBars, native = Capacitor.isNativePlatform()): Promise<void>`: `SystemBarsStyle.Light` (dark icons) on light backgrounds, `SystemBarsStyle.Dark` otherwise; does nothing off-device.
  - `applyTheme` calls `setBarStyle(THEMES[id].vars['color-scheme'] === 'light')`.

- [x] **Step 1: Write the failing tests**

```ts
it('asks for dark icons on a light background', ...)  // setBarStyle(true, fake, true) → fake.setStyle called with { style: SystemBarsStyle.Light }
it('asks for light icons on a dark background', ...)  // → { style: SystemBarsStyle.Dark }
it('does nothing in a browser', ...)                  // native=false → setStyle not called
```

- [x] **Step 2: Run them to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/system-bars.spec.ts`
Expected: FAIL, module not found.

- [x] **Step 3: Implement `setBarStyle`, the config and the CSS variables**

- [x] **Step 4: Run tests and confirm no `env(safe-area` remains outside `:root`**

Run: `cd app && npx ng test --watch=false && grep -rn "env(safe-area" src | grep -v "styles.scss"`
Expected: tests PASS; grep prints nothing.

- [x] **Step 5: Commit**

```bash
git add app/capacitor.config.ts app/src
git commit -m "app: real Android system-bar sizes (Capacitor SystemBars css insets) and matching status bar icons"
```

---

### Task 5: Layout system and scroll areas

**Files:**
- Modify: `app/src/styles.scss`, `app/src/app/app.scss`, `app/src/app/clipboard-tab.ts`, `app/src/app/youtube-tab.ts`, `app/src/app/player.ts`, `app/src/app/pages/*.page.ts`
- Create: `app/src/app/scroll-fade.ts`, `app/src/app/scroll-fade.spec.ts`

**Interfaces:**
- Produces:
  - Tokens in `:root`: `--page-x: 16px; --card-pad: 16px; --gap: 12px; --grid-gap: 10px; --tap: 48px`.
  - The `.glass` class is the only glass recipe. The copies in `clipboard-tab.ts` (`.send`, `.item`) and `youtube-tab.ts` (`.account` and others) use `class="glass"` instead. This also keeps component styles under budget.
  - `.scroll-area`: `max-height: var(--scroll-max, 52dvh); overflow-y: auto; overscroll-behavior: contain;`, with a soft mask fade at an edge only while there's more to scroll that way (classes `fade-top` / `fade-bottom`).
  - Directive `[appScrollFade]` (selector `.scroll-area`, standalone) toggles `fade-top` when `scrollTop > 2` and `fade-bottom` when `scrollTop + clientHeight < scrollHeight - 2`; updates on `scroll` and on size changes (ResizeObserver).
  - `html, body { overscroll-behavior-y: none; }`
  - `html.sheet-open body { overflow: hidden; }` (used by Task 8)
- Applies to: top apps (Stats), clipboard history, YouTube results, Up next and playlist (the playlist `ol` already has contain; convert it to `.scroll-area`).
- 48 px fixes: clipboard and Up next `✕` buttons (36 → 48), `.small` buttons (42/44 → 48), Player chips (36 → 48), YouTube `.pill` buttons. "Mute laptop" fills its row.

- [x] **Step 1: Write the failing directive tests**

```ts
it('fades only the bottom at the top of a long list', ...)  // scrollHeight 600, clientHeight 200, scrollTop 0 → has fade-bottom, not fade-top
it('fades both edges in the middle', ...)                   // scrollTop 200 → both
it('fades only the top at the end', ...)                    // scrollTop 400 → fade-top only
it('fades nothing when everything fits', ...)               // scrollHeight 200 → neither
```

- [x] **Step 2: Run them to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/scroll-fade.spec.ts`
Expected: FAIL, module not found.

- [x] **Step 3: Implement the directive, tokens and fixes listed above**

- [x] **Step 4: Run tests and the build**

Run: `cd app && npx ng test --watch=false && npx ng build`
Expected: PASS; no component over 8 kB of styles.

- [x] **Step 5: Commit**

```bash
git add app/src
git commit -m "app: one layout system (spacing tokens, 48 px targets, shared glass) and scroll areas that never move the page"
```

---

### Task 6: Dock

**Files:**
- Create: `app/src/app/dock-prefs.ts`, `app/src/app/dock-prefs.spec.ts`, `app/src/app/dock.ts`, `app/src/app/dock.spec.ts`
- Modify: `app/src/app/app.html` (replace `<nav class="tabs">` with `<app-dock />`), `app/src/styles.scss` (remove `.tabs` rules, add dock rules)

**Interfaces:**
- Consumes: `SectionId`, `SECTIONS` (Task 3).
- Produces:
  - `export const DOCK_DEFAULT: SectionId[] = ['media', 'youtube', 'clipboard', 'controls']`
  - `export function loadDock(storage: Storage = localStorage): SectionId[]`: key `dock-v1`; returns the saved list only if it has exactly 4 distinct valid ids that aren't `settings`; otherwise `DOCK_DEFAULT`
  - `export function saveDock(ids: SectionId[], storage: Storage = localStorage): boolean`: false, and nothing written, if the list is invalid
  - `app-dock` (standalone): Home + the 4 sections as `routerLink`s; the active slot is the one whose path starts the current URL (Home for `/home`, none for `/settings` or `/stats`); a highlight pill moves with `transform: translateX(calc(var(--i) * 100%))` over 400 ms; `aria-current="page"` on the active slot. Sits at `bottom: calc(var(--s3) + var(--sab))`. Publishes its height as `--dock-h` on `<html>` (ResizeObserver) so pages can pad by `calc(var(--dock-h) + var(--sab) + var(--s5))`.

- [x] **Step 1: Write the failing tests**

```ts
// dock-prefs.spec.ts
it('defaults to media, youtube, clipboard, controls', ...)
it('keeps a valid saved choice', ...)          // ['stats','media','clipboard','controls'] round-trips
it('rejects duplicates, unknown ids, settings and wrong lengths', ...) // each → DOCK_DEFAULT on load; saveDock returns false
// dock.spec.ts
it('shows Home plus the four chosen sections', ...)    // 5 links, labels Home/Media/YouTube/Clipboard/Controls
it('marks the current section and moves the pill', ...) // at /youtube: that link has aria-current="page"; pill --i === 2
it('marks nothing for pages outside the dock', ...)    // at /settings: no aria-current
```

- [x] **Step 2: Run them to verify they fail**

Run: `cd app && npx ng test --watch=false --include "src/app/dock*.spec.ts"`
Expected: FAIL, modules not found.

- [x] **Step 3: Implement the prefs and the dock, and pad pages by `--dock-h`**

- [x] **Step 4: Run all tests**

Run: `cd app && npx ng test --watch=false`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add app/src
git commit -m "app: dock with Home and four chosen sections, sliding highlight, always above Android's bar"
```

---

### Task 7: Home launcher

**Files:**
- Modify: `app/src/app/pages/home.page.ts` (replace the temporary link list)
- Create: `app/src/app/home-util.ts`, `app/src/app/home-util.spec.ts`, `app/src/app/pages/home.page.spec.ts`
- Create: `app/src/app/skeleton.ts`

**Interfaces:**
- Consumes: `Session` (Task 2), `SECTIONS`, `HOME_GRID` (Task 3).
- Produces:
  - `export function unseenClips(clips: { id: number; from: 'laptop' | 'phone' }[], lastSeenId: number): number`: counts laptop items newer than `lastSeenId`
  - localStorage key `clip-seen-v1`: the newest clip id, written when the Clipboard page opens
  - `app-skeleton` with `rows = input(3)`: shimmering placeholder rows; no shimmer under reduced motion
- Layout follows mockup A, top to bottom:
  1. Stats strip: one glass card, three columns (CPU %, GPU %, temperature °), each with a 4 px meter; tapping it opens `/stats`. Shows `app-skeleton` until the first stats arrive. GPU shows "—" when there's no NVIDIA GPU; temperature uses the GPU temperature when the CPU temperature is null, labelled "GPU temp".
  2. "Quick actions": one dashed glass tile "Add apps (coming soon)", not a button (`aria-disabled="true"`, not focusable).
  3. "Everything": `HOME_GRID` as square glass cards, 4 columns, 10 px gaps; icon in the accent colour, label below; Clipboard shows a badge with `unseenClips(...)` when > 0.

- [x] **Step 1: Write the failing tests**

```ts
// home-util.spec.ts
it('counts only laptop clips newer than the last seen', ...) // [{id:5,from:'laptop'},{id:4,from:'phone'},{id:3,from:'laptop'}], seen 3 → 1
it('counts nothing when all are seen', ...)
// home.page.spec.ts — stub Session with stats signal
it('shows one card per section in grid order', ...)          // labels === HOME_GRID.map(id => SECTIONS[id].label)
it('shows a skeleton until stats arrive, then the numbers', ...) // stats null → app-skeleton; set {cpu:{load:34},gpu:{load:52,temp:61},...} → '34%', '52%', '61°'
it('shows — for GPU when there is none', ...)
it('shows the clipboard badge only when there is something new', ...)
it('shows the coming-soon placeholder, not a button', ...)   // no <button> inside the Quick actions block
```

- [x] **Step 2: Run them to verify they fail**

Run: `cd app && npx ng test --watch=false --include "src/app/**/home*.spec.ts"`
Expected: FAIL.

- [x] **Step 3: Implement the Home page, `unseenClips` and `app-skeleton`; mark clips seen on opening Clipboard**

- [x] **Step 4: Run all tests**

Run: `cd app && npx ng test --watch=false`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add app/src
git commit -m "app: Home launcher with stats strip, Quick Actions placeholder and glass section cards"
```

---

### Task 8: Bottom sheet and Android Back

**Files:**
- Create: `app/src/app/sheet.ts`, `app/src/app/sheet.spec.ts`, `app/src/app/back.ts`, `app/src/app/back.spec.ts`
- Modify: `app/package.json` (add `@capacitor/app@^9`), `app/src/app/app.ts` (install the back handler)

**Interfaces:**
- Produces:
  - `@Injectable({ providedIn: 'root' }) export class Sheets` with `readonly openCount: Signal<number>`, `register(close: () => void): () => void` (returns an unregister function) and `closeTop(): boolean`; while `openCount() > 0`, `<html>` has the class `sheet-open`
  - `app-sheet` with `open = model(false)` and `title = input.required<string>()`: slides up from the bottom (≤ 300 ms), dimmed backdrop (tap to close), grab handle, `role="dialog"`, `aria-modal="true"`, Escape closes, focus moves into the sheet and back to the opener when it closes, bottom padding includes `var(--sab)`
  - `export type BackAction = 'close-sheet' | 'exit' | 'back'`
  - `export function backAction(url: string, sheetOpen: boolean): BackAction`
  - `export function installBackButton(router: Router, sheets: Sheets, app = App): void`: on Capacitor's `backButton` event runs `sheets.closeTop()`, `app.exitApp()` or `history.back()`

- [x] **Step 1: Write the failing tests**

```ts
// back.spec.ts
it('closes an open sheet before anything else', ...) // backAction('/home', true) === 'close-sheet'; backAction('/stats', true) === 'close-sheet'
it('exits from Home', ...)                           // backAction('/home', false) === 'exit'
it('exits from the pair screen', ...)                // backAction('/pair', false) === 'exit'
it('goes back one page elsewhere', ...)              // backAction('/youtube', false) === 'back'
// sheet.spec.ts
it('locks the page while open and unlocks on close', ...) // open → html.sheet-open; close → removed
it('closeTop closes the most recently opened sheet', ...)
it('closes on Escape and on backdrop tap', ...)
```

- [x] **Step 2: Run them to verify they fail**

Run: `cd app && npx ng test --watch=false --include "src/app/{sheet,back}.spec.ts"`
Expected: FAIL.

- [x] **Step 3: Install `@capacitor/app`, implement `Sheets`, `app-sheet`, `backAction`, `installBackButton`**

Run: `cd app && npm install @capacitor/app@^9`

- [x] **Step 4: Run all tests**

Run: `cd app && npx ng test --watch=false`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add app/package.json app/package-lock.json app/src
git commit -m "app: bottom sheet that locks the page behind it, and Android Back (sheet, page, exit)"
```

---

### Task 9: Backgrounds and custom photo

**Files:**
- Create: `app/src/app/bg-prefs.ts`, `app/src/app/photo-store.ts`, `app/src/app/photo.ts`, `app/src/app/accent.ts`, `app/src/app/backdrop.ts`
- Tests: `app/src/app/bg-prefs.spec.ts`, `app/src/app/photo.spec.ts`, `app/src/app/accent.spec.ts`
- Modify: `app/src/app/themes.ts` (export `DARK`; add `applyPhotoTheme`), `app/src/app/pages/settings.page.ts` (Appearance opens the Background sheet; dock picker), `app/src/app/app.html` (`<app-backdrop />`), `app/src/styles.scss` (`--glass-blur` used by `.glass` and the dock)

**Interfaces:**
- Consumes: `app-sheet` (Task 8), `fitWithin` (`cliputil.ts`), `setBarStyle` (Task 4), `loadDock`/`saveDock` (Task 6), `THEMES`/`applyTheme` (`themes.ts`).
- Produces:
  - `export type BgPrefs = { photo: boolean; blur: number; darken: number; photoAccents: boolean }`; `BG_DEFAULT = { photo: false, blur: 24, darken: 30, photoAccents: true }`; `loadBg(storage = localStorage): BgPrefs` (key `bg-v1`; clamps blur to 8–40 and darken to 0–60; anything unreadable → `BG_DEFAULT`); `saveBg(p: BgPrefs, storage = localStorage): void`
  - `export interface PhotoStore { get(): Promise<Blob | null>; put(b: Blob): Promise<void>; clear(): Promise<void> }`; `idbPhotoStore(): PhotoStore` (database `dashy`, store `bg`, key `photo`); `memoryPhotoStore(): PhotoStore` for tests
  - `export async function resizePhoto(file: Blob, max = 1600): Promise<Blob>`: JPEG at quality 0.85, long side ≤ `max`, never enlarged, transparent areas filled with black. Throws `Error("Couldn't read that picture. Try a JPEG or PNG.")` when the image can't be decoded.
  - `export function pickAccents(px: Uint8ClampedArray): { mint: string; sky: string } | null` and `export function contrast(a: string, b: string): number` (WCAG ratio for `#rrggbb` colours)
  - `export function applyPhotoTheme(accents: { mint: string; sky: string } | null, base: ThemeId): void`: applies `DARK` text and glass values, takes the accents from `accents`, or from `THEMES[base]` when `accents` is null; calls `setBarStyle(false)`
  - `app-backdrop`: when `photo` is on, a fixed full-screen `<img>` (object URL from the store, `object-fit: cover`) under a black overlay at `darken` %; sets `--glass-blur: {blur}px` on `<html>`. When `photo` is off it renders nothing, and the theme wash from `styles.scss` shows as today.
- Algorithm for `pickAccents` (the tests don't fix it, so it's written here): sample every pixel; skip pixels with HSL saturation < 0.35 or lightness outside 0.2–0.85; put them in 12 hue bins of 30°, each bin's weight = count × average saturation. Take the heaviest bin, then the heaviest bin at least 60° away from it; each colour is its bin's average RGB. Lighten each in HSL steps of 0.05 (at most 6) until `contrast(colour, '#141414') >= 4.5`. Return null if fewer than 2 bins qualify or contrast can't be reached.
- Settings → Appearance: "Background" opens `app-sheet` (title "Background") as in mockup C. A row of 5 tiles: the 4 themes and the photo (or "+" when there's none). Below: "Blur behind cards" slider (always), "Darken photo (keeps text readable)" slider and a "Use colours from my photo" switch (photo only), "Remove photo" (photo only). Picking a theme tile turns `photo` off. Picking "+" opens the file input (`accept="image/*"`), resizes, stores, turns `photo` on. On error, toast the message and leave the current background unchanged.
- Settings → Dock: "Choose 4 sections for the dock": every `SectionId` except `settings` as a switch; picking a fifth is refused with the toast "The dock holds 4. Turn one off first."; saved with `saveDock`.

- [x] **Step 1: Write the failing tests**

```ts
// bg-prefs.spec.ts
it('defaults to theme background, blur 24, darken 30, photo colours on', ...)
it('clamps blur to 8–40 and darken to 0–60', ...)  // saved {blur: 99, darken: -5} → loads 40, 0
it('falls back to defaults on garbage', ...)       // 'bg-v1' = 'x' → BG_DEFAULT
// photo.spec.ts — stub createImageBitmap and canvas toBlob
it('shrinks a 4000×3000 photo to 1600×1200 JPEG', ...)
it('never enlarges a small photo', ...)            // 800×600 stays 800×600
it('explains an unreadable picture', ...)          // createImageBitmap rejects → message "Couldn't read that picture. Try a JPEG or PNG."
// accent.spec.ts
it('finds the two main colours of a sunset photo', ...) // half #ff8a3d, half #3d6bff pixels → mint hue ≈ orange, sky hue ≈ blue
it('makes accents readable on dark glass', ...)     // every returned colour: contrast(c, '#141414') >= 4.5
it('gives up on a grey photo', ...)                 // all #808080 → null
it('computes WCAG contrast', ...)                   // contrast('#ffffff', '#000000') ≈ 21; contrast('#777777', '#777777') === 1
```

- [x] **Step 2: Run them to verify they fail**

Run: `cd app && npx ng test --watch=false --include "src/app/{bg-prefs,photo,accent}.spec.ts"`
Expected: FAIL.

- [x] **Step 3: Implement the modules, the backdrop, `applyPhotoTheme` and the Settings sheets**

- [x] **Step 4: Run all tests and the build**

Run: `cd app && npx ng test --watch=false && npx ng build`
Expected: PASS; no budget errors.

- [x] **Step 5: Commit**

```bash
git add app/src
git commit -m "app: background sheet with themes and a custom photo (blur, darken, colours from the photo), dock picker"
```

---

### Task 10: Motion

**Files:**
- Create: `app/src/app/motion.ts`, `app/src/app/motion.spec.ts`, `app/src/app/haptics.ts`
- Modify: `app/package.json` (add `@capacitor/haptics@^9`), `app/src/app/app.config.ts`, `app/src/styles.scss`, `app/src/app/hold-button.ts`, `app/src/app/player.ts`, `app/src/app/pages/home.page.ts`, `app/src/app/page-head.ts`, `app/src/app/dock.ts`, `app/src/app/clipboard-tab.ts`, `app/src/app/youtube-tab.ts`

**Interfaces:**
- Consumes: `withViewTransitions` (Task 3), `SectionId` (Task 3), dock order (Task 6).
- Produces:
  - `export function reducedMotion(mq = matchMedia): boolean`
  - `export function navDirection(from: number, to: number): 'fwd' | 'back' | 'none'`: the dock order, Home = 0
  - `@Injectable({ providedIn: 'root' }) export class Zoom { readonly from: WritableSignal<SectionId | null> }`: set by a Home card tap, cleared by a dock tap
  - `export function zoomName(id: SectionId, from: SectionId | null): string | null`: `'zoom'` when they match, else null. Bound as `[style.view-transition-name]` on the Home card and the `app-page-head` of that section.
  - `export function onTransition(info: ViewTransitionInfo, reduce = reducedMotion()): void`: skips the transition under reduced motion; after it finishes on `/home`, clears `Zoom.from`
  - `export function tick(native = Capacitor.isNativePlatform()): void`: Capacitor Haptics `impact({ style: ImpactStyle.Light })` on the phone, `navigator.vibrate?.(10)` elsewhere
- CSS in `styles.scss`:
  - Press: `.btn:active` scale 0.96; Home cards `:active` scale 0.93 with the icon at 1.12; release springs back with `transition: transform 180ms cubic-bezier(.34,1.56,.64,1)`.
  - Toggles (`[aria-pressed]`, shuffle/repeat `.on`): colour and icon scale ease over 200 ms.
  - Page change: `::view-transition-old(root)` / `::view-transition-new(root)` cross-fade plus an 8 px slide; the direction comes from `html[data-nav="fwd|back"]`; total ≤ 400 ms. `::view-transition-group(zoom)` 350 ms with `var(--ease)`.
  - Lists: Angular `animate.enter="item-in"` / `animate.leave="item-out"` on clipboard items, Up next and search results; `item-in` = 8 px rise + fade 250 ms; `item-out` = fade + height collapse 200 ms.
  - Everything in this list off under `prefers-reduced-motion: reduce`.
- `hold-button.ts` calls `tick()` when the hold completes; `player.ts` replaces `navigator.vibrate?.(8)` with `tick()`.

- [x] **Step 1: Write the failing tests**

```ts
it('names only the card that was tapped', ...)          // zoomName('media','media') === 'zoom'; zoomName('youtube','media') === null; zoomName('media', null) === null
it('slides forward when moving right in the dock', ...) // navDirection(1, 3) === 'fwd'; navDirection(3, 0) === 'back'; navDirection(2, 2) === 'none'
it('skips page transitions under reduced motion', ...)  // fake info.transition.skipTransition spy called when reduce=true, not when false
it('detects reduced motion', ...)                       // reducedMotion(() => ({ matches: true })) === true
```

- [x] **Step 2: Run them to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/motion.spec.ts`
Expected: FAIL.

- [x] **Step 3: Install haptics; implement `motion.ts`, `haptics.ts`, the CSS and the bindings**

Run: `cd app && npm install @capacitor/haptics@^9`

- [x] **Step 4: Run all tests and the build**

Run: `cd app && npx ng test --watch=false && npx ng build`
Expected: PASS; no budget errors.

- [x] **Step 5: Commit**

```bash
git add app/package.json app/package-lock.json app/src
git commit -m "app: press, toggle, hold, page (card zoom, dock slide) and list motion; haptics; off under reduced motion"
```

---

### Task 11: Phone layout check (automated)

**Files:**
- Create: `app/e2e/layout-check.mjs`
- Modify: `app/package.json` (script `"check:layout": "node e2e/layout-check.mjs"`), `agent/` (only `npm ci` to run it; no code changes)

**Interfaces:**
- Consumes: the fake agent (`FAKE=1 NO_BROWSER=1`, `cd agent && npx tsx src/main.ts`; token and port from `agent/config.json`), the built app (`npx ng build --configuration development`, served from `dist/app/browser` by a tiny static server inside the script), Playwright (`require('playwright')`, preinstalled).
- Produces: a script that exits 0 when every check passes, and otherwise prints each failure as `route: check: detail` and exits 1.

- [x] **Step 1: Write the check script**

It sets localStorage `pairing` to `{"url":"ws://127.0.0.1:<port>","token":"<token>"}` and opens each of `#/home`, `#/stats`, `#/media`, `#/youtube`, `#/clipboard`, `#/controls`, `#/settings` at 360 × 780 with `--safe-area-inset-bottom: 48px` and `--safe-area-inset-top: 32px` set on `<html>` (an emulated gesture-bar phone). On YouTube it also runs a search, so the results list exists. Checks per route:
1. `no-overflow`: `document.scrollingElement.scrollWidth <= innerWidth`.
2. `tap-48`: every visible `button`, `a[href]`, `[role=radio]` and `[role=switch]` is at least 48 × 48 (range inputs excluded).
3. `above-dock`: after scrolling to the bottom, the bottom of the last visible element in `<main>` is ≤ the dock's top − 8.
4. `dock-clear`: the dock's bottom ≤ `innerHeight − 48`.
5. `header-clear`: the header's top ≥ 32.
6. `list-contained`: for each `.scroll-area` that overflows, scroll it to its end, wheel 400 px over it, and check `window.scrollY` didn't change.
7. `sheet-lock` (Settings only): open the Background sheet, wheel over the backdrop, and check `window.scrollY` didn't change.

- [x] **Step 2: Run it and fix what it finds**

Run: `cd agent && npm ci && cd ../app && npx ng build --configuration development && npm run check:layout`
Expected: `all layout checks passed` and exit 0. Any failure is fixed in the owning task's files, then re-run.

- [x] **Step 3: Commit**

```bash
git add app/e2e/layout-check.mjs app/package.json
git commit -m "app: automated phone layout check (insets, 48 px targets, dock clearance, contained scrolling)"
```

---

### Task 12: Phone checklist, README and test build

**Files:**
- Create: `docs/phase1-checklist.md`
- Modify: `README.md` (Everyday use: Home, the dock, Settings → Background and Dock). `PROTOCOL.md` doesn't change in Phase 1.

- [ ] **Step 1: Write the owner's checklist**

Short numbered steps for the phone and laptop, each with what to look for: install the pre-release over the current app, the pairing is still there; nothing covered at the top or bottom, in gesture and 3-button navigation; tap each Home card, check the zoom in and out and that Android Back works; the dock slide, choosing 4 dock sections; Background: each theme, then your photo, with both sliders; lists scroll without moving the page; turn on "Remove animations" in Android's accessibility settings and check nothing moves; every existing section still works (music, YouTube, clipboard text both ways, volume, brightness, Boost, lock/sleep/shut down with cancel, graphics reset).

- [ ] **Step 2: Update the README's Everyday use section for Home, the dock and Settings**

- [ ] **Step 3: Run everything once more**

Run: `cd app && npx ng test --watch=false && npx ng build && npm run check:layout && cd ../agent && npm test`
Expected: all pass.

- [ ] **Step 4: Commit and push**

```bash
git add docs/phase1-checklist.md README.md
git commit -m "docs: Phase 1 phone checklist and README for the new Home"
git push -u origin claude/affectionate-hopper-7s40sv
```

- [ ] **Step 5: Ask the owner before publishing the test build**

Publishing is the owner's call. Ask: "Shall I publish test build v0.5.0-beta.1 from this branch?" Only after a yes, push the tag (`git tag v0.5.0-beta.1 && git push origin v0.5.0-beta.1`), which runs `release.yml` as a pre-release. Then report the release page and the checklist to the owner.
