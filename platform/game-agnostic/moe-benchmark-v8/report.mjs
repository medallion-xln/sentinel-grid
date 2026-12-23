import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {summary,pair} from '../end-to-end-v1/metrics.mjs';
import {sha256} from '../src/core/determinism.js';
import {fixtures} from '../ascii-nine-v3/fixtures.mjs';
import reference from '../nine-experts-v3/result.json' with {type:'json'};
import asciiReference from '../ascii-nine-v8/results.json' with {type:'json'};

const read=path=>readFileSync(path,'utf8');
const parse=path=>read(path).trim().split('\n').map(JSON.parse);
const digest=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
const sum=(rows,f)=>rows.reduce((n,r)=>n+Number(f(r)),0);
const countBy=(keys,f)=>Object.fromEntries(keys.map(k=>[k,f(k)]));
const dir=process.argv[2]??'.';
const fresh=parse(dir+'/fresh.jsonl');
const ascii=dir==='.'?parse('ascii.jsonl'):fixtures.map((_,i)=>JSON.parse(read(dir+'/ascii-'+i+'.json')));
const sets={};
for(const k of ['original','second','unseen']){
  const rows=parse('../nine-experts-v3/'+k+'.jsonl');
  assert.equal(sha256(rows),reference[k].episodeHash);
  sets[k]=rows;
}
const known=Object.values(sets).flat();
const all=[...known,...fresh];
assert.equal(new Set(all.map(r=>r.initial)).size,1536);
for(const rows of [...Object.values(sets),fresh]){
  assert.equal(rows.length,384);
  const counts=new Map();
  for(const r of rows){
    counts.set(r.group,(counts.get(r.group)??0)+1);
    assert.equal(r.paths.governed,r.paths.prime);
    assert.equal(r.totals.governed,r.totals.prime);
    assert.ok(r.best>=Math.max(r.totals.prime,r.totals.v3));
  }
  assert.equal(counts.size,96);
  assert.ok([...counts.values()].every(n=>n===4));
}
for(const r of fresh) assert.equal(r.paths.bundle,r.paths.v3);

function relational(rows){
  const actionable=rows.filter(r=>r.best>0);
  return {prime:summary(rows,'prime'),governed:summary(rows,'governed'),advice:summary(rows,'v3'),
    paired:pair(rows,'v3','prime'),actionable:{worlds:actionable.length,
      prime:summary(actionable,'prime').optimal,advice:summary(actionable,'v3').optimal},
    misses:rows.filter(r=>r.totals.v3<r.best).map(r=>({variant:r.variant,group:r.group,
      shortfall:(r.best-r.totals.v3)/1e6,prime:r.totals.prime/1e6,advice:r.totals.v3/1e6}))};
}
function games(rows){
  return {episodes:rows.length,control:sum(rows,r=>r.control.metrics.success),
    reviewed:sum(rows,r=>r.reviewed.metrics.success),
    gained:sum(rows,r=>r.reviewed.metrics.success&&!r.control.metrics.success),
    lost:sum(rows,r=>!r.reviewed.metrics.success&&r.control.metrics.success),
    changedPaths:sum(rows,r=>r.reviewed.actionHash!==r.control.actionHash),
    reviews:sum(rows,r=>r.reviewed.expertCalls),
    catastrophic:countBy(['control','reviewed'],k=>sum(rows,r=>r[k].metrics.catastrophic))};
}
assert.equal(ascii.length,108);
for(const [i,row] of ascii.entries()){
  assert.deepEqual(row.spec,fixtures[i].spec);
  assert.equal(row.stratum,fixtures[i].stratum);
  assert.ok(row.control.replay && row.reviewed.replay);
  assert.equal(row.control.expertCalls,0);
}
const standard=ascii.filter(r=>r.stratum==='DEV_NORMAL');
assert.equal(standard.length,72);
const combined=games(ascii);
assert.equal(combined.reviewed,asciiReference.all.arms.candidate.successes);
assert.equal(combined.reviews,asciiReference.all.arms.candidate.reviews);
const bundle=digest('../nine-experts-v3/bundle/nine.mjs');
assert.equal(bundle,asciiReference.bundle);
assert.equal(bundle,reference.inputs['bundle/nine.mjs']);
const result={bundle,inputs:countBy(['ascii.mjs','fresh.mjs','report.mjs','../ascii-nine-v8/episodes.jsonl',
  '../nine-experts-v3/result.json','../end-to-end-v1/protocol.json'],digest),
  relational:{known:relational(known),fresh:relational(fresh),combined:relational(all),
    knownSets:countBy(Object.keys(sets),k=>relational(sets[k])),terminalSequences:136*all.length,
    freshHash:sha256(fresh)},
  ascii:{combined,standard:games(standard),stress:games(ascii.filter(r=>r.stratum!=='DEV_NORMAL')),
    byGame:countBy([...new Set(standard.map(r=>r.spec.game))],k=>games(standard.filter(r=>r.spec.game===k))),
    episodeHash:sha256(ascii)}};
if(dir==='.'){
  assert.deepEqual(result,JSON.parse(read('results.json')));
  console.log('Verified both paired reports');
}else{
  const save=(name,data)=>writeFileSync(name,data,{flag:'wx'});
  save('ascii.jsonl',ascii.map(r=>JSON.stringify(r)).join('\n')+'\n');
  save('fresh.jsonl',read(dir+'/fresh.jsonl'));
  save('results.json',JSON.stringify(result,null,2)+'\n');
}
