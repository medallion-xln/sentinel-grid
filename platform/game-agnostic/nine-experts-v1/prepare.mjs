// The original AZL scripts expect a browser global. Give them a module-local namespace.
import { readFileSync, writeFileSync } from 'node:fs';
import { transform } from '../combined-experts-v1/node_modules/esbuild/lib/main.js';
const source = ['util','nn','scout','strategist'].map(name =>
  readFileSync(new URL('../../../public_html/azl/azl-'+name+'.js',import.meta.url),'utf8')).join('\n');
const { code } = await transform('const self = {};\n'+source+'\nexport const AZL = self.AZL;', {
  format:'esm',target:'es2022',minify:true,
});
writeFileSync(new URL('azl.generated.mjs',import.meta.url),'// Generated from public_html/azl by prepare.mjs\n'+code);
