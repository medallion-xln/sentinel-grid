// Run from either checkout with Node 22. The recorded Stage 2F bridge remains separate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import integration from './mainline-integration.json' with {type:'json'};
import result from '../platform/game-agnostic/nine-experts-v3/result.json' with {type:'json'};
import benchmark from '../platform/game-agnostic/moe-benchmark-v8/results.json' with {type:'json'};
// Check the exported function without loading the private ASCII evaluation runtime.
const controller = readFileSync(new URL('../platform/game-agnostic/ascii-nine-v4/controller.mjs', import.meta.url),'utf8');

const root = resolve(process.argv[2] ?? integration.targets.zeknova);
const installed = join(root,'src/game/sentinel-v3');
const bundle = new URL('../platform/game-agnostic/nine-experts-v3/bundle/',import.meta.url);
const bytes = readFileSync(new URL('nine.mjs',bundle));
assert.equal(createHash('sha256').update(bytes).digest('hex'),result.inputs['bundle/nine.mjs']);
assert.equal(bytes.length,result.bytes);
assert.equal(benchmark.bundle,result.inputs['bundle/nine.mjs']);
const planner = join(installed,'UtilityPlanner.js');
assert.deepEqual(readFileSync(planner),readFileSync(new URL('./zeknova/UtilityPlanner.mjs',import.meta.url)));
const port = await import(pathToFileURL(planner));
assert.ok(controller.includes('export '+port.arbitrate.toString()), 'ASCII arbitration differs from the ZekNova port');
const policy=readFileSync(join(root,'api/sentinel-policy.php'),'utf8');
for(const name of ['Campaign','Utilities','UtilityOrders','UtilityPlanner','worker','nine']){
  const pin=createHash('sha256').update(readFileSync(join(installed,name+'.js'))).digest('hex');
  assert.ok(policy.includes(`'src/game/sentinel-v3/${name}.js'=>'${pin}'`),name+' release hash mismatch');
}
assert.deepEqual(readFileSync(join(installed,'nine.js')),bytes);
assert.deepEqual(readFileSync(join(installed,'LICENSE-noble.txt')),readFileSync(new URL('LICENSE-noble.txt',bundle)));

const { surveyUtilities } = await import(pathToFileURL(join(installed,'Campaign.js')));
const { reviewUtilities } = await import(pathToFileURL(join(installed,'Utilities.js')));
const preview=reviewUtilities(surveyUtilities({x:0,z:0},[]));
assert.equal(preview.tier,'R0');
assert.equal(preview.canDispatch,false);
assert.equal(preview.canMutateLiveWorld,false);
assert.deepEqual(preview.steps.map(t=>t.simulations),[24,24,24]);
assert.deepEqual(preview.steps.map(t=>t.memory),[0,1,2]);
assert.deepEqual(preview.remaining,[]);
assert.equal(preview.planner,'zeknova-utilities-v8');
const powered=surveyUtilities({x:0,z:0},[{type:'power',x:0,z:0}]);
for(const first of ['water','data']){
  const r=reviewUtilities({...powered,firstServices:[first]});
  assert.equal(r.steps[0].advice,first);
  assert.equal(r.steps[0].prime,'hold');
  assert.deepEqual(r.remaining,[]);
  assert.ok(r.steps.every(t=>t.choices.some(c=>c.id===t.advice) && t.simulations===24));
}
// Exercise every available-source subset, both sides of the utility radii,
// and two distinct facility requirements without touching a campaign.
let checked=0;
for(let mask=0;mask<8;mask++) for(const x of [0,30,31,36,37,60]) for(const type of ['habitat','transit']){
  const rows=['power','water','communications'].flatMap((type,i)=>mask&(1<<i)?[{type,x,z:0}]:[]);
  rows.push({type,x:2,z:0});
  const r=reviewUtilities(surveyUtilities({x:0,z:0},rows));
  assert.deepEqual(r.remaining,[]);
  for(const t of r.steps){
    const chosen=t.choices.find(c=>c.id===t.advice);
    assert.equal(chosen.net,Math.max(...t.choices.map(c=>c.net)));
    assert.equal(t.simulations,24);
  }
  checked++;
}
console.log('Verified v3 experts, license, v8 planner, release pins and',checked,'coverage cases at',installed);
