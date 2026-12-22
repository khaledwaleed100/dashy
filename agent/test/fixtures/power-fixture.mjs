// Stands in for powershell.exe running the power watcher. argv[2] picks the behaviour. Like the real one it ends when stdin closes.
const mode = process.argv[2] ?? 'ok';
process.stdin.on('data', () => {});
process.stdin.on('end', () => process.exit(0));
const out = (s) => process.stdout.write(s);
if (mode === 'crash') process.exit(1);
if (mode === 'ok') out('power 1 80\r\nsleep\r\nresume\r\nshutdown\r\n');
if (mode === 'split') { out('sle'); setTimeout(() => out('ep\npower 0 4'), 20); setTimeout(() => out('2\n'), 40); }
if (mode === 'garbage') out(['', 'WARNING: sleep', ' sleep now', 'Sleep', 'power 2 50', 'power 1 101', 'power 1', 'power 1 -5', 'power 1 5.5', 'power x y', 'x'.repeat(100_000), 'resume', ''].join('\n'));
if (mode === 'lose') { out('power 0 55\n'); setTimeout(() => out('power unknown\n'), 30); }
if (mode === 'dies') { out('power 0 55\n'); setTimeout(() => process.exit(1), 100); }
