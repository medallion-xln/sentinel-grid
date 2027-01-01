/**
 * Sentinel Grid Cinema Grid Live Worker API Router (`cinema-api.mjs`)
 * ===================================================================
 * Connects Cinema Grid's pluggable video renderer (`local-threejs`, `wan-2.2-5b`,
 * `ltx-2.5`, `kling-4.5`), `NVlabs/motionbricks` skeletal bridge, 16 procedural
 * Motion Bricks, and Jolt Physics WASM to HTTP JSON routes under `/zeroshot/api/cinema/*`.
 */
import { listVideoProviders, renderCinemaVideo } from './video-renderer.mjs';
import { listImageProviders, renderCinemaImage } from './image-renderer.mjs';
import { generateMotionBricksClip, CELESTE_FK_JOINT_MAP, SMART_LOCOMOTION_STYLES, SMART_OBJECT_INTERACTIONS } from './nvlabs-motionbricks-bridge.mjs';
import { MOTION_BRICKS, parseMotionBrickFromPrompt } from './motion-bricks.mjs';
import { simulateCinemaPhysics } from './jolt-physics-world.mjs';
import { listDinoV3Models, estimateDepth3D, checkSceneCorrespondence, verifyVisualGrounding } from './dinov3-vision.mjs';
import { SGT_V030_MANIFEST } from '../../platform/game-agnostic/src/neural/sentinel-sgt-v0.3.0-challenger.mjs';

export async function handleCinemaApi(pathname, payload = {}, env = process.env) {
  if (pathname === '/zeroshot/api/cinema/providers') {
    return {
      ok: true,
      videoProviders: listVideoProviders(env),
      imageProviders: listImageProviders(env),
      visionModels: listDinoV3Models().models,
      motionBricksWorkerConfigured: Boolean(env.MOTIONBRICKS_WORKER_URL),
      qwenImageWorkerConfigured: Boolean(env.QWEN_IMAGE_WORKER_URL),
      dinoV3WorkerConfigured: Boolean(env.DINOV3_WORKER_URL),
      sgtChallenger: SGT_V030_MANIFEST,
      proceduralMotionBricks: Object.keys(MOTION_BRICKS),
      smartLocomotionStyles: SMART_LOCOMOTION_STYLES,
      smartObjectInteractions: SMART_OBJECT_INTERACTIONS,
      rigTarget: 'Celeste_FK.glb',
      jointCount: CELESTE_FK_JOINT_MAP.length,
    };
  }
  if (pathname === '/zeroshot/api/cinema/image') {
    return renderCinemaImage({
      provider: payload.provider || 'qwen-image',
      prompt: payload.prompt,
      negativePrompt: payload.negativePrompt || '',
      referenceImageBase64: payload.referenceImageBase64 || null,
      width: payload.width ?? 1024,
      height: payload.height ?? 576,
      steps: payload.steps ?? 28,
      guidanceScale: payload.guidanceScale ?? 4.0,
      seed: payload.seed ?? 42,
      authorizedCloudUpload: payload.authorizedCloudUpload === true,
      allowOfflineFallback: payload.allowOfflineFallback === true,
      env,
    });
  }
  if (pathname === '/zeroshot/api/cinema/render') {
    const motionBrick = payload.motionBrick || parseMotionBrickFromPrompt(payload.prompt);
    let startKeyframe = payload.startKeyframePngBase64 || null;
    let keyframeStage = null;

    // 2-Stage Pipeline: automatically run Alibaba Qwen-Image first when no keyframe is supplied
    if (!startKeyframe && payload.autoKeyframe !== false && payload.prompt) {
      const aspect = payload.aspectRatio || '16:9';
      const [kfW, kfH] = aspect === '9:16' ? [576, 1024] : aspect === '1:1' ? [1024, 1024] : [1024, 576];
      const kf = await renderCinemaImage({
        provider: payload.imageProvider || 'qwen-image',
        prompt: payload.prompt,
        width: kfW,
        height: kfH,
        seed: payload.seed ?? 42,
        authorizedCloudUpload: payload.authorizedCloudUpload === true,
        allowOfflineFallback: payload.allowOfflineFallback !== false,
        env,
      });
      if (kf.ok && kf.imageBase64) {
        startKeyframe = kf.imageBase64;
        keyframeStage = {
          provider: kf.provider,
          modelId: kf.modelId,
          provenance: kf.provenance,
          width: kf.width,
          height: kf.height,
          requestHash: kf.requestHash,
        };
      }
    }

    const videoOut = await renderCinemaVideo({
      provider: payload.provider || 'local-threejs',
      prompt: payload.prompt,
      motionBrick,
      joltPhysics: payload.joltPhysics || null,
      startKeyframePngBase64: startKeyframe,
      endKeyframePngBase64: payload.endKeyframePngBase64 || null,
      durationSec: payload.durationSec ?? 5,
      aspectRatio: payload.aspectRatio || '16:9',
      mode: payload.mode || 'draft-480p',
      nativeAudio: Boolean(payload.nativeAudio),
      seed: payload.seed ?? 42,
      authorizedCloudUpload: payload.authorizedCloudUpload === true,
      env,
    });
    let visionVerification = null;
    if (startKeyframe && payload.verifyWithDino !== false) {
      visionVerification = await verifyVisualGrounding({
        imagePngBase64: startKeyframe,
        ir: payload.ir || null,
        prompt: payload.prompt || '',
        modelId: payload.visionModelId || 'dinov3-vitb16',
        workerUrl: payload.workerUrl || env.DINOV3_WORKER_URL,
        allowOfflineFallback: payload.allowOfflineFallback !== false,
      });
    }

    return {
      ...videoOut,
      autoKeyframeUsed: Boolean(keyframeStage),
      keyframeStage,
      visionVerification,
    };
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
  if (pathname === '/zeroshot/api/cinema/vision/models') {
    return listDinoV3Models();
  }
  if (pathname === '/zeroshot/api/cinema/vision/depth') {
    return estimateDepth3D({
      imagePngBase64: payload.imagePngBase64,
      modelId: payload.modelId || 'dinov3-vits16',
      workerUrl: payload.workerUrl || env.DINOV3_WORKER_URL,
      allowOfflineFallback: payload.allowOfflineFallback !== false,
    });
  }
  if (pathname === '/zeroshot/api/cinema/vision/correspondence') {
    return checkSceneCorrespondence({
      frameAPngBase64: payload.frameAPngBase64,
      frameBPngBase64: payload.frameBPngBase64,
      modelId: payload.modelId || 'dinov3-vitb16',
      workerUrl: payload.workerUrl || env.DINOV3_WORKER_URL,
      allowOfflineFallback: payload.allowOfflineFallback !== false,
    });
  }
  if (pathname === '/zeroshot/api/cinema/vision/verify') {
    return verifyVisualGrounding({
      imagePngBase64: payload.imagePngBase64,
      ir: payload.ir || null,
      prompt: payload.prompt || '',
      modelId: payload.modelId || 'dinov3-vitb16',
      workerUrl: payload.workerUrl || env.DINOV3_WORKER_URL,
      allowOfflineFallback: payload.allowOfflineFallback !== false,
    });
  }
  return { ok: false, error: `Unknown Cinema API route: ${pathname}` };
}
