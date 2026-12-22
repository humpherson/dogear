// Copy lockfile-pinned OCR assets into Vite's public directory. No runtime CDN.
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const destination = new URL('../public/ocr/', import.meta.url);
await mkdir(destination, { recursive: true });
const worker = dirname(require.resolve('tesseract.js/package.json'));
const core = dirname(require.resolve('tesseract.js-core/package.json'));
const english = dirname(require.resolve('@tesseract.js-data/eng/package.json'));
await copyFile(
  join(worker, 'dist/worker.min.js'),
  new URL('worker.min.js', destination),
);
for (const name of await readdir(core)) {
  if (/\.wasm(?:\.js)?$/.test(name))
    await copyFile(join(core, name), new URL(name, destination));
}
await copyFile(
  join(english, '4.0.0_best_int/eng.traineddata.gz'),
  new URL('eng.traineddata.gz', destination),
);
await copyFile(
  join(worker, 'LICENSE.md'),
  new URL('TESSERACT-LICENSE.md', destination),
);
await copyFile(join(core, 'LICENSE'), new URL('CORE-LICENSE', destination));
