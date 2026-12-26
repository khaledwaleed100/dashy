import { InjectionToken } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

/** Contract C: the phone's native transfer service. The page only shows its state. */
export type Picked = { ref: string; name: string; size: number }; // ref: made by the plugin; the page never sees an address
export type PhoneTransfer = {
  id: string; dir: 'up' | 'down';
  state: 'connecting' | 'asking' | 'running' | 'waiting' | 'done' | 'declined' | 'cancelled' | 'expired' | 'failed';
  files: { name: string; size: number }[]; count: number; total: number; done: number;
  rate: number | null; left: number | null; error?: string; where?: string; // where: 'Download/Rabtix'
};
export type PhoneOffer = { offerId: string; count: number; total: number; files: { name: string; size: number }[]; secondsLeft: number; enough: boolean };
export type FilesState = { transfers: PhoneTransfer[]; offers: PhoneOffer[]; free: number };
export type FilesPlugin = {
  setPairing(o: { url: string; id: string; key: string; name: string }): Promise<void>;
  clearPairing(): Promise<void>; // also cancels everything
  pick(): Promise<{ files: Picked[] }>; // the system's file picker; empty = cancelled
  send(o: { refs: string[] }): Promise<{ id: string }>;
  answer(o: { offerId: string; accept: boolean }): Promise<void>;
  cancel(o: { id: string }): Promise<void>;
  clear(): Promise<void>;
  state(): Promise<FilesState>;
  pushed(o: { message: string }): Promise<void>; // raw JSON of offer / offerEnd from the app connection
  addListener(name: 'change', f: (s: FilesState) => void): Promise<{ remove(): Promise<void> }>; // at most 2 a second
};

type Injected = { files?: FilesPlugin };

// null in a browser, unless a test put one on the page. (A plugin proxy must never be returned from a promise.)
export const FILES_PLUGIN = new InjectionToken<FilesPlugin | null>('files-plugin', {
  providedIn: 'root',
  factory: () => (globalThis as { __dashyPlugins?: Injected }).__dashyPlugins?.files
    ?? (Capacitor.isNativePlatform() ? registerPlugin<FilesPlugin>('Files') : null),
});

/** Test stand-in: every call is recorded, `emit` plays a change event. */
export function fakeFiles() {
  let state: FilesState = { transfers: [], offers: [], free: 5_000_000_000 };
  let listener: ((s: FilesState) => void) | null = null;
  const box: { picked: Picked[] } = { picked: [] };
  const calls: [string, unknown?][] = [];
  const act = <A, R>(name: string, out: () => R) => async (a?: A) => { calls.push(a === undefined ? [name] : [name, a]); return out(); };
  const none = () => undefined;
  const plugin = {
    calls,
    set picked(p: Picked[]) { box.picked = p; },
    emit(s: Partial<FilesState>) { state = { ...state, ...s }; listener?.(state); },
    of: (name: string) => calls.filter((c) => c[0] === name).map((c) => c[1]),
    setPairing: act<{ url: string; id: string; key: string; name: string }, void>('setPairing', none),
    clearPairing: act<void, void>('clearPairing', none),
    pick: act<void, { files: Picked[] }>('pick', () => ({ files: box.picked })),
    send: act<{ refs: string[] }, { id: string }>('send', () => ({ id: 'a'.repeat(24) })),
    answer: act<{ offerId: string; accept: boolean }, void>('answer', none),
    cancel: act<{ id: string }, void>('cancel', none),
    clear: act<void, void>('clear', none),
    state: act<void, FilesState>('state', () => state),
    pushed: act<{ message: string }, void>('pushed', none),
    addListener: async (_n: 'change', f: (s: FilesState) => void) => { listener = f; return { remove: async () => { listener = null; } }; },
  };
  return plugin;
}
