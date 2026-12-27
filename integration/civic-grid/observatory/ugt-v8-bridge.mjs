/**
 * Sentinel Grid — Opt-In UGT v8 INT8 Bridge for Civic Grid Observatory (Strict R0)
 *
 * Wraps the frozen `universal_gt_v8_int8.json` (4L-128d, 2,012 KB, 100/100 Node 22 parity)
 * behind `createUniversalAdvisor` for opt-in comparison inside `integration/civic-grid/observatory/`
 * without modifying any locked adapter or existing `engine.mjs` tests.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUniversalAdvisor } from '../../../platform/game-agnostic/src/neural/universal-advisor.mjs';

const defaultV8Weights = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../notebooks/universal-graph-transformer-v8/universal_gt_v8_int8.json',
);

let cachedAdvisor = null;

export function getCivicUgtV8Advisor(weightsPath = defaultV8Weights) {
  if (!cachedAdvisor || weightsPath !== defaultV8Weights) {
    cachedAdvisor = createUniversalAdvisor(weightsPath);
  }
  return cachedAdvisor;
}

export function adviseCivicObservatoryWithUgtV8(obs, weightsPath = defaultV8Weights) {
  const advisor = getCivicUgtV8Advisor(weightsPath);
  const n = obs.conditions.length;
  const obsCond = obs.conditions.map((c) => Number(c));
  const isHub = (obs.hubs || []).length === n
    ? obs.hubs.map(Boolean)
    : Array.from({ length: n }, (_, i) => i < 4);
  const hpDue = (obs.deadlines || []).length === n
    ? obs.deadlines.map((d) => Number(d))
    : Array.from({ length: n }, () => 99);

  return advisor.adviseCivicGrid({
    obsCond,
    isHub,
    hpDue,
    day: Number(obs.day ?? 1),
    totalDays: Number(obs.totalDays ?? 30),
    budget: Number(obs.budget ?? 18),
    crewsPerDay: Number(obs.crewsPerDay ?? 3),
  });
}
