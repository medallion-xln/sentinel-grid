// Game-agnostic multi-step Monte Carlo tree search over the adapter contract.
//
// It uses only manifest-independent adapter calls: cloneState, legalActions, step, isTerminal and outcome.
// No game names, features or rules appear here. Requirements on the adapter:
//   - step(state, action) must not mutate `state` (the contract already requires a fresh result).
//   - the simulator is deterministic (manifest.deterministic), so each tree node stores its exact state.
//
// Search design (all parameters are generic, none is tuned per game):
//   - Temporally extended actions: one tree edge holds one legal action for `repeat` ticks
//     (it stops early if the action stops being legal or the episode ends).
//   - UCT selection on min-max normalised returns, so reward scale does not matter.
//   - Leaf evaluation by a random macro-action rollout up to `horizonTicks`, plus
//     `terminalWeight` x outcome().scalar on a terminal state.
//   - Deterministic: every random draw comes from a SplitMix seeded by (seed, call index).
//
// Authority: R0 evaluation-only, like root-puct. This is a diagnostic planner, not a qualified Prime.
import { actionKey as contractActionKey } from '../core/contracts.js';

// The contract actionKey canonicalises the whole action, which is slow in a search loop. Adapters return fresh action
// objects on every call, so memoise by plain JSON text (same object content gives the same text) up to a size cap.
const keyCache = new Map();
function actionKey(action) {
  const text = JSON.stringify(action);
  let k = keyCache.get(text);
  if (k === undefined) { k = contractActionKey(action); if (keyCache.size < 100000) keyCache.set(text, k); }
  return k;
}
import { createSeededRandom, deriveSeed, compareCodeUnits } from '../core/determinism.js';

export const MCTS_ENGINE_ID = 'sentinel-generic-mcts-v1';
export const MCTS_DEFAULTS = Object.freeze({
  simulations: 64,
  repeat: 4,
  maxTreeDepth: 6,
  horizonTicks: 64,
  discount: 0.995,
  terminalWeight: 10,
  exploration: 1.0,
  // 'max' backs up the best return seen below a node. Valid because the adapter is deterministic and single-controller
  // (opponents are part of the simulated environment). 'mean' is classic UCT.
  backup: 'max',
  // Probability that a rollout keeps its previous macro action (temporally correlated exploration). 0 = uniform random.
  rolloutStickiness: 0,
  // 'signed' adds terminalWeight x outcome.scalar. 'gainsOnly' adds only positive outcomes, so the search never prefers
  // stalling short of a poor ending (an unfinished state scores 0) over finishing; losses still cost via step rewards.
  terminalValue: 'signed',
  // Optional learned leaf value: evaluate(state) estimates the discounted return still to come from a non-terminal state.
  // When given, it is added at the end of every rollout that stops before a terminal state.
  evaluate: null,
  // Optional learned prior: prior(state, legalActions) returns one probability per action; switches selection to PUCT.
  prior: null,
});

function legalOf(adapter, state, observerId) {
  return adapter.isTerminal(state) ? [] : [...adapter.legalActions(state, observerId)].sort((a, b) => compareCodeUnits(actionKey(a), actionKey(b)));
}

// Apply `action` for up to `repeat` ticks. Returns the end state, the discounted reward and ticks used.
function macroStep(adapter, state, action, repeat, discount, observerId) {
  let s = state, total = 0, factor = 1, ticks = 0;
  const key = actionKey(action);
  for (let i = 0; i < repeat; i++) {
    if (adapter.isTerminal(s)) break;
    if (i > 0) {
      const still = adapter.legalActions(s, observerId).find(a => actionKey(a) === key);
      if (!still) break;
      action = still;
    }
    const r = adapter.step(s, action);
    total += factor * r.reward; factor *= discount; ticks++;
    s = r.state;
  }
  return { state: s, reward: total, factor, ticks };
}

function terminalValue(adapter, state, terminalWeight, mode = 'signed') {
  if (!adapter.isTerminal(state)) return 0;
  const o = adapter.outcome(state), x = Number.isFinite(o?.scalar) ? o.scalar : 0;
  return terminalWeight * (mode === 'gainsOnly' ? Math.max(0, x) : x);
}

