import test from 'node:test';
import assert from 'node:assert/strict';
import { runPairedAB } from './paired-ab.mjs';

test('unassisted ZekNova paired A/B harness is deterministic and preserves R0 across all three arms', () => {
  const runA = runPairedAB({ count: 32, baseSeed: 20261220n });
  const runB = runPairedAB({ count: 32, baseSeed: 20261220n });

  assert.equal(runA.scenarioCount, 32);
  for (const arm of ['prime-only', 'planner-only', 'full-experts']) {
    assert.equal(runA.arms[arm].completionRate, runB.arms[arm].completionRate);
    assert.equal(runA.arms[arm].meanNetUtility, runB.arms[arm].meanNetUtility);
    assert.equal(runA.arms[arm].meanResourceSpent, runB.arms[arm].meanResourceSpent);
    assert.equal(runA.arms[arm].setbackRecoveryRate, runB.arms[arm].setbackRecoveryRate);
  }

  // Lookahead + expert tie-break must never score worse on mean utility than Prime-only.
  assert.ok(
    runA.arms['full-experts'].meanNetUtility >= runA.arms['prime-only'].meanNetUtility,
    'full-experts should meet or beat prime-only mean net utility'
  );
  assert.ok(
    runA.arms['full-experts'].meanNetUtility >= runA.arms['planner-only'].meanNetUtility,
    'full-experts should never lose terminal utility versus planner-only'
  );
});
