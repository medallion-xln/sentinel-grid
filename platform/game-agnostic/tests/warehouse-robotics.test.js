import { largerWave } from '../scripts/warehouse-wave.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { plan } from '../production-adapters/warehouse-robotics/planner.js';
import { createAdapter } from '../production-adapters/warehouse-robotics/index.js';

const sample = (name = 'ups') =>
  JSON.parse(
    readFileSync(new URL('../snapshots/warehouse-robotics/' + name + '.json', import.meta.url)),
  );
// Independent tiny-instance oracle. Relax directed edges from each source,
// then enumerate every feasible ordered subset and robot assignment without pruning.
function exhaustive({ nodes, lanes, robots, stations, jobs }) {
  const costs = new Map();
  for (const from of nodes) {
    const d = new Map(nodes.map((n) => [n, n === from ? 0 : Infinity]));
    for (let k = 1; k < nodes.length; k++)
      for (const edge of lanes)
        d.set(edge.destination, Math.min(d.get(edge.destination), d.get(edge.origin) + edge.minutes));
    costs.set(from, d);
  }
  function visit(bots, bays, left) {
    let best = 0;
    for (const j of left)
      for (const r of bots) {
        const s = bays.find((x) => x.id === j.station);
        const a = costs.get(r.node).get(j.pickup),
          b = costs.get(j.pickup).get(s.node);
        const finish = Math.max(s.ready, Math.max(j.release, r.ready + a) + b) + j.service;
        if (
          !r.skills.includes(j.skill) ||
          j.load > r.capacity ||
          finish > j.deadline ||
          finish > r.shiftEnd ||
          a + b > r.range
        )
          continue;
        const future = visit(
          bots.map((x) => (x === r ? { ...x, node: s.node, ready: finish, range: x.range - a - b } : x)),
          bays.map((x) => (x === s ? { ...x, ready: finish } : x)),
          left.filter((x) => x !== j),
        );
        best = Math.max(best, j.value - a - b + future);
      }
    return best;
  }
  return visit(robots, stations, jobs);
}
function audit(obs, p) {
  const used = new Set(),
    slots = new Map(obs.stations.map((s) => [s.id, []]));
  let value = 0,
    total = 0;
  function cost(route, from, to) {
    assert.equal(route[0], from);
    assert.equal(route.at(-1), to);
    return route
      .slice(1)
      .reduce(
        (sum, n, i) => sum + obs.lanes.find((l) => l.origin === route[i] && l.destination === n).minutes,
        0,
      );
  }
  for (const route of p.routes) {
    const r = obs.robots.find((x) => x.id === route.robot);
    let { ready, range, node } = r;
    for (const m of route.stops) {
      const j = obs.jobs.find((x) => x.id === m.job),
        s = obs.stations.find((x) => x.id === j.station);
      assert(!used.has(j.id));
      used.add(j.id);
      assert.equal(m.station, s.id);
      assert.equal(m.robot, r.id);
      assert(r.skills.includes(j.skill) && r.capacity >= j.load);
      const a = cost(m.toPickup, node, j.pickup),
        b = cost(m.toStation, j.pickup, s.node);
      assert.equal(a + b, m.travel);
      range -= m.travel;
      assert(range >= 0);
      assert(m.pickupAt >= Math.max(ready + a, j.release));
      assert(m.serviceAt >= Math.max(s.ready, m.pickupAt + b));
      assert.equal(m.finish, m.serviceAt + j.service);
      assert(m.finish <= Math.min(j.deadline, r.shiftEnd));
      for (const prior of slots.get(s.id))
        assert(m.serviceAt >= prior.finish || prior.serviceAt >= m.finish);
      slots.get(s.id).push(m);
      node = s.node;
      ready = m.finish;
      value += j.value;
      total += m.travel;
    }
  }
  assert.deepEqual(
    p.deferred,
    obs.jobs.filter((x) => !used.has(x.id)).map((x) => x.id),
  );
  assert.equal(p.travel, total);
  assert.equal(p.score, value - total);
  assert(p.score >= p.baseline);
}
for (const name of ['ups', 'amazon', 'usps', 'fedex'])
  test(name + ' agrees with exhaustive enumeration', () => {
    const { payload } = sample(name),
      p = plan(payload);
    audit(payload, p);
    assert.equal(p.score, exhaustive(payload));
    assert(p.optimal);
    assert.deepEqual(p, plan(payload));
    const limited = plan(payload, 1);
    assert(limited.score <= p.score && limited.upperBound >= p.score);
    assert.equal(limited.visited, 1);
  });
test('replanning a stream after a robot outage and disconnected lanes', () => {
  const first = sample(),
    second = sample(),
    third = sample();
  second.payload.robots.shift();
  second.snapshotId = 'outage';
  third.payload.lanes = [];
  third.snapshotId = 'blocked';
  const snapshots = [first, second, third];
  const out = execFileSync(
    process.execPath,
    [fileURLToPath(new URL('../scripts/recommend-warehouse.mjs', import.meta.url)), '--stream'],
    { input: snapshots.map((x) => JSON.stringify(x)).join('\n'), encoding: 'utf8' },
  )
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
  assert.equal(out.length, 3);
  out.forEach((x, i) => {
    assert(x.replayVerified);
    audit(snapshots[i].payload, x.proposal);
  });
  assert.equal(out[1].proposal.routes.length, 1);
  assert.equal(out[2].action.actionId, 'warehouse-robotics/hold');
});
test('rejects malformed jobs and prevents dispatch', () => {
  const obs = sample().payload;
  for (const patch of [
    { station: 'unknown' },
    { pickup: 'unknown' },
    { load: -1 },
    { release: 1000 },
    { secret: 1 },
  ]) {
    assert.throws(() => plan({ ...obs, jobs: [{ ...obs.jobs[0], ...patch }] }));
  }
  assert.throws(() => plan({ ...obs, jobs: [obs.jobs[0], obs.jobs[0]] }));
  const a = createAdapter(),
    s = a.initialState(),
    observerId = 'warehouse-planner';
  assert.throws(() => a.step(s, a.legalActions(s, observerId)[0], { observerId, mode: 'live' }));
  assert.equal(a.manifest().authority.canDispatch, false);
});
test('32 jobs use bounded relocation and respect shared station occupancy', () => {
  const obs = largerWave(sample().payload);
  const p = plan(obs);
  audit(obs, p);
  assert.equal(p.method, 'relocation');
  assert(p.gap > 0 && !p.optimal);
});

test('an offline fleet defers all work', () => {
  const obs = sample().payload;
  obs.robots = [];
  const result = plan(obs);
  assert.equal(result.deferred.length, obs.jobs.length);
  assert.equal(result.score, 0);
  assert(result.optimal);
});
