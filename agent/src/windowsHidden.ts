// Windows side of the no-window check. The sample comes from the shared helper (winScript.ts, op 'procs'). Signatures,
// "starts with Windows" and the Defender scan each run in their own short-lived PowerShell, so they never hold up the
// helper; paths reach them on stdin as base64, never in the command line.
// UNVERIFIED on real hardware.
import { cpus, totalmem } from 'node:os';
import type { HiddenDeps, Sample, ScanResult, Signature } from './hidden.ts';
import { runPowerShell, type RunPs } from './windowsApps.ts';

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
// PowerShell 5.1 writes some lists as {value: [...], Count: n}
const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { value?: unknown }).value) ? (v as { value: unknown[] }).value : null);
const rows = (v: unknown): unknown[][] => (list(v) ?? []).map(list).filter((x) => x !== null);

export function parseSample(r: unknown, at: number): Sample {
  const o = (r ?? {}) as { procs?: unknown; windows?: unknown; gpu?: unknown };
  const procs = rows(o.procs).filter((x) => whole(x[0]) && typeof x[2] === 'string').map((x) => ({
    pid: x[0] as number, ppid: whole(x[1]) ? x[1] : 0, name: x[2] as string,
    cpuMs: whole(x[3]) ? x[3] : null, mem: whole(x[4]) ? x[4] : null, path: typeof x[5] === 'string' && x[5] ? x[5] : null,
  }));
  let gpu: Sample['gpu'] = null;
  if (list(o.gpu)) {
    const sums = new Map<string, { pid: number; engine: string; raw: number }>();
    for (const [name, raw] of rows(o.gpu)) {
      const m = /^pid_(\d+)_.*_engtype_(.*)$/i.exec(String(name));
      if (!m || !whole(raw)) continue;
      const k = `${m[1]} ${m[2]}`, e = sums.get(k) ?? { pid: Number(m[1]), engine: m[2], raw: 0 };
      e.raw += raw;
      sums.set(k, e);
    }
    gpu = [...sums.values()];
  }
  return { at, procs, windows: (list(o.windows) ?? []).filter(whole), gpu };
}

const HEAD = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$paths = @([Console]::In.ReadToEnd() -split '\\r?\\n' | Where-Object { $_.Trim() } | ForEach-Object { [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($_.Trim())) })
`;

export const signScript = `${HEAD}
$out = @()
foreach ($p in $paths) {
  try {
    $s = Get-AuthenticodeSignature -LiteralPath $p
    $subject = if ($s.SignerCertificate) { [string]$s.SignerCertificate.Subject } else { $null }
    $out += @{ status = [string]$s.Status; subject = $subject }
  } catch { $out += @{ status = 'UnknownError'; subject = $null } }
}
ConvertTo-Json -Compress -InputObject @($out)
`;

export function parseSigns(out: string, count: number): Signature[] {
  let list: unknown;
  try { list = JSON.parse(out); } catch { list = []; }
  return Array.from({ length: count }, (_, i): Signature => {
    const x = (Array.isArray(list) ? list[i] : undefined) as { status?: unknown; subject?: unknown } | undefined;
    const subject = typeof x?.subject === 'string' ? x.subject : '';
    const cn = /(?:^|, )CN=(?:"((?:[^"]|"")*)"|([^,]*))/.exec(subject);
    const publisher = (cn?.[1]?.replaceAll('""', '"') ?? cn?.[2] ?? '').slice(0, 100) || null;
    const status = x?.status === 'Valid' ? 'valid' : x?.status === 'NotSigned' ? 'unsigned'
      : x?.status === 'HashMismatch' || x?.status === 'NotTrusted' ? 'invalid' : 'unknown';
    return { status, publisher, microsoft: status === 'valid' && /(?:^|, )O=Microsoft Corporation(?:,|$)/.test(subject) };
  });
}

// Run keys, Startup folders, sign-in or start-up tasks and automatic services that name the file.
export const startupScript = `${HEAD}
$p = $paths[0]
function Has($t) { return ($t -and ([Environment]::ExpandEnvironmentVariables([string]$t).IndexOf($p, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)) }
$found = $false
foreach ($k in 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run') {
  try { $i = Get-Item -LiteralPath $k; foreach ($n in $i.GetValueNames()) { if (Has $i.GetValue($n)) { $found = $true } } } catch { }
}
try {
  $sh = New-Object -ComObject WScript.Shell
  foreach ($d in [Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup')) {
    Get-ChildItem -LiteralPath $d -Filter *.lnk | ForEach-Object { if (Has $sh.CreateShortcut($_.FullName).TargetPath) { $found = $true } }
  }
} catch { }
try { Get-ScheduledTask | Where-Object { $_.State -ne 'Disabled' -and ($_.Triggers | Where-Object { $_.CimClass.CimClassName -match 'Logon|Boot' }) } | ForEach-Object { foreach ($a in $_.Actions) { if (Has $a.Execute) { $found = $true } } } } catch { }
try { Get-CimInstance Win32_Service -Filter "StartMode='Auto'" | ForEach-Object { if (Has $_.PathName) { $found = $true } } } catch { }
if ($found) { 'yes' } else { 'no' }
`;

// Defender, this one file, looking only (-DisableRemediation): 0 = nothing found, 2 = something found or the scan failed.
export const scanScript = `${HEAD}
$p = $paths[0]
try { $f = [System.IO.File]::Open($p, 'Open', 'Read', 'ReadWrite, Delete'); $f.Close() } catch { 'unreadable'; exit }
$exe = @(Get-ChildItem -Path (Join-Path $env:ProgramData 'Microsoft\\Windows Defender\\Platform\\*\\MpCmdRun.exe') -ErrorAction SilentlyContinue | Sort-Object { $_.Directory.Name } -Descending | ForEach-Object { $_.FullName }) + (Join-Path $env:ProgramFiles 'Windows Defender\\MpCmdRun.exe') | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $exe) { 'missing'; exit }
try { $st = Get-MpComputerStatus; if (-not $st.AMServiceEnabled -or -not $st.AntivirusEnabled) { 'off'; exit } } catch { 'off'; exit }
$ErrorActionPreference = 'Continue'
$said = (& $exe -Scan -ScanType 3 -File $p -DisableRemediation | Out-String)
if ($LASTEXITCODE -eq 0) { 'clean' } elseif ($LASTEXITCODE -eq 2 -and $said -match 'Threat') { 'found' } else { 'error' }
`;

const RESULTS: readonly string[] = ['clean', 'found', 'missing', 'off', 'unreadable', 'error'];
const b64 = (paths: string[]) => paths.map((p) => Buffer.from(p, 'utf8').toString('base64')).join('\n');

export function windowsHiddenDeps(sample: () => Promise<unknown>, run: RunPs = (s, ms, input) => runPowerShell(s, ms, input)): Omit<HiddenDeps, 'alert'> {
  return {
    sample: async () => parseSample(await sample(), Date.now()),
    sign: async (paths) => parseSigns(await run(signScript, 30_000, b64(paths)), paths.length),
    startup: async (path) => { const r = (await run(startupScript, 30_000, b64([path]))).trim(); return r === 'yes' ? true : r === 'no' ? false : null; },
    scan: async (path) => {
      const r = (await run(scanScript, 110_000, b64([path]))).trim();
      return (RESULTS.includes(r) ? r : 'error') as ScanResult;
    },
    cores: cpus().length, totalMem: totalmem(), windir: process.env.SystemRoot ?? 'C:\\Windows',
  };
}
