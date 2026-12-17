// Run by "Diagnose.bat". Prints what Windows tells Dashy about media players, whether Arabic text survives the
// trip through the PowerShell helper, and how long Boost takes, and saves it as dashy-diagnostics.txt to send to support.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ARABIC_SAMPLE = 'مرحبا بالعالم ✓';

type Diag = { powershell: string; os: string; outEnc: string; inEnc: string; mediaApi: boolean; echo: string;
  sessions: { app: string; status: string; title: string; artist: string; album: string }[] };

export function formatDiagnostics(d: Diag, boost: { boostMs: number; boostFreed: number } | null): string {
  const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`;
  const sessions = Array.isArray(d.sessions) ? d.sessions : d.sessions ? [d.sessions as never] : [];
  return [
    `Dashy diagnostics ${new Date().toISOString()}`,
    `Windows: ${d.os}   PowerShell: ${d.powershell}`,
    `Helper text encoding: out=${d.outEnc} in=${d.inEnc}`,
    `Arabic round trip: ${d.echo === ARABIC_SAMPLE ? 'PASS' : 'FAIL'}  (sent "${ARABIC_SAMPLE}", got back "${d.echo}")`,
    `Windows media controls available: ${d.mediaApi ? 'yes' : 'NO'}`,
    sessions.length
      ? `Media players reporting (${sessions.length}):\n` + sessions.map((s) => `  - ${s.app}  [${s.status}]  title="${s.title}"  artist="${s.artist}"  album="${s.album}"`).join('\n')
      : 'No media players are reporting. Start playing something in the player you use, then run this again.',
    boost ? `Boost: ${boost.boostMs} ms, freed ${gb(boost.boostFreed)}` : 'Boost: not run',
  ].join('\n');
}

async function main() {
  if (process.platform !== 'win32') { console.log('Diagnose only works on Windows.'); return; }
  const { createWindowsWorker, windowsBackend } = await import('./windows.ts');
  const w = createWindowsWorker();
  console.log('Checking… (start playing something first if you want it listed)');
  const d = (await w.call('diag', undefined, { text: ARABIC_SAMPLE })) as Diag;
  w.close();
  let boost: { boostMs: number; boostFreed: number } | null = null;
  try {
    const t0 = Date.now();
    const r = await windowsBackend().controls.boost();
    boost = { boostMs: Date.now() - t0, boostFreed: r.freed };
  } catch (e) { console.log('Boost failed:', (e as Error).message); }
  const text = formatDiagnostics(d, boost);
  console.log('\n' + text);
  writeFileSync('dashy-diagnostics.txt', '\uFEFF' + text, 'utf8');
  console.log('\nSaved as dashy-diagnostics.txt in this folder. Copy its contents and send them over.');
  process.exit(0);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e); process.exit(1); });
