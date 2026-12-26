/**
 * Builds the game into one self-contained file: index.html in the project root.
 * Scripts, styles, and fonts are inlined, so it runs from any folder.
 *
 *   node scripts/build.mjs           build once
 *   node scripts/build.mjs --watch   build again after every change
 */
import { readFile, writeFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FONTS = [
  ['B612 Mono', 400, '@fontsource/b612-mono/files/b612-mono-latin-400-normal.woff2'],
  ['B612 Mono', 700, '@fontsource/b612-mono/files/b612-mono-latin-700-normal.woff2'],
  ['B612', 400, '@fontsource/b612/files/b612-latin-400-normal.woff2'],
  ['B612', 700, '@fontsource/b612/files/b612-latin-700-normal.woff2'],
];

async function fontFaces() {
  const faces = await Promise.all(FONTS.map(async ([family, weight, file]) => {
    const data = await readFile(join(root, 'node_modules', file));
    return `@font-face{font-family:"${family}";font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${data.toString('base64')}) format("woff2")}`;
  }));
  return faces.join('\n');
}

async function bundle(entry) {
  const result = await build({
    entryPoints: [join(root, entry)], bundle: true, write: false, minify: true, target: ['es2022', 'safari16'], format: 'iife', charset: 'utf8',
  });
  return result.outputFiles[0].text;
}

async function run() {
  const started = Date.now();
  const [page, script, style, fonts] = await Promise.all([
    readFile(join(root, 'src/page.html'), 'utf8'), bundle('src/main.ts'), bundle('src/ui/style.css'), fontFaces(),
  ]);
  // Functions as replacements: the code may contain `$&`.
  const html = page
    .replace('/*STYLE*/', () => fonts + style)
    .replace('/*SCRIPT*/', () => script.replaceAll('</script', '<\\/script'));
  await writeFile(join(root, 'index.html'), html);
  console.log(`index.html ${(html.length / 1024).toFixed(0)} kB in ${Date.now() - started} ms`);
}

await run();
if (process.argv.includes('--watch')) {
  let timer;
  watch(join(root, 'src'), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => run().catch((e) => console.error(e.message)), 80);
  });
}
