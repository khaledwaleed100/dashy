import { InjectionToken } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { Picked } from './files';

/** Contract C: sharing into Rabtix, the document scanner, links and the phone's clipboard. */
export type SharedItem = { kind: 'files'; files: Picked[] } | { kind: 'text'; text: string } | { kind: 'link'; url: string } | { kind: 'sent' } | { kind: 'program'; name: string }; // a tapped notification: "Text from your laptop", or a program worth a look
export type ExtrasPlugin = {
  shared(): Promise<{ item: SharedItem | null; error?: string }>; // what was shared to Rabtix; handed over once
  scan(): Promise<{ file: Picked & { pages: number } } | { cancelled: true }>;
  openLink(o: { url: string }): Promise<void>;
  copy(o: { text: string }): Promise<void>;
  sentSeen(o: { id: string }): Promise<void>; // the page showed it: take its notification away
  addListener(name: 'shared', f: () => void): Promise<{ remove(): Promise<void> }>;
};

type Injected = { extras?: ExtrasPlugin };

export const EXTRAS_PLUGIN = new InjectionToken<ExtrasPlugin | null>('extras-plugin', {
  providedIn: 'root',
  factory: () => (globalThis as { __dashyPlugins?: Injected }).__dashyPlugins?.extras
    ?? (Capacitor.isNativePlatform() ? registerPlugin<ExtrasPlugin>('Extras') : null),
});

/** Test stand-in: `share` plays Android handing something to Rabtix. */
export function fakeExtras() {
  let next: { item: SharedItem | null; error?: string } = { item: null };
  let listener: (() => void) | null = null;
  const calls: [string, unknown?][] = [];
  return {
    calls,
    of: (name: string) => calls.filter((c) => c[0] === name).map((c) => c[1]),
    scanned: { cancelled: true } as Awaited<ReturnType<ExtrasPlugin['scan']>>,
    share(item: SharedItem | null, error?: string) { next = { item, error }; listener?.(); },
    async shared() { const r = next; next = { item: null }; return r; },
    async scan() { calls.push(['scan']); return this.scanned; },
    async openLink(o: { url: string }) { calls.push(['openLink', o]); },
    async copy(o: { text: string }) { calls.push(['copy', o]); },
    async sentSeen(o: { id: string }) { calls.push(['sentSeen', o]); },
    async addListener(_n: 'shared', f: () => void) { listener = f; return { remove: async () => { listener = null; } }; },
  };
}
