/**
 * Sentinel Grid Built-In R0 Adapter: Purple-Team Cybersecurity (Attack & Defense Simulation)
 * ==========================================================================================
 * Detached, abstract, graph-theoretic Red-vs-Blue cybersecurity simulation adapter
 * modeled on MITRE ATT&CK / D3FEND attack-graph concepts.
 *
 * STRICT SAFETY & R0 BOUNDARIES:
 *   - Purely abstract in-memory network graph simulation (`mode: 'detached-simulation'` only).
 *   - ZERO real exploit payloads, ZERO network sockets, ZERO OS/shell commands, ZERO live dispatch.
 *   - Strict `R0` advisory authority (`executionInterface: false`, `canDispatch: false`).
 *
 * Supports BOTH observers:
 *   - `'blue-defender'` (Defense: patch, isolate, deception honeypot, rotate tokens, hunt, restore)
 *   - `'red-adversary'` (Red-Team Stress Test: recon, foothold probe, credential pivot, stealth, exfil push, reroute)
 */
import { CONTRACT_VERSION } from '../../core/constants.js';
import { defineAdapter } from '../../sdk/define-adapter.js';
import { loadSentinelGridV014Kernel, SENTINEL_GRID_VERSION } from '../../neural/sentinel-grid-v0.1.4-kernel.mjs';

export const CYBER_ADAPTER_VERSION = '0.1.0';

export const BLUE_ACTIONS = Object.freeze([
  'patch-critical-node',
  'isolate-compromised-segment',
  'deploy-deception-honeypot',
  'rotate-identity-tokens',
  'deep-telemetry-hunt',
  'restore-clean-snapshot',
]);

export const RED_ACTIONS = Object.freeze([
  'recon-exposure-scan',
  'initial-foothold-probe',
  'credential-pivot',
  'stealth-persistence',
  'exfil-objective-push',
  'evade-honeypot-reroute',
]);

const DEFAULT_NODES = Object.freeze([
  { id: 'edge_gateway', criticality: 0.45, baseExposure: 0.72 },
  { id: 'web_dmz', criticality: 0.55, baseExposure: 0.68 },
  { id: 'identity_idp', criticality: 0.88, baseExposure: 0.52 },
  { id: 'app_cluster', criticality: 0.72, baseExposure: 0.58 },
  { id: 'data_vault', criticality: 1.00, baseExposure: 0.35 },
  { id: 'backup_core', criticality: 0.82, baseExposure: 0.25 },
]);

const GRAPH_EDGES = Object.freeze([
  [0, 1], [0, 2], [1, 2], [1, 3], [2, 3], [2, 4], [3, 4], [2, 5], [4, 5],
]);

function mulberry32(seed) {
  let a = (Number(seed) || 42) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v.toFixed(4))));
}

function createInitialCyberState(seed = 42) {
  const rng = mulberry32(seed);
  const nodes = DEFAULT_NODES.map((n, i) => ({
    id: n.id,
    criticality: n.criticality,
    exposure: clamp01(n.baseExposure + (rng() - 0.5) * 0.22),
    compromised: i === 0 && rng() > 0.35, // initial edge probe pressure
    isolated: false,
    honeypot: false,
    telemetry: clamp01(0.45 + rng() * 0.25),
    credentialRisk: i === 2 ? clamp01(0.55 + rng() * 0.25) : clamp01(0.2 + rng() * 0.2),
  }));
  return {
    seed,
    turn: 0,
    maxTurns: 12,
    activeObserver: 'blue-defender',
    vaultBreached: false,
    redContained: false,
    redStealth: 0.45,
    redDetectedCount: 0,
    blueBudget: 1.0,
    nodes,
    history: [],
  };
}

function hasAdjacentCompromised(nodes, idx) {
  for (const [u, v] of GRAPH_EDGES) {
    if (v === idx && nodes[u].compromised && !nodes[u].isolated) return true;
    if (u === idx && nodes[v].compromised && !nodes[v].isolated) return true;
  }
  return false;
}

