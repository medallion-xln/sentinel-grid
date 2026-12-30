/**
 * Shared Zero-Shot Studio API Handler (`/zeroshot/api/*`)
 * ========================================================
 * Reusable HTTP JSON dispatcher for:
 *   - POST /zeroshot/api/brief    -> Instant (<150 ms) AOE-grounded Experience-Intent brief extraction (R0)
 *   - POST /zeroshot/api/generate -> Local qwen3:4b + Frozen Sentinel Grid v0.1.4 candidate ranking
 *   - POST /zeroshot/api/init     -> Deterministic runtime initialization from (ir, seed)
 *   - POST /zeroshot/api/step     -> Deterministic IR state step
 *   - POST /zeroshot/api/patch    -> Validated typed patch preserving unrelated state
 */
import { classifyExperienceIntent } from '../../platform/game-agnostic/src/adapters/experience-intent/index.js';
import { generateZeroShotIR } from './generator-and-ranker.mjs';
import { createRuntimeState, stepIR, applyTypedPatch } from './ir-schema-validator.mjs';

export async function handleZeroShotApi(pathname, payload = {}) {
  if (pathname === '/zeroshot/api/brief') {
    const t0 = performance.now();
    const brief = classifyExperienceIntent(String(payload.prompt || ''), {
      activeProjectId: payload.activeProjectId ?? null,
      format: payload.format || 'auto',
    });
    return {
      ok: true,
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      brief,
    };
  }
  if (pathname === '/zeroshot/api/generate') {
    const resObj = await generateZeroShotIR(payload);
    return {
      ...resObj,
      runtimeState: resObj.ok && resObj.ir ? createRuntimeState(resObj.ir, payload.seed ?? 42) : null,
    };
  }
  if (pathname === '/zeroshot/api/init') {
    return { state: createRuntimeState(payload.ir, payload.seed ?? 42) };
  }
  if (pathname === '/zeroshot/api/step') {
    return { state: stepIR(payload.ir, payload.state, payload.event) };
  }
  if (pathname === '/zeroshot/api/patch') {
    return applyTypedPatch(payload.ir, payload.patch);
  }
  return { ok: false, error: `Unknown Zero-Shot API route: ${pathname}` };
}
