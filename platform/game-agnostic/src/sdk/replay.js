import { ReplayError } from '../core/errors.js';
import { sha256 } from '../core/determinism.js';
import { recommend } from '../prime/root-puct.js';

export function replayRecommendation({ adapter, state, recommendation, expertContext = null }) {
  if (!recommendation?.search || !recommendation?.input) {
    throw new ReplayError('Invalid recommendation packet');
  }
  const { recommendationHash, ...body } = recommendation;
  if (sha256(body) !== recommendationHash) throw new ReplayError('Recommendation packet hash mismatch');
  if (Boolean(recommendation.expertContext) !== Boolean(expertContext)) {
    throw new ReplayError('Replay requires the original expert context when the recommendation consumed one');
  }
  const stateHash = sha256(state);
  if (stateHash !== recommendation.input.stateHash) {
    throw new ReplayError('Replay state hash does not match recommendation input', {
      expected: recommendation.input.stateHash,
      actual: stateHash,
    });
  }

  const replayed = recommend({
    adapter,
    state,
    observerId: recommendation.input.observerId,
    seed: BigInt(recommendation.search.seed),
    simulations: recommendation.search.simulations,
    cPuct: recommendation.search.cPuct,
    expertContext,
  });

  return Object.freeze({
    pass: replayed.recommendationHash === recommendation.recommendationHash,
    expectedHash: recommendation.recommendationHash,
    actualHash: replayed.recommendationHash,
    replayed,
  });
}
