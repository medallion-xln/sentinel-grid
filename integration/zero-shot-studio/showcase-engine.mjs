import {generationMs} from '../generation-window.mjs'
/**
 * Sentinel Grid Zero-Shot Studio — Non-Game Creative Showcase Engine (`runtime: 'showcase'`)
 * =========================================================================================
 * Fixes the three creative root causes uncovered by Zero-Shot Validation V1:
 *   1. Separates non-game visual experiences (Architecture, Storytelling, Education,
 *      Fantasy, Product Viz) from strict game-win validation (`validateWorldLaunch`).
 *   2. Uses a dedicated Visual Scene Composition prompt on a general-purpose local model
 *      (never the overfit 206-row 1.5B game LoRA), explicitly rejecting template collapse
 *      (`player_1`/`hazard_1`/`target_1`) and leaked training suffixes (`(fixed)`, `(counterfactual)`).
 *   3. Provides full bounded scene-graph creative revisions (`add_entity`, `remove_entity`,
 *      `move_entity`, `scale_entity`, `update_material`, `update_lighting`, `update_camera`)
 *      that preserve all unrelated entities and state.
 */

import { refineSpatialLayout } from './poincare-layout-refiner.mjs';
import { callStructuredLlm, resolveLlmConfig } from './llm-provider.mjs';

export const SHOWCASE_SCHEMA_VERSION = 'sentinel-showcase/v1';
export const DEFAULT_SHOWCASE_MODEL = process.env.ZEROSHOT_SHOWCASE_MODEL || 'qwen3:4b-instruct-2507-q4_K_M';
export const FALLBACK_SHOWCASE_MODEL = 'qwen2.5-coder:7b';
const DEFAULT_OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434/api/chat';

export const ALLOWED_SHOWCASE_SHAPES = Object.freeze([
  'box', 'sphere', 'cylinder', 'cone', 'torus', 'plane', 'ring', 'capsule',
]);

export const LEAKED_SUFFIX_RE = /\((fixed|counterfactual|sensory|beta|variant|v\d+)\)\s*$/i;
const BOILERPLATE_ID_RE = /^(player_1|hazard_1|target_1)$/i;

export const SHOWCASE_SYSTEM_PROMPT = `You are a 3D Creative Director & Technical Artist for Sentinel Grid Studio.
Given a visual experience brief (architectural visualization, animated storytelling, interactive educational exhibit, fantasy world, or product visualization), emit ONLY a single compact minified JSON object on one line (no markdown fences, no indentation/pretty-printing, no commentary) following sentinel-showcase/v1.

STRICT RULES:
- This is a VISUAL SHOWCASE, NOT a generic game. NEVER invent fake game hazards ("hazard_1", "Bridge Collapse", "Power Surge") or "player_1"/"target_1" placeholders.
- Emit 7 to 9 distinct, domain-accurate 3D entities that genuinely compose the requested scene (architecture, props, focal objects, terrain/pedestal, accents). Keep labels short (2-4 words) and omit optional fields unless needed so JSON stays compact and fast.
- Every entity MUST have: id (unique snake_case), label (human-readable), category ("architecture"|"focal"|"prop"|"environment"|"lighting"|"accent"), shape (one of: box, sphere, cylinder, cone, torus, plane, ring, capsule), position ([x,y,z] within [-25,25], y>=0), size ([w,h,d] each in [0.1, 20]), material ({ color: "#rrggbb", roughness: 0..1, metalness: 0..1, emissive?: "#rrggbb", opacity?: 0.1..1 }).
- Include lighting ({ background: "#rrggbb", fogColor: "#rrggbb", fogDensity: 0..0.05, ambientIntensity: 0.2..1.5, sunColor: "#rrggbb", sunIntensity: 0.4..2.5, sunPosition: [x,y,z] }).
- Include camera ({ position: [x,y,z], target: [x,y,z], fov: 30..75 }) — default to a crisp isometric 3/4 camera (position around [16, 15, 16], target [0, 1.5, 0], fov 36) unless the brief explicitly requests first-person.
- Include 2 to 4 interactive controls ({ id, key, label, effect: { type: "toggle_visibility"|"toggle_lighting"|"animate_orbit"|"explode_view"|"highlight", targetId?: string, value?: number } }).
- Include accessibility ({ ariaSummary: string, reducedMotionSafe: true }).
- NEVER append synthetic suffixes like "(fixed)", "(counterfactual)", "(beta)", or "(sensory)" to the title.

Output JSON shape:
{
  "schemaVersion": "sentinel-showcase/v1",
  "title": "Clean Descriptive Title",
  "category": "architecture|storytelling|education|fantasy|product",
  "summary": "One-sentence visual summary",
  "lighting": { "background": "#0f172a", "fogColor": "#0f172a", "fogDensity": 0.012, "ambientIntensity": 0.7, "sunColor": "#ffedd5", "sunIntensity": 1.4, "sunPosition": [12, 20, 10] },
  "camera": { "position": [10, 8, 14], "target": [0, 2, 0], "fov": 50 },
  "entities": [ ... 8 to 14 domain-accurate parts ... ],
  "controls": [ ... 2 to 4 interactive showcase controls ... ],
  "accessibility": { "ariaSummary": "...", "reducedMotionSafe": true }
}`;

