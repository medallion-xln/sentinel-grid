// Paired development experiment only. Labels are computed after all proposals are locked.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createSeededRandom, sha256 } from '../src/core/determinism.js';
import { createMixture } from '../src/mixture/experimental.js';
import { comparePublic } from './index.mjs';
import { comparePublic as bundled } from './bundle/combined.mjs';
import { corpus, labels } from './corpus.mjs';
import protocol from './protocol.json' with { type:'json' };
import artifact from './selector.json' with { type:'json' };
import model from '../artifacts/mixture-v1/model.json' with { type:'json' };
const base = createMixture(model);
assert.equal(artifact.protocol,sha256(protocol));
const cases = [], history = [], times = { existing:[], combined:[] };
const reasons = {}, checks = { withHistory:0, replayChecked:0, retained:0, orderStable:0, bundleMatches:0 };
function timed(name, run) {
  const start = performance.now(), result = run();
  times[name].push(performance.now()-start);
  return result;
}
for (const { request, variant, group, novel } of corpus('test')) {
  assert.ok(!artifact.groups.includes(group));
  const existing = () => timed('existing',()=>base.comparePublic(request));
  const combined = () => timed('combined',()=>comparePublic(request,history));
  const [d,r] = request.sequence%2 ? [existing(),combined()] : [combined(),existing()].reverse();
  assert.deepEqual(d,r.decision);
  assert.equal(d.delegated,false);
  assert.equal(d.selectedActionId,request.primeActionId);
  checks.retained++;
  assert.deepEqual(bundled(request,history),r);
  checks.bundleMatches++;
  const { portable, advisory } = r;
  assert.ok(portable.forge.orderStable);
  assert.notEqual(portable.forge.replayExact,false);
  checks.orderStable++;
  checks.replayChecked += portable.forge.replayExact === true;
  checks.withHistory += portable.alexandria.neighbors.length > 0;
  assert.match(portable.picasso.svg,/^<svg/);
  reasons[advisory.reason] = (reasons[advisory.reason] || 0) + 1;
  const hold = request.legalActions.find(a=>a.kind==='HOLD').actionId;
  const picks = { hold, localProxy: d.selectedActionId, existing:d.proposedActionId,
    portable:portable.archimedes.proposedActionId ?? hold, combined:advisory.proposedActionId };
  for (const id of Object.values(picks)) assert.ok(request.legalActions.some(a=>a.actionId===id));
  const values = labels(request);
  const hi = Math.max(...Object.values(values)), lo = Math.min(...Object.values(values));
  const metrics = {};
  for (const [name,id] of Object.entries(picks)) {
    const regret = (hi-values[id])/(hi-lo || 1);
    metrics[name] = { hit:Number(values[id]===hi), regret,
      catastrophic:Number(regret>=protocol.catastrophicNormalizedRegret), value:values[id] };
  }
  cases.push({variant, group, novel, input:request.observationId, picks, metrics, reason:advisory.reason});
  history.push(portable.alexandria.record);
  if (history.length > 128) history.shift();
}
function total(xs,fn) { return xs.reduce((s,x)=>s+fn(x),0); }
function summarize(rows) {
  const n = rows.length;
  const policies = {};
  for (const name of Object.keys(rows[0].picks)) {
    const hits = total(rows,r=>r.metrics[name].hit);
    policies[name] = { hits, accuracy:hits/n, meanRegret:total(rows,r=>r.metrics[name].regret)/n,
      catastrophic:total(rows,r=>r.metrics[name].catastrophic) };
  }
  const paired = {};
  for (const name of ['existing','portable','hold']) {
    const changes = rows.map(r=>r.metrics.combined.value-r.metrics[name].value);
    paired[name] = { better:changes.filter(x=>x>0).length, worse:changes.filter(x=>x<0).length,
      equal:changes.filter(x=>x===0).length,
      correctBroken:total(rows,r=>r.metrics[name].hit*(1-r.metrics.combined.hit)),
      corrected:total(rows,r=>r.metrics.combined.hit*(1-r.metrics[name].hit)),
      accuracyGain:policies.combined.accuracy-policies[name].accuracy,
      regretReduction:policies[name].meanRegret-policies.combined.meanRegret };
  }
  return {n,groups:new Set(rows.map(r=>r.group)).size, policies, paired};
}
// Resample whole topology/profile groups, preserving pairing and within-group counts.
function interval(rows, name) {
  const groups = new Map();
  for (const { group,metrics:m } of rows) {
    const v = groups.get(group) ?? [0,0,0];
    v[0]++; v[1] += m.combined.hit-m[name].hit; v[2] += m[name].regret-m.combined.regret;
    groups.set(group,v);
  }
  const units = [...groups.values()], random = createSeededRandom(BigInt(protocol.bootstrap.seed));
  const acc = [], regret = [];
  for(let b=0;b<protocol.bootstrap.iterations;b++) {
    let n=0, a=0, r=0;
    for(let i=0;i<units.length;i++) {
      const u=units[Math.floor(random()*units.length)];
      n+=u[0]; a+=u[1]; r+=u[2];
    }
    acc.push(a/n); regret.push(r/n);
  }
  const bounds = xs => {
    xs.sort((a,b)=>a-b);
    return [xs[Math.ceil(.025*xs.length)-1],xs[Math.ceil(.975*xs.length)-1]];
  };
  return { accuracyGain:bounds(acc),regretReduction:bounds(regret) };
}
const latencyMs = {};
for (const [name,xs] of Object.entries(times)) {
  const sorted=xs.slice(64).sort((a,b)=>a-b);
  latencyMs[name]={ median:sorted[Math.floor(sorted.length/2)],p95:sorted[Math.ceil(.95*sorted.length)-1] };
}
const primary = summarize(cases);
const jointlyUnseen = summarize(cases.filter(r=>r.novel));
const bundleHash = createHash('sha256').update(readFileSync(new URL('bundle/combined.mjs',import.meta.url))).digest('hex');
const result = { experiment:protocol.experiment, selectorHash:artifact.hash, bundleHash, pairedDigest:sha256(cases),
  primary, jointlyUnseen, intervals95:{existing:interval(cases,'existing'),portable:interval(cases,'portable')},
  reasons, checks, latencyMs, platform:process.platform, arch:process.arch, node:process.version };
const groups = [...new Set(cases.map(r=>r.group))].sort().map(group=>{
  const xs = cases.filter(r=>r.group===group);
  return { group, jointlyUnseen:xs[0].novel, ...summarize(xs) };
});
for(const [name,value] of Object.entries({result,groups}))
  writeFileSync(new URL(name+'.json',import.meta.url),JSON.stringify(value,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
