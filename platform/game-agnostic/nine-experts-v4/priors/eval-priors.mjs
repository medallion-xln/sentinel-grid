#!/usr/bin/env node
/**
 * Evaluates distilled PyTorch action priors (temperature-smoothed & uniform-blended)
 * vs uniform priors on sealed unseen worlds under the fixed 24-simulation R0 budget.
 */
import { readFileSync } from 'node:fs';
import { adapter, observerId, project } from '../../end-to-end-v1/environment.mjs';
import { options } from '../../end-to-end-v1/episode.mjs';
import { returns } from '../../end-to-end-v1/metrics.mjs';
import { balanced } from '../../nine-experts-v2/populations.mjs';
import { recommend as primeRecommend } from '../../src/kernel.js';
import { computeActionPriors } from './features.mjs';

const arg = (name, fallback) => {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
};

const weightsPath = arg('weights', '');
if (!weightsPath) {
  console.error('Usage: node eval-priors.mjs --weights=<path.json> [--seed-base=16000000] [--per-group=2] [--alpha=0.3] [--temperature=2.0]');
  process.exit(2);
}

const rawBytes = readFileSync(weightsPath);
const weights = JSON.parse(rawBytes.toString('utf8'));
const seedBase = Number(arg('seed-base', '16000000'));
const perGroup = Number(arg('per-group', '2'));
const alpha = Number(arg('alpha', '0.3'));
const temperature = Number(arg('temperature', '2.0'));

function runPrime(f, useLearnedPriors) {
  let state = structuredClone(f.initial);
  let incompleteTurns = 0;
  while (!adapter.isTerminal(state)) {
    const opts = options(state, f.variant);
    const view = project(state);
    const actionPriors = useLearnedPriors
      ? computeActionPriors(view, weights, { turn: state.turn, alpha, temperature })
      : null;
    const rec = primeRecommend({
      adapter,
      state,
      observerId,
      simulations: 24,
      seed: opts.seed,
      verifyMutations: false,
      actionPriors,
    });
    if (rec.ranking.some((r) => r.visits === 0)) incompleteTurns++;
    const chosen = adapter.legalActions(state, observerId).find((a) => a.actionId === rec.selected.action.actionId);
    state = adapter.step(state, chosen, { observerId }).state;
  }
  return { total: adapter.outcome(state).vector.netUtility, incompleteTurns };
}

const pop = [...balanced(seedBase, perGroup)];
let uOpt = 0, lOpt = 0, uRegret = 0, lRegret = 0, uInc = 0, lInc = 0, better = 0, worse = 0;
for (const f of pop) {
  const best = Math.max(...returns(f.initial).values());
  const u = runPrime(f, false);
  const l = runPrime(f, true);
  if (u.total === best) uOpt++;
  if (l.total === best) lOpt++;
  uRegret += (best - u.total) / 1e6;
  lRegret += (best - l.total) / 1e6;
  uInc += u.incompleteTurns;
  lInc += l.incompleteTurns;
  if (l.total > u.total) better++;
  if (l.total < u.total) worse++;
}

console.log(
  JSON.stringify(
    {
      worlds: pop.length,
      seedBase,
      alpha,
      temperature,
      weightsBytes: rawBytes.length,
      uniform: {
        optimal: uOpt,
        optimalRate: Number((uOpt / pop.length).toFixed(4)),
        meanRegret: Number((uRegret / pop.length).toFixed(6)),
        incompleteTurns: uInc,
      },
      learnedPriors: {
        optimal: lOpt,
        optimalRate: Number((lOpt / pop.length).toFixed(4)),
        meanRegret: Number((lRegret / pop.length).toFixed(6)),
        incompleteTurns: lInc,
      },
      learnedVsUniform: { better, tied: pop.length - better - worse, worse },
    },
    null,
    2
  )
);
