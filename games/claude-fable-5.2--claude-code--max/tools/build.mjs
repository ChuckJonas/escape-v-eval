#!/usr/bin/env node
/**
 * Builds the game into one self-contained file: index.html in the project
 * root.  Script, styles and fonts are all inlined, so the file works from any
 * folder of any web server (or straight from disk) with no other files.
 *
 *   node tools/build.mjs           release build (minified)
 *   node tools/build.mjs --dev     readable build with source maps inline
 *   node tools/build.mjs --watch   rebuild on every change under src/
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, watch, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const dev = args.has('--dev') || args.has('--watch');

/** esbuild from the project's node_modules if installed, otherwise from the PATH. */
function esbuildBinary() {
  const local = join(root, 'node_modules', '.bin', 'esbuild');
  return existsSync(local) ? local : 'esbuild';
}

function bundleScript() {
  const flags = [
    join(root, 'src', 'main.ts'),
    '--bundle',
    '--format=iife',
    '--target=es2020',
    '--charset=utf8',
    '--log-level=warning',
    ...(dev ? ['--sourcemap=inline'] : ['--minify']),
  ];
  return execFileSync(esbuildBinary(), flags, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** The stylesheet with every font file replaced by a data URI. */
function inlineStyles() {
  const css = readFileSync(join(root, 'src', 'styles.css'), 'utf8');
  return css.replace(/url\(\s*["']?\.\.\/assets\/fonts\/([^"')]+)["']?\s*\)/g, (_, file) => {
    const data = readFileSync(join(root, 'assets', 'fonts', file)).toString('base64');
    return `url(data:font/woff2;base64,${data})`;
  });
}

function build() {
  const started = Date.now();
  const page = readFileSync(join(root, 'src', 'page.html'), 'utf8');
  // A closing script tag inside the bundle would end the inline script early.
  const script = bundleScript().replace(/<\/script/gi, '<\\/script');
  const html = page.replace('/*__STYLES__*/', () => inlineStyles()).replace('/*__SCRIPT__*/', () => script);
  writeFileSync(join(root, 'index.html'), html);
  console.log(`index.html  ${(html.length / 1024).toFixed(0)} KB  ${Date.now() - started} ms`);
}

build();

if (args.has('--watch')) {
  let timer = null;
  watch(join(root, 'src'), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        build();
      } catch (err) {
        console.error(String(err.stderr || err.message || err));
      }
    }, 80);
  });
  console.log('watching src/ ...');
}
