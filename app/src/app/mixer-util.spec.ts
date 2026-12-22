import { mergeMixer, type LocalMix } from './mixer-util';
import type { MixerApp } from './protocol';

const row = (app: string, volume: number): MixerApp => ({ app, name: app, volume, muted: false, active: true });
const L = (m: Record<string, LocalMix>) => new Map(Object.entries(m));

describe('mergeMixer', () => {
  it('keeps the local volume for a program changed 500 ms ago', () => {
    expect(mergeMixer([row('chrome', 10)], L({ chrome: { at: 1000, volume: 70 } }), 1500)[0].volume).toBe(70);
  });
  it('takes the laptop volume for one changed 2000 ms ago or never', () => {
    const out = mergeMixer([row('chrome', 10), row('spotify', 20)], L({ chrome: { at: 0, volume: 70 } }), 2000);
    expect(out.map((r) => r.volume)).toEqual([10, 20]);
  });
  it('at exactly holdMs the laptop value wins; just inside it the local one does', () => {
    expect(mergeMixer([row('a', 10)], L({ a: { at: 0, volume: 70 } }), 1500)[0].volume).toBe(10);
    expect(mergeMixer([row('a', 10)], L({ a: { at: 0, volume: 70 } }), 1499)[0].volume).toBe(70);
    expect(mergeMixer([row('a', 10)], L({ a: { at: 0, volume: 70 } }), 1000, 1000)[0].volume).toBe(10);
  });
  it('a held program always keeps its local volume, however old', () => {
    expect(mergeMixer([row('a', 10)], L({ a: { at: 0, volume: 70, held: true } }), 99999)[0].volume).toBe(70);
  });
  it('drops programs that disappeared and does not mutate inputs', () => {
    const rows = [row('spotify', 20)];
    const local = L({ chrome: { at: 1000, volume: 70 }, spotify: { at: 1000, volume: 33 } });
    const out = mergeMixer(rows, local, 1200);
    expect(out.map((r) => r.app)).toEqual(['spotify']);
    expect(out[0].volume).toBe(33);
    expect(out[0]).not.toBe(rows[0]);
    expect(rows[0].volume).toBe(20);
    expect(local.size).toBe(2);
    expect(local.get('spotify')).toEqual({ at: 1000, volume: 33 });
  });
});
