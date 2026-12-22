import { mergeMixer } from './mixer-util';
import type { MixerApp } from './protocol';

const row = (app: string, volume: number): MixerApp => ({ app, name: app, volume, muted: false, active: true });

describe('mergeMixer', () => {
  const cur = [row('chrome', 70), row('spotify', 30)];
  it('keeps the local volume for a program changed 500 ms ago', () => {
    const out = mergeMixer([row('chrome', 10)], new Map([['chrome', 1000]]), 1500, 1500, cur);
    expect(out[0].volume).toBe(70);
  });
  it('takes the laptop volume for one changed 2000 ms ago or never', () => {
    const out = mergeMixer([row('chrome', 10), row('spotify', 20)], new Map([['chrome', 0]]), 2000, 1500, cur);
    expect(out.map((r) => r.volume)).toEqual([10, 20]);
  });
  it('drops programs that disappeared and does not mutate inputs', () => {
    const rows = [row('spotify', 20)];
    const local = new Map([['chrome', 1000], ['spotify', 1000]]);
    const out = mergeMixer(rows, local, 1200, 1500, cur);
    expect(out.map((r) => r.app)).toEqual(['spotify']);
    expect(out[0]).not.toBe(rows[0]);
    expect(rows[0].volume).toBe(20);
    expect(cur[1].volume).toBe(30);
    expect(local.size).toBe(2);
  });
});
