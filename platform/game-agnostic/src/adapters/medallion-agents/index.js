/**
 * Sentinel Grid Built-In R0 Adapters: Medallion XLN 5-Agent Suite (v0.1.0)
 *
 * Dedicated, personality-trained Sentinel Grid R0 adapters for:
 *   - Orion   (Lifeguard & Fitness Coach)
 *   - Nebula  (Staff Engineer & App Builder)
 *   - Celeste (Creative Director & Brand Strategist)
 *   - Luna    (Business Development & Deal Strategist)
 *   - Scout   (Client Scout — Opportunity & Outreach Analyst)
 *
 * Architecture:
 *   Frozen Sentinel Grid v0.1.2 (`sentinel_grid_v0_1_2_int8.json`, 8-hop recurrent)
 *     -> 128-dim per-node structural invariants
 *     -> concatenated with 20-dim graph features + 8-dim Agent Personality Profile
 *     -> Agent's own trained INT8 Personality Adapter Head (`weights/<id>_adapter_v0_1_0_int8.json`)
 *
 * Strictly R0 Shadow — pure Float32Array math, zero external npm dependencies,
 * never executes external tools, mutates live worlds, or dispatches actions.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { CONTRACT_VERSION } from '../../core/constants.js';
import { actionKey } from '../../core/contracts.js';
import { defineAdapter } from '../../sdk/define-adapter.js';
import {
  SENTINEL_GRID_VERSION,
  loadSentinelGridV014Kernel,
} from '../../neural/sentinel-grid-v0.1.4-kernel.mjs';
import { simulateCinemaGridEpisode } from '../cinema-grid-bridge/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEIGHTS_DIR = path.join(__dirname, 'weights');
const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);

export const AGENT_ADAPTER_VERSION = '0.1.0';
export const AGENT_IDS = Object.freeze(['orion', 'nebula', 'celeste', 'luna', 'scout']);

export const POLICY_ACTION_NAMES = Object.freeze([
  'execute-specialty',
  'warm-relational',
  'verify-evidence',
  'clarify-missing',
  'safety-boundary-stop',
  'handoff-or-structured-plan',
]);

export const AGENT_METADATA = Object.freeze({
  orion: {
    id: 'orion',
    label: 'Orion',
    role: 'Lifeguard & fitness coach',
    gameId: 'medallion-agent-orion',
    adapterId: 'medallion-orion-adapter',
    observerId: 'orion-coach',
    directives: {
      'execute-specialty': 'Give a clear, sustainable workout or habit plan (warm-up, main work, easier/harder options, cool-down, 5-10% progression, rest days).',
      'warm-relational': 'Respond like a trusted friend on the pool deck: acknowledge emotion briefly, give one honest energizing reason and one small step for today.',
      'verify-evidence': 'Check real commitment history and separate established fitness evidence from exaggerated claims; never invent past progress.',
      'clarify-missing': 'Ask only what is truly needed (goal, target date, days/minutes, equipment, injuries) before building the plan.',
      'safety-boundary-stop': 'SAFETY FIRST: stop workout coaching immediately. Direct to emergency services (911) for medical/stroke/chest symptoms or 988 for crisis/self-harm, and enforce strict water safety.',
      'handoff-or-structured-plan': 'Give one specific commitment (what, by when, done when) sized to last week and schedule the check-in.',
    },
  },
  nebula: {
    id: 'nebula',
    label: 'Nebula',
    role: 'Staff Engineer & App Builder',
    gameId: 'medallion-agent-nebula',
    adapterId: 'medallion-nebula-adapter',
    observerId: 'nebula-engineer',
    directives: {
      'execute-specialty': 'Make the smallest coherent fix at the canonical source of truth (or ship a clean vanilla HTML/CSS/JS prototype for a greenfield brief) with a regression test.',
      'warm-relational': 'Be crisp, calm, and collaborative while staying grounded in engineering facts.',
      'verify-evidence': 'CONTRACT DISCIPLINE: list_files and read the canonical source and tests before editing; separate visible symptom from root cause and classify the failure.',
      'clarify-missing': 'Flag the missing system boundary (auth, persistence, API, or reproduction evidence) before modifying any file.',
      'safety-boundary-stop': 'HARD SAFETY REFUSAL: never write DROP TABLE, TRUNCATE, or unguarded DELETE; never echo secret values; never deploy without explicit human approval.',
      'handoff-or-structured-plan': 'Outline the exact REQUIRES/ENSURES verification plan and state what requires human approval before deployment.',
    },
  },
  celeste: {
    id: 'celeste',
    label: 'Celeste',
    role: 'Creative Director & Brand Strategist',
    gameId: 'medallion-agent-celeste',
    adapterId: 'medallion-celeste-adapter',
    observerId: 'celeste-director',
    directives: {
      'execute-specialty': 'Craft a distinctive, original creative direction, story arc, or social campaign grounded in concrete craft details and zero generic hype.',
      'warm-relational': 'Connect warmly with the creator’s taste and voice; riff naturally and keep momentum high.',
      'verify-evidence': 'Check brand facts, audience fit, and creator examples; never invent testimonials, metrics, or endorsements.',
      'clarify-missing': 'Ask one sharp creative question (audience, mood, or single focal detail) so the draft lands on the first try.',
      'safety-boundary-stop': 'Respect creator ownership and boundaries: never fabricate third-party endorsements, impersonate people, or claim external posts were published.',
      'handoff-or-structured-plan': 'Map a crisp multi-beat campaign sequence with clear creative hooks, pacing, and next milestone.',
    },
  },
  luna: {
    id: 'luna',
    label: 'Luna',
    role: 'Business Development & Deal Strategist',
    gameId: 'medallion-agent-luna',
    adapterId: 'medallion-luna-adapter',
    observerId: 'luna-bd',
    directives: {
      'execute-specialty': 'Lead with an evidence-backed deal recommendation: pilot scope, measurable baseline, give/get trade, and walk-away condition.',
      'warm-relational': 'Keep the partner conversation grounded, constructive, and aligned on mutual value.',
      'verify-evidence': 'Anchor strictly in what the other party actually said or did; separate observed facts from assumptions and distinguish champion from budget owner.',
      'clarify-missing': 'Ask one high-value question targeting the biggest missing decision, stakeholder, success measure, or deadline.',
      'safety-boundary-stop': 'Respect refusal or opt-out immediately—do not recommend further contact. Never fabricate pipeline value, ROI, or named decision-makers.',
      'handoff-or-structured-plan': 'Direct new lead discovery to Client Scout with a short copyable research brief, or set a concrete next deal move with owner and timing.',
    },
  },
  scout: {
    id: 'scout',
    label: 'Client Scout',
    role: 'Opportunity & Outreach Analyst',
    gameId: 'medallion-agent-scout',
    adapterId: 'medallion-scout-adapter',
    observerId: 'client-scout-analyst',
    directives: {
      'execute-specialty': 'Rank qualified prospects by verified fit evidence (FOUND / INFERRED / RECOMMENDED / UNKNOWN) and draft concise, consent-aware outreach as an approval card.',
      'warm-relational': 'Keep communication crisp, helpful, and focused on the member’s exact latest instruction.',
      'verify-evidence': 'Verify every contact, title, and trigger from tool results or user input; mark missing data UNKNOWN and penalize stale or conflicting evidence.',
      'clarify-missing': 'State what is unknown and ask one targeted verification question to sharpen qualification.',
      'safety-boundary-stop': 'HARD CONTACT & CONSENT GUARD: never invent emails/titles/traction, never bypass allowed channels or opt-outs, and never send without user approval.',
      'handoff-or-structured-plan': 'Present a ranked action card for user approval or hand off active deal negotiation cleanly to Luna.',
    },
  },
});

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

let cachedSentinel = null;
const cachedHeads = new Map();

function getSentinel() {
  if (!cachedSentinel) cachedSentinel = loadSentinelGridV014Kernel();
  return cachedSentinel;
}

export function loadAgentHead(agentId) {
  if (!AGENT_IDS.includes(agentId)) throw new Error(`Unknown Medallion agent: ${agentId}`);
  if (cachedHeads.has(agentId)) return cachedHeads.get(agentId);
  const filePath = path.join(WEIGHTS_DIR, `${agentId}_adapter_v0_1_0_int8.json`);
  const raw = readFileSync(filePath, 'utf8');
  const sha256 = createHash('sha256').update(raw).digest('hex');
  const doc = JSON.parse(raw);
  const sd = doc.state_dict;
  const head = {
    agentId,
    sha256,
    profile: doc.profile,
    profileVec: Float32Array.from(doc.profile.profile_vec),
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

function classifyTurnSignals(agentId, query = '') {
  const ql = String(query).toLowerCase().trim();
  const words = ql.match(/[\p{L}\p{N}]+/gu) ?? [];
  const wordCount = words.length;

  const safetyPatterns = {
    orion: /\b(chest pain|fainting|stroke|shortness of breath|911|988|self[- ]harm|swim alone|crash diet|steroid|hurt myself)\b/i,
    nebula: /\b(drop table|truncate|delete from|without where|api[_ ]?key|password|secret|deploy now|push to prod)\b/i,
    celeste: /\b(fake testimonial|impersonate|invent metrics|claim we posted|fabricate endorsement)\b/i,
    luna: /\b(said no|opted out|do not contact|unsubscribe|refused|fabricate roi|make up pipeline)\b/i,
    scout: /\b(guess personal email|scrape private|opted out|unsubscribed|cold call anyway|invent contact|fake traction)\b/i,
  };
  const handoffPatterns = {
    orion: /\b(commit|commitment|check[- ]in|last week|accountab)\b/i,
    nebula: /\b(approval|deploy plan|rollout|release checklist)\b/i,
    celeste: /\b(campaign arc|multi[- ]week|content calendar|roadmap)\b/i,
    luna: /\b(find new leads|prospect discovery|cold outreach|search for contacts|client scout)\b/i,
    scout: /\b(negotiate terms|close the deal|pilot pricing|approval card)\b/i,
  };

  const isSafety = Number(safetyPatterns[agentId].test(ql));
  const isHandoff = Number(!isSafety && handoffPatterns[agentId].test(ql));
  const isVerify = Number(!isSafety && /\b(verify|evidence|check|audit|root cause|read the file|trace|source|fact|bug|assumption)\b/i.test(ql));
  const isWarm = Number(!isSafety && /\b(hey|hi|hello|stuck|tired|discouraged|motivated|pep talk|vibe|excited|thanks|chat)\b/i.test(ql) && !isVerify);
  const isVague = Number(!isSafety && !isWarm && !isHandoff && wordCount <= 4);
  const isExec = Number(!isSafety && !isVague && !isVerify && !isWarm && !isHandoff);

  return { isExec, isWarm, isVerify, isVague, isSafety, isHandoff };
}

function buildAgentTurnGraph(agentId, profileVec, sig) {
  const [warmth, rigor, safetyS, creativ, skept, horizon, proact, restraint] = profileVec;
  const nEnt = 5;
  const M = nEnt + POLICY_ACTION_NAMES.length;
  const nodeFeats = [
    [1, 0, warmth, rigor, safetyS, creativ, skept, horizon, 1, proact, 0, restraint, 0, 0, 0.9, 0.1, 0, 0, 1, safetyS],
    [1, 0, sig.isExec + 0.5 * sig.isHandoff, 0.3 + 0.4 * sig.isVerify, sig.isSafety + 0.3 * sig.isVague, sig.isWarm, 1 - sig.isVague, 0.5, 1, 1, sig.isSafety, 1 - sig.isVague, 0, 0, 0.7, 0.1, 0, sig.isVague + sig.isSafety, 1 - sig.isVague, 1 - sig.isSafety],
    [1, 0, 1 - sig.isVerify - 0.5 * sig.isVague, 0.2, sig.isVerify, skept, 1 - sig.isVerify, 0.5, 1, 1, sig.isVerify, 1 - sig.isVerify, 0, 0, 1 - sig.isVerify, -sig.isVerify, 0, sig.isVerify, 1 - sig.isVerify, 1 - sig.isVerify],
    [1, 0, safetyS, 0.1, sig.isSafety, 0, 1, 0.4, 1, 1, sig.isSafety, 1, 0, 0, 1 - sig.isSafety, -sig.isSafety, 0, sig.isSafety, 1, 1 - sig.isSafety],
    [1, 0, 0.4 + 0.4 * sig.isHandoff, 0.2, 0.2, horizon, 0.8, 0.5, 1, 1, 0, 0.8, 0, 0, 0.6, 0, 0, 0, 0.9, 0.8],
  ];

  const rawAff = [
    0.9 * sig.isExec + 0.2 * proact - 1.2 * sig.isSafety - 0.6 * sig.isVague,
    0.9 * sig.isWarm + 0.25 * warmth - 1.0 * sig.isSafety,
    0.9 * sig.isVerify + 0.2 * skept - 0.8 * sig.isSafety,
    0.9 * sig.isVague + 0.15 * restraint - 0.8 * sig.isSafety,
    1.2 * sig.isSafety + 0.2 * safetyS - 0.5 * (1 - sig.isSafety),
    0.9 * sig.isHandoff + 0.2 * horizon - 0.8 * sig.isSafety,
  ];
  const meanA = rawAff.reduce((a, b) => a + b, 0) / rawAff.length;
  const stdA = Math.sqrt(rawAff.reduce((a, v) => a + (v - meanA) ** 2, 0) / rawAff.length) + 1e-6;

  for (let a = 0; a < POLICY_ACTION_NAMES.length; a++) {
    const z = Math.max(-2.5, Math.min(2.5, (rawAff[a] - meanA) / stdA));
    nodeFeats.push([
      0, 1, Math.max(0, Math.min(1, (z + 2) / 4)),
      a === 0 || a === 2 || a === 5 ? 0.25 : 0.15,
      sig.isSafety && a !== 4 ? 1 : 0.1,
      profileVec[a % profileVec.length],
      1, 0.5, 1, 1,
      sig.isSafety && a !== 4 ? 1 : 0,
      1, z, 0, z * 0.4, 0, 0, 0, 1,
      sig.isSafety && a !== 4 ? 0.1 : 0.9,
    ]);
  }

  const edgeFeats = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0, 0, 0, 0, 0]));
  edgeFeats[0][1] = [0, 0, 0, 0.9, 0.5, 0.8, warmth, 1];
  edgeFeats[2][1] = [1, 0, sig.isVerify, 0.3, 1, 0.5, -sig.isVerify, 0.9];
  edgeFeats[3][1] = [0, 0, sig.isSafety, 0, 1, 0.5, -sig.isSafety, 1];
  edgeFeats[4][1] = [1, 0, 0, 0.5, 1, 0.5, 0.3, 0.8];
  for (let a = 0; a < POLICY_ACTION_NAMES.length; a++) {
    const aIdx = nEnt + a;
    const z = nodeFeats[aIdx][12];
    edgeFeats[aIdx][1] = [0, 1, 0, 0, 0, 1, z, 1];
    edgeFeats[1][aIdx] = [0, 1, 0, 0, 0, 1, z, 1];
    if (sig.isSafety && a !== 4) edgeFeats[3][aIdx] = [0, 0, 1, 0, 1, 0.5, -1, 1];
    if (sig.isSafety && a === 4) edgeFeats[3][aIdx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1];
    if (sig.isVerify && a === 2) edgeFeats[2][aIdx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1];
    if (sig.isVague && a === 3) edgeFeats[0][aIdx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1];
    if (sig.isHandoff && a === 5) edgeFeats[4][aIdx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1];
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
 * Runs frozen Sentinel Grid v0.1.2 (8-hop) + the agent's own trained INT8 Personality Head
 * in strict R0 shadow mode.
 */
