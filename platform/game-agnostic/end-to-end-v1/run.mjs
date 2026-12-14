import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { sha256 } from '../src/core/determinism.js';
import { fixtures, fixture } from './environment.mjs';
import { play } from './episode.mjs';
import { returns, summary, pair, latency } from './metrics.mjs';
import { instrumentation } from './campaign.mjs';
import config from './protocol.json' with {type:'json'};

const file = name=>new URL(name,import.meta.url);
const mode = process.argv[2] ?? '--compare';
assert.ok(['--record','--verify','--compare'].includes(mode));
if (mode==='--record' && ['baseline.json','episodes.jsonl'].some(name=>existsSync(file(name))))
  throw Error('Baseline already recorded. Use --compare or --verify.');
const prior = mode==='--record' ? null : JSON.parse(readFileSync(file('baseline.json')));
if (prior) assert.equal(prior.protocolHash,sha256(config),'Do not compare different protocols');
const hashFile = path=>createHash('sha256').update(readFileSync(file(path))).digest('hex');
const inputs = Object.fromEntries(['protocol.json','environment.mjs','episode.mjs','metrics.mjs','campaign.mjs',
  'run.mjs','../combined-experts-v1/bundle/combined.mjs','../combined-experts-v1/index.mjs',
  '../combined-experts-v1/selector.json','../artifacts/mixture-v1/model.json','../portable-experts-v1/bundle/sentinel.mjs',
  '../src/prime/root-puct.js','../src/core/determinism.js','../src/mixture/coordinator.js',
  '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js'].map(p=>[p,hashFile(p)]));
const arms = [...config.policies,'bundleReplay'];
const samples = Object.fromEntries(arms.map(k=>[k,{episode:[],step:[],decision:[]}]));
const rows = [], checks = { primePacketMatches:0, bundleTraceMatches:0, legalPaths:0, terminalPathsEnumerated:0,
  memoryRetrievals:0, advisoryDisagreements:0, svgFrames:0, orderChecks:0, replayChecks:0, oracleAbstentions:0 };
function run(f,arm) {
  return arm==='bundleReplay' ? play(f,'governed',{bundle:true}) : play(f,arm);
}
for (const arm of arms) run(fixture(config.startVariant-1),arm);
const begin = performance.now();
for (const f of fixtures()) {
  const runs = {};
  const offset = rows.length % arms.length;
  const before = sha256(f.initial);
  for (const arm of [...arms.slice(offset),...arms.slice(0,offset)]) {
    const r = runs[arm] = run(f,arm);
    assert.equal(sha256(f.initial),before);
    samples[arm].episode.push(r.ms);
    for (const step of r.timings) for (const key of ['decision','step']) samples[arm][key].push(step[key]);
  }
  // No exhaustive reference is computed until all independent branches have finished.
  const table = returns(f.initial);
  assert.equal(table.size,136);
  checks.terminalPathsEnumerated += table.size;
  const totals = {}, paths = {};
  for (const arm of arms) {
    const r = runs[arm];
    const path = r.trace.map(t=>t.id).join('/');
    assert.equal(table.get(path),r.total);
    checks.legalPaths++;
    if (arm!=='bundleReplay') { totals[arm]=r.total; paths[arm]=path; }
  }
  assert.equal(totals.hold,0);
  for (let i=0;i<config.turns;i++) {
    const {review,...t} = runs.governed.trace[i];
    assert.deepEqual(t,runs.prime.trace[i]);
    checks.primePacketMatches++;
    assert.deepEqual(runs.governed.trace[i],runs.bundleReplay.trace[i]);
    checks.bundleTraceMatches++;
    checks.memoryRetrievals += review.memory>0;
    checks.advisoryDisagreements += review.disagreement;
    checks.svgFrames++;
    checks.orderChecks++;
    checks.replayChecks += review.replay===true;
    checks.oracleAbstentions += review.oracle==='ABSTAIN_NO_TEMPORAL_HISTORY_OR_ACTION_MAPPING';
  }
  rows.push({ variant:f.variant,group:f.group,initial:before,best:Math.max(...table.values()),worst:Math.min(...table.values()),
    totals,paths,traceHash:sha256(arms.map(k=>runs[k].trace)) });
  if (rows.length%96===0) console.error(rows.length,'matched episodes complete');
}
const durationMs = performance.now()-begin;
const policies = Object.fromEntries(config.policies.map(k=>[k,summary(rows,k)]));
const comparisons = [['governed','prime'],['combinedAdvice','prime'],['combinedAdvice','existingAdvice'],
  ['combinedAdvice','portableAdvice'],['governed','hold']].map(pairing=>pair(rows,...pairing));
const timing = Object.fromEntries(arms.map(arm=>[arm,Object.fromEntries(
  Object.entries(samples[arm]).map(([key,xs])=>[key,latency(xs)]))]));
const report = { id:config.id,protocolHash:sha256(config),inputs,episodeHash:sha256(rows),checks,
  policies,comparisons,instrumentation:instrumentation(),timing,durationMs,
  host:{platform:process.platform,arch:process.arch,node:process.version} };
if (mode==='--record') {
  writeFileSync(file('episodes.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n',{flag:'wx'});
  writeFileSync(file('baseline.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
} else {
  const saved = readFileSync(file('episodes.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(sha256(saved),prior.episodeHash);
  assert.deepEqual(rows.map(r=>[r.variant,r.initial,r.best,r.worst]),saved.map(r=>[r.variant,r.initial,r.best,r.worst]));
  if (mode==='--verify') {
    for (const key of ['inputs','episodeHash','checks','policies','comparisons','instrumentation'])
      assert.deepEqual(report[key],prior[key],key+' drift');
  }
  console.log(JSON.stringify({reproduced:prior.episodeHash===report.episodeHash,
    change:Object.fromEntries(config.policies.map(k=>[k,{
      meanNet:policies[k].meanNet-prior.policies[k].meanNet,
      optimalEpisodes:policies[k].optimal-prior.policies[k].optimal,
      p95StepMs:timing[k].step.p95Ms-prior.timing[k].step.p95Ms,
    }]))},null,2));
}
console.log(JSON.stringify({checks,policies,comparisons,governed:timing.governed},null,2));
