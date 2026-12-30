/**
 * Sentinel Grid Cinema Grid — Deterministic Procedural Motion Bricks (`motion-bricks.mjs`)
 * =========================================================================================
 * 16 physics-based, deterministic 3D motion systems powering Transform Milo, Cinema Grid
 * Cycles frames (`film.mjs`), Three.js real-time rendering, and open-weights/cloud video
 * choreography (`video-renderer.mjs`):
 *   schooling, vortex, ballistics, bounce, synchrony, current, figure-eight, formation,
 *   phyllotaxis, spring, diffusion, orbit, jet, pendulum, convection, lattice
 *
 * Every brick is pure, deterministic from (spec, tSec, seed), strictly bounded in 3D,
 * and emits valid 4x4 column-major matrices compatible with `film.mjs::validFrame()`.
 */

export const MOTION_BRICKS_VERSION = '0.1.0';
const MAX_INSTANCES = 128;

function mulberry32(seed) {
  let a = (Number(seed) || 42) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export const MOTION_BRICKS = Object.freeze({
  schooling: { id: 'schooling', label: 'Schooling (Boids)', defaultCount: 32, defaultColor: [0.22, 0.78, 0.85], shape: 'tetra' },
  vortex: { id: 'vortex', label: 'Vortex (Rankine Spiral)', defaultCount: 26, defaultColor: [0.88, 0.52, 0.16], shape: 'tetra' },
  ballistics: { id: 'ballistics', label: 'Ballistics (Gravity Arcs)', defaultCount: 36, defaultColor: [0.76, 0.64, 0.48], shape: 'cube' },
  bounce: { id: 'bounce', label: 'Bounce (Damped Restitution)', defaultCount: 16, defaultColor: [0.95, 0.62, 0.76], shape: 'cube' },
  synchrony: { id: 'synchrony', label: 'Synchrony (Kuramoto Coupling)', defaultCount: 38, defaultColor: [0.98, 0.9, 0.35], shape: 'cube' },
  current: { id: 'current', label: 'Current (Sinusoidal Flow)', defaultCount: 48, defaultColor: [0.38, 0.86, 0.92], shape: 'cube' },
  'figure-eight': { id: 'figure-eight', label: 'Figure Eight (Lissajous)', defaultCount: 18, defaultColor: [0.96, 0.78, 0.22], shape: 'tetra' },
  formation: { id: 'formation', label: 'Formation (Banking V)', defaultCount: 12, defaultColor: [0.88, 0.92, 0.96], shape: 'tetra' },
  phyllotaxis: { id: 'phyllotaxis', label: 'Phyllotaxis (Golden Spiral)', defaultCount: 55, defaultColor: [0.94, 0.48, 0.66], shape: 'tetra' },
  spring: { id: 'spring', label: 'Spring (Coupled Traveling Wave)', defaultCount: 15, defaultColor: [0.68, 0.44, 0.92], shape: 'cube' },
  diffusion: { id: 'diffusion', label: 'Diffusion (Brownian Walk)', defaultCount: 34, defaultColor: [0.46, 0.92, 0.72], shape: 'cube' },
  orbit: { id: 'orbit', label: 'Orbit (Keplerian Rings)', defaultCount: 24, defaultColor: [0.64, 0.82, 0.98], shape: 'cube' },
  jet: { id: 'jet', label: 'Jet (Exhaust Cone)', defaultCount: 42, defaultColor: [0.32, 0.72, 1.0], shape: 'tetra' },
  pendulum: { id: 'pendulum', label: 'Pendulum (Sqrt-L Wave)', defaultCount: 12, defaultColor: [0.82, 0.62, 0.28], shape: 'cube' },
  convection: { id: 'convection', label: 'Convection (Thermal Plume)', defaultCount: 36, defaultColor: [0.96, 0.46, 0.22], shape: 'cube' },
  lattice: { id: 'lattice', label: 'Lattice (Radial Grid Wave)', defaultCount: 36, defaultColor: [0.66, 0.36, 0.94], shape: 'tetra' },
});

const BRICK_ALIASES = [
  ['figure-eight', /\bfigure[\s-]*eight\b|\blissajous\b/i],
  ['schooling', /\bschooling\b|\bboids?\b/i],
  ['vortex', /\bvortex\b|\bswirling wake\b/i],
  ['ballistics', /\bballistics?\b|\bparabolas?\b|\bscatter.*gravity\b/i],
  ['bounce', /\bbounce\b|\brebound\b/i],
  ['synchrony', /\bsynchrony\b|\bkuramoto\b|\bsynchronize their flashes\b/i],
  ['current', /\bcurrent\b|\bsinusoidal.*current\b/i],
  ['formation', /\bformation\b|\bbanking v\b/i],
  ['phyllotaxis', /\bphyllotaxis\b|\bgolden[\s-]*angle\b/i],
  ['spring', /\bspring\b|\btraveling wave\b/i],
  ['diffusion', /\bdiffusion\b|\brandom walk\b/i],
  ['orbit', /\borbit\b|\bkepler/i],
  ['jet', /\bjet\b|\bexhaust cone\b|\bcomet tail\b/i],
  ['pendulum', /\bpendulum\b|\bsquare root of length\b/i],
  ['convection', /\bconvection\b|\bthermal currents?\b|\bmeandering plume\b/i],
  ['lattice', /\blattice\b|\bradial wave across a square grid\b/i],
];

/**
 * Extracts a validated motion-brick specification from a Transform Milo or Cinema Grid prompt.
 */
export function parseMotionBrickFromPrompt(prompt, { seed = 42 } = {}) {
  const text = String(prompt || '');
  const explicit = text.match(/Motion system:\s*([A-Za-z -]+?)(?:\s*[—–-]\s*(\d+)\s+([^.]+))?(?:\.|$)/i);
  const searchArea = explicit ? explicit[1] : text;
  let brickId = null;
  for (const [id, re] of BRICK_ALIASES) {
    if (re.test(searchArea) || (explicit && re.test(explicit[0]))) {
      brickId = id;
      break;
    }
  }
  if (!brickId) return null;
  const meta = MOTION_BRICKS[brickId];
  const rawCount = explicit?.[2] ? Number(explicit[2]) : meta.defaultCount;
  return {
    brickId,
    label: meta.label,
    count: clamp(Math.round(rawCount || meta.defaultCount), 1, MAX_INSTANCES),
    subject: explicit?.[3]?.trim().slice(0, 120) || meta.label,
    color: meta.color || meta.defaultColor,
    seed: Number(seed) || 42,
  };
}

/**
 * Evaluates a deterministic motion brick at time `tSec` (seconds).
 * Returns an array of `{ id, position: [x,y,z], scale, emissive, matrix }` instances.
 */
export function evaluateMotionBrick(spec, tSec = 0) {
  const meta = MOTION_BRICKS[spec?.brickId];
  if (!meta) throw new Error(`Unknown motion brick: ${spec?.brickId}`);
  const count = clamp(Math.round(spec.count ?? meta.defaultCount), 1, MAX_INSTANCES);
  const t = Number.isFinite(tSec) ? Math.max(0, tSec) : 0;
  const rng = mulberry32(spec.seed ?? 42);
  const instances = [];

  for (let i = 0; i < count; i++) {
    const u = i / Math.max(1, count);
    const r1 = rng(), r2 = rng(), r3 = rng();
    let x = 0, y = 0, z = 0, scale = 0.18, emissive = 0.2;

    switch (meta.id) {
      case 'schooling': {
        const heading = t * 0.75 + u * Math.PI * 2;
        const radius = 2.4 + 0.9 * Math.sin(t * 0.9 + r1 * 6.28);
        x = Math.cos(heading) * radius + (r2 - 0.5) * 0.6;
        y = 0.8 + Math.sin(t * 1.4 + u * 8) * 0.55 + (r3 - 0.5) * 0.4;
        z = Math.sin(heading) * radius + (r1 - 0.5) * 0.6;
        scale = 0.16;
        break;
      }
      case 'vortex': {
        const rad = 0.6 + r1 * 3.2;
        const omega = 2.6 / (0.5 + rad); // faster inner turns
        const ang = r2 * Math.PI * 2 + t * omega;
        x = Math.cos(ang) * rad;
        y = ((r3 * 3.0 + t * 0.45) % 3.2) - 0.4;
        z = Math.sin(ang) * rad;
        scale = 0.14;
        break;
      }
      case 'ballistics': {
        const period = 1.6 + r1 * 0.8;
        const lt = (t + r2 * period) % period;
        const vx = (r1 - 0.5) * 3.6, vz = (r3 - 0.5) * 3.6, vy = 2.6 + r2 * 2.2;
        x = vx * lt;
        y = Math.max(0, vy * lt - 4.9 * lt * lt);
        z = vz * lt;
        scale = 0.12;
        break;
      }
      case 'bounce': {
        const hopT = (t + u * 0.6) % 2.4;
        const decay = Math.exp(-0.55 * hopT);
        x = (r1 - 0.5) * 4.5;
        y = Math.abs(Math.sin(hopT * Math.PI * 1.8)) * 2.2 * decay;
        z = (r2 - 0.5) * 4.5;
        scale = 0.15;
        break;
      }
      case 'synchrony': {
        // Kuramoto-style phase convergence as t increases
        const coupling = Math.min(1, t * 0.25);
        const initPhase = r1 * Math.PI * 2;
        const phase = initPhase * (1 - coupling) + t * 2.6;
        x = (r1 - 0.5) * 5.2;
        y = 0.6 + r2 * 2.6 + Math.sin(t + r3 * 6) * 0.2;
        z = (r3 - 0.5) * 5.2;
        emissive = 0.15 + 0.85 * Math.pow(0.5 + 0.5 * Math.sin(phase), 2);
        scale = 0.1 + emissive * 0.08;
        break;
      }
      case 'current': {
        const layer = (r2 - 0.5) * 2.4;
        x = (((r1 * 8 - 4) + t * (0.8 + 0.35 * Math.sin(layer))) + 4) % 8 - 4;
        y = 1.2 + layer + 0.35 * Math.sin(x * 1.1 + t * 1.3);
        z = (r3 - 0.5) * 4.2;
        scale = 0.11;
        break;
      }
      case 'figure-eight': {
        const ph = t * 1.6 + u * Math.PI * 2;
        x = 2.6 * Math.sin(ph);
        y = 1.4 + 0.7 * Math.sin(ph * 1.5);
        z = 1.8 * Math.sin(2 * ph);
        scale = 0.14;
        emissive = 0.45;
        break;
      }
      case 'formation': {
        const rank = Math.floor(i / 2);
        const side = i % 2 === 0 ? 1 : -1;
        x = side * (rank + 0.5) * 0.65;
        y = 2.2 + 0.28 * Math.sin(t * 3.8 - rank * 0.5);
        z = -rank * 0.75 + ((t * 1.2) % 4) - 2;
        scale = 0.18;
        break;
      }
      case 'phyllotaxis': {
        const golden = 2.399963229728653; // 137.508 deg in rad
        const unfurl = 0.35 + 0.65 * Math.min(1, t * 0.45);
        const rad = Math.sqrt(i + 1) * 0.34 * unfurl;
        const ang = i * golden + t * 0.25;
        x = Math.cos(ang) * rad;
        y = 0.4 + 0.18 * Math.sin(rad * 1.6 - t * 2.0);
        z = Math.sin(ang) * rad;
        scale = 0.14;
        break;
      }
      case 'spring': {
        x = (u - 0.5) * 5.6;
        y = 1.2 + 0.75 * Math.sin(u * Math.PI * 3 - t * 3.2);
        z = 0.35 * Math.cos(u * Math.PI * 2 - t * 2.4);
        scale = 0.16;
        break;
      }
      case 'diffusion': {
        const steps = Math.max(1, Math.round(t * 12));
        const spread = Math.sqrt(steps) * 0.28;
        x = (r1 - 0.5) * 2 * spread + Math.sin(t * 1.7 + i) * 0.18;
        y = 0.5 + r2 * spread * 0.8;
        z = (r3 - 0.5) * 2 * spread + Math.cos(t * 1.5 + i) * 0.18;
        scale = 0.11;
        emissive = 0.55;
        break;
      }
      case 'orbit': {
        const rad = 1.4 + u * 2.8;
        const omega = 3.2 * Math.pow(rad, -1.5); // Keplerian speed
        const ang = r1 * Math.PI * 2 + t * omega;
        const tilt = 0.38;
        x = Math.cos(ang) * rad;
        y = Math.sin(ang) * rad * Math.sin(tilt) + 1.2;
        z = Math.sin(ang) * rad * Math.cos(tilt);
        scale = 0.13;
        break;
      }
      case 'jet': {
        const lt = (t * 1.4 + r1) % 1.0;
        const spread = 0.25 + lt * 1.45;
        const ang = r2 * Math.PI * 2;
        x = Math.cos(ang) * spread * r3;
        y = 2.6 - lt * 3.4;
        z = Math.sin(ang) * spread * r3;
        scale = 0.14 * (1 - 0.5 * lt);
        emissive = 0.8 * (1 - 0.6 * lt);
        break;
      }
      case 'pendulum': {
        const L = 0.6 + u * 1.8;
        const omega = Math.sqrt(9.81 / L);
        const theta = 0.65 * Math.sin(omega * t);
        x = (u - 0.5) * 4.4;
        y = 2.8 - L * Math.cos(theta);
        z = L * Math.sin(theta);
        scale = 0.16;
        break;
      }
      case 'convection': {
        const lt = (t * 0.5 + r1) % 1.0;
        const swirl = t * 1.4 + r2 * 6.28;
        const rad = 0.35 + lt * 1.3;
        x = Math.cos(swirl) * rad;
        y = 0.2 + lt * 3.6;
        z = Math.sin(swirl) * rad;
        scale = 0.12 + lt * 0.12;
        emissive = 0.65 * (1 - 0.4 * lt);
        break;
      }
      case 'lattice': {
        const side = Math.ceil(Math.sqrt(count));
        const gx = (i % side) - (side - 1) / 2;
        const gz = Math.floor(i / side) - (side - 1) / 2;
        const dist = Math.hypot(gx, gz);
        x = gx * 0.72;
        y = 0.5 + 0.55 * Math.sin(dist * 1.3 - t * 3.4);
        z = gz * 0.72;
        scale = 0.18;
        emissive = 0.35 + 0.35 * Math.max(0, Math.sin(dist * 1.3 - t * 3.4));
        break;
      }
    }

    const px = Number(clamp(x, -40, 40).toFixed(4));
    const py = Number(clamp(y, -40, 40).toFixed(4));
    const pz = Number(clamp(z, -40, 40).toFixed(4));
    const s = Number(clamp(scale, 0.05, 2.0).toFixed(4));
    // Column-major 4x4 affine matrix (scale + translation) compatible with film.mjs::validFrame()
    const matrix = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, px, py, pz, 1];
    instances.push({ id: `${meta.id}_${i}`, position: [px, py, pz], scale: s, emissive: Number(emissive.toFixed(3)), matrix });
  }
  return instances;
}

