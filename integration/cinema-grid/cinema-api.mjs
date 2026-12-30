/**
 * Sentinel Grid Cinema Grid Live Worker API Router (`cinema-api.mjs`)
 * ===================================================================
 * Connects Cinema Grid's pluggable video renderer (`local-threejs`, `wan-2.2-5b`,
 * `ltx-2.5`, `kling-4.5`), `NVlabs/motionbricks` skeletal bridge, 16 procedural
 * Motion Bricks, and Jolt Physics WASM to HTTP JSON routes under `/zeroshot/api/cinema/*`.
 */
import { listVideoProviders, renderCinemaVideo } from './video-renderer.mjs';
import { generateMotionBricksClip, CELESTE_FK_JOINT_MAP, SMART_LOCOMOTION_STYLES, SMART_OBJECT_INTERACTIONS } from './nvlabs-motionbricks-bridge.mjs';
import { MOTION_BRICKS, parseMotionBrickFromPrompt } from './motion-bricks.mjs';
import { simulateCinemaPhysics } from './jolt-physics-world.mjs';

export async function handleCinemaApi(pathname, payload = {}, env = process.env) {
  if (pathname === '/zeroshot/api/cinema/providers') {
    return {
      ok: true,
      videoProviders: listVideoProviders(env),
      motionBricksWorkerConfigured: Boolean(env.MOTIONBRICKS_WORKER_URL),
      proceduralMotionBricks: Object.keys(MOTION_BRICKS),
      smartLocomotionStyles: SMART_LOCOMOTION_STYLES,
      smartObjectInteractions: SMART_OBJECT_INTERACTIONS,
      rigTarget: 'Celeste_FK.glb',
      jointCount: CELESTE_FK_JOINT_MAP.length,
    };
  }
  if (pathname === '/zeroshot/api/cinema/render') {
    return renderCinemaVideo({
      provider: payload.provider || 'local-threejs',
      prompt: payload.prompt,
      motionBrick: payload.motionBrick || parseMotionBrickFromPrompt(payload.prompt),
      joltPhysics: payload.joltPhysics || null,
      startKeyframePngBase64: payload.startKeyframePngBase64 || null,
      endKeyframePngBase64: payload.endKeyframePngBase64 || null,
      durationSec: payload.durationSec ?? 5,
      aspectRatio: payload.aspectRatio || '16:9',
      mode: payload.mode || 'draft-480p',
      nativeAudio: Boolean(payload.nativeAudio),
      seed: payload.seed ?? 42,
      authorizedCloudUpload: payload.authorizedCloudUpload === true,
      env,
    });
  }
  if (pathname === '/zeroshot/api/cinema/motionbricks') {
    return generateMotionBricksClip({
      actorId: payload.actorId || 'Celeste',
      waypoints: payload.waypoints || [[0, 0, 0], [4, 0, -6]],
      style: payload.style || 'walk',
      speedMps: payload.speedMps ?? 1.35,
      fps: payload.fps ?? 30,
      durationSec: payload.durationSec ?? 3,
      smartObjects: payload.smartObjects || [],
      seed: payload.seed ?? 42,
      allowOfflineFallback: payload.allowOfflineFallback !== false,
      env,
    });
  }
  if (pathname === '/zeroshot/api/cinema/physics') {
    const sim = await simulateCinemaPhysics(payload);
    return { ok: true, ...sim };
  }
  return { ok: false, error: `Unknown Cinema API route: ${pathname}` };
}
