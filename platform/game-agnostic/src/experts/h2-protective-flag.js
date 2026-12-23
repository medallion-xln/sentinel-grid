// Advisory only. Adapters supply public effect evidence and paired model predictions
// in the same objective units. The incumbent keeps authority over the action.
export const PROTECTIVE_STRESS_LEVELS = Object.freeze([0, 0.25, 0.5, 0.75, 1 - Number.EPSILON]);

function flagWhen(horizon, getEvidence, confirm) {
  if (horizon !== 'H2') return { flag: null, reason: 'OUTSIDE_H2' };
  const { offers, incumbent, endorsed, compare } = getEvidence();
  const byId = new Map(offers.map(offer => [offer.id, offer]));
  const unique = ids => new Set(ids).size === ids.length;
  if (byId.size !== offers.length || offers.some(offer => typeof offer.id !== 'string' || !offer.id) ||
      !incumbent.length || !unique(incumbent) || !unique(endorsed) ||
      ![...incumbent, ...endorsed].every(id => byId.has(id))) {
    return { flag: null, reason: 'INVALID_MENU_BINDING' };
  }
  if (!incumbent.every(id => byId.get(id).repositionOnly === true)) {
    return { flag: null, reason: 'INCUMBENT_ALREADY_INTERVENES' };
  }
  const candidates = endorsed.filter(id => {
    const offer = byId.get(id);
    return !incumbent.includes(id) && offer.directlyMitigatesObservedRisk === true &&
      offer.relevantTarget === true && offer.repositionOnly === false;
  });
  if (candidates.length !== 1) return { flag: null, reason: 'NO_UNIQUE_SUPPORTED_OFFER' };

  const [flag] = candidates;
  for (const baseline of incumbent) {
    if (!confirm(level => compare(flag, baseline, level))) {
      return { flag: null, reason: 'PUBLIC_MODEL_DID_NOT_CONFIRM' };
    }
  }
  return { flag, reason: 'CORROBORATED_PROTECTIVE_OFFER' };
}

export function h2ProtectiveFlag(horizon, getEvidence) {
  return flagWhen(horizon, getEvidence, pairedGain => PROTECTIVE_STRESS_LEVELS.every(level => {
    const gain = pairedGain(level);
    return gain && Number.isFinite(gain.immediate) && gain.immediate > 0 &&
      Number.isFinite(gain.horizon) && gain.horizon > 0;
  }));
}

// The cutoff uses the caller's declared objective units. Predicted regret is the
// gap to the best legal offer under the same public scenario and continuation.
export function h2ProtectiveAdvisory(horizon, getEvidence, catastropheCutoff) {
  if (!Number.isFinite(catastropheCutoff) || catastropheCutoff <= 0) {
    return { flag: null, reason: 'INVALID_CATASTROPHE_CUTOFF' };
  }
  return flagWhen(horizon, getEvidence, pairedGain => {
    let horizonWins = 0;
    for (const level of PROTECTIVE_STRESS_LEVELS) {
      const gain = pairedGain(level);
      if (!gain || !Number.isFinite(gain.immediate) || gain.immediate <= 0 ||
          !Number.isFinite(gain.horizon) || !Number.isFinite(gain.predictedRegret) ||
          gain.predictedRegret < 0 || gain.predictedRegret >= catastropheCutoff) return false;
      if (gain.horizon > 0) horizonWins++;
    }
    return horizonWins > PROTECTIVE_STRESS_LEVELS.length / 2;
  });
}
