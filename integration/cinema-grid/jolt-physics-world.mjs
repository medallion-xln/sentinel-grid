/**
 * Sentinel Grid Cinema Grid — Real Jolt Physics WASM Rigid-Body Engine (`jolt-physics-world.mjs`)
 * ===============================================================================================
 * Integrates `jolt-physics` (WASM) directly into Cinema Grid Cycles (`film.mjs`) and
 * video rendering (`video-renderer.mjs`) for real rigid-body gravity, restitution bounces,
 * and multi-body collisions.
 *
 * Resolution order for Jolt WASM:
 *   1. `process.env.JOLT_WASM_PATH`
 *   2. Local `jolt-physics` package (if installed in workspace `node_modules`)
 *   3. Sibling workspace `../zeknova-shared-gaming-experience/node_modules/jolt-physics/dist/jolt-physics.wasm.js`
 *
 * Honest Provenance:
 *   - Reports `engine: 'jolt-physics-wasm'` when real Jolt WASM executes.
 *   - Falls back cleanly to `engine: 'analytic-fallback'` only when Jolt WASM is absent (e.g. clean CI).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

const LAYER_NON_MOVING = 0;
const LAYER_MOVING = 1;
const MAX_BODIES = 512;

let cachedJoltPromise = null;

function resolveJoltModulePath() {
  const candidates = [
    process.env.JOLT_WASM_PATH,
    path.join(ROOT, 'node_modules/jolt-physics/dist/jolt-physics.wasm.js'),
    path.resolve(ROOT, '../zeknova-shared-gaming-experience/node_modules/jolt-physics/dist/jolt-physics.wasm.js'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

export async function loadJoltRuntime() {
  const modPath = resolveJoltModulePath();
  if (!modPath) return null;
  if (!cachedJoltPromise) {
    cachedJoltPromise = import(pathToFileURL(modPath).href)
      .then(({ default: initJolt }) => initJolt())
      .catch(() => { cachedJoltPromise = null; return null; });
  }
  return cachedJoltPromise;
}

function quatPosToMatrix4(pos, quat, scale = [1, 1, 1]) {
  const [qx, qy, qz, qw] = quat;
  const [sx, sy, sz] = scale;
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    pos[0], pos[1], pos[2], 1,
  ].map((n) => Number(n.toFixed(5)));
}

function simulateAnalyticFallback({ bodies, gravity = -9.81, steps = 60, dt = 1 / 60, floorY = 0 }) {
  const state = bodies.map((b, i) => ({
    id: b.id || `body_${i}`,
    shape: b.shape || 'box',
    size: b.size || [1, 1, 1],
    color: b.color || [0.35, 0.78, 0.96],
    dynamic: b.dynamic !== false,
    restitution: b.restitution ?? 0.45,
    pos: [...(b.position || [0, 3, 0])],
    vel: [...(b.velocity || [0, 0, 0])],
    quat: [0, 0, 0, 1],
  }));
  const frames = [];
  for (let s = 0; s < steps; s++) {
    for (const b of state) {
      if (!b.dynamic) continue;
      b.vel[1] += gravity * dt;
      b.pos[0] += b.vel[0] * dt;
      b.pos[1] += b.vel[1] * dt;
      b.pos[2] += b.vel[2] * dt;
      const halfY = (b.size[1] ?? 1) * 0.5;
      if (b.pos[1] - halfY < floorY) {
        b.pos[1] = floorY + halfY;
        if (b.vel[1] < 0) b.vel[1] = -b.vel[1] * b.restitution;
      }
    }
    frames.push({
      step: s,
      bodies: state.map((b) => ({
        id: b.id,
        position: b.pos.map((n) => Number(n.toFixed(4))),
        rotation: b.quat,
      })),
    });
  }
  return {
    engine: 'analytic-fallback',
    steps,
    dt,
    gravity,
    floorY,
    frames,
    bodies: state.map((b) => ({
      id: b.id,
      shape: b.shape,
      size: b.size,
      color: b.color,
      position: b.pos.map((n) => Number(n.toFixed(4))),
      velocity: b.vel.map((n) => Number(n.toFixed(4))),
      rotation: b.quat,
      matrix: quatPosToMatrix4(b.pos, b.quat, b.size),
    })),
  };
}

/**
 * Runs a deterministic Cinema Grid rigid-body physics step sequence using real `jolt-physics` WASM.
 */
