// Only this offline analysis sees the old loss list and counterfactual paths.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha256 } from '../src/core/determinism.js';
import { fixture } from '../end-to-end-v1/environment.mjs';
import { returns } from '../end-to-end-v1/metrics.mjs';
import original from '../nine-experts-v1/result.json' with {type:'json'};
import { replay } from './episode.mjs';

const rows = readFileSync(new URL('../nine-experts-v1/episodes.jsonl',import.meta.url),'utf8')
  .trim().split('\n').map(JSON.parse);
assert.equal(sha256(rows),original.episodeHash);
const losses = [];
for (const row of rows.filter(r=>r.totals.nineAdvice<r.totals.prime)) {
  const f = fixture(row.variant);
  const old = replay(f,'previous',true), current = replay(f,'candidate',true);
  assert.equal(old.path,row.paths.nineAdvice);
  assert.equal(old.total,row.totals.nineAdvice);
  const prime = row.paths.prime.split('/');
  const i = old.trace.findIndex((t,j)=>t.id!==prime[j]);
  const {packet,menu} = old.packets[i];
  const {nine,advisory} = packet;
  const scores = id=>{
    const {immediate,score,vanguard,horizon} = nine.scores.find(x=>x.id===id);
    const prior = (1-nine.discount)*(advisory.proposedActionId===id ? 20000 : 0);
    const scout = (1-nine.discount)*10000*(vanguard.probability+vanguard.now);
    const strategy = (1-nine.discount)*(30000*horizon.probability+200000*Math.min(0,horizon.session));
    assert.equal(score,immediate+Math.round(prior+scout+strategy));
    return {id,kind:menu.find(a=>a.actionId===id).kind,immediate,prior,scout,strategy,score};
  };
  const a = scores(prime[i]), b = scores(old.trace[i].id);
  const table = returns(f.initial);
  const describe = run=>run.trace.map((t,j)=>({kind:run.packets[j].menu.find(a=>a.actionId===t.id).kind,
    id:t.id,reward:t.reward,status:t.status,plan:run.packets[j].packet.nine.plan}));
  const prefixes = old.trace.map((t,j)=>{
    const prefix = old.trace.slice(0,j+1).map(x=>x.id).join('/');
    return Math.max(...[...table].filter(([path])=>path.startsWith(prefix)).map(([,v])=>v));
  });
  losses.push({variant:f.variant,group:f.group,turn:i+1,prime:a,previous:b,
    delta:Object.fromEntries(['immediate','prior','scout','strategy','score'].map(k=>[k,Math.round(b[k]-a[k])])),
    primePath:row.paths.prime,previousPath:describe(old),bestAfterEachPreviousChoice:prefixes,
    candidatePath:describe(current),totals:{prime:row.totals.prime,previous:old.total,candidate:current.total,best:row.best}});
}
console.log(JSON.stringify(losses,null,2));
