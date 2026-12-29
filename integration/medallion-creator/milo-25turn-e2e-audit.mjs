#!/usr/bin/env node
/**
 * Milo 25-Turn End-to-End Simulation & UI/UX Accessibility Pipeline Audit
 * ========================================================================
 * Runs Milo (powered by Sentinel Grid v0.1.4) end-to-end for 25 turns across
 * EVERY simulation in Sentinel Grid (12 simulations x 25 turns = 300 turns)
 * and audits the UI/UX & WCAG accessibility pipeline in `public/`.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

import { prepare, manifest } from './adapter.mjs';
import { planetTurn } from './planet.mjs';
import { landscape } from './world.mjs';
import { rank } from './next.mjs';

import { createAdapter as createCinema } from '../../platform/game-agnostic/production-adapters/cinema-grid/index.js';
import { createAdapter as createWarehouse } from '../../platform/game-agnostic/production-adapters/warehouse-robotics/index.js';
import { createAdapter as createCivic } from '../../platform/game-agnostic/production-adapters/civic-grid/index.js';
import { createAdapter as createAoe } from '../../platform/game-agnostic/production-adapters/aoe-evidence-review/index.js';
import { createAdapter as createRescue } from '../../platform/game-agnostic/production-adapters/reference-grid-rescue/index.js';
import { createAdapter as createToken } from '../../platform/game-agnostic/production-adapters/reference-token-race/index.js';
import { createAdapter as createArena } from '../../platform/game-agnostic/production-adapters/reference-production-arena/index.js';
import { createAdapter as createZeknova } from '../../platform/game-agnostic/production-adapters/zeknova-stage1az/index.js';

import { picassoGenerate, PICASSO_MODALITIES } from '../../platform/game-agnostic/src/adapters/moe-core-and-picasso/index.js';
import { narrateCinemaGridAsCeleste } from '../../platform/game-agnostic/src/adapters/medallion-agents/index.js';
import { counterDraw } from '../../platform/game-agnostic/src/adapters/cinema-grid-bridge/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(__dirname, 'public');
const TURNS = 25;

function auditUiUxAccessibility() {
  const html = readFileSync(path.join(PUB, 'index.html'), 'utf8');
  const css = readFileSync(path.join(PUB, 'canvas.css'), 'utf8');
  const js = readFileSync(path.join(PUB, 'app.js'), 'utf8');

  const checks = [
    ['skip-link-present', html.includes('class="skipLink" href="#query"')],
    ['skip-link-focus-css', css.includes('.skipLink:focus')],
    ['messages-aria-live', html.includes('id="messages"') && html.includes('aria-live="polite" aria-relevant="additions text"')],
    ['notice-aria-live', html.includes('id="notice" role="status" aria-live="polite"')],
    ['announcement-aria-live', html.includes('id="announcement" aria-live="polite" aria-atomic="true"')],
    ['scene-keyboard-accessible', html.includes('id="scene" role="img" tabindex="0" aria-label=')],
    ['speed-aria-label', html.includes('id="speed" type="button" aria-label="Simulation speed 1x"')],
    ['planet-controls-labeled', html.includes('id="speakEdit" type="button" aria-label=') && html.includes('id="leave" type="button" aria-label=')],
    ['focus-visible-all-controls', css.includes('html :is(button,a,input,textarea,select,summary,canvas,[tabindex]):focus-visible')],
    ['reduced-motion-css', css.includes('.lessMotion *')],
    ['high-contrast-css', css.includes('.contrast :is(')],
    ['larger-text-css', css.includes('.larger #messages article')],
    ['access-toggle-announcements', js.includes("accessLabels={contrast:'High contrast'")],
    ['sentinel-v014-parity-manifest', manifest.sentinelVersion === '0.1.4'],
    ['sentinel-v014-parity-app', js.includes("engine:'sentinel-grid-neural-v0.1.4'")],
  ];

  const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
  return { total: checks.length, passed: checks.length - failed.length, failed };
}

function runR0Adapter25Turns(name, adapter, observerId) {
  const t0 = performance.now();
  let state = adapter.initialState(42n);
  let episodes = 1;
  let totalReward = 0;
  let miloDecisions = 0;
  let r0Violations = 0;

  for (let turn = 0; turn < TURNS; turn++) {
    if (adapter.isTerminal(state)) {
      state = adapter.initialState(BigInt(42 + episodes));
      episodes += 1;
    }
    const activeObserver = state?.activePlayer ?? observerId;
    const obs = adapter.observe(state, activeObserver);
    const legal = adapter.legalActions(state, activeObserver);
    if (!legal.length) {
      state = adapter.initialState(BigInt(42 + episodes));
      episodes += 1;
      continue;
    }

    // Milo observes the live simulation state via Sentinel Grid v0.1.4 in strict R0 mode
    const milo = prepare({
      query: `[${name} turn ${turn + 1}/25] Observe state seq=${obs.sequence} (${legal.length} legal actions) and advise next creative/tactical step.`,
      voice: 'Concise, accessible, grounded.',
      history: [],
      samples: [],
    });
    if (milo.authority.tier !== 'R0' || milo.authority.canDispatch !== false || milo.sentinel.version !== '0.1.4') {
      r0Violations += 1;
    }
    miloDecisions += 1;

    // Pick legal action deterministically (using actionPriors if provided, else turn-indexed)
    let chosen = legal[0];
    if (typeof adapter.actionPriors === 'function') {
      const priors = adapter.actionPriors(state, activeObserver) || {};
      let bestP = -Infinity;
      for (const a of legal) {
        const p = priors[a.actionId] ?? 0;
        if (p > bestP) {
          bestP = p;
          chosen = a;
        }
      }
    } else {
      chosen = legal[turn % legal.length];
    }

    let drawIdx = 0;
    const res = adapter.step(state, chosen, {
      observerId: activeObserver,
      mode: 'detached-simulation',
      seed: BigInt(100 + turn),
      random: () => counterDraw(100 + turn, episodes, drawIdx++, 7),
    });
    state = res.state;
    totalReward += Number(res.reward || 0);
  }

  return {
    simulation: name,
    turns: TURNS,
    episodes,
    miloDecisions,
    r0Violations,
    totalReward: Number(totalReward.toFixed(3)),
    elapsedMs: Number((performance.now() - t0).toFixed(1)),
    pass: miloDecisions === TURNS && r0Violations === 0,
  };
}

function runMiloSocial25Turns() {
  const t0 = performance.now();
  const prompts = [
    'Hey Milo! Give me an accessible tour of Sentinel Grid.',
    'Write a launch post for my indie studio with alt-text tips.',
    'Make a 30 second UGC video script with captions.',
    'Help me reply to a follower asking about high contrast mode.',
    'write a post',
  ];
  let r0Violations = 0;
  let rankedOk = 0;
  for (let turn = 0; turn < TURNS; turn++) {
    const query = `${prompts[turn % prompts.length]} (turn ${turn + 1})`;
    const ctx = prepare({ query, voice: 'Warm, accessible, concise', history: [], samples: [] });
    if (ctx.sentinel.version !== '0.1.4' || ctx.authority.tier !== 'R0') r0Violations += 1;
    const r = rank(
      [
        { prompt: 'Add keyboard shortcut guide', why: 'Improves a11y', fit: 5, value: 5, effort: 1 },
        { prompt: 'Compare two opening hooks', why: 'Sharpens UX', fit: 4, value: 4, effort: 2 },
        { prompt: 'Shorten for screen readers', why: 'Clarity', fit: 5, value: 4, effort: 1 },
      ],
      query,
      ctx.messages[0].content,
    );
    if (r.engine === 'sentinel-grid-neural-v0.1.4') rankedOk += 1;
  }
  return {
    simulation: 'medallion-creator-social',
    turns: TURNS,
    miloDecisions: TURNS,
    rankedOk,
    r0Violations,
    elapsedMs: Number((performance.now() - t0).toFixed(1)),
    pass: r0Violations === 0 && rankedOk === TURNS,
  };
}

function runSolaraPlanet25Turns() {
  const t0 = performance.now();
  const edits = [
    'create a 3D planet',
    'add more trees to the planet',
    'make the weather rain',
    'add more houses and aliens',
    'set the time to sunset',
  ];
  let planet = null;
  let turnsOk = 0;
  for (let turn = 0; turn < TURNS; turn++) {
    const out = planetTurn({ query: edits[turn % edits.length], planet, history: [] });
    if (out && out.world) {
      planet = out.world;
      if (planet.engine === 'sentinel-grid-neural-v0.1.4') turnsOk += 1;
    }
  }
  return {
    simulation: 'solara-3d-planet',
    turns: TURNS,
    turnsOk,
    elapsedMs: Number((performance.now() - t0).toFixed(1)),
    pass: turnsOk === TURNS,
  };
}

function runLandscapeGame25Turns() {
  const t0 = performance.now();
  const prompts = [
    'generate a game in the browser',
    'build a playable 2D crystal rescue game',
    'create a new game landscape',
    'generate an arcade platformer game',
    'make a playable browser game level',
  ];
  let turnsOk = 0;
  for (let turn = 0; turn < TURNS; turn++) {
    const out = landscape({ query: `${prompts[turn % prompts.length]} #${turn + 1}`, history: [] });
    if (out && out.world && out.world.route >= 1) turnsOk += 1;
  }
  return {
    simulation: 'landscape-2d-game',
    turns: TURNS,
    turnsOk,
    elapsedMs: Number((performance.now() - t0).toFixed(1)),
    pass: turnsOk === TURNS,
  };
}

function runPicasso6Modalities25Turns() {
  const t0 = performance.now();
  let turnsOk = 0;
  for (let turn = 0; turn < TURNS; turn++) {
    const modality = PICASSO_MODALITIES[turn % PICASSO_MODALITIES.length];
    const out = picassoGenerate({ prompt: `Milo directed ${modality} turn ${turn + 1}`, modality, seed: 10 + turn });
    if (out.modality === modality && out.sentinelVersion === '0.1.4' && out.authority.tier === 'R0') {
      turnsOk += 1;
    }
  }
  const celeste = narrateCinemaGridAsCeleste({ seed: 42, scenario: 'standard' });
  return {
    simulation: 'picasso-6modalities-and-celeste',
    turns: TURNS,
    turnsOk,
    celesteObserverOk: celeste.sourceEngine === 'cinema-grid' && celeste.authority.tier === 'R0',
    elapsedMs: Number((performance.now() - t0).toFixed(1)),
    pass: turnsOk === TURNS && celeste.sourceEngine === 'cinema-grid',
  };
}

const a11y = auditUiUxAccessibility();
console.log('=== UI/UX & ACCESSIBILITY PIPELINE AUDIT ===');
console.log(JSON.stringify(a11y, null, 2));
assert.equal(a11y.failed.length, 0, `UI/UX & a11y checks failed: ${a11y.failed.join(', ')}`);

const runs = [
  runMiloSocial25Turns(),
  runSolaraPlanet25Turns(),
  runLandscapeGame25Turns(),
  runPicasso6Modalities25Turns(),
  runR0Adapter25Turns('cinema-grid', createCinema({ scenario: 'standard' }), 'celeste'),
  runR0Adapter25Turns('warehouse-robotics', createWarehouse({ nodeLimit: 20000 }), 'warehouse-planner'),
  runR0Adapter25Turns('civic-grid', createCivic({ facilityCount: 32 }), 'civic-planner'),
  runR0Adapter25Turns('aoe-evidence-review', createAoe({ maxGoals: 32, requireOfficialSource: true }), 'aoe-reviewer'),
  runR0Adapter25Turns('reference-grid-rescue', createRescue({ initialEnergy: 3, maxTurns: 5 }), 'controller'),
  runR0Adapter25Turns('reference-token-race', createToken({ targetScore: 10, purposeLabel: 'milo e2e' }), 'player-1'),
  runR0Adapter25Turns('reference-production-arena', createArena({ observationSize: 2048, legalActionCount: 96, maxTicks: 256, boardSize: 64 }), 'alpha-0'),
  runR0Adapter25Turns('zeknova-stage1az', createZeknova({ observationSize: 592, actionCount: 6, maxTick: 2048, stochasticAmplitude: 0.015, paritySimulations: 320 }), 'forest'),
];

const report = {
  sentinelVersion: '0.1.4',
  uiUxAccessibility: a11y,
  totalSimulations: runs.length,
  turnsPerSimulation: TURNS,
  totalTurnsExecuted: runs.reduce((a, r) => a + r.turns, 0),
  allPassed: runs.every((r) => r.pass),
  runs,
};

writeFileSync(path.join(__dirname, 'milo-25turn-e2e-report.json'), JSON.stringify(report, null, 2));
console.log('=== MILO 25-TURN E2E REPORT (12 SIMULATIONS x 25 TURNS = 300 TURNS) ===');
for (const r of runs) {
  console.log(`  [${r.pass ? 'PASS' : 'FAIL'}] ${r.simulation.padEnd(32)} | ${r.turns} turns | ${r.elapsedMs}ms`);
}
assert.equal(report.allPassed, true, 'One or more 25-turn Milo simulations failed');
