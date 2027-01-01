// Escape-V build: bundle src/main.js and inline CSS + fonts into one index.html.
//
//   node build.mjs
//
// Output: ./index.html — self-contained, works from any folder (file:// or http).
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));

async function loadEsbuild() {
  try {
    const mod = await import('esbuild');
    return mod.build ? mod : mod.default;
  } catch {
    const mod = await import('/usr/local/lib/node_modules/esbuild/lib/main.js');
    return mod.build ? mod : mod.default;
  }
}

function dataUrl(buf, mime) {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

async function main() {
  const template = await readFile(path.join(root, 'src/index.template.html'), 'utf8');
  let css = await readFile(path.join(root, 'src/style.css'), 'utf8');

  const fontFiles = {
    __FONT_GROTESK__: 'space-grotesk.woff2',
    __FONT_PLEX400__: 'plex-mono-400.woff2',
    __FONT_PLEX500__: 'plex-mono-500.woff2',
    __FONT_PLEX600__: 'plex-mono-600.woff2',
  };
  for (const [token, file] of Object.entries(fontFiles)) {
    const buf = await readFile(path.join(root, 'assets/fonts', file));
    css = css.replaceAll(token, dataUrl(buf, 'font/woff2'));
  }
  css = css.replace(/<\/style/gi, '<\\/style');

  const esbuild = await loadEsbuild();
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/main.js')],
    bundle: true,
    format: 'iife',
    target: 'es2020',
    minify: true,
    write: false,
    legalComments: 'none',
    logLevel: 'warning',
  });
  let js = result.outputFiles[0].text;
  js = js.replace(/<\/script/gi, '<\\/script');

  const html = template
    .replace('/*__STYLE__*/', () => css)
    .replace('/*__APP__*/', () => js);
  await writeFile(path.join(root, 'index.html'), html, 'utf8');
  const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`built index.html (${kb} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
