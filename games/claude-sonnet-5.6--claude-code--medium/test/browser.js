// Minimal Chrome DevTools driver (no dependencies). Serves the game folder, opens
// it in headless Chrome and runs a scenario script.
//   node test/browser.js <scenario.js> [desktop|phone]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname, resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
// Served from a sub-folder, to prove the game works from any path.
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]).replace(/^\/some\/folder\//, '');
  try {
    const file = join(root, path || 'index.html');
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const profile = await mkdtemp(join(tmpdir(), 'chrome-'));
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--autoplay-policy=no-user-gesture-required', 'about:blank']);
const port = await new Promise((r) => chrome.stderr.on('data', (d) => { const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(d); if (m) r(m[1]); }));
const [target] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map(), errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type !== 'log') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(`${m.params.entry.text} ${m.params.entry.url}`);
};
const send = (method, params = {}) => new Promise((r, j) => {
  pending.set(++id, (m) => (m.error ? j(new Error(`${method}: ${m.error.message}`)) : r(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});

const phone = process.argv[3] === 'phone';
const size = process.argv[3] === 'landscape' ? [844, 390, 3, true] : phone ? [390, 844, 3, true] : [1920, 1080, 1, false];
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: size[2], mobile: size[3] });
if (size[3]) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/some/folder/index.html` });
await new Promise((r) => setTimeout(r, 1200));

export const page = {
  size, errors,
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  async eval(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception.description);
    return r.result.value;
  },
  async shot(name) {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(`/tmp/${name}.png`, Buffer.from(r.data, 'base64'));
  },
  async key(code, down) {
    const key = { Space: ' ', Enter: 'Enter', Escape: 'Escape', Tab: 'Tab' }[code] || code.replace('Key', '').toLowerCase();
    const vk = { Space: 32, Enter: 13, Escape: 27, Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, KeyT: 84, KeyV: 86, KeyS: 83, KeyW: 87 }[code] || 0;
    const text = code === 'Enter' ? '\r' : code === 'Space' ? ' ' : undefined;
    await send('Input.dispatchKeyEvent', { type: down ? (text ? 'keyDown' : 'rawKeyDown') : 'keyUp', code, key, windowsVirtualKeyCode: vk, text: down ? text : undefined });
  },
  async press(code, ms = 60) { await this.key(code, true); await this.wait(ms); await this.key(code, false); },
  /** Touch points: [{x,y,id}] held together. */
  touch: (type, points) => send('Input.dispatchTouchEvent', { type, touchPoints: points }),
  async center(selector) { return this.eval(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height}})()`); },
  async tap(selector) {
    const c = await this.center(selector);
    if (size[3]) { await this.touch('touchStart', [{ x: c.x, y: c.y, id: 1 }]); await this.wait(60); await this.touch('touchEnd', []); }
    else {
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: c.x, y: c.y, button: 'left', clickCount: 1 });
    }
    await this.wait(150);
  },
};

try {
  await (await import(resolve(process.argv[2]))).default(page);
} catch (err) { console.log('SCENARIO ERROR', err.message); process.exitCode = 1; }
console.log(errors.length ? `page errors:\n${errors.slice(0, 8).join('\n')}` : 'no page errors');
chrome.kill(); server.close(); ws.close();
