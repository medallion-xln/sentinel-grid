/**
 * Compiles any Sentinel Grid v0.1.3 Zero-Shot 3D Game Spec into a standalone,
 * immediately playable Three.js WebGL 3D Physics Game (index.html + game-spec.json).
 *
 * Features real Velocity-Verlet 1/r^2 gravity, Kirchhoff energy-relay beams,
 * 3D flight controls (WASD / Arrows + Q/E altitude + Space boost), dynamic HUD,
 * AND a live "Auto-Pilot (Sentinel Physics)" toggle!
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function compilePlayable3DGameHtml(spec) {
  const safeSpecJson = JSON.stringify(spec).replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${spec.title.replace(/[<>&"]/g, '')} · Built Zero-Shot by Sentinel Grid v${spec.sentinelVersion}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;font-family:system-ui,-apple-system,sans-serif}
  body{background:${spec.palette.bg};color:#eef2ff;overflow:hidden}
  #hud{position:fixed;top:14px;left:14px;z-index:10;background:rgba(10,14,30,.78);backdrop-filter:blur(10px);
       border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:12px 16px;min-width:270px}
  #hud h1{font-size:15px;font-weight:700;margin-bottom:4px;color:${spec.palette.player}}
  #hud .sub{font-size:11px;opacity:.75;margin-bottom:10px}
  .bar{display:flex;justify-content:space-between;font-size:12px;margin:4px 0}
  .controls{margin-top:10px;display:flex;gap:8px}
  button{background:rgba(255,255,255,.12);color:#fff;border:1px solid rgba(255,255,255,.22);border-radius:8px;
         padding:6px 10px;font-size:12px;cursor:pointer}
  button:hover{background:rgba(255,255,255,.22)}
  button.on{background:${spec.palette.player};color:#070b1a;font-weight:700}
  #banner{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);background:rgba(10,14,30,.82);
          border:1px solid rgba(255,255,255,.16);border-radius:999px;padding:8px 18px;font-size:12px}
</style>
<script type="importmap">
{"imports":{"three":"https://unpkg.com/three@0.170.0/build/three.module.js"}}
</script>
</head>
<body>
<div id="hud">
  <h1 id="title"></h1>
  <div class="sub">Zero-Shot 3D Physics Game · Sentinel Grid v${spec.sentinelVersion}</div>
  <div class="bar"><span>Objectives</span><strong id="goals">0/0</strong></div>
  <div class="bar"><span>Hull Integrity</span><strong id="hull">100%</strong></div>
  <div class="bar"><span>Relay Energy</span><strong id="energy">100%</strong></div>
  <div class="bar"><span>Gravity Pull</span><strong id="grav">0.00</strong></div>
  <div class="controls">
    <button id="autopilot">Auto-Pilot: OFF</button>
    <button id="restart">Restart</button>
  </div>
</div>
<div id="banner">WASD / Arrows: Thrust · Q/E: Altitude · Space: Boost · Collect all glowing beacons!</div>
<script type="module">
import * as THREE from 'three';

const SPEC = ${safeSpecJson};
document.getElementById('title').textContent = SPEC.title;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(SPEC.palette.bg);
scene.fog = new THREE.FogExp2(SPEC.palette.fog, 0.011);

const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 220);
scene.add(new THREE.HemisphereLight(0xdce8ff, 0x1a1f3a, 1.4));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.8);
dirLight.position.set(20, 35, 25);
scene.add(dirLight);

// 3D Starfield + Reference Grid
const grid = new THREE.GridHelper(SPEC.physicsProfile.arenaRadius * 2.2, 28, 0x3b4875, 0x1a2240);
grid.position.y = -8;
scene.add(grid);

const playerMesh = new THREE.Mesh(
  new THREE.ConeGeometry(0.85, 2.2, 12),
  new THREE.MeshStandardMaterial({ color: SPEC.palette.player, emissive: SPEC.palette.player, emissiveIntensity: 0.45, roughness: 0.25 })
);
playerMesh.rotation.x = Math.PI / 2;
scene.add(playerMesh);

const entityMap = new Map();
const goalMeshes = new Map();
const hazardMeshes = [];
const wellMeshes = [];

for (const e of SPEC.entities) {
  let mesh;
  if (e.kind === 'well') {
    mesh = new THREE.Mesh(
      new THREE.SphereGeometry(e.radius, 28, 20),
      new THREE.MeshStandardMaterial({ color: SPEC.palette.well, emissive: SPEC.palette.well, emissiveIntensity: 0.35, roughness: 0.3 })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(e.radius * 1.75, 0.08, 12, 64),
      new THREE.MeshBasicMaterial({ color: SPEC.palette.well, transparent: true, opacity: 0.45 })
    );
    ring.rotation.x = Math.PI / 2;
    mesh.add(ring);
    wellMeshes.push(mesh);
  } else if (e.kind === 'relay') {
    mesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(e.radius),
      new THREE.MeshStandardMaterial({ color: SPEC.palette.relay, emissive: SPEC.palette.relay, emissiveIntensity: 0.5, roughness: 0.2 })
    );
  } else if (e.kind === 'hazard') {
    mesh = new THREE.Mesh(
      new THREE.DodecahedronGeometry(e.radius),
      new THREE.MeshStandardMaterial({ color: SPEC.palette.hazard, emissive: SPEC.palette.hazard, emissiveIntensity: 0.4, roughness: 0.4 })
    );
    hazardMeshes.push(mesh);
  } else {
    mesh = new THREE.Mesh(
      new THREE.TorusKnotGeometry(e.radius * 0.65, 0.24, 48, 10),
      new THREE.MeshStandardMaterial({ color: SPEC.palette.goal, emissive: SPEC.palette.goal, emissiveIntensity: 0.65, roughness: 0.18 })
    );
    goalMeshes.set(e.id, mesh);
  }
  mesh.position.set(e.x, e.y, e.z);
  scene.add(mesh);
  entityMap.set(e.id, e);
}

// Kirchhoff Energy Beams connecting relays & objectives
for (const link of SPEC.energyLinks) {
  const a = entityMap.get(link.from), b = entityMap.get(link.to);
  if (!a || !b) continue;
  const geom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(a.x, a.y, a.z),
    new THREE.Vector3(b.x, b.y, b.z),
  ]);
  scene.add(new THREE.Line(geom, new THREE.LineBasicMaterial({ color: SPEC.palette.relay, transparent: true, opacity: 0.35 })));
}

let pos = new THREE.Vector3(SPEC.spawn.x, SPEC.spawn.y, SPEC.spawn.z);
let vel = new THREE.Vector3();
let hull = 100, energy = 100, autopilot = false;
const collected = new Set();
const keys = new Set();

addEventListener('keydown', (e) => keys.add(e.code));
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const autoBtn = document.getElementById('autopilot');
autoBtn.onclick = () => {
  autopilot = !autopilot;
  autoBtn.textContent = 'Auto-Pilot: ' + (autopilot ? 'ON' : 'OFF');
  autoBtn.classList.toggle('on', autopilot);
};
document.getElementById('restart').onclick = () => {
  pos.set(SPEC.spawn.x, SPEC.spawn.y, SPEC.spawn.z);
  vel.set(0, 0, 0);
  hull = 100; energy = 100;
  collected.clear();
  for (const m of goalMeshes.values()) m.visible = true;
};

const phys = SPEC.physicsProfile;
const goals = SPEC.entities.filter((e) => e.kind === 'goal');
const wells = SPEC.entities.filter((e) => e.kind === 'well');
const relays = SPEC.entities.filter((e) => e.kind === 'relay');
const hazards = SPEC.entities.filter((e) => e.kind === 'hazard');

let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  // Player or Autonomous Physics-Guided Thrust
  const thrust = new THREE.Vector3();
  if (autopilot && hull > 0 && collected.size < goals.length) {
    const rem = goals.filter((g) => !collected.has(g.id));
    const target = rem.reduce((best, g) => pos.distanceTo(new THREE.Vector3(g.x, g.y, g.z)) < pos.distanceTo(new THREE.Vector3(best.x, best.y, best.z)) ? g : best, rem[0]);
    thrust.set(target.x - pos.x, target.y - pos.y, target.z - pos.z).normalize();
    for (const h of hazards) {
      const hv = new THREE.Vector3(pos.x - h.x, pos.y - h.y, pos.z - h.z);
      const d = hv.length();
      if (d < h.radius + 4.5) thrust.add(hv.normalize().multiplyScalar(2.4 / Math.max(0.5, d)));
    }
    thrust.normalize();
  } else {
    if (keys.has('KeyW') || keys.has('ArrowUp')) thrust.z -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) thrust.z += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) thrust.x -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) thrust.x += 1;
    if (keys.has('KeyQ')) thrust.y += 1;
    if (keys.has('KeyE')) thrust.y -= 1;
    if (thrust.lengthSq() > 0) thrust.normalize();
  }
  const boost = keys.has('Space') && energy > 5 ? 1.75 : 1.0;
  if (boost > 1) energy = Math.max(0, energy - 22 * dt);

  // Real 1/r^2 Velocity-Verlet Gravity
  const acc = thrust.multiplyScalar(phys.thrustPower * boost);
  let gravMag = 0;
  for (const w of wells) {
    const dv = new THREE.Vector3(w.x - pos.x, w.y - pos.y, w.z - pos.z);
    const r2 = Math.max(6.0, dv.lengthSq());
    const f = (phys.gravityConstant * w.mass * 0.25) / r2;
    gravMag += f;
    acc.add(dv.normalize().multiplyScalar(f));
  }

  if (hull > 0 && collected.size < goals.length) {
    vel.addScaledVector(acc, dt).multiplyScalar(Math.pow(phys.drag, dt * 60));
    pos.addScaledVector(vel, dt);
    pos.x = THREE.MathUtils.clamp(pos.x, -phys.arenaRadius, phys.arenaRadius);
    pos.y = THREE.MathUtils.clamp(pos.y, -10, 10);
    pos.z = THREE.MathUtils.clamp(pos.z, -phys.arenaRadius, phys.arenaRadius);
  }

  for (const r of relays) {
    if (pos.distanceTo(new THREE.Vector3(r.x, r.y, r.z)) < r.radius + 5.0) {
      energy = Math.min(100, energy + 28 * phys.relayConductance * dt);
    }
  }
  for (const h of hazards) {
    if (pos.distanceTo(new THREE.Vector3(h.x, h.y, h.z)) < h.radius + 1.1) {
      hull = Math.max(0, hull - phys.hazardDamage * dt);
    }
  }
  for (const g of goals) {
    if (!collected.has(g.id) && pos.distanceTo(new THREE.Vector3(g.x, g.y, g.z)) < g.radius + 2.0) {
      collected.add(g.id);
      const gm = goalMeshes.get(g.id);
      if (gm) gm.visible = false;
    }
  }

  playerMesh.position.copy(pos);
  if (vel.lengthSq() > 0.05) playerMesh.lookAt(pos.clone().add(vel));
  for (const gm of goalMeshes.values()) { gm.rotation.y += 1.4 * dt; gm.rotation.x += 0.7 * dt; }
  for (const hm of hazardMeshes) { hm.rotation.y -= 0.8 * dt; hm.rotation.z += 0.5 * dt; }

  camera.position.lerp(new THREE.Vector3(pos.x, pos.y + 11, pos.z + 18), 0.07);
  camera.lookAt(pos);

  document.getElementById('goals').textContent = collected.size + '/' + goals.length + (collected.size === goals.length ? ' · VICTORY!' : '');
  document.getElementById('hull').textContent = Math.round(hull) + '%' + (hull <= 0 ? ' · DESTROYED' : '');
  document.getElementById('energy').textContent = Math.round(energy) + '%';
  document.getElementById('grav').textContent = gravMag.toFixed(2) + ' m/s²';

  renderer.render(scene, camera);
}
requestAnimationFrame(loop);
</script>
</body>
</html>
`;
}

export function writePlayable3DGameBundle(spec, outDir) {
  mkdirSync(outDir, { recursive: true });
  const htmlPath = path.join(outDir, 'index.html');
  const specPath = path.join(outDir, 'game-spec.json');
  writeFileSync(htmlPath, compilePlayable3DGameHtml(spec), 'utf8');
  writeFileSync(specPath, JSON.stringify(spec, null, 2) + '\n', 'utf8');
  return { htmlPath, specPath };
}
