import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMixture } from '@sentinel-grid/kernel/experimental-mixture';
import { buildStage2L12World } from '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js';
import { createExpertReview } from './index.mjs';

const model = JSON.parse(readFileSync(new URL('../artifacts/mixture-v1/model.json', import.meta.url)));
const reference = createMixture(model);
function fixture(n = 1) {
  const { world: { entities, relations }, legalActions } = buildStage2L12World('DISCOVERY', n);
  return { world: { entities, relations }, legalActions, primeActionId: legalActions[0].actionId,
    sequence: n, observationId: 'dev-' + n };
}

test('public decisions stay identical across 32 development worlds', () => {
  const session = createExpertReview(model);
  for (let n = 1; n <= 32; n++) {
    const input = fixture(n);
    const original = structuredClone(input);
    const { decision, review, picassoSvg } = session.comparePublic(input);
    assert.deepEqual(input, original);
    assert.deepEqual(decision, reference.comparePublic(input));
    assert.deepEqual(review.forge, { replayExact: true, reversedProposalStable: true,
      reversedScoresExact: true, primeRetained: true });
    assert.ok(Object.isFrozen(review.archimedes.rows));
    assert.equal(review.archimedes.ablations.length, 5);
    for (const { omitted, proposalChanged } of review.archimedes.ablations) {
      const probe = reference.comparePublic({ ...input, omit: [omitted] });
      assert.equal(proposalChanged, probe.proposedActionId !== decision.proposedActionId);
    }
    assert.equal(picassoSvg, createExpertReview(model).comparePublic(input).picassoSvg);
  }
});

test('Alexandria retains earlier exact matches only within a session', () => {
  const session = createExpertReview(model);
  const input = fixture();
  const first = session.comparePublic(input);
  assert.equal(session.comparePublic(input).review.alexandria.matches, 0);
  assert.equal(session.comparePublic(fixture(2)).review.alexandria.matches, 0);
  const next = { ...input, sequence: 3 };
  const { alexandria } = session.comparePublic(next).review;
  assert.equal(alexandria.matches, 1);
  assert.equal(alexandria.latest.recommendationHash, first.decision.recommendationHash);
  assert.equal(createExpertReview(model).comparePublic(next).review.alexandria.matches, 0);
});

test('critique respects existing omissions and never overrides disagreement', () => {
  const input = { ...fixture(), omit: ['COST'] };
  const { review, decision } = createExpertReview(model).comparePublic(input);
  assert.equal(review.archimedes.status, 'DISAGREE');
  assert.equal(review.archimedes.ablations.length, 4);
  assert.ok(!review.archimedes.ablations.some(a => a.omitted === 'COST'));
  assert.equal(decision.selectedActionId, input.primeActionId);
});

test('singleton menu has no margin and SVG excludes caller strings', () => {
  const input = fixture();
  input.legalActions = [{ ...input.legalActions.find(a => a.kind === 'HOLD') }];
  input.primeActionId = input.legalActions[0].actionId = '<script>alert(1)</script>';
  const { review, picassoSvg } = createExpertReview(model).comparePublic(input);
  assert.equal(review.archimedes.topGap, null);
  assert.doesNotMatch(picassoSvg, /script/);
  assert.match(picassoSvg, /100.0%/);
});

test('rejects undeclared world data and enabled delegation', () => {
  const input = fixture();
  input.world.hidden = true;
  assert.throws(() => createExpertReview(model).comparePublic(input), /undeclared field/);
  assert.throws(() => createExpertReview({ ...model, calibration: { enabled: true } }), /DELEGATION_DISABLED/);
});
