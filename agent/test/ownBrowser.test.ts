import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { closeOwnBrowser } from '../src/chrome.ts';

test('quit closes only a browser whose Rabtix profile wrote this port and address', async () => {
  const got: string[] = [];
  let port = 0;
  const http = createServer((_req, res) => res.end(JSON.stringify({ webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/mine` })));
  new WebSocketServer({ server: http }).on('connection', (ws) => ws.on('message', (m) => { got.push(String(m)); ws.close(); }));
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  port = (http.address() as { port: number }).port;
  const dir = mkdtempSync(join(tmpdir(), 'dashy-own-'));
  await closeOwnBrowser([dir], port);
  writeFileSync(join(dir, 'DevToolsActivePort'), `${port}\n/devtools/browser/other`);
  await closeOwnBrowser([dir], port);
  assert.equal(got.length, 0, "somebody else's browser");
  writeFileSync(join(dir, 'DevToolsActivePort'), `${port}\n/devtools/browser/mine\n`);
  await closeOwnBrowser([dir], port);
  assert.match(got[0], /Browser\.close/);
  http.closeAllConnections(); http.close();
});
