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
    'position:fixed', 'top:74px', 'right:20px', 'z-index:1200',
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
      <button id="miloLlmToggle" type="button" aria-expanded="false"
         style="display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:6px 12px;border-radius:999px;background:rgba(12,18,34,0.92);border:1px solid rgba(52,211,153,0.6);color:#d1fae5;font-weight:700;cursor:pointer;backdrop-filter:blur(8px);box-shadow:0 4px 16px rgba(0,0,0,0.35)">
        <span id="miloLlmDot" style="color:#34d399">●</span>
        <span id="miloLlmPillLabel">LLM: Qwen ▾</span>
      </button>
      <button id="miloFeedbackToggle" type="button" aria-expanded="false" aria-label="Post Sentinel Grid feedback to timeline" title="Post Sentinel Grid feedback to timeline"
         style="display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:6px 11px;border-radius:999px;background:rgba(12,18,34,0.92);border:1px solid rgba(167,139,250,0.65);color:#ede9fe;font-weight:700;cursor:pointer;backdrop-filter:blur(8px);box-shadow:0 4px 16px rgba(0,0,0,0.35)">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
        </svg>
        <span>Feedback</span>
      </button>
      <button id="miloCinemaToggle" type="button" aria-expanded="false"
         style="min-height:36px;padding:6px 12px;border-radius:999px;background:rgba(12,18,34,0.92);border:1px solid rgba(56,189,248,0.55);color:#e0f2fe;font-weight:700;cursor:pointer;backdrop-filter:blur(8px);box-shadow:0 4px 16px rgba(0,0,0,0.35)">
        Cinema Grid ▾
      </button>
    </div>
    <section id="miloFeedbackDrawer" hidden
       style="pointer-events:auto;width:min(360px, calc(100vw - 24px));background:rgba(12,18,34,0.96);color:#eef2ff;border:1px solid rgba(167,139,250,0.55);border-radius:14px;padding:12px;display:grid;gap:8px;box-shadow:0 14px 36px rgba(0,0,0,0.55);backdrop-filter:blur(10px)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <strong style="color:#c4b5fd;font-size:13px">Post Sentinel Grid Feedback</strong>
        <span style="font-size:11px;color:#94a3b8">→ Timeline</span>
      </div>
      <div style="display:flex;gap:6px">
        <select id="mcFeedbackCategory" aria-label="Feedback category" style="flex:1;min-height:36px;border-radius:9px;border:1px solid #4c1d95;background:#0f172a;color:#ede9fe;padding:0 8px;font-weight:600">
          <option value="great">👍 Highlight</option>
          <option value="idea">💡 Feature Idea</option>
          <option value="bug">⚡ Bug / Speed</option>
          <option value="cinema">🎬 Cinema / 3D</option>
          <option value="general">💬 General</option>
        </select>
        <select id="mcFeedbackRating" aria-label="Feedback rating" style="min-height:36px;border-radius:9px;border:1px solid #4c1d95;background:#0f172a;color:#f9c94c;padding:0 8px;font-weight:700">
          <option value="5">★★★★★ (5)</option>
          <option value="4">★★★★☆ (4)</option>
          <option value="3">★★★☆☆ (3)</option>
          <option value="2">★★☆☆☆ (2)</option>
          <option value="1">★☆☆☆☆ (1)</option>
        </select>
      </div>
      <textarea id="mcFeedbackText" rows="3" maxlength="4000" placeholder="Share what worked, what broke, or an idea for Sentinel Grid… (posts directly to the timeline with #SentinelGrid)"
         style="width:100%;box-sizing:border-box;border-radius:9px;border:1px solid #334155;background:#0f172a;color:#fff;padding:8px 10px;font:12.5px/1.4 system-ui,-apple-system,sans-serif;resize:vertical"></textarea>
      <button id="mcFeedbackPostBtn" type="button"
         style="min-height:38px;border-radius:9px;border:1px solid #a78bfa;background:linear-gradient(135deg,#7c3aed,#6366f1);color:#fff;font-weight:700;cursor:pointer">
        Post Feedback to Timeline
      </button>
      <div id="mcFeedbackStatus" role="status" aria-live="polite" style="font-size:11.5px;color:#cbd5e1;background:rgba(15,23,42,0.85);border:1px solid #263459;border-radius:8px;padding:7px">
        Your feedback posts directly to the Medallion XLN timeline (#SentinelGrid).
      </div>
    </section>
    <section id="miloLlmDrawer" hidden
       style="pointer-events:auto;width:min(360px, calc(100vw - 24px));background:rgba(12,18,34,0.96);color:#eef2ff;border:1px solid rgba(52,211,153,0.5);border-radius:14px;padding:12px;display:grid;gap:8px;box-shadow:0 14px 36px rgba(0,0,0,0.55);backdrop-filter:blur(10px)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <strong style="color:#34d399;font-size:13px">Bring Your Own LLM</strong>
        <span id="mcLlmStatusBadge" style="font-size:11px;padding:2px 8px;border-radius:999px;background:#064e3b;color:#a7f3d0;font-weight:700">● Ready</span>
      </div>
      <div style="font-size:11.5px;color:#94a3b8;line-height:1.35">
        Replace local Qwen with Claude, ChatGPT, Gemini, or any OpenAI-compatible model. Keys stay server-side only.
      </div>
      <form id="mcLlmForm" style="display:grid;gap:8px;margin:0">
        <select id="mcLlmProvider" aria-label="LLM provider engine" style="min-height:38px;border-radius:9px;border:1px solid #38bdf8;background:#0f172a;color:#e0f2fe;padding:0 8px;font-weight:600">
          <option value="ollama">Local Qwen (Ollama · Free Local)</option>
          <option value="anthropic">Claude (Anthropic)</option>
          <option value="openai">OpenAI API (API key)</option>
          <option value="gemini">Gemini (Google)</option>
          <option value="openai-compatible">Any LLM (OpenRouter / Groq / LM Studio / vLLM)</option>
        </select>
        <input id="mcLlmModel" type="text" placeholder="Model ID (e.g. claude-sonnet-4-20250514, gpt-4o)" style="min-height:36px;border-radius:9px;border:1px solid #334155;background:#0f172a;color:#fff;padding:0 10px;font-size:12.5px" />
        <input id="mcLlmBaseUrl" type="url" placeholder="Base URL (optional: OpenRouter / LM Studio / vLLM)" style="min-height:36px;border-radius:9px;border:1px solid #334155;background:#0f172a;color:#fff;padding:0 10px;font-size:12.5px" />
        <input id="mcLlmApiKey" type="password" autocomplete="new-password" placeholder="API Key (optional if set in server .env)" style="min-height:36px;border-radius:9px;border:1px solid #334155;background:#0f172a;color:#fff;padding:0 10px;font-size:12.5px" />
        <div style="display:flex;gap:6px">
          <button id="mcLlmSaveBtn" type="submit" style="flex:1;min-height:38px;border-radius:9px;border:1px solid #34d399;background:#065f46;color:#ecfdf5;font-weight:700;cursor:pointer">Save &amp; Activate</button>
          <button id="mcLlmResetBtn" type="button" style="min-height:38px;padding:0 10px;border-radius:9px;border:1px solid #475569;background:#1e293b;color:#cbd5e1;font-weight:600;cursor:pointer">Reset Local</button>
        </div>
      </form>
      <div id="mcLlmNote" role="status" aria-live="polite" style="font-size:11.5px;color:#cbd5e1;background:rgba(15,23,42,0.85);border:1px solid #263459;border-radius:8px;padding:7px">
        Active: Local Ollama (qwen3:4b-instruct-2507-q4_K_M)
      </div>
    </section>
    <section id="miloCinemaDrawer" hidden
       style="pointer-events:auto;width:min(360px, calc(100vw - 24px));background:rgba(12,18,34,0.95);color:#eef2ff;border:1px solid rgba(249,201,76,0.4);border-radius:14px;padding:12px;display:grid;gap:8px;box-shadow:0 14px 36px rgba(0,0,0,0.5);backdrop-filter:blur(10px)">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <strong style="color:#f9c94c;font-size:13px">Cinema Grid · Showcase · Pluggable LLM</strong>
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
        <button id="mcQwenImgBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #f472b6;background:#500724;color:#fce7f3;font-weight:600;cursor:pointer">Qwen-Image (1 XLN)</button>
        <button id="mcDinoVerifyBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #22d3ee;background:#083344;color:#cffafe;font-weight:700;cursor:pointer">DINOv3 Verify 3D</button>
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
      <div style="display:flex;gap:6px">
        <button id="mcMintNftBtn" type="button" style="flex:1;min-height:40px;padding:0 10px;border-radius:9px;border:1px solid #f9c94c;background:linear-gradient(135deg,#3b2a08,#78350f);color:#fef3c7;font-weight:700;cursor:pointer">◆ Save Experience &amp; Prompt as XLN NFT (1 XLN)</button>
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
    const el = document.getElementById('query') || document.querySelector('#composer textarea, #composer input[type="text"]');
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

  let llmCatalog = [];
  let llmActiveState = null;
  const SHORT_NAMES = { codex:'ChatGPT', ollama: 'Qwen', anthropic: 'Claude', openai: 'OpenAI API', gemini: 'Gemini', 'openai-compatible': 'Custom' };

  function updateLlmPillLabel(isOpen) {
    const shortName = SHORT_NAMES[llmActiveState?.provider] || llmActiveState?.provider || 'Qwen';
    const ready = llmActiveState ? Boolean(llmActiveState.configured) : true;
    const caret = isOpen ? '▴' : '▾';
    $('miloLlmPillLabel').textContent = ready ? `LLM: ${shortName} ${caret}` : `LLM: ${shortName} (Key) ${caret}`;
  }

  function configureFields(provider) {
    const signedIn = provider === 'codex';
    $('mcLlmModel').readOnly = signedIn;
    $('mcLlmApiKey').hidden = signedIn || provider === 'ollama';
    $('mcLlmBaseUrl').hidden = provider !== 'openai-compatible';
    $('mcLlmApiKey').value = '';
    $('mcLlmSaveBtn').textContent = signedIn ? 'Check & connect' : 'Save & activate';
  }

  function renderLlmState(active) {
    if (!active) return;
    llmActiveState = active;
    configureFields(active.provider);
    const shortName = SHORT_NAMES[active.provider] || active.provider;
    const ready = Boolean(active.configured);
    $('miloLlmDot').style.color = ready ? '#34d399' : '#fbbf24';
    updateLlmPillLabel(!$('miloLlmDrawer').hidden);
    $('mcLlmStatusBadge').textContent = ready ? '● Ready' : '○ Needs API Key';
    $('mcLlmStatusBadge').style.background = ready ? '#064e3b' : '#78350f';
    $('mcLlmStatusBadge').style.color = ready ? '#a7f3d0' : '#fde68a';
    $('mcLlmProvider').value = active.provider;
    $('mcLlmModel').value = active.model || '';
    $('mcLlmBaseUrl').value = active.provider === 'openai-compatible' ? (active.baseUrl || '') : '';
    $('miloShowcaseTag').textContent = `${shortName} · ${active.model}`;
    $('mcLlmNote').textContent = active.provider==='codex' ? 'Connected through Codex. Prompts go to OpenAI using your ChatGPT plan. Reset Local returns to Qwen.' : ready
      ? `Active: ${active.label} (${active.model})`
      : `Selected ${active.label} (${active.model}) — paste an API key above or set it in .env.`;
  }

  async function refreshLlmProvider() {
    try {
      const r = await postJson('/zeroshot/api/llm/providers');
      if (r?.ok) {
        llmCatalog = r.providers || [];
        if(llmCatalog.some(p=>p.id==='codex')&&!$('mcLlmProvider').querySelector('option[value="codex"]')){
          $('mcLlmProvider').add(new Option('ChatGPT · Codex sign-in','codex'),1);
        }
        renderLlmState(r.active);
      }
    } catch { /* standalone fallback */ }
  }

  function closeAllDrawers(exceptId) {
    for (const [drawerId, btnId, closedLabel] of [
      ['miloLlmDrawer', 'miloLlmToggle', null],
      ['miloFeedbackDrawer', 'miloFeedbackToggle', null],
      ['miloCinemaDrawer', 'miloCinemaToggle', 'Cinema Grid ▾'],
    ]) {
      if (drawerId === exceptId) continue;
      const d = $(drawerId);
      if (d) { d.hidden = true; d.style.display = 'none'; }
      const b = $(btnId);
      if (b) {
        b.setAttribute('aria-expanded', 'false');
        if (closedLabel) b.textContent = closedLabel;
      }
      if (drawerId === 'miloLlmDrawer') updateLlmPillLabel(false);
    }
  }

  $('miloLlmToggle').addEventListener('click', () => {
    const drawer = $('miloLlmDrawer');
    const opening = drawer.hidden;
    if (opening) closeAllDrawers('miloLlmDrawer');
    drawer.hidden = !opening;
    drawer.style.display = opening ? 'grid' : 'none';
    $('miloLlmToggle').setAttribute('aria-expanded', String(opening));
    updateLlmPillLabel(opening);
  });

  $('miloFeedbackToggle').addEventListener('click', () => {
    const drawer = $('miloFeedbackDrawer');
    const opening = drawer.hidden;
    if (opening) closeAllDrawers('miloFeedbackDrawer');
    drawer.hidden = !opening;
    drawer.style.display = opening ? 'grid' : 'none';
    $('miloFeedbackToggle').setAttribute('aria-expanded', String(opening));
    if (opening) $('mcFeedbackText')?.focus();
  });

  $('mcFeedbackPostBtn').addEventListener('click', async () => {
    const message = ($('mcFeedbackText')?.value || '').trim();
    if (!message) {
      $('mcFeedbackStatus').textContent = 'Please type a short feedback note before posting.';
      return;
    }
    const btn = $('mcFeedbackPostBtn');
    btn.disabled = true;
    btn.textContent = 'Posting to timeline…';
    try {
      const r = await postJson('/zeroshot/api/feedback', {
        message,
        category: $('mcFeedbackCategory').value,
        rating: Number($('mcFeedbackRating').value || 5),
        worldTitle: lastShowcaseIr?.title || '',
      });
      if (!r?.ok) throw new Error(r?.error || 'Could not post feedback');
      $('mcFeedbackText').value = '';
      if (r.publishedToTimeline && r.timelineUrl) {
        $('mcFeedbackStatus').innerHTML = '';
        const txt = document.createTextNode(r.message + ' ');
        const link = document.createElement('a');
        link.href = r.timelineUrl;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = 'View on Timeline ↗';
        link.style.cssText = 'color:#c4b5fd;font-weight:700;text-decoration:underline';
        $('mcFeedbackStatus').append(txt, link);
      } else {
        $('mcFeedbackStatus').textContent = r.message || 'Feedback saved.';
      }
    } catch (err) {
      $('mcFeedbackStatus').textContent = `Feedback error: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Post Feedback to Timeline';
    }
  });

  $('mcLlmProvider').addEventListener('change', (e) => {
    const spec = llmCatalog.find((p) => p.id === e.target.value);
    if (spec) {
      configureFields(spec.id);
      $('mcLlmNote').textContent = spec.id==='codex' ? 'Uses your Codex sign-in. Prompts go to OpenAI and count toward your plan.' : 'Save to switch providers.';
      $('mcLlmModel').value = spec.defaultModel;
      $('mcLlmBaseUrl').value = spec.id === 'openai-compatible' ? spec.defaultBaseUrl : '';
    }
  });

  $('mcLlmForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const provider = $('mcLlmProvider').value;
    const model = $('mcLlmModel').value.trim() || undefined;
    const baseUrl = $('mcLlmBaseUrl').value.trim() || undefined;
    const apiKey = $('mcLlmApiKey').value.trim() || undefined;
    $('mcLlmSaveBtn').disabled = $('mcLlmResetBtn').disabled = $('mcLlmProvider').disabled = true;
    if(provider==='codex') $('mcLlmNote').textContent = 'Checking your ChatGPT connection…';
    try {
      const r = await postJson('/zeroshot/api/llm/config', { provider, model, baseUrl, apiKey });
      if (!r?.ok) throw new Error(r?.error || 'Could not update LLM provider');
      $('mcLlmApiKey').value = '';
      renderLlmState(r.active);
      if(r.active.configured)setStatus(`LLM engine active: ${r.active.label} (${r.active.model}).`);
    } catch (err) {
      $('mcLlmNote').textContent = `Error: ${err.message}`;
    } finally {
      $('mcLlmSaveBtn').disabled = $('mcLlmResetBtn').disabled = $('mcLlmProvider').disabled = false;
    }
  });

  $('mcLlmResetBtn').addEventListener('click', async () => {
    try {
      const r = await postJson('/zeroshot/api/llm/config', { reset: true });
      if (r?.ok) {
        $('mcLlmApiKey').value = '';
        renderLlmState(r.active);
        setStatus(`Reset to ${r.active.label} (${r.active.model}).`);
      }
    } catch (err) {
      $('mcLlmNote').textContent = `Reset error: ${err.message}`;
    }
  });

  $('miloCinemaToggle').addEventListener('click', () => {
    const drawer = $('miloCinemaDrawer');
    const opening = drawer.hidden;
    if (opening) closeAllDrawers('miloCinemaDrawer');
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

  // 5b. DINOv3 Visual-Grounding & 3D Depth Verification (R0 Advisory)
  $('mcDinoVerifyBtn').addEventListener('click', async () => {
    const prompt = readMiloPrompt();
    setStatus('Running DINOv3 3D depth & visual-grounding check…');
    try {
      let frameB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
      try {
        const cvs = document.querySelector('canvas');
        if (cvs && cvs.toDataURL) frameB64 = cvs.toDataURL('image/png');
      } catch { /* tainted canvas fallback */ }
      const out = await postJson('/zeroshot/api/cinema/vision/verify', {
        imagePngBase64: frameB64,
        ir: lastShowcaseIr || null,
        prompt,
        modelId: 'dinov3-vitb16',
        allowOfflineFallback: true,
      });
      if (!out?.ok) throw new Error(out?.error || 'DINOv3 verify failed');
      const critic = out.cinemaDinoCritic ? ` · Critic ${out.cinemaDinoCritic.dinoCriticScore}%` : '';
      setStatus(`DINOv3 ${out.verdict}: ${out.groundingScore}% grounded · Depth Δ${out.depthStats?.depthDynamicRange ?? '—'}${critic} (${out.provenance}).`);
    } catch (err) {
      setStatus(`DINOv3 Verify: ${err.message}`);
    }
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
      const dv = out.visionVerification?.ok ? ` · DINOv3 ${out.visionVerification.verdict} (${out.visionVerification.groundingScore}%)` : '';
      setStatus(`Render ready (${out.provider}${kf}${dv}, ${out.status || 'queued'}).`);
      refreshWallet();
    } catch (err) { setStatus(`Render: ${err.message}`); refreshWallet(); }
  });

  // 7. Save Experience & Prompt as Medallion XLN NFT (1 XLN)
  $('mcMintNftBtn').addEventListener('click', async () => {
    const prompt = readMiloPrompt();
    setStatus('Minting Experience & Prompt NFT on Medallion XLN Smart Chain (1 XLN)…');
    try {
      let previewPngBase64 = null;
      try {
        const cvs = document.querySelector('canvas');
        if (cvs && cvs.toDataURL) previewPngBase64 = cvs.toDataURL('image/png');
      } catch { /* tainted canvas fallback */ }
      const out = await postJson('/zeroshot/api/xln/nft/mint', {
        title: lastShowcaseIr?.title || '',
        prompt,
        ir: lastShowcaseIr || null,
        previewPngBase64,
        runtime: lastShowcaseIr ? 'showcase' : 'world',
        llmEngine: $('miloShowcaseTag')?.textContent || 'local',
        includePromptPublic: false,
      });
      if (!out?.ok) throw new Error(out?.error || 'NFT mint failed');
      setStatus(`Minted XLN NFT ${out.nft.tokenId} ("${out.nft.metadata.name}", Receipt #${out.nft.receiptIndex}) — prompt & IR cryptographically anchored!`);
      refreshWallet();
    } catch (err) {
      setStatus(`XLN NFT Mint: ${err.message}`);
      refreshWallet();
    }
  });

  refreshWallet();
  refreshLlmProvider();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountMiloCinemaXlnBridge);
} else {
  mountMiloCinemaXlnBridge();
}
