/**
 * Cinema-Grid Bridge & Counter-Based Paired-Shock Utilities (v0.1.0)
 *
 * Bridges the locked `@medallion/campus-lab` (`cinema-grid`) imperfect-information
 * production adapter to:
 *   1. Sentinel Grid's 20-dim / 8-dim Graph Transformer (zero ground-truth leakage)
 *   2. Counter-based paired-shock PRNG (`counterDraw`) for counterfactual-safe sims
 *   3. Episodic multi-day storyboard extraction for `Celeste` & `Picasso`
 *
 * Never modifies locked files under `production-adapters/cinema-grid/`.
 */
import tables from '../../../production-adapters/cinema-grid/policy.json' with { type: 'json' };
import campus from '../../../production-adapters/cinema-grid/campus.js';
import {
  start,
  advance,
  situation,
  actions as CINEMA_ACTIONS,
  metrics as CINEMA_METRICS,
  policy as tabularPolicy,
  simple as simpleHeuristic,
  results as computeResults,
} from '../../../production-adapters/cinema-grid/world.js';

/**
 * Counter-based deterministic PRNG adopted from `cinema-grid`.
 * Guarantees paired exogenous shocks across counterfactual tree-search branches.
 */
export function counterDraw(seed, a, b, c) {
  let x =
    (seed | 0) ^
    Math.imul(a + 11, 0x9e3779b1) ^
    Math.imul(b + 7, 0x85ebca6b) ^
    Math.imul(c + 13, 0xc2b2ae35);
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/**
 * Computes a non-leaking immediate reward proxy from contemporaneous Q/value scores.
 * Prevents lookahead search from peeking at hidden ground truth.
 */
export function nonLeakingStepReward(actionScores, chosenIndex) {
  const maxQ = Math.max(...actionScores);
  return Math.tanh((actionScores[chosenIndex] ?? 0) - maxQ);
}

/**
 * Encodes a `cinema-grid` decision strictly from contemporaneous imperfect-information
 * observations into Sentinel Grid's 20-dim node / 8-dim edge graph format.
 *
 * Nodes (7 total):
 *   0: Self / Team state (energy, skill, trust, booked, lead)
 *   1: Lab & Bench context (capacity, deadline, day progress, disruption risk)
 *   2: Evidence state (zero count, test count, paired ready, observed delta)
 *   3: Peer / Teaching context (min peer skill, max peer skill, low-energy flag)
 *   4..6: 3 candidate actions for the active role (plan / lab / infer / teach)
 */
export function encodeCinemaGridDecisionGraph(state, teamIdx, memberIdx, role, { noImm = false } = {}) {
  const g = state.teams[teamIdx];
  const c = situation(state, g);
  const p = g.people[memberIdx];
  const peers = g.people.filter((_, idx) => idx !== memberIdx);
  const minPeerSkill = Math.min(...peers.map((v) => v.skill));
  const maxPeerSkill = Math.max(...peers.map((v) => v.skill));
  const anyExhausted = Number(g.people.some((v) => v.energy === 0));
  const lowSkillCount = g.people.filter((v) => v.skill < 2).length / 3;
  const highSkillCount = g.people.filter((v) => v.skill >= 4).length / 3;
  const isLead = Number(c.lead === memberIdx);
  const relPos = ((memberIdx - c.lead + 3) % 3) / 2;
  const hasZero = Number(g.zero.length > 0);
  const hasTest = Number(g.test.length > 0);
  const ready = Number(c.ready);
  const deltaClip = Math.max(-2, Math.min(2, c.delta)) / 2;
  const canCoach = Number(p.skill > minPeerSkill && minPeerSkill < 4 && p.energy > 0);
  const capNorm = (c.capacity - 1); // 0 if 1 slot, 1 if 2 slots
  const deadline = Number(c.deadline);
  const dayNorm = c.day / 6;

  // Immediate heuristic hint per action (strictly zeroed when noImm = true)
  const imm = [0, 0, 0];
  if (!noImm) {
    if (role === 0) {
      imm[0] = p.energy > 0 && p.skill < 4 ? 0.55 : -0.1;
      imm[1] = p.energy > 0 && c.capacity === 1 && !isLead ? 0.5 : -0.05;
      imm[2] = p.energy < 2 ? 0.75 : -0.2;
    } else if (role === 1) {
      imm[0] = p.energy > 0 && !hasZero ? 0.7 : 0.1;
      imm[1] = p.energy > 0 && !hasTest ? 0.7 : 0.1;
      imm[2] = canCoach ? 0.65 : -0.2;
    } else if (role === 2) {
      imm[0] = ready && c.delta < -0.45 ? 0.85 : -0.4;
      imm[1] = !ready || Math.abs(c.delta) <= 0.45 ? 0.6 : -0.1;
      imm[2] = ready && c.delta > 0.45 ? 0.85 : -0.4;
    } else {
      imm[0] = lowSkillCount >= 0.5 ? 0.75 : 0.1;
      imm[1] = highSkillCount >= 0.5 ? 0.75 : 0.1;
      imm[2] = 0.45;
    }
  }

  const r0 = Number(role === 0);
  const r1 = Number(role === 1);
  const r2 = Number(role === 2);
  const r3 = Number(role === 3);

  const nodeFeats = [
    // 0: Self
    [1, 0, p.skill / 5, p.energy / 5, p.trust / 5, Number(p.booked), isLead, relPos, r0, r1, r2, r3, 0, 0, dayNorm, 0, 0, 0, 1, 0.9],
    // 1: Bench & deadline
    [1, 0, capNorm, deadline, dayNorm, Number(state.scenario === 'disruption'), c.block / 2, 0.5, r0, r1, r2, r3, 0, 0, 0.7, 0.2, 0, 0, 1, 0.9],
    // 2: Paired evidence
    [1, 0, ready, hasZero, hasTest, deltaClip, Math.min(1, g.zero.length / 3), Math.min(1, g.test.length / 3), r0, r1, r2, r3, 0, 0, ready ? 0.9 : 0.2, Math.abs(deltaClip), 0, 0, 1, 0.9],
    // 3: Peer & teaching
    [1, 0, minPeerSkill / 5, maxPeerSkill / 5, lowSkillCount, highSkillCount, anyExhausted, canCoach, r0, r1, r2, r3, 0, 0, 0.6, 0, 0, 0, 1, 0.9],
    // 4..6: 3 legal actions (one-hot action slot encoded in cols 2..4 + role in 8..11 + imm in 12)
    [0, 1, 1, 0, 0, p.energy / 5, p.skill / 5, ready, r0, r1, r2, r3, imm[0], 0, imm[0] * 0.4, deltaClip, capNorm, deadline, 1, 0.9],
    [0, 1, 0, 1, 0, Number(p.booked), canCoach, hasZero, r0, r1, r2, r3, imm[1], 0, imm[1] * 0.4, deltaClip, capNorm, deadline, 1, 0.9],
    [0, 1, 0, 0, 1, p.energy < 2 ? 1 : 0, canCoach, hasTest, r0, r1, r2, r3, imm[2], 0, imm[2] * 0.4, deltaClip, capNorm, deadline, 1, 0.9],
  ];

  const M = 7;
  const edgeFeats = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0, 0, 0, 0, 0]));
  // Entity-entity causal & resource links
  edgeFeats[0][1] = edgeFeats[1][0] = [1, 0, 0, Number(p.booked), capNorm, deadline, p.energy / 5, 1];
  edgeFeats[0][2] = edgeFeats[2][0] = [0, 1, 0, ready, hasZero, hasTest, deltaClip, 1];
  edgeFeats[0][3] = edgeFeats[3][0] = [0, 0, 1, canCoach, lowSkillCount, highSkillCount, p.trust / 5, 1];
  edgeFeats[1][2] = edgeFeats[2][1] = [1, 0, 0, deadline, ready, capNorm, Math.abs(deltaClip), 1];

  // Action-entity links
  for (let a = 0; a < 3; a++) {
    const idx = 4 + a;
    edgeFeats[idx][0] = edgeFeats[0][idx] = [0, 1, 0, a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0, p.energy / 5, 1];
    edgeFeats[idx][1] = edgeFeats[1][idx] = [1, 0, 0, capNorm, deadline, Number(p.booked), imm[a], 1];
    edgeFeats[idx][2] = edgeFeats[2][idx] = [0, 0, 1, ready, hasZero, hasTest, deltaClip, 1];
    edgeFeats[idx][3] = edgeFeats[3][idx] = [0, 0, 0, canCoach, lowSkillCount, highSkillCount, anyExhausted, 1];
  }

  return {
    nodeFeats,
    edgeFeats,
    padMask: [true, true, true, true, true, true, true],
    actionMask: [false, false, false, false, true, true, true],
    actionOffset: 4,
  };
}

