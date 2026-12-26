import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.join(__dirname, '..');

async function build() {
  console.log('Building Escape-V...');

  // Bundle JavaScript
  await esbuild.build({
    entryPoints: [path.join(projectRoot, 'build/main.js')],
    bundle: true,
    minify: true,
    outfile: path.join(projectRoot, 'dist/app.js'),
    platform: 'browser',
    target: 'es2020',
  });
  console.log('✓ JavaScript bundled');

  // Read source files
  const indexHtml = fs.readFileSync(path.join(projectRoot, 'src/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(projectRoot, 'dist/app.js'), 'utf8');
  const mainCss = fs.readFileSync(path.join(projectRoot, 'src/styles/main.css'), 'utf8');

  // Create single HTML file with embedded assets
  const output = indexHtml
    .replace(
      /<link rel="stylesheet" href="app\.css">/,
      `<style>\n${mainCss}\n</style>`
    )
    .replace(
      /<script src="app\.js"><\/script>/,
      `<script>\n${appJs}\n</script>`
    );

  fs.writeFileSync(path.join(projectRoot, 'dist/escape-v.html'), output);
  console.log('✓ Single HTML file generated: dist/escape-v.html');

  // Copy for easy testing
  fs.copyFileSync(
    path.join(projectRoot, 'dist/escape-v.html'),
    path.join(projectRoot, 'dist/index.html')
  );
  console.log('✓ Build complete!');
}

build().catch(err => {
  console.error('Build failed:', err);
  process.exit(1);
});
