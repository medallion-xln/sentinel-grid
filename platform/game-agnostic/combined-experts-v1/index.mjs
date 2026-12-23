// Read-only composition. Existing decision bytes, calibration and authority are preserved.
import model from '../artifacts/mixture-v1/model.json' with { type:'json' };
import artifact from './selector.json' with { type:'json' };
import { createMixture } from '../src/mixture/experimental.js';
import { scoreFeatures } from '../src/stage3f/deployable-router-v1.js';
import { deepFreeze, sha256 } from '../src/core/determinism.js';
import { review } from '../portable-experts-v1/bundle/sentinel.mjs';
import { signals } from './signals.mjs';

const { hash, ...body } = artifact;
if (sha256(body) !== hash || body.baseline !== model.modelHash) throw Error('Combined model identity mismatch');
const existing = createMixture(model);
const selector = deepFreeze(body.selector);

function combine(request, decision, history) {
  if (decision.delegated || decision.selectedActionId !== request.primeActionId ||
      decision.owner !== 'PRIME' || decision.authority.tier !== 'R0' ||
      decision.authority.canDispatch || decision.authority.canMutateLiveWorld)
    throw Error('Unexpected authority');
  if (decision.trace.omit.length) throw Error('Untrained ablation');
  const portable = review(request, history);
  if (portable.alexandria.record.revision !== body.revision) throw Error('Portable version mismatch');
  if (!decision.trace.scores?.every(Number.isFinite) || !decision.proposedActionId)
    throw Error('No existing proposal');
  const old = decision.proposedActionId, next = portable.archimedes.proposedActionId;
  let reason = next === null ? 'PORTABLE_TIE' : 'AGREEMENT';
  let preference = null;
  if (!portable.forge.orderStable || portable.forge.replayExact === false) {
    reason = 'PORTABLE_CHECK_FAILED';
  } else if (next !== null && next !== old) {
    const row = signals(request.legalActions, decision, portable);
    if (!row) throw Error('Proposal outside legal menu');
    preference = scoreFeatures(selector,row);
    if (!Number.isFinite(preference)) throw Error('Invalid preference');
    reason = preference > 0.5 ? 'PORTABLE_PREFERRED' : 'EXISTING_PREFERRED';
  }
  const proposedActionId = reason === 'PORTABLE_PREFERRED' ? next : old;
  const advisory = { selectorHash: hash, proposedActionId, reason, preference,
    status: 'EXPERIMENTAL_NOT_QUALIFIED', delegated: false };
  return deepFreeze({ decision, portable, advisory });
}

// History is caller-owned. Only the compact Alexandria record is needed on the next tick.
export function comparePublic(input, history = []) {
  const request = structuredClone(input);
  return combine(request, existing.comparePublic(request), history);
}

// Preserve the SDK's observation and legal-menu binding, including Prime's original ranking.
export function recommend(options, history = []) {
  let view;
  const result = existing.recommend({ ...options, project(state, prime) {
    view = structuredClone(options.project(state, prime));
    return view;
  } });
  const request = { ...view, primeActionId: result.decision.baselineActionId,
    sequence: result.decision.sequence, observationId: result.decision.observationId };
  return deepFreeze({ ...result, ...combine(request, result.decision, history) });
}