/**
 * Evaluates a Sentinel Grid neural kernel (or tabular/simple policy) across N seeds of `cinema-grid`.
 */
export function evaluateCinemaGridPolicy({
  mode = 'trained-tabular',
  kernel = null,
  seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  scenario = 'standard',
  noImm = false,
} = {}) {
  const acc = Object.fromEntries(CINEMA_METRICS.map((m) => [m, 0]));
  for (const seed of seeds) {
    const s = start(seed, scenario);
    while (s.tick < 21) {
      advance(
        s,
        (role, k, id) => {
          if (mode === 'trained-tabular') return tabularPolicy(tables, role, k);
          if (mode === 'simple') return simpleHeuristic(role, k);
          if (!kernel) throw new Error('Neural evaluation mode requires a Sentinel Grid kernel');
          // Map actor id back to (teamIdx, memberIdx)
          let teamIdx = 0;
          let memberIdx = 0;
          if (role === 3) {
            // Find the team currently being advanced with this instructor
            const day = Math.floor(s.tick / 3);
            const tId = id - 21;
            const baseTeacher = campus.sessions[day * 3].teacher;
            teamIdx = ((tId - baseTeacher) % 10 + 10) % 10;
            if (teamIdx >= s.teams.length) teamIdx = 0;
          } else {
            teamIdx = Math.floor(id / 3);
            memberIdx = id % 3;
          }
          const g = encodeCinemaGridDecisionGraph(s, teamIdx, memberIdx, role, { noImm });
          const { scores } = kernel.infer({
            nodeFeats: g.nodeFeats,
            edgeFeats: g.edgeFeats,
            padMask: g.padMask,
            actionMask: g.actionMask,
          });
          let bestA = 0;
          let bestS = -Infinity;
          for (let a = 0; a < 3; a++) {
            const sc = scores[g.actionOffset + a];
            if (sc > bestS) {
              bestS = sc;
              bestA = a;
            }
          }
          return bestA;
        },
        false
      );
    }
    const r = computeResults(s);
    for (const m of CINEMA_METRICS) acc[m] += r[m] / seeds.length;
  }
  return Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, Number(v.toFixed(4))]));
}

