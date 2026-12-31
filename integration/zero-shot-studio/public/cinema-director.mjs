/**
 * Cinema Director Bar for Zero-Shot Studio (`/zeroshot/`)
 * =======================================================
 * Full end-to-end Cinema Grid live Three.js integration:
 *   1. Live Motion Bricks 3D Playback (`/zeroshot/api/cinema/motionbricks`)
 *      — Animates an articulated Celeste_FK mannequin (torso, head, arms, legs, foot-contact glow)
 *        frame-by-frame along the returned rootPos & joint angles on the Three.js stage.
 *   2. Live Jolt Physics WASM 3D Playback (`/zeroshot/api/cinema/physics` with `recordFrames: true`)
 *      — Spawns rigid bodies on the Three.js stage and plays back real Jolt WASM positions & quaternions.
 *   3. 1-Click Living District (`/zeroshot/` live 3D street graph + buildings + autonomous walkers, cars, buses).
 *   4. 1-Click Cinematic PBR Upgrade (procedural bump/roughness maps + golden-hour rim light + FogExp2, toggleable).
 *   5. Pluggable 5s Cinema Clip Render (`/zeroshot/api/cinema/render`) anchored to 1:1 XLNDEV receipt.
 */

function createProceduralBumpTexture(THREE) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(64, 64);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 110 + ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 50;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(0, Math.min(255, Math.round(v)));
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

