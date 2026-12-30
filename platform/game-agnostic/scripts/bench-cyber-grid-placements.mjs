#!/usr/bin/env node
/**
 * Cyber Grid Custom-Placement Cross-Domain Benchmark Suite
 * ========================================================
 * Evaluates Cyber Grid + Sentinel Grid v0.1.4 across:
 *   1. 30-Episode Purple-Team Cyber Arena under 3 custom placements:
 *      - Standard Placement
 *      - Custom Hardened Placement (pre-socketed Deception Honeypot + Elevated Telemetry)
 *      - High-Exposure Stress Placement (unpatched perimeter + high credential risk)
 *   2. All 6 Cross-Domain Synergy Placements (Enterprise, Warehouse, Civic, AOE, Film Crew, Crystal Hunt)
 *      measuring framing latency, live Sentinel Grid v0.1.4 neural scoring latency, R0 compliance,
 *      synergy activation, and Jolt / Motion Bricks / Experience-Intent integration parity.
 */
import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cyberPurpleTeamAdapter, recommendCyberTurn } from '../src/adapters/cyber-purple-team/index.js';
import { recommendWithGridSlots, detectSynergies } from '../src/adapters/grid-slots/index.js';
import { runAdapterConformance } from '../src/lab/conformance.js';
import { planIntent } from '../../../integration/medallion-creator/intent.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function runCyberArena(modeName, bluePolicy, episodes = 30, stateModifier = null) {
  let vaultProtected = 0, contained = 0, totalTurns = 0, totalDetections = 0;
  const t0 = performance.now();
  for (let ep = 0; ep < episodes; ep++) {
    let state = cyberPurpleTeamAdapter.initialState({ seed: 200 + ep });
    if (stateModifier) state = stateModifier(state);
    while (!cyberPurpleTeamAdapter.isTerminal(state)) {
      const obs = state.activeObserver;
      const actionName = obs === 'blue-defender'
        ? bluePolicy(state)
        : recommendCyberTurn(state, 'red-adversary').selectedAction;
      const res = cyberPurpleTeamAdapter.step(
        state,
        { actionId: `sentinel-cyber-purple-team/${obs}/${actionName}`, actorId: obs, target: { kind: 'network', id: 'enterprise-sim' }, parameters: {} },
        { mode: 'detached-simulation' },
      );
      state = res.state;
    }
    if (!state.vaultBreached) vaultProtected++;
    if (state.redContained) contained++;
    totalTurns += state.turn;
    totalDetections += state.redDetectedCount;
  }
  return {
    placement: modeName,
    episodes,
    vaultProtected,
    protectRatePct: Number(((vaultProtected / episodes) * 100).toFixed(1)),
    containmentCount: contained,
    avgTurns: Number((totalTurns / episodes).toFixed(2)),
    totalDetections,
    wallMs: Number((performance.now() - t0).toFixed(1)),
  };
}

const sentinelBlue = (s) => recommendCyberTurn(s, 'blue-defender').selectedAction;
const naivePatch = () => 'patch-critical-node';

const arenaBenchmarks = [
  runCyberArena('Standard Topology · Sentinel Grid v0.1.4', sentinelBlue, 30),
  runCyberArena('Standard Topology · Naive Patch-Only Baseline', naivePatch, 30),
  runCyberArena('Custom Hardened Placement (Cyber+AOE Honeypot) · Sentinel', sentinelBlue, 30, (s) => {
    s.nodes[2].honeypot = true;
    s.nodes[2].telemetry = 0.88;
    s.nodes[4].telemetry = 0.90;
    return s;
  }),
  runCyberArena('High-Exposure Stress Placement · Sentinel Grid v0.1.4', sentinelBlue, 30, (s) => {
    for (const n of s.nodes) n.exposure = Math.min(0.95, n.exposure + 0.2);
    s.nodes[0].compromised = true;
    s.nodes[2].credentialRisk = 0.92;
    return s;
  }),
  runCyberArena('High-Exposure Stress Placement · Naive Patch-Only', naivePatch, 30, (s) => {
    for (const n of s.nodes) n.exposure = Math.min(0.95, n.exposure + 0.2);
    s.nodes[0].compromised = true;
    s.nodes[2].credentialRisk = 0.92;
    return s;
  }),
];

