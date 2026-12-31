/**
 * Sentinel Grid Cinema Grid — `NVlabs/motionbricks` Skeletal Animation Bridge
 * ============================================================================
 * Real-time whole-body 3D skeletal motion & in-betweening bridge targeting
 * NVIDIA Research's `NVlabs/motionbricks` (SIGGRAPH 2026):
 *   - Smart Locomotion: arbitrary 3D root trajectories, speeds, and zero-shot styles
 *   - Smart Objects: proxy-keyframe whole-body character-object interactions
 *   - Retargeting contract for `Celeste_FK.glb` and Cinema Grid campus actors
 *
 * Honest Provenance:
 *   - When `MOTIONBRICKS_WORKER_URL` responds with valid skeletal frames -> `provenance: "nvlabs-motionbricks-neural"`
 *   - When worker is offline -> explicit `provenance: "local-stride-fallback"` (never claims neural inference)
 */
import { createHash } from 'node:crypto';

export const MOTIONBRICKS_CONTRACT_VERSION = 'nvlabs.motionbricks.v1';
export const DEFAULT_MOTIONBRICKS_WORKER = 'http://127.0.0.1:8190/api/motionbricks/generate';

export const SMART_LOCOMOTION_STYLES = Object.freeze([
  'walk', 'jog', 'sprint', 'sneak', 'limp', 'skip', 'crouch-strafe', 'zombie', 'casual', 'hurried',
]);

export const SMART_OBJECT_INTERACTIONS = Object.freeze([
  'sit', 'pickup', 'vault', 'open-door', 'reach', 'drop', 'lean',
]);

/** 20-joint humanoid skeleton mapping SMPL / MotionBricks joints onto `Celeste_FK.glb`. */
export const CELESTE_FK_JOINT_MAP = Object.freeze([
  'Hips', 'Spine', 'Spine1', 'Chest', 'Neck', 'Head',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot',
  'RightUpLeg', 'RightLeg', 'RightFoot',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
]);

function finite3(v) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n) && Math.abs(n) <= 500);
}

/**
 * Validates and compiles a Smart Locomotion trajectory plan.
 */
export function buildSmartLocomotionPlan({
  waypoints,
  style = 'walk',
  speedMps = 1.35,
  fps = 30,
  durationSec = 4,
} = {}) {
  if (!Array.isArray(waypoints) || waypoints.length < 2 || waypoints.length > 64) {
    throw new Error('Smart Locomotion requires 2..64 waypoints ([x, y, z]).');
  }
  for (const wp of waypoints) {
    if (!finite3(wp)) throw new Error('Every waypoint must be a finite [x, y, z] triple within [-500, 500].');
  }
  if (!SMART_LOCOMOTION_STYLES.includes(style)) {
    throw new Error(`Unsupported locomotion style "${style}". Allowed: ${SMART_LOCOMOTION_STYLES.join(', ')}`);
  }
  const safeSpeed = Math.max(0.2, Math.min(6.0, Number(speedMps) || 1.35));
  const safeFps = Math.max(15, Math.min(60, Math.round(Number(fps) || 30)));
  const safeDur = Math.max(0.5, Math.min(30, Number(durationSec) || 4));
  return Object.freeze({
    primitive: 'smart-locomotion',
    style,
    speedMps: Number(safeSpeed.toFixed(3)),
    fps: safeFps,
    frameCount: Math.round(safeDur * safeFps),
    waypoints: waypoints.map((w) => w.map((n) => Number(n.toFixed(4)))),
  });
}

/**
 * Validates and compiles Smart Object proxy-keyframe interactions for neural in-betweening.
 */
export function buildSmartObjectKeyframes(interactions = []) {
  if (!Array.isArray(interactions) || interactions.length > 16) {
    throw new Error('Smart Objects accepts an array of 0..16 interaction specs.');
  }
  return interactions.map((obj, idx) => {
    if (!obj || typeof obj !== 'object') throw new Error(`Smart Object[${idx}] must be an object.`);
    if (!SMART_OBJECT_INTERACTIONS.includes(obj.interaction)) {
      throw new Error(`Unsupported Smart Object interaction "${obj.interaction}". Allowed: ${SMART_OBJECT_INTERACTIONS.join(', ')}`);
    }
    if (!finite3(obj.position)) {
      throw new Error(`Smart Object[${idx}] requires finite position [x, y, z].`);
    }
    const contactFrame = Math.max(0, Math.round(Number(obj.contactFrame ?? 30)));
    const durationFrames = Math.max(5, Math.min(300, Math.round(Number(obj.durationFrames ?? 30))));
    return Object.freeze({
      primitive: 'smart-object',
      objectId: String(obj.objectId || `obj_${idx + 1}`).slice(0, 48),
      interaction: obj.interaction,
      position: obj.position.map((n) => Number(n.toFixed(4))),
      contactFrame,
      durationFrames,
      pelvisHeight: Number((obj.pelvisHeight ?? (obj.interaction === 'sit' ? 0.52 : 0.92)).toFixed(3)),
      handContact: obj.handContact || (['pickup', 'open-door', 'reach', 'drop'].includes(obj.interaction) ? 'RightHand' : 'none'),
    });
  });
}

/**
 * Converts a Cinema Grid `campusPlans` student schedule into a Smart Locomotion + Smart Object brief.
 */
export function campusActorToMotionBricks({ actorName = 'Celeste', venueCoords = [[0, 0, 0], [4, 0, -6]], style = 'walk', interactions = [] } = {}) {
  return {
    contractVersion: MOTIONBRICKS_CONTRACT_VERSION,
    actorId: String(actorName).slice(0, 48),
    rigTarget: 'Celeste_FK.glb',
    jointMap: CELESTE_FK_JOINT_MAP,
    locomotion: buildSmartLocomotionPlan({ waypoints: venueCoords, style }),
    smartObjects: buildSmartObjectKeyframes(interactions),
  };
}