// Random macro-action rollout. `scripted` (action keys) is followed first while those actions stay legal; this is how
// the previous decision's best plan is re-evaluated (warm start). `trace` receives the macro action keys used.
function rollout(adapter, state, ticksLeft, cfg, random, observerId, scripted = [], trace = []) {
  let s = state, total = 0, factor = 1, k = 0;
  while (ticksLeft > 0 && !adapter.isTerminal(s)) {
    const legal = legalOf(adapter, s, observerId);
    if (!legal.length) break;
    const want = k < scripted.length ? legal.find(x => actionKey(x) === scripted[k]) : undefined;
    const prev = trace.length ? trace[trace.length - 1] : null;
    const sticky = !want && prev !== null && cfg.rolloutStickiness > 0 && random() < cfg.rolloutStickiness ? legal.find(x => actionKey(x) === prev) : undefined;
    const a = want ?? sticky ?? legal[Math.floor(random() * legal.length)];
    k++; trace.push(actionKey(a));
    const m = macroStep(adapter, s, a, Math.min(cfg.repeat, ticksLeft), cfg.discount, observerId);
    total += factor * m.reward; factor *= m.factor; ticksLeft -= Math.max(1, m.ticks); s = m.state;
  }
  if (!adapter.isTerminal(s) && typeof cfg.evaluate === 'function') return total + factor * cfg.evaluate(s);
  return total + factor * terminalValue(adapter, s, cfg.terminalWeight, cfg.terminalValue);
}

function makeNode(adapter, state, depth, observerId) {
  return { state, depth, terminal: adapter.isTerminal(state), untried: null, children: [], visits: 0, valueSum: 0, best: -Infinity };
}

