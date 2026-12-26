// Keep the evaluator kit as the standalone verifier's default weight source.
import { loadCivicV2Policy as loadPolicy } from '../../platform/game-agnostic/production-adapters/civic-grid/v2-sla-policy.mjs';
export { extractFeaturesV2 } from '../../platform/game-agnostic/production-adapters/civic-grid/v2-sla-policy.mjs';

const KIT_DIR = new URL('../../notebooks/civic-grid-commercial-validation-v2/external_evaluator_kit/', import.meta.url);
export function loadCivicV2Policy(kitDir = KIT_DIR) {
  return loadPolicy(kitDir);
}