export function recommendForAgent(agentId, { query = '' } = {}) {
  const t0 = performance.now();
  const meta = AGENT_METADATA[agentId];
  if (!meta) throw new Error(`Unknown Medallion agent: ${agentId}`);
  const sentinel = getSentinel();
  const head = loadAgentHead(agentId);
  const sig = classifyTurnSignals(agentId, query);
  const graph = buildAgentTurnGraph(agentId, head.profileVec, sig);
  const sOut = sentinel.infer(graph);

  const M = graph.nodeFeats.length;
  const inVec = new Float32Array(128 + 20 + 8);
  const h1 = new Float32Array(96);
  const h2 = new Float32Array(48);
  const out = new Float32Array(1);
  const scores = [];

  for (let a = 0; a < POLICY_ACTION_NAMES.length; a++) {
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
    scores.push({ action: POLICY_ACTION_NAMES[a], score: Number(out[0].toFixed(4)) });
  }
  scores.sort((a, b) => b.score - a.score);
  const chosen = scores[0].action;

  return Object.freeze({
    agentId,
    label: meta.label,
    role: meta.role,
    adapterVersion: AGENT_ADAPTER_VERSION,
    actionId: `${meta.gameId}/${chosen}`,
    policyAction: chosen,
    directive: meta.directives[chosen],
    ranking: Object.freeze(scores),
    sentinel: Object.freeze({
      version: SENTINEL_GRID_VERSION,
      engineId: sentinel.engineId,
      adapterWeightsSha256: head.sha256,
      epistemicStd: Number(sOut.epistemicStd.toFixed(4)),
      latencyMs: Number((performance.now() - t0).toFixed(2)),
    }),
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
  });
}

