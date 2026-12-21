# Dashy v2 Phase 3, Round A: Tasks, Apps and Quick Actions — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Tasks screen (see running programs, bring one to the front, end any task), an Apps screen (open any installed program), and real Quick Actions on Home.

**Architecture:** On the laptop agent, two small hubs (`tasks.ts`, `apps.ts`) hold the rules and caches and talk to a `Source` interface; Windows sources (`systeminformation` + `process.kill` + one helper op for tasks; short-lived PowerShell for the app list and icons) sit behind them, and in-memory fakes keep the agent runnable off Windows. On the phone, two new pages (`/tasks`, `/apps`), a Quick Actions store and an edit-mode row on Home use the existing router, dock, sheet and hold-button pieces.

**Tech Stack:** Node + TypeScript agent (`node:test` via tsx, `systeminformation`, PowerShell), Angular 22 + Capacitor 9 app (vitest via `ng test`), Playwright layout check.

**Spec:** `docs/superpowers/specs/2026-12-21-dashy-v2-phase3ab-design.md` (Round A section; Round B is a later plan).

## Global Constraints

- Agent tests: `cd agent && npm test` (focused: `npx tsx --test test/<file>.test.ts`; `npx tsc --noEmit` stays clean). App tests: `cd app && npx ng test --watch=false` (focused: `--include src/app/<file>.spec.ts`); builds `npx ng build` and `npx ng build --configuration development`; `npm run check:layout` must pass (it now includes a real finger-swipe scroll check).
- Windows-only code (helper op, PowerShell scans, icon extraction, process kill) is tested through fakes and text checks of the script; the owner verifies it on the real laptop.
- The agent is a normal logged-in user process (not a service, not elevated). Slow work never goes through the shared helper: `apps.list` and `apps.icons` run in their own short-lived PowerShell.
- **Timeouts (agent / phone):** `apps.list` 15 000 ms / 20 000 ms; `apps.icons` 15 000 ms / 20 000 ms; every other new command uses the default (agent 5 000 ms, phone 6 000 ms). Every phone timeout must exceed the matching agent limit (Phase 2's final review found a mismatch here).
- **End task:** works on any program the user can end; there is **no protected-name list**. The only program that can't be ended is Dashy itself (the agent's `node.exe`, the PowerShell helper and any children), found by process id and parent id, never by name. Ending is force-style, behind a 1-second hold (`app-hold-button`) with the warning line: "Closing a program loses its unsaved work. Closing parts of Windows can disturb the laptop."
- **Messages (exact):** "Windows didn't allow closing that program." (every process of the group refused), "That program has already closed." (gone), "Dashy can't close itself from here." (Dashy's own), "That program has no window to show." (focus), "That program isn't in the list. Refresh and try again." (`apps.open` with an unknown id), "That program isn't on this laptop any more." (phone, after that error), "Already in Quick actions.", "Quick actions holds 8. Remove one first."
- **Argument names:** `name` (string, a program name), `appId` (string), `appIds` (string[], at most 24), `refresh` (boolean). `apps.open` takes `{ appId }` (not `{ id }`, which is a number elsewhere).
- Agent sends at most 200 task groups, sorted by CPU then memory. Task list cached 1.5 s; app list cached 5 minutes (refresh on demand); icons 64 × 64 PNG data URLs, cached for the session; `null` = use a letter tile.
- Quick Actions: max 8, saved on the phone as `[{ id, name }]` under localStorage key `quick-actions-v1`, icons under `quick-icons-v1`.
- Sections: `SectionId` gains `tasks` ("Tasks", `/tasks`) and `apps` ("Apps", `/apps`); `HOME_GRID` becomes `['stats','media','youtube','clipboard','tasks','apps','controls','settings']`; the dock can hold any of them except Settings.
- Phase 1 and 2 phone rules: 48 px targets, glass look, lists inside `.scroll-area`, motion off under reduced motion, nothing under the dock, component styles under the 8 kB budget, `html` only (never `body`) carries `overscroll-behavior`.
- Commit after every task on `claude/affectionate-hopper-7s40sv`; never push tags (publishing waits for the owner).

## Review Focus

1. **A group that includes Dashy's own process** (the agent is a `node.exe`; the owner may run other Node programs): ending "node" must close the others and never the agent; a group made only of Dashy's own processes shows no End. Pinned in Task 1.
2. **A program closing between the list and the tap**, or Windows refusing some or all of its processes: plain messages, never a raw error. Pinned in Task 1.
3. **`apps.open` with anything not in the laptop's own last scan** (a path, a command, shell characters, an id after a refresh that dropped it): rejected, nothing launched; the Windows launcher passes the id as one argument, never through a shell. Pinned in Tasks 2 and 3.
4. **A slow first `Get-StartApps` scan must not stall volume, music or the clipboard**, and must not time out on the phone before the agent's own limit. Pinned in Tasks 2 and 3 (own process, per-command limits, a slow-dispatch server test).
5. **Garbage or stale Quick Actions** (bad JSON, duplicates, more than 8, a program that was uninstalled): ignored or reported kindly, never a broken Home. Pinned in Tasks 5 and 6.
6. **Polling that outlives the page** (Tasks refreshes every 2 s): stops when the page closes, the link drops, or the app goes offline. Pinned in Task 4.

---

### Task 1: Tasks hub, protocol and dispatcher

**Files:**
- Create: `agent/src/tasks.ts`, `agent/test/tasks.test.ts`
- Modify: `agent/src/protocol.ts` (`CMDS` gains `'tasks.list'`, `'tasks.focus'`, `'tasks.end'`; `CmdArgs` gains `name?: string`), `agent/src/controls.ts` (dispatcher option `tasks?: TasksHub`)

**Interfaces:**
- Produces (in `tasks.ts`):
  - `export type ProcInfo = { pid: number; ppid: number; name: string; cpu: number; memBytes: number }`
  - `export type TaskGroup = { name: string; count: number; cpu: number; mem: number; canEnd: boolean }`
  - `export type KillResult = 'ended' | 'refused' | 'gone'`
  - `export type TaskSource = { list(): Promise<ProcInfo[]>; focus(pids: number[]): Promise<boolean>; kill(pid: number): Promise<KillResult> }`
  - `export type TasksHub = { list(): Promise<TaskGroup[]>; focus(name: string): Promise<void>; end(name: string): Promise<{ ended: number; refused: number }> }`
  - `export function createTasks(o: { source: TaskSource; selfPid?: number; now?: () => number; ttlMs?: number /* 1500 */ }): TasksHub`
  - `export function fakeTaskSource(): TaskSource & { killed: number[]; focused: number[][] }`: about 10 in-memory processes (several `chrome`, one `node`, `explorer`, a few small ones) with slightly jittering CPU.
- Dispatcher: `createDispatcher(c, { …, tasks })` routes `tasks.list` → `tasks.list()`, `tasks.focus` / `tasks.end` after validating `args.name` is a string of 1–200 characters (error: "Which program?"); `tasks.end` has the dispatcher's usual 5 s cooldown per program name (`end:<lowercased name>`) that returns the call's value; without a hub: "Tasks are not available on this laptop."

- [ ] **Step 1: Write the failing tests** (`tasks.test.ts`, using `fakeTaskSource` and hand-made process lists)

```ts
test('list groups processes by name ignoring case and .exe, sums cpu (1 decimal) and memory, counts them', ...)
test('list leaves out pid 0 (System Idle Process), sorts by cpu then memory and returns at most 200 groups', ...)
test('list is cached for ttlMs: two calls inside it read the source once, a call after it reads again', ...)   // fake now()
test('Dashy itself: the agent pid and its descendants (by ppid) make canEnd false for a group made only of them', ...)
test('a group that mixes Dashy and other processes (3 node: one is the agent) is endable', ...)
test('end kills every non-Dashy pid of the group, never the agent, and returns { ended, refused }', ...)    // Review Focus 1
test('end on a group of only Dashy processes rejects with "Dashy can\'t close itself from here."', ...)
test('end when every kill is refused rejects with "Windows didn\'t allow closing that program."; when some are refused it still resolves with refused > 0', ...)   // Review Focus 2
test('end for a name that is no longer running rejects with "That program has already closed."', ...)
test('focus passes the group\'s pids to the source; false from the source rejects with "That program has no window to show."; an unknown name rejects with "That program has already closed."', ...)
test('dispatcher: tasks.* validate name, route to the hub, cooldown applies to a second end of the same program within 5 s, and a missing hub says so', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd agent && npx tsx --test test/tasks.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `tasks.ts`, the protocol additions and the dispatcher routes**

Group key: lowercased name without a trailing `.exe`; display name = first seen without `.exe`. Dashy's own pid set = `selfPid` (default `process.pid`) plus every process whose `ppid` chain reaches it (computed from the same `list()` each call). `end` re-reads the process list (not the cache) before killing.

- [ ] **Step 4: Run the agent suite**

Run: `cd agent && npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add agent/src/tasks.ts agent/src/protocol.ts agent/src/controls.ts agent/test/tasks.test.ts
git commit -m "agent: Tasks hub (grouped programs, focus, end any task except Dashy itself)"
```

---

### Task 2: Apps hub, protocol and server timeouts

**Files:**
- Create: `agent/src/apps.ts`, `agent/test/apps.test.ts`
- Modify: `agent/src/protocol.ts` (`CMDS` gains `'apps.list'`, `'apps.icons'`, `'apps.open'`; `CmdArgs` gains `appId?: string; appIds?: string[]; refresh?: boolean`), `agent/src/controls.ts` (option `apps?: AppsHub`), `agent/src/server.ts` (`COMMAND_TIMEOUTS_MS` gains `'apps.list': 15_000, 'apps.icons': 15_000`), `agent/test/server.test.ts`

**Interfaces:**
- Produces (in `apps.ts`):
  - `export type AppEntry = { id: string; name: string }`
  - `export type AppSource = { scan(): Promise<AppEntry[]>; icons(ids: string[]): Promise<Record<string, string | null>>; open(id: string): Promise<void> }`
  - `export type AppsHub = { list(refresh?: boolean): Promise<AppEntry[]>; icons(ids: string[]): Promise<Record<string, string | null>>; open(id: string): Promise<void> }`
  - `export function createApps(o: { source: AppSource; now?: () => number; ttlMs?: number /* 300000 */ }): AppsHub`
  - `export function fakeAppSource(): AppSource & { opened: string[] }`: about 14 apps (letters A–Z names, one id containing a space and a backslash), icons `null` for most and a tiny PNG data URL for two.
- Dispatcher: `apps.list { refresh? }`, `apps.icons { appIds }` (array of 1–24 strings, each ≤ 300 characters; error "Which programs?"), `apps.open { appId }` (string ≤ 300; error "Which program?"); without a hub: "Apps are not available on this laptop."

- [ ] **Step 1: Write the failing tests**

```ts
test('list returns entries sorted by name (case-insensitive), de-duplicated by id, and caches for 5 minutes; refresh=true scans again', ...)
test('two simultaneous list calls share one scan', ...)
test('icons only answers ids from the last scan (unknown ids come back null), at most 24 per call, and serves repeats from memory', ...)
test('icons rejects more than 24 ids', ...)
test('open launches only an id from the last scan (scanning first if there has been none)', ...)
test('open with an id that is not in the scan (a path, "calc.exe", "x & del y") rejects with "That program isn\'t in the list. Refresh and try again." and launches nothing', ...)   // Review Focus 3
test('after a refresh drops an id, open of that id is rejected', ...)
test('dispatcher: apps.* validate their arguments with the plain-language errors and a missing hub says so', ...)
test('server: apps.list and apps.icons get 15 s limits while another command still gets 5 s (slow dispatch with injected small limits: succeeds inside its own limit, "took too long" beyond it)', ...)   // Review Focus 4
test('COMMAND_TIMEOUTS_MS pins apps.list and apps.icons to 15000', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd agent && npx tsx --test test/apps.test.ts test/server.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `apps.ts`, the protocol additions, dispatcher routes and the two timeouts**

- [ ] **Step 4: Run the agent suite**

Run: `cd agent && npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add agent/src agent/test
git commit -m "agent: Apps hub (cached list, icon batches, open only what was scanned) with 15 s limits"
```

---

### Task 3: Windows sources and wiring

**Files:**
- Create: `agent/src/windowsTasks.ts`, `agent/src/windowsApps.ts`, `agent/test/windowsTasks.test.ts`, `agent/test/windowsApps.test.ts`
- Modify: `agent/src/winScript.ts` (new helper op `focus`), `agent/src/windows.ts` (the backend also returns `tasks: TaskSource`), `agent/src/main.ts`, `agent/test/winScript.test.ts`

**Interfaces:**
- Consumes: `TaskSource`, `ProcInfo`, `KillResult` (Task 1); `AppSource`, `AppEntry` (Task 2).
- Produces:
  - `export function windowsTaskSource(o: { processes: () => Promise<{ pid: number; parentPid: number; name: string; cpu: number; memRss: number }[]> /* systeminformation processes().list */; kill?: (pid: number) => void; focus: (pids: number[]) => Promise<boolean> }): TaskSource` — `memBytes = memRss * 1024` (as `collect.ts` does); `kill` defaults to `process.kill(pid)`; `EPERM`/`EACCES` → `'refused'`, `ESRCH` → `'gone'`, success → `'ended'`.
  - Helper op `focus` in `WORKER_PS1`: input `{ pids }`; for the first pid whose process has a main window: restore it if minimised, tap Alt, `SetForegroundWindow`; returns `$true` / `$false` (no window or Windows refused).
  - `export function parseStartApps(stdout: string): AppEntry[]` — accepts `Get-StartApps | Select Name,AppID | ConvertTo-Json -Compress` output where **one app arrives as a bare object and many as an array**, ignores entries with an empty name or id.
  - `export function windowsAppSource(o?: { run?: (script: string, timeoutMs: number) => Promise<string>; launch?: (id: string) => void }): AppSource` — `scan` runs `Get-StartApps` in its own `powershell.exe -NoProfile -NonInteractive` (timeout 12 s); `icons` runs a second short-lived PowerShell that, for each id that is an existing file path, extracts the associated icon, draws it into a 64 × 64 PNG and returns `{ id: dataUrl }` (every other id `null`; Store apps `null` in this round); `open` starts `explorer.exe` with the single argument `shell:AppsFolder\<id>` through `execFile` (no shell), detached, and returns at once.
  - `main.ts`: Windows → `createTasks({ source: win.tasks })`, `createApps({ source: windowsAppSource() })`; otherwise the fakes; both passed to `createDispatcher` through `dispatchFor` alongside `youtube` and `clipboard`.

- [ ] **Step 1: Write the failing tests**

```ts
// windowsTasks.test.ts (injected fakes)
test('maps systeminformation rows to ProcInfo (memRss KiB → bytes, parentPid → ppid)', ...)
test('kill maps EPERM and EACCES to "refused", ESRCH to "gone", success to "ended"', ...)
// windowsApps.test.ts (injected run/launch)
test('parseStartApps handles one bare object, an array, empty output, and drops entries without a name or id', ...)
test('scan runs Get-StartApps in its own process with a 12 s timeout and parses the result', ...)
test('icons script mentions ExtractAssociatedIcon and 64, and parses {id: dataUrl|null}; ids that are not file paths come back null', ...)
test('open passes shell:AppsFolder\\<id> as ONE argument to explorer.exe through execFile with no shell, for ids containing spaces, ampersands and quotes', ...)   // Review Focus 3
// winScript.test.ts
test('worker script has a focus op that restores a minimised window, taps Alt and calls SetForegroundWindow, and returns true/false', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd agent && npx tsx --test test/windowsTasks.test.ts test/windowsApps.test.ts test/winScript.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the two sources, the `focus` helper op and the wiring**

- [ ] **Step 4: Run the agent suite and the fake agent**

Run: `cd agent && npm test && npx tsc --noEmit && FAKE=1 NO_BROWSER=1 timeout 5 npx tsx src/main.ts; echo exit=$?`
Expected: tests PASS; the agent starts and runs until the timeout (`exit=124`), or exits 1 with "No network connection found" in a container with no LAN address (environment limit; rely on the tests).

- [ ] **Step 5: Commit**

```bash
git add agent/src agent/test
git commit -m "agent: Windows sources for Tasks (process list, kill, focus) and Apps (Get-StartApps, icons, open)"
```

---

### Task 4: Phone sections, routes and the Tasks page

**Files:**
- Create: `app/src/app/pages/tasks.page.ts`, `app/src/app/pages/apps.page.ts` (a shell with the page head only; Task 5 fills it), `app/src/app/tasks-util.ts`, `app/src/app/tasks-util.spec.ts`, `app/src/app/pages/tasks.page.spec.ts`
- Modify: `app/src/app/sections.ts`, `app/src/app/app.routes.ts`, `app/src/app/protocol.ts` (`TaskGroup` type), `app/src/app/pages/home.page.spec.ts`, `app/src/app/app.routes.spec.ts`, `app/src/app/dock-prefs.spec.ts` (grid and section lists)

**Interfaces:**
- Consumes: agent commands `tasks.list`, `tasks.focus`, `tasks.end` (Task 1); `Session.run` / `conn.send`; `app-hold-button`; `.scroll-area`; `bytes()` from `format.ts`.
- Produces:
  - `sections.ts`: `SectionId` adds `'tasks' | 'apps'`; `SECTIONS.tasks = { label: 'Tasks', icon: 'M3 3h18v4H3V3zm0 7h18v4H3v-4zm0 7h18v4H3v-4z', path: '/tasks' }`, `SECTIONS.apps = { label: 'Apps', icon: 'M4 4h6v6H4V4zm10 0h6v6h-6V4zM4 14h6v6H4v-6zm10 0h6v6h-6v-6z', path: '/apps' }`; `HOME_GRID` as in the Global Constraints. Routes `tasks` and `apps` lazy-load their pages (paired guard like the others).
  - `tasks-util.ts`: `export type TaskSort = 'cpu' | 'mem'`; `export function sortTasks(list: TaskGroup[], by: TaskSort): TaskGroup[]` (descending, stable, name as tiebreak); `export function filterTasks(list: TaskGroup[], query: string): TaskGroup[]` (case-insensitive "contains", trims, empty query returns all).
  - Tasks page: search box (`aria-label="Search running programs"`), a **CPU / Memory** sort radiogroup (default CPU), one `glass` card per program in a `.scroll-area`: letter tile, name and "· N processes" when N > 1, "CPU x%" and memory, **Bring to front** (`tasks.focus`, toast "Brought *name* to the front") and an `app-hold-button` labelled "End task" (`tasks.end`; toast "Closed *name*"; refresh the list straight after); the program with `canEnd === false` shows a "Dashy" label instead of End; the warning line from the Global Constraints under the list. Polls `tasks.list` every 2 s only while the page is open, online and not already waiting for the previous answer; a failed poll keeps the last list.

- [ ] **Step 1: Write the failing tests**

```ts
// tasks-util.spec.ts
it('sortTasks orders by cpu or memory descending with the name as a stable tiebreak', ...)
it('filterTasks matches case-insensitively, trims, and returns everything for an empty query', ...)
// tasks.page.spec.ts (fake Session/Connection)
it('shows one card per program with its process count, CPU and memory', ...)
it('searching and switching to Memory re-orders and filters the list', ...)
it('Bring to front sends tasks.focus with the name and toasts', ...)
it('holding End task sends tasks.end, toasts "Closed name" and refreshes; a Windows refusal shows the agent message as a red toast', ...)
it('the Dashy row has no End task', ...)
it('polls every 2 s while open and online, and stops when the page is destroyed, the link drops or the app goes offline', ...)   // Review Focus 6, fake timers
it('a failed poll keeps the last list on screen', ...)
// sections / routes / home specs
it('HOME_GRID lists eight cards in the agreed order and /tasks and /apps open their pages for a paired user', ...)
it('the dock can hold Tasks or Apps', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/tasks-util.spec.ts --include src/app/pages/tasks.page.spec.ts --include src/app/app.routes.spec.ts --include src/app/pages/home.page.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement sections, routes, `tasks-util.ts`, the Tasks page and the Apps shell**

- [ ] **Step 4: Run the app suite and builds**

Run: `cd app && npx ng test --watch=false && npx ng build`
Expected: PASS, no budget warnings.

- [ ] **Step 5: Commit**

```bash
git add app/src
git commit -m "app: Tasks screen (search, sort, bring to front, end task) and the Tasks and Apps sections"
```

---

### Task 5: Quick Actions store and the Apps page

**Files:**
- Create: `app/src/app/quick-actions.ts`, `app/src/app/quick-actions.spec.ts`, `app/src/app/pages/apps.page.spec.ts`, `app/src/app/long-press.ts`, `app/src/app/long-press.spec.ts`
- Modify: `app/src/app/pages/apps.page.ts`, `app/src/app/protocol.ts` (`AppEntry` type)

**Interfaces:**
- Consumes: `apps.list`, `apps.icons`, `apps.open` (Task 2) with the phone timeouts in the Global Constraints; `app-sheet`.
- Produces:
  - `export type QuickApp = { id: string; name: string }`
  - `export const QUICK_MAX = 8`
  - `export function loadQuick(storage?: Storage): QuickApp[]` — key `quick-actions-v1`; keeps only well-formed entries (string `id` and `name`), drops duplicates by `id`, cuts to 8; anything unreadable → `[]`.
  - `export function saveQuick(list: QuickApp[], storage?: Storage): boolean`
  - `@Injectable({ providedIn: 'root' }) export class QuickActions`: `readonly items: Signal<QuickApp[]>`; `readonly icons: Signal<Record<string, string | null>>` (key `quick-icons-v1`); `add(app: QuickApp): 'ok' | 'duplicate' | 'full'`; `remove(id: string): void`; `move(from: number, to: number): void`; `setIcons(map: Record<string, string | null>): void` (merges, persists).
  - `export function moveItem<T>(list: T[], from: number, to: number): T[]` (pure; out-of-range indexes return the list unchanged).
  - `export function batches<T>(items: T[], size: number): T[][]`.
  - `long-press.ts`: `export function longPress(el: HTMLElement, onLongPress: () => void, onTap: () => void, ms = 500): () => void` — pointer events; a move of more than 10 px cancels; returns a cleanup function.
  - Apps page: a search box (`aria-label="Search apps"`), a **Refresh** button (`apps.list { refresh: true }`), a 4-column grid of letter tiles (icon replaces the tile when its data URL arrives) in a `.scroll-area`; loads `apps.list` on open (20 s timeout, a skeleton meanwhile) and asks for icons in batches of 24 for the first matches of the current filter and again as the list is scrolled (never re-asking for ids it already has); tap → `apps.open { appId }` with the toast "Opening *name* on your laptop"; long-press → an `app-sheet` titled with the program name offering **Add to Quick actions** (toasts: "Added to Quick actions.", "Already in Quick actions.", "Quick actions holds 8. Remove one first.") and **Open**.

- [ ] **Step 1: Write the failing tests**

```ts
// quick-actions.spec.ts
it('loadQuick ignores garbage JSON, wrong shapes and duplicates, and keeps at most 8', ...)   // Review Focus 5
it('add refuses a duplicate and a ninth item and says which', ...)
it('remove and move persist; moveItem leaves the list alone for out-of-range indexes', ...)
it('setIcons merges and persists under quick-icons-v1', ...)
it('batches splits into groups of at most 24', ...)
// long-press.spec.ts (fake timers)
it('a hold of 500 ms calls onLongPress and not onTap; a quick press calls onTap; a move of more than 10 px cancels both', ...)
// apps.page.spec.ts
it('loads the list with a 20 s timeout and shows it sorted; search filters it', ...)
it('requests icons in batches of 24 for what is shown and never twice for the same id', ...)
it('tapping opens the program and toasts; the agent\'s refusal shows as a red toast', ...)
it('long-press opens the sheet; Add to Quick actions adds, and a second add says it is already there', ...)
it('Refresh asks for a new scan', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/quick-actions.spec.ts --include src/app/long-press.spec.ts --include src/app/pages/apps.page.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the store, `long-press.ts` and the Apps page**

- [ ] **Step 4: Run the app suite and builds**

Run: `cd app && npx ng test --watch=false && npx ng build`
Expected: PASS, no budget warnings.

- [ ] **Step 5: Commit**

```bash
git add app/src
git commit -m "app: Apps screen and the Quick Actions store (long-press to add, open on the laptop)"
```

---

### Task 6: Quick Actions on Home with edit mode

**Files:**
- Modify: `app/src/app/pages/home.page.ts`, `app/src/app/pages/home.page.spec.ts`
- Create: `app/src/app/quick-reorder.ts`, `app/src/app/quick-reorder.spec.ts`

**Interfaces:**
- Consumes: `QuickActions`, `moveItem`, `batches`, `longPress` (Task 5); `apps.open`, `apps.icons`.
- Produces:
  - `export function dropIndex(x: number, y: number, rects: { left: number; top: number; right: number; bottom: number }[]): number` — the index of the rectangle the point is in, else the nearest by centre (`-1` for an empty list).
  - Home's "Quick actions" block replaces the "Add apps (coming soon)" placeholder: the saved programs as a 5-per-row grid of icon (or letter tile) + name, tap → `apps.open { appId }`; a last **+** tile (also when the list is empty, with the line "Add your favourite programs") that opens `/apps`; an **Edit** button at the right of the heading (48 px target) which becomes **Done**. Edit mode: tiles wiggle (off under reduced motion), each shows a ✕ (48 px hit area) that removes it, and a tile can be dragged (pointer events, `dropIndex` against the tile rectangles, `QuickActions.move`) to reorder; taps do not open programs while editing. When Home opens and online, it asks `apps.icons` (batches of 24, never twice for the same id) for saved programs whose icon is missing. If `apps.open` fails with "That program isn't in the list. Refresh and try again.", the toast reads "That program isn't on this laptop any more." and Home enters edit mode so the ✕ is at hand; any other failure shows the agent's message as it is.

- [ ] **Step 1: Write the failing tests**

```ts
// quick-reorder.spec.ts
it('dropIndex returns the rectangle containing the point, else the nearest centre, else -1 for an empty list', ...)
// home.page.spec.ts
it('shows the saved programs, a + tile that goes to /apps, and no "coming soon" placeholder', ...)
it('an empty list shows "Add your favourite programs" and the + tile', ...)
it('tapping a program sends apps.open with its appId', ...)
it('Edit shows ✕ on each tile, removing works, tapping does not open while editing, and Done leaves edit mode', ...)
it('dragging a tile onto another reorders the saved list', ...)
it('asks for missing icons once, in batches of 24, and shows them', ...)
it('a "not in the list" failure toasts "That program isn\'t on this laptop any more." and enters edit mode', ...)   // Review Focus 5
it('with eight saved programs the + tile is not shown', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx ng test --watch=false --include src/app/quick-reorder.spec.ts --include src/app/pages/home.page.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `dropIndex` and the Quick Actions block with edit mode** (shared card and wiggle rules go to `styles.scss` if Home's component styles would pass 8 kB)

- [ ] **Step 4: Run the app suite and builds**

Run: `cd app && npx ng test --watch=false && npx ng build`
Expected: PASS, no budget warnings.

- [ ] **Step 5: Commit**

```bash
git add app/src
git commit -m "app: Quick Actions on Home (open on the laptop, edit mode with remove and drag to reorder)"
```

---

### Task 7: Docs, phone check, owner checklist

**Files:**
- Modify: `PROTOCOL.md` (rows for the six new commands, the argument names, the 15 s / 20 s limits, the "Dashy can't be ended" rule), `README.md` (Everyday use: Tasks, Apps, Quick Actions), `app/e2e/layout-check.mjs` (`ROUTES` gains `'tasks'` and `'apps'`)
- Create: `docs/round-a-checklist.md`

- [ ] **Step 1: Document** the commands, arguments, limits and messages exactly as in the Global Constraints.

- [ ] **Step 2: Write the owner's checklist** — short numbered steps with "You should see": install the pre-release over the current app (extract the laptop zip over the existing Dashy folder, keeping `agent\config.json`); Tasks: list appears and refreshes, search and the CPU/Memory switch, **Bring to front** on a running program (including a minimised one), holding **End task** on a harmless program (Notepad) closes it, trying it on a program Windows refuses (for example a Task Manager window run as administrator) shows "Windows didn't allow closing that program.", the Dashy row has no End; Apps: the grid fills (first open can take a few seconds), search, tap opens a program on the laptop, icons appear (Store apps may stay letter tiles), long-press → **Add to Quick actions**; Home: Quick actions show the saved programs, tapping opens them, **Edit** wiggles, ✕ removes, dragging reorders, the ninth is refused, an uninstalled program shows the kind message; plus a "look carefully" section for what can't be tested off the laptop (the focus trick, the Store app launches, icon extraction).

- [ ] **Step 3: Run everything**

Run: `cd agent && npm test && npx tsc --noEmit && cd ../app && npx ng test --watch=false && npx ng build && npx ng build --configuration development && npm run check:layout`
Expected: all pass; `all layout checks passed` with `tasks` and `apps` among the routes.

- [ ] **Step 4: Commit**

```bash
git add PROTOCOL.md README.md docs/round-a-checklist.md app/e2e/layout-check.mjs
git commit -m "docs: Round A protocol, README and owner checklist; the phone check covers Tasks and Apps"
```

- [ ] **Step 5: Ask the owner before publishing** — "Shall I publish test build v0.7.0-beta.1?" Only after a yes, start the release workflow (GitHub API dispatch of `release.yml` with `tag=v0.7.0-beta.1`, as for the earlier test builds).
