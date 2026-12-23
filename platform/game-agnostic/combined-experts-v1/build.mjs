import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.',import.meta.url));
const result = await build({
  absWorkingDir: root, entryPoints: ['index.mjs'], platform: 'browser', bundle:true,
  alias: { 'node:crypto': './browser-hash.mjs' }, format:'esm', target:'es2022', minify:true,
  write:false, metafile:true, banner: { js:'/* Sentinel Grid combined R0 review. Includes @noble/hashes (MIT), see LICENSE-noble.txt. */' },
});
for (const file of Object.keys(result.metafile.inputs))
  if (/semantic-grounding|corpus\.mjs|evaluate\.mjs|learning\.mjs|local-experts-v1|fit\.mjs/.test(file))
    throw Error('Offline code in bundle: ' + file);
const out = new URL('bundle/',import.meta.url);
mkdirSync(out,{ recursive:true });
writeFileSync(new URL('combined.mjs',out),result.outputFiles[0].contents);
writeFileSync(new URL('LICENSE-noble.txt',out),readFileSync(new URL('node_modules/@noble/hashes/LICENSE',import.meta.url)));
console.log('Bundled bytes:',result.outputFiles[0].contents.length);
