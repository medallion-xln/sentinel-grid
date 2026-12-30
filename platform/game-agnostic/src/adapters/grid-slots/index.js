/**
 * Sentinel Grid Built-In R0 Meta-Adapter: 9-Slot Specialist Grid Composer (`grid-slots`)
 * ======================================================================================
 * Allows users to customize any workspace or Milo chat session by slotting in up to 9
 * specialist Grids around Sentinel Grid v0.1.4:
 *   1. sentinel-grid   — Generalist core coordinator (v0.1.4)
 *   2. aoe-grid        — Opportunity & evidence review, grounded spans, conflict detection
 *   3. enterprise-grid — Supply network, overtime/capacity, inventory & financial planning
 *   4. civic-grid      — Public infrastructure maintenance & deadline/SLA compliance
 *   5. warehouse-grid  — Multi-robot routing, fleet dispatch & spatial scheduling
 *   6. film-crew       — Cinema Grid 3D staging, Motion Bricks, Jolt Physics & video rendering
 *   7. crystal-hunt    — ZekNova emergent game economies, exploration & progression
 *   8. cyber-grid      — Purple-Team Red-vs-Blue attack-graph defense & resilience framing
 *   9. creator-studio  — User-defined data/charts/branding, Milo personality & zero-shot worlds
 *
 * Key Feature: `framePromptWithSlots(prompt, activeSlots, environment)`
 *   When `cyber-grid` is slotted alongside a chosen environment (e.g. Enterprise Grid,
 *   Warehouse Grid, Civic Grid, or a custom 3D world), Cyber Grid frames the user's prompt
 *   directly in that chosen environment with abstract Purple-Team defense/attack-graph
 *   constraints (segmentation, exposure, honeypots, credential rotation, telemetry) while
 *   preserving strict R0 advisory & detached-simulation boundaries.
 */
import { CONTRACT_VERSION } from '../../core/constants.js';
import { defineAdapter } from '../../sdk/define-adapter.js';
import { SENTINEL_GRID_VERSION } from '../../neural/sentinel-grid-v0.1.4-kernel.mjs';
import { cyberPurpleTeamAdapter, recommendCyberTurn } from '../cyber-purple-team/index.js';

export const GRID_SLOTS_VERSION = '0.1.0';

export const SPECIALIST_GRIDS = Object.freeze({
  'sentinel-grid': Object.freeze({
    id: 'sentinel-grid',
    name: 'Sentinel Grid',
    shortName: 'Sentinel',
    role: 'Generalist Coordinator',
    alwaysAvailable: true,
    framingCue: 'Coordinate cross-domain graph dependencies, conservation bounds, and balanced multi-step objectives.',
  }),
  'aoe-grid': Object.freeze({
    id: 'aoe-grid',
    name: 'AOE Grid',
    shortName: 'AOE',
    role: 'Evidence & Goal Grounding',
    alwaysAvailable: false,
    framingCue: 'Ground every requirement in explicit user spans, honor negations/exclusions, and flag conflicting evidence.',
  }),
  'enterprise-grid': Object.freeze({
    id: 'enterprise-grid',
    name: 'Enterprise Grid',
    shortName: 'Enterprise',
    role: 'Supply, Capacity & Finance',
    alwaysAvailable: false,
    framingCue: 'Model operating network throughput, overtime vs. added capacity, inventory buffers, and 30-day delivery SLAs.',
  }),
  'civic-grid': Object.freeze({
    id: 'civic-grid',
    name: 'Civic Grid',
    shortName: 'Civic',
    role: 'Infrastructure & Deadlines',
    alwaysAvailable: false,
    framingCue: 'Balance municipal maintenance budgets against strict public-service deadline compliance without cutting safety.',
  }),
  'warehouse-grid': Object.freeze({
    id: 'warehouse-grid',
    name: 'Warehouse Grid',
    shortName: 'Warehouse',
    role: 'Robotics & Spatial Routing',
    alwaysAvailable: false,
    framingCue: 'Coordinate multi-agent routing, aisle congestion, battery recharge windows, and collision-free dispatch.',
  }),
  'film-crew': Object.freeze({
    id: 'film-crew',
    name: 'Film Crew',
    shortName: 'Film Crew',
    role: 'Cinema Grid, Motion Bricks & Jolt',
    alwaysAvailable: false,
    framingCue: 'Direct cinematic camera beats, deterministic Motion Bricks particle systems, Jolt rigid-body physics, and lighting.',
  }),
  'crystal-hunt': Object.freeze({
    id: 'crystal-hunt',
    name: 'Crystal Hunt',
    shortName: 'Crystal Hunt',
    role: 'ZekNova Economy & Exploration',
    alwaysAvailable: false,
    framingCue: 'Craft emergent resource gathering, exploration hazards, risk-reward progression, and replayable victory loops.',
  }),
  'cyber-grid': Object.freeze({
    id: 'cyber-grid',
    name: 'Cyber Grid',
    shortName: 'Cyber Grid',
    role: 'Purple-Team Attack & Defense',
    alwaysAvailable: false,
    framingCue: 'Frame the chosen environment as an abstract Purple-Team attack-vs-defense graph (exposure, lateral pivots, segment isolation, deception honeypots, credential rotation, telemetry hunting; detached R0 simulation only).',
  }),
  'creator-studio': Object.freeze({
    id: 'creator-studio',
    name: 'Creator Studio',
    shortName: 'Creator',
    role: 'Data, Brand & Milo Studio',
    alwaysAvailable: false,
    framingCue: 'Keep data local-first, honor user brand tokens and accessibility modes, and explain changes in plain English.',
  }),
});

