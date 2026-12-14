import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha256 } from '../src/core/determinism.js';
import { summary,pair } from '../end-to-end-v1/metrics.mjs';
import { fixture } from '../end-to-end-v1/environment.mjs';
import { replay } from './replay.mjs';

const read = path=>readFileSync(new URL(path,import.meta.url),'utf8');
const report = JSON.parse(read('result.json'));
const diagnosis = JSON.parse(read('diagnostics.json'));
const populations = ['original','second','unseen'].map(key=>({
  key,rows:read(key+'.jsonl').trim().split('\n').map(JSON.parse),
}));
test('all paired results and path identities reproduce from disjoint world records',()=>{
  const seen = new Set();
  for(const {key,rows} of populations) {
    const stats = report[key];
    assert.equal(rows.length,384);
    assert.equal(sha256(rows),stats.episodeHash);
    assert.equal(stats.checks.terminalPaths,52224);
    assert.equal(stats.checks.primeMatches,1152);
    assert.equal(stats.checks.bundleMatches,1152);
    for(const row of rows) {
      assert.equal(row.paths.governed,row.paths.prime);
      assert.ok(!seen.has(row.initial));
      seen.add(row.initial);
    }
    for(const [arm,result] of Object.entries(stats.policies)) assert.deepEqual(summary(rows,arm),result);
    for(const result of stats.comparisons) assert.deepEqual(pair(rows,result.candidate,result.baseline),result);
  }
});
test('preserve every prior win, all seven v1 recoveries and the 23-case diagnosis',()=>{
  const known = populations.slice(0,2).flatMap(p=>p.rows);
  assert.equal(known.filter(x=>x.totals.v2>x.totals.prime).length,34);
  assert.ok(known.every(x=>x.totals.v3>=Math.max(x.totals.prime,x.totals.v2)));
  assert.equal(diagnosis.earlier.length,7);
  for(const {variant,path,optimal} of diagnosis.earlier) {
    const row = known.find(x=>x.variant===variant);
    assert.equal(row.paths.v3,path);
    assert.equal(row.totals.v3,optimal);
  }
  const misses = known.filter(x=>x.totals.v2<x.best);
  assert.equal(misses.length,23);
  assert.equal(misses.reduce((sum,x)=>sum+x.best-x.totals.v2,0),12566229);
  assert.deepEqual(misses.map(x=>x.variant),diagnosis.cases.map(x=>x.variant));
  for(const [i,row] of misses.entries()) {
    const {v2,v3,before,firstIrreversibleTurn,reason} = diagnosis.cases[i];
    assert.equal(before.findIndex(t=>t.bestAfter<row.best)+1,firstIrreversibleTurn);
    assert.equal(v2,row.totals.v2);
    assert.equal(v3,row.totals.v3);
    assert.equal(replay(fixture(row.variant),'v3').path,row.paths.v3);
    if(['INHIBITOR_SKIP','NO_FUNDED_PLAN'].includes(reason)) assert.equal(v3,row.best);
  }
});
