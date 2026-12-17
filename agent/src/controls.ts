import type { Cmd, CmdArgs, ControlsState } from './protocol.ts';

export interface Controls {
  get(): Promise<ControlsState>;
  setVolume(level: number): Promise<void>;
  toggleMute(): Promise<boolean>; // returns the new muted state
  setBrightness(level: number): Promise<void>;
  media(key: 'playPause' | 'next' | 'prev'): Promise<void>;
  gpuReset(): Promise<void>;
  lock(): Promise<void>;
  sleep(): Promise<void>;
}

// In-memory stand-in used for development and on non-Windows machines.
export function fakeControls(onMedia?: (k: 'playPause' | 'next' | 'prev') => void): Controls {
  const st: ControlsState = { volume: 50, muted: false, brightness: 60 };
  return {
    get: async () => ({ ...st }),
    setVolume: async (l) => { st.volume = l; },
    toggleMute: async () => (st.muted = !st.muted),
    setBrightness: async (l) => { st.brightness = l; },
    media: async (k) => onMedia?.(k), gpuReset: async () => {}, lock: async () => {}, sleep: async () => {},
  };
}

const level = (a?: CmdArgs) => {
  if (!Number.isInteger(a?.level) || a!.level! < 0 || a!.level! > 100) throw new Error('Level must be a whole number between 0 and 100.');
  return a!.level!;
};

// Disruptive commands can't be repeated within cooldownMs (a double tap must not reset twice).
export function createDispatcher(c: Controls, opts: { now?: () => number; cooldownMs?: number } = {}) {
  const { now = Date.now, cooldownMs = 5000 } = opts;
  const last = new Map<string, number>();
  const guarded = async (name: string, fn: () => Promise<void>) => {
    const t = now();
    if (t - (last.get(name) ?? -Infinity) < cooldownMs) throw new Error('Please wait a few seconds before doing that again.');
    last.set(name, t);
    await fn();
  };
  return async (cmd: Cmd, args?: CmdArgs): Promise<unknown> => {
    switch (cmd) {
      case 'controls.get': return c.get();
      case 'volume.set': return c.setVolume(level(args));
      case 'mute.toggle': return c.toggleMute();
      case 'brightness.set': return c.setBrightness(level(args));
      case 'media.playPause': return c.media('playPause');
      case 'media.next': return c.media('next');
      case 'media.prev': return c.media('prev');
      case 'gpu.reset': return guarded('gpu', () => c.gpuReset());
      case 'pc.sleep': return guarded('sleep', () => c.sleep());
      case 'pc.lock': return c.lock();
    }
  };
}
