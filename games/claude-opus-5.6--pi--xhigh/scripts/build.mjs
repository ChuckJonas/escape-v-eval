/**
 * Bundles the game into one file, index.html, with the code, the styles, and
 * the fonts inside. The file runs from any folder on a web server.
 */
import { build, context } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
const root = new URL('..', import.meta.url).pathname;

const writePage = {
  name: 'write-page',
  setup(b) {
    b.onEnd(async (result) => {
      if (result.errors.length) return;
      const text = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext))?.text ?? '';
      const template = await readFile(`${root}src/index.html`, 'utf8');
      const page = template
        .replace('/*STYLES*/', () => text('.css'))
        .replace('/*SCRIPT*/', () => text('.js').replaceAll('</script', '<\\/script'));
      await writeFile(`${root}index.html`, page);
      console.log(`index.html: ${(page.length / 1024).toFixed(0)} kB`);
    });
  },
};

const options = {
  entryPoints: [`${root}src/main.ts`],
  bundle: true,
  write: false,
  outdir: `${root}build`,
  format: 'iife',
  target: ['es2022', 'chrome100', 'safari16', 'firefox110'],
  minify: !watch,
  legalComments: 'none',
  loader: { '.woff2': 'dataurl' },
  plugins: [writePage],
};

if (watch) await (await context(options)).watch();
else await build(options);
