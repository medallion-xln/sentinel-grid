import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { sha256 } from '../src/core/determinism.js';
import { fixtures, fixture, adapter, observerId } from '../end-to-end-v1/environment.mjs';
import { options, checkReview, play } from '../end-to-end-v1/episode.mjs';
import { returns, summary, pair, latency } from '../end-to-end-v1/metrics.mjs';
import protocol from '../end-to-end-v1/protocol.json' with {type:'json'};
import baseline from '../end-to-end-v1/baseline.json' with {type:'json'};
import { recommend } from './index.mjs';
import { recommend as bundled } from './bundle/nine.mjs';

const file = name=>new URL(name,import.meta.url);
const read = name=>readFileSync(file(name),'utf8');
const mode = process.argv[2] ?? '--verify';
assert.ok(['--record','--verify'].includes(mode));
if (mode==='--record' && ['result.json','episodes.jsonl'].some(n=>existsSync(file(n))))
  throw Error('Evidence already recorded');
const old = '../end-to-end-v1/';
assert.equal(sha256(protocol),baseline.protocolHash);
const digest = name=>createHash('sha256').update(readFileSync(file(name))).digest('hex');
for (const [name,hash] of Object.entries(baseline.inputs)) assert.equal(digest(old+name),hash,name);
const saved = read(old+'episodes.jsonl').trim().split('\n').map(JSON.parse);
assert.equal(sha256(saved),baseline.episodeHash);
const inputs = Object.fromEntries(['index.mjs','inputs.mjs','weights.json','azl.generated.mjs',
  'train.mjs','evaluate.mjs','../src/experts/oracle.js','bundle/nine.mjs'].map(k=>[k,digest(k)]));
const arms = {six:null, governedNine:[], nineAdvice:[], withoutOracle:['oracle'],
  withoutVanguard:['vanguard'], withoutHorizon:['horizon'],
  withoutThree:['oracle','vanguard','horizon'], bundleReplay:[]};
const names = Object.keys(arms);

function run(f,key) {
  if (key==='six') return play(f,'governed');
  const review = key==='bundleReplay' ? bundled : recommend;
  let state = structuredClone(f.initial), history = [];
  const trace = [], timings = [];
  while (!adapter.isTerminal(state)) {
    const start = performance.now();
    const r = review(options(state,f.variant),history,arms[key]);
    const decision = performance.now()-start;
    checkReview(r);
    const {nine} = r;
    assert.equal(nine.delegated,false);
    assert.ok(r.prime.ranking.some(x=>x.action.actionId===nine.proposedActionId));
    if (nine.oracle) {
      assert.equal(nine.oracle.signals.historyFrameCount,state.turn+1);
      assert.equal(nine.oracle.signals.sufficientHistory,state.turn===2 ? 1e6 : 0);
    }
    history = JSON.parse(JSON.stringify([...history,nine.memory]));
    const selected = r.selectedAction.actionId;
    const id = key==='governedNine' ? selected : nine.proposedActionId;
    const action = adapter.legalActions(state,observerId).find(x=>x.actionId===id);
    assert.ok(action);
    const result = adapter.step(state,action,{observerId});
    state = result.state;
    assert.equal(result.terminal,state.turn===protocol.turns);
    trace.push({id,selected,prime:r.prime.recommendationHash,state:sha256(state),reward:state.last,
      review:sha256([r.decision.recommendationHash,r.portable,r.advisory,nine]),
      advice:nine.proposedActionId,oracleActive:!!nine.oracle?.signals.sufficientHistory,
      discounted:nine.discount>0,scored:nine.scores.length,status:nine.status});
    timings.push({decision});
  }
  assert.equal(trace.length,protocol.turns);
  const total = adapter.outcome(state).vector.netUtility;
  assert.equal(total,trace.reduce((n,t)=>n+t.reward,0));
  return {trace,timings,total};
}
const rows = [], times = Object.fromEntries(names.map(k=>[k,[]]));
const checks = {primeMatches:0,bundleMatches:0,oracleActive:0,oracleAbstentions:0,
  discounted:0,scoredDecisions:0,candidatesScored:0,disagreements:0,terminalPaths:0};
for (const arm of names) run(fixture(protocol.startVariant-1),arm);
for (const f of fixtures()) {
  const ref = saved[rows.length];
  assert.equal(f.variant,ref.variant);
  assert.equal(f.group,ref.group);
  assert.equal(sha256(f.initial),ref.initial);
  const runs = {}, offset = rows.length%names.length;
  for (const key of [...names.slice(offset),...names.slice(0,offset)]) {
    const r = runs[key] = run(f,key);
    assert.equal(sha256(f.initial),ref.initial);
    if (key!=='six') times[key].push(...r.timings.map(t=>t.decision));
  }
  for (const [i,t] of runs.governedNine.trace.entries()) {
    const {review,...prime} = runs.six.trace[i];
    assert.deepEqual({id:t.id,prime:t.prime,state:t.state,reward:t.reward},prime);
    checks.primeMatches++;
    assert.deepEqual(runs.nineAdvice.trace[i],runs.bundleReplay.trace[i]);
    checks.bundleMatches++;
    checks[t.oracleActive?'oracleActive':'oracleAbstentions']++;
    checks.discounted += t.discounted;
    checks.scoredDecisions += t.scored>0;
    checks.candidatesScored += t.scored;
    checks.disagreements += t.advice!==t.selected;
  }
  const table = returns(f.initial);
  assert.equal(table.size,136);
  checks.terminalPaths += table.size;
  assert.equal(Math.max(...table.values()),ref.best);
  assert.equal(Math.min(...table.values()),ref.worst);
  const totals = {...ref.totals}, paths = {...ref.paths};
  for (const [key,r] of Object.entries(runs)) {
    const path = r.trace.map(t=>t.id).join('/');
    assert.equal(table.get(path),r.total);
    if (key==='six' || key==='governedNine') {
      assert.equal(path,ref.paths.governed);
      assert.equal(r.total,ref.totals.governed);
    }
    if (key!=='six' && key!=='bundleReplay') { totals[key]=r.total; paths[key]=path; }
  }
  rows.push({variant:f.variant,group:f.group,initial:ref.initial,best:ref.best,worst:ref.worst,
    paths,totals,traceHash:sha256(names.map(k=>runs[k].trace))});
  if (rows.length%96===0) console.error(rows.length,'episodes complete');
}
assert.equal(rows.length,saved.length);
const summaryFor = key=>summary(rows,key);
const policies = Object.fromEntries(Object.keys(rows[0].totals).map(k=>[k,summaryFor(k)]));
const comparisons = [pair(rows,'governedNine','governed'),...['governed','combinedAdvice',
  'withoutThree','withoutOracle','withoutVanguard','withoutHorizon'].map(k=>pair(rows,'nineAdvice',k))];
const report = {baseline:baseline.episodeHash,inputs,episodeHash:sha256(rows),checks,policies,comparisons};
const decisionLatency = Object.fromEntries(['governedNine','nineAdvice','bundleReplay'].map(k=>[k,latency(times[k])]));
if (mode==='--verify') {
  const {decisionLatency:prior,...recorded} = JSON.parse(read('result.json'));
  assert.deepEqual(report,recorded);
  assert.equal(sha256(read('episodes.jsonl').trim().split('\n').map(JSON.parse)),report.episodeHash);
} else {
  writeFileSync(file('episodes.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n',{flag:'wx'});
  writeFileSync(file('result.json'),JSON.stringify({...report,decisionLatency},null,2)+'\n',{flag:'wx'});
}
console.log(JSON.stringify({checks,policies,comparisons,decisionLatency},null,2));
