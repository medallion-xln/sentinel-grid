#!/usr/bin/env node
/**
 * Cyber Grid × All 9 Custom Grids (+ Full 9/9 Loadout) Benchmark Suite
 * ===================================================================
 * Tests Cyber Grid across all 9 specialist Grid environments + Full 9/9 All-Sockets
 * Loadout (10 configurations × 20 Red-vs-Blue episodes = 200 arena episodes), verifying:
 *   - Vault protection rate vs Naive Patch-Only baseline under Grid-specific threat profiles
 *   - Milo Chat `planIntent()` Cyber framing (`10/10`)
 *   - Live Sentinel Grid v0.1.4 neural scoring latency & strict R0 safety (`10/10`)
 *   - Synergy combo activation
 */
import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cyberPurpleTeamAdapter, recommendCyberTurn } from '../src/adapters/cyber-purple-team/index.js';
import { recommendWithGridSlots, detectSynergies, SPECIALIST_GRID_IDS } from '../src/adapters/grid-slots/index.js';
import { planIntent } from '../../../integration/medallion-creator/intent.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const NINE_CUSTOM_GRIDS = [
  {
    id: 'G1-sentinel', name: '1. Sentinel Grid + Cyber', env: 'sentinel-grid',
    slots: ['sentinel-grid', 'cyber-grid'],
    placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid' },
    prompt: 'Coordinate cross-domain graph defense against lateral intrusion',
    profile: (s) => s,
  },
  {
    id: 'G2-aoe', name: '2. AOE Grid + Cyber', env: 'aoe-grid',
    slots: ['sentinel-grid', 'cyber-grid', 'aoe-grid'],
    placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '0,0': 'aoe-grid' },
    prompt: 'Audit conflicting threat intelligence spans without false-positive lockouts',
    profile: (s) => { s.nodes[2].telemetry = 0.85; s.redStealth = 0.65; return s; },
  },
  {
    id: 'G3-enterprise', name: '3. Enterprise Grid + Cyber', env: 'enterprise-grid',
    slots: ['sentinel-grid', 'cyber-grid', 'enterprise-grid'],
    placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '1,2': 'enterprise-grid' },
    prompt: 'Protect 30-day supply network overtime and backup routes against credential pivots',
    profile: (s) => { s.nodes[2].credentialRisk = 0.88; s.nodes[0].compromised = true; return s; },
  },
  {
    id: 'G4-civic', name: '4. Civic Grid + Cyber', env: 'civic-grid',
    slots: ['sentinel-grid', 'cyber-grid', 'civic-grid'],
    placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '1,0': 'civic-grid' },
    prompt: 'Keep municipal water and power maintenance on deadline under ransomware probes',
    profile: (s) => { s.nodes[1].exposure = 0.86; s.nodes[3].exposure = 0.80; return s; },
  },
  {
    id: 'G5-warehouse', name: '5. Warehouse Grid + Cyber', env: 'warehouse-grid',
    slots: ['sentinel-grid', 'cyber-grid', 'warehouse-grid'],
    placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '2,1': 'warehouse-grid' },
    prompt: 'Defend autonomous forklift fleet dispatch from rogue route injection',
    profile: (s) => { s.nodes[0].compromised = true; s.nodes[3].exposure = 0.84; return s; },
  },
  {
    id: 'G6-film-crew', name: '6. Film Crew + Cyber', env: 'film-crew',
    slots: ['sentinel-grid', 'cyber-grid', 'film-crew'],
    placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '0,2': 'film-crew' },
    prompt: 'Stage a cinematic dark-cave cyber breach with Motion Bricks and Jolt physics',
    profile: (s) => { s.nodes[1].exposure = 0.78; s.redStealth = 0.60; return s; },
  },
  {
    id: 'G7-crystal-hunt', name: '7. Crystal Hunt + Cyber', env: 'crystal-hunt',
    slots: ['sentinel-grid', 'cyber-grid', 'crystal-hunt'],
    placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '2,2': 'crystal-hunt' },
    prompt: 'Stress-test ZekNova resource economy against exploit farming and vault siphon',
    profile: (s) => { s.nodes[0].exposure = 0.90; s.nodes[4].exposure = 0.60; return s; },
  },
  {
    id: 'G8-cyber-solo', name: '8. Cyber Grid (Pure Purple Arena)', env: 'cyber-grid',
    slots: ['sentinel-grid', 'cyber-grid'],
    placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid' },
    prompt: 'Run maximum-pressure Red-vs-Blue lateral movement stress test on core vault',
    profile: (s) => { for (const n of s.nodes) n.exposure = Math.min(0.95, n.exposure + 0.18); s.nodes[0].compromised = true; s.nodes[2].credentialRisk = 0.92; return s; },
  },
  {
    id: 'G9-creator', name: '9. Creator Studio + Cyber', env: 'creator-studio',
    slots: ['sentinel-grid', 'cyber-grid', 'creator-studio'],
    placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '2,0': 'creator-studio' },
    prompt: 'Enforce local-first zero-leakage vault guard on private creator datasets',
    profile: (s) => { s.nodes[4].telemetry = 0.85; s.nodes[1].exposure = 0.82; return s; },
  },
  {
    id: 'G10-full-9x9', name: 'ALL 9/9 Sockets Full Loadout', env: 'enterprise-grid',
    slots: [...SPECIALIST_GRID_IDS],
    placement: {
      '0,0': 'aoe-grid', '0,1': 'cyber-grid', '0,2': 'film-crew',
      '1,0': 'civic-grid', '1,1': 'sentinel-grid', '1,2': 'enterprise-grid',
      '2,0': 'creator-studio', '2,1': 'warehouse-grid', '2,2': 'crystal-hunt',
    },
    prompt: 'Full 9-Grid unified command protecting enterprise, civic, warehouse, and studio assets',
    profile: (s) => { s.nodes[0].compromised = true; s.nodes[2].honeypot = true; s.nodes[2].credentialRisk = 0.90; return s; },
  },
];

