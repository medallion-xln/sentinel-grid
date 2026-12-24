import { build } from '../combined-experts-v1/node_modules/esbuild/lib/main.js';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const result = await build({
  absWorkingDir: root,
  entryPoints: ['index.mjs'],
  platform: 'browser',
  bundle: true,
  alias: { 'node:crypto': '../combined-experts-v1/browser-hash.mjs' },
  format: 'esm',
  target: 'es2022',
  minify: true,
  write: false,
  metafile: true,
  banner: {
    js: '/* Sentinel Grid nine-expert v4 R0 review. Includes @noble/hashes (MIT), see LICENSE-noble.txt. */',
  },
});

for (const filePath of Object.keys(result.metafile.inputs)) {
  if (/semantic-grounding|end-to-end-v1|episode\.mjs|diagnose\.mjs|local-experts-v1|train\.mjs|evaluate\.mjs|priors\//.test(filePath)) {
    throw new Error('Offline code in bundle: ' + filePath);
  }
}

mkdirSync(root + 'bundle', { recursive: true });
const contents = result.outputFiles[0].contents;
writeFileSync(root + 'bundle/nine.mjs', contents);
copyFileSync(root + '../combined-experts-v1/bundle/LICENSE-noble.txt', root + 'bundle/LICENSE-noble.txt');
const sha256 = createHash('sha256').update(contents).digest('hex');
writeFileSync(
  root + 'bundle/manifest.json',
  JSON.stringify({ version: 'nine-experts-v4', bytes: contents.length, sha256 }, null, 2) + '\n'
);
console.log(JSON.stringify({ version: 'nine-experts-v4', bytes: contents.length, sha256 }));