function computeActionUtility(state, observerId, actionName) {
  const nodes = state.nodes;
  const compromisedCount = nodes.filter((n) => n.compromised).length;
  const unisolatedComp = nodes.filter((n) => n.compromised && !n.isolated).length;
  const maxExposure = Math.max(...nodes.map((n) => n.exposure));
  const idpRisk = nodes[2].credentialRisk;
  const vaultThreat = hasAdjacentCompromised(nodes, 4) ? 1.0 : 0.2;
  const avgTelemetry = nodes.reduce((s, n) => s + n.telemetry, 0) / nodes.length;
  const anyHoneypot = nodes.some((n) => n.honeypot);

  if (observerId === 'blue-defender') {
    switch (actionName) {
      case 'isolate-compromised-segment': return unisolatedComp > 0 ? 1.15 + vaultThreat * 0.65 : 0.05;
      case 'restore-clean-snapshot': return compromisedCount > 0 ? 0.92 + (nodes[2].compromised || nodes[3].compromised ? 0.55 : 0) : 0.05;
      case 'rotate-identity-tokens': return idpRisk * 0.95 + (nodes[2].compromised ? 0.35 : 0);
      case 'patch-critical-node': return maxExposure * 0.82;
      case 'deploy-deception-honeypot': return anyHoneypot ? 0.12 : 0.68 + state.redStealth * 0.25;
      case 'deep-telemetry-hunt': return (1 - avgTelemetry) * 0.78 + state.redStealth * 0.35;
      default: return 0.1;
    }
  }
  // Red-Team adversarial stress-test utility (abstract attack-graph progression)
  const vaultReachable = hasAdjacentCompromised(nodes, 4) && !nodes[4].isolated;
  const idpReachable = hasAdjacentCompromised(nodes, 2) && !nodes[2].isolated && !nodes[2].compromised;
  switch (actionName) {
    case 'exfil-objective-push': return vaultReachable ? 1.25 - nodes[4].telemetry * 0.3 : 0.08;
    case 'credential-pivot': return idpReachable ? 0.92 + nodes[2].credentialRisk * 0.3 : 0.15;
    case 'initial-foothold-probe': return compromisedCount === 0 ? 0.95 + nodes[0].exposure * 0.2 : 0.32;
    case 'evade-honeypot-reroute': return anyHoneypot ? 0.82 : 0.18;
    case 'stealth-persistence': return avgTelemetry > 0.65 ? 0.78 : 0.35;
    case 'recon-exposure-scan': return 0.45 + maxExposure * 0.25;
    default: return 0.1;
  }
}

let cachedKernel = null;

/**
 * Runs frozen `Sentinel Grid v0.1.4` (`R0`) over the live 6-node enterprise cyber graph
 * + 6 candidate actions for either `'blue-defender'` or `'red-adversary'`.
 */
export function recommendCyberTurn(state, observerId = 'blue-defender') {
  if (observerId !== 'blue-defender' && observerId !== 'red-adversary') {
    throw new Error(`Unknown cyber observer: ${observerId}`);
  }
  if (!cachedKernel) cachedKernel = loadSentinelGridV014Kernel();
  const actions = observerId === 'blue-defender' ? BLUE_ACTIONS : RED_ACTIONS;
  const nEnt = state.nodes.length;
  const nAct = actions.length;
  const M = nEnt + nAct;

  const nodeFeats = state.nodes.map((n, i) => [
    1, 0,
    n.criticality,
    n.exposure,
    Number(n.compromised),
    Number(n.isolated),
    Number(n.honeypot),
    n.telemetry,
    n.credentialRisk,
    Number(hasAdjacentCompromised(state.nodes, i)),
    state.redStealth,
    state.turn / state.maxTurns,
    Number(observerId === 'blue-defender'),
    Number(observerId === 'red-adversary'),
    n.criticality * n.exposure,
    Number(n.compromised && !n.isolated),
    state.blueBudget,
    Math.min(1, state.redDetectedCount / 3),
    1,
    0.95,
  ]);

  const utilities = actions.map((a) => computeActionUtility(state, observerId, a));
  for (let i = 0; i < nAct; i++) {
    nodeFeats.push([
      0, 1,
      Number(i === 0), Number(i === 1), Number(i === 2), Number(i === 3), Number(i === 4), Number(i === 5),
      utilities[i],
      Number(observerId === 'blue-defender'),
      Number(observerId === 'red-adversary'),
      state.redStealth,
      utilities[i],
      0,
      utilities[i] * 0.45,
      0, 0, 0, 1, 0.9,
    ]);
  }

  const edgeFeats = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0, 0, 0, 0, 0]));
  for (const [u, v] of GRAPH_EDGES) {
    const risk = clamp01(state.nodes[u].exposure * state.nodes[v].criticality);
    const active = Number(!state.nodes[u].isolated && !state.nodes[v].isolated);
    edgeFeats[u][v] = [1, 0, 0, risk, active, Number(state.nodes[u].compromised), risk, 1];
    edgeFeats[v][u] = [1, 0, 0, risk, active, Number(state.nodes[v].compromised), risk, 1];
  }
  for (let i = 0; i < nAct; i++) {
    const targetNode = i < nEnt ? i : 4;
    edgeFeats[nEnt + i][targetNode] = [0, 1, 0, utilities[i], 1, 0, utilities[i], 1];
    edgeFeats[targetNode][nEnt + i] = [0, 1, 0, utilities[i], 1, 0, utilities[i], 1];
  }

  const out = cachedKernel.infer({
    nodeFeats,
    edgeFeats,
    padMask: Array.from({ length: M }, () => true),
    actionMask: Array.from({ length: M }, (_, idx) => idx >= nEnt),
  });

  // Combine normalized Sentinel Grid v0.1.4 neural score with bounded game-theoretic graph utility (R0 advisory)
  const ranked = actions.map((action, i) => {
    const neuralScore = out.scores[nEnt + i];
    const normNeural = 0.5 * (Math.tanh(neuralScore * 0.25) + 1);
    const combinedScore = Number((normNeural * 0.35 + utilities[i] * 0.65).toFixed(4));
    return { action, neuralScore: Number(neuralScore.toFixed(4)), graphUtility: Number(utilities[i].toFixed(4)), combinedScore };
  }).sort((a, b) => b.combinedScore - a.combinedScore);

  return Object.freeze({
    observerId,
    selectedAction: ranked[0].action,
    rankedActions: ranked,
    sentinelVersion: SENTINEL_GRID_VERSION,
    weightsSha256: cachedKernel.weightsSha256,
    latencyMs: Number(out.latencyMs.toFixed(2)),
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canExecuteNetworkActions: false }),
  });
}

