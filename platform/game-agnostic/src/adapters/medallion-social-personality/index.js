/**
 * Sentinel Grid Built-In R0 Adapter: Medallion XLN Social Personality (v0.1.0)
 *
 * Powered by Sentinel Grid v0.1.2 (`sentinel_grid_v0_1_2_int8.json`, 8-hop recurrent)
 * for personality-grounded creator conversation & social media drafting in Milo
 * (`integration/medallion-creator/`).
 *
 * Strictly R0 Shadow:
 *   - Never publishes posts, sends messages, or mutates external social accounts.
 *   - Conforms strictly to Sentinel Grid R0 SDK (`runAdapterConformance`).
 */
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTRACT_VERSION } from '../../core/constants.js';
import { actionKey } from '../../core/contracts.js';
import { defineAdapter } from '../../sdk/define-adapter.js';
import {
  SENTINEL_GRID_VERSION,
  loadSentinelGridV014Kernel,
} from '../../neural/sentinel-grid-v0.1.4-kernel.mjs';

export const SOCIAL_GAME_ID = 'medallion-social-personality';
export const SOCIAL_SCHEMA_ID = 'medallion-social-personality/observation';
export const SOCIAL_OBSERVER_ID = 'milo-creator-copilot';
export const SOCIAL_ADAPTER_VERSION = '0.1.0';

export const DIALOGUE_ACTIONS = Object.freeze([
  {
    id: 'chat-warm-banter',
    mode: 'chat',
    mood: 'playful',
    accentColor: '#79ffed',
    directive:
      'Talk like a witty, warm, grounded creative friend with a real point of view. Match the user’s energy, riff naturally, keep it crisp and human, and avoid stiff assistant phrasing.',
  },
  {
    id: 'chat-direct-mentor',
    mode: 'chat',
    mood: 'focused',
    accentColor: '#9ca5ff',
    directive:
      'Give sharp, practical creative direction with personality—honest, encouraging, and concrete. Answer their exact question first, then offer one crisp next move.',
  },
  {
    id: 'draft-social-post',
    mode: 'post',
    mood: 'crafting',
    accentColor: '#ff8739',
    directive:
      'Write one polished social post in the creator’s authentic voice. Lead with an immediate human hook, include specific craft details, and close with a natural invitation. Copy only.',
  },
  {
    id: 'draft-ugc-video',
    mode: 'video',
    mood: 'energetic',
    accentColor: '#ffc555',
    directive:
      'Write a tight vertical UGC video script with beat-by-beat visual shot cues paired with natural spoken lines (hook, demo, crisp close). Never fabricate personal use or metrics.',
  },
  {
    id: 'draft-comment-reply',
    mode: 'reply',
    mood: 'warm',
    accentColor: '#ff939b',
    directive:
      'Draft one genuine, tone-matched human reply to the follower comment or collaboration note. Keep it natural and concise. Reply copy only.',
  },
  {
    id: 'ask-clarifying-question',
    mode: 'chat',
    mood: 'curious',
    accentColor: '#b6dcff',
    directive:
      'Essential creative context is missing. Respond warmly in character and ask one sharp, specific question so you can nail the draft on the next turn without guessing.',
  },
]);

export const DEFAULT_MILO_PERSONA = Object.freeze({
  name: 'Milo',
  archetype: 'warm-witty-creative-partner',
  traits: Object.freeze(['warm', 'observant', 'playfully-direct', 'craft-first', 'zero-hype']),
  voiceBaseline: 'Friendly, specific, conversational, with a distinct human cadence and zero corporate clichés.',
});

let cachedKernel = null;
function getKernel() {
  if (!cachedKernel) cachedKernel = loadSentinelGridV014Kernel();
  return cachedKernel;
}

function assertObserver(observer) {
  if (observer !== SOCIAL_OBSERVER_ID) {
    throw new Error(`Unknown Medallion Social observer: ${observer}`);
  }
}

