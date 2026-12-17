import { describe, it, expect } from 'vitest';
import { statusOf } from './status';
import type { Stats } from './protocol';

const base = (o: Partial<Stats> & { cpuLoad?: number; cpuTemp?: number | null; gpuLoad?: number; gpuTemp?: number } = {}): Stats => ({
  ts: 0,
  cpu: { load: o.cpuLoad ?? 5, temp: o.cpuTemp ?? null, power: null },
  ram: { used: 1, total: 2 },
  gpu: o.gpu === null ? null : { name: 'g', load: o.gpuLoad ?? 2, temp: o.gpuTemp ?? 40, vramUsed: 1, vramTotal: 2, fan: null, power: null },
  disk: null, net: { rx: 0, tx: 0 }, battery: null, procs: [],
});

describe('statusOf', () => {
  it('idle laptop is Cool', () => expect(statusOf(base()).word).toBe('Cool'));
  it('busy CPU is Working', () => expect(statusOf(base({ cpuLoad: 60 })).word).toBe('Working'));
  it('hot GPU temp is Running hot and names the part', () => {
    const s = statusOf(base({ gpuTemp: 84 }));
    expect(s.word).toBe('Running hot');
    expect(s.note).toContain('GPU 84');
  });
  it('hot CPU temp is Running hot', () => expect(statusOf(base({ cpuTemp: 90 })).word).toBe('Running hot'));
  it('no GPU and unknown CPU temp still works', () => expect(statusOf(base({ gpu: null, cpuLoad: 50 })).word).toBe('Working'));
});
