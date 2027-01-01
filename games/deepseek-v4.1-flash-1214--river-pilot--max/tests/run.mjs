// `npm test` entry point.
//
//   1. tests/core.mjs    — pure Node: physics, flight, missions, upgrades.
//   2. tests/browser.mjs — headless Chrome via Playwright (desktop + phone).
//                          Skips cleanly (exit 0) when Playwright/Chrome is
//                          not installed, so the suite still runs anywhere.
//
// Flags:
//   --no-browser   run only the pure-Node tests
//   --core-only    alias for --no-browser
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const flags = new Set(process.argv.slice(2));

function run(script) {
  const res = spawnSync(process.execPath, [path.join(here, script)], {
    stdio: 'inherit',
  });
  return res.status ?? 1;
}

let code = run('core.mjs');
if (flags.has('--no-browser') || flags.has('--core-only')) {
  process.exit(code);
}
if (code === 0) {
  const browserCode = run('browser.mjs');
  if (browserCode !== 0) code = browserCode;
}
process.exit(code);
