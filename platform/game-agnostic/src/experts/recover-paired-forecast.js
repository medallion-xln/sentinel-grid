// Applied after the frozen protective cutoff. A missing paired prediction counts as a refusal.
export function recoverPairedForecast(band, current, corroborated, getDeltas) {
  if (band !== 'H2' || current.flag !== null || current.reason !== 'PREVENTION_HAS_HORIZON_DOWNSIDE' ||
      !corroborated.flag || corroborated.reason !== 'CORROBORATED_PROTECTIVE_OFFER') return current;
  const gains = getDeltas(corroborated.flag);
  if (!Array.isArray(gains) || gains.length !== 48 ||
      !gains.every(g => Number.isFinite(g) && g > -100)) return current;
  return gains.filter(g => g > 0).length >= 44
    ? {flag:corroborated.flag, reason:'PAIRED_PUBLIC_FORECAST_SUPPORT'} : current;
}
