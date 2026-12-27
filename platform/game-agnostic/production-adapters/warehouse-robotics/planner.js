import schema from './sentinel-grid.snapshot.schema.json' with { type: 'json' };
import { validateJsonDocument } from '../../src/sdk/config-schema.js';

function network({ nodes, lanes, robots, stations, jobs }) {
  for (const ids of [nodes, ...[robots, stations, jobs].map((rows) => rows.map((x) => x.id))]) {
    if (new Set(ids).size !== ids.length) throw Error('Duplicate identifier');
  }
  const index = new Map(nodes.map((n, i) => [n, i]));
  function check(n) {
    if (!index.has(n)) throw Error('Unknown node ' + n);
  }
  for (const r of robots) {
    check(r.node);
    if (r.ready > r.shiftEnd) throw Error('Invalid shift');
  }
  for (const s of stations) check(s.node);
  for (const j of jobs) {
    check(j.pickup);
    if (!stations.some((s) => s.id === j.station)) throw Error('Unknown station');
    if (j.release > j.deadline) throw Error('Invalid time window');
  }
  const dist = nodes.map((_, i) => nodes.map((_, j) => (i === j ? 0 : Infinity)));
  const next = nodes.map(() => nodes.map((_, i) => i));
  for (const l of lanes) {
    check(l.origin);
    check(l.destination);
    const i = index.get(l.origin),
      j = index.get(l.destination);
    dist[i][j] = Math.min(dist[i][j], l.minutes);
  }
  for (let k = 0; k < nodes.length; k++)
    for (let i = 0; i < nodes.length; i++)
      for (let j = 0; j < nodes.length; j++) {
        const cost = dist[i][k] + dist[k][j];
        if (cost < dist[i][j]) {
          dist[i][j] = cost;
          next[i][j] = next[i][k];
        }
      }
  return {
    distance: (a, b) => dist[index.get(a)][index.get(b)],
    path(a, b) {
      const route = [a];
      let i = index.get(a),
        j = index.get(b);
      while (i !== j) {
        i = next[i][j];
        route.push(nodes[i]);
      }
      return route;
    },
  };
}

export function plan(input, nodeLimit = 20000) {
  if (!Number.isInteger(nodeLimit) || nodeLimit < 1 || nodeLimit > 100000)
    throw Error('Invalid search budget');
  const obs = validateJsonDocument(schema, input);
  const { distance, path } = network(obs);
  const { jobs, robots, stations } = obs;
  const destinations = jobs.map((j) => stations.findIndex((s) => s.id === j.station));
  const root = {
    bots: robots,
    free: stations.map((s) => s.ready),
    pending: jobs.map((_, i) => i),
    score: 0,
    moves: [],
  };
  function option(state, i, b) {
    const job = jobs[i],
      r = state.bots[b],
      s = destinations[i],
      end = stations[s].node;
    if (job.load > r.capacity || !r.skills.includes(job.skill)) return;
    const empty = distance(r.node, job.pickup),
      loaded = distance(job.pickup, end),
      travel = empty + loaded;
    if (travel > r.range) return;
    const pickup = Math.max(r.ready + empty, job.release);
    const start = Math.max(pickup + loaded, state.free[s]),
      finish = start + job.service;
    if (finish > Math.min(job.deadline, r.shiftEnd)) return;
    return { i, b, s, end, pickup, start, finish, travel, gain: job.value - travel };
  }
  function append(state, m) {
    const bots = state.bots.slice(),
      free = state.free.slice(),
      r = bots[m.b];
    bots[m.b] = { ...r, node: m.end, range: r.range - m.travel, ready: m.finish };
    free[m.s] = m.finish;
    return {
      bots,
      free,
      score: state.score + m.gain,
      pending: state.pending.filter((i) => i !== m.i),
      moves: [...state.moves, m],
    };
  }
  // Decode a job order by assigning each move to its earliest feasible robot.
  function decode(order) {
    let state = root;
    for (const i of order) {
      let choice;
      for (let b = 0; b < robots.length; b++) {
        const m = option(state, i, b);
        if (
          m &&
          m.gain > 0 &&
          (!choice ||
            m.finish < choice.finish ||
            (m.finish === choice.finish && m.travel < choice.travel))
        )
          choice = m;
      }
      if (choice) state = append(state, choice);
    }
    return state;
  }
  let order = root.pending.slice().sort((a, b) => jobs[a].deadline - jobs[b].deadline);
  const baseline = decode(order);
  let best = baseline;
  function improve(candidate) {
    const result = decode(candidate);
    if (result.score > best.score) {
      best = result;
      order = candidate;
      return true;
    }
    return false;
  }
  improve(root.pending.slice().sort((a, b) => jobs[b].value - jobs[a].value));
  // Relocate one job at a time, reconsidering all downstream assignments.
  for (let pass = 0; pass < 2; pass++) {
    let changed = false;
    for (let i = 0; i < order.length; i++)
      for (let j = 0; j < order.length; j++) {
        if (i === j) continue;
        const candidate = order.slice();
        candidate.splice(j, 0, candidate.splice(i, 1)[0]);
        if (improve(candidate)) changed = true;
      }
    if (!changed) break;
  }
  // Ignoring empty travel and competition gives an optimistic bound.
  // A job infeasible on its own cannot become feasible after more work
  // because shortest path distances satisfy the directed triangle inequality.
  function expand(state) {
    const children = [];
    let upper = state.score;
    for (const i of state.pending) {
      const before = children.length;
      for (let b = 0; b < robots.length; b++) {
        const m = option(state, i, b);
        if (m) children.push(m);
      }
      if (children.length > before)
        upper += Math.max(0, jobs[i].value - distance(jobs[i].pickup, stations[destinations[i]].node));
    }
    return { children, upper };
  }
  const first = expand(root);
  let visited = 0,
    cut = false;
  function search(state, branch) {
    if (visited >= nodeLimit) {
      cut = true;
      return;
    }
    visited++;
    if (state.score > best.score) best = state;
    const { children, upper } = branch ?? expand(state);
    if (upper <= best.score) return;
    children.sort(
      (a, b) => jobs[a.i].deadline - jobs[b.i].deadline || a.travel - b.travel || a.finish - b.finish,
    );
    for (const m of children) {
      search(append(state, m));
      if (cut || best.score >= upper) return;
    }
  }
  // Large waves use bounded neighborhood search only.
  if (jobs.length <= 8) search(root, first);
  else cut = true;
  const upperBound = cut ? first.upper : best.score;
  const moves = best.moves.map((m) => {
    const j = jobs[m.i],
      r = robots[m.b];
    return {
      job: j.id,
      robot: r.id,
      station: j.station,
      pickupAt: m.pickup,
      serviceAt: m.start,
      finish: m.finish,
      travel: m.travel,
    };
  });
  const routes = robots.map((r) => {
    let from = r.node;
    const stops = moves
      .filter((m) => m.robot === r.id)
      .map((m) => {
        const j = jobs.find((j) => j.id === m.job),
          to = stations.find((s) => s.id === j.station).node;
        const stop = { ...m, toPickup: path(from, j.pickup), toStation: path(j.pickup, to) };
        from = to;
        return stop;
      });
    return { robot: r.id, stops };
  });
  return {
    routes,
    deferred: best.pending.map((i) => jobs[i].id),
    travel: moves.reduce((s, m) => s + m.travel, 0),
    score: best.score,
    baseline: baseline.score,
    upperBound,
    gap: upperBound - best.score,
    optimal: upperBound === best.score,
    visited,
    method: jobs.length > 8 ? 'relocation' : cut ? 'bounded-search' : 'branch-and-bound',
  };
}