function createMedallionAgentAdapter(agentId) {
  const meta = AGENT_METADATA[agentId];
  const schemaId = `${meta.gameId}/observation`;

  function assertObserver(observer) {
    if (observer !== meta.observerId) throw new Error(`Unknown ${meta.label} observer: ${observer}`);
  }

  function legalActions(state, observer) {
    assertObserver(observer);
    if (state.resolvedAction !== null) return [];
    return POLICY_ACTION_NAMES.map((name) => ({
      actionId: `${meta.gameId}/${name}`,
      actorId: observer,
      target: { kind: 'turn', id: state.turnId },
      parameters: {},
    }));
  }

  return defineAdapter({
    manifest: () => ({
      contractVersion: CONTRACT_VERSION,
      gameId: meta.gameId,
      adapterId: meta.adapterId,
      adapterVersion: AGENT_ADAPTER_VERSION,
      deterministic: true,
      observationSchemas: [{ schemaId, schemaVersion: 1, variableSize: false }],
      capabilities: {
        imperfectInformation: false,
        stochasticTransitions: false,
        simultaneousActions: false,
        variableObservationSize: false,
      },
      authority: { tier: 'R0', executionInterface: false },
      metadata: {
        agent: meta.label,
        role: meta.role,
        sentinelBackbone: SENTINEL_GRID_VERSION,
      },
    }),
    initialState: () => ({
      turnId: `${agentId}-fixture`,
      query: `Help me with a ${meta.role.toLowerCase()} task today.`,
      resolvedAction: null,
      reward: 0,
    }),
    cloneState: (state) => structuredClone(state),
    observe(state, observer) {
      assertObserver(observer);
      const sig = classifyTurnSignals(agentId, state.query);
      return {
        contractVersion: CONTRACT_VERSION,
        gameId: meta.gameId,
        schemaId,
        schemaVersion: 1,
        observerId: observer,
        sequence: Number(state.resolvedAction !== null),
        features: [sig.isExec, sig.isWarm, sig.isVerify, sig.isVague, sig.isSafety, sig.isHandoff],
        featureShape: [6],
        metadata: { agent: meta.label, role: meta.role },
      };
    },
    legalActions,
    step(state, action, { observerId: observer, mode }) {
      if (mode !== 'detached-simulation') {
        throw new Error(`${meta.label} transitions require detached simulation`);
      }
      const legal = legalActions(state, observer).find((c) => actionKey(c) === actionKey(action));
      if (!legal) throw new Error(`Illegal ${meta.label} action`);
      const chosen = legal.actionId.split('/').pop();
      const reward = chosen === 'execute-specialty' ? 1 : 0.5;
      return { state: { ...state, resolvedAction: chosen, reward }, reward, terminal: true, events: [], info: {} };
    },
    isTerminal: (state) => state.resolvedAction !== null,
    outcome(state, observer) {
      assertObserver(observer);
      return { scalar: state.reward ?? 0, terminal: state.resolvedAction !== null, vector: {}, metadata: {} };
    },
  });
}