export const SPECIALIST_GRID_IDS = Object.freeze(Object.keys(SPECIALIST_GRIDS));

export const SYNERGY_COMBOS = Object.freeze([
  { id: 'fortress-supply', requires: ['cyber-grid', 'enterprise-grid'], title: 'Fortress Supply Chain', bonus: '+Resilience Shield · Protects 30-day supply throughput against lateral disruption' },
  { id: 'zero-trust-fleet', requires: ['cyber-grid', 'warehouse-grid'], title: 'Zero-Trust Fleet', bonus: '+Lateral Isolation · Segments autonomous robot dispatch from credential pivots' },
  { id: 'critical-infra', requires: ['cyber-grid', 'civic-grid'], title: 'Critical Infra Defense', bonus: '+SLA Hardening · Preserves municipal maintenance deadlines under attack' },
  { id: 'verified-threat-intel', requires: ['cyber-grid', 'aoe-grid'], title: 'Verified Threat Intel', bonus: '+Grounded Evidence · Eliminates false-positive alerts via span grounding' },
  { id: 'cinematic-adventure', requires: ['film-crew', 'crystal-hunt'], title: 'Cinematic Adventure', bonus: '+Motion & Jolt FX · Pairs procedural Motion Bricks with emergent exploration' },
  { id: 'secure-studio', requires: ['cyber-grid', 'creator-studio'], title: 'Local-First Vault Studio', bonus: '+Zero-Leakage Guard · Enforces offline data & brand invariance' },
]);

export function detectSynergies(activeSlots = []) {
  const set = new Set(normalizeSlotList(activeSlots));
  return SYNERGY_COMBOS.filter((c) => c.requires.every((id) => set.has(id)));
}

export function normalizeSlotList(slots = ['sentinel-grid']) {
  const list = Array.isArray(slots) ? slots : ['sentinel-grid'];
  const valid = [];
  for (const id of list) {
    if (SPECIALIST_GRIDS[id] && !valid.includes(id)) valid.push(id);
  }
  if (!valid.includes('sentinel-grid')) valid.unshift('sentinel-grid');
  return valid;
}

/**
 * Frames a user's prompt through their active specialist Grid loadout and chosen environment.
 * When `cyber-grid` is slotted, Cyber Grid explicitly frames the prompt inside the chosen
 * environment (e.g. Enterprise Grid, Warehouse Grid, Civic Grid, or custom 3D stage).
 */
export function framePromptWithSlots(prompt, { activeSlots = ['sentinel-grid'], environment = 'sentinel-studio', placement = null } = {}) {
  const cleanPrompt = String(prompt || '').trim();
  const slots = normalizeSlotList(activeSlots);
  const envLabel = SPECIALIST_GRIDS[environment]?.name || String(environment || 'Sentinel Studio');
  const hasCyber = slots.includes('cyber-grid');
  const synergies = detectSynergies(slots);

  if (slots.length === 1 && slots[0] === 'sentinel-grid') {
    return Object.freeze({
      originalPrompt: cleanPrompt,
      framedPrompt: cleanPrompt,
      activeSlots: slots,
      environment: envLabel,
      cyberFramed: false,
      synergies: [],
      placement: placement || { '1,1': 'sentinel-grid' },
      framingNotes: [],
      authority: Object.freeze({ tier: 'R0', canDispatch: false, canExecuteNetworkActions: false }),
    });
  }

  const framingNotes = slots
    .filter((id) => id !== 'sentinel-grid')
    .map((id) => `${SPECIALIST_GRIDS[id].name}: ${SPECIALIST_GRIDS[id].framingCue}`);

  const cyberDirective = hasCyber
    ? `[Cyber Grid · Environment: ${envLabel}${synergies.length ? ` · Synergies: ${synergies.map((s) => s.title).join(', ')}` : ''}] Frame this scenario as a detached Red-vs-Blue Purple-Team resilience simulation inside ${envLabel}: model exposed nodes, lateral-movement dependencies, segment isolation, deception honeypots, credential rotation, and telemetry visibility while protecting the primary objective.`
    : null;

  const framedPrompt = [
    cyberDirective,
    `User request (${envLabel}): ${cleanPrompt}`,
    `Active Specialist Loadout (${slots.map((id) => SPECIALIST_GRIDS[id].name).join(' + ')}): ${framingNotes.join(' ')}`,
  ].filter(Boolean).join('\n');

  return Object.freeze({
    originalPrompt: cleanPrompt,
    framedPrompt,
    activeSlots: slots,
    environment: envLabel,
    cyberFramed: hasCyber,
    synergies,
    placement: placement || { '1,1': 'sentinel-grid' },
    framingNotes,
    authority: Object.freeze({ tier: 'R0', canDispatch: false, canExecuteNetworkActions: false }),
  });
}

