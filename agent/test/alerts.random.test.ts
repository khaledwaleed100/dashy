// Random days, with restarts, against a second, plainer implementation of the alert table.
import { keys } from './client.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlerts } from '../src/alerts.ts';
import type { Alert } from '../src/protocol.ts';

const S = 1000, MIN = 60_000, START = Date.UTC(2026, 11, 22);

function rng(seed: number) {
  let n = seed >>> 0;
  return () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n / 4294967296; };
}

type Temps = { cpu: number | null; gpu: number | null };

test('random days with restarts and heat episodes match a plain reading of the rules', () => {
  let alerts = 0, restarts = 0, hotTwice = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const R = rng(seed);
    const pick = <T>(a: T[]) => a[Math.floor(R() * a.length)];
    const limit = pick([70, 80, 90]), low = pick([10, 20, 50]), full = pick([60, 80, 100]);
    const settings = { hot: { on: true, limit }, low: { on: true, limit: low }, charged: { on: true, limit: full }, power: { on: true } };
    let t = START, mono = 0, state: unknown, lastId = 0;
    const got: string[] = [], want: string[] = [];
    const boot = () => {
      const engine = createAlerts({ settings, name: 'x', startId: t, now: () => t, mono: () => mono, state, saveSettings: () => {}, saveState: (s) => { state = JSON.parse(JSON.stringify(s)); } });
      engine.onAlert((a: Alert) => {
        assert.ok(a.id > lastId, `seed ${seed}: ids must rise`);
        lastId = a.id;
        got.push(`${mono / S} ${a.kind}${a.kind === 'hot' ? ` ${a.text}` : ''}`);
      });
      return engine;
    };
    let engine = boot();

    // the oracle's memory
    // ran: the engine's in-run clock, which a clock set back doesn't move backwards
    const sent: Record<string, number> = {}, ranAt: Record<string, number> = {}, fired = { cpu: false, gpu: false };
    let ran = 0;
    const seen: Partial<Record<'cpu' | 'gpu', number>> = {};
    let since: Record<'cpu' | 'gpu', number | null> = { cpu: null, gpu: null }, prev = 0;
    let readAt: number | undefined; // by the wall clock; over 10 minutes of silence ends the heat episode
    let lowArmed = true, chargedArmed = true, chargedSeen = false;
    const due = (kind: string) => ranAt[kind] === undefined || ran - ranAt[kind] >= 10 * MIN;
    const say = (kind: string, text = '') => { sent[kind] = t; ranAt[kind] = ran; want.push(`${mono / S} ${kind}${text}`); };

    const temps: Temps = { cpu: 50, gpu: 45 };
    let pct = 20 + Math.floor(R() * 70), plugged: boolean | null = R() < 0.5;
    for (let i = 0; i < 900; i++) {
      const step = R() < 0.01 ? 20 * MIN : 30 * S;
      t += step; mono += step; ran += step;
      if (R() < 0.01) {
        engine = boot(); restarts++;
        since = { cpu: null, gpu: null };
        readAt = undefined;
        chargedSeen = false; chargedArmed = true;
        for (const k of Object.keys(sent)) { if (t >= sent[k]) ranAt[k] = ran - (t - sent[k]); else delete ranAt[k]; }
        if (sent.low === undefined || t - sent.low >= 60 * MIN || t < sent.low) lowArmed = true; // told over an hour ago: say it again
        for (const p of ['cpu', 'gpu'] as const) if (fired[p]) seen[p] = t; // as if just read
      }
      if (R() < 0.01) { const c = pick([-1, 1]) * 20 * S; t += c; ran += Math.max(0, c); } // a small clock correction
      for (const part of ['cpu', 'gpu'] as const) if (R() < 0.15) temps[part] = pick([null, limit - 20, limit - 5, limit - 4, limit, limit + 3, limit + 6]);
      if (R() < 0.02) plugged = pick([true, false, null]);
      pct = Math.max(1, Math.min(100, pct + (plugged ? pick([0, 1, 2]) : -pick([0, 0, 1]))));
      engine.reading({ t, cpu: 10, cpuTemp: temps.cpu, gpu: 0, gpuTemp: temps.gpu, ram: 1, battery: { percent: pct, plugged } }, 'Prog');

      // heat
      if (readAt !== undefined && t - readAt > 10 * MIN) { fired.cpu = false; fired.gpu = false; }
      readAt = t;
      const ready: ('cpu' | 'gpu')[] = [];
      for (const part of ['cpu', 'gpu'] as const) {
        const v = temps[part];
        if (v !== null) seen[part] = t;
        if (v === null || v < limit) { since[part] = null; continue; }
        const last = since[part];
        if (last === null || t < prev || t - prev > (plugged === false ? 90 : 45) * S) since[part] = t;
        if (t - since[part]! >= 29 * S && !fired[part]) ready.push(part);
      }
      prev = t;
      const readable = [temps.cpu, temps.gpu].filter((v): v is number => v !== null);
      const unseen = (['cpu', 'gpu'] as const).some((p) => fired[p] && temps[p] === null && t - seen[p]! >= 0 && t - seen[p]! <= 2 * MIN);
      if (readable.length && !unseen && readable.every((v) => v <= limit - 5)) { fired.cpu = false; fired.gpu = false; }
      if (ready.length && due('hot')) {
        const part = ready.sort((a, b) => temps[b]! - temps[a]!)[0];
        for (const p of ready) fired[p] = true;
        if (fired.cpu && fired.gpu) hotTwice++;
        say('hot', ` ${part === 'cpu' ? 'Processor' : 'Graphics card'} at ${temps[part]} °C. Busiest: Prog.`);
      }
      // battery
      if (plugged !== null) {
        if (plugged || pct >= low + 5) lowArmed = true;
        if (!plugged && pct <= low && lowArmed && due('low')) { lowArmed = false; say('low'); }
        if (!plugged || pct <= full - 5) chargedArmed = true;
        if (!chargedSeen && plugged && pct >= full) chargedArmed = false;
        chargedSeen = true;
        if (plugged && pct >= full && chargedArmed && due('charged')) { chargedArmed = false; say('charged'); }
      }
    }
    assert.deepEqual(got, want, `seed ${seed}`);
    alerts += got.length;
  }
  assert.ok(alerts > 500 && restarts > 200 && hotTwice > 10, `${alerts} alerts, ${restarts} restarts, ${hotTwice}`);
});
