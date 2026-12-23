import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { sha256 } from '../src/core/determinism.js';
import { fixtures, fixture, adapter, observerId } from '../end-to-end-v1/environment.mjs';
import { options, checkReview } from '../end-to-end-v1/episode.mjs';
import { summary, pair, returns } from '../end-to-end-v1/metrics.mjs';
import { fresh, balanced, development } from '../nine-experts-v2/populations.mjs';
import { recommend as v3 } from '../nine-experts-v3/index.mjs';
import { recommend as v4 } from './index.mjs';
import { play } from '../end-to-end-v1/episode.mjs';

function runPolicy(f, fn, followAdvice = true) {
  let state = structuredClone(f.initial);
  let history = [];
  const trace = [];
  while (!adapter.isTerminal(state)) {
    const opts = options(state, f.variant);
    const packet = fn(opts, history);
    checkReview(packet);
    assert.equal(packet.nine.delegated, false);
    const id = followAdvice ? packet.nine.proposedActionId : packet.selectedAction.actionId;
    const menu = adapter.legalActions(state, observerId);
    const action = menu.find((a) => a.actionId === id);
    history = JSON.parse(JSON.stringify([...history, packet.nine.memory]));
    state = adapter.step(state, action, { observerId }).state;
    trace.push({ id, prime: packet.prime.recommendationHash, status: packet.nine.status, reward: state.last });
  }
  return { total: adapter.outcome(state).vector.netUtility, path: trace.map((t) => t.id).join('/'), trace };
}

const seen = new Set();
function register(f) {
  const key = sha256(f.initial);
  if (seen.has(key)) throw new Error(`Duplicate public world: ${f.variant}`);
  seen.add(key);
  return key;
}

// Reserve training and development worlds so unseen_v4 is disjoint from all prior splits.
for (let v = 10000000; v < 10001024; v++) register(fixture(v));
for (const f of development()) register(f);
for (const f of balanced(13000000, 2)) register(f);

const populations = {
  original: fixtures,
  second: fresh,
  unseen_v3: () => balanced(14000000),
  fresh_v8: () => balanced(15000000),
  unseen_v4: () => balanced(16000000),
};

const out = {};
for (const [name, source] of Object.entries(populations)) {
  const rows = [];
  for (const f of source()) {
    const initial = register(f);
    const primeRun = play(f, 'prime');
    const governedRun = runPolicy(f, v4, false);
    const v3Run = runPolicy(f, v3, true);
    const v4Run = runPolicy(f, v4, true);

    const primePath = primeRun.trace.map((t) => t.id).join('/');
    assert.equal(governedRun.path, primePath, 'governed route must match Prime');
    const table = returns(f.initial);
    const best = Math.max(...table.values());
    const worst = Math.min(...table.values());
    assert.equal(table.get(v4Run.path), v4Run.total);

    rows.push({
      variant: f.variant,
      group: f.group,
      initial,
      best,
      worst,
      totals: { prime: primeRun.total, governed: governedRun.total, v3: v3Run.total, v4: v4Run.total, hold: 0 },
    });
  }
  const regressionsVsV3 = rows.filter((r) => r.totals.v4 < r.totals.v3).map((r) => r.variant);
  const regressionsVsPrime = rows.filter((r) => r.totals.v4 < r.totals.prime).map((r) => r.variant);
  out[name] = {
    count: rows.length,
    prime: summary(rows, 'prime'),
    v3: summary(rows, 'v3'),
    v4: summary(rows, 'v4'),
    vsV3: pair(rows, 'v4', 'v3'),
    vsPrime: pair(rows, 'v4', 'prime'),
    regressionsVsV3,
    regressionsVsPrime,
  };
  console.error(
    `${name}: prime=${out[name].prime.optimal}/${rows.length} v3=${out[name].v3.optimal}/${rows.length} v4=${out[name].v4.optimal}/${rows.length} (better=${out[name].vsV3.better}, worse=${out[name].vsV3.worse})`
  );
}

writeFileSync(new URL('./result.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
