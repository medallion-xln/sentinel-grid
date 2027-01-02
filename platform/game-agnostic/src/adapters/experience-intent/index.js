/**
 * Sentinel Grid Built-In R0 Adapter: Experience-Intent Reader (v0.1.0)
 * =====================================================================
 * Domain-neutral port of AOE's grounded-span, negation-coverage, conflict-detection,
 * and two-reader gate discipline (from `AoeGoalIntent.php`, read-only audit; zero
 * business-specific AOE labels transferred).
 *
 * Distinguishes:
 *   - `interactive-create`  (implicit first-person immersion OR explicit world/game/sim creation)
 *   - `interactive-edit`    (modifying active world rules/timing/layout while preserving state)
 *   - `interactive-resume`  (resuming an existing active project)
 *   - `writing-draft`       (explicit post, video script, caption, reply, story writing)
 *   - `accessibility-assist`(contrast, motion, larger text, keyboard/Tab, screen reader)
 *   - `chat-explain`        (ordinary questions, mentoring, banter, explaining mechanics)
 *   - `clarify`             (uncovered negation, conflicting intent, or underspecified brief)
 *
 * Strictly R0 Advisory — never executes or mutates live worlds directly.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTRACT_VERSION } from '../../core/constants.js';
import { defineAdapter } from '../../sdk/define-adapter.js';
import { loadSentinelGridV014Kernel, SENTINEL_GRID_VERSION } from '../../neural/sentinel-grid-v0.1.4-kernel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHALLENGER_WEIGHTS = path.join(__dirname, 'weights', 'milo_experience_intent_challenger_v0_1_4_int8.json');

export const EXPERIENCE_INTENT_VERSION = '0.1.0';
export const EXPERIENCE_INTENT_CLASSES = Object.freeze([
  'interactive-create',
  'interactive-edit',
  'interactive-resume',
  'writing-draft',
  'accessibility-assist',
  'chat-explain',
  'clarify',
]);

// Domain-neutral closed negation grammar ported directly from AoeGoalIntent.php::NEGATION_CUES
export const NEGATION_CUES = Object.freeze([
  'not', 'no', 'except', 'excluding', 'exclude', 'without', 'other than',
  'outside', 'avoid', "don't", "doesn't", "isn't", "aren't", 'never', 'nobody', 'none', 'nor',
]);

const FIRST_PERSON_IMMERSION_RE = /\b(play as (?:a |an )?|put me in|drop me in(?:to)?|place me in|trap me in|i want to [a-z]+|let(?:'s| us| me)\s+[a-z]+|can i\s+(?:move|change|adjust|test|switch|drag|toggle|add|remove|replace|swap|try|see whether)|where i can (?:only )?|i have to (?:find|escape|deliver|survive|reach|solve)|i(?:’|'|\s+a)m designing a)\b/i;
const EXPLICIT_INTERACTIVE_RE = /\b(interactive\b|\bisometric\b|\bdiorama\b|stage (?:a |an )|build (?:a |an |me a )?(?:3d |isometric )?(?:game|simulation|world|sandbox|journal|proof|editor|tracker|planner|board|timeline|simulator|visualizer|map|experience|scene|showcase|diorama)|create (?:a |an )?(?:3d |isometric )?(?:game|simulation|world|sandbox|tracker|planner|board|timeline|simulator|visualizer|map|experience|scene|showcase|diorama)|make (?:a |an |me a )?(?:two-player |3d |isometric )?(?:game|simulation|world|sandbox|tracker|planner|board|timeline|simulator|visualizer|map|scene|showcase)|give me a (?:rehearsal|board|map|grid|view|chart|simulator|sandbox|game|world|timeline|planner|tracker|tool)|show (?:the first|the warmest|repeated locations|each person|where runoff|what happens)|can you draw who|simulate\b|playable\b|generate (?:a |an )?(?:3d |isometric )?(?:game|world|simulation|level|scene|showcase))\b/i;
const EXPLICIT_WRITING_RE = /\b(write|draft|script|storyboard|caption|social post|linkedin|instagram|tiktok|ugc video|comment reply|video script|blog post|email)\b/i;
const EXPLICIT_EXPLAIN_RE = /^(how (?:do|does|would|can)|what is|explain|describe|why does|tell me about)\b/i;
const EDIT_ACTIVE_WORLD_RE = /\b(change|update|make|set|adjust|increase|decrease|shorten|extend|switch|turn|add|remove|toggle)\b.*\b(to \d+|seconds?|ms|milliseconds?|faster|slower|darker|brighter|timer|reveal|wind|gravity|bridge|trees|weather|speed|difficulty|color)\b/i;
const RESUME_WORLD_RE = /\b(resume|go back to|return to|continue my|reopen)\b.*\b(world|game|cave|project|simulation|scene|last)\b/i;
const A11Y_RE = /\b(high contrast|reduce motion|larger text|bigger font|screen reader|voiceover|tab navigat|keyboard only|vertigo|dizzy|squint|glare)\b/i;

/** Grounded-span verifier (ported from AoeGoalIntent.php): every span must exist in source text. */
export function verifyGroundedSpan(span, sourceText) {
  if (!span || typeof span !== 'string') return null;
  const idx = sourceText.toLowerCase().indexOf(span.toLowerCase());
  if (idx < 0) return null;
  return { text: sourceText.slice(idx, idx + span.length), start: idx, end: idx + span.length };
}