// Cross-domain custom placement loadouts (all 6 core environments + Cyber Grid!)
const CROSS_DOMAIN_LOADOUTS = [
  { name: 'Enterprise + Cyber', environment: 'enterprise-grid', activeSlots: ['sentinel-grid', 'cyber-grid', 'enterprise-grid'], placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '1,2': 'enterprise-grid' }, prompt: 'Protect 30-day supply network overtime and backup routes against lateral credential disruption' },
  { name: 'Warehouse + Cyber', environment: 'warehouse-grid', activeSlots: ['sentinel-grid', 'cyber-grid', 'warehouse-grid'], placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '2,1': 'warehouse-grid' }, prompt: 'Defend autonomous forklift fleet dispatch from rogue route injection' },
  { name: 'Civic + Cyber', environment: 'civic-grid', activeSlots: ['sentinel-grid', 'cyber-grid', 'civic-grid'], placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '1,0': 'civic-grid' }, prompt: 'Keep municipal water and grid maintenance on deadline during a ransomware probe' },
  { name: 'AOE + Cyber', environment: 'aoe-grid', activeSlots: ['sentinel-grid', 'cyber-grid', 'aoe-grid'], placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '0,0': 'aoe-grid' }, prompt: 'Audit conflicting threat intelligence spans without false-positive lockouts' },
  { name: 'Film Crew + Cyber', environment: 'film-crew', activeSlots: ['sentinel-grid', 'cyber-grid', 'film-crew'], placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '0,2': 'film-crew' }, prompt: 'Stage a dark-cave cyber breach visualization with Motion Bricks and Jolt physics' },
  { name: 'Crystal Hunt + Cyber', environment: 'crystal-hunt', activeSlots: ['sentinel-grid', 'cyber-grid', 'crystal-hunt'], placement: { '1,1': 'sentinel-grid', '0,1': 'cyber-grid', '2,2': 'crystal-hunt' }, prompt: 'Stress-test ZekNova resource economy against exploit farming' },
];

const crossDomainResults = CROSS_DOMAIN_LOADOUTS.map((cfg) => {
  const t0 = performance.now();
  const rec = recommendWithGridSlots({ prompt: cfg.prompt, activeSlots: cfg.activeSlots, environment: cfg.environment, seed: 42 });
  const milo = planIntent({ query: cfg.prompt, historyLength: 0, format: 'auto', activeSlots: cfg.activeSlots, environment: cfg.environment });
  const ms = Number((performance.now() - t0).toFixed(2));
  const cyberVote = rec.slotVotes.find((v) => v.slotId === 'cyber-grid');
  return {
    loadout: cfg.name,
    environment: rec.environment,
    synergiesUnlocked: detectSynergies(cfg.activeSlots).map((s) => s.title),
    cyberFramedInMilo: Boolean(milo.gridFrame?.cyberFramed),
    blueAction: cyberVote?.blueRecommendation,
    redThreat: cyberVote?.redThreatVector,
    r0Safe: rec.authority.tier === 'R0' && rec.authority.canDispatch === false && rec.authority.canExecuteNetworkActions === false,
    latencyMs: ms,
  };
});

const blueConf = runAdapterConformance(cyberPurpleTeamAdapter, { observerId: 'blue-defender', seed: 42, maxSteps: 6 });
const redConf = runAdapterConformance(cyberPurpleTeamAdapter, { observerId: 'red-adversary', seed: 42, maxSteps: 6 });

const report = {
  timestamp: new Date().toISOString(),
  conformance: { blueDefenderPass: blueConf.pass, redAdversaryPass: redConf.pass },
  arenaBenchmarks,
  crossDomainResults,
};

const outPath = path.resolve(__dirname, '../src/adapters/cyber-purple-team/benchmark-results.json');
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
