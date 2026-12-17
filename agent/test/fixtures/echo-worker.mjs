// Fake worker: reads {id, op, level} lines, answers per op.
import { createInterface } from 'node:readline';
for await (const line of createInterface({ input: process.stdin })) {
  const r = JSON.parse(line);
  if (r.op === 'die') process.exit(1);
  if (r.op === 'hang') continue;
  const out = r.op === 'fail' ? { id: r.id, ok: false, error: 'nope' } : { id: r.id, ok: true, data: { op: r.op, level: r.level, text: r.text } };
  console.log(JSON.stringify(out));
}