function applyAction(state, observerId, actionName) {
  const next = structuredClone(state);
  const rng = mulberry32(next.seed + next.turn * 97 + actionName.length * 13);
  const nodes = next.nodes;
  let reward = 0;

  if (observerId === 'blue-defender') {
    if (actionName === 'patch-critical-node') {
      const target = [...nodes].sort((a, b) => b.exposure * b.criticality - a.exposure * a.criticality)[0];
      target.exposure = clamp01(target.exposure - 0.34);
      reward = 0.25;
    } else if (actionName === 'isolate-compromised-segment') {
      const target = nodes.find((n) => n.compromised && !n.isolated);
      if (target) { target.isolated = true; reward = 0.4; }
    } else if (actionName === 'deploy-deception-honeypot') {
      const pivot = nodes[2].honeypot ? nodes[3] : nodes[2];
      pivot.honeypot = true;
      pivot.telemetry = clamp01(pivot.telemetry + 0.2);
      reward = 0.22;
    } else if (actionName === 'rotate-identity-tokens') {
      nodes[2].credentialRisk = clamp01(nodes[2].credentialRisk - 0.45);
      nodes[3].credentialRisk = clamp01(nodes[3].credentialRisk - 0.3);
      reward = 0.28;
    } else if (actionName === 'deep-telemetry-hunt') {
      for (const n of nodes) n.telemetry = clamp01(n.telemetry + 0.16);
      next.redStealth = clamp01(next.redStealth - 0.25);
      if (nodes.some((n) => n.compromised)) next.redDetectedCount += 1;
      reward = 0.24;
    } else if (actionName === 'restore-clean-snapshot') {
      const target = [...nodes].reverse().find((n) => n.compromised);
      if (target) { target.compromised = false; target.isolated = false; target.exposure = clamp01(target.exposure - 0.18); reward = 0.45; }
    }
  } else {
    // Abstract Red-Team adversarial stress-test transition
    if (actionName === 'recon-exposure-scan') {
      for (const n of nodes) if (!n.isolated) n.exposure = clamp01(n.exposure + 0.08);
      reward = 0.15;
    } else if (actionName === 'initial-foothold-probe') {
      const entry = nodes[0].isolated ? nodes[1] : nodes[0];
      if (!entry.isolated && rng() < entry.exposure * (1 - entry.telemetry * 0.45)) {
        entry.compromised = true;
        reward = 0.35;
      }
    } else if (actionName === 'credential-pivot') {
      if (hasAdjacentCompromised(nodes, 2) && !nodes[2].isolated) {
        if (nodes[2].honeypot) { next.redDetectedCount += 1; reward = -0.25; }
        else if (rng() < 0.35 + nodes[2].credentialRisk * 0.55) { nodes[2].compromised = true; reward = 0.5; }
      }
    } else if (actionName === 'stealth-persistence') {
      next.redStealth = clamp01(next.redStealth + 0.22);
      for (const n of nodes) if (n.compromised) n.telemetry = clamp01(n.telemetry - 0.14);
      reward = 0.18;
    } else if (actionName === 'exfil-objective-push') {
      if (hasAdjacentCompromised(nodes, 4) && !nodes[4].isolated) {
        if (rng() < 0.3 + nodes[4].exposure * 0.65 - nodes[4].telemetry * 0.35) {
          nodes[4].compromised = true;
          next.vaultBreached = true;
          reward = 1.0;
        }
      }
    } else if (actionName === 'evade-honeypot-reroute') {
      for (const n of nodes) n.honeypot = false;
      if (hasAdjacentCompromised(nodes, 3) && !nodes[3].isolated && rng() < nodes[3].exposure) {
        nodes[3].compromised = true;
        reward = 0.32;
      }
    }
  }

  next.turn += 1;
  next.activeObserver = observerId === 'blue-defender' ? 'red-adversary' : 'blue-defender';
  const activeFootholds = nodes.filter((n) => n.compromised && !n.isolated).length;
  if (!next.vaultBreached && next.turn >= 4 && activeFootholds === 0 && next.redDetectedCount >= 1) {
    next.redContained = true;
  }
  next.history.push({ turn: next.turn, observerId, actionName });
  const terminal = next.vaultBreached || next.redContained || next.turn >= next.maxTurns;
  return { state: next, reward, terminal };
}

