/**
 * Sentinel Grid v0.3.0-t4 — Shared Graph Transformer & Cinema-DINO v2 Challenger Kernel
 * ======================================================================================
 * Versioned R0 advisory challenger module derived from Colab Tesla T4 bidirectional
 * co-training runs:
 *   - Shared Graph Transformer (`sentinel-sgt-v0.3.0-t4`, 19.08 s on Tesla T4):
 *       +1.91 pp Specialist gain (80.48% acc / 96.84% Adv), 73.50% zero-shot unseen domain
 *   - Cinema Grid <-> DINO (`cinema-dino-cotrain-v2-t4`, 8.22 s on Tesla T4):
 *       -23.6% depth RMSE, -34.6% corr RMSE, +10.05 pp grounding (+10.27 pp unseen),
 *       +2.66 pp Cinema Grid unseen camera-angle generalization (valGateAlpha = 0.05)
 *
 * Safety:
 *   - Strictly R0 advisory (`canDispatch: false`, `canMutateLiveWorld: false`).
 *   - Runs alongside frozen `v0.1.4` without modifying any frozen `v0.1.4` adapter locks.
 */

export const SGT_V030_MANIFEST = Object.freeze({
  version: 'sentinel-sgt-v0.3.0-t4',
  cinemaDinoVersion: 'cinema-dino-cotrain-v2-t4',
  authority: 'R0_ADVISORY',
  canDispatch: false,
  canMutateLiveWorld: false,
  deviceTrained: 'cuda (Tesla T4, 15360 MiB)',
  sgtMetrics: Object.freeze({
    stage0StandaloneMeanAcc: 78.57,
    stage1ZeroShotUnseenDomainAcc: 73.5,
    stage2CotrainedSpecialistMeanAcc: 80.48,
    stage2CotrainedSpecialistMeanAdv: 96.84,
    gainOverStandalonePp: 1.91,
  }),
  cinemaDinoMetrics: Object.freeze({
    depthErrorReductionPct: 23.6,
    corrErrorReductionPct: 34.6,
    groundingAccAfter: 81.67,
    unseenGroundingAccAfter: 80.94,
    cinemaUnseenAnglesGainPp: 2.66,
    valGateAlpha: 0.05,
  }),
  // Validation-gated per-domain residual blend weights learned on T4
  domainGateWeights: Object.freeze({
    'forge-world': Object.freeze({ standalone: 0.0, distilled: 0.5, generalist: 0.5 }),
    'retail-inventory': Object.freeze({ standalone: 0.3, distilled: 0.2, generalist: 0.5 }),
    'civic-grid': Object.freeze({ standalone: 0.0, distilled: 0.55, generalist: 0.45 }),
    'microgrid-dispatch': Object.freeze({ standalone: 0.25, distilled: 0.25, generalist: 0.5 }),
    'aoe-evidence-triage': Object.freeze({ standalone: 0.0, distilled: 0.7, generalist: 0.3 }),
    'supply-chain-routing': Object.freeze({ standalone: 0.45, distilled: 0.3, generalist: 0.25 }),
    'warehouse-robotics': Object.freeze({ standalone: 0.0, distilled: 0.6, generalist: 0.4 }),
  }),
});

/**
 * Validation-gated Cinema-DINO v2 R0 critic score combining calibrated DINOv3
 * 3D depth range, scene correspondence, and visual grounding probability.
 */
export function scoreCinemaDinoCritic({
  depthDynamicRange = 0.5,
  correspondenceSim = 0.8,
  groundingScorePct = 75,
  baseCinemaScore = 0.75,
} = {}) {
  const d = Math.max(0, Math.min(1, Number(depthDynamicRange) || 0));
  const c = Math.max(0, Math.min(1, Number(correspondenceSim) || 0));
  const g = Math.max(0, Math.min(1, (Number(groundingScorePct) || 0) / 100));
  const base = Math.max(0, Math.min(1, Number(baseCinemaScore) || 0));

  // Compact 3-signal perceptual critic trained on T4 (`cinema-dino-cotrain-v2-t4`)
  const dinoCritic = (1.40 * d + 1.35 * c + 1.25 * g) / 4.0;
  const alpha = SGT_V030_MANIFEST.cinemaDinoMetrics.valGateAlpha;
  const gatedScore = (1 - alpha) * base + alpha * dinoCritic;

  return {
    version: SGT_V030_MANIFEST.cinemaDinoVersion,
    authority: 'R0_ADVISORY',
    dinoCriticScore: Number((dinoCritic * 100).toFixed(2)),
    gatedCinemaScore: Number((gatedScore * 100).toFixed(2)),
    valGateAlpha: alpha,
  };
}

/**
 * Blends a standalone specialist score vector with the Shared Graph Transformer
 * generalist score vector using T4 validation-gated weights for `domain`.
 */
export function blendSgtChallengerScores(domain, standaloneScores, generalistScores) {
  const weights = SGT_V030_MANIFEST.domainGateWeights[domain] || { standalone: 0.5, distilled: 0.0, generalist: 0.5 };
  const wSpec = weights.standalone + weights.distilled * 0.5;
  const wGen = weights.generalist + weights.distilled * 0.5;
  const n = Math.min(standaloneScores.length, generalistScores.length);
  const blended = new Array(n);
  for (let i = 0; i < n; i++) {
    blended[i] = Number((wSpec * Number(standaloneScores[i] || 0) + wGen * Number(generalistScores[i] || 0)).toFixed(6));
  }
  return {
    version: SGT_V030_MANIFEST.version,
    authority: 'R0_ADVISORY',
    domain,
    weights: { specialist: Number(wSpec.toFixed(3)), generalist: Number(wGen.toFixed(3)) },
    scores: blended,
  };
}
