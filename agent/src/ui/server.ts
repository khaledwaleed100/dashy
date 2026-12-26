// The window's page and API, on 127.0.0.1 only. A website open in the laptop's browser must not be able to read
// the pairing code or press a button, so every /api/ request needs this run's key, and Host and Origin are checked.
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { UiApi } from './api.ts';
import { PHOTO_BIG, PHOTO_MAX } from '../look.ts';

const PAGE = join(dirname(fileURLToPath(import.meta.url)), 'page');
const STATIC: Record<string, [file: string, type: string]> = {
  '/': ['index.html', 'text/html'], '/app.css': ['app.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'],
  // Barlow (Latin), bundled; other scripts fall back to Windows' own. Licence: fonts/OFL.txt
  '/fonts/barlow-400.woff2': ['fonts/barlow-latin-400-normal.woff2', 'font/woff2'],
  '/fonts/barlow-600.woff2': ['fonts/barlow-latin-600-normal.woff2', 'font/woff2'],
  '/fonts/barlow-condensed-700.woff2': ['fonts/barlow-condensed-latin-700-normal.woff2', 'font/woff2'],
};
const HEADERS = {
  'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; font-src 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
};
const MAX_BODY = 65_536;
const DROP = /^\/api\/send\/drop\/([0-9a-f]{24})\/(\d{1,3})$/;

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    if ((size += (c as Buffer).length) > MAX_BODY) throw new Error("That request isn't valid.");
    chunks.push(c as Buffer);
  }
  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch { /* below */ }
  throw new Error("That request isn't valid.");
}

// The bytes of a PUT. Stopping early keeps the request open, so that the answer still gets back.
const bytes = (req: IncomingMessage): AsyncIterable<Buffer> => req.iterator({ destroyOnReturn: false });

async function readPhoto(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of bytes(req)) {
    if ((size += c.length) > PHOTO_MAX) throw new Error(PHOTO_BIG);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

export type UiServer = { url: string; port: number; key: string; close(): Promise<void> };

// url is what the window opens. It holds the key: never log it. null if nothing could listen.
export function startUiServer(deps: { api: UiApi; agentDir: string; pageDir?: string }, port = 8788): Promise<UiServer | null> {
  const key = randomBytes(24).toString('hex');
  const right = (given: unknown) => typeof given === 'string' && given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));
  let host = '';

  const reply = (res: ServerResponse, status: number, body: string | Buffer, type = 'text/plain') =>
    void res.writeHead(status, { ...HEADERS, 'Content-Type': type.startsWith('font/') ? type : `${type}; charset=utf-8` }).end(body);
  const json = (res: ServerResponse, status: number, v: unknown) => reply(res, status, JSON.stringify(v), 'application/json');

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const { origin } = req.headers;
    if (req.headers.host !== host || (origin !== undefined && origin !== `http://${host}`)) return reply(res, 403, 'Refused');
    const path = (req.url ?? '').split('?')[0];
    if (!path.startsWith('/api/')) {
      const file = req.method === 'GET' && Object.hasOwn(STATIC, path) ? STATIC[path] : null;
      const data = file && await readFile(join(deps.pageDir ?? PAGE, file[0])).catch(() => null);
      return data ? reply(res, 200, data, file[1]) : reply(res, 404, 'Not found');
    }
    if (!right(req.headers['x-rabtix-key'])) return reply(res, 403, 'Refused');
    try {
      if (req.method === 'GET' && path === '/api/state') return json(res, 200, await deps.api.state(String(req.headers['x-rabtix-window'] ?? '')));
      if (req.method === 'GET' && path === '/api/photo') {
        const photo = await deps.api.photo();
        return photo ? void res.writeHead(200, { ...HEADERS, 'Content-Type': 'image/jpeg' }).end(photo) : reply(res, 404, 'Not found');
      }
      if (req.method === 'PUT') { // the two routes whose body is a file
        const drop = DROP.exec(path), length = req.headers['content-length'];
        if (drop) {
          await deps.api.upload(drop[1], Number(drop[2]), bytes(req), { length: length === undefined ? undefined : Number(length), abort: () => req.destroy() });
          return json(res, 200, { ok: true });
        }
        if (path === '/api/photo') return json(res, 200, { ok: true, data: await deps.api.setPhoto(await readPhoto(req)) });
        return reply(res, 404, 'Not found');
      }
      if (req.method !== 'POST' || !Object.hasOwn(deps.api.actions, path)) return reply(res, 404, 'Not found');
      const data = await deps.api.actions[path](await readBody(req));
      json(res, 200, { ok: true, data });
    } catch (e) {
      req.resume(); // what was not read yet is thrown away
      const system = (e as NodeJS.ErrnoException).code !== undefined; // those messages can hold paths
      json(res, 200, { ok: false, error: system ? "That didn't work. Try again." : (e as Error).message });
    }
  }

  return new Promise((resolve) => {
    const server = createServer((req, res) => void handle(req, res).catch(() => res.destroy()));
    server.requestTimeout = 0; // a dropped file of many GB takes as long as it takes (127.0.0.1 only)
    const file = join(deps.agentDir, 'ui.json');
    const forget = () => { try { rmSync(file, { force: true }); } catch { /* the next start writes it again */ } };
    let retried = false;
    server.on('error', () => {
      if (server.listening) return;
      if (retried) return resolve(null);
      retried = true;
      server.listen(0, '127.0.0.1'); // the usual port is taken: any free one
    });
    server.once('listening', () => {
      const bound = (server.address() as { port: number }).port;
      host = `127.0.0.1:${bound}`;
      // for a second launch, which asks this one to bring its window up
      try { writeFileSync(file, JSON.stringify({ port: bound, key }), { mode: 0o600 }); } catch { console.warn('Could not write ui.json: starting Rabtix again will not bring this window up.'); }
      process.on('exit', forget);
      resolve({
        url: `http://${host}/#k=${key}`, port: bound, key,
        close: () => new Promise<void>((r) => { process.off('exit', forget); forget(); server.closeAllConnections(); server.close(() => r()); }),
      });
    });
    server.listen(port, '127.0.0.1');
  });
}

// From a second launch: ask the running Rabtix to bring its window up. false if it couldn't be asked.
export async function askToShow(agentDir: string): Promise<boolean> {
  try {
    const { port, key } = JSON.parse(readFileSync(join(agentDir, 'ui.json'), 'utf8')) as { port: number; key: string };
    if (!Number.isInteger(port)) return false;
    const r = await fetch(`http://127.0.0.1:${port}/api/show`, { method: 'POST', headers: { 'X-Rabtix-Key': key }, body: '{}', signal: AbortSignal.timeout(3000) });
    return ((await r.json()) as { ok?: unknown }).ok === true;
  } catch { return false; }
}

export function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
