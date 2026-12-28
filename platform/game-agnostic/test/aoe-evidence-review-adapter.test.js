import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAdapterConformance } from '../src/lab/conformance.js';
import {
  aoeEvidenceReviewAdapter,
  AOE_OBSERVER_ID,
  AOE_ADAPTER_VERSION,
  AOE_KERNEL_VERSION,
  withAoeEvidenceReview,
  conditionCovered,
  compareLimit,
} from '../src/adapters/aoe-evidence-review/index.js';

test('AOE Evidence Review v2.3.0 / v0.9.0 adapter conforms strictly to Sentinel Grid R0 SDK', () => {
  const report = runAdapterConformance(aoeEvidenceReviewAdapter, { observerId: AOE_OBSERVER_ID });
  assert.deepEqual(report.checks.filter((c) => !c.pass), []);
  assert.equal(report.pass, true);
  assert.equal(aoeEvidenceReviewAdapter.manifest().adapterVersion, AOE_ADAPTER_VERSION);
  assert.equal(AOE_KERNEL_VERSION, '0.9.0');
  assert.equal(aoeEvidenceReviewAdapter.manifest().authority.tier, 'R0');
  assert.equal(aoeEvidenceReviewAdapter.manifest().authority.executionInterface, false);
});

test('AOE shadow triage is reproducible, preserves AOE decisions, and never leaks raw quotes/URLs', () => {
  const citation = { url: 'https://example.test/official', quote: 'sample evidence quote' };
  const cases = [
    ['missing', null, 'request-evidence'],
    ['unresolved', { verdict: 'unknown', valid: true }, 'review-evidence'],
    ['uncited', { verdict: 'supported', valid: true }, 'review-evidence'],
    ['invalid', { verdict: 'supported', valid: false, ...citation }, 'review-evidence'],
    ['supported', { verdict: 'supported', valid: true, ...citation }, 'review-evidence'],
    ['contradicted', { verdict: 'contradicted', valid: true, ...citation }, 'review-evidence'],
  ];
  const result = {
    goals: cases.map(([id]) => ({ id })),
    decisions: cases.filter(([, decision]) => decision).map(([id, decision]) => ({ id, ...decision })),
  };
  const baseline = structuredClone(result);
  const { sentinelGrid, ...aoe } = withAoeEvidenceReview(result);

  assert.deepEqual(aoe, baseline);
  assert.deepEqual(result, baseline);
  assert.deepEqual(sentinelGrid, withAoeEvidenceReview(result).sentinelGrid);
  assert.ok(!JSON.stringify(sentinelGrid).includes(citation.quote));
  assert.ok(!JSON.stringify(sentinelGrid).includes(citation.url));
  assert.deepEqual(
    sentinelGrid.recommendations.map((packet) => [
      packet.selected.action.target.id,
      packet.selected.action.actionId,
      packet.authority.tier,
      packet.authority.canDispatch,
      packet.authority.canMutateLiveWorld,
    ]),
    cases.map(([id, , action]) => [id, `aoe-evidence-review/${action}`, 'R0', false, false]),
  );
});

test('Oracle longitudinal coverage decline and Nexus missing dependency escalate cited to unresolved', () => {
  const criterion = 'Find solar panel installation services';
  const quote = 'Solar panel installation';
  const decision = { id: 'a', valid: true, verdict: 'supported', url: 'latest', quote };
  const assess = (rows, must = []) => {
    const sources = rows.map(([date, text, source = 'official']) => ({
      source,
      date,
      passages: [{ text }],
      url: date === '2026-01-03' ? 'latest' : date,
    }));
    const goal = { id: 'a', criterion, sources, must };
    return withAoeEvidenceReview({ goals: [goal], decisions: [decision] }).sentinelGrid.findings[0];
  };
  const latest = ['2026-01-03', quote];
  const middle = ['2026-01-02', 'Solar panel installation services'];
  const earlier = ['2026-01-01', 'Solar panel installation services'];

  const sparse = assess([latest, earlier, earlier, [...middle, 'third-party']]);
  assert.equal(sparse.experts.oracle.frames, 2);
  assert.equal(sparse.evidence, 'cited');

  const decline = assess([latest, middle, earlier]);
  assert.equal(decline.experts.oracle.sufficient, true);
  assert.equal(decline.evidence, 'unresolved');
  assert.equal(decline.reason, 'declining-goal-coverage');

  const missingDep = assess([latest], ['installation']);
  assert.equal(missingDep.evidence, 'unresolved');
  assert.equal(missingDep.reason, 'missing-dependency');
});

test('Evidence verifier enforces numeric limits and clause-bound modifiers', () => {
  assert.equal(compareLimit('Find a van rental under €70 per day', 'Vans start at €95 per day.'), 'contradicted');
  assert.equal(compareLimit('Find a van rental under €70 per day', 'Vans start at €55 per day.'), 'supported');
  assert.equal(conditionCovered('accessible woodshop', 'Our woodshop has evening classes. Parking is accessible.'), false);
  assert.equal(conditionCovered('accessible woodshop', 'Our accessible woodshop offers evening classes.'), true);
});
