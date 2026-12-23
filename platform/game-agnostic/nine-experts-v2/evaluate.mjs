import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync,writeFileSync,existsSync } from 'node:fs';
import { sha256 } from '../src/core/determinism.js';
import { fixtures } from '../end-to-end-v1/environment.mjs';
import { play } from '../end-to-end-v1/episode.mjs';
import { returns, pair, summary, latency } from '../end-to-end-v1/metrics.mjs';
import { fresh,checkDisjoint } from './populations.mjs';
import { replay } from './episode.mjs';

const file = name=>new URL(name,import.meta.url);
const read = name=>readFileSync(file(name),'utf8');
const hash = name=>createHash('sha256').update(readFileSync(file(name))).digest('hex');
const record = process.argv[2]==='--record';
assert.ok(record || process.argv[2]==='--verify');
const save = (name,content)=>{
  if(record) writeFileSync(file(name),content,{flag:'wx'});
  else assert.equal(sha256(read(name)),sha256(content),name);
};
if(record && ['result.json','episodes.jsonl','fresh.jsonl'].some(n=>existsSync(file(n))))
  throw Error('Candidate evidence exists');
function reference(dir,name) {
  const ref = JSON.parse(read(dir+name));
  for (const [path,value] of Object.entries(ref.inputs)) assert.equal(hash(dir+path),value,path);
  const rows = read(dir+'episodes.jsonl').trim().split('\n').map(JSON.parse);
  assert.equal(sha256(rows),ref.episodeHash);
  return {ref,rows};
}
const baseline = reference('../end-to-end-v1/','baseline.json');
const prior = reference('../nine-experts-v1/','result.json');
assert.equal(prior.ref.baseline,baseline.ref.episodeHash);
const inputs = Object.fromEntries(['index.mjs','plans.mjs','episode.mjs','populations.mjs','evaluate.mjs',
  'bundle/nine.mjs'].map(name=>[name,hash(name)]));
checkDisjoint();
const arms = ['prime','governed','previous','noPlan','candidate','bundle'];
function evaluate(source,original) {
  const rows = [], timings = Object.fromEntries(arms.slice(1).map(k=>[k,[]]));
  const checks = {primeMatches:0,portableMatches:0,terminalPaths:0,decisions:{},overruledRaw:0};
  for (const f of source()) {
    const initial = sha256(f.initial);
    const runs = {}, n = rows.length, offset = n%arms.length;
    for(const arm of [...arms.slice(offset),...arms.slice(0,offset)]) {
      const r = runs[arm] = arm==='prime' ? play(f,'prime') : replay(f,arm);
      assert.equal(initial,sha256(f.initial));
      if (arm!=='prime' && n>=8) timings[arm].push(...r.times);
    }
    for (const [i,t] of runs.governed.trace.entries()) {
      const {id,reward,state,prime} = t;
      assert.deepEqual({id,reward,state,prime},runs.prime.trace[i]);
      checks.primeMatches++;
    }
    assert.deepEqual(runs.bundle.trace,runs.candidate.trace);
    for(const t of runs.candidate.trace) {
      checks.portableMatches++;
      checks.decisions[t.status] = (checks.decisions[t.status]??0)+1;
      checks.overruledRaw += t.raw!==t.id;
    }
    const table = returns(f.initial);
    assert.equal(table.size,136);
    checks.terminalPaths += table.size;
    const best = Math.max(...table.values()), worst = Math.min(...table.values());
    const totals = {hold:0}, paths = {};
    for(const [arm,r] of Object.entries(runs)) {
      const path = r.trace.map(t=>t.id).join('/');
      assert.equal(table.get(path),r.total);
      if (arm!=='bundle') { totals[arm]=r.total; paths[arm]=path; }
    }
    if(original) {
      for (const [ref,key,arm] of [[baseline.rows[n],'prime','prime'],[prior.rows[n],'nineAdvice','previous']]) {
        assert.deepEqual([initial,f.variant,f.group,best,worst,paths[arm],totals[arm]],
          [ref.initial,ref.variant,ref.group,ref.best,ref.worst,ref.paths[key],ref.totals[key]]);
      }
    }
    rows.push({initial,variant:f.variant,group:f.group,best,worst,paths,totals,
      traceHash:sha256(arms.map(k=>runs[k].trace))});
    if(rows.length%96===0) console.error(original?'baseline':'fresh',rows.length);
  }
  assert.equal(rows.length,baseline.rows.length);
  const policies = Object.fromEntries(Object.keys(rows[0].totals).map(k=>[k,summary(rows,k)]));
  const comparisons = ['prime','previous','noPlan'].map(k=>pair(rows,'candidate',k));
  const lost = rows.filter(r=>r.totals.previous<r.totals.prime);
  const recovered = lost.filter(r=>r.totals.candidate>=r.totals.prime);
  const report = {episodeHash:sha256(rows),checks,policies,comparisons,
    previousLosses:lost.length,recovered:recovered.length};
  return {rows,report,latency:Object.fromEntries(Object.entries(timings).map(([k,xs])=>[k,latency(xs)]))};
}
const a = evaluate(fixtures,true), b = evaluate(fresh,false);
const result = {inputs,baseline:baseline.ref.episodeHash,prior:prior.ref.episodeHash,
  original:a.report,fresh:b.report};
save('episodes.jsonl',a.rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
save('fresh.jsonl',b.rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
save('result.json',JSON.stringify(result,null,2)+'\n');
if (record) save('latency.json',JSON.stringify({node:process.version,arch:process.arch,
  original:a.latency,fresh:b.latency},null,2)+'\n');
console.log(JSON.stringify(result,null,2));
