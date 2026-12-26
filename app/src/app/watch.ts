import { Injectable, InjectionToken, computed, inject, signal } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { parsePairing } from './pairing';

/** `off` and `refused` mean alerts are turned off on this phone; every other state means they are on. */
// `stopped`: alerts are wanted but Android ended the service.
const STATES = ['off', 'connecting', 'watching', 'unreachable', 'old-laptop', 'refused', 'stopped'] as const;
export type WatchState = (typeof STATES)[number];
const CANT_STOP = "Couldn't turn alerts off. Free some space on your phone and try again.";
const NOT_ALLOWED = "Alerts stay off: Rabtix isn't allowed to show notifications. Allow them, then turn this on again.";
const WANTED = 'alerts-wanted'; // alerts were on when a refused code ended the pairing: the next scan turns them on again
const SETTLE_LOOKS = 10; // one a second after a start, while the service comes up
export type WatchStatus = { running: boolean; state: WatchState; notifications: boolean; batteryUnrestricted: boolean };
/** The native plugin (WatchPlugin.java). */
export type WatchPlugin = {
  start(o: { url: string; id: string; key: string; name: string }): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<WatchStatus>;
  askNotifications(): Promise<WatchStatus>;
  openBatterySettings(): Promise<void>;
  openNotificationSettings(): Promise<void>;
};

// null in a browser: alerts need the Android app. (Wrapped: a plugin proxy must never be returned from a promise.)
export const WATCH_PLUGIN = new InjectionToken<WatchPlugin | null>('watch-plugin', {
  providedIn: 'root',
  factory: () => (Capacitor.isNativePlatform() ? registerPlugin<WatchPlugin>('Watch') : null),
});

/** Calls back each time the app returns to the front. Returns how to stop. */
export function onResume(back: () => void): () => void {
  const seen = () => { if (document.visibilityState === 'visible') back(); };
  document.addEventListener('visibilitychange', seen);
  // Android's permission and battery questions only pause the app: the page never becomes hidden.
  const native = Capacitor.isNativePlatform() ? App.addListener('resume', back) : null;
  return () => {
    document.removeEventListener('visibilitychange', seen);
    void native?.then((h) => h.remove());
  };
}

/** Alerts on this phone. The phone's own settings are the truth: nothing here remembers "on" or starts from memory. */
@Injectable({ providedIn: 'root' })
export class Watch {
  private readonly plugin = inject(WATCH_PLUGIN);
  readonly supported = this.plugin !== null;
  private readonly _status = signal<WatchStatus | null>(null);
  readonly status = this._status.asReadonly();
  readonly on = computed(() => { const s = this._status()?.state; return !!s && s !== 'off' && s !== 'refused'; });
  private readonly _busy = signal(false);
  readonly busy = this._busy.asReadonly();
  private readonly _problem = signal('');
  readonly problem = this._problem.asReadonly();
  private readonly _settling = signal(false);
  /** Just started: what status() says isn't worth a warning yet. */
  readonly settling = this._settling.asReadonly();
  private settleRun = 0;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  /** Look again. Never starts anything: that would undo the notification's Off button. */
  refresh(): Promise<void> {
    return this.queue(async (p) => {
      try {
        const s = this.take(await p.status());
        if (s.notifications && this._problem() === NOT_ALLOWED) this._problem.set('');
      } catch { /* quiet: keep what is shown */ }
    });
  }

  enable(): Promise<void> {
    return this.change(async (p) => {
      const s = this.take(await p.askNotifications());
      if (!s.notifications) {
        this._problem.set(NOT_ALLOWED);
        return;
      }
      await this.startWithPairing(p);
    });
  }

  /** keepWanted: the pairing is ending by itself (refused code), so remember whether alerts were on. */
  disable(keepWanted = false): Promise<void> {
    this.quiet();
    return this.change(async (p) => {
      if (!keepWanted) localStorage.removeItem(WANTED);
      else if (this.take(await p.status()).state !== 'off') localStorage.setItem(WANTED, '1');
      try { await p.stop(); } catch { throw new Error(CANT_STOP); }
      this.take(await p.status());
    });
  }

  /** The pairing changed: alerts that were on (or were refused the old code) start again with the new one. */
  repaired(): Promise<void> {
    return this.change(async (p) => {
      const s = this.take(await p.status());
      const wanted = localStorage.getItem(WANTED) !== null;
      localStorage.removeItem(WANTED);
      if (s.state !== 'off' || wanted) await this.startWithPairing(p);
    });
  }

  openBatterySettings(): Promise<void> {
    return this.change((p) => p.openBatterySettings(), true);
  }

  openNotificationSettings(): Promise<void> {
    return this.change((p) => p.openNotificationSettings(), true);
  }

  private async startWithPairing(p: WatchPlugin): Promise<void> {
    const pair = parsePairing(localStorage.getItem('pairing') ?? '');
    if (!pair || pair.id === 'pair') return; // not yet: Session asks again once this phone has its own key
    this.quiet();
    await p.start({ url: pair.url, id: pair.id, key: pair.key, name: localStorage.getItem('laptop-name') ?? '' });
    this._settling.set(true);
    this.settle(this.settleRun, SETTLE_LOOKS);
    this.take(await p.status());
  }

  private settle(run: number, left: number): void {
    this.settleTimer = setTimeout(async () => {
      await this.refresh();
      if (run !== this.settleRun) return;
      const s = this._status()?.state;
      if (left <= 1 || s === 'watching' || s === 'old-laptop' || s === 'refused' || s === 'off') this._settling.set(false);
      else this.settle(run, left - 1);
    }, 1000);
  }

  /** Stop looking after a start. */
  quiet(): void {
    this.settleRun++;
    if (this.settleTimer !== null) clearTimeout(this.settleTimer);
    this.settleTimer = null;
    this._settling.set(false);
  }

  private take(s: WatchStatus): WatchStatus {
    const known = STATES.includes(s.state) ? s : { ...s, state: 'connecting' as const };
    this._status.set(known);
    return known;
  }

  private change(fn: (p: WatchPlugin) => Promise<void>, keepProblem = false): Promise<void> {
    return this.queue(async (p) => {
      this._busy.set(true);
      if (!keepProblem) this._problem.set('');
      try {
        await fn(p);
      } catch (e) {
        this._problem.set((e as Error).message);
        try { this.take(await p.status()); } catch { /* keep what is shown */ }
      } finally {
        this._busy.set(false);
      }
    });
  }

  // one call at a time, in the order asked: an unpair must not overtake a start
  private queue(fn: (p: WatchPlugin) => Promise<void>): Promise<void> {
    const p = this.plugin;
    if (!p) return Promise.resolve();
    const next = this.chain.then(() => fn(p));
    this.chain = next.catch(() => {});
    return next;
  }
}
