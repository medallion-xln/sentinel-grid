import { recommend } from '../src/kernel.js';
import { referenceRescueAdapter } from '../src/adapters/reference-rescue/index.js';

const adapter = referenceRescueAdapter;
const state = adapter.initialState(101n);
const simulations = 128;
const iterations = 40;

// Warm up
recommend({ adapter, state, observerId: 'controller', simulations, seed: 1n, verifyMutations: true });
recommend({ adapter, state, observerId: 'controller', simulations, seed: 1n, verifyMutations: false });

function measure(verifyMutations) {
  const start = performance.now();
  let lastHash = '';
  for (let i = 0; i < iterations; i++) {
    const rec = recommend({
      adapter,
      state,
      observerId: 'controller',
      simulations,
      seed: BigInt(i + 1),
      verifyMutations,
    });
    lastHash = rec.recommendationHash;
  }
  const elapsedMs = performance.now() - start;
  return { totalMs: Number(elapsedMs.toFixed(2)), perCallMs: Number((elapsedMs / iterations).toFixed(3)), lastHash };
}

const strict = measure(true);
const fast = measure(false);
const speedup = Number((strict.totalMs / fast.totalMs).toFixed(2));
console.log(JSON.stringify({ simulations, iterations, strict, fast, speedupX: speedup, hashMatch: strict.lastHash === fast.lastHash }, null, 2));
