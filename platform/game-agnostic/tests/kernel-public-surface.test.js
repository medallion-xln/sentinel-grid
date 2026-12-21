import test from 'node:test';
import assert from 'node:assert/strict';
import * as kernel from '../src/kernel.js';

test('stable kernel entrypoint exposes core R0 primitives', () => {
  const required = [
    'AuthorityTier',
    'defaultAuthorityPolicy',
    'assertEvaluationOnly',
    'denyExecution',
    'defineAdapter',
    'recommend',
    'replayRecommendation',
    'runAdapterConformance',
    'sha256',
    'stableStringify',
    'compareCodeUnits',
    'evaluateOracle',
    'evaluateNexus',
  ];
  for (const name of required) {
    assert.ok(name in kernel, `missing expected stable export: ${name}`);
  }
});

test('stable kernel entrypoint does not leak stage-numbered certification exports', () => {
  const leaked = Object.keys(kernel).filter((name) => /stage\d/i.test(name));
  assert.deepEqual(leaked, []);
});
