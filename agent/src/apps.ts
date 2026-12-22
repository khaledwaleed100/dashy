// Installed programs the phone can open. The list comes from the laptop's own scan; an id is only ever launched if that scan produced it.
export type AppEntry = { id: string; name: string };
export type AppSource = { scan(): Promise<AppEntry[]>; icons(ids: string[]): Promise<Record<string, string | null>>; open(id: string): Promise<void> };
export type AppsHub = { list(refresh?: boolean): Promise<AppEntry[]>; icons(ids: string[]): Promise<Record<string, string | null>>; open(id: string): Promise<void> };

const MAX_ICON_IDS = 24;

export function createApps(o: { source: AppSource; now?: () => number; ttlMs?: number }): AppsHub {
  const { source, now = Date.now, ttlMs = 300_000 } = o;
  let cache: { at: number; entries: AppEntry[]; ids: Set<string> } | null = null;
  let inflight: Promise<AppEntry[]> | null = null;
  const icons = new Map<string, string | null>(); // for the session; null = letter tile

  const scan = (): Promise<AppEntry[]> => {
    inflight ??= (async () => {
      try {
        const seen = new Set<string>();
        const entries = (await source.scan())
          .filter((x) => !seen.has(x.id) && seen.add(x.id))
          .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.name.localeCompare(b.name));
        cache = { at: now(), entries, ids: seen };
        return entries;
      } finally { inflight = null; }
    })();
    return inflight;
  };
  const list = async (refresh = false) => (!refresh && cache && now() - cache.at < ttlMs ? cache.entries : scan());

  // One icon extraction at a time: each is its own PowerShell, and a fast-scrolling phone must not start dozens at once.
  let iconQueue: Promise<unknown> = Promise.resolve();
  const extract = (need: string[]) => {
    const run = iconQueue.then(() => source.icons(need));
    iconQueue = run.catch(() => {});
    return run;
  };

  return {
    list,
    async icons(ids) {
      if (ids.length > MAX_ICON_IDS) throw new Error('Which programs?');
      if (!cache) await list(); // cold start: answer from a scan, never "not scanned yet" as if it were "no icon"
      const known = cache?.ids ?? new Set<string>();
      const out: Record<string, string | null> = {};
      const need: string[] = [];
      for (const id of ids) {
        if (!known.has(id)) out[id] = null;
        else if (icons.has(id)) out[id] = icons.get(id)!;
        else if (!need.includes(id)) need.push(id);
      }
      if (need.length) {
        const got = await extract(need);
        for (const id of need) { const v = got[id] ?? null; icons.set(id, v); out[id] = v; }
      }
      return out;
    },
    async open(id) {
      if (!cache) await list();
      if (!cache!.ids.has(id)) throw new Error("That program isn't in the list. Refresh and try again.");
      await source.open(id);
    },
  };
}

// In-memory stand-in for development and non-Windows machines.
export function fakeAppSource(): AppSource & { opened: string[] } {
  const names = ['Calculator', 'Chrome', 'Discord', 'Excel', 'File Explorer', 'Gimp', 'Helix', 'Iridium', 'Journal', 'Kindle', 'Lightroom', 'Notepad', 'Paint', 'Spotify'];
  const entries: AppEntry[] = names.map((name, i) => ({ id: i === 4 ? 'Microsoft.Windows\\Explorer App' : `fake.${name.toLowerCase()}`, name }));
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const withIcon = new Set([entries[1].id, entries[13].id]);
  const opened: string[] = [];
  return {
    opened,
    scan: async () => entries.map((x) => ({ ...x })),
    icons: async (ids) => Object.fromEntries(ids.map((id) => [id, withIcon.has(id) ? png : null])),
    open: async (id) => { opened.push(id); },
  };
}