/**
 * Runs a live R0 advisory recommendation across the active specialist slots.
 * When `cyber-grid` is slotted, invokes live `recommendCyberTurn()` on Sentinel Grid v0.1.4.
 */
export function recommendWithGridSlots({ prompt, activeSlots = ['sentinel-grid'], environment = 'sentinel-studio', seed = 42 } = {}) {
  const framed = framePromptWithSlots(prompt, { activeSlots, environment });
  const slotVotes = [];

  for (const id of framed.activeSlots) {
    if (id === 'cyber-grid') {
      const simState = cyberPurpleTeamAdapter.initialState({ seed });
      const blue = recommendCyberTurn(simState, 'blue-defender');
      const red = recommendCyberTurn(simState, 'red-adversary');
      slotVotes.push({
        slotId: 'cyber-grid',
        name: 'Cyber Grid',
        blueRecommendation: blue.selectedAction,
        redThreatVector: red.selectedAction,
        sentinelVersion: blue.sentinelVersion,
        latencyMs: blue.latencyMs,
      });
    } else {
      slotVotes.push({
        slotId: id,
        name: SPECIALIST_GRIDS[id].name,
        role: SPECIALIST_GRIDS[id].role,
        framingCue: SPECIALIST_GRIDS[id].framingCue,
      });
    }
  }

  return Object.freeze({
    ...framed,
    slotVotes,
    sentinelVersion: SENTINEL_GRID_VERSION,
  });
}

export const gridSlotsAdapter = defineAdapter({
  manifest: () => ({
    contractVersion: CONTRACT_VERSION,
    gameId: 'sentinel-grid-slots',
    adapterId: 'sentinel-grid-slots-adapter',
    adapterVersion: GRID_SLOTS_VERSION,
    deterministic: true,
    observationSchemas: [{ schemaId: 'sentinel-grid-slots/observation', schemaVersion: 1, variableSize: false }],
    capabilities: { imperfectInformation: false, stochasticTransitions: false, simultaneousActions: false, variableObservationSize: false },
    authority: { tier: 'R0', executionInterface: false, canExecuteNetworkActions: false },
    metadata: { totalSpecialistSlots: SPECIALIST_GRID_IDS.length, slots: SPECIALIST_GRID_IDS, sentinelBackbone: SENTINEL_GRID_VERSION },
  }),
  initialState: ({ activeSlots = ['sentinel-grid', 'cyber-grid'], environment = 'enterprise-grid' } = {}) => ({
    activeSlots: normalizeSlotList(activeSlots),
    environment,
    selectedSlot: null,
  }),
  cloneState: (s) => structuredClone(s),
  observe: (s, obs) => {
    if (obs !== 'milo-slot-composer') throw new Error(`Unknown observer: ${obs}`);
    const features = SPECIALIST_GRID_IDS.map((id) => Number(s.activeSlots.includes(id)));
    return {
      contractVersion: CONTRACT_VERSION,
      gameId: 'sentinel-grid-slots',
      schemaId: 'sentinel-grid-slots/observation',
      schemaVersion: 1,
      observerId: obs,
      sequence: Number(s.selectedSlot !== null),
      features,
      featureShape: [features.length],
      metadata: { activeSlots: s.activeSlots, environment: s.environment },
    };
  },
  legalActions: (s, obs) => {
    if (obs !== 'milo-slot-composer') throw new Error(`Unknown observer: ${obs}`);
    if (s.selectedSlot !== null) return [];
    return SPECIALIST_GRID_IDS.map((id) => ({
      actionId: `sentinel-grid-slots/toggle/${id}`,
      actorId: obs,
      target: { kind: 'slot', id },
      parameters: {},
    }));
  },
  step: (s, action, { mode } = {}) => {
    if (mode !== 'detached-simulation') throw new Error('Requires detached-simulation mode');
    const slotId = action.actionId.split('/').pop();
    const nextSlots = s.activeSlots.includes(slotId) && slotId !== 'sentinel-grid'
      ? s.activeSlots.filter((x) => x !== slotId)
      : normalizeSlotList([...s.activeSlots, slotId]);
    return { state: { ...s, activeSlots: nextSlots, selectedSlot: slotId }, reward: 1, terminal: true, events: [], info: {} };
  },
  isTerminal: (s) => s.selectedSlot !== null,
  outcome: (s, obs) => {
    if (obs !== 'milo-slot-composer') throw new Error(`Unknown observer: ${obs}`);
    return { scalar: s.selectedSlot ? 1 : 0, terminal: s.selectedSlot !== null, vector: { activeCount: s.activeSlots.length }, metadata: {} };
  },
});
