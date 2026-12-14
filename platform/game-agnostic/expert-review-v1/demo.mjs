import { readFileSync } from 'node:fs';
import { createExpertReview } from './index.mjs';
import { buildStage2L12World } from '../src/lab/stage2l12-nexus-semantic-grounding-and-observable-utility.js';

const model = JSON.parse(readFileSync(new URL('../artifacts/mixture-v1/model.json', import.meta.url)));
const session = createExpertReview(model);
const { world: { entities, relations }, legalActions } = buildStage2L12World('DISCOVERY', 1);
// A supplied baseline for exercising disagreement, not an evaluation of Prime.
const primeActionId = legalActions[0].actionId;
const input = { world: { entities, relations }, legalActions, primeActionId, observationId: 'demo', sequence: 0 };
session.comparePublic(input);
const result = session.comparePublic({ ...input, sequence: 1 });
console.log(process.argv.includes('--svg') ? result.picassoSvg : JSON.stringify(result.review, null, 2));
