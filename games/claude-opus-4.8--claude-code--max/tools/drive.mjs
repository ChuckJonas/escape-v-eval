// Minimal Chrome DevTools Protocol driver for testing Escape-V.
// Usage: node drive.mjs <url> <outPng> <settleMs> [evalExprFile] [width] [height] [dpr]
// Launches its own headless Chrome, loads the url, lets it run, optionally
// evaluates a JS expression (from file), screenshots, and prints any console
// errors / uncaught exceptions. Keeps game code and test code separate.

import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';

const [, , url, outPng, settleMsArg, evalFile, wArg, hArg, dprArg] = process.argv;
const settleMs = parseInt(settleMsArg || '1200', 10);
const W = parseInt(wArg || '1280', 10);
const H = parseInt(hArg || '800', 10);
const DPR = parseFloat(dprArg || '1');
const port = 9000 + Math.floor(Math.random() * 1000);
const profile = `/tmp/cprof_${port}`;

const chrome = spawn('google-chrome', [
  '--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  '--disable-dev-shm-usage',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  `--force-device-scale-factor=${DPR}`,
  `--window-size=${W},${H}`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(path) {
  const res = await fetch(`http://localhost:${port}${path}`);
  return res.json();
}

async function main() {
  // Wait for chrome to be ready.
  let ver = null;
  for (let i = 0; i < 50; i++) {
    try { ver = await getJSON('/json/version'); break; } catch { await sleep(100); }
  }
  if (!ver) throw new Error('chrome did not start');
  const wsUrl = ver.webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let msgId = 0;
  const pending = new Map();
  const logs = [];
  let sessionId = null;

  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    const method = m.method;
    const p = m.params || {};
    if (method === 'Runtime.consoleAPICalled') {
      if (p.type === 'error' || p.type === 'warning') {
        logs.push(`[console.${p.type}] ` + (p.args || []).map(a => a.value ?? a.description ?? JSON.stringify(a.preview?.properties || '')).join(' '));
      }
    } else if (method === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails;
      logs.push('[exception] ' + (d.exception?.description || d.text));
    }
  };

  function send(method, params = {}, useSession = true) {
    const id = ++msgId;
    const payload = { id, method, params };
    if (useSession && sessionId) payload.sessionId = sessionId;
    return new Promise((res) => { pending.set(id, res); ws.send(JSON.stringify(payload)); });
  }

  // Attach to the page target.
  const targets = await send('Target.getTargets', {}, false);
  const pageTarget = targets.result.targetInfos.find(t => t.type === 'page');
  const att = await send('Target.attachToTarget', { targetId: pageTarget.targetId, flatten: true }, false);
  sessionId = att.result.sessionId;

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  // Precise viewport / device emulation (mobile when dpr>=2 and small).
  const mobile = (W <= 500 && DPR >= 2);
  await send('Emulation.setDeviceMetricsOverride', {
    width: W, height: H, deviceScaleFactor: DPR, mobile,
    screenWidth: W, screenHeight: H,
  });
  if (mobile) { try { await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); } catch (_) { } }

  // Navigate.
  const fileUrl = url.startsWith('http') || url.startsWith('file') ? url : `file://${url}`;
  await send('Page.navigate', { url: fileUrl });
  await sleep(settleMs);

  // Optional eval.
  if (evalFile && existsSync(evalFile)) {
    const expr = readFileSync(evalFile, 'utf8');
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) {
      logs.push('[eval-exception] ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
    } else {
      console.log('EVAL_RESULT: ' + JSON.stringify(r.result?.result?.value));
    }
  }

  // Screenshot.
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot.result?.data) writeFileSync(outPng, Buffer.from(shot.result.data, 'base64'));

  // Report.
  if (logs.length) { console.log('CONSOLE_ISSUES:\n' + logs.join('\n')); }
  else { console.log('CONSOLE_CLEAN'); }

  ws.close();
  chrome.kill('SIGKILL');
}

main().then(() => setTimeout(() => process.exit(0), 100)).catch((e) => {
  console.error('DRIVER_ERROR', e);
  chrome.kill('SIGKILL');
  process.exit(1);
});
