// Zero-dependency bundler that compiles src/*.js + src/styles.css into a single
// standalone deployable index.html with no external requests or backend required.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const moduleOrder = [
  'src/prng.js',
  'src/math.js',
  'src/upgrades.js',
  'src/universe.js',
  'src/physics.js',
  'src/guidance.js',
  'src/missions.js',
  'src/audio.js',
  'src/renderer.js',
  'src/ui.js',
  'src/game.js',
  'src/main.js',
];

function stripModuleSyntax(code, relPath) {
  // Remove multi-line or single-line ES import statements
  let out = code.replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\s*$/gm, '');
  // Remove side-effect imports if any
  out = out.replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, '');
  // Remove trailing export { ... };
  out = out.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  // Convert exported declarations into local declarations
  out = out.replace(/^\s*export\s+default\s+/gm, '');
  out = out.replace(/^\s*export\s+(?=(?:async\s+)?(?:function|class|const|let|var)\b)/gm, '');
  // Guard against any duplicate top-level helper exports that might collide
  return `\n// ==== ${relPath} ====\n${out.trim()}\n`;
}

const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
let jsBundle = `(() => {\n'use strict';\n`;
for (const rel of moduleOrder) {
  const full = path.join(root, rel);
  const src = fs.readFileSync(full, 'utf8');
  jsBundle += stripModuleSyntax(src, rel);
}
jsBundle += `\n})();\n`;

// Escape closing </script> tags safely inside inline script
const safeJs = jsBundle.replace(/<\/script>/gi, '<\\/script>');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="theme-color" content="#070c16" />
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='6' fill='%23070c16'/><path d='M16 4l6 15-6-3-6 3z' fill='%23e8e2d0'/><path d='M13 20h6l-3 8z' fill='%23f0a830'/></svg>" />
  <title>Escape-V</title>
  <style>
${css}
  </style>
</head>
<body>
  <div id="game-root">
    <canvas id="game-canvas"></canvas>
    <div id="ui-root"></div>
  </div>
  <script>
${safeJs}
  </script>
</body>
</html>
`;

fs.writeFileSync(path.join(root, 'index.html'), html, 'utf8');
console.log(`Built standalone index.html (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KB)`);
