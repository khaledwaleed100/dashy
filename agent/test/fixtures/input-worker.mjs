// Fake input helper: appends every received line (plus its pid) to the file in argv[2]; replies to key/text/release like the real script.
// key "die" exits the process; key "hang" never replies.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const file = process.argv[2];
// DASHY_FIXTURE_START_MS: a helper that is slow to become ready (the real one compiles C#); it logs one {op:'start'} line when it begins.
const startMs = Number(process.env.DASHY_FIXTURE_START_MS || 0);
if (startMs) {
  appendFileSync(file, JSON.stringify({ pid: process.pid, msg: { op: 'start' } }) + '\n');
  await new Promise((r) => setTimeout(r, startMs));
}
for await (const line of createInterface({ input: process.stdin })) {
  // "m <dx> <dy>" and "s <dx> <dy>" are the two plain lines; everything else is JSON
  const m = /^([ms]) (-?\d+) (-?\d+)$/.exec(line);
  const r = m ? { op: m[1] === 'm' ? 'move' : 'scroll', dx: Number(m[2]), dy: Number(m[3]) } : JSON.parse(line);
  appendFileSync(file, JSON.stringify({ pid: process.pid, ...(m ? { raw: line } : {}), msg: r }) + '\n');
  if (r.op === 'key' && r.key === 'die') process.exit(1);
  if (r.op === 'key' && r.key === 'hang') continue;
  if (r.op === 'key' || r.op === 'text' || r.op === 'release') console.log(JSON.stringify({ id: r.id, ok: true }));
}
