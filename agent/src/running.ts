import { WebSocket } from 'ws';

// Is it Dashy that holds our port? Asked as a watcher, so it does not count as a phone there.
export function isDashyRunning(port: number, token: string, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    let limit: NodeJS.Timeout | undefined;
    const done = (yes: boolean) => { clearTimeout(limit); resolve(yes); ws.terminate(); };
    limit = setTimeout(() => done(false), timeoutMs);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token, role: 'watch' })));
    ws.on('message', (data) => done(String(data).includes('"type":"ready"')));
    ws.on('close', (code) => done(code === 1013)); // every watch place taken: still Dashy
    ws.on('error', () => done(false));
  });
}
