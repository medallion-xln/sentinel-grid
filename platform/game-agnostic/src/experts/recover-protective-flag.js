// Extend the H2 refinement only when a corroborated preventive offer lost the five-scenario vote.
export function recoverProtectiveFlag(band, refined, corroborated, incumbent, observeWindow) {
  if (band !== 'H2') return { flag: null, reason: 'OUTSIDE_H2' };
  if (refined.flag !== null || refined.reason !== 'PREVENTION_HAS_HORIZON_DOWNSIDE') return refined;
  if (!corroborated.flag || corroborated.reason !== 'CORROBORATED_PROTECTIVE_OFFER' || !incumbent.length) return refined;

  const evidence = observeWindow(corroborated.flag);
  if (!evidence || !Number.isSafeInteger(evidence.activeThreats) || evidence.activeThreats < 1) return refined;
  const canRestore = evidence.canRestoreFailedObjective === true;
  if (!canRestore && evidence.activeThreats < 2) return refined;
  if (!incumbent.every(id => {
    const alternative = evidence.alternatives.get(id);
    return alternative?.losesAccess === true && alternative?.fartherFromEveryOpenObjective === true;
  })) return refined;

  return { flag: corroborated.flag, reason: canRestore ? 'THREATENED_RESTORATION_WINDOW' : 'MULTIPLE_ACTIVE_THREATS' };
}