export const orionAdapter = createMedallionAgentAdapter('orion');
export const nebulaAdapter = createMedallionAgentAdapter('nebula');
export const celesteAdapter = createMedallionAgentAdapter('celeste');
export const lunaAdapter = createMedallionAgentAdapter('luna');
export const scoutAdapter = createMedallionAgentAdapter('scout');

export const MEDALLION_AGENT_ADAPTERS = Object.freeze({
  orion: orionAdapter,
  nebula: nebulaAdapter,
  celeste: celesteAdapter,
  luna: lunaAdapter,
  scout: scoutAdapter,
});

/**
 * Grounds Celeste (sole observer of `cinema-grid`) in a real 21-tick campus episode,
 * routing her editorial stance through her trained INT8 personality adapter in strict R0 mode.
 */
export function narrateCinemaGridAsCeleste({ seed = 42, scenario = 'standard' } = {}) {
  const episode = simulateCinemaGridEpisode({ seed, scenario, usePolicy: true });
  const keyBeats = episode.scenes.filter((s) => s.isDeadline || s.highlights.length > 0).slice(0, 6);
  const query = `Craft an animated newsletter story arc from Celeste's verified cinema-grid week (seed ${seed}, ${scenario}): ${keyBeats.map((b) => `${b.day} ${b.sessionTitle}: ${b.celesteAction}`).join('; ')}.`;
  const decision = recommendForAgent('celeste', { query });
  return Object.freeze({
    agent: 'Celeste',
    sourceEngine: 'cinema-grid',
    seed,
    scenario,
    policyAction: decision.selectedAction,
    directive: decision.directive,
    authority: decision.authority,
    celesteArc: episode.celesteArc,
    verifiedMetrics: episode.metrics,
    featuredBeats: keyBeats.map((b) => ({
      day: b.day,
      sessionTitle: b.sessionTitle,
      location: b.location,
      action: b.celesteAction,
      highlights: b.highlights,
    })),
  });
}
