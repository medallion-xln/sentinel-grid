import { build } from '../combined-experts-v1/node_modules/esbuild/lib/main.js';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.',import.meta.url));
const result = await build({
  absWorkingDir:root,entryPoints:['index.mjs'],platform:'browser',bundle:true,
  alias:{'node:crypto':'../combined-experts-v1/browser-hash.mjs'},
  format:'esm',target:'es2022',minify:true,write:false,metafile:true,
  banner:{js:'/* Sentinel Grid nine-expert v3 R0 review. Includes @noble/hashes (MIT), see LICENSE-noble.txt. */'},
});
for (const path of Object.keys(result.metafile.inputs))
  if (/semantic-grounding|end-to-end-v1|episode\.mjs|diagnose\.mjs|local-experts-v1|train\.mjs|evaluate\.mjs/.test(path))
    throw Error('Offline code in bundle: '+path);
mkdirSync(root+'bundle',{recursive:true});
writeFileSync(root+'bundle/nine.mjs',result.outputFiles[0].contents);
copyFileSync(root+'../combined-experts-v1/bundle/LICENSE-noble.txt',root+'bundle/LICENSE-noble.txt');
console.log('Bundled bytes:',result.outputFiles[0].contents.length);