function finiteVec3(v, min = -100, max = 100) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max);
}

/**
 * Validates a non-game visual showcase IR (`sentinel-showcase/v1`).
 * Rejects template collapse, leaked suffixes, unsafe URLs/scripts, and sparse <6-part stubs.
 */
export function validateShowcaseLaunch(ir) {
  const errors = [];
  if (!ir || typeof ir !== 'object') return { valid: false, errors: ['Showcase IR must be an object'] };
  if (typeof ir.title !== 'string' || !ir.title.trim()) errors.push('Missing title');
  if (LEAKED_SUFFIX_RE.test(String(ir.title || ''))) errors.push(`Leaked training suffix in title: "${ir.title}"`);

  // Security check: no executable scripts or external URLs
  const raw = JSON.stringify(ir);
  if (/<script|javascript:|eval\(|new Function|https?:\/\//i.test(raw)) {
    errors.push('Unsafe script or external URL rejected');
  }

  if (!Array.isArray(ir.entities) || ir.entities.length < 6) {
    errors.push(`Showcase requires at least 6 distinct entities (got ${Array.isArray(ir.entities) ? ir.entities.length : 0})`);
  } else if (ir.entities.length > 32) {
    errors.push(`Entity budget exceeded (${ir.entities.length} > 32)`);
  }

  const seenIds = new Set();
  let boilerplateHits = 0;
  for (const e of (ir.entities || [])) {
    if (!e || typeof e.id !== 'string' || !e.id.trim()) { errors.push('Entity missing id'); continue; }
    if (seenIds.has(e.id)) errors.push(`Duplicate entity id: ${e.id}`);
    seenIds.add(e.id);
    if (BOILERPLATE_ID_RE.test(e.id)) boilerplateHits++;
    if (!ALLOWED_SHOWCASE_SHAPES.includes(String(e.shape || '').toLowerCase())) {
      errors.push(`Entity "${e.id}" invalid shape: ${e.shape}`);
    }
    if (!finiteVec3(e.position, -60, 60)) errors.push(`Entity "${e.id}" invalid position`);
    if (!finiteVec3(e.size, 0.05, 40)) errors.push(`Entity "${e.id}" invalid size`);
  }
  if (boilerplateHits >= 2) {
    errors.push('Template collapse detected (generic player_1/hazard_1/target_1 placeholders)');
  }

  if (!ir.lighting || typeof ir.lighting !== 'object') errors.push('Missing lighting specification');
  if (!ir.camera || !finiteVec3(ir.camera.position, -120, 120) || !finiteVec3(ir.camera.target, -60, 60)) {
    errors.push('Invalid camera framing');
  }
  if (!Array.isArray(ir.controls) || ir.controls.length < 1) {
    errors.push('Showcase requires at least 1 interactive control');
  }

  return {
    valid: errors.length === 0,
    errors,
    entityCount: Array.isArray(ir.entities) ? ir.entities.length : 0,
    controlCount: Array.isArray(ir.controls) ? ir.controls.length : 0,
    templateCollapse: boilerplateHits >= 2,
    leakedTitle: LEAKED_SUFFIX_RE.test(String(ir.title || '')),
  };
}

/**
 * Normalizes minor harmless formatting quirks without hiding template collapse or low entity counts.
 */
export function normalizeShowcaseIR(ir) {
  if (!ir || typeof ir !== 'object') return ir;
  ir.schemaVersion = SHOWCASE_SCHEMA_VERSION;
  if (typeof ir.title === 'string') ir.title = ir.title.trim();
  if (!ir.lighting || typeof ir.lighting !== 'object') {
    ir.lighting = { background: '#0f172a', fogColor: '#0f172a', fogDensity: 0.012, ambientIntensity: 0.75, sunColor: '#ffedd5', sunIntensity: 1.4, sunPosition: [12, 20, 10] };
  }
  if (!ir.camera || typeof ir.camera !== 'object') {
    ir.camera = { position: [16, 15, 16], target: [0, 1.5, 0], fov: 36 };
  }
  if (Array.isArray(ir.entities)) {
    const shapeAlias = { cube: 'box', rect: 'box', cuboid: 'box', pillar: 'cylinder', column: 'cylinder', dome: 'sphere', arch: 'torus', disc: 'cylinder', disk: 'cylinder', pyramid: 'cone', tube: 'cylinder', beam: 'box', slab: 'box', platform: 'box', water: 'plane' };
    for (const e of ir.entities) {
      if (!e || typeof e !== 'object') continue;
      const sh = String(e.shape || 'box').toLowerCase();
      e.shape = ALLOWED_SHOWCASE_SHAPES.includes(sh) ? sh : (shapeAlias[sh] || 'box');
      if (!e.material || typeof e.material !== 'object') {
        e.material = { color: typeof e.color === 'string' ? e.color : '#38bdf8', roughness: 0.45, metalness: 0.2 };
      }
      if (typeof e.material.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(e.material.color)) {
        e.material.color = '#38bdf8';
      }
      if (!Array.isArray(e.size) || e.size.length !== 3) e.size = [1.5, 1.5, 1.5];
      e.size = e.size.map((n) => Math.max(0.1, Math.min(30, Number(n) || 1)));
      if (!Array.isArray(e.position) || e.position.length !== 3) e.position = [0, 1, 0];
      e.position = e.position.map((n) => Math.max(-50, Math.min(50, Number(n) || 0)));
    }
    const topo = refineSpatialLayout(ir.entities);
    ir.spatialTopology = topo.after;
  }
  if (!ir.accessibility || typeof ir.accessibility !== 'object') {
    ir.accessibility = { ariaSummary: ir.summary || ir.title || '3D Showcase', reducedMotionSafe: true };
  }
  return ir;
}

/**
 * Applies a bounded, validated scene-graph creative revision while preserving all unrelated entities.
 * Supports: add_entity, remove_entity, move_entity, scale_entity, update_material, update_lighting, update_camera.
 */
export function applyShowcasePatch(ir, patch) {
  if (!ir || typeof ir !== 'object') return { ok: false, error: 'Missing showcase IR' };
  if (!patch || typeof patch !== 'object' || !patch.op) return { ok: false, error: 'Patch requires op' };
  const next = structuredClone(ir);
  next.entities = Array.isArray(next.entities) ? next.entities : [];

  switch (patch.op) {
    case 'add_entity': {
      const ent = structuredClone(patch.entity || {});
      if (!ent.id) return { ok: false, error: 'add_entity requires entity.id' };
      if (next.entities.some((e) => e.id === ent.id)) return { ok: false, error: `Entity "${ent.id}" already exists` };
      next.entities.push(ent);
      normalizeShowcaseIR(next);
      break;
    }
    case 'remove_entity': {
      const idx = next.entities.findIndex((e) => e.id === patch.entityId);
      if (idx === -1) return { ok: false, error: `Unknown entityId: ${patch.entityId}` };
      next.entities.splice(idx, 1);
      break;
    }
    case 'move_entity': {
      const ent = next.entities.find((e) => e.id === patch.entityId);
      if (!ent) return { ok: false, error: `Unknown entityId: ${patch.entityId}` };
      if (!finiteVec3(patch.position, -60, 60)) return { ok: false, error: 'Invalid position vector' };
      ent.position = [...patch.position];
      break;
    }
    case 'scale_entity': {
      const ent = next.entities.find((e) => e.id === patch.entityId);
      if (!ent) return { ok: false, error: `Unknown entityId: ${patch.entityId}` };
      if (!finiteVec3(patch.size, 0.05, 40)) return { ok: false, error: 'Invalid size vector' };
      ent.size = [...patch.size];
      break;
    }
    case 'update_material': {
      const ent = next.entities.find((e) => e.id === patch.entityId);
      if (!ent) return { ok: false, error: `Unknown entityId: ${patch.entityId}` };
      ent.material = { ...(ent.material || {}), ...(patch.material || {}) };
      normalizeShowcaseIR(next);
      break;
    }
    case 'update_lighting': {
      next.lighting = { ...(next.lighting || {}), ...(patch.lighting || {}) };
      break;
    }
    case 'update_camera': {
      next.camera = { ...(next.camera || {}), ...(patch.camera || {}) };
      break;
    }
    default:
      return { ok: false, error: `Unsupported showcase patch op: ${patch.op}` };
  }

  const v = validateShowcaseLaunch(next);
  if (!v.valid) return { ok: false, error: v.errors[0], errors: v.errors };
  return { ok: true, ir: next, validation: v };
}

/**
 * Generates a rich multi-part 3D visual showcase via local Ollama (general-purpose model,
 * NOT the overfit 1.5B game LoRA) and validates it strictly with `validateShowcaseLaunch`.
 */
export async function generateShowcaseScene({
  prompt,
  model = DEFAULT_SHOWCASE_MODEL,
  provider,
  baseUrl,
  apiKey,
  seed = 42,
  temperature = 0.25,
  ollamaUrl = DEFAULT_OLLAMA_URL,
  timeoutMs = generationMs,
  signal,
} = {}) {
  const resolved = resolveLlmConfig({ provider, baseUrl, apiKey });
  if (resolved.provider !== 'ollama') {
    const messages = [
      { role: 'system', content: SHOWCASE_SYSTEM_PROMPT },
      { role: 'user', content: `Creative visual brief: ${String(prompt || '').trim()}\nReturn ONLY compact single-line sentinel-showcase/v1 JSON with 7-9 crisp domain-accurate entities.` },
    ];
    const llmOut = await callStructuredLlm({
      provider: resolved.provider,
      model: model && model !== DEFAULT_SHOWCASE_MODEL ? model : undefined,
      baseUrl,
      apiKey,
      messages,
      seed,
      temperature,
      numPredict: 1600,
      timeoutMs,
      signal,
    });
    if (!llmOut.ok) {
      return {
        ok: false,
        runtime: 'showcase',
        generatorProvider: llmOut.provider,
        generatorModel: llmOut.model,
        provenance: 'rejected',
        error: llmOut.error,
        latencyMs: llmOut.latencyMs,
      };
    }
    const parsed = llmOut.ir;
    normalizeShowcaseIR(parsed);
    const validation = validateShowcaseLaunch(parsed);
    return {
      ok: validation.valid,
      runtime: 'showcase',
      generatorProvider: llmOut.provider,
      generatorModel: llmOut.model,
      provenance: validation.valid ? 'generated' : 'rejected',
      ir: parsed,
      validation,
      tokensIn: llmOut.tokensIn ?? 0,
      tokensOut: llmOut.tokensOut ?? 0,
      latencyMs: llmOut.latencyMs,
    };
  }
  const t0 = performance.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(ollamaUrl, {
      method: 'POST',
      signal: signal ? AbortSignal.any([ac.signal, signal]) : ac.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        format: 'json',
        keep_alive: '10m',
        messages: [
          { role: 'system', content: SHOWCASE_SYSTEM_PROMPT },
          { role: 'user', content: `Creative visual brief: ${String(prompt || '').trim()}\nReturn ONLY compact single-line sentinel-showcase/v1 JSON with 7-9 crisp domain-accurate entities.` },
        ],
        options: { temperature, seed, num_predict: 1600, num_ctx: 2048 },
      }),
    });
    if (!res.ok) {
      if (res.status === 404 && model !== FALLBACK_SHOWCASE_MODEL) {
        clearTimeout(timer);
        return generateShowcaseScene({ prompt, model: FALLBACK_SHOWCASE_MODEL, seed, temperature, ollamaUrl, timeoutMs, signal });
      }
      return { ok: false, error: `Ollama HTTP ${res.status}`, latencyMs: Number((performance.now() - t0).toFixed(1)) };
    }
    const data = await res.json();
    const rawText = data.message?.content || '';
    const parsed = JSON.parse(rawText);
    normalizeShowcaseIR(parsed);
    const validation = validateShowcaseLaunch(parsed);
    return {
      ok: validation.valid,
      runtime: 'showcase',
      generatorModel: model,
      provenance: validation.valid ? 'generated' : 'rejected',
      ir: parsed,
      validation,
      tokensIn: data.prompt_eval_count ?? 0,
      tokensOut: data.eval_count ?? 0,
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } catch (err) {
    return {
      ok: false,
      runtime: 'showcase',
      generatorModel: model,
      provenance: 'rejected',
      error: err.name === 'AbortError' ? 'Local showcase generation timeout' : err.message,
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  } finally {
    clearTimeout(timer);
  }
}
