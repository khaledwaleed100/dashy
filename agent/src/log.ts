// Rabtix.exe shows no console, so what Rabtix prints also goes to rabtix.log beside the config: at most 1 MB, plus one
// older file. The pairing token and code and network addresses never get in.
import { appendFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'node:util';

/** The time that opens a line in Rabtix's window and log. */
export const stamp = () => `[${new Date().toLocaleTimeString()}]`;

const MAX = 1024 * 1024;
const IPV4 = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;

export function redact(text: string, secrets: string[]): string {
  // longest first: the pairing code holds the token
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) if (s.length >= 6) text = text.split(s).join('[hidden]');
  return text.replace(IPV4, '[address]');
}

type Sink = Pick<Console, 'log' | 'warn' | 'error'>;

export function installLog(agentDir: string, o: { secrets: () => string[]; console?: Sink }) {
  const out = o.console ?? console;
  const file = join(agentDir, 'rabtix.log');
  const write = (text: string) => {
    try {
      let line = Buffer.from(`${new Date().toISOString()} ${redact(text, o.secrets())}\n`);
      if (line.length > MAX) line = line.subarray(0, MAX);
      let size = 0;
      try { size = statSync(file).size; } catch { /* not there yet */ }
      if (size + line.length > MAX) renameSync(file, join(agentDir, 'rabtix.old.log'));
      appendFileSync(file, line);
    } catch { /* the log must never stop Rabtix */ }
  };
  for (const name of ['log', 'warn', 'error'] as const) {
    const print = out[name].bind(out);
    out[name] = (...args: unknown[]) => { print(...args); write(format(...args)); };
  }
  return {
    // Why Rabtix could not start: Rabtix.exe shows this in a Windows message.
    fatal(reason: string) {
      out.error(reason);
      try { writeFileSync(join(agentDir, 'last-error.txt'), redact(reason, o.secrets()), 'utf8'); } catch { /* Rabtix.exe has a general line */ }
    },
  };
}
