// A refinement of an already corroborated H2 advisory. It can only withdraw a flag.
// Missing evidence of an existing deficit gets the stricter prevention test.
import { PROTECTIVE_STRESS_LEVELS } from './h2-protective-flag.js';

export function refineProtectiveFlag(horizon, getConfirmed, restoresObservedDeficit) {
  if (horizon !== 'H2') return { flag: null, reason: 'OUTSIDE_H2' };
  const { decision, incumbent, comparisons } = getConfirmed();
  if (decision.flag === null) return decision;
  if (restoresObservedDeficit(decision.flag) === true) return decision;

  if (!incumbent.length || !Array.isArray(comparisons)) return { flag: null, reason: 'INCOMPLETE_COMPARISON' };
  for (const id of incumbent) {
    const paired = comparisons.filter(row => row.candidate === decision.flag && row.baseline === id);
    if (paired.length !== PROTECTIVE_STRESS_LEVELS.length) return { flag: null, reason: 'INCOMPLETE_COMPARISON' };
    for (const q of PROTECTIVE_STRESS_LEVELS) {
      const row = paired.find(row => row.q === q);
      if (!row || !Number.isFinite(row.horizon)) return { flag: null, reason: 'INCOMPLETE_COMPARISON' };
      if (row.horizon <= 0) return { flag: null, reason: 'PREVENTION_HAS_HORIZON_DOWNSIDE' };
    }
  }
  return decision;
}
