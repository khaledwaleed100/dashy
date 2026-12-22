// Stands in for powershell.exe running the capture script. argv[2] picks the behaviour; the request arrives as one base64 JSON line on stdin.
const mode = process.argv[2] ?? 'ok';
let raw = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) { raw += chunk; if (raw.includes('\n')) break; }
const req = JSON.parse(Buffer.from(raw.trim(), 'base64').toString('utf8'));
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwA=';
const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');
process.stderr.write('C:\\secret\\path.ps1: something went wrong\n'); // stderr is ignored by the agent
if (mode === 'hang') { setInterval(() => {}, 1000); await new Promise(() => {}); }
else if (mode.startsWith('slow:')) await new Promise((r) => setTimeout(r, Number(mode.slice(5))));
if (mode === 'exit1') { say({ ok: false, error: 'capture failed', stage: 'encode', type: 'ExternalException' }); process.exit(1); }
if (mode === 'exit7') process.exit(7);
if (mode === 'noscreen') { say({ ok: false, error: 'capture failed', stage: 'noscreen', type: 'RuntimeException' }); process.exit(1); }
if (mode === 'hostile') { say({ ok: false, error: 'x', stage: 'C:\\secret\\path', type: 'bad type!' }); process.exit(1); }
if (mode === 'exit1ok') { say({ ok: true, screens: [{ id: 0, name: 'Screen 1', w: 10, h: 10, primary: true }] }); process.exit(1); }
if (mode === 'garbage') { process.stdout.write('this is not json\n'); process.exit(0); }
if (mode === 'empty') process.exit(0);
if (mode === 'okfalse') { say({ ok: false, error: 'capture failed' }); process.exit(0); }
if (mode === 'big') { const chunk = 'A'.repeat(1024 * 1024); for (let i = 0; i < 12; i++) process.stdout.write(chunk); await new Promise((r) => setTimeout(r, 5000)); process.exit(0); }
if (mode === 'badjpeg') { say({ ok: true, jpeg: 'data:image/png;base64,AAAA', w: 10, h: 10 }); process.exit(0); }
if (mode === 'bom') process.stdout.write('\uFEFF');
if (mode === 'noisy') process.stdout.write('WARNING: something\n');
if (req.op === 'list') say({ ok: true, screens: mode === 'one' ? { id: 0, name: 'Screen 1', w: 1920, h: 1080, primary: true } : [{ id: 0, name: 'Screen 1', w: 1920, h: 1080, primary: true }, { id: 1, name: 'Screen 2', w: 2560, h: 1440, primary: false }, { id: -1, name: 'bad', w: 1, h: 1 }, { id: 2, w: 0, h: 1 }] });
else say({ ok: true, jpeg: JPEG, w: req.maxSide, h: (req.screenId ?? 0) + 1, quality: req.quality });
process.exit(0);
