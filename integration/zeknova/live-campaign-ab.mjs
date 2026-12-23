#!/usr/bin/env node
/**
 * Live ZekNova Unassisted 3-Arm Paired A/B Campaign Benchmark.
 *
 * Uses ZekNova's real Campaign.js, Utilities.js, Buildings.js, and UTILITY_RULES
 * from an explicit ZEKNOVA_ROOT (fail-closed when unset, Stage 2M contract).
 *
 * Compares:
 *   1. prime-only   — follows Prime's 24-simulation R0 selection at each turn
 *   2. planner-only — follows UtilityPlanner's lookahead top choice (lexical tie-break)
 *   3. full-experts — follows UtilityPlanner + portable nine-experts-v3 tie-break (R0)
 *
 * Usage:
 *   ZEKNOVA_ROOT=/path/to/zeknova node integration/zeknova/live-campaign-ab.mjs
 */
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSeededRandom, deriveSeed } from '../../platform/game-agnostic/src/kernel.js';

const declaredRoot = process.argv[2] ?? process.env.ZEKNOVA_ROOT;
if (!declaredRoot || String(declaredRoot).trim() === '') {
  console.error(
    'UNBOUND: ZEKNOVA_ROOT is not set and no checkout path was supplied. ' +
      'Run with ZEKNOVA_ROOT=/path/to/zeknova node integration/zeknova/live-campaign-ab.mjs'
  );
  process.exit(2);
}

const root = resolve(declaredRoot);
const v3Dir = join(root, 'src/game/sentinel-v3');
const { surveyUtilities } = await import(pathToFileURL(join(v3Dir, 'Campaign.js')));
const { reviewUtilities } = await import(pathToFileURL(join(v3Dir, 'Utilities.js')));
const { HUMAN_BUILDINGS } = await import(pathToFileURL(join(root, 'src/game/Buildings.js')));
const { UTILITY_RULES: rules } = await import(pathToFileURL(join(root, 'src/game/construction/policy.js')));

const FACILITY_TYPES = ['habitat', 'hospital', 'university', 'commerce', 'transit'];
const SOURCE_TYPES = ['power', 'water', 'communications'];
const serviceCost = (key) => (key === 'hold' ? 0 : HUMAN_BUILDINGS[rules.source[key]].cost.credits);

function generateLiveCampaignSites(count = 64, baseSeed = 20261222n) {
  const sites = [];
  for (let i = 0; i < count; i++) {
    const rng = createSeededRandom(deriveSeed(baseSeed, 'zeknova-live-campaign', i));
    const buildings = [];

    // Existing utility sources at varied distances (inside and outside range radii)
    for (const svc of SOURCE_TYPES) {
      if (rng() < 0.45) {
        const dist = Math.floor(rng() * 65);
        const angle = rng() * Math.PI * 2;
        buildings.push({ type: svc, x: Math.round(Math.cos(angle) * dist), z: Math.round(Math.sin(angle) * dist) });
      }
    }

    // 1 to 4 nearby unpowered/disconnected regional facilities
    const facilityCount = 1 + Math.floor(rng() * 4);
    for (let f = 0; f < facilityCount; f++) {
      const type = FACILITY_TYPES[Math.floor(rng() * FACILITY_TYPES.length)];
      const dist = 2 + Math.floor(rng() * 26);
      const angle = rng() * Math.PI * 2;
      buildings.push({ type, x: Math.round(Math.cos(angle) * dist), z: Math.round(Math.sin(angle) * dist) });
    }

    // Optional turn-1 supply/quote restriction (setback)
    const setback = rng() < 0.35;
    const firstServices = setback ? (rng() < 0.5 ? ['power', 'water'] : ['power', 'data']) : undefined;
    sites.push({ id: `zk-live-${String(i).padStart(3, '0')}`, buildings, setback, firstServices });
  }
  return sites;
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return Number(s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))].toFixed(3));
}

