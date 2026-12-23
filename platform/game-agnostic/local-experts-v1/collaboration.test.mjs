import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256 } from '../src/core/determinism.js';
import { selectPriors, contextFor, illustration } from './collaboration.mjs';

const current = { inputDigest: 'current', modelHash: 'v1', domain: 'dev', version: '1', sequence: 5 };
function match(inputDigest, changes = {}) {
  const record = { ...current, inputDigest, sequence: 1, owner: 'PRIME', delegated: false,
    authority: { tier: 'R0' }, trace: { scores: [2, 1] },
    proposedActionId: 'private label', baselineActionId: 'b', ...changes };
  const evidence = { decision: { ...record, recommendationHash: sha256(record) } };
  const summary = 'Do not forward stored prose';
  return { id: sha256({ summary, evidence }), evidence, summary, distance: 0.25 };
}

test('retrieval excludes self, duplicates, incompatible, corrupt and later records', () => {
  const good = match('one');
  const invalid = [
    match('current'), match('equal', { sequence: 5 }), match('later', { sequence: 7 }),
    match('foreign', { modelHash: 'other' }), match('foreign', { domain: 'other' }),
    match('delegated', { delegated: true }), { ...good, summary: 'changed' },
    { ...good, id: 'changed' }, { evidence: { unrelated: true } },
  ];
  assert.deepEqual(selectPriors(invalid, current), []);
  const matches = [good, good, match('two'), match('three'), match('four')];
  const prior = selectPriors(matches, current);
  assert.deepEqual(prior.map(p => p.id), [good.id, matches[2].id, matches[3].id]);
  const context = contextFor('Current', prior, { maximum: true });
  assert.match(context, /Earlier proposal disagreed/);
  assert.doesNotMatch(context, /stored prose|private label/);
  assert.match(contextFor('Current', [], { maximum: false }), /failed.*\nNo eligible/);
});

test('the visualization depends on history, critique focus and selected test', () => {
  const prior = [{ agreement: true }, { agreement: false }];
  const prompt = illustration('DISAGREE', prior, 'comparison', 'disagreement');
  assert.match(prompt, /teal, amber/);
  assert.match(prompt, /separated golden gears/);
  assert.match(illustration('AGREE', [], 'replay', 'replay'), /Bare roots.*mirrored.*clockwork rings/);
  assert.doesNotMatch(illustration('AGREE', [], 'comparison'), /trunk show|undefined/);
});

import { assess, proposeRegression, registry } from './models.mjs';

test('Archimedes selects the focus, Forge retains it and may add a second check', async t => {
  const responses = [{ focus: 'comparison' }, { check: 'both' }, { check: 'replay' }, { check: 'agreement' }];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/tags')) return Response.json({ models: Object.values(registry).map(m => ({ name: m.model, digest: m.digest })) });
    const request = JSON.parse(options.body);
    if (request.model === registry.forge.model) {
      assert.match(request.messages[1].content, /Archimedes recommends comparison/);
      assert.deepEqual(request.format.properties.check.enum, ['disagreement', 'both']);
    }
    return Response.json({ done_reason: 'stop', message: { content: JSON.stringify(responses.shift()) } });
  });
  const review = await assess('fixture', false, [{ agreement: true }, { agreement: false }]);
  assert.match(review.text, /1 of 2/);
  const forge = await proposeRegression('fixture', review.focus, false);
  assert.match(forge.text, /assert.notEqual/);
  assert.match(forge.text, /assert.deepEqual/);
  assert.match(illustration('DISAGREE', [], review.focus, forge.check), /gears inside concentric clockwork rings/);
  await assert.rejects(proposeRegression('fixture', review.focus, false), /Unknown regression/);
  await assert.rejects(proposeRegression('fixture', review.focus, false), /Unknown regression/);
});