/**
 * Runs a complete 21-tick `cinema-grid` week and extracts structured storyboard scenes
 * for Celeste (sole observer) and Picasso's `animated-newsletter` modality.
 */
export function simulateCinemaGridEpisode({ seed = 42, scenario = 'standard', usePolicy = true } = {}) {
  const s = start(seed, scenario);
  const scenes = [];
  const decide = usePolicy
    ? (role, k) => tabularPolicy(tables, role, k)
    : (role, k) => simpleHeuristic(role, k);

  while (s.tick < 21) {
    const tick = s.tick;
    const session = campus.sessions[tick];
    const phaseName = ['plan', 'lab', 'infer'][tick % 3];
    const { events } = advance(s, decide, true);
    const celesteTeamEvent = events[0]; // Team 0 includes Celeste (id=0)
    scenes.push({
      tick,
      day: session.day,
      hour: session.hour,
      phase: phaseName,
      sessionTitle: session.title,
      location: session.place,
      instructor: campus.faculty[session.teacher],
      celesteAction: celesteTeamEvent.decisions[0],
      teamDecisions: celesteTeamEvent.decisions,
      highlights: celesteTeamEvent.details,
      benchCapacity: celesteTeamEvent.capacity,
      isDeadline: celesteTeamEvent.deadline,
      evidenceCounts: { baseline: celesteTeamEvent.counts[0], trial: celesteTeamEvent.counts[1] },
    });
  }

  const finalMetrics = computeResults(s);
  const celesteFinal = s.teams[0].people[0];
  return Object.freeze({
    gameId: 'cinema-grid',
    observer: 'celeste',
    seed,
    scenario,
    totalScenes: scenes.length,
    celesteArc: {
      finalSkill: celesteFinal.skill,
      finalEnergy: celesteFinal.energy,
      finalTrust: celesteFinal.trust,
    },
    metrics: Object.fromEntries(Object.entries(finalMetrics).map(([k, v]) => [k, Number(v.toFixed(4))])),
    scenes,
  });
}

export { CINEMA_ACTIONS, CINEMA_METRICS, tables as CINEMA_POLICY_TABLES };