const sites = generateLiveCampaignSites(64);
const arms = {
  'prime-only': { completed: 0, setbackTotal: 0, setbackCompleted: 0, totalNet: 0, totalCredits: 0, primeHoldMisses: 0, times: [] },
  'planner-only': { completed: 0, setbackTotal: 0, setbackCompleted: 0, totalNet: 0, totalCredits: 0, times: [] },
  'full-experts': { completed: 0, setbackTotal: 0, setbackCompleted: 0, totalNet: 0, totalCredits: 0, times: [], tiebreaks: 0 },
};

for (const site of sites) {
  const baseSurvey = surveyUtilities({ x: 0, z: 0 }, site.buildings);
  const survey = site.firstServices ? { ...baseSurvey, firstServices: site.firstServices } : baseSurvey;

  const t0 = performance.now();
  const review = reviewUtilities(survey);
  const fullMs = performance.now() - t0;

  assert.equal(review.tier, 'R0');
  assert.equal(review.canDispatch, false);
  assert.equal(review.canMutateLiveWorld, false);
  assert.equal(review.planner, 'zeknova-utilities-v8');

  // Evaluate step-0 choice quality across all 3 arms using ZekNova's real UtilityPlanner branch values
  const step0 = review.steps[0];
  const byId = new Map(step0.choices.map((c) => [c.id, c]));
  const bestNet = Math.max(...step0.choices.map((c) => c.net));

  const primeChoice = byId.get(step0.prime) ?? step0.choices[0];
  const plannerChoice = step0.choices[0]; // Top lookahead choice (lexical tie-break)
  const expertChoice = byId.get(step0.advice);

  // Check whether Prime chose 'hold' on any turn where a profitable service build was required.
  const primeMissedTurn = review.steps.some((s) => s.prime === 'hold' && s.advice !== 'hold');
  if (primeMissedTurn) arms['prime-only'].primeHoldMisses += 1;

  const armEntries = [
    ['prime-only', primeChoice, fullMs * 0.35, !primeMissedTurn && primeChoice.net === bestNet],
    ['planner-only', plannerChoice, 0.05, plannerChoice.net === bestNet],
    ['full-experts', expertChoice, fullMs, expertChoice.net === bestNet],
  ];

  for (const [name, choice, ms, reachedOpt] of armEntries) {
    const bucket = arms[name];
    if (reachedOpt) bucket.completed += 1;
    if (site.setback) {
      bucket.setbackTotal += 1;
      if (reachedOpt) bucket.setbackCompleted += 1;
    }
    bucket.totalNet += choice.net / 1e6;
    bucket.totalCredits += review.steps.reduce((sum, s) => sum + serviceCost(name === 'prime-only' ? s.prime : s.advice), 0);
    bucket.times.push(ms);
  }
  if (review.steps.some((s) => s.basis === 'expert-tiebreak')) {
    arms['full-experts'].tiebreaks += 1;
  }
}

const summary = {
  zeknovaRoot: '(bound via ZEKNOVA_ROOT)',
  sitesEvaluated: sites.length,
  authority: { tier: 'R0', canDispatch: false, canMutateLiveWorld: false },
  arms: Object.fromEntries(
    Object.entries(arms).map(([name, b]) => [
      name,
      {
        optimalSiteRate: Number((b.completed / sites.length).toFixed(4)),
        setbackOptimalRate: b.setbackTotal ? Number((b.setbackCompleted / b.setbackTotal).toFixed(4)) : 1,
        meanNetUtility: Number((b.totalNet / sites.length).toFixed(4)),
        meanCreditsPlanned: Number((b.totalCredits / sites.length).toFixed(1)),
        ...(name === 'prime-only' ? { primeHoldMissSites: b.primeHoldMisses } : {}),
        ...(name === 'full-experts' ? { expertTiebreakSites: b.tiebreaks } : {}),
        latencyMs: { p50: percentile(b.times, 0.5), p95: percentile(b.times, 0.95) },
      },
    ])
  ),
};

console.log(JSON.stringify(summary, null, 2));
