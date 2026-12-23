import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha256 } from '../src/core/determinism.js';
import { advance, fixture } from '../end-to-end-v1/environment.mjs';
import { checkReview, options } from '../end-to-end-v1/episode.mjs';
import { pair, summary } from '../end-to-end-v1/metrics.mjs';
import { recommend as original } from '../combined-experts-v1/index.mjs';
import { recommend } from './index.mjs';
import { recommend as bundled } from './bundle/nine.mjs';

const f = fixture(9000000);
const opts = s=>options(s,f.variant);
const hold = f.initial.menu.find(a=>a.kind==='HOLD').actionId;
test('full episode preserves original packets, uses real history and reproduces offline',()=>{
  const history = [];
  let state = f.initial;
  for (let tick=0;tick<3;tick++) {
    const before = sha256([state,history]);
    const result = recommend(opts(state),history);
    checkReview(result);
    const {nine,...six} = result;
    assert.deepEqual(six,original(opts(state),history.map(h=>h.record)));
    assert.deepEqual(nine,bundled(opts(state),history).nine);
    assert.equal(sha256([state,history]),before);
    assert.equal(nine.oracle.signals.historyFrameCount,tick+1);
    assert.equal(nine.oracle.signals.sufficientHistory,tick===2 ? 1e6 : 0);
    assert.equal(nine.discount,tick===2 ? 1 : 0);
    assert.equal(six.portable.alexandria.neighbors.length,tick);
    assert.equal(nine.scores.length,state.menu.length);
    assert.ok(nine.scores.every(s=>Number.isFinite(s.horizon.session) && Number.isFinite(s.vanguard.now)));
    assert.throws(()=>nine.scores[0].score=0,TypeError);
    if (tick===2) {
      assert.ok(nine.scores.every(s=>s.score===s.immediate));
      assert.ok(recommend(opts(state),history,['oracle']).nine.scores.some(s=>s.score!==s.immediate));
    }
    history.push(JSON.parse(JSON.stringify(nine.memory)));
    state = advance(state,hold);
  }
});
test('missing samples keep Prime in control, stale histories and invalid omissions fail',()=>{
  const o = opts(f.initial);
  const r = recommend({...o,simulations:1});
  assert.equal(r.nine.status,'INCOMPLETE_SEARCH');
  assert.equal(r.nine.proposedActionId,r.selectedAction.actionId);
  assert.throws(()=>recommend(opts(advance(f.initial,hold))),/history/);
  assert.throws(()=>recommend(o,[r.nine.memory]),/history/);
  assert.throws(()=>recommend(o,[],['prime']),/ablation/);
});
test('ablations drop only the named evidence without changing search',()=>{
  const full = recommend(opts(f.initial));
  for (const role of ['oracle','vanguard','horizon']) {
    const r = recommend(opts(f.initial),[],[role]);
    assert.deepEqual(r.prime,full.prime);
    assert.deepEqual(r.advisory,full.advisory);
    assert.deepEqual(r.nine.oracle,role==='oracle'?null:full.nine.oracle);
    for(const [i,x] of r.nine.scores.entries()) for (const name of ['vanguard','horizon'])
      assert.deepEqual(x[name],role===name?null:full.nine.scores[i][name]);
  }
});
test('the recorded comparison is tied to frozen worlds and paired statistics',()=>{
  const read = name=>readFileSync(new URL(name,import.meta.url),'utf8');
  const report = JSON.parse(read('result.json'));
  const rows = name=>read(name).trim().split('\n').map(JSON.parse);
  const candidate = rows('episodes.jsonl'), old = rows('../end-to-end-v1/episodes.jsonl');
  assert.equal(sha256(old),report.baseline);
  assert.equal(sha256(candidate),report.episodeHash);
  assert.deepEqual(candidate.map(r=>r.initial),old.map(r=>r.initial));
  assert.deepEqual(candidate.map(r=>r.paths.governedNine),old.map(r=>r.paths.governed));
  for (const [key,stats] of Object.entries(report.policies)) assert.deepEqual(summary(candidate,key),stats);
  for (const x of report.comparisons) assert.deepEqual(pair(candidate,x.candidate,x.baseline),x);
});