export function searchMcts({ adapter, state, observerId = 'agent', seed = 1n, warmPlan = [], ...overrides }) {
  const cfg = { ...MCTS_DEFAULTS, ...overrides };
  if (!Number.isInteger(cfg.simulations) || cfg.simulations <= 0) throw new Error('simulations must be a positive integer');
  if (adapter.isTerminal(state)) throw new Error('Cannot search from a terminal state');
  const root = makeNode(adapter, adapter.cloneState(state), 0, observerId);
  root.untried = legalOf(adapter, root.state, observerId);
  if (!root.untried.length) throw new Error('No legal actions at root');
  let lo = Infinity, hi = -Infinity;
  const norm = v => (hi > lo ? (v - lo) / (hi - lo) : 0.5);
  if (cfg.backup !== 'max' && cfg.backup !== 'mean') throw new Error('backup must be max or mean');
  if (cfg.terminalValue !== 'signed' && cfg.terminalValue !== 'gainsOnly') throw new Error('terminalValue must be signed or gainsOnly');
  const nodeValue = n => (cfg.backup === 'max' ? n.best : n.valueSum / n.visits);

  let bestPlan = [], bestReturn = -Infinity;
  for (let sim = 0; sim < cfg.simulations; sim++) {
    const random = createSeededRandom(deriveSeed(seed, MCTS_ENGINE_ID, sim));
    // Simulation 0 replays the warm-start plan (the previous best plan minus its executed first macro).
    const scripted = sim === 0 ? warmPlan : [];
    const path = [];
    let node = root;
    if (scripted.length) {
      // Follow the scripted plan through the tree, expanding the matching child at the first missing level.
      while (!node.terminal && node.depth < cfg.maxTreeDepth && path.length < scripted.length) {
        const want = scripted[path.length];
        if (node.untried === null) node.untried = legalOf(adapter, node.state, observerId);
        let edge = node.children.find(e => actionKey(e.action) === want);
        if (!edge) {
          const idx = node.untried.findIndex(a => actionKey(a) === want);
          if (idx < 0) break;
          const action = node.untried.splice(idx, 1)[0];
          const m = macroStep(adapter, node.state, action, cfg.repeat, cfg.discount, observerId);
          edge = { action, reward: m.reward, factor: m.factor, ticks: m.ticks, child: makeNode(adapter, m.state, node.depth + 1, observerId) };
          node.children.push(edge); path.push(edge); node = edge.child; break;
        }
        path.push(edge); node = edge.child;
      }
    }
    // Selection
    if (!scripted.length && typeof cfg.prior === 'function') {
      // PUCT with a learned prior: unvisited actions compete with visited ones (first-play value = parent's value).
      while (!node.terminal && node.depth < cfg.maxTreeDepth) {
        if (node.priors === undefined) { if (node.untried === null) node.untried = legalOf(adapter, node.state, observerId); node.priors = new Map(); const p = cfg.prior(node.state, node.untried); node.untried.forEach((a, i) => node.priors.set(actionKey(a), p[i])); }
        const sqrtN = Math.sqrt(node.visits + 1), parentQ = node.visits ? norm(nodeValue(node)) : 0.5;
        let best = null, bestScore = -Infinity, bestUntried = -1;
        for (const edge of node.children) {
          const q = norm(edge.reward + edge.factor * nodeValue(edge.child)), score = q + cfg.exploration * node.priors.get(actionKey(edge.action)) * sqrtN / (1 + edge.child.visits);
          if (score > bestScore) { bestScore = score; best = edge; bestUntried = -1; }
        }
        node.untried.forEach((a, i) => { const score = parentQ + cfg.exploration * node.priors.get(actionKey(a)) * sqrtN; if (score > bestScore) { bestScore = score; best = null; bestUntried = i; } });
        if (bestUntried >= 0) {
          const action = node.untried.splice(bestUntried, 1)[0];
          const m = macroStep(adapter, node.state, action, cfg.repeat, cfg.discount, observerId);
          const edge = { action, reward: m.reward, factor: m.factor, ticks: m.ticks, child: makeNode(adapter, m.state, node.depth + 1, observerId) };
          node.children.push(edge); path.push(edge); node = edge.child; break;
        }
        if (!best) break;
        path.push(best); node = best.child;
      }
    } else {
    while (!scripted.length && node.untried && node.untried.length === 0 && node.children.length && !node.terminal) {
      const logN = Math.log(node.visits + 1);
      let best = null, bestScore = -Infinity;
      for (const edge of node.children) {
        const q = edge.child.visits ? norm(edge.reward + edge.factor * nodeValue(edge.child)) : 1;
        const score = q + cfg.exploration * Math.sqrt(logN / (edge.child.visits + 1));
        if (score > bestScore) { bestScore = score; best = edge; }
      }
      path.push(best); node = best.child;
    }
    // Expansion
    if (!scripted.length && !node.terminal && node.depth < cfg.maxTreeDepth) {
      if (node.untried === null) node.untried = legalOf(adapter, node.state, observerId);
      if (node.untried.length) {
        const idx = Math.floor(random() * node.untried.length);
        const action = node.untried.splice(idx, 1)[0];
        const m = macroStep(adapter, node.state, action, cfg.repeat, cfg.discount, observerId);
        const child = makeNode(adapter, m.state, node.depth + 1, observerId);
        const edge = { action, reward: m.reward, factor: m.factor, ticks: m.ticks, child };
        node.children.push(edge); path.push(edge); node = child;
      }
    }
    }
    let leafValue;
    // Evaluation
    const usedTicks = path.reduce((t, e) => t + e.ticks, 0);
    const trace = path.map(e => actionKey(e.action));
    leafValue = node.terminal ? terminalValue(adapter, node.state, cfg.terminalWeight, cfg.terminalValue)
      : rollout(adapter, node.state, Math.max(0, cfg.horizonTicks - usedTicks), cfg, random, observerId, scripted.slice(path.length), trace);
    // Backup (returns are stored per node, from that node's point of view)
    let ret = leafValue;
    node.visits++; node.valueSum += ret; node.best = Math.max(node.best, ret);
    for (let i = path.length - 1; i >= 0; i--) {
      const e = path[i];
      ret = e.reward + e.factor * ret;
      lo = Math.min(lo, ret); hi = Math.max(hi, ret);
      const parent = i === 0 ? root : path[i - 1].child;
      parent.visits++; parent.valueSum += ret; parent.best = Math.max(parent.best, ret);
    }
    if (!path.length) { lo = Math.min(lo, ret); hi = Math.max(hi, ret); }
    if (path.length && ret > bestReturn) { bestReturn = ret; bestPlan = trace; }
  }

  const ranking = root.children.map(e => ({
    action: e.action,
    actionKey: actionKey(e.action),
    visits: e.child.visits,
    meanValue: e.child.visits ? e.reward + e.factor * (e.child.valueSum / e.child.visits) : null,
    bestValue: e.child.visits ? e.reward + e.factor * e.child.best : null,
  }));
  const score = e => (cfg.backup === 'max' ? e.bestValue : e.meanValue) ?? -Infinity;
  // 'max': pick the action with the best return found (deterministic world); 'mean': most visited, as in UCT.
  ranking.sort((a, b) => (cfg.backup === 'max' ? score(b) - score(a) || b.visits - a.visits : b.visits - a.visits || score(b) - score(a)) || compareCodeUnits(a.actionKey, b.actionKey));
  // Principal variation (most-visited path), for explanation only.
  const pv = []; let n = root;
  while (n.children.length) { const e = n.children.reduce((x, y) => (y.child.visits > x.child.visits ? y : x)); pv.push(actionKey(e.action)); n = e.child; }
  // With 'max' backup the selected action is the first macro of bestPlan (same return); bestPlan is returned for warm starts.
  return { engineId: MCTS_ENGINE_ID, config: cfg, selected: ranking[0], ranking, principalVariation: pv, bestPlan, bestReturn, rootVisits: root.visits };
}
