// Explicit opt-in real inference. This exercises only a public synthetic fixture.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMixture } from '../src/mixture/experimental.js';
import { buildStage2L12World } from '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js';
import { createLocalReview } from './index.mjs';

const model = JSON.parse(readFileSync(new URL('../artifacts/mixture-v1/model.json', import.meta.url)));
const { world: { entities, relations }, legalActions } = buildStage2L12World('DISCOVERY', 1);
const request = { world: { entities, relations }, legalActions, observationId: 'local-smoke', sequence: 1,
  primeActionId: legalActions[0].actionId };
const original = createMixture(model).comparePublic(request);
const directory = mkdtempSync(join(tmpdir(), 'sentinel-inference-'));
const includePicasso = process.argv.includes('--picasso');
let session = createLocalReview(model, { directory });
try {
  const earlier = buildStage2L12World('DISCOVERY', 2);
  const first = await session.comparePublic({
    world: { entities: earlier.world.entities, relations: earlier.world.relations },
    legalActions: earlier.legalActions, primeActionId: earlier.legalActions[0].actionId,
    sequence: 0, observationId: 'prior-smoke',
  });
  assert.deepEqual(first.local.alexandria.prior, []);
  session.close();
  session = createLocalReview(model, { directory });
  const { decision, local } = await session.comparePublic(request, { includeForge: true, includePicasso });
  assert.deepEqual(decision, original);
  assert.deepEqual(local.archimedes.evidenceIds, [local.alexandria.id, first.local.alexandria.id]);
  assert.equal(local.forge.requestedFocus, local.archimedes.critique.focus);
  const expected = local.forge.requestedFocus === 'replay' ? 'replay' :
    decision.proposedActionId === decision.baselineActionId ? 'agreement' : 'disagreement';
  assert.ok([expected, 'both'].includes(local.forge.check));
  assert.match(local.archimedes.critique.text, /of 1 earlier/);
  assert.equal(decision.delegated, false);
  assert.equal(local.archimedes.proof.maximum, true);
  assert.ok(local.archimedes.critique.text.length > 0 && local.forge.text.length > 0);
  if (includePicasso) {
    assert.match(local.picasso.prompt, /memory orbs/);
    assert.match(local.picasso.prompt, /gears|rings/);
    const image = readFileSync(local.picasso.path);
    assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(image.readUInt32BE(16), 512);
    assert.equal(image.readUInt32BE(20), 512);
  }
  session.close();
  session = createLocalReview(model, { directory });
  const match = (await session.find('Did the learned proposal disagree with the baseline?')).find(r => r.id === local.alexandria.id);
  assert.equal(match.id, local.alexandria.id);
  assert.equal(match.evidence.decision.recommendationHash, original.recommendationHash);
  console.log(JSON.stringify({ pass: true, primeRetained: true, memoryReopened: true,
    solverMaximum: true, prior: local.alexandria.prior, focus: local.archimedes.critique.focus, critique: local.archimedes.critique.text, proposal: local.forge.text,
    render: local.picasso?.path }, null, 2));
} finally {
  session.close();
  rmSync(directory, { recursive: true, force: true });
}
