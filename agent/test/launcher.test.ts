import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (p: string) => readFileSync(join(root, p), 'utf8');

test('Rabtix.exe: runs the bundled node quietly with no window, and says why it stopped', () => {
  const cs = read('agent/windows/Rabtix.cs');
  for (const s of ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'agent\\\\src\\\\main.ts', '--quiet', 'CreateNoWindow = true', 'UseShellExecute = false', 'node.exe', 'last-error.txt', 'Diagnose.bat', 'MessageBox.Show']) assert.ok(cs.includes(s), s);
});

test('Start Rabtix.bat: Rabtix.exe when it is there, else the console as before', () => {
  const lines = read('agent/windows/Start Rabtix.bat').split('\r\n');
  const skip = lines.indexOf('if not exist "%~dp0Rabtix.exe" goto console');
  assert.deepEqual(lines.slice(skip + 1, skip + 4), ['start "" "%~dp0Rabtix.exe" %*', 'exit /b', ':console']);
  assert.ok(skip > -1 && skip < lines.findIndex((l) => l.startsWith('"%~dp0node.exe"')));
});

// The script runs in a copy of the tree, with stand-ins for dotnet and npm on the PATH.
function zip(dotnet: string, env: Record<string, string> = {}) {
  const t = mkdtempSync(join(tmpdir(), 'dashy-zip-'));
  for (const p of ['scripts', 'agent/src', 'agent/windows', 'agent/package.json', 'agent/package-lock.json']) cpSync(join(root, p), join(t, p), { recursive: true });
  mkdirSync(join(t, 'bin'));
  for (const [name, body] of [['dotnet', dotnet], ['npm', '']]) {
    writeFileSync(join(t, 'bin', name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(t, 'bin', name), 0o755);
  }
  const out = join(t, 'out.zip');
  const r = spawnSync('bash', [join(t, 'scripts/make-windows-zip.sh'), out], { env: { ...process.env, PATH: join(t, 'bin') + delimiter + process.env.PATH, SKIP_NODE: '1', SKIP_EXE: '', ...env }, encoding: 'utf8' });
  return { status: r.status, list: () => execFileSync('unzip', ['-Z1', out], { encoding: 'utf8' }).split('\n') };
}
const builds = 'while [ $# -gt 0 ]; do [ "$1" = -o ] && { mkdir -p "$2"; echo MZ > "$2/Rabtix.exe"; }; shift; done';

test('zip: carries Rabtix.exe, or fails', { skip: process.platform === 'win32' }, () => {
  const good = zip(builds);
  assert.equal(good.status, 0);
  assert.ok(good.list().includes('Rabtix/Rabtix.exe'));
  assert.notEqual(zip('exit 0').status, 0, 'a build that made nothing');
  assert.notEqual(zip('exit 1').status, 0);
  const skipped = zip('exit 1', { SKIP_EXE: '1' });
  assert.equal(skipped.status, 0);
  assert.ok(!skipped.list().includes('Rabtix/Rabtix.exe'));
  assert.match(read('.github/workflows/release.yml'), /Rabtix\/Rabtix\.exe/);
});
