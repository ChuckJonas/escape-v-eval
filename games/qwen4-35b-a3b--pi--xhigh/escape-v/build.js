#!/usr/bin/env node
// Build ESCAPE-V into a single self-contained index.html.
// Usage: node build.js
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, 'src');
const OUT = path.join(__dirname, 'index.html');

const jsFiles = fs.readdirSync(SRC).filter(f => f.endsWith('.js')).sort();
const css = fs.readFileSync(path.join(SRC, 'style.css'), 'utf8');

let js = '';
for (const f of jsFiles) {
  const src = fs.readFileSync(path.join(SRC, f), 'utf8');
  js += '\n/* ==== ' + f + ' ==== */\n' + src;
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#04060d">
<meta name="description" content="Escape-V — a 2D space roguelike with real gravity, endless procedural star systems, and a ship that can always be lost.">
<title>ESCAPE-V</title>
<style>
${css}
</style>
</head>
<body>
<canvas id="game"></canvas>
<div id="hud"></div>
<div id="touch"></div>
<div id="overlays"></div>
<script>
(function () {
'use strict';
${js}
})();
</script>
</body>
</html>
`;

fs.writeFileSync(OUT, html);
console.log('Wrote ' + OUT + ' (' + (html.length / 1024).toFixed(1) + ' KB) from ' + jsFiles.length + ' js files.');