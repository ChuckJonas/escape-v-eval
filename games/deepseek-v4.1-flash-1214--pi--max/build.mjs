// Build Escape-V into a single self-contained index.html.
// Usage: node build.mjs
import fs from 'node:fs';
import path from 'node:path';
const root = process.cwd();
const order = ['util.js', 'data.js', 'universe.js', 'physics.js', 'missions.js', 'audio.js', 'render.js', 'ui.js', 'main.js'];
let js = '"use strict";\n(function () {\n';
for (const f of order) {
  const code = fs.readFileSync(path.join(root, 'src', f), 'utf8');
  js += `\n/* ===== ${f} ===== */\n` + code + '\n';
}
js += '\n})();\n';
const css = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');
let html = fs.readFileSync(path.join(root, 'index.template.html'), 'utf8');
html = html.replace('/*__CSS__*/', () => css);
html = html.replace('/*__JS__*/', () => js);
fs.writeFileSync(path.join(root, 'index.html'), html);
console.log('Built index.html', (html.length / 1024).toFixed(1) + ' KB');
