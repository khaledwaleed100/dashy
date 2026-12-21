import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import QRCode from 'qrcode';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// A big, scannable QR in the browser: the console's block-character QR is hard to scan on Windows.
export async function pairingHtml(payload: string): Promise<string> {
  const svg = await QRCode.toString(payload, { type: 'svg', margin: 2, color: { dark: '#04100c', light: '#ffffff' } });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pair your phone</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#04100c;color:#e8fff6;font:16px/1.5 system-ui,sans-serif}
main{max-width:460px;padding:32px;text-align:center}h1{margin:0 0 8px;font-size:30px}ol{text-align:left;color:#85a196;padding-left:20px}
.qr{width:min(78vw,340px);margin:24px auto;border-radius:20px;overflow:hidden;box-shadow:0 0 60px #2dffb255}.qr svg{display:block;width:100%;height:auto}
details{color:#85a196;text-align:left}code{display:block;margin-top:8px;padding:12px;border-radius:12px;background:#0b1a14;color:#e8fff6;word-break:break-all;user-select:all}</style></head>
<body><main><h1>Pair your phone</h1><p>Both devices must be on the same Wi‑Fi.</p>
<p id="live" aria-live="polite" style="color:#85a196">Waiting for your phone…</p>
<div class="qr">${svg}</div>
<ol><li>Open the Dashy app on your phone.</li><li>Tap <b>Scan QR code</b> and point it at this screen.</li><li>Done. You can close this tab; Dashy keeps running in the other window.</li></ol>
<details><summary>Can't scan? Paste this code instead</summary><code>${esc(payload)}</code></details></main>
<script>
(function(){var el=document.getElementById('live'),done=false;
function tick(){if(done)return;fetch('/status',{cache:'no-store'}).then(function(r){return r.json()}).then(function(s){
if(s&&s.phones>0){done=true;el.textContent='Phone connected \u2713 \u2014 you can close this tab';el.style.color='#2dffb2';}}).catch(function(){});}
setInterval(tick,1000);tick();})();
</script></body></html>`;
}

// Loopback only: the page shows the pairing token, so nothing else on the network may fetch it.
// Returns null if the port is taken (the console still prints the code).
export function startPairingPage(payload: string, port = 8788, status: () => { phones: number } = () => ({ phones: 0 })): Promise<{ url: string; close(): Promise<void> } | null> {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      if (req.url === '/status') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ phones: status().phones }));
        return;
      }
      if (req.url !== '/') { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(await pairingHtml(payload));
    });
    server.once('error', () => resolve(null));
    server.listen(port, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`,
        close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
      }),
    );
  });
}

export function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
