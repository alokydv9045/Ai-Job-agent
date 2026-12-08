import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';

const distDir = path.resolve('dist');
fs.mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: {
    'service-worker': 'src/background/service-worker.ts',
    content: 'src/content/linkedin.ts',
    popup: 'src/popup/popup.ts',
    options: 'src/options/options.ts'
  },
  bundle: true,
  outdir: distDir,
  format: 'esm',
  target: 'chrome120',
  sourcemap: false,
  minify: false
});

for (const file of ['manifest.json']) {
  fs.copyFileSync(file, path.join(distDir, file));
}
for (const [src, dest] of [
  ['src/popup/popup.html', 'popup.html'],
  ['src/options/options.html', 'options.html'],
  ['src/styles/ext.css', 'ext.css']
]) {
  fs.copyFileSync(src, path.join(distDir, dest));
}

fs.cpSync('assets', path.join(distDir, 'assets'), { recursive: true });
console.log('Built Chrome extension into dist/');
