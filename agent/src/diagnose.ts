// Run by "Diagnose.bat". Prints what Windows tells Rabtix about media players, whether Arabic text survives the
// trip through the PowerShell helper, and how long Boost takes, and saves it as rabtix-diagnostics.txt to send to support.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ARABIC_SAMPLE = 'مرحبا بالعالم ✓';

type Diag = { powershell: string; os: string; outEnc: string; inEnc: string; mediaApi: boolean; echo: string;
  sessions: { app: string; status: string; title: string; artist: string; album: string }[] };

export function formatDiagnostics(d: Diag, boost: { boostMs: number; boostFreed: number } | null): string {
  const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`;
  const sessions = Array.isArray(d.sessions) ? d.sessions : d.sessions ? [d.sessions as never] : [];
  return [
    `Rabtix diagnostics ${new Date().toISOString()}`,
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

// What Rabtix last printed (rabtix.log never holds the pairing code or an address).
export function logTail(agentDir: string, lines = 40): string {
  try { return `Last lines of rabtix.log:\n${readFileSync(`${agentDir}/rabtix.log`, 'utf8').trimEnd().split('\n').slice(-lines).join('\n')}`; }
  catch { return 'No rabtix.log yet.'; }
}

async function main() {
  const tail = logTail(fileURLToPath(new URL('..', import.meta.url)));
  console.log(tail + '\n'); // first: it stays readable if a check below fails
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
  writeFileSync('rabtix-diagnostics.txt', `\uFEFF${text}\n\n${tail}`, 'utf8');
  console.log('\nSaved as rabtix-diagnostics.txt in this folder. Copy its contents and send them over.');
  process.exit(0);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e); process.exit(1); });
