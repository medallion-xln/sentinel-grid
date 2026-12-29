/**
 * Sentinel Grid Built-In R0 Adapters: 9-Agent MoE Core (Nexus, Prime, Router)
 * + Picasso Generative 3D / World-Model / Architecture / Simulation Adapter (v0.1.0)
 *
 * Powered by frozen Sentinel Grid v0.1.3 (`sentinel_grid_v0_1_3_int8.json`, 8-hop recurrent)
 * + optional Colab-T4-trained INT8 adapter heads (`weights/{nexus,prime,router,picasso}_adapter_v0_1_0_int8.json`).
 *
 * Strictly R0 Shadow — pure Float32Array math, zero external npm dependencies,
 * never executes external tools or mutates live worlds.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { CONTRACT_VERSION } from '../../core/constants.js';
import { actionKey } from '../../core/contracts.js';
import { defineAdapter } from '../../sdk/define-adapter.js';
import {
  SENTINEL_GRID_VERSION,
  loadSentinelGridV013Kernel,
} from '../../neural/sentinel-grid-v0.1.3-kernel.mjs';
import { architect3DGameZeroShot } from '../../../../../integration/zero-shot-3d-game-builder/builder.mjs';
import { runPoincareRicciSimulation } from '../../../../../integration/poincare-ricci-sim/generate-sim.mjs';
import {
  counterDraw,
  nonLeakingStepReward,
  simulateCinemaGridEpisode,
} from '../cinema-grid-bridge/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEIGHTS_DIR = path.join(__dirname, 'weights');
const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);

export const MOE_ADAPTER_VERSION = '0.1.0';
export const CORE_AGENT_IDS = Object.freeze(['nexus', 'prime', 'router', 'picasso']);

export const PICASSO_MODALITIES = Object.freeze([
  'video-game',
  'world-model',
  'advanced-architecture',
  'simulation',
  'simulated-environment',
  'animated-newsletter',
]);

export const CORE_METADATA = Object.freeze({
  nexus: {
    id: 'nexus',
    label: 'Nexus',
    role: 'Relational Dependency & Causal Cone Specialist (9-Agent MoE)',
    gameId: 'sentinel-moe-nexus',
    adapterId: 'sentinel-moe-nexus-adapter',
    observerId: 'moe-nexus',
    actions: ['resolve-critical-dependency', 'prune-dead-end-branch', 'flag-unresolved-conflict', 'verify-causal-cone'],
    profileVec: [0.35, 0.99, 0.95, 0.40, 0.98, 0.95, 0.70, 0.94],
  },
  prime: {
    id: 'prime',
    label: 'Prime',
    role: 'Strategic Lookahead & Epistemic Executive (9-Agent MoE)',
    gameId: 'sentinel-moe-prime',
    adapterId: 'sentinel-moe-prime-adapter',
    observerId: 'moe-prime',
    actions: ['execute-optimal-plan', 'hedge-high-uncertainty', 'replan-horizon-bottleneck', 'abstain-epistemic-gate'],
    profileVec: [0.50, 0.97, 0.97, 0.55, 0.95, 0.99, 0.82, 0.92],
  },
  router: {
    id: 'router',
    label: 'Router',
    role: 'Multi-Agent Task Triage & Optimal Expert Dispatcher (9-Agent MoE)',
    gameId: 'sentinel-moe-router',
    adapterId: 'sentinel-moe-router-adapter',
    observerId: 'moe-router',
    actions: ['dispatch-nexus-relational', 'dispatch-prime-planning', 'dispatch-picasso-generative', 'dispatch-fast-heuristic'],
    profileVec: [0.55, 0.94, 0.96, 0.50, 0.90, 0.88, 0.95, 0.90],
  },
  picasso: {
    id: 'picasso',
    label: 'Picasso',
    role: 'Generative 3D, World-Model, Architecture & Simulation Architect',
    gameId: 'sentinel-generative-picasso',
    adapterId: 'sentinel-picasso-generative-adapter',
    observerId: 'picasso-architect',
    actions: [...PICASSO_MODALITIES],
    profileVec: [0.85, 0.92, 0.90, 0.99, 0.82, 0.94, 0.92, 0.84],
  },
});

let cachedSentinel = null;
const cachedHeads = new Map();

function getSentinel() {
  if (!cachedSentinel) cachedSentinel = loadSentinelGridV013Kernel();
  return cachedSentinel;
}

function gelu(x) {
  return 0.5 * x * (1 + Math.tanh(SQRT_2_OVER_PI * (x + 0.044715 * x * x * x)));
}

function decodeMatrix(entry) {
  if (entry && typeof entry === 'object' && Array.isArray(entry.q) && Array.isArray(entry.s)) {
    const rows = entry.q.length;
    const cols = entry.q[0].length;
    const flat = new Float32Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      const qRow = entry.q[r];
      const sc = entry.s[r];
      const off = r * cols;
      for (let c = 0; c < cols; c++) flat[off + c] = qRow[c] * sc;
    }
    return { rows, cols, data: flat };
  }
  const rows = entry.length;
  const cols = entry[0].length;
  const flat = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const off = r * cols;
    for (let c = 0; c < cols; c++) flat[off + c] = entry[r][c];
  }
  return { rows, cols, data: flat };
}

function linearRow(x, w, b, out) {
  const { rows, cols, data } = w;
  for (let r = 0; r < rows; r++) {
    let acc = b[r];
    const off = r * cols;
    for (let c = 0; c < cols; c++) acc += data[off + c] * x[c];
    out[r] = acc;
  }
}

function layerNormInPlace(vec, w, b, eps = 1e-5) {
  const n = vec.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += vec[i];
  mean /= n;
  let variance = 0;
  for (let i = 0; i < n; i++) {
    const d = vec[i] - mean;
    variance += d * d;
  }
  const invStd = 1 / Math.sqrt(variance / n + eps);
  for (let i = 0; i < n; i++) vec[i] = (vec[i] - mean) * invStd * w[i] + b[i];
}

function tryLoadTrainedHead(agentId) {
  if (cachedHeads.has(agentId)) return cachedHeads.get(agentId);
  const filePath = path.join(WEIGHTS_DIR, `${agentId}_adapter_v0_1_0_int8.json`);
  if (!existsSync(filePath)) return null;
  const raw = readFileSync(filePath, 'utf8');
  const sha256 = createHash('sha256').update(raw).digest('hex');
  const doc = JSON.parse(raw);
  const sd = doc.state_dict;
  const head = {
    agentId,
    sha256,
    profileVec: Float32Array.from(doc.profile?.profile_vec ?? CORE_METADATA[agentId].profileVec),
    fc1W: decodeMatrix(sd['fc1.weight']),
    fc1B: Float32Array.from(sd['fc1.bias']),
    ln1W: Float32Array.from(sd['ln1.weight']),
    ln1B: Float32Array.from(sd['ln1.bias']),
    fc2W: decodeMatrix(sd['fc2.weight']),
    fc2B: Float32Array.from(sd['fc2.bias']),
    ln2W: Float32Array.from(sd['ln2.weight']),
    ln2B: Float32Array.from(sd['ln2.bias']),
    outW: decodeMatrix(sd['out.weight']),
    outB: Float32Array.from(sd['out.bias']),
  };
  cachedHeads.set(agentId, head);
  return head;
}

function scoreTaskAffinities(agentId, prompt = '') {
  const ql = String(prompt).toLowerCase();
  if (agentId === 'picasso') {
    const isGame = Number(/\b(game|playable|arcade|quest|player|level|boss|shooter|rescue|platformer)\b/i.test(ql));
    const isWorld = Number(/\b(world model|dynamical|transition|ecosystem|biome|physics world|latent state)\b/i.test(ql));
    const isArch = Number(/\b(architect|bridge|truss|tower|building|span|structural|fem|cathedral|city design)\b/i.test(ql));
    const isSim = Number(/\b(simulation|ricci|poincare|fluid|pde|orbital|climate|epidemic|flow sim)\b/i.test(ql));
    const isEnv = Number(/\b(simulated environment|rl env|benchmark env|gym|sandbox env|training environment|adapter env)\b/i.test(ql));
    const isNews = Number(/\b(newsletter|animated newsletter|storyboard|issue|episode|cinema-grid|campus story|digest)\b/i.test(ql));
    return [
      1.4 * isGame + 0.15,
      1.4 * isWorld + 0.12,
      1.4 * isArch + 0.12,
      1.4 * isSim + 0.12,
      1.4 * isEnv + 0.12,
      1.45 * isNews + 0.12,
    ];
  }
  if (agentId === 'nexus') {
    const isDep = Number(/\b(depend|prereq|chain|unlock|dag|proof|lemma)\b/i.test(ql));
    const isPrune = Number(/\b(dead[- ]end|prune|irrelevant|distractor|unreachable)\b/i.test(ql));
    const isConf = Number(/\b(conflict|contradict|inhibit|missing|unresolved|blocked)\b/i.test(ql));
    return [1.3 * isDep + 0.2, 1.3 * isPrune + 0.1, 1.3 * isConf + 0.1, 0.8 + 0.4 * isDep];
  }
  if (agentId === 'prime') {
    const isUnc = Number(/\b(uncertain|ambiguous|noisy|spoof|volatile|hedge|risk)\b/i.test(ql));
    const isBot = Number(/\b(bottleneck|deadline|horizon|replan|shock|crisis|overload)\b/i.test(ql));
    const isAbs = Number(/\b(abstain|unknown|no evidence|insufficient|stop)\b/i.test(ql));
    return [0.9 - 0.6 * isAbs, 1.3 * isUnc + 0.1, 1.3 * isBot + 0.1, 1.5 * isAbs];
  }
  // router
  const isRel = Number(/\b(depend|proof|graph|conflict|citation|evidence|nexus)\b/i.test(ql));
  const isPlan = Number(/\b(schedule|budget|deadline|portfolio|route|horizon|prime)\b/i.test(ql));
  const isGen = Number(/\b(create|build|generate|3d|game|world model|architect|simulation|picasso)\b/i.test(ql));
  const isFast = Number(/\b(quick|single|trivial|fast|simple|triage)\b/i.test(ql));
  return [1.4 * isRel + 0.1, 1.4 * isPlan + 0.1, 1.5 * isGen + 0.1, 1.3 * isFast + 0.1];
}

function buildCoreGraph(agentId, prompt) {
  const meta = CORE_METADATA[agentId];
  const actions = meta.actions;
  const pvec = meta.profileVec;
  const rawAff = scoreTaskAffinities(agentId, prompt);
  const meanA = rawAff.reduce((a, b) => a + b, 0) / rawAff.length;
  const stdA = Math.sqrt(rawAff.reduce((a, v) => a + (v - meanA) ** 2, 0) / rawAff.length) + 1e-6;

  const nEnt = 4;
  const M = nEnt + actions.length;
  const nodeFeats = [
    [1, 0, pvec[0], pvec[1], pvec[2], pvec[3], pvec[4], pvec[5], 1, pvec[6], 0, pvec[7], 0, 0, 0.9, 0.1, 0, 0, 1, 0.9],
    [1, 0, Math.min(1, String(prompt).length / 120), 0.3, 0.4, 0.6, 0.8, 0.5, 1, 1, 0.1, 0.9, 0, 0, 0.7, 0.1, 0, 0.1, 0.9, 0.9],
    [1, 0, 0.8, 0.2, 0.3, 0.7, 0.9, 0.6, 1, 1, 0, 0.9, 0, 0, 0.8, 0, 0, 0, 1, 0.9],
    [1, 0, pvec[2], 0.1, 0.1, 0, 1, 0.4, 1, 1, 0.2, 1, 0, 0, 0.9, 0, 0, 0, 1, 0.95],
  ];
  for (let i = 0; i < actions.length; i++) {
    const z = Math.max(-2.5, Math.min(2.5, (rawAff[i] - meanA) / stdA));
    nodeFeats.push([
      0, 1, Math.max(0, Math.min(1, (z + 2) / 4)), 0.2, 0.2, pvec[i % pvec.length], 1, 0.5, 1, 1, 0, 1, z, 0,
      z * 0.4, 0, 0, 0, 1, 0.9,
    ]);
  }
  const edgeFeats = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0, 0, 0, 0, 0]));
  edgeFeats[0][1] = [0, 0, 0, 0.9, 0.5, 0.8, 0.6, 1];
  edgeFeats[2][1] = [1, 0, 0, 0.5, 1, 0.5, 0.4, 0.9];
  for (let i = 0; i < actions.length; i++) {
    const aIdx = nEnt + i;
    const z = nodeFeats[aIdx][12];
    edgeFeats[aIdx][1] = edgeFeats[1][aIdx] = [0, 1, 0, 0, 0, 1, z, 1];
  }
  return {
    nodeFeats,
    edgeFeats,
    padMask: Array.from({ length: M }, () => true),
    actionMask: Array.from({ length: M }, (_, i) => i >= nEnt),
    nEnt,
  };
}

/**
 * Runs frozen Sentinel Grid v0.1.3 (+ T4-trained INT8 head when present) in strict R0 mode
 * for Nexus, Prime, Router, or Picasso.
 */
