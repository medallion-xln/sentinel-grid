import assert from 'node:assert/strict';
import { readFileSync,writeFileSync,existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { sha256 } from '../src/core/determinism.js';
import { fixtures,fixture } from '../end-to-end-v1/environment.mjs';
import { play } from '../end-to-end-v1/episode.mjs';
import { summary,pair,latency,returns } from '../end-to-end-v1/metrics.mjs';
import { fresh,balanced,development } from '../nine-experts-v2/populations.mjs';
import reference from '../nine-experts-v2/result.json' with {type:'json'};
import baseline from '../end-to-end-v1/baseline.json' with {type:'json'};
import { replay } from './replay.mjs';

const file = name=>new URL(name,import.meta.url);
const read = name=>readFileSync(file(name),'utf8');
const digest = name=>createHash('sha256').update(readFileSync(file(name))).digest('hex');
const record = process.argv[2]==='--record';
assert.ok(record || process.argv[2]==='--verify');
const sources = {original:fixtures,second:fresh,unseen:()=>balanced(14000000)};
const outputs = [...Object.keys(sources).map(k=>k+'.jsonl'),'result.json','latency.json'];
if(record && outputs.some(n=>existsSync(file(n)))) throw Error('Evidence exists');
function save(name,content) {
  if(record) writeFileSync(file(name),content,{flag:'wx'});
  else assert.equal(sha256(read(name)),sha256(content),name);
}
assert.equal(reference.baseline,baseline.episodeHash);
for(const [dir,ref] of [['end-to-end-v1',baseline],['nine-experts-v2',reference]]) {
  for(const [name,d] of Object.entries(ref.inputs)) assert.equal(digest('../'+dir+'/'+name),d,name);
}
function saved(name,ref) {
  const rows = read('../nine-experts-v2/'+name+'.jsonl').trim().split('\n').map(JSON.parse);
  assert.equal(sha256(rows),ref.episodeHash);
  return rows;
}
const known = {original:saved('episodes',reference.original),second:saved('fresh',reference.fresh)};
const inputs = Object.fromEntries(['index.mjs','inhibitors.mjs','review.mjs','bundle/nine.mjs','replay.mjs',
  'evaluate.mjs','../nine-experts-v1/index.mjs','../nine-experts-v1/weights.json',
  '../nine-experts-v2/result.json','../nine-experts-v2/populations.mjs'].map(n=>[n,digest(n)]));
const seen = new Set();
function distinct(f) {
  const key = sha256(f.initial);
  if(seen.has(key)) throw Error('Duplicate public world');
  seen.add(key);
  return key;
}
for(let v=10000000;v<10001024;v++) distinct(fixture(v));
for(const f of development()) distinct(f);
for(const f of balanced(13000000,2)) distinct(f);
const arms = ['prime','governed','v2','inhibitors','margin','v3','bundle'];
const results = {inputs,bytes:readFileSync(file('bundle/nine.mjs')).length};
const timing = {node:process.version,arch:process.arch};
for(const [name,source] of Object.entries(sources)) {
  const rows = [], times = Object.fromEntries(arms.slice(1).map(k=>[k,[]]));
  const checks = {primeMatches:0,bundleMatches:0,terminalPaths:0,screening:{}};
  for(const f of source()) {
    const initial = distinct(f), n = rows.length, offset = n%arms.length;
    const runs = {};
    for(const arm of [...arms.slice(offset),...arms.slice(0,offset)]) {
      const r = runs[arm] = arm==='prime' ? play(f,'prime') : replay(f,arm);
      if(arm!=='prime' && n>=8) times[arm].push(...r.times);
      assert.equal(initial,sha256(f.initial));
    }
    for(const [i,t] of runs.governed.trace.entries()) {
      const {id,prime,state,reward} = t;
      assert.deepEqual({id,prime,state,reward},runs.prime.trace[i]);
      checks.primeMatches++;
    }
    assert.deepEqual(runs.v3.trace,runs.bundle.trace);
    for(const {screening} of runs.v3.trace) {
      if(screening) checks.screening[screening]=(checks.screening[screening]??0)+1;
      checks.bundleMatches++;
    }
    // The exhaustive reference stays outside the controller.
    const table = returns(f.initial);
    assert.equal(table.size,136);
    checks.terminalPaths+=table.size;
    const best = Math.max(...table.values()), worst = Math.min(...table.values());
    const paths = {}, totals = {hold:0};
    for(const [k,r] of Object.entries(runs)) {
      const path = r.trace.map(t=>t.id).join('/');
      assert.equal(table.get(path),r.total);
      if(k!=='bundle') { paths[k]=path; totals[k]=r.total; }
    }
    if(known[name]) {
      const ref = known[name][n];
      assert.deepEqual([f.variant,f.group,initial,best,worst,paths.prime,paths.v2,totals.prime,totals.v2],
        [ref.variant,ref.group,ref.initial,ref.best,ref.worst,ref.paths.prime,ref.paths.candidate,ref.totals.prime,ref.totals.candidate]);
    }
    rows.push({variant:f.variant,group:f.group,initial,best,worst,paths,totals,traceHash:sha256(arms.map(k=>runs[k].trace))});
    if(rows.length%96===0) console.error(name,rows.length);
  }
  assert.equal(rows.length,384);
  const policies = Object.fromEntries(Object.keys(rows[0].totals).map(k=>[k,summary(rows,k)]));
  const comparisons = ['prime','v2','inhibitors','margin'].map(k=>pair(rows,'v3',k));
  const wins = rows.filter(x=>x.totals.v2>x.totals.prime);
  const regressions = rows.filter(x=>x.totals.v3<Math.max(x.totals.v2,x.totals.prime))
    .map(({variant,group,totals})=>({variant,group,totals}));
  results[name] = {episodeHash:sha256(rows),policies,comparisons,checks,regressions,
    priorWins:wins.length,retained:wins.filter(x=>x.totals.v3>=x.totals.v2).length};
  timing[name] = Object.fromEntries(Object.entries(times).map(([k,ts])=>[k,latency(ts)]));
  save(name+'.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
  console.error(name,policies.v3.optimal,'optimal, regressions',regressions.length);
}
for (const [n,d] of Object.entries(inputs)) assert.equal(digest(n),d);
save('result.json',JSON.stringify(results,null,2)+'\n');
if(record) save('latency.json',JSON.stringify(timing,null,2)+'\n');
console.log('Verified source, portable replay and Prime authority');
