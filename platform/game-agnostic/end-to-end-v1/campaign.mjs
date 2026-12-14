import assert from 'node:assert/strict';
import { runIntegratedLiveShadowCampaign } from '../src/stage3f/integrated-live-shadow-v1.js';

// The native Forge World instrumentation has its own schema and fault fixtures.
export function instrumentation() {
  const a = runIntegratedLiveShadowCampaign(), b = runIntegratedLiveShadowCampaign();
  assert.equal(a.campaignHash,b.campaignHash);
  assert.equal(a.authority.canDispatch,false);
  assert.equal(a.authority.canMutateLiveWorld,false);
  const records = Object.fromEntries(a.episodes.map(e=>[e.id,{
    status:e.status, outcome:e.outcomeStatus, validation:e.validationStatus, eligibility:e.eligibilityStatus,
  }]));
  assert.equal(a.episodes.length,8);
  assert.equal(records.UNKNOWN_OUTCOME.outcome,'UNKNOWN');
  assert.equal(records.INVALID_INELIGIBLE.eligibility,'INELIGIBLE');
  assert.equal(records.CALIBRATION_FAILURE.status,'PARTIAL_EVIDENCE');
  assert.equal(records.DELAYED_OUTCOME.outcome,'BOUND');
  assert.ok(a.episodes.find(e=>e.id==='HUMAN_OVERRIDE').humanOverride);
  return { hash:a.campaignHash, records };
}