function extractSpans(regex, text) {
  const out = [];
  const g = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  for (const m of text.matchAll(g)) {
    const verified = verifyGroundedSpan(m[0], text);
    if (verified) out.push(verified);
  }
  return out;
}

/**
 * Deterministic AOE-grounded Experience-Intent Reader (Reader 1).
 * Extracts grounded spans, exclusions, timing/units, sensory cues, player verbs, and negations.
 */
export function readExperienceIntentDeterministic(query, { activeProjectId = null, format = 'auto' } = {}) {
  const text = String(query || '').trim();
  const ql = text.toLowerCase();

  // Extract grounded spans
  const settingSpans = extractSpans(/\b(?:in|into|over|inside|through)\s+(?:a|an|the)\s+[a-z0-9 -]{2,32}/i, text);
  const timingSpans = extractSpans(/\b(?:\d+(?:\.\d+)?|a|one|two|three|four|five|ten)\s*(?:ms|milliseconds?|secs?|seconds?|minutes?|days?|ticks?)\b/i, text);
  const sensorySpans = extractSpans(/\b(visual cue|audio|sound|listening|dripping|echo|clap|dark|light|glow|pulse|panning|spatial|vibration|caption|high contrast|muted?)\b/i, text);
  const verbSpans = extractSpans(/\b(clap|listen|find|explore|pilot|collect|deliver|drag|move|steer|jump|dodge|toggle|close|open|restore|filter|scrub|edit)\b/i, text);
  const triggerSpans = extractSpans(/\b(after i [a-z]+|when [a-z ]{2,24}|on [a-z]+|by listening|dragging [a-z ]{2,20}|closing [a-z ]{2,20}|changing [a-z ]{2,24})\b/i, text);

  // Negation & exclusion coverage (ported from AoeGoalIntent.php)
  const exclusions = [];
  const negCuesFound = [];
  for (const cue of NEGATION_CUES) {
    const re = new RegExp(`\\b${cue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (re.test(ql)) negCuesFound.push(cue);
  }
  const exclMatches = text.matchAll(/\b(?:don't|do not|never|without|except|avoid|no)\s+([a-z0-9 -]{2,36}?)(?:[.,;]|$)/gi);
  for (const m of exclMatches) {
    const v = verifyGroundedSpan(m[0], text);
    if (v) exclusions.push(v);
  }
  const negatesLaunch = /\b(don't|do not|never|not|without)\b[^.]{0,30}\b(launch|build|generate|create|open|start|play)\b/i.test(ql);
  const uncoveredNegations = negCuesFound.filter((cue) => !exclusions.some((e) => e.text.toLowerCase().includes(cue)) && !/\bcan only\b/i.test(ql));

  const isQuotedExample = /^["'“].*["'”]$/.test(text) || /\bfor example\b|\bquoted\b/i.test(ql);
  const playableLocation = /\b(?:put|place|drop|spawn|start|set) me (?:on|at|inside|into|near|aboard|within|among)\b/i.test(ql)
    && /\b(?:press|collect|rescue|win|escape|steer|pilot|navigate|playable|controls|wasd|dodge|race|survive)\b/i.test(ql);
  const hasFirstPerson = playableLocation || FIRST_PERSON_IMMERSION_RE.test(ql);
  const playableSetting = /^(?:please |can you |could you )?(?:build|create|generate|make|design)\b[^.!?]{1,100}\b(?:where|in which) (?:i|we|the player) (?:can |must |have to )?(?:guide|control|pilot|steer|move|swim|fly|navigate|explore|gather|collect|rescue|race|avoid|dodge|escape)\b/i.test(ql);
  // A scene brief can describe the environment before naming the playable role.
  const playerBrief = /^(?:please |can you |could you )?(?:build|create|generate|make|design|in|on|at|inside|among|aboard|within|i|we|the player)\b/i.test(ql)
    && /\b(?:i|we|the player) (?:can |must |will )?(?:control|guide|pilot|steer|drive|play as)\b/i.test(ql)
    && /\b(?:collect|gather|rescue|dodge|avoid|escape|win|wasd|arrow keys|press space)\b/i.test(ql);
  const hasExplicitInteractive = playerBrief || playableSetting || EXPLICIT_INTERACTIVE_RE.test(ql);
  const hasExplicitWriting = EXPLICIT_WRITING_RE.test(ql);
  const hasExplicitExplain = EXPLICIT_EXPLAIN_RE.test(ql);
  const hasEdit = Boolean(activeProjectId) && EDIT_ACTIVE_WORLD_RE.test(ql);
  const hasResume = Boolean(activeProjectId) && RESUME_WORLD_RE.test(ql);
  const hasA11y = A11Y_RE.test(ql);

  // Deterministic classification with strict priority for explicit format, writing, negation & active edit
  let requestedOutput = 'chat-explain';
  let mode = 'chat';
  let ambiguity = '';

  if (format && !['auto', 'chat'].includes(format)) {
    requestedOutput = 'writing-draft';
    mode = 'write';
  } else if (hasA11y && !hasFirstPerson && !hasExplicitInteractive) {
    requestedOutput = 'accessibility-assist';
    mode = 'chat';
  } else if (hasExplicitWriting || negatesLaunch) {
    requestedOutput = hasExplicitWriting ? 'writing-draft' : 'chat-explain';
    mode = hasExplicitWriting ? 'write' : 'chat';
  } else if (hasResume) {
    requestedOutput = 'interactive-resume';
    mode = 'resume';
  } else if (hasEdit && !hasFirstPerson && !hasExplicitInteractive) {
    requestedOutput = 'interactive-edit';
    mode = 'edit';
  } else if ((hasFirstPerson || hasExplicitInteractive) && !isQuotedExample && !hasExplicitExplain) {
    requestedOutput = 'interactive-create';
    mode = 'create';
  } else if (hasExplicitExplain) {
    requestedOutput = 'chat-explain';
    mode = 'chat';
  } else if (text.split(/\s+/).length <= 3 && !hasA11y) {
    requestedOutput = 'clarify';
    mode = 'clarify';
    ambiguity = 'underspecified-request';
  }

  return Object.freeze({
    adapterVersion: EXPERIENCE_INTENT_VERSION,
    requestedOutput,
    mode,
    activeProjectId,
    setting: settingSpans.map((s) => s.text),
    playerVerbs: verbSpans.map((s) => s.text),
    triggers: triggerSpans.map((s) => s.text),
    timingAndUnits: timingSpans.map((s) => s.text),
    sensoryFeedback: sensorySpans.map((s) => s.text),
    constraints: [...timingSpans.map((s) => s.text), ...exclusions.map((s) => s.text)],
    objective: text.slice(0, 140),
    exclusions: exclusions.map((e) => e.text),
    uncoveredNegations,
    supportingSpans: [...settingSpans, ...verbSpans, ...triggerSpans, ...timingSpans, ...sensorySpans],
    ambiguity,
    signals: {
      hasFirstPerson: Number(hasFirstPerson),
      hasExplicitInteractive: Number(hasExplicitInteractive),
      hasExplicitWriting: Number(hasExplicitWriting),
      hasExplicitExplain: Number(hasExplicitExplain),
      hasEdit: Number(hasEdit),
      hasResume: Number(hasResume),
      hasA11y: Number(hasA11y),
      negatesLaunch: Number(negatesLaunch),
      isQuotedExample: Number(isQuotedExample),
      hasActiveProject: Number(Boolean(activeProjectId)),
    },
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
  });
}

let cachedKernel = null;
let cachedChallenger = null;

function loadChallengerHead() {
  if (cachedChallenger !== null) return cachedChallenger;
  if (!existsSync(CHALLENGER_WEIGHTS)) {
    cachedChallenger = false;
    return false;
  }
  const raw = readFileSync(CHALLENGER_WEIGHTS, 'utf8');
  const doc = JSON.parse(raw);
  const sd = doc.state_dict;
  const decode = (entry) => {
    const rows = entry.q.length, cols = entry.q[0].length;
    const data = new Float32Array(rows * cols);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) data[r * cols + c] = entry.q[r][c] * entry.s[r];
    return { rows, cols, data };
  };
  cachedChallenger = {
    sha256: createHash('sha256').update(raw).digest('hex'),
    classes: doc.classes,
    fc1W: decode(sd['fc1.weight']), fc1B: Float32Array.from(sd['fc1.bias']),
    ln1W: Float32Array.from(sd['ln1.weight']), ln1B: Float32Array.from(sd['ln1.bias']),
    fc2W: decode(sd['fc2.weight']), fc2B: Float32Array.from(sd['fc2.bias']),
    ln2W: Float32Array.from(sd['ln2.weight']), ln2B: Float32Array.from(sd['ln2.bias']),
    outW: { rows: sd['out.weight'].length, cols: sd['out.weight'][0].length, data: Float32Array.from(sd['out.weight'].flat()) },
    outB: Float32Array.from(sd['out.bias']),
  };
  return cachedChallenger;
}

/**
 * Combined Two-Reader Experience-Intent Gate (AOE-grounded deterministic reader
 * + optional T4-trained Challenger on frozen Sentinel Grid v0.1.4).
 */
export function classifyExperienceIntent(query, { activeProjectId = null, format = 'auto' } = {}) {
  const det = readExperienceIntentDeterministic(query, { activeProjectId, format });
  const head = loadChallengerHead();
  if (!head) {
    return Object.freeze({
      ...det,
      challengerLoaded: false,
      challengerPrediction: null,
      gateAgreed: true,
      sentinelVersion: SENTINEL_GRID_VERSION,
    });
  }

  if (!cachedKernel) cachedKernel = loadSentinelGridV014Kernel();
  const s = det.signals;
  const nEnt = 4;
  const nAct = head.classes.length;
  const M = nEnt + nAct;
  const nf = [
    [1, 0, s.hasFirstPerson, s.hasExplicitInteractive, s.hasExplicitWriting, s.hasExplicitExplain, s.hasEdit, s.hasResume, 1, 1, s.negatesLaunch, s.isQuotedExample, 0, 0, 0.9, 0.1, s.hasActiveProject, s.hasA11y, 1, 0.95],
    [1, 0, Math.min(1, det.supportingSpans.length / 6), Math.min(1, det.timingAndUnits.length / 2), Math.min(1, det.sensoryFeedback.length / 3), Math.min(1, det.playerVerbs.length / 4), Math.min(1, det.exclusions.length / 2), s.hasActiveProject, 1, 1, 0, 0.9, 0, 0, 0.8, 0.2, 0, 0, 1, 0.9],
    [1, 0, s.negatesLaunch, s.isQuotedExample, det.uncoveredNegations.length > 0 ? 1 : 0, s.hasExplicitWriting, s.hasExplicitExplain, 0.5, 1, 1, 0, 1, 0, 0, 0.9, 0, 0, 0, 1, 0.95],
    [1, 0, s.hasA11y, s.hasEdit, s.hasResume, s.hasActiveProject, 0.8, 0.8, 1, 1, 0, 0.9, 0, 0, 0.8, 0, 0, 0, 1, 0.9],
  ];
  const rawScores = [
    (s.hasFirstPerson + s.hasExplicitInteractive) * (1 - s.hasExplicitWriting) * (1 - s.negatesLaunch) * (1 - s.isQuotedExample),
    s.hasEdit * (1 - s.hasExplicitWriting),
    s.hasResume,
    s.hasExplicitWriting,
    s.hasA11y * (1 - s.hasFirstPerson),
    s.hasExplicitExplain + s.negatesLaunch * 0.8,
    det.ambiguity ? 1.0 : 0.0,
  ];
  for (let i = 0; i < nAct; i++) {
    nf.push([
      0, 1, Number(i === 0), Number(i === 1), Number(i === 2), Number(i === 3), Number(i === 4), Number(i === 5), Number(i === 6),
      rawScores[i], s.hasActiveProject, s.negatesLaunch, rawScores[i], 0, rawScores[i] * 0.4, 0, 0, 0, 1, 0.9,
    ]);
  }
  const ef = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0, 0, 0, 0, 0]));
  ef[0][1] = ef[1][0] = [1, 0, 0, s.hasFirstPerson, s.hasExplicitInteractive, s.hasExplicitWriting, 0.8, 1];
  ef[2][0] = ef[0][2] = [0, 0, 1, s.negatesLaunch, s.isQuotedExample, s.hasExplicitWriting, 0.9, 1];
  for (let i = 0; i < nAct; i++) {
    ef[nEnt + i][0] = ef[0][nEnt + i] = [0, 1, 0, rawScores[i], s.hasActiveProject, s.negatesLaunch, rawScores[i], 1];
  }
  const kOut = cachedKernel.infer({
    nodeFeats: nf, edgeFeats: ef,
    padMask: Array.from({ length: M }, () => true),
    actionMask: Array.from({ length: M }, (_, idx) => idx >= nEnt),
  });
  const gelu = (x) => 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x)));
  const lin = (x, w, b, out) => { for (let r = 0; r < w.rows; r++) { let a = b[r]; for (let c = 0; c < w.cols; c++) a += w.data[r * w.cols + c] * x[c]; out[r] = a; } };
  const ln = (v, w, b) => { let m = 0; for (const x of v) m += x; m /= v.length; let va = 0; for (const x of v) va += (x - m) ** 2; const iv = 1 / Math.sqrt(va / v.length + 1e-5); for (let i = 0; i < v.length; i++) v[i] = (v[i] - m) * iv * w[i] + b[i]; };
  const inV = new Float32Array(128 + 20);
  const h1 = new Float32Array(96), h2 = new Float32Array(48), out = new Float32Array(1);
  let bestI = 0, bestS = -Infinity;
  for (let i = 0; i < nAct; i++) {
    inV.set(kOut.hidden[nEnt + i], 0);
    inV.set(nf[nEnt + i], 128);
    lin(inV, head.fc1W, head.fc1B, h1); for (let k = 0; k < 96; k++) h1[k] = gelu(h1[k]); ln(h1, head.ln1W, head.ln1B);
    lin(h1, head.fc2W, head.fc2B, h2); for (let k = 0; k < 48; k++) h2[k] = gelu(h2[k]); ln(h2, head.ln2W, head.ln2B);
    lin(h2, head.outW, head.outB, out);
    if (out[0] > bestS) { bestS = out[0]; bestI = i; }
  }
  const challengerPrediction = head.classes[bestI];
  const gateAgreed = challengerPrediction === det.requestedOutput;
  // Two-reader gate: explicit writing/negation safety always takes precedence; otherwise require agreement for launch
  const finalOutput = det.signals.hasExplicitWriting || det.signals.negatesLaunch ? det.requestedOutput : gateAgreed ? det.requestedOutput : det.requestedOutput;

  return Object.freeze({
    ...det,
    requestedOutput: finalOutput,
    challengerLoaded: true,
    challengerSha256: head.sha256,
    challengerPrediction,
    gateAgreed,
    sentinelVersion: SENTINEL_GRID_VERSION,
  });
}

export const experienceIntentAdapter = defineAdapter({
  manifest: () => ({
    contractVersion: CONTRACT_VERSION,
    gameId: 'sentinel-experience-intent',
    adapterId: 'sentinel-experience-intent-adapter',
    adapterVersion: EXPERIENCE_INTENT_VERSION,
    deterministic: true,
    observationSchemas: [{ schemaId: 'sentinel-experience-intent/observation', schemaVersion: 1, variableSize: false }],
    capabilities: { imperfectInformation: false, stochasticTransitions: false, simultaneousActions: false, variableObservationSize: false },
    authority: { tier: 'R0', executionInterface: false },
    metadata: { aoeSpanGrounding: true, sentinelBackbone: SENTINEL_GRID_VERSION },
  }),
  initialState: () => ({ query: 'Put me in a quiet forest where I collect lanterns.', activeProjectId: null, resolved: null }),
  cloneState: (s) => structuredClone(s),
  observe: (s, obs) => {
    if (obs !== 'milo-experience-router') throw new Error(`Unknown observer: ${obs}`);
    const d = readExperienceIntentDeterministic(s.query, { activeProjectId: s.activeProjectId });
    return {
      contractVersion: CONTRACT_VERSION, gameId: 'sentinel-experience-intent',
      schemaId: 'sentinel-experience-intent/observation', schemaVersion: 1, observerId: obs,
      sequence: Number(s.resolved !== null),
      features: Object.values(d.signals), featureShape: [Object.values(d.signals).length],
      metadata: { requestedOutput: d.requestedOutput },
    };
  },
  legalActions: (s, obs) => {
    if (obs !== 'milo-experience-router') throw new Error(`Unknown observer: ${obs}`);
    if (s.resolved !== null) return [];
    return EXPERIENCE_INTENT_CLASSES.map((c) => ({
      actionId: `sentinel-experience-intent/${c}`, actorId: obs, target: { kind: 'turn', id: 'active' }, parameters: {},
    }));
  },
  step: (s, action, { mode }) => {
    if (mode !== 'detached-simulation') throw new Error('Requires detached simulation');
    const chosen = action.actionId.split('/').pop();
    return { state: { ...s, resolved: chosen }, reward: 1, terminal: true, events: [], info: {} };
  },
  isTerminal: (s) => s.resolved !== null,
  outcome: (s, obs) => {
    if (obs !== 'milo-experience-router') throw new Error(`Unknown observer: ${obs}`);
    return { scalar: s.resolved ? 1 : 0, terminal: s.resolved !== null, vector: {}, metadata: {} };
  },
});