export async function simulateCinemaPhysics({
  bodies = [],
  gravity = -9.81,
  steps = 60,
  dt = 1 / 60,
  floorY = 0,
  recordFrames = false,
  forceAnalyticFallback = false,
} = {}) {
  if (!Array.isArray(bodies) || bodies.length === 0 || bodies.length > 256) {
    throw new Error('simulateCinemaPhysics requires 1..256 body specifications.');
  }
  const safeSteps = Math.max(1, Math.min(600, Math.round(Number(steps) || 60)));
  const safeDt = Math.max(1 / 240, Math.min(1 / 15, Number(dt) || 1 / 60));

  const jolt = forceAnalyticFallback ? null : await loadJoltRuntime();
  if (!jolt) {
    return simulateAnalyticFallback({ bodies, gravity, steps: safeSteps, dt: safeDt, floorY });
  }

  // Real Jolt Physics WASM World
  const objectFilter = new jolt.ObjectLayerPairFilterTable(2);
  objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
  objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);

  const bpLayer0 = new jolt.BroadPhaseLayer(0);
  const bpLayer1 = new jolt.BroadPhaseLayer(1);
  const bpInterface = new jolt.BroadPhaseLayerInterfaceTable(2, 2);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, bpLayer0);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpLayer1);
  jolt.destroy(bpLayer0);
  jolt.destroy(bpLayer1);

  const objVsBp = new jolt.ObjectVsBroadPhaseLayerFilterTable(bpInterface, 2, objectFilter, 2);
  const settings = new jolt.JoltSettings();
  settings.mMaxBodies = MAX_BODIES;
  settings.mMaxBodyPairs = MAX_BODIES;
  settings.mMaxContactConstraints = MAX_BODIES;
  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpInterface;
  settings.mObjectVsBroadPhaseLayerFilter = objVsBp;

  const joltInterface = new jolt.JoltInterface(settings);
  jolt.destroy(settings);

  const physicsSystem = joltInterface.GetPhysicsSystem();
  const gravVec = new jolt.Vec3(0, gravity, 0);
  physicsSystem.SetGravity(gravVec);
  jolt.destroy(gravVec);

  const bodyInterface = physicsSystem.GetBodyInterface();
  const createdIds = [];
  const tracked = [];

  try {
    // Static ground slab at floorY
    const floorHalf = new jolt.Vec3(100, 0.5, 100);
    const floorShape = new jolt.BoxShape(floorHalf, 0.05, null);
    const floorPos = new jolt.RVec3(0, floorY - 0.5, 0);
    const floorRot = new jolt.Quat(0, 0, 0, 1);
    const floorCreate = new jolt.BodyCreationSettings(floorShape, floorPos, floorRot, jolt.EMotionType_Static, LAYER_NON_MOVING);
    floorCreate.mRestitution = 0.5;
    floorCreate.mFriction = 0.6;
    const floorBody = bodyInterface.CreateBody(floorCreate);
    bodyInterface.AddBody(floorBody.GetID(), jolt.EActivation_DontActivate);
    createdIds.push(floorBody.GetID());
    jolt.destroy(floorHalf); jolt.destroy(floorPos); jolt.destroy(floorRot); jolt.destroy(floorCreate);

    // Add requested Cinema Grid rigid bodies
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const size = b.size || [1, 1, 1];
      const pos = b.position || [0, 3, 0];
      const vel = b.velocity || [0, 0, 0];
      const isDyn = b.dynamic !== false;
      let shape;
      if (b.shape === 'sphere') {
        shape = new jolt.SphereShape(Math.max(0.1, (size[0] ?? 1) * 0.5));
      } else {
        const he = new jolt.Vec3(Math.max(0.1, size[0] * 0.5), Math.max(0.1, size[1] * 0.5), Math.max(0.1, size[2] * 0.5));
        shape = new jolt.BoxShape(he, 0.02, null);
        jolt.destroy(he);
      }
      const pVec = new jolt.RVec3(pos[0], pos[1], pos[2]);
      const qRot = new jolt.Quat(0, 0, 0, 1);
      const bcs = new jolt.BodyCreationSettings(
        shape, pVec, qRot,
        isDyn ? jolt.EMotionType_Dynamic : jolt.EMotionType_Static,
        isDyn ? LAYER_MOVING : LAYER_NON_MOVING,
      );
      bcs.mRestitution = b.restitution ?? 0.5;
      bcs.mFriction = b.friction ?? 0.5;
      const body = bodyInterface.CreateBody(bcs);
      const id = body.GetID();
      bodyInterface.AddBody(id, isDyn ? jolt.EActivation_Activate : jolt.EActivation_DontActivate);
      if (isDyn && (vel[0] || vel[1] || vel[2])) {
        const vVec = new jolt.Vec3(vel[0], vel[1], vel[2]);
        bodyInterface.SetLinearVelocity(id, vVec);
        jolt.destroy(vVec);
      }
      createdIds.push(id);
      tracked.push({ body, meta: { id: b.id || `body_${i}`, shape: b.shape || 'box', size, color: b.color || [0.35, 0.78, 0.96] } });
      jolt.destroy(pVec); jolt.destroy(qRot); jolt.destroy(bcs);
    }

    // Step Jolt WASM physics
    const frames = recordFrames ? [] : null;
    for (let s = 0; s < safeSteps; s++) {
      joltInterface.Step(safeDt, 1);
      if (frames) {
        frames.push({
          step: s,
          bodies: tracked.map(({ body, meta }) => {
            const p = body.GetPosition();
            const q = body.GetRotation();
            return {
              id: meta.id,
              position: [Number(p.GetX().toFixed(4)), Number(p.GetY().toFixed(4)), Number(p.GetZ().toFixed(4))],
              rotation: [Number(q.GetX().toFixed(4)), Number(q.GetY().toFixed(4)), Number(q.GetZ().toFixed(4)), Number(q.GetW().toFixed(4))],
            };
          }),
        });
      }
    }

    const outBodies = tracked.map(({ body, meta }) => {
      const p = body.GetPosition();
      const q = body.GetRotation();
      const v = body.GetLinearVelocity();
      const posArr = [Number(p.GetX().toFixed(4)), Number(p.GetY().toFixed(4)), Number(p.GetZ().toFixed(4))];
      const quatArr = [Number(q.GetX().toFixed(4)), Number(q.GetY().toFixed(4)), Number(q.GetZ().toFixed(4)), Number(q.GetW().toFixed(4))];
      const velArr = [Number(v.GetX().toFixed(4)), Number(v.GetY().toFixed(4)), Number(v.GetZ().toFixed(4))];
      return {
        ...meta,
        position: posArr,
        rotation: quatArr,
        velocity: velArr,
        matrix: quatPosToMatrix4(posArr, quatArr, meta.size),
      };
    });
    return {
      engine: 'jolt-physics-wasm',
      steps: safeSteps,
      dt: safeDt,
      gravity,
      floorY,
      ...(frames ? { frames } : {}),
      bodies: outBodies,
    };
  } finally {
    for (const id of createdIds) {
      bodyInterface.RemoveBody(id);
      bodyInterface.DestroyBody(id);
    }
    jolt.destroy(joltInterface);
  }
}

