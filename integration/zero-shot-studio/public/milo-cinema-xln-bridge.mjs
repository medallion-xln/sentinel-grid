/**
 * Zero-Collision Milo Interface Bridge (`/medallion/`)
 * ====================================================
 * Cleanly mounts into Milo (`/medallion/`) without modifying any file in
 * `integration/medallion-creator/public/*`:
 *   1. Live Medallion XLN Wallet Pill (`1 Credit = 1.000000 XLNDEV` -> `/xln-wallet/`)
 *   2. Collapsible Cinema Grid Director Bar (collapsed pill by default so it never
 *      blocks Milo's composer or 3D stage):
 *        - Showcase 3D (`runtime: 'showcase'`, 8-14 entities, 0 template collapse) + 1-click Revise
 *        - Motion Bricks (`Celeste_FK`)
 *        - Real Jolt Physics WASM
 *        - Alibaba `Qwen/Qwen-Image` Concept Still (1 XLN)
 *        - 2-Stage Cinema Clip Render (`Qwen-Image` -> `renderCinemaVideo`, 3 XLN)
 */

function mountMiloCinemaXlnBridge() {
  if (document.getElementById('miloXlnCinemaDock')) return;

  const dock = document.createElement('aside');
  dock.id = 'miloXlnCinemaDock';
  dock.setAttribute('aria-label', 'Medallion XLN Wallet and Cinema Grid Director');
  dock.style.cssText = [
    'position:fixed', 'top:66px', 'right:12px', 'z-index:1200',
    'display:flex', 'flex-direction:column', 'align-items:flex-end', 'gap:8px',
    'font:13px/1.4 system-ui,-apple-system,sans-serif',
    'pointer-events:none',
  ].join(';');

  dock.innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;pointer-events:auto">
      <a id="miloXlnBadge" href="/xln-wallet/" target="_blank" rel="noopener"
         style="display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:6px 12px;border-radius:999px;background:rgba(12,18,34,0.92);border:1px solid rgba(249,201,76,0.55);color:#f9c94c;font-weight:700;text-decoration:none;backdrop-filter:blur(8px);box-shadow:0 4px 16px rgba(0,0,0,0.35)">
        <span aria-hidden="true">◆</span>
        <span id="miloXlnBalance">XLN Wallet</span>
      </a>
      <button id="miloCinemaToggle" type="button" aria-expanded="false"
         style="min-height:36px;padding:6px 12px;border-radius:999px;background:rgba(12,18,34,0.92);border:1px solid rgba(56,189,248,0.55);color:#e0f2fe;font-weight:700;cursor:pointer;backdrop-filter:blur(8px);box-shadow:0 4px 16px rgba(0,0,0,0.35)">
        Cinema Grid ▾
      </button>
    </div>
    <section id="miloCinemaDrawer" hidden
       style="pointer-events:auto;width:min(360px, calc(100vw - 24px));background:rgba(12,18,34,0.95);color:#eef2ff;border:1px solid rgba(249,201,76,0.4);border-radius:14px;padding:12px;display:grid;gap:8px;box-shadow:0 14px 36px rgba(0,0,0,0.5);backdrop-filter:blur(10px)">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <strong style="color:#f9c94c;font-size:13px">Cinema Grid · Showcase · Qwen-Image</strong>
        <span id="miloShowcaseTag" style="font-size:11px;color:#94a3b8">runtime: showcase</span>
      </div>
      <div style="display:flex;gap:6px">
        <button id="mcIsoBtn" type="button" aria-pressed="true" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #38bdf8;background:#0c4a6e;color:#e0f2fe;font-weight:700;cursor:pointer">Isometric View: ON</button>
        <select id="mcEnvMood" aria-label="Milo environment preset" style="flex:1;min-height:40px;border-radius:9px;border:1px solid #334155;background:#0f172a;color:#fff;padding:0 8px">
          <option value="twilight">Env: Twilight</option>
          <option value="golden">Env: Golden Hour</option>
          <option value="cyber">Env: Cyber Night</option>
          <option value="dawn">Env: Misty Dawn</option>
        </select>
      </div>
      <div style="display:flex;gap:6px">
        <button id="mcShowcaseBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #38bdf8;background:#0c4a6e;color:#e0f2fe;font-weight:700;cursor:pointer">Generate 3D Showcase</button>
        <button id="mcReviseBtn" type="button" disabled style="min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #a78bfa;background:#2e1065;color:#ede9fe;font-weight:600;cursor:pointer;opacity:0.55">Revise</button>
      </div>
      <div style="display:flex;gap:6px">
        <button id="mcMotionBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #38bdf8;background:#172554;color:#dbeafe;font-weight:600;cursor:pointer">Motion Bricks</button>
        <button id="mcJoltBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #34d399;background:#064e3b;color:#d1fae5;font-weight:600;cursor:pointer">Jolt Physics</button>
      </div>
      <div style="display:flex;gap:6px">
        <button id="mcQwenImgBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #f472b6;background:#500724;color:#fce7f3;font-weight:600;cursor:pointer">Alibaba Qwen-Image (1 XLN)</button>
      </div>
      <div style="display:flex;gap:6px">
        <select id="mcProvider" aria-label="Cinema video provider" style="flex:1;min-height:40px;border-radius:9px;border:1px solid #334155;background:#0f172a;color:#fff;padding:0 8px">
          <option value="local-threejs">Local Three.js</option>
          <option value="wan-2.2-5b">Wan 2.2 5B</option>
          <option value="ltx-2.5">LTX-2.5</option>
          <option value="kling-4.5">Kling 4.5 (Opt-in)</option>
        </select>
        <button id="mcRenderBtn" type="button" style="min-height:40px;padding:0 12px;border-radius:9px;border:1px solid #f9c94c;background:linear-gradient(135deg,#f9c94c,#f59e0b);color:#0b1020;font-weight:700;cursor:pointer">Render (3 XLN)</button>
      </div>
      <div id="mcStatus" role="status" aria-live="polite" style="font-size:12px;color:#cbd5e1;background:rgba(15,23,42,0.85);border:1px solid #263459;border-radius:9px;padding:8px">
        Type any brief in Milo's chat box, then click Generate 3D Showcase, Qwen-Image, or Render.
      </div>
    </section>
  `;
  document.body.appendChild(dock);

  const $ = (id) => document.getElementById(id);
  const setStatus = (msg) => { $('mcStatus').textContent = msg; };
  let lastShowcaseIr = null;

  async function postJson(url, body = {}) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  function readMiloPrompt() {
    const el = document.querySelector('#composer textarea, #composer input[type="text"], textarea, input[type="text"]');
    return (el && el.value && el.value.trim()) || 'Minimalist Japanese tea pavilion over a still koi pond at twilight';
  }

  async function refreshWallet() {
    try {
      const r = await postJson('/zeroshot/api/xln/wallet');
      if (r?.ok && r.wallet) {
        $('miloXlnBalance').textContent = `${r.wallet.creditsAvailable} XLN · Wallet ↗`;
      }
    } catch { /* standalone fallback */ }
  }

  $('miloCinemaToggle').addEventListener('click', () => {
    const drawer = $('miloCinemaDrawer');
    const opening = drawer.hidden;
    drawer.hidden = !opening;
    drawer.style.display = opening ? 'grid' : 'none';
    $('miloCinemaToggle').setAttribute('aria-expanded', String(opening));
    $('miloCinemaToggle').textContent = opening ? 'Cinema Grid ▴' : 'Cinema Grid ▾';
  });

  // 0. Isometric Camera & Editable Environment preference persisted across games
  let isoPreferred = true;
  window.__sentinelIsometricMode = true;
  $('mcIsoBtn').addEventListener('click', () => {
    isoPreferred = !isoPreferred;
    window.__sentinelIsometricMode = isoPreferred;
    $('mcIsoBtn').setAttribute('aria-pressed', String(isoPreferred));
    $('mcIsoBtn').textContent = isoPreferred ? 'Isometric View: ON' : 'Isometric View: Off';
    if (window.__sentinelStage?.camera) {
      const cam = window.__sentinelStage.camera;
      cam.fov = isoPreferred ? 34 : 55;
      cam.position.set(isoPreferred ? 16 : 0, isoPreferred ? 16 : 7, 16);
      cam.lookAt(0, 1.2, 0);
      cam.updateProjectionMatrix();
    }
    setStatus(isoPreferred ? 'Isometric 3/4 view active for games and showcases.' : 'Switched to perspective camera.');
  });
  $('mcEnvMood').addEventListener('change', async (e) => {
    const mood = e.target.value;
    const moods = {
      twilight: { background: '#0b152c', fogDensity: 0.012, sunIntensity: 1.25 },
      golden:   { background: '#261710', fogDensity: 0.014, sunIntensity: 1.75 },
      cyber:    { background: '#09081a', fogDensity: 0.018, sunIntensity: 1.45 },
      dawn:     { background: '#162436', fogDensity: 0.020, sunIntensity: 1.35 },
    };
    if (lastShowcaseIr && moods[mood]) {
      const r = await postJson('/zeroshot/api/patch', { ir: lastShowcaseIr, patch: { op: 'update_lighting', lighting: moods[mood] } });
      if (r?.ok) lastShowcaseIr = r.ir;
    }
    setStatus(`Environment lighting set to ${mood}.`);
  });

  // 1. Showcase 3D (`runtime: 'showcase'`)
  $('mcShowcaseBtn').addEventListener('click', async () => {
    const prompt = readMiloPrompt();
    setStatus(`Generating 3D Showcase (runtime: showcase) for "${prompt.slice(0, 44)}…"`);
    try {
      const r = await postJson('/zeroshot/api/generate', { runtime: 'showcase', prompt });
      if (!r.ok) throw new Error(r.validation?.errors?.[0] || r.error || 'Showcase generation failed');
      lastShowcaseIr = r.ir;
      $('mcReviseBtn').disabled = false;
      $('mcReviseBtn').style.opacity = '1';
      const rcpt = r.xlnProvenance?.receipt ? ` · Receipt #${r.xlnProvenance.receipt.receiptIndex}` : '';
      setStatus(`Showcase ready: "${r.ir.title}" (${r.validation.entityCount} entities, ${r.validation.controlCount} controls${rcpt}).`);
      refreshWallet();
    } catch (err) {
      setStatus(`Showcase error: ${err.message}`);
      refreshWallet();
    }
  });

  // 2. Scene-Graph Revision (`applyShowcasePatch`)
  $('mcReviseBtn').addEventListener('click', async () => {
    if (!lastShowcaseIr) return;
    setStatus('Applying bounded scene-graph revision (add_entity)…');
    try {
      const r = await postJson('/zeroshot/api/patch', {
        ir: lastShowcaseIr,
        patch: {
          op: 'add_entity',
          entity: {
            id: 'milo_rev_' + Date.now().toString(36).slice(-4),
            label: 'Golden Lantern Accent',
            category: 'accent',
            shape: 'cylinder',
            position: [4, 1.5, -2],
            size: [0.6, 2.2, 0.6],
            material: { color: '#f9c94c', roughness: 0.3, metalness: 0.4 },
          },
        },
      });
      if (!r.ok) throw new Error(r.error || 'Patch rejected');
      lastShowcaseIr = r.ir;
      setStatus(`Revision applied cleanly: now ${r.ir.entities.length} entities (unrelated state preserved).`);
    } catch (err) {
      setStatus(`Revision error: ${err.message}`);
    }
  });

  // 3. Motion Bricks
  $('mcMotionBtn').addEventListener('click', async () => {
    setStatus('Generating Motion Bricks (Celeste_FK)…');
    try {
      const r = await postJson('/zeroshot/api/cinema/motionbricks', { actorId: 'Celeste', style: 'walk', durationSec: 3 });
      setStatus(`Motion Bricks ready: ${r.frameCount || r.frames?.length || 90} frames · ${r.rigTarget || 'Celeste_FK.glb'}.`);
    } catch (err) { setStatus(`Motion Bricks: ${err.message}`); }
  });

  // 4. Jolt Physics WASM
  $('mcJoltBtn').addEventListener('click', async () => {
    setStatus('Running real Jolt Physics WASM…');
    try {
      const r = await postJson('/zeroshot/api/cinema/physics', {
        steps: 60, recordFrames: true,
        bodies: [{ id: 'hero', shape: 'sphere', size: [1, 1, 1], position: [0, 5, 0], restitution: 0.7 }],
      });
      setStatus(`Jolt Physics OK: ${r.frames?.length || r.steps} steps (${r.engine}).`);
    } catch (err) { setStatus(`Jolt Physics: ${err.message}`); }
  });

  // 5. Alibaba Qwen-Image Still (1 XLN)
  $('mcQwenImgBtn').addEventListener('click', async () => {
    const prompt = readMiloPrompt();
    setStatus('Generating Alibaba Qwen-Image still (1 XLN)…');
    try {
      const resv = await postJson('/zeroshot/api/xln/reserve', { action: 'prompt', credits: 1, prompt });
      const out = await postJson('/zeroshot/api/cinema/image', { provider: 'qwen-image', prompt, allowOfflineFallback: true });
      if (!out.ok) {
        if (resv?.ok) await postJson('/zeroshot/api/xln/refund', { reservationId: resv.reservation.reservationId, reason: out.error });
        throw new Error(out.error);
      }
      if (resv?.ok) await postJson('/zeroshot/api/xln/settle', { reservationId: resv.reservation.reservationId, worldTitle: 'Milo Qwen-Image Still' });
      setStatus(`Qwen-Image ready (${out.modelId}, ${out.width}x${out.height}, ${out.provenance}).`);
      refreshWallet();
    } catch (err) { setStatus(`Qwen-Image: ${err.message}`); refreshWallet(); }
  });

  // 6. 2-Stage Cinema Render (`Qwen-Image` -> `renderCinemaVideo`, 3 XLN)
  $('mcRenderBtn').addEventListener('click', async () => {
    const provider = $('mcProvider').value;
    const prompt = readMiloPrompt();
    setStatus(`Rendering 2-stage Qwen-Image -> ${provider} clip (3 XLN)…`);
    try {
      const resv = await postJson('/zeroshot/api/xln/reserve', { action: 'cinema_render', credits: 3, prompt });
      const out = await postJson('/zeroshot/api/cinema/render', {
        provider, prompt, autoKeyframe: true, imageProvider: 'qwen-image',
        authorizedCloudUpload: provider === 'kling-4.5',
      });
      if (!out.ok) {
        if (resv?.ok) await postJson('/zeroshot/api/xln/refund', { reservationId: resv.reservation.reservationId, reason: out.error });
        throw new Error(out.error);
      }
      if (resv?.ok) await postJson('/zeroshot/api/xln/settle', { reservationId: resv.reservation.reservationId, worldTitle: `Milo Cinema (${provider})` });
      const kf = out.autoKeyframeUsed ? ` via ${out.keyframeStage?.modelId}` : '';
      setStatus(`Render ready (${out.provider}${kf}, ${out.status || 'queued'}).`);
      refreshWallet();
    } catch (err) { setStatus(`Render: ${err.message}`); refreshWallet(); }
  });

  refreshWallet();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountMiloCinemaXlnBridge);
} else {
  mountMiloCinemaXlnBridge();
}