// Compact unit tetrahedron geometry (4 verts, 4 tris) for Cycles frame.json injection
const UNIT_TETRA = Object.freeze({
  v: [0, 1, 0, -0.866, -0.5, 0.5, 0.866, -0.5, 0.5, 0, -0.5, -1],
  i: [0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2],
});

/**
 * Injects evaluated motion-brick instances directly into a Cinema Grid Cycles `frame.json`
 * while respecting `film.mjs::validFrame()`'s 1800-mesh cap.
 */
export function appendMotionBricksToFilmFrame(frame, brickSpec, tSec = 0) {
  if (!frame || !Array.isArray(frame.geometry) || !Array.isArray(frame.meshes) || !brickSpec) return frame;
  const instances = evaluateMotionBrick(brickSpec, tSec);
  const room = Math.max(0, 1800 - frame.meshes.length);
  if (room === 0) return frame;
  const geomIdx = frame.geometry.length;
  const nextGeometry = [...frame.geometry, { v: [...UNIT_TETRA.v], i: [...UNIT_TETRA.i] }];
  const color = brickSpec.color || MOTION_BRICKS[brickSpec.brickId]?.defaultColor || [0.4, 0.8, 1.0];
  const extraMeshes = instances.slice(0, room).map((inst) => ({
    g: geomIdx,
    matrix: inst.matrix,
    color,
    surface: [0.35, 0.15, inst.emissive],
  }));
  return {
    ...frame,
    geometry: nextGeometry,
    meshes: [...frame.meshes, ...extraMeshes],
    motionBrickApplied: { brickId: brickSpec.brickId, instanceCount: extraMeshes.length, tSec },
  };
}
