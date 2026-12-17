import { execFile } from 'node:child_process';
import type { Stats } from './protocol.ts';

type Gpu = NonNullable<Stats['gpu']>;
const num = (s: string) => (/^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null);

export function parseNvidiaSmi(out: string): Gpu | null {
  const f = out.trim().split('\n')[0]?.split(',').map((s) => s.trim()) ?? [];
  if (f.length < 7) return null;
  const [load, temp, used, total] = [num(f[1]), num(f[2]), num(f[3]), num(f[4])];
  if (load === null || temp === null || used === null || total === null) return null;
  return { name: f[0], load, temp, vramUsed: used * 1048576, vramTotal: total * 1048576, fan: num(f[5]), power: num(f[6]) };
}

const ARGS = ['--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,fan.speed,power.draw', '--format=csv,noheader,nounits'];

// null when nvidia-smi is missing or fails: the app just hides the GPU card
export const readGpu = (): Promise<Gpu | null> =>
  new Promise((resolve) =>
    execFile('nvidia-smi', ARGS, { timeout: 2000, windowsHide: true }, (err, out) => resolve(err ? null : parseNvidiaSmi(out))),
  );
