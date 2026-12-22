// Fake input helper: appends every received line (plus its pid) to the file in argv[2]; replies to key/text/release like the real script.
// key "die" exits the process; key "hang" never replies.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const file = process.argv[2];
for await (const line of createInterface({ input: process.stdin })) {
  appendFileSync(file, JSON.stringify({ pid: process.pid, msg: JSON.parse(line) }) + '\n');
  const r = JSON.parse(line);
  if (r.op === 'key' && r.key === 'die') process.exit(1);
  if (r.op === 'key' && r.key === 'hang') continue;
  if (r.op === 'key' || r.op === 'text' || r.op === 'release') console.log(JSON.stringify({ id: r.id, ok: true }));
}