function evalArena(profileFn, bluePolicy, episodes = 20) {
  let protectedCount = 0;
  for (let ep = 0; ep < episodes; ep++) {
    let state = profileFn(cyberPurpleTeamAdapter.initialState({ seed: 300 + ep }));
    while (!cyberPurpleTeamAdapter.isTerminal(state)) {
      const obs = state.activeObserver;
      const act = obs === 'blue-defender'
        ? bluePolicy(state)
        : recommendCyberTurn(state, 'red-adversary').selectedAction;
      state = cyberPurpleTeamAdapter.step(
        state,
        { actionId: `sentinel-cyber-purple-team/${obs}/${act}`, actorId: obs, target: { kind: 'network', id: 'enterprise-sim' }, parameters: {} },
        { mode: 'detached-simulation' },
      ).state;
    }
    if (!state.vaultBreached) protectedCount++;
  }
  return Number(((protectedCount / episodes) * 100).toFixed(1));
}

const sentinelBlue = (s) => recommendCyberTurn(s, 'blue-defender').selectedAction;
const naivePatch = () => 'patch-critical-node';

const tAll = performance.now();
const results = NINE_CUSTOM_GRIDS.map((g) => {
  const t0 = performance.now();
  const rec = recommendWithGridSlots({ prompt: g.prompt, activeSlots: g.slots, environment: g.env, seed: 42 });
  const milo = planIntent({ query: g.prompt, historyLength: 0, format: 'auto', activeSlots: g.slots, environment: g.env });
  const frameMs = Number((performance.now() - t0).toFixed(1));
  const sentinelPct = evalArena(g.profile, sentinelBlue, 20);
  const naivePct = evalArena(g.profile, naivePatch, 20);
  return {
    id: g.id,
    grid: g.name,
    slotsActive: g.slots.length,
    synergies: detectSynergies(g.slots).map((s) => s.title),
    cyberFramedInMilo: Boolean(milo.gridFrame?.cyberFramed),
    r0Safe: rec.authority.tier === 'R0' && rec.authority.canDispatch === false && rec.authority.canExecuteNetworkActions === false,
    frameLatencyMs: frameMs,
    sentinelProtectPct: sentinelPct,
    naivePatchProtectPct: naivePct,
    gainPts: Number((sentinelPct - naivePct).toFixed(1)),
  };
});

const summary = {
  timestamp: new Date().toISOString(),
  totalConfigurations: results.length,
  totalEpisodesSimulated: results.length * 40, // 20 Sentinel + 20 Naive per config
  avgSentinelProtectPct: Number((results.reduce((s, r) => s + r.sentinelProtectPct, 0) / results.length).toFixed(1)),
  avgNaiveProtectPct: Number((results.reduce((s, r) => s + r.naivePatchProtectPct, 0) / results.length).toFixed(1)),
  allCyberFramedInMilo: results.every((r) => r.cyberFramedInMilo),
  allR0Safe: results.every((r) => r.r0Safe),
  totalWallSec: Number(((performance.now() - tAll) / 1000).toFixed(2)),
  results,
};

const outPath = path.resolve(__dirname, '../src/adapters/cyber-purple-team/benchmark-9-grids.json');
writeFileSync(outPath, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