export const cyberPurpleTeamAdapter = defineAdapter({
  manifest: () => ({
    contractVersion: CONTRACT_VERSION,
    gameId: 'sentinel-cyber-purple-team',
    adapterId: 'sentinel-cyber-purple-team-adapter',
    adapterVersion: CYBER_ADAPTER_VERSION,
    deterministic: true,
    observationSchemas: [{ schemaId: 'sentinel-cyber-purple-team/observation', schemaVersion: 1, variableSize: false }],
    capabilities: { imperfectInformation: true, stochasticTransitions: false, simultaneousActions: false, variableObservationSize: false },
    authority: { tier: 'R0', executionInterface: false, canExecuteNetworkActions: false },
    metadata: { domain: 'cybersecurity-purple-team', sentinelBackbone: SENTINEL_GRID_VERSION, detachedOnly: true },
  }),
  initialState: ({ seed = 42 } = {}) => createInitialCyberState(seed),
  cloneState: (s) => structuredClone(s),
  observe: (s, observerId) => {
    if (observerId !== 'blue-defender' && observerId !== 'red-adversary') {
      throw new Error(`Unknown observer: ${observerId}`);
    }
    const features = [
      s.turn / s.maxTurns,
      s.redStealth,
      Math.min(1, s.redDetectedCount / 3),
      Number(s.vaultBreached),
      Number(s.redContained),
      ...s.nodes.flatMap((n) => [n.exposure, Number(n.compromised), Number(n.isolated), n.telemetry, n.credentialRisk]),
    ];
    return {
      contractVersion: CONTRACT_VERSION,
      gameId: 'sentinel-cyber-purple-team',
      schemaId: 'sentinel-cyber-purple-team/observation',
      schemaVersion: 1,
      observerId,
      sequence: s.turn,
      features,
      featureShape: [features.length],
      metadata: { vaultBreached: s.vaultBreached, redContained: s.redContained },
    };
  },
  legalActions: (s, observerId) => {
    if (observerId !== 'blue-defender' && observerId !== 'red-adversary') {
      throw new Error(`Unknown observer: ${observerId}`);
    }
    if (s.vaultBreached || s.redContained || s.turn >= s.maxTurns) return [];
    const list = observerId === 'blue-defender' ? BLUE_ACTIONS : RED_ACTIONS;
    return list.map((a) => ({
      actionId: `sentinel-cyber-purple-team/${observerId}/${a}`,
      actorId: observerId,
      target: { kind: 'network', id: 'enterprise-sim' },
      parameters: {},
    }));
  },
  step: (s, action, { mode } = {}) => {
    if (mode !== 'detached-simulation') throw new Error('Cyber Purple-Team adapter requires detached-simulation mode');
    const parts = action.actionId.split('/');
    const observerId = parts[1];
    const actionName = parts[2];
    const { state, reward, terminal } = applyAction(s, observerId, actionName);
    return { state, reward, terminal, events: [{ type: 'cyber-turn', observerId, actionName }], info: {} };
  },
  isTerminal: (s) => Boolean(s.vaultBreached || s.redContained || s.turn >= s.maxTurns),
  outcome: (s, observerId) => {
    if (observerId !== 'blue-defender' && observerId !== 'red-adversary') {
      throw new Error(`Unknown observer: ${observerId}`);
    }
    const blueWon = !s.vaultBreached;
    const scalar = observerId === 'blue-defender' ? (blueWon ? 1 : 0) : (s.vaultBreached ? 1 : 0);
    return {
      scalar,
      terminal: Boolean(s.vaultBreached || s.redContained || s.turn >= s.maxTurns),
      vector: { vaultProtected: Number(!s.vaultBreached), contained: Number(s.redContained), detections: s.redDetectedCount },
      metadata: {},
    };
  },
});