/** Validates skeletal frame array returned by an `NVlabs/motionbricks` neural worker. */
export function validateMotionBricksFrames(frames) {
  if (!Array.isArray(frames) || frames.length === 0 || frames.length > 1800) {
    return { valid: false, error: 'Frames must be a non-empty array (<= 1800 frames).' };
  }
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f || !finite3(f.rootPos) || typeof f.joints !== 'object' || !f.joints) {
      return { valid: false, error: `Frame[${i}] missing valid rootPos [x,y,z] or joints map.` };
    }
  }
  return { valid: true, frameCount: frames.length };
}

/** Deterministic local fallback clip when the `NVlabs/motionbricks` GPU worker is offline. */
function buildLocalStrideFallback(locomotion, strideCycle = null) {
  const frames = [];
  const wps = locomotion.waypoints;
  const total = locomotion.frameCount;
  for (let i = 0; i < total; i++) {
    const u = total <= 1 ? 0 : i / (total - 1);
    const segFloat = u * (wps.length - 1);
    const segIdx = Math.min(wps.length - 2, Math.floor(segFloat));
    const localT = segFloat - segIdx;
    const a = wps[segIdx], b = wps[segIdx + 1];
    const rootPos = [
      Number((a[0] + (b[0] - a[0]) * localT).toFixed(4)),
      Number((a[1] + (b[1] - a[1]) * localT + Math.abs(Math.sin(u * Math.PI * 6)) * 0.04).toFixed(4)),
      Number((a[2] + (b[2] - a[2]) * localT).toFixed(4)),
    ];
    const phase = strideCycle?.length
      ? strideCycle[i % strideCycle.length]
      : Math.sin(u * Math.PI * 6);
    frames.push({
      frame: i,
      rootPos,
      joints: {
        LeftUpLeg: [Number((phase * 0.42).toFixed(4)), 0, 0],
        RightUpLeg: [Number((-phase * 0.42).toFixed(4)), 0, 0],
        LeftArm: [Number((-phase * 0.28).toFixed(4)), 0, 0],
        RightArm: [Number((phase * 0.28).toFixed(4)), 0, 0],
      },
      contacts: { leftFoot: phase < 0, rightFoot: phase >= 0 },
    });
  }
  return frames;
}

/**
 * Dispatches a Smart Locomotion + Smart Objects request to the `NVlabs/motionbricks`
 * GPU worker (`MOTIONBRICKS_WORKER_URL`), with honest offline fallback if unavailable.
 */
export async function generateMotionBricksClip({
  actorId = 'Celeste',
  waypoints,
  style = 'walk',
  speedMps = 1.35,
  fps = 30,
  durationSec = 4,
  smartObjects = [],
  seed = 42,
  strideCycle = null,
  endpoint = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
  allowOfflineFallback = true,
} = {}) {
  const locomotion = buildSmartLocomotionPlan({ waypoints, style, speedMps, fps, durationSec });
  const objects = buildSmartObjectKeyframes(smartObjects);
  const requestPayload = {
    contractVersion: MOTIONBRICKS_CONTRACT_VERSION,
    actorId: String(actorId).slice(0, 48),
    rigTarget: 'Celeste_FK.glb',
    jointMap: CELESTE_FK_JOINT_MAP,
    seed: Number(seed) || 42,
    locomotion,
    smartObjects: objects,
  };
  const requestHash = createHash('sha256').update(JSON.stringify(requestPayload)).digest('hex');
  const workerUrl = endpoint || env.MOTIONBRICKS_WORKER_URL || DEFAULT_MOTIONBRICKS_WORKER;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(workerUrl, {
      method: 'POST',
      signal: ac.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestPayload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const check = validateMotionBricksFrames(data.frames);
      if (check.valid) {
        return {
          ok: true,
          provenance: 'nvlabs-motionbricks-neural',
          contractVersion: MOTIONBRICKS_CONTRACT_VERSION,
          actorId: requestPayload.actorId,
          rigTarget: requestPayload.rigTarget,
          requestHash,
          fps: locomotion.fps,
          frameCount: check.frameCount,
          latencyMs: data.latencyMs ?? null,
          frames: data.frames,
        };
      }
      return { ok: false, provenance: 'rejected', error: `Worker returned invalid skeletal frames: ${check.error}` };
    }
    if (!allowOfflineFallback) {
      return { ok: false, provenance: 'rejected', httpStatus: res.status, error: data.error || `MotionBricks worker HTTP ${res.status}` };
    }
  } catch (err) {
    if (!allowOfflineFallback) {
      return { ok: false, provenance: 'rejected', error: `MotionBricks worker unavailable at ${workerUrl}: ${err.message}` };
    }
  } finally {
    clearTimeout(timer);
  }

  // Explicit, honestly labeled offline fallback (never claims neural MotionBricks ran)
  const fallbackFrames = buildLocalStrideFallback(locomotion, strideCycle);
  return {
    ok: true,
    provenance: 'local-stride-fallback',
    warning: `NVlabs/motionbricks worker offline at ${workerUrl}; using deterministic local stride fallback.`,
    contractVersion: MOTIONBRICKS_CONTRACT_VERSION,
    actorId: requestPayload.actorId,
    rigTarget: requestPayload.rigTarget,
    requestHash,
    fps: locomotion.fps,
    frameCount: fallbackFrames.length,
    frames: fallbackFrames,
  };
}
