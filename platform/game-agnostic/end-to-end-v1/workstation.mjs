// Optional integration probe. Keep expensive, variable model generation out of the portable timing baseline.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createLocalReview } from '../local-experts-v1/index.mjs';
import { recommend } from '../combined-experts-v1/bundle/combined.mjs';
import model from '../artifacts/mixture-v1/model.json' with {type:'json'};
import config from './protocol.json' with {type:'json'};
import { options,checkReview } from './episode.mjs';
import { adapter,fixture,observerId,project } from './environment.mjs';
import { sha256 } from '../src/core/determinism.js';

const directory = mkdtempSync(join(tmpdir(),'sentinel-e2e-'));
const variant = config.startVariant;
const turns = [], history = [];
let state = fixture(variant).initial;
const start = performance.now();
try {
  while (!adapter.isTerminal(state)) {
    const begin = performance.now();
    const r = recommend(options(state,variant),history);
    checkReview(r);
    history.push(r.portable.alexandria.record);
    const session = createLocalReview(model,{directory});
    try {
      const {decision,local} = await session.comparePublic({...project(state),
        observationId:r.prime.input.observationHash,sequence:state.turn,primeActionId:r.selectedAction.actionId},
        { includeForge:true, includePicasso:true });
      assert.deepEqual(decision,r.decision);
      assert.equal(local.archimedes.proof.maximum,true);
      assert.ok(local.forge.text && local.archimedes.critique.text);
      const image = readFileSync(local.picasso.path);
      assert.equal(image.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
      assert.equal(image.readUInt32BE(16),512);
      assert.equal(image.readUInt32BE(20),512);
      const priorIds = local.alexandria.prior.map(p=>p.id);
      assert.ok(priorIds.every(id=>turns.some(t=>t.memoryId===id)));
      state = adapter.step(state,r.selectedAction,{observerId}).state;
      turns.push({ turn:state.turn,selected:r.selectedAction.actionId,net:state.last,stateHash:sha256(state),
        memoryId:local.alexandria.id,priorIds,reasoningModel:local.archimedes.critique.model,
        focus:local.archimedes.critique.focus,forge:local.forge.check,pngBytes:image.length,
        elapsedMs:performance.now()-begin });
      console.error('Workstation turn',state.turn,'complete');
    } finally { session.close(); }
  }
  const session = createLocalReview(model,{directory});
  try {
    const recovered = (await session.find('relational decision',config.turns)).map(row=>row.id);
    assert.deepEqual(recovered.sort(),turns.map(t=>t.memoryId).sort());
  } finally { session.close(); }
  console.log(JSON.stringify({variant,turns,total:state.total,elapsedMs:performance.now()-start,
    memoryRecovered:true,authority:'R0',generatedContentUsedForAction:false},null,2));
} finally { rmSync(directory,{recursive:true,force:true}); }
