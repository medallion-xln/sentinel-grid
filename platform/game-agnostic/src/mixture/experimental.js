// Adopted public entry point. Frozen research implementation/evidence remain unchanged.
import { createMixture as createFrozenMixture } from './coordinator.js';
export { VERSION, PRECISION_FLOOR, lex, scoreRows, probabilities, choice, proposal, gateScore } from './coordinator.js';

export const EXPERIMENTAL_POLICY = Object.freeze({
  status: 'EXPERIMENTAL_NOT_QUALIFIED',
  delegationEnabled: false,
  owner: 'PRIME',
  authority: 'R0',
});

/** Calibration claims cannot enable delegation through the adopted public API. */
export function createMixture(artifact) {
  const snapshot = structuredClone(artifact);
  if (snapshot?.calibration?.enabled !== false) {
    throw new Error('MIXTURE_EXPERIMENTAL_DELEGATION_DISABLED');
  }
  return createFrozenMixture(snapshot);
}
