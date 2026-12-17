import type { Stats } from './protocol';

// Plain-language summary shown in the middle of the rings.
export function statusOf(s: Stats): { word: 'Cool' | 'Working' | 'Running hot'; note: string } {
  const cpuT = s.cpu.temp ?? 0, gpuT = s.gpu?.temp ?? 0;
  if (cpuT >= 85 || gpuT >= 82) {
    return { word: 'Running hot', note: cpuT >= 85 ? `CPU ${cpuT}°C` : `GPU ${gpuT}°C` };
  }
  if (Math.max(s.cpu.load, s.gpu?.load ?? 0) >= 30) return { word: 'Working', note: 'Temps are fine' };
  return { word: 'Cool', note: 'Nothing heavy running' };
}