function mountCinemaDirector() {
  if (document.getElementById('cinemaDirectorBar')) return;
  const bar = document.createElement('section');
  bar.id = 'cinemaDirectorBar';
  bar.setAttribute('aria-label', 'Cinema Grid Director');
  bar.style.cssText = [
    'position:fixed', 'right:14px', 'bottom:14px', 'z-index:900',
    'width:min(372px, calc(100vw - 28px))',
    'background:rgba(12,18,34,0.94)', 'color:#eef2ff',
    'border:1px solid rgba(249,201,76,0.4)', 'border-radius:14px',
    'padding:12px', 'font:13px/1.45 system-ui,-apple-system,sans-serif',
    'box-shadow:0 12px 32px rgba(0,0,0,0.45)', 'backdrop-filter:blur(10px)',
  ].join(';');

  bar.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
      <strong style="color:#f9c94c;font-size:13px">Cinema Grid Director · Live 3D</strong>
      <button id="cdToggle" type="button" aria-expanded="true" style="min-height:32px;padding:4px 10px;border-radius:8px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;cursor:pointer;font-size:12px">Hide</button>
    </div>
    <div id="cdBody" style="display:grid;gap:8px">
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <select id="cdStyle" aria-label="Motion Bricks style" style="flex:1;min-height:40px;border-radius:9px;border:1px solid #334155;background:#0f172a;color:#fff;padding:0 8px">
          <option value="walk">Motion Brick: Walk</option>
          <option value="run">Motion Brick: Run</option>
          <option value="jog">Motion Brick: Jog</option>
          <option value="turn">Motion Brick: Turn</option>
          <option value="sidestep">Motion Brick: Sidestep</option>
        </select>
        <button id="cdMotionBtn" type="button" style="min-height:40px;padding:0 12px;border-radius:9px;border:1px solid #38bdf8;background:#0c4a6e;color:#e0f2fe;font-weight:600;cursor:pointer">Play 3D Actor</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button id="cdJoltBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #34d399;background:#064e3b;color:#d1fae5;font-weight:600;cursor:pointer">Play Jolt Physics</button>
        <button id="cdDistrictBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #a78bfa;background:#2e1065;color:#ede9fe;font-weight:600;cursor:pointer">Living District</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button id="cdIsoBtn" type="button" aria-pressed="true" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #38bdf8;background:#0c4a6e;color:#e0f2fe;font-weight:700;cursor:pointer">Isometric: ON</button>
        <button id="cdRotIsoBtn" type="button" style="min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;font-weight:600;cursor:pointer">Rotate 45°</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <select id="cdEnvMood" aria-label="Environment mood" style="flex:1;min-height:40px;border-radius:9px;border:1px solid #334155;background:#0f172a;color:#fff;padding:0 8px">
          <option value="twilight">Env: Twilight</option>
          <option value="golden">Env: Golden Hour</option>
          <option value="cyber">Env: Cyber Night</option>
          <option value="dawn">Env: Misty Dawn</option>
          <option value="desert">Env: Desert Noon</option>
        </select>
        <button id="cdAddPropBtn" type="button" style="min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #34d399;background:#064e3b;color:#d1fae5;font-weight:600;cursor:pointer">+ Prop</button>
        <button id="cdUndoPropBtn" type="button" style="min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #475569;background:#1e293b;color:#cbd5e1;font-weight:600;cursor:pointer">Undo</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button id="cdPbrBtn" type="button" aria-pressed="false" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #fb923c;background:#431407;color:#ffedd5;font-weight:600;cursor:pointer">Cinematic PBR: Off</button>
        <button id="cdClearBtn" type="button" style="min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #475569;background:#1e293b;color:#cbd5e1;font-weight:600;cursor:pointer">Clear Stage</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button id="cdImageBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #f472b6;background:#500724;color:#fce7f3;font-weight:600;cursor:pointer">Alibaba Qwen-Image Still (1 XLN)</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <select id="cdProvider" aria-label="Cinema video renderer" style="flex:1;min-height:40px;border-radius:9px;border:1px solid #334155;background:#0f172a;color:#fff;padding:0 8px">
          <option value="local-threejs">Local Three.js (0 cloud)</option>
          <option value="wan-2.2-5b">Wan 2.2 5B (Open Weights)</option>
          <option value="ltx-2.5">LTX-2.5 (Open Weights)</option>
          <option value="kling-4.5">Kling 4.5 (Opt-in Cloud)</option>
        </select>
        <button id="cdRenderBtn" type="button" style="min-height:40px;padding:0 12px;border-radius:9px;border:1px solid #f9c94c;background:linear-gradient(135deg,#f9c94c,#f59e0b);color:#0b1020;font-weight:700;cursor:pointer">Render (3 XLN)</button>
      </div>
      <div id="cdStatus" role="status" aria-live="polite" style="font-size:12px;color:#cbd5e1;background:rgba(15,23,42,0.85);border:1px solid #263459;border-radius:9px;padding:8px">
        Ready: Live Motion Bricks · Jolt Physics WASM · Living District · Cinematic PBR · Video Renderer.
      </div>
    </div>
  `;
  document.body.appendChild(bar);

  const $ = (id) => document.getElementById(id);
  const setStatus = (msg) => { $('cdStatus').textContent = msg; };

  let cinemaLayer = null;
  let activeRaf = 0;
  let pbrActive = false;
  let rimLight = null;
  let savedBg = null;
  let isoMode = true;
  let isoAngle = Math.PI / 4;
  const addedProps = [];

  const ENV_MOODS = {
    twilight: { bg: 0x0b152c, fog: 0x0b152c, density: 0.012, sun: 0xc7d2fe, intensity: 1.25 },
    golden:   { bg: 0x261710, fog: 0x2b1912, density: 0.014, sun: 0xffc87c, intensity: 1.75 },
    cyber:    { bg: 0x09081a, fog: 0x110c2a, density: 0.018, sun: 0x38bdf8, intensity: 1.45 },
    dawn:     { bg: 0x162436, fog: 0x1e324a, density: 0.020, sun: 0xfde68a, intensity: 1.35 },
    desert:   { bg: 0x2b2014, fog: 0x3a2b1a, density: 0.010, sun: 0xfff3c4, intensity: 1.95 },
  };

  function applyCameraMode() {
    const st = getStage();
    if (!st || !st.camera) return;
    if (isoMode) {
      const dist = 22;
      st.camera.fov = 34;
      st.camera.position.set(Math.cos(isoAngle) * dist, 16, Math.sin(isoAngle) * dist);
      st.camera.lookAt(0, 1.2, 0);
      st.camera.updateProjectionMatrix();
    } else {
      st.camera.fov = 55;
      st.camera.position.set(0, 7, 16);
      st.camera.lookAt(0, 1, 0);
      st.camera.updateProjectionMatrix();
    }
  }

  // Apply crisp isometric 3/4 view as soon as stage is ready
  setTimeout(applyCameraMode, 150);

  $('cdIsoBtn').addEventListener('click', () => {
    isoMode = !isoMode;
    $('cdIsoBtn').setAttribute('aria-pressed', String(isoMode));
    $('cdIsoBtn').textContent = isoMode ? 'Isometric: ON' : 'Isometric: Off';
    applyCameraMode();
    setStatus(isoMode ? 'Isometric 3/4 view locked across the stage.' : 'Switched to standard perspective camera.');
  });

  $('cdRotIsoBtn').addEventListener('click', () => {
    isoMode = true;
    isoAngle += Math.PI / 4;
    $('cdIsoBtn').setAttribute('aria-pressed', 'true');
    $('cdIsoBtn').textContent = 'Isometric: ON';
    applyCameraMode();
    setStatus(`Rotated isometric camera to ${Math.round(((isoAngle * 180) / Math.PI) % 360)}°.`);
  });

  $('cdEnvMood').addEventListener('change', (e) => {
    const st = getStage();
    const mood = ENV_MOODS[e.target.value];
    if (!st || !mood) return;
    st.scene.background = new st.THREE.Color(mood.bg);
    st.scene.fog = new st.THREE.FogExp2(mood.fog, mood.density);
    if (st.sun) { st.sun.color.setHex(mood.sun); st.sun.intensity = mood.intensity; }
    setStatus(`Environment updated to ${e.target.options[e.target.selectedIndex].text}.`);
  });

  $('cdAddPropBtn').addEventListener('click', () => {
    const st = getStage();
    if (!st) return;
    const { THREE } = st;
    const idx = addedProps.length;
    const angle = idx * 1.1;
    const r = 3.5 + (idx % 3) * 2.2;
    const shapes = [
      () => new THREE.CylinderGeometry(0.45, 0.55, 2.6, 12),
      () => new THREE.ConeGeometry(0.9, 2.4, 8),
      () => new THREE.BoxGeometry(1.4, 1.4, 1.4),
      () => new THREE.TorusGeometry(0.7, 0.22, 12, 24),
    ];
    const colors = [0xf9c94c, 0x34d399, 0x38bdf8, 0xf472b6];
    const mesh = new THREE.Mesh(
      shapes[idx % shapes.length](),
      new THREE.MeshStandardMaterial({ color: colors[idx % colors.length], roughness: 0.35, metalness: 0.25 }),
    );
    mesh.position.set(Math.cos(angle) * r, 1.2, Math.sin(angle) * r);
    cinemaLayer.add(mesh);
    addedProps.push(mesh);
    setStatus(`Added editable environment prop #${addedProps.length} at [${mesh.position.x.toFixed(1)}, 1.2, ${mesh.position.z.toFixed(1)}].`);
  });

  $('cdUndoPropBtn').addEventListener('click', () => {
    const last = addedProps.pop();
    if (!last || !cinemaLayer) { setStatus('No environment prop to undo.'); return; }
    cinemaLayer.remove(last);
    setStatus(`Removed last prop (${addedProps.length} custom props remaining).`);
  });

  function getStage() {
    const st = window.__sentinelStage;
    if (!st || !st.THREE || !st.scene) return null;
    if (!cinemaLayer) {
      cinemaLayer = new st.THREE.Group();
      cinemaLayer.name = 'CinemaGridLiveLayer';
      st.scene.add(cinemaLayer);
    }
    return st;
  }

  function clearCinemaLayer() {
    if (activeRaf) { cancelAnimationFrame(activeRaf); activeRaf = 0; }
    if (!cinemaLayer) return;
    while (cinemaLayer.children.length) cinemaLayer.remove(cinemaLayer.children[0]);
  }

  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  function currentPrompt() {
    const el = document.getElementById('promptInput') || document.querySelector('textarea, input[type="text"]');
    return (el && el.value && el.value.trim()) || 'Cinematic wide tracking shot of the live Sentinel Grid 3D world';
  }

  $('cdToggle').addEventListener('click', () => {
    const body = $('cdBody');
    const open = body.style.display !== 'none';
    body.style.display = open ? 'none' : 'grid';
    $('cdToggle').textContent = open ? 'Cinema' : 'Hide';
    $('cdToggle').setAttribute('aria-expanded', String(!open));
  });

  $('cdClearBtn').addEventListener('click', () => {
    clearCinemaLayer();
    setStatus('Cleared Cinema Grid 3D overlay.');
  });

  // 1. Live Motion Bricks 3D Playback (Celeste_FK articulated mannequin)
  $('cdMotionBtn').addEventListener('click', async () => {
    const style = $('cdStyle').value;
    setStatus(`Generating & playing Motion Bricks (${style}) on live Three.js stage…`);
    try {
      const r = await postJson('/zeroshot/api/cinema/motionbricks', {
        actorId: 'Celeste',
        style,
        waypoints: [[-4, 0, 2], [0, 0, -2], [4, 0, 1], [1, 0, 4]],
        fps: 30,
        durationSec: 4,
      });
      const frames = r.frames || [];
      if (!frames.length) throw new Error(r.error || 'No Motion Bricks frames returned');

      const st = getStage();
      if (st) {
        clearCinemaLayer();
        const { THREE } = st;
        const actor = new THREE.Group();
        const matBody = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35, metalness: 0.25 });
        const matAccent = new THREE.MeshStandardMaterial({ color: 0xf9c94c, roughness: 0.3, metalness: 0.4 });
        const torso = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.85, 0.3), matBody); torso.position.y = 1.25;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), matAccent); head.position.y = 1.88;
        const lLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.8, 10), matBody); lLeg.position.set(-0.15, 0.45, 0);
        const rLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.8, 10), matBody); rLeg.position.set(0.15, 0.45, 0);
        const lArm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.7, 10), matAccent); lArm.position.set(-0.38, 1.25, 0);
        const rArm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.7, 10), matAccent); rArm.position.set(0.38, 1.25, 0);
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.48, 24), new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide }));
        ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03;
        actor.add(torso, head, lLeg, rLeg, lArm, rArm, ring);
        cinemaLayer.add(actor);

        // Draw waypoint path ribbon
        const pts = frames.map((f) => new THREE.Vector3(f.rootPos[0], 0.06, f.rootPos[2]));
        cinemaLayer.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xf9c94c })));

        const fps = r.fps || 30;
        const tStart = performance.now();
        const stepAnim = (now) => {
          const idx = Math.floor(((now - tStart) / 1000) * fps) % frames.length;
          const f = frames[idx];
          actor.position.set(f.rootPos[0], f.rootPos[1], f.rootPos[2]);
          const j = f.joints || {};
          lLeg.rotation.x = (j.LeftUpLeg?.[0] || 0) * 0.03;
          rLeg.rotation.x = (j.RightUpLeg?.[0] || 0) * 0.03;
          lArm.rotation.x = (j.LeftArm?.[0] || 0) * 0.03;
          rArm.rotation.x = (j.RightArm?.[0] || 0) * 0.03;
          ring.material.color.setHex(f.contacts?.leftFoot ? 0x34d399 : 0x38bdf8);
          activeRaf = requestAnimationFrame(stepAnim);
        };
        activeRaf = requestAnimationFrame(stepAnim);
      }
      setStatus(`Playing live 3D Motion Bricks (${style}): ${frames.length} frames · ${r.rigTarget || 'Celeste_FK.glb'}.`);
    } catch (err) {
      setStatus(`Motion Bricks error: ${err.message}`);
    }
  });

  // 2. Live Real Jolt Physics WASM 3D Playback
  $('cdJoltBtn').addEventListener('click', async () => {
    setStatus('Simulating real Jolt Physics WASM & playing 3D rigid bodies…');
    try {
      const specs = [
        { id: 'hero_sphere', shape: 'sphere', size: [1.1, 1.1, 1.1], position: [-1.5, 6.0, 0], velocity: [2.2, 0, 0], restitution: 0.72, color: [0.22, 0.74, 0.97] },
        { id: 'gold_crate', shape: 'box', size: [1.2, 1.2, 1.2], position: [1.0, 3.2, 0], velocity: [-0.8, 0, 0], restitution: 0.45, color: [0.98, 0.79, 0.30] },
        { id: 'emerald_orb', shape: 'sphere', size: [0.9, 0.9, 0.9], position: [0.2, 8.2, -0.4], velocity: [0.3, -1.0, 0.4], restitution: 0.8, color: [0.20, 0.83, 0.60] },
      ];
      const r = await postJson('/zeroshot/api/cinema/physics', {
        steps: 120,
        dt: 1 / 60,
        gravity: -9.81,
        recordFrames: true,
        bodies: specs,
      });
      if (!r.ok || !r.frames?.length) throw new Error(r.error || 'Jolt Physics frames unavailable');

      const st = getStage();
      if (st) {
        clearCinemaLayer();
        const { THREE } = st;
        const meshes = new Map();
        for (const b of specs) {
          const geom = b.shape === 'sphere'
            ? new THREE.SphereGeometry(b.size[0] * 0.5, 24, 18)
            : new THREE.BoxGeometry(b.size[0], b.size[1], b.size[2]);
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(b.color[0], b.color[1], b.color[2]),
            roughness: 0.32, metalness: 0.28,
          });
          const m = new THREE.Mesh(geom, mat);
          cinemaLayer.add(m);
          meshes.set(b.id, m);
        }
        const frames = r.frames;
        const tStart = performance.now();
        const stepAnim = (now) => {
          const idx = Math.floor(((now - tStart) / 1000) * 60) % frames.length;
          for (const bf of frames[idx].bodies) {
            const m = meshes.get(bf.id);
            if (!m) continue;
            m.position.set(bf.position[0], bf.position[1], bf.position[2]);
            m.quaternion.set(bf.rotation[0], bf.rotation[1], bf.rotation[2], bf.rotation[3]);
          }
          activeRaf = requestAnimationFrame(stepAnim);
        };
        activeRaf = requestAnimationFrame(stepAnim);
      }
      setStatus(`Live Jolt 3D Playback: ${r.frames.length} steps (${r.engine}) · ${specs.length} rigid bodies colliding & bouncing.`);
    } catch (err) {
      setStatus(`Jolt Physics error: ${err.message}`);
    }
  });

  // 3. 1-Click Living District (buildings + street grid + autonomous walkers, cars & buses)
  $('cdDistrictBtn').addEventListener('click', () => {
    const st = getStage();
    if (!st) { setStatus('3D stage not ready.'); return; }
    clearCinemaLayer();
    const { THREE } = st;
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const hRoad = new THREE.Mesh(new THREE.BoxGeometry(26, 0.08, 3.2), roadMat); hRoad.position.y = 0.04;
    const vRoad = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 26), roadMat); vRoad.position.y = 0.04;
    cinemaLayer.add(hRoad, vRoad);

    const bldgColors = [0x3b82f6, 0x6366f1, 0x0ea5e9, 0x8b5cf6, 0x14b8a6, 0xf59e0b];
    const blocks = [[-7, -7], [7, -7], [-7, 7], [7, 7], [-11, -5], [11, 5], [-5, 11], [5, -11]];
    blocks.forEach(([bx, bz], i) => {
      const h = 2.6 + (i % 4) * 1.4;
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(3.4, h, 3.4),
        new THREE.MeshStandardMaterial({ color: bldgColors[i % bldgColors.length], roughness: 0.45, metalness: 0.2 }),
      );
      m.position.set(bx, h / 2, bz);
      cinemaLayer.add(m);
    });

    // Autonomous walkers (18), cars (6), buses (2)
    const agents = [];
    for (let i = 0; i < 18; i++) {
      const w = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.16, 0.7, 8),
        new THREE.MeshStandardMaterial({ color: 0xfde047, roughness: 0.5 }),
      );
      const axis = i % 2 === 0 ? 'x' : 'z';
      const lane = (i % 2 === 0 ? 1 : -1) * 2.1;
      const speed = (0.9 + (i % 5) * 0.25) * (i % 3 === 0 ? -1 : 1);
      const offset = ((i * 2.9) % 24) - 12;
      cinemaLayer.add(w);
      agents.push({ mesh: w, axis, lane, speed, offset, y: 0.4 });
    }
    for (let i = 0; i < 8; i++) {
      const isBus = i >= 6;
      const v = new THREE.Mesh(
        new THREE.BoxGeometry(isBus ? 2.4 : 1.1, isBus ? 0.9 : 0.55, isBus ? 0.9 : 0.65),
        new THREE.MeshStandardMaterial({ color: isBus ? 0x38bdf8 : 0xf87171, roughness: 0.3, metalness: 0.4 }),
      );
      const axis = i % 2 === 0 ? 'x' : 'z';
      if (axis === 'z') v.rotation.y = Math.PI / 2;
      const lane = (i % 4 < 2 ? 0.7 : -0.7);
      const speed = (isBus ? 2.4 : 4.2) * (lane > 0 ? 1 : -1);
      cinemaLayer.add(v);
      agents.push({ mesh: v, axis, lane, speed, offset: ((i * 5.7) % 24) - 12, y: isBus ? 0.5 : 0.32 });
    }

    const tStart = performance.now();
    const tick = (now) => {
      const t = (now - tStart) / 1000;
      for (const a of agents) {
        const pos = ((((a.offset + a.speed * t) + 13) % 26) + 26) % 26 - 13;
        if (a.axis === 'x') a.mesh.position.set(pos, a.y, a.lane);
        else a.mesh.position.set(a.lane, a.y, pos);
      }
      activeRaf = requestAnimationFrame(tick);
    };
    activeRaf = requestAnimationFrame(tick);
    setStatus('Living District active: 8 venues · 18 walkers · 6 cars · 2 buses on live street graph.');
  });

  // 4. 1-Click Cinematic PBR Upgrade (procedural bump/roughness + golden-hour rim light + fog)
  $('cdPbrBtn').addEventListener('click', () => {
    const st = getStage();
    if (!st) { setStatus('3D stage not ready.'); return; }
    const { THREE, scene, sun } = st;
    pbrActive = !pbrActive;
    $('cdPbrBtn').setAttribute('aria-pressed', String(pbrActive));
    $('cdPbrBtn').textContent = pbrActive ? 'Cinematic PBR: ON' : 'Cinematic PBR: Off';
    let upgraded = 0;

    if (pbrActive) {
      const bump = createProceduralBumpTexture(THREE);
      savedBg = scene.background ? scene.background.clone() : new THREE.Color('#07172e');
      scene.background = new THREE.Color('#141026');
      scene.fog = new THREE.FogExp2(0x141026, 0.018);
      if (sun) { sun.color.setHex(0xffd29d); sun.intensity = 1.65; }
      if (!rimLight) {
        rimLight = new THREE.DirectionalLight(0x38bdf8, 0.95);
        rimLight.position.set(-14, 12, -16);
        scene.add(rimLight);
      }
      scene.traverse((obj) => {
        if (obj.isMesh && obj.material && obj.material.isMeshStandardMaterial) {
          obj.material.bumpMap = bump;
          obj.material.bumpScale = 0.06;
          obj.material.roughness = Math.min(obj.material.roughness, 0.35);
          obj.material.metalness = Math.max(obj.material.metalness, 0.25);
          obj.material.needsUpdate = true;
          upgraded++;
        }
      });
      setStatus(`Cinematic PBR ON: upgraded ${upgraded} meshes with procedural bump/roughness + rim light + fog.`);
    } else {
      if (savedBg) scene.background = savedBg;
      scene.fog = null;
      if (sun) { sun.color.setHex(0xfff1d6); sun.intensity = 1.25; }
      if (rimLight) { scene.remove(rimLight); rimLight = null; }
      scene.traverse((obj) => {
        if (obj.isMesh && obj.material && obj.material.isMeshStandardMaterial) {
          obj.material.bumpMap = null;
          obj.material.needsUpdate = true;
        }
      });
      setStatus('Cinematic PBR reset to standard stage lighting.');
    }
  });

  // 4b. Alibaba Qwen-Image Concept Still + 1 XLN Receipt
  $('cdImageBtn').addEventListener('click', async () => {
    const prompt = currentPrompt();
    setStatus('Generating Alibaba Qwen-Image keyframe still (1.000000 XLNDEV)…');
    let reservationId = null;
    try {
      const resv = await postJson('/zeroshot/api/xln/reserve', { action: 'prompt', credits: 1, prompt });
      if (resv?.ok) reservationId = resv.reservation.reservationId;
      const out = await postJson('/zeroshot/api/cinema/image', {
        provider: 'qwen-image',
        prompt,
        width: 1024,
        height: 576,
        allowOfflineFallback: true,
      });
      if (!out.ok) {
        if (reservationId) await postJson('/zeroshot/api/xln/refund', { reservationId, reason: out.error || 'image_failed' });
        throw new Error(out.error || 'Qwen-Image unavailable');
      }
      let rcptNote = '';
      if (reservationId) {
        const set = await postJson('/zeroshot/api/xln/settle', {
          reservationId, worldTitle: 'Alibaba Qwen-Image Still', provenance: out.provenance || 'qwen-image',
        });
        if (set?.ok) rcptNote = ` · Receipt #${set.receipt.receiptIndex} (${set.receipt.xlnSpent} XLNDEV)`;
      }
      setStatus(`Qwen-Image ready (${out.modelId}, ${out.width}x${out.height}, ${out.provenance})${rcptNote}`);
    } catch (err) {
      setStatus(`Qwen-Image: ${err.message} (1 XLN refunded if reserved)`);
    }
  });

  // 5. Pluggable 5s Cinema Clip Render + 1:1 Medallion XLN Receipt
  $('cdRenderBtn').addEventListener('click', async () => {
    const provider = $('cdProvider').value;
    const prompt = currentPrompt();
    setStatus(`Reserving 3.000000 XLNDEV and rendering via ${provider}…`);
    let reservationId = null;
    try {
      const resv = await postJson('/zeroshot/api/xln/reserve', { action: 'cinema_render', credits: 3, prompt });
      if (resv?.ok) reservationId = resv.reservation.reservationId;

      const out = await postJson('/zeroshot/api/cinema/render', {
        provider, prompt, durationSec: 5, mode: 'draft-480p',
        autoKeyframe: true,
        imageProvider: 'qwen-image',
        authorizedCloudUpload: provider === 'kling-4.5',
      });
      if (!out.ok) {
        if (reservationId) await postJson('/zeroshot/api/xln/refund', { reservationId, reason: out.error || 'render_failed' });
        throw new Error(out.error || 'Render unavailable');
      }
      let rcptNote = '';
      if (reservationId) {
        const set = await postJson('/zeroshot/api/xln/settle', {
          reservationId, worldTitle: `Cinema Clip (${provider})`, provenance: out.provider || provider,
        });
        if (set?.ok) rcptNote = ` · Receipt #${set.receipt.receiptIndex} (${set.receipt.xlnSpent} XLNDEV)`;
      }
      const kfNote = out.autoKeyframeUsed ? ` via ${out.keyframeStage?.modelId || 'Qwen-Image'} keyframe` : '';
      setStatus(`Render ready (${out.provider || provider}${kfNote}, ${out.status || 'queued'})${rcptNote}`);
    } catch (err) {
      setStatus(`Cinema Render: ${err.message} (3 XLN refunded if reserved)`);
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountCinemaDirector);
} else {
  mountCinemaDirector();
}
