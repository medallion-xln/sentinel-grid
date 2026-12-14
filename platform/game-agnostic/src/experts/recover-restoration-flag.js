import { PROTECTIVE_STRESS_LEVELS } from './h2-protective-flag.js';

// A recovery can spend at most the first-step advantage shared by every paired scenario.
export function recoverRestorationFlag(band, refined, observeRecovery) {
  if (band !== 'H2') return {flag:null, reason:'OUTSIDE_H2'};
  if (refined.flag !== null || refined.reason !== 'PREVENTION_HAS_HORIZON_DOWNSIDE') return refined;
  const { window, incumbent, comparisons } = observeRecovery();
  if (!window.flag || window.reason !== 'THREATENED_RESTORATION_WINDOW' ||
      !incumbent?.length || !Array.isArray(comparisons)) return refined;

  let firstStepFloor = Infinity;
  let horizonFloor = Infinity;
  for (const id of incumbent) {
    const paired = comparisons.filter(r => r.candidate === window.flag && r.baseline === id);
    if (paired.length !== PROTECTIVE_STRESS_LEVELS.length) return refined;
    for (const stress of PROTECTIVE_STRESS_LEVELS) {
      const row = paired.find(r => r.q === stress);
      if (!row || !Number.isFinite(row.immediate) || !Number.isFinite(row.horizon)) return refined;
      firstStepFloor = Math.min(firstStepFloor, row.immediate);
      horizonFloor = Math.min(horizonFloor, row.horizon);
    }
  }
  return firstStepFloor > 0 && Math.max(0, -horizonFloor) < firstStepFloor
    ? {flag:window.flag, reason:'BOUNDED_RESTORATION_WINDOW'}
    : refined;
}
