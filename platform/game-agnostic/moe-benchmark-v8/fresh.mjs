import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {sha256} from '../src/core/determinism.js';
import {fixture} from '../end-to-end-v1/environment.mjs';
import {play} from '../end-to-end-v1/episode.mjs';
import {returns} from '../end-to-end-v1/metrics.mjs';
import {balanced,development} from '../nine-experts-v2/populations.mjs';
import {replay} from '../nine-experts-v3/replay.mjs';

const seen=new Set();
function register(f){
  const h=sha256(f.initial);
  assert.ok(!seen.has(h),'Repeated initial state');
  seen.add(h);
  return h;
}
for(const set of ['original','second','unseen']){
  const raw=readFileSync(new URL('../nine-experts-v3/'+set+'.jsonl',import.meta.url),'utf8');
  for(const r of raw.trim().split('\n').map(JSON.parse)) seen.add(r.initial);
}
assert.equal(seen.size,1152);
for(let i=10000000;i<10001024;i++) register(fixture(i));
for(const f of development()) register(f);
for(const f of balanced(13000000,2)) register(f);

const rows=[],arms=['prime','governed','v3','bundle'];
for(const f of balanced(15000000)){
  const initial=register(f),runs={},offset=rows.length%arms.length;
  for(const arm of [...arms.slice(offset),...arms.slice(0,offset)]){
    runs[arm]=arm==='prime'?play(f,arm):replay(f,arm);
    assert.equal(sha256(f.initial),initial);
  }
  assert.deepEqual(runs.v3.trace,runs.bundle.trace);
  assert.deepEqual(runs.governed.trace.map(({id,prime,state,reward})=>({id,prime,state,reward})),runs.prime.trace);
  const table=returns(f.initial),paths={},totals={hold:0};
  assert.equal(table.size,136);
  for(const [k,r] of Object.entries(runs)){
    paths[k]=r.trace.map(t=>t.id).join('/');
    assert.equal(table.get(paths[k]),r.total);
    totals[k]=r.total;
  }
  rows.push({variant:f.variant,group:f.group,initial,best:Math.max(...table.values()),
    worst:Math.min(...table.values()),paths,totals,traceHash:sha256(arms.map(k=>runs[k].trace))});
  if(rows.length%96===0)console.log('Fresh worlds verified',rows.length);
}
assert.equal(rows.length,384);
writeFileSync(process.argv[2]+'/fresh.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n',{flag:'wx'});