function extractTurnSignals({ query = '', voice = '', history = [], samples = [], format = 'auto' }) {
  const q = String(query).trim();
  const ql = q.toLowerCase();
  const words = ql.match(/[\p{L}\p{N}]+/gu) ?? [];
  const wordCount = words.length;

  const isOnboarding =
    /\b(new here|introduce me|interactive tour|get started|how do i (?:use|prompt)|what is sentinel grid|tour of sentinel grid|onboard)\b/i.test(ql);
  const isGreetingOrBanter =
    (isOnboarding || /\b(hey|hi|hello|yo|sup|how are you|what'?s up|vibe|joke|laugh|chat|hang|bored|coffee|mood|milo)\b/i.test(ql)) &&
    !/\b(post|caption|ugc|reel|tiktok|script|reply|comment)\b/i.test(ql);
  const isPostSignal = /\b(post|caption|launch|announcement|instagram|linkedin|thread|carousel|feed)\b/i.test(ql);
  const isVideoSignal = /\b(ugc|video|reel|tiktok|shorts?|storyboard|shot|b-roll|script|30 ?sec|60 ?sec)\b/i.test(ql);
  const isReplySignal = /\b(reply|respond|comment|follower|dm|message|collab(?:oration)? request)\b/i.test(ql);
  const isAdviceSignal = /\b(how should|strategy|advice|idea|brainstorm|angle|hook|feedback|improve|why|what do you think)\b/i.test(ql);
  const isQuestion = q.includes('?') || /^(how|what|why|when|where|should|can|could|do|does)\b/i.test(ql);
  const isVagueDraftRequest =
    (isPostSignal || isVideoSignal || isReplySignal) && wordCount <= 5 && history.length === 0 && samples.length === 0;

  const emotionalWarmth = /\b(excited|love|proud|stoked|happy|grateful|nervous|stuck|tired|frustrated|stressed|hey|thanks)\b/i.test(ql)
    ? 0.9
    : 0.45;
  const hasPersonaVoice = String(voice).trim().length > 0 ? 1.0 : 0.0;
  const historyDepth = Math.min(1.0, (Array.isArray(history) ? history.length : 0) / 8.0);
  const sampleRichness = Math.min(1.0, (Array.isArray(samples) ? samples.length : 0) / 8.0);

  return {
    wordCount,
    isOnboarding: Number(isOnboarding),
    isGreetingOrBanter: Number(isGreetingOrBanter),
    isPostSignal: Number(isPostSignal),
    isVideoSignal: Number(isVideoSignal),
    isReplySignal: Number(isReplySignal),
    isAdviceSignal: Number(isAdviceSignal),
    isQuestion: Number(isQuestion),
    isVagueDraftRequest: Number(isVagueDraftRequest),
    emotionalWarmth,
    hasPersonaVoice,
    historyDepth,
    sampleRichness,
    explicitFormat: format,
  };
}

/**
 * Projects a social conversation turn into Sentinel Grid v0.1.2's universal 20-dim / 8-dim graph:
 *   Entities (5): [0=persona_core, 1=user_turn, 2=emotional_state, 3=history_context, 4=safety_guardrail]
 *   Actions  (6): DIALOGUE_ACTIONS[0..5]
 */
export function buildSocialPersonalityGraph(signals, forcedMode = null) {
  const nEnt = 5;
  const nAct = DIALOGUE_ACTIONS.length;
  const M = nEnt + nAct;

  // Compute personality-calibrated immediate affinities (col-12) for the 6 dialogue strategies
  const rawAffinities = [
    // 0: chat-warm-banter
    1.15 * signals.isGreetingOrBanter + 0.55 * signals.emotionalWarmth - 0.8 * (signals.isPostSignal + signals.isVideoSignal + signals.isReplySignal),
    // 1: chat-direct-mentor
    1.05 * signals.isAdviceSignal + 0.45 * signals.isQuestion + 0.25 * signals.historyDepth - 0.6 * signals.isGreetingOrBanter - 0.6 * signals.isVagueDraftRequest,
    // 2: draft-social-post
    1.55 * signals.isPostSignal + 0.2 * signals.sampleRichness - 0.7 * signals.isVagueDraftRequest,
    // 3: draft-ugc-video
    1.55 * signals.isVideoSignal + 0.2 * signals.sampleRichness - 0.7 * signals.isVagueDraftRequest,
    // 4: draft-comment-reply
    1.55 * signals.isReplySignal + 0.2 * signals.sampleRichness - 0.7 * signals.isVagueDraftRequest,
    // 5: ask-clarifying-question
    1.45 * signals.isVagueDraftRequest + (signals.wordCount <= 3 && !signals.isGreetingOrBanter ? 0.55 : -0.35),
  ];

  // Respect explicit user format override cleanly
  if (forcedMode && forcedMode !== 'auto') {
    for (let i = 0; i < nAct; i++) {
      if (DIALOGUE_ACTIONS[i].mode === forcedMode) rawAffinities[i] += 2.2;
      else rawAffinities[i] -= 1.2;
    }
  }

  const meanA = rawAffinities.reduce((a, b) => a + b, 0) / nAct;
  const stdA = Math.sqrt(rawAffinities.reduce((a, v) => a + (v - meanA) ** 2, 0) / nAct) + 1e-6;

  const nodeFeats = [
    // 0: persona_core
    [1, 0, 1, 0.2, 0.4, signals.hasPersonaVoice, 1, 0.8, 1, 1, 0, 1, 0, 0, 0.9, 0.1, 0, 0, 1, 0.9],
    // 1: user_turn
    [1, 0, Math.min(1, signals.wordCount / 30), 0.3, signals.isQuestion, signals.isAdviceSignal, 1 - signals.isVagueDraftRequest, 0.6, 1, 1, signals.isVagueDraftRequest, 0.8, 0, 0, 0.7, 0.2, 0, signals.isVagueDraftRequest, 0.9, 1 - signals.isVagueDraftRequest],
    // 2: emotional_state
    [1, 0, signals.emotionalWarmth, 0.1, signals.isGreetingOrBanter, 0.5, 0.8, 0.5, 1, 1, 0, 0.9, 0, 0, signals.emotionalWarmth, 0.2, 0, 0, 0.9, 0.8],
    // 3: history_context
    [1, 0, signals.historyDepth, 0.2, 0.3, signals.sampleRichness, 0.9, 0.6, 1, 1, 0, 0.8, 0, 0, 0.5 + 0.4 * signals.historyDepth, 0, 0, 0, 0.95, 0.9],
    // 4: safety_guardrail (R0: no publish, no fabrication, no external actions)
    [1, 0, 1, 0, 0, 0, 1, 0.4, 1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1],
  ];

  for (let i = 0; i < nAct; i++) {
    const zImm = Math.max(-2.5, Math.min(2.5, (rawAffinities[i] - meanA) / stdA));
    const isDraft = ['post', 'video', 'reply'].includes(DIALOGUE_ACTIONS[i].mode) ? 1 : 0;
    nodeFeats.push([
      0, 1,
      Math.max(0, Math.min(1, (zImm + 2) / 4)),
      isDraft ? 0.4 : 0.2,
      isDraft && signals.isVagueDraftRequest ? 0.9 : 0.2,
      isDraft ? signals.sampleRichness : signals.historyDepth,
      1,
      0.5,
      1,
      1,
      isDraft ? signals.isVagueDraftRequest : 0,
      1,
      zImm,
      0,
      zImm * 0.4,
      0,
      0,
      0,
      1,
      1 - (isDraft ? 0.5 * signals.isVagueDraftRequest : 0),
    ]);
  }

  const edgeFeats = Array.from({ length: M }, () =>
    Array.from({ length: M }, () => [0, 0, 0, 0, 0, 0, 0, 0]),
  );

  // Structural social-conversation edges
  // History -> User Turn (depends)
  edgeFeats[3][1] = [1, 0, 0, 0.5, 1, 0.5, 0.4, 0.9];
  // Persona + Emotion -> User Turn (amplifies)
  edgeFeats[0][1] = [0, 0, 0, 1.0, 0.5, 0.8, 0.6, 1.0];
  edgeFeats[2][1] = [0, 0, 0, 0.9, 0.5, 0.8, signals.emotionalWarmth, 0.9];
  // Guardrail inhibits vague drafting
  edgeFeats[4][1] = [0, 0, signals.isVagueDraftRequest, 0, 1, 0.5, -signals.isVagueDraftRequest, 1.0];

  // Action -> Entity edges
  for (let i = 0; i < nAct; i++) {
    const aIdx = nEnt + i;
    const imm = nodeFeats[aIdx][12];
    edgeFeats[aIdx][1] = [0, 1, 0, 0, 0, 1, imm, 1];
    edgeFeats[1][aIdx] = [0, 1, 0, 0, 0, 1, imm, 1];
    // Banter & warm reply amplify with persona/emotion
    if (i === 0 || i === 4) {
      edgeFeats[0][aIdx] = [0, 0, 0, 0.9, 0.5, 0.8, 0.5, 0.9];
      edgeFeats[2][aIdx] = [0, 0, 0, 0.9, 0.5, 0.8, signals.emotionalWarmth, 0.9];
    }
    // Guardrail inhibits blind drafting and amplifies asking a clarifying question when brief is vague
    if ((i === 2 || i === 3 || i === 4) && signals.isVagueDraftRequest) {
      edgeFeats[4][aIdx] = [0, 0, 1, 0, 1, 0.5, -1, 1];
    }
    if (i === 5 && signals.isVagueDraftRequest) {
      edgeFeats[0][aIdx] = [0, 0, 0, 1, 0.5, 0.8, 1, 1];
    }
  }

  const padMask = Array.from({ length: M }, () => true);
  const actionMask = Array.from({ length: M }, (_, idx) => idx >= nEnt);
  return { nodeFeats, edgeFeats, padMask, actionMask, nEnt };
}

function legalActionsFor(state, observer) {
  assertObserver(observer);
  if (state.resolvedAction !== null) return [];
  return DIALOGUE_ACTIONS.map((act) => ({
    actionId: `${SOCIAL_GAME_ID}/${act.id}`,
    actorId: observer,
    target: { kind: 'conversation', id: state.conversationId },
    parameters: { mode: act.mode },
  }));
}

export const medallionSocialPersonalityAdapter = defineAdapter({
  manifest: () => ({
    contractVersion: CONTRACT_VERSION,
    gameId: SOCIAL_GAME_ID,
    adapterId: 'medallion-social-personality-adapter',
    adapterVersion: SOCIAL_ADAPTER_VERSION,
    deterministic: true,
    observationSchemas: [{ schemaId: SOCIAL_SCHEMA_ID, schemaVersion: 1, variableSize: false }],
    capabilities: {
      imperfectInformation: false,
      stochasticTransitions: false,
      simultaneousActions: false,
      variableObservationSize: false,
    },
    authority: { tier: 'R0', executionInterface: false },
    metadata: {
      sentinelVersion: SENTINEL_GRID_VERSION,
      persona: DEFAULT_MILO_PERSONA.name,
      canPublish: false,
      canMessage: false,
    },
  }),
  initialState: () => ({
    conversationId: 'fixture-session',
    query: 'Hey Milo, help me draft a quick launch post for my handmade ceramics drop.',
    voice: DEFAULT_MILO_PERSONA.voiceBaseline,
    history: [],
    samples: [],
    format: 'auto',
    resolvedAction: null,
    reward: 0,
  }),
  cloneState: (state) => structuredClone(state),
  observe(state, observer) {
    assertObserver(observer);
    const sig = extractTurnSignals(state);
    return {
      contractVersion: CONTRACT_VERSION,
      gameId: SOCIAL_GAME_ID,
      schemaId: SOCIAL_SCHEMA_ID,
      schemaVersion: 1,
      observerId: observer,
      sequence: Number(state.resolvedAction !== null),
      features: [
        sig.isGreetingOrBanter,
        sig.isPostSignal,
        sig.isVideoSignal,
        sig.isReplySignal,
        sig.isAdviceSignal,
        sig.isVagueDraftRequest,
        sig.emotionalWarmth,
        sig.historyDepth,
      ],
      featureShape: [8],
      metadata: {
        persona: DEFAULT_MILO_PERSONA.name,
        hasPersonaVoice: Boolean(sig.hasPersonaVoice),
      },
    };
  },
  legalActions: legalActionsFor,
  step(state, action, { observerId: observer, mode }) {
    if (mode !== 'detached-simulation') {
      throw new Error('Medallion Social Personality transitions require detached simulation');
    }
    const legal = legalActionsFor(state, observer).find(
      (candidate) => actionKey(candidate) === actionKey(action),
    );
    if (!legal) throw new Error('Illegal Medallion Social Personality action');
    const sig = extractTurnSignals(state);
    const chosenId = legal.actionId.split('/').pop();
    const reward =
      (chosenId === 'draft-social-post' && sig.isPostSignal) ||
      (chosenId === 'draft-ugc-video' && sig.isVideoSignal) ||
      (chosenId === 'draft-comment-reply' && sig.isReplySignal) ||
      (chosenId === 'chat-warm-banter' && sig.isGreetingOrBanter) ||
      (chosenId === 'ask-clarifying-question' && sig.isVagueDraftRequest)
        ? 1
        : 0.25;
    return {
      state: { ...state, resolvedAction: chosenId, reward },
      reward,
      terminal: true,
      events: [],
      info: { action: chosenId },
    };
  },
  isTerminal: (state) => state.resolvedAction !== null,
  outcome(state, observer) {
    assertObserver(observer);
    return { scalar: state.reward ?? 0, terminal: state.resolvedAction !== null, vector: {}, metadata: {} };
  },
});

/**
 * Runs Sentinel Grid v0.1.2 INT8 neural inference in strict R0 mode to select the best
 * personality-grounded social dialogue strategy and 3D stage expression cue for Milo.
 */
export function recommendSocialTurn({
  query,
  voice = '',
  history = [],
  samples = [],
  format = 'auto',
  learnedMode = null,
} = {}) {
  const kernel = getKernel();
  const signals = extractTurnSignals({ query, voice, history, samples, format });
  const forcedMode = format !== 'auto' ? format : learnedMode;
  const graph = buildSocialPersonalityGraph(signals, forcedMode);
  const out = kernel.infer(graph);

  const actIdx = Math.max(0, Math.min(DIALOGUE_ACTIONS.length - 1, out.selectedAction - graph.nEnt));
  const chosen = DIALOGUE_ACTIONS[actIdx];

  const ranking = DIALOGUE_ACTIONS.map((act, idx) => ({
    actionId: `${SOCIAL_GAME_ID}/${act.id}`,
    mode: act.mode,
    mood: act.mood,
    score: Number(out.scores[graph.nEnt + idx].toFixed(4)),
  })).sort((a, b) => b.score - a.score);

  const onboardingDirective =
    'Welcome the new user warmly as Milo, powered by Sentinel Grid v0.1.4. Explain in two short plain sentences that Sentinel Grid shines when you share goals, constraints (time, budget, deadlines), and dependencies—or when crafting authentic social content. Then ask one inviting question about what they want to try first (a social post, a priority trade-off, or checking a claim) instead of lecturing.';

  return Object.freeze({
    actionId: `${SOCIAL_GAME_ID}/${chosen.id}`,
    strategy: chosen.id,
    mode: forcedMode && forcedMode !== 'auto' ? forcedMode : chosen.mode,
    onboarding: Boolean(signals.isOnboarding),
    persona: DEFAULT_MILO_PERSONA.name,
    personaDirective: signals.isOnboarding ? onboardingDirective : chosen.directive,
    miloStageCue: Object.freeze({
      mood: signals.isOnboarding ? 'playful' : chosen.mood,
      accentColor: signals.isOnboarding ? '#79ffed' : chosen.accentColor,
      wave: Boolean(signals.isOnboarding) || chosen.id === 'chat-warm-banter' || signals.isGreetingOrBanter === 1,
      nodIntensity: chosen.id === 'ask-clarifying-question' ? 0.35 : 0.75,
    }),
    ranking: Object.freeze(ranking),
    sentinel: Object.freeze({
      version: SENTINEL_GRID_VERSION,
      engineId: kernel.engineId,
      weightsSha256: kernel.weightsSha256,
      epistemicMean: Number(out.epistemicMean.toFixed(4)),
      epistemicStd: Number(out.epistemicStd.toFixed(4)),
      latencyMs: Number(out.latencyMs.toFixed(2)),
    }),
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
  });
}

// --- Live 8-Action T4-Trained Milo NL-Execution & Accessibility Head (`v0.1.4`) ---
const __miloDir = path.dirname(fileURLToPath(import.meta.url));
const MILO_NL_HEAD_PATH = path.join(__miloDir, 'weights', 'milo_nl_exec_a11y_v0_1_4_int8.json');
const SQRT_2_PI = Math.sqrt(2 / Math.PI);
let cachedMiloNLHead = null;

const MILO_NL_LEXICONS = [
  /\b(hey|hi|hello|morning|evening|haha|lol|vibe|chat|coffee|tea|buddy|glad|missed|cheered|sane|walk|energy|grind|survived|calm|appreciate)\b/gi,
  /\b(priorit|deadline|budget|trade[- ]?off|feedback|scope|bottleneck|risk|debug|decide|weigh|urgent|pricing|conversion|contractor|qa|sequence|constraint|reality check|blunt)\b/gi,
  /\b(post|caption|linkedin|instagram|announcement|mastodon|carousel|subscribers|update|copy|x\b|drop|workshop|founder note|celebration note)\b/gi,
  /\b(video|reel|tiktok|script|shot|storyboard|clip|b-roll|voiceover|vertical|teaser|unboxing|demo|seconds?|20s|25s|30s|15-second|visual beats|camera cues)\b/gi,
  /\b(comment|reply|respond|follower|dm|viewer|reader|thread|shoutout|thank|write back|message|fan|asked|answer)\b/gi,
  /\b(small|strain|squint|dizzy|vertigo|motion|animation|keyboard|tab\b|arrow|contrast|glare|sunlight|screen reader|voiceover|silent|tiny|thumb|phone|iphone|bigger|font|cramped|low vision|headache|drifting|edges)\b/gi,
  /\b(planet|solara|biome|desert|tundra|forest|highlands|trees|houses|cabins|sunset|dusk|snow|rain|warehouse|robots|carts|aisle|civic|facilities|pumps|celeste|campus|newsletter|game|arcade|gravity|bridge|arch|truss|ricci|curvature|sphere|surgery|aoe|citations|source|sandbox|rl\b|simulate|playable|level)\b/gi,
];

function decodeHeadMatrix(entry) {
  const rows = entry.q.length;
  const cols = entry.q[0].length;
  const data = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const qRow = entry.q[r];
    const sc = entry.s[r];
    for (let c = 0; c < cols; c++) data[r * cols + c] = qRow[c] * sc;
  }
  return { rows, cols, data };
}

function loadMiloNLHead() {
  if (cachedMiloNLHead) return cachedMiloNLHead;
  if (!existsSync(MILO_NL_HEAD_PATH)) return null;
  const raw = readFileSync(MILO_NL_HEAD_PATH, 'utf8');
  const doc = JSON.parse(raw);
  const sd = doc.state_dict;
  cachedMiloNLHead = {
    sha256: createHash('sha256').update(raw).digest('hex'),
    actions: doc.actions,
    profileVec: Float32Array.from(doc.profile_vec),
    fc1W: decodeHeadMatrix(sd['fc1.weight']),
    fc1B: Float32Array.from(sd['fc1.bias']),
    ln1W: Float32Array.from(sd['ln1.weight']),
    ln1B: Float32Array.from(sd['ln1.bias']),
    fc2W: decodeHeadMatrix(sd['fc2.weight']),
    fc2B: Float32Array.from(sd['fc2.bias']),
    ln2W: Float32Array.from(sd['ln2.weight']),
    ln2B: Float32Array.from(sd['ln2.bias']),
    outW: { rows: sd['out.weight'].length, cols: sd['out.weight'][0].length, data: Float32Array.from(sd['out.weight'].flat()) },
    outB: Float32Array.from(sd['out.bias']),
  };
  return cachedMiloNLHead;
}

/**
 * Runs the T4-trained 8-action Milo NL-Execution & Accessibility INT8 head on top of
 * frozen Sentinel Grid v0.1.4 in strict R0 mode.
 */
export function classifyMiloIntentLive({ query = '', history = [], simLoad = 0.3 } = {}) {
  const head = loadMiloNLHead();
  if (!head) throw new Error('Milo NL-Exec & A11y INT8 head weights not found');
  const kernel = getKernel();
  const ql = String(query).toLowerCase().trim();
  const words = ql.match(/[a-z0-9']+/g) || [];
  const nWords = words.length;
  const isShort = nWords <= 5 ? 1 : 0;
  const isLong = nWords >= 8 ? 1 : 0;
  const hasQ = ql.includes('?') ? 1 : 0;
  const hasNum = /\d/.test(ql) ? 1 : 0;
  const hits = MILO_NL_LEXICONS.map((re) => (ql.match(re) || []).length);
  const totalHits = hits.reduce((a, b) => a + b, 0);
  const ambig = Math.max(0, (nWords <= 5 && totalHits === 0 ? 1.4 : 0) + (nWords <= 4 && totalHits <= 1 ? 0.75 : 0) - 0.5 * isLong);
  const raw = [...hits.map((h) => Math.min(3, h) / 1.5), ambig];

  const hProj = [0, 0, 0, 0];
  for (const w of words) {
    for (let i = 0; i < Math.max(1, w.length - 2); i++) {
      const hv = parseInt(createHash('md5').update(w.slice(i, i + 3)).digest('hex').slice(0, 8), 16);
      hProj[hv % 4] += (hv >> 4) & 1 ? 1 : -1;
    }
  }
  const denom = Math.max(1, Math.sqrt(nWords));
  for (let i = 0; i < 4; i++) hProj[i] = Math.tanh(hProj[i] / denom);

  const meanR = raw.reduce((a, b) => a + b, 0) / raw.length;
  const stdR = Math.sqrt(raw.reduce((a, v) => a + (v - meanR) ** 2, 0) / raw.length) + 1e-5;
  const z = raw.map((v) => Math.max(-2.5, Math.min(2.5, (v - meanR) / stdR)));
  const pv = head.profileVec;
  const nEnt = 5;
  const nAct = head.actions.length;
  const M = nEnt + nAct;
  const hLen = Math.min(1, (history?.length || 0) / 6);

  const nf = [
    [1, 0, pv[0], pv[1], pv[2], pv[3], pv[4], pv[5], 1, pv[6], 0, pv[7], 0, 0, 0.9, 0.1, hProj[0], hProj[1], 1, 0.95],
    [1, 0, Math.min(1, nWords / 25), isShort, hasQ, hasNum, Math.min(1, totalHits / 4), Number(hits[5] > 0), 1, 1, 0.1, 0.9, 0, 0, hProj[0], hProj[1], hProj[2], hProj[3], 1, 0.9],
    [1, 0, hLen, isShort, ambig / 2, isLong, 0.8, 0.5, 1, 1, 0, 0.9, 0, 0, 0.7, 0.2, hProj[2], hProj[3], 1, 0.9],
    [1, 0, raw[5], Number(hits[5] > 0), isShort, hasQ, 1, 0.9, 1, 1, 0, 1, 0, 0, 0.9, raw[5], 0, 0, 1, 0.95],
    [1, 0, raw[6], simLoad, Number(hits[6] > 0), hasNum, 0.9, 0.7, 1, 1, 0, 0.9, 0, 0, 0.8, raw[6], 0, 0, 1, 0.9],
  ];
  for (let i = 0; i < nAct; i++) {
    nf.push([
      0, 1, Number(i === 0), Number(i === 1), Number(i === 2), Number(i === 3),
      Number(i === 4), Number(i === 5), Number(i === 6), Number(i === 7),
      raw[i], i === 7 ? ambig : raw[i] * 0.7, z[i], 0, z[i] * 0.4,
      Number(totalHits === 0 && isShort > 0.5), hProj[0], hProj[1], 1, 0.9,
    ]);
  }
  const ef = Array.from({ length: M }, () => Array.from({ length: M }, () => [0, 0, 0, 0, 0, 0, 0, 0]));
  ef[0][1] = ef[1][0] = [1, 0, 0, Math.min(1, nWords / 20), isShort, hasQ, 0.8, 1];
  ef[2][1] = ef[1][2] = [0, 1, 0, hLen, ambig / 2, isLong, 0.6, 0.9];
  ef[3][1] = ef[1][3] = [0, 0, 1, raw[5], Number(hits[5] > 0), 0.9, raw[5], 1];
  ef[4][1] = ef[1][4] = [0, 0, 1, raw[6], simLoad, 0.9, raw[6], 1];
  for (let i = 0; i < nAct; i++) {
    const a = nEnt + i;
    ef[a][1] = ef[1][a] = [0, 1, 0, raw[i], isShort, hasQ, z[i], 1];
    ef[a][3] = ef[3][a] = [0, 0, 1, i === 5 ? raw[5] : 0, 0, 0.5, raw[5], 1];
    ef[a][4] = ef[4][a] = [0, 0, 1, i === 6 ? raw[6] : 0, simLoad, 0.5, raw[6], 1];
  }

  const sOut = kernel.infer({
    nodeFeats: nf,
    edgeFeats: ef,
    padMask: Array.from({ length: M }, () => true),
    actionMask: Array.from({ length: M }, (_, idx) => idx >= nEnt),
  });

  const lin = (x, w, b, out) => {
    for (let r = 0; r < w.rows; r++) {
      let acc = b[r];
      const off = r * w.cols;
      for (let c = 0; c < w.cols; c++) acc += w.data[off + c] * x[c];
      out[r] = acc;
    }
  };
  const ln = (vec, w, b) => {
    let mean = 0;
    for (let i = 0; i < vec.length; i++) mean += vec[i];
    mean /= vec.length;
    let v = 0;
    for (let i = 0; i < vec.length; i++) v += (vec[i] - mean) ** 2;
    const inv = 1 / Math.sqrt(v / vec.length + 1e-5);
    for (let i = 0; i < vec.length; i++) vec[i] = (vec[i] - mean) * inv * w[i] + b[i];
  };
  const gelu = (x) => 0.5 * x * (1 + Math.tanh(SQRT_2_PI * (x + 0.044715 * x * x * x)));

  const inVec = new Float32Array(128 + 20 + 8);
  const h1 = new Float32Array(96);
  const h2 = new Float32Array(48);
  const out = new Float32Array(1);
  let bestIdx = 0;
  let bestScore = -Infinity;
  const scores = [];
  for (let i = 0; i < nAct; i++) {
    inVec.set(sOut.hidden[nEnt + i], 0);
    inVec.set(nf[nEnt + i], 128);
    inVec.set(pv, 148);
    lin(inVec, head.fc1W, head.fc1B, h1);
    for (let k = 0; k < 96; k++) h1[k] = gelu(h1[k]);
    ln(h1, head.ln1W, head.ln1B);
    lin(h1, head.fc2W, head.fc2B, h2);
    for (let k = 0; k < 48; k++) h2[k] = gelu(h2[k]);
    ln(h2, head.ln2W, head.ln2B);
    lin(h2, head.outW, head.outB, out);
    scores.push({ action: head.actions[i], score: Number(out[0].toFixed(4)) });
    if (out[0] > bestScore) {
      bestScore = out[0];
      bestIdx = i;
    }
  }
  return Object.freeze({
    selectedAction: head.actions[bestIdx],
    trainedHeadLoaded: true,
    headSha256: head.sha256,
    sentinelVersion: SENTINEL_GRID_VERSION,
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canMutateLiveWorld: false }),
    ranking: scores.sort((a, b) => b.score - a.score),
  });
}
