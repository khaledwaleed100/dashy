import { Injectable, signal } from '@angular/core';

export type QuickApp = { id: string; name: string };
export const QUICK_MAX = 8;
const KEY = 'quick-actions-v1';
const ICONS_KEY = 'quick-icons-v1';

/** Buttons Rabtix brings itself. They sit in Quick actions like programs, but press Discord's mute or deafen key. */
export const DISCORD = [
  { id: 'discord:mute', name: 'Discord mute', kind: 'mute', path: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z' },
  { id: 'discord:deafen', name: 'Discord deafen', kind: 'deafen', path: 'M12 1a9 9 0 0 0-9 9v7a3 3 0 0 0 3 3h3v-8H5v-2a7 7 0 0 1 14 0v2h-4v8h3a3 3 0 0 0 3-3v-7a9 9 0 0 0-9-9z' },
] as const;
export const discordButton = (id: string) => DISCORD.find((d) => d.id === id);

/** Whatever is saved is untrusted: keep well-formed entries, drop duplicates, cut to 8, and fall back to empty. */
export function loadQuick(storage: Storage = localStorage): QuickApp[] {
  try {
    const raw: unknown = JSON.parse(storage.getItem(KEY) ?? 'null');
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: QuickApp[] = [];
    for (const e of raw) {
      if (!e || typeof e !== 'object') continue;
      const { id, name } = e as Record<string, unknown>;
      if (typeof id !== 'string' || typeof name !== 'string' || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name });
      if (out.length === QUICK_MAX) break;
    }
    return out;
  } catch { return []; }
}

export function saveQuick(list: QuickApp[], storage: Storage = localStorage): boolean {
  try { storage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}

function loadIcons(storage: Storage = localStorage): Record<string, string | null> {
  try {
    const raw: unknown = JSON.parse(storage.getItem(ICONS_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(raw)) if (v === null || typeof v === 'string') out[k] = v;
    return out;
  } catch { return {}; }
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const ok = (i: number) => Number.isInteger(i) && i >= 0 && i < list.length;
  if (!ok(from) || !ok(to) || from === to) return list;
  const out = [...list];
  out.splice(to, 0, out.splice(from, 1)[0]);
  return out;
}

export function batches<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The programs pinned to Home, and their icons, kept on the phone. */
@Injectable({ providedIn: 'root' })
export class QuickActions {
  private readonly _items = signal<QuickApp[]>(loadQuick());
  private readonly _icons = signal<Record<string, string | null>>(loadIcons());
  readonly items = this._items.asReadonly();
  readonly icons = this._icons.asReadonly();

  add(app: QuickApp): 'ok' | 'duplicate' | 'full' {
    const cur = this._items();
    if (cur.some((a) => a.id === app.id)) return 'duplicate';
    if (cur.length >= QUICK_MAX) return 'full';
    this.set([...cur, { id: app.id, name: app.name }]);
    return 'ok';
  }

  remove(id: string): void {
    this.set(this._items().filter((a) => a.id !== id));
    const { [id]: _, ...rest } = this._icons();
    this.saveIcons(rest);
  }

  move(from: number, to: number): void { this.set(moveItem(this._items(), from, to)); }

  setIcons(map: Record<string, string | null>): void {
    this.saveIcons({ ...this._icons(), ...map });
  }

  private saveIcons(next: Record<string, string | null>): void {
    this._icons.set(next);
    try { localStorage.setItem(ICONS_KEY, JSON.stringify(next)); } catch { /* storage full: icons just aren't remembered */ }
  }

  private set(list: QuickApp[]): void { this._items.set(list); saveQuick(list); }
}