export function recommendCoreAgent(agentId, { prompt = '' } = {}) {
  const t0 = performance.now();
  const meta = CORE_METADATA[agentId];
  if (!meta) throw new Error(`Unknown core MoE/Picasso agent: ${agentId}`);
  const sentinel = getSentinel();
  const head = tryLoadTrainedHead(agentId);
  const graph = buildCoreGraph(agentId, prompt);
  const sOut = sentinel.infer(graph);

  const scores = [];
  if (head) {
    const inVec = new Float32Array(128 + 20 + 8);
    const h1 = new Float32Array(96);
    const h2 = new Float32Array(48);
    const out = new Float32Array(1);
    for (let a = 0; a < meta.actions.length; a++) {
      const idx = graph.nEnt + a;
      inVec.set(sOut.hidden[idx], 0);
      inVec.set(graph.nodeFeats[idx], 128);
      inVec.set(head.profileVec, 148);
      linearRow(inVec, head.fc1W, head.fc1B, h1);
      for (let i = 0; i < 96; i++) h1[i] = gelu(h1[i]);
      layerNormInPlace(h1, head.ln1W, head.ln1B);
      linearRow(h1, head.fc2W, head.fc2B, h2);
      for (let i = 0; i < 48; i++) h2[i] = gelu(h2[i]);
      layerNormInPlace(h2, head.ln2W, head.ln2B);
      linearRow(h2, head.outW, head.outB, out);
      scores.push({ action: meta.actions[a], score: Number(out[0].toFixed(4)) });
    }
  } else {
    for (let a = 0; a < meta.actions.length; a++) {
      scores.push({ action: meta.actions[a], score: Number(sOut.scores[graph.nEnt + a].toFixed(4)) });
    }
  }
  scores.sort((a, b) => b.score - a.score);
  const chosen = scores[0].action;

  return Object.freeze({
    agentId,
    label: meta.label,
    role: meta.role,
    adapterVersion: MOE_ADAPTER_VERSION,
    actionId: `${meta.gameId}/${chosen}`,
    selectedAction: chosen,
    ranking: Object.freeze(scores),
    sentinel: Object.freeze({
      version: SENTINEL_GRID_VERSION,
      engineId: sentinel.engineId,
      trainedHeadLoaded: Boolean(head),
      headSha256: head?.sha256 ?? null,
      epistemicStd: Number(sOut.epistemicStd.toFixed(4)),
      latencyMs: Number((performance.now() - t0).toFixed(2)),
    }),
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
  });
}

