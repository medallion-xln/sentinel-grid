import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { adapter, fixture, advance, observerId } from './environment.mjs';
import { play } from './episode.mjs';
import { returns, summary, pair } from './metrics.mjs';
import { instrumentation } from './campaign.mjs';
import { sha256 } from '../src/core/determinism.js';
import config from './protocol.json' with {type:'json'};

test('only detached public inputs, one-use interventions and reusable HOLD',()=>{
  const {initial} = fixture(config.startVariant);
  const untouched = structuredClone(initial);
  const menu = adapter.legalActions(initial,observerId);
  const a = initial.menu.find(x=>x.kind!=='HOLD');
  const hold = initial.menu.find(x=>x.kind==='HOLD');
  const next = advance(initial,a.actionId);
  assert.deepEqual(initial,untouched);
  assert.equal(next.menu.length,5);
  assert.throws(()=>advance(next,a.actionId),/Illegal/);
  assert.throws(()=>adapter.step(initial,{...menu[0],parameters:{}},{observerId}),/Illegal/);
  const end = advance(advance(next,hold.actionId),hold.actionId);
  assert.equal(end.total,next.total);
  assert.ok(adapter.isTerminal(end));
  assert.deepEqual(adapter.legalActions(end,observerId),[]);
  assert.throws(()=>advance(end,hold.actionId),/ended/);
  assert.deepEqual(Object.keys(adapter.observe(initial,observerId).metadata),['world','legalActions']);
  assert.doesNotMatch(JSON.stringify(initial),/s2l12d|variant|optimalAction|groundTruth/);
});

test('full trajectory preserves Prime and reproduces in standalone module',()=>{
  const f=fixture(config.startVariant);
  const prime=play(f,'prime'), full=play(f,'governed'), bundle=play(f,'governed',{bundle:true});
  assert.deepEqual(prime.trace,full.trace.map(({review,...t})=>t));
  assert.deepEqual(bundle.trace,full.trace);
  assert.deepEqual(full.trace.map(t=>t.review.memory),[0,1,2]);
  assert.deepEqual(play(f,'governed').trace,full.trace);
});

test('complete-path evaluator accounts for every branch and all costs',()=>{
  const f=fixture(config.startVariant+3);
  const table=returns(f.initial);
  assert.equal(table.size,136);
  for(const [path,value] of table) assert.equal(path.split('/').reduce(advance,f.initial).total,value);
  for(const policy of config.policies) {
    const r=play(f,policy);
    assert.equal(table.get(r.trace.map(t=>t.id).join('/')),r.total);
  }
});

test('neutral regret and ties when all actions have equal utility',()=>{
  const r={best:0,worst:0,totals:{a:0,hold:0}};
  assert.equal(summary([r],'a').meanRegret,0);
  assert.equal(summary([r],'a').optimalRate,1);
});

test('independent Forge campaign preserves delayed, unresolved and ineligible cases',()=>{
  assert.equal(Object.keys(instrumentation().records).length,8);
});

const stored = new URL('baseline.json',import.meta.url);
test('recorded episode results reproduce the full summary and paired statistics',{skip:!existsSync(stored)},()=>{
  const report=JSON.parse(readFileSync(stored));
  const rows=readFileSync(new URL('episodes.jsonl',import.meta.url),'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(sha256(rows),report.episodeHash);
  assert.equal(sha256(config),report.protocolHash);
  assert.equal(rows.length,config.groupCount*config.episodesPerGroup);
  assert.equal(new Set(rows.map(r=>r.initial)).size,rows.length);
  assert.equal(new Set(rows.map(r=>r.group)).size,config.groupCount);
  for (const k of config.policies) assert.deepEqual(summary(rows,k),report.policies[k]);
  for(const stats of report.comparisons) assert.deepEqual(pair(rows,stats.candidate,stats.baseline),stats);
});