// Unit cube geometry (8 verts, 12 tris) for Cycles frame.json injection
const UNIT_CUBE = Object.freeze({
  v: [-0.5,-0.5,-0.5, 0.5,-0.5,-0.5, 0.5,0.5,-0.5, -0.5,0.5,-0.5, -0.5,-0.5,0.5, 0.5,-0.5,0.5, 0.5,0.5,0.5, -0.5,0.5,0.5],
  i: [0,1,2,0,2,3, 4,6,5,4,7,6, 0,4,5,0,5,1, 2,6,7,2,7,3, 0,3,7,0,7,4, 1,5,6,1,6,2],
});

/**
 * Injects simulated Jolt rigid bodies directly into a Cinema Grid Cycles `frame.json`
 * passing `film.mjs::validFrame()`.
 */
export function appendJoltBodiesToFilmFrame(frame, simResult) {
  if (!frame || !Array.isArray(frame.geometry) || !Array.isArray(frame.meshes) || !simResult?.bodies?.length) {
    return frame;
  }
  const room = Math.max(0, 1800 - frame.meshes.length);
  if (room === 0) return frame;
  const geomIdx = frame.geometry.length;
  const nextGeometry = [...frame.geometry, { v: [...UNIT_CUBE.v], i: [...UNIT_CUBE.i] }];
  const extraMeshes = simResult.bodies.slice(0, room).map((b) => ({
    g: geomIdx,
    matrix: b.matrix,
    color: b.color || [0.35, 0.78, 0.96],
    surface: [0.4, 0.15, 0.05],
  }));
  return {
    ...frame,
    geometry: nextGeometry,
    meshes: [...frame.meshes, ...extraMeshes],
    joltPhysicsApplied: { engine: simResult.engine, bodyCount: extraMeshes.length, steps: simResult.steps },
  };
}