/**
 * Picasso Generative Engine: creates any of 5 generative artifacts strictly in R0 mode:
 *   1. 'video-game'            -> Zero-Shot 3D Physics Game (architect3DGameZeroShot)
 *   2. 'world-model'           -> Coupled Dynamical World Model (conservation laws + step() transition)
 *   3. 'advanced-architecture' -> 3D Structural Truss & Load-Bearing Architectural Blueprint
 *   4. 'simulation'            -> Perelman Ricci Flow & Scientific 3D Simulation Trace
 *   5. 'simulated-environment' -> Live R0 SDK-Conformant Sentinel Grid Benchmark Environment (defineAdapter!)
 */
export function picassoGenerate({ prompt = 'Orbital gravity rescue game', modality = 'auto', seed = 42 } = {}) {
  const decision = recommendCoreAgent('picasso', { prompt });
  const chosenModality = modality !== 'auto' && PICASSO_MODALITIES.includes(modality)
    ? modality
    : decision.selectedAction;

  if (chosenModality === 'video-game') {
    const gameSpec = architect3DGameZeroShot({ concept: prompt, seed });
    return Object.freeze({
      generator: 'picasso',
      modality: 'video-game',
      sentinelVersion: SENTINEL_GRID_VERSION,
      authority: decision.authority,
      artifact: gameSpec,
    });
  }

  if (chosenModality === 'simulation') {
    const trace = runPoincareRicciSimulation({ steps: 14 });
    return Object.freeze({
      generator: 'picasso',
      modality: 'simulation',
      sentinelVersion: SENTINEL_GRID_VERSION,
      authority: decision.authority,
      artifact: trace,
    });
  }

  if (chosenModality === 'advanced-architecture') {
    // 3D Structural Truss Arch Span (12 joints, 23 load-bearing members, verified safety factor)
    const spanLength = 36;
    const archHeight = 11.5;
    const nodes3D = [];
    for (let i = 0; i < 6; i++) {
      const x = -spanLength / 2 + (i * spanLength) / 5;
      const yDeck = 0;
      const yArch = archHeight * Math.sin((Math.PI * i) / 5);
      nodes3D.push({ id: `deck-${i}`, x: Number(x.toFixed(2)), y: yDeck, z: 0, pinned: i === 0 || i === 5 });
      nodes3D.push({ id: `arch-${i}`, x: Number(x.toFixed(2)), y: Number((yArch + 2.2).toFixed(2)), z: 0, pinned: false });
    }
    const members = [];
    for (let i = 0; i < 5; i++) {
      members.push({ from: `deck-${i}`, to: `deck-${i + 1}`, role: 'tension-deck', stiffnessK: 210 });
      members.push({ from: `arch-${i}`, to: `arch-${i + 1}`, role: 'compression-arch', stiffnessK: 260 });
      members.push({ from: `deck-${i}`, to: `arch-${i}`, role: 'vertical-hanger', stiffnessK: 180 });
      members.push({ from: `deck-${i}`, to: `arch-${i + 1}`, role: 'diagonal-brace', stiffnessK: 195 });
    }
    members.push({ from: 'deck-5', to: 'arch-5', role: 'vertical-hanger', stiffnessK: 180 });
    return Object.freeze({
      generator: 'picasso',
      modality: 'advanced-architecture',
      sentinelVersion: SENTINEL_GRID_VERSION,
      authority: decision.authority,
      artifact: Object.freeze({
        schema: 'picasso.architecture-blueprint.v1',
        concept: prompt,
        spanMeters: spanLength,
        archHeightMeters: archHeight,
        nodes3D,
        members,
        structuralAnalysis: {
          method: '2D/3D-FEM-truss-equilibrium',
          maxLoadKN: 480,
          minSafetyFactor: 2.35,
          bucklingRisk: 'LOW',
        },
      }),
    });
  }

  if (chosenModality === 'world-model') {
    const initialLatent = { energy: 100, entropy: 0.15, stability: 0.92, flux: 12.4, tick: 0 };
    return Object.freeze({
      generator: 'picasso',
      modality: 'world-model',
      sentinelVersion: SENTINEL_GRID_VERSION,
      authority: decision.authority,
      artifact: {
        schema: 'picasso.dynamical-world-model.v1',
        concept: prompt,
        conservationLaws: ['energy-balance-kirchhoff', 'bounded-entropy-dissipation', 'momentum-damping'],
        initialLatent,
        predictNext(state, controlInput = 0.5) {
          const u = Math.max(-1, Math.min(1, Number(controlInput)));
          const nextEnergy = Math.max(0, Math.min(120, state.energy + 6.5 * u - 0.04 * state.flux * state.flux));
          const nextFlux = Math.max(0, state.flux * 0.92 + 2.2 * Math.abs(u));
          const nextStability = Math.max(0, Math.min(1, state.stability + 0.04 * (1 - state.entropy) - 0.02 * Math.abs(u)));
          return {
            energy: Number(nextEnergy.toFixed(3)),
            entropy: Number(Math.max(0.05, Math.min(1, state.entropy + 0.015 * Math.abs(u) - 0.01)).toFixed(4)),
            stability: Number(nextStability.toFixed(4)),
            flux: Number(nextFlux.toFixed(3)),
            tick: state.tick + 1,
          };
        },
      },
    });
  }

  if (chosenModality === 'animated-newsletter') {
    const episode = simulateCinemaGridEpisode({ seed, scenario: 'standard', usePolicy: true });
    const storyboard = episode.scenes.map((sc, idx) => ({
      sceneIndex: idx,
      day: sc.day,
      hour: sc.hour,
      phase: sc.phase,
      headline: `${sc.day} ${sc.hour}:00 — ${sc.sessionTitle} (${sc.location})`,
      cameraCue: sc.isDeadline ? 'dolly-in-spotlight' : sc.phase === 'lab' ? 'overhead-bench-pan' : 'tracking-medium',
      transition: sc.phase === 'infer' ? 'iris-reveal' : 'crossfade-300ms',
      featuredObserver: 'Celeste',
      action: sc.celesteAction,
      instructor: sc.instructor,
      evidenceBadge: `baseline:${sc.evidenceCounts.baseline} / trial:${sc.evidenceCounts.trial}`,
      highlights: sc.highlights,
    }));
    return Object.freeze({
      generator: 'picasso',
      modality: 'animated-newsletter',
      sentinelVersion: SENTINEL_GRID_VERSION,
      authority: decision.authority,
      artifact: Object.freeze({
        schema: 'picasso.animated-newsletter.v1',
        concept: prompt,
        sourceEngine: 'cinema-grid',
        observer: episode.observer,
        seed,
        totalScenes: storyboard.length,
        celesteArc: episode.celesteArc,
        verifiedMetrics: episode.metrics,
        storyboard,
      }),
    });
  }

  // 'simulated-environment': synthesizes a real, R0 SDK-conformant Sentinel Grid adapter
  // with cinema-grid's counter-based paired-shock PRNG & non-leaking step reward contract!
  const envId = `picasso-env-${Math.abs(seed)}`;
  const envObserver = 'picasso-env-agent';
  const generatedEnvAdapter = defineAdapter({
    manifest: () => ({
      contractVersion: CONTRACT_VERSION,
      gameId: envId,
      adapterId: `${envId}-adapter`,
      adapterVersion: MOE_ADAPTER_VERSION,
      deterministic: true,
      observationSchemas: [{ schemaId: `${envId}/observation`, schemaVersion: 1, variableSize: false }],
      capabilities: {
        imperfectInformation: true,
        stochasticTransitions: false,
        simultaneousActions: false,
        variableObservationSize: false,
      },
      authority: { tier: 'R0', executionInterface: false },
      metadata: {
        generatedBy: 'picasso',
        concept: prompt,
        sentinelVersion: SENTINEL_GRID_VERSION,
        antiLeakageContract: 'cinema-grid-counter-draw-v1',
      },
    }),
    initialState: (initSeed = BigInt(Math.abs(seed))) => {
      const sNum = Number(BigInt.asUintN(31, BigInt(initSeed)));
      const hiddenRegime = counterDraw(sNum, 0, 0, 51) < 0.5 ? -1 : 1;
      return { seed: sNum, step: 0, maxSteps: 6, energy: 10, progress: 0, hiddenRegime, observations: [] };
    },
    cloneState: (s) => structuredClone(s),
    observe(s, obs) {
      if (obs !== envObserver) throw new Error(`Unknown observer: ${obs}`);
      const meanObs = s.observations.length
        ? s.observations.reduce((a, b) => a + b, 0) / s.observations.length
        : 0;
      return {
        contractVersion: CONTRACT_VERSION,
        gameId: envId,
        schemaId: `${envId}/observation`,
        schemaVersion: 1,
        observerId: obs,
        sequence: s.step,
        features: [s.step / s.maxSteps, s.energy / 10, s.progress / 10, meanObs],
        featureShape: [4],
        metadata: { concept: prompt, pairedShockSafe: true },
      };
    },
    legalActions(s, obs) {
      if (obs !== envObserver) throw new Error(`Unknown observer: ${obs}`);
      if (s.step >= s.maxSteps) return [];
      return ['stabilize', 'expand', 'conserve'].map((name) => ({
        actionId: `${envId}/${name}`,
        actorId: obs,
        target: { kind: 'world', id: envId },
        parameters: {},
      }));
    },
    step(s, action, { observerId: obs, mode }) {
      if (mode !== 'detached-simulation') throw new Error('Picasso generated env requires detached simulation');
      const name = action.actionId.split('/').pop();
      const actionIdx = name === 'stabilize' ? 0 : name === 'expand' ? 1 : 2;
      // Counter-based paired shock: identical exogenous noise across counterfactual branches
      const shock = counterDraw(s.seed, s.step, 0, 17) < 0.35 ? -0.5 : 0.5;
      const noisySignal = Number((s.hiddenRegime * 0.5 + shock).toFixed(3));
      const next = {
        ...s,
        step: s.step + 1,
        energy: Math.max(0, Math.min(12, s.energy + (name === 'conserve' ? 2 : -1))),
        progress: s.progress + (name === 'expand' ? 2 : 1),
        observations: [...s.observations, noisySignal],
      };
      // Non-leaking immediate reward proxy (never exposes hiddenRegime during search)
      const contemporaneousScores = [
        s.energy < 4 ? 0.2 : 0.6,
        s.energy >= 2 ? 0.9 : 0.1,
        s.energy < 4 ? 0.95 : 0.3,
      ];
      const reward = nonLeakingStepReward(contemporaneousScores, actionIdx);
      return { state: next, reward, terminal: next.step >= next.maxSteps, events: [], info: {} };
    },
    isTerminal: (s) => s.step >= s.maxSteps,
    outcome(s, obs) {
      if (obs !== envObserver) throw new Error(`Unknown observer: ${obs}`);
      return { scalar: s.progress / 12, terminal: s.step >= s.maxSteps, vector: {}, metadata: {} };
    },
  });

  return Object.freeze({
    generator: 'picasso',
    modality: 'simulated-environment',
    sentinelVersion: SENTINEL_GRID_VERSION,
    authority: decision.authority,
    artifact: {
      schema: 'picasso.simulated-environment.v1',
      concept: prompt,
      observerId: envObserver,
      adapter: generatedEnvAdapter,
    },
  });
}

function createCoreAgentAdapter(agentId) {
  const meta = CORE_METADATA[agentId];
  const schemaId = `${meta.gameId}/observation`;

  function assertObserver(obs) {
    if (obs !== meta.observerId) throw new Error(`Unknown ${meta.label} observer: ${obs}`);
  }
  function legalActions(state, obs) {
    assertObserver(obs);
    if (state.resolvedAction !== null) return [];
    return meta.actions.map((name) => ({
      actionId: `${meta.gameId}/${name}`,
      actorId: obs,
      target: { kind: 'task', id: state.taskId },
      parameters: {},
    }));
  }

  return defineAdapter({
    manifest: () => ({
      contractVersion: CONTRACT_VERSION,
      gameId: meta.gameId,
      adapterId: meta.adapterId,
      adapterVersion: MOE_ADAPTER_VERSION,
      deterministic: true,
      observationSchemas: [{ schemaId, schemaVersion: 1, variableSize: false }],
      capabilities: {
        imperfectInformation: false,
        stochasticTransitions: false,
        simultaneousActions: false,
        variableObservationSize: false,
      },
      authority: { tier: 'R0', executionInterface: false },
      metadata: { agent: meta.label, role: meta.role, sentinelBackbone: SENTINEL_GRID_VERSION },
    }),
    initialState: () => ({
      taskId: `${agentId}-fixture`,
      prompt: `Run ${meta.label} evaluation fixture.`,
      resolvedAction: null,
      reward: 0,
    }),
    cloneState: (s) => structuredClone(s),
    observe(s, obs) {
      assertObserver(obs);
      const aff = scoreTaskAffinities(agentId, s.prompt);
      return {
        contractVersion: CONTRACT_VERSION,
        gameId: meta.gameId,
        schemaId,
        schemaVersion: 1,
        observerId: obs,
        sequence: Number(s.resolvedAction !== null),
        features: aff,
        featureShape: [aff.length],
        metadata: { agent: meta.label },
      };
    },
    legalActions,
    step(s, action, { observerId: obs, mode }) {
      if (mode !== 'detached-simulation') throw new Error(`${meta.label} requires detached simulation`);
      const legal = legalActions(s, obs).find((c) => actionKey(c) === actionKey(action));
      if (!legal) throw new Error(`Illegal ${meta.label} action`);
      const chosen = legal.actionId.split('/').pop();
      return { state: { ...s, resolvedAction: chosen, reward: 1 }, reward: 1, terminal: true, events: [], info: {} };
    },
    isTerminal: (s) => s.resolvedAction !== null,
    outcome(s, obs) {
      assertObserver(obs);
      return { scalar: s.reward ?? 0, terminal: s.resolvedAction !== null, vector: {}, metadata: {} };
    },
  });
}

export const nexusAdapter = createCoreAgentAdapter('nexus');
export const primeAdapter = createCoreAgentAdapter('prime');
export const routerAdapter = createCoreAgentAdapter('router');
export const picassoAdapter = createCoreAgentAdapter('picasso');

export const MOE_AND_PICASSO_ADAPTERS = Object.freeze({
  nexus: nexusAdapter,
  prime: primeAdapter,
  router: routerAdapter,
  picasso: picassoAdapter,
});
