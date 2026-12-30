/**
 * Sentinel Grid Zero-Shot Studio — Versioned Declarative IR, Validator,
 * Typed Patch Engine & Deterministic Headless Simulator (`sentinel.zeroshot-ir.v1`)
 * =================================================================================
 * Strictly declarative — NEVER executes generated JS, HTML, shaders, shell, imports,
 * or remote URLs. All worlds are independently replayable from (ir, seed).
 */
// Same deterministic digest in the browser and the headless simulator.
import { sha256 } from '../user-led-studio/public/noble/sha2.js';
import { bytesToHex } from '../user-led-studio/public/noble/utils.js';

export const IR_VERSION = 'sentinel.zeroshot-ir.v1';

export const ALLOWED_DOMAINS = Object.freeze(['game', 'simulation', 'data', 'math', 'writing']);
export const ALLOWED_SHAPES = Object.freeze(['box', 'sphere', 'cylinder', 'cone', 'torus', 'plane']);
export const ALLOWED_ROLES = Object.freeze([
  'player', 'target', 'hazard', 'node', 'edge', 'vertex', 'scene', 'vehicle', 'resource', 'landmark', 'bridge',
]);
export const ALLOWED_DEP_KINDS = Object.freeze([
  'requires', 'triggers', 'connects', 'blocks', 'invalidates', 'depends_on', 'supplies',
]);
export const ALLOWED_TRIGGERS = Object.freeze(['tick', 'action', 'collision', 'edit', 'drag']);
export const ALLOWED_OPS = Object.freeze([
  'add', 'set', 'clamp', 'toggle', 'invalidate', 'propagate', 'move', 'win', 'lose', 'filter',
  'reveal_timer', 'emit_audio_cue', 'emit_visual_cue',
]);

export const WORK_BUDGET = Object.freeze({
  maxEntities: 48,
  maxDependencies: 96,
  maxResources: 16,
  maxRules: 32,
  maxControls: 16,
  maxOpsPerFrame: 128,
  coordBound: 200,
});

const FORBIDDEN_CODE_RE = /<script|javascript:|eval\s*\(|new\s+Function|import\s*\(|require\s*\(|fetch\s*\(|https?:\/\/|\bon[a-z]+\s*=/i;

export function hashObject(obj) {
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(obj))));
}

function scanStringsForForbidden(obj, pathStr = '$', errors = []) {
  if (typeof obj === 'string') {
    if (FORBIDDEN_CODE_RE.test(obj)) {
      errors.push(`Forbidden code/URL pattern at ${pathStr}`);
    }
    return errors;
  }
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => scanStringsForForbidden(v, `${pathStr}[${i}]`, errors));
  } else if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      scanStringsForForbidden(v, `${pathStr}.${k}`, errors);
    }
  }
  return errors;
}

/**
 * Validates a declarative `sentinel.zeroshot-ir.v1` document.
 * Checks forbidden code/URLs, finite bounds, valid references, spawn safety,
 * resource conservation bounds, non-trivial topology/rules, and per-frame work budget.
 */
export function validateIR(ir) {
  const errors = [];
  if (!ir || typeof ir !== 'object') {
    return { valid: false, errors: ['IR must be a JSON object'] };
  }
  scanStringsForForbidden(ir, '$', errors);

  if (ir.irVersion !== IR_VERSION) errors.push(`irVersion must be "${IR_VERSION}"`);
  if (!ALLOWED_DOMAINS.includes(ir.domain)) errors.push(`Invalid domain: ${ir.domain}`);
  if (typeof ir.title !== 'string' || !ir.title.trim()) errors.push('Missing non-empty title');
  if (typeof ir.objective !== 'string' || !ir.objective.trim()) errors.push('Missing non-empty objective');

  // If the model explicitly requests clarification or rejects an unsupported/contradictory request
  if (ir.status === 'clarification' || ir.status === 'unsupported') {
    if (typeof ir.clarificationQuestion !== 'string' || !ir.clarificationQuestion.trim()) {
      errors.push('Clarification/unsupported IR must include a non-empty clarificationQuestion');
    }
    return { valid: errors.length === 0, errors, isClarification: true };
  }

  const entities = Array.isArray(ir.entities) ? ir.entities : [];
  const dependencies = Array.isArray(ir.dependencies) ? ir.dependencies : [];
  const resources = Array.isArray(ir.resources) ? ir.resources : [];
  const controls = Array.isArray(ir.controls) ? ir.controls : [];
  const rules = Array.isArray(ir.rules) ? ir.rules : [];

  if (entities.length < 2) errors.push('Must define at least 2 entities for meaningful topology');
  if (entities.length > WORK_BUDGET.maxEntities) errors.push(`Entity count exceeds budget (${WORK_BUDGET.maxEntities})`);
  if (dependencies.length > WORK_BUDGET.maxDependencies) errors.push(`Dependency count exceeds budget (${WORK_BUDGET.maxDependencies})`);
  if (resources.length > WORK_BUDGET.maxResources) errors.push(`Resource count exceeds budget (${WORK_BUDGET.maxResources})`);
  if (rules.length < 1) errors.push('Must define at least 1 declarative rule');
  if (rules.length > WORK_BUDGET.maxRules) errors.push(`Rule count exceeds budget (${WORK_BUDGET.maxRules})`);
  if (controls.length < 1) errors.push('Must define at least 1 interactive control');
  if (controls.length > WORK_BUDGET.maxControls) errors.push(`Control count exceeds budget (${WORK_BUDGET.maxControls})`);

  const entityIds = new Set();
  const players = [];
  const hazards = [];
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || typeof e.id !== 'string' || !e.id.trim()) {
      errors.push(`Entity[${i}] missing valid id`);
      continue;
    }
    if (entityIds.has(e.id)) errors.push(`Duplicate entity id: ${e.id}`);
    entityIds.add(e.id);
    if (!ALLOWED_SHAPES.includes(e.shape)) errors.push(`Entity ${e.id} invalid shape: ${e.shape}`);
    if (!ALLOWED_ROLES.includes(e.role)) errors.push(`Entity ${e.id} invalid role: ${e.role}`);
    if (!Array.isArray(e.position) || e.position.length !== 3 || e.position.some((n) => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > WORK_BUDGET.coordBound)) {
      errors.push(`Entity ${e.id} position must be 3 finite numbers within [-${WORK_BUDGET.coordBound}, ${WORK_BUDGET.coordBound}]`);
    }
    if (!Array.isArray(e.size) || e.size.length !== 3 || e.size.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > 60)) {
      errors.push(`Entity ${e.id} size must be 3 positive finite numbers <= 60`);
    }
    if (e.role === 'player') players.push(e);
    if (e.role === 'hazard') hazards.push(e);
  }

  // Spawn safety: player must not spawn overlapping a hazard
  for (const p of players) {
    for (const h of hazards) {
      if (Array.isArray(p.position) && Array.isArray(h.position)) {
        const dist = Math.hypot(p.position[0] - h.position[0], p.position[1] - h.position[1], p.position[2] - h.position[2]);
        if (dist < 1.2) errors.push(`Spawn safety violation: player ${p.id} overlaps hazard ${h.id}`);
      }
    }
  }

  // Resource conservation bounds
  const resourceIds = new Set();
  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    if (!r || typeof r.id !== 'string' || !r.id.trim()) {
      errors.push(`Resource[${i}] missing valid id`);
      continue;
    }
    if (resourceIds.has(r.id)) errors.push(`Duplicate resource id: ${r.id}`);
    resourceIds.add(r.id);
    if (typeof r.unit !== 'string' || !r.unit.trim()) errors.push(`Resource ${r.id} missing unit`);
    for (const k of ['min', 'max', 'initial']) {
      if (typeof r[k] !== 'number' || !Number.isFinite(r[k])) errors.push(`Resource ${r.id}.${k} must be finite number`);
    }
    if (r.min > r.max || r.initial < r.min || r.initial > r.max) {
      errors.push(`Resource ${r.id} violates conservation bounds: min(${r.min}) <= initial(${r.initial}) <= max(${r.max})`);
    }
  }

  // Dependency reference validation
  for (let i = 0; i < dependencies.length; i++) {
    const d = dependencies[i];
    if (!entityIds.has(d?.from) && !resourceIds.has(d?.from)) errors.push(`Dependency[${i}].from unknown ref: ${d?.from}`);
    if (!entityIds.has(d?.to) && !resourceIds.has(d?.to)) errors.push(`Dependency[${i}].to unknown ref: ${d?.to}`);
    if (!ALLOWED_DEP_KINDS.includes(d?.kind)) errors.push(`Dependency[${i}].kind invalid: ${d?.kind}`);
  }

  // Rule & per-frame work budget validation
  let totalEffects = 0;
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (!r || typeof r.id !== 'string') errors.push(`Rule[${i}] missing id`);
    if (!ALLOWED_TRIGGERS.includes(r?.trigger)) errors.push(`Rule ${r?.id} invalid trigger: ${r?.trigger}`);
    const effs = Array.isArray(r?.effects) ? r.effects : [];
    if (!effs.length) errors.push(`Rule ${r?.id} must have at least 1 effect`);
    totalEffects += effs.length;
    for (const ef of effs) {
      if (!ALLOWED_OPS.includes(ef?.op)) errors.push(`Rule ${r?.id} invalid op: ${ef?.op}`);
    }
  }
  if (totalEffects > WORK_BUDGET.maxOpsPerFrame) {
    errors.push(`Total rule effects (${totalEffects}) exceed per-frame work budget (${WORK_BUDGET.maxOpsPerFrame})`);
  }

  // Headless playtest non-triviality check: reject IRs that win/lose at tick 0 OR after 1 trivial action!
  if (errors.length === 0 && (ir.domain === 'game' || ir.domain === 'simulation')) {
    const rt0 = createRuntimeState(ir, 42);
    if (rt0.status !== 'running') {
      errors.push(`Playtest check failed: IR starts already in terminal status "${rt0.status}"`);
    } else if (controls.length > 0) {
      for (const ctrl of controls) {
        const rt1 = stepIR(ir, rt0, { type: 'action', actionId: ctrl.actionId });
        if (rt1.status === 'won') {
          errors.push(`Playtest non-triviality failed: single click on "${ctrl.actionId}" immediately triggers win`);
          break;
        }
      }
    }
  }

  return { valid: errors.length === 0, errors, isClarification: false };
}

/**
 * Applies a typed patch to an existing valid IR while preserving all unrelated state.
 * Validates the resulting IR — if invalid, rejects the patch and preserves the previous working world!
 */
export function applyTypedPatch(currentIR, patch) {
  if (!patch || !Array.isArray(patch.ops) || !patch.ops.length) {
    return { applied: false, errors: ['Patch must contain non-empty ops array'], ir: currentIR };
  }
  const next = structuredClone(currentIR);
  for (const op of patch.ops) {
    if (op.type === 'update-resource') {
      const r = next.resources.find((x) => x.id === op.id);
      if (!r) return { applied: false, errors: [`Unknown resource: ${op.id}`], ir: currentIR };
      Object.assign(r, op.fields);
    } else if (op.type === 'update-entity') {
      const e = next.entities.find((x) => x.id === op.id);
      if (!e) return { applied: false, errors: [`Unknown entity: ${op.id}`], ir: currentIR };
      Object.assign(e, op.fields);
    } else if (op.type === 'add-entity') {
      next.entities.push(op.entity);
    } else if (op.type === 'remove-entity') {
      next.entities = next.entities.filter((x) => x.id !== op.id);
      next.dependencies = next.dependencies.filter((d) => d.from !== op.id && d.to !== op.id);
    } else if (op.type === 'add-rule') {
      next.rules.push(op.rule);
    } else if (op.type === 'update-rule') {
      const r = next.rules.find((x) => x.id === op.id);
      if (!r) return { applied: false, errors: [`Unknown rule: ${op.id}`], ir: currentIR };
      Object.assign(r, op.fields);
    } else if (op.type === 'toggle-dependency') {
      const d = next.dependencies.find((x) => x.from === op.from && x.to === op.to);
      if (!d) return { applied: false, errors: [`Unknown dependency: ${op.from} -> ${op.to}`], ir: currentIR };
      d.active = op.active !== undefined ? Boolean(op.active) : !(d.active ?? true);
    } else if (op.type === 'set-state') {
      next.state = next.state || {};
      next.state[op.key] = op.value;
    } else {
      return { applied: false, errors: [`Unsupported patch op type: ${op.type}`], ir: currentIR };
    }
  }
  const check = validateIR(next);
  if (!check.valid) {
    return { applied: false, errors: check.errors, ir: currentIR };
  }
  next.patchCount = (currentIR.patchCount || 0) + 1;
  return { applied: true, errors: [], ir: next };
}

/**
 * Deterministic headless runtime state initializer & stepper from (ir, seed).
 * Enables independent replay, collision/rule verification, and counterfactual tracing!
 */
export function createRuntimeState(ir, seed = 42) {
  const resources = {};
  for (const r of ir.resources || []) resources[r.id] = r.initial;
  const entities = {};
  for (const e of ir.entities || []) {
    entities[e.id] = {
      id: e.id,
      role: e.role,
      position: [...e.position],
      active: e.active !== false,
      valid: true,
      dirty: false,
      value: e.value ?? null,
    };
  }
  const dependencies = (ir.dependencies || []).map((d) => ({ ...d, active: d.active !== false }));
  return {
    irHash: hashObject(ir),
    seed,
    tick: 0,
    status: 'running', // 'running' | 'won' | 'lost'
    resources,
    entities,
    dependencies,
    state: structuredClone(ir.state || {}),
    trace: [],
  };
}

/** BFS propagation along directed dependencies (for bridge closure, proof invalidation, scene testimony). */
function propagateDependencies(rt, rootId, mode = 'invalidate') {
  const affected = [];
  const queue = [rootId];
  const visited = new Set([rootId]);
  while (queue.length) {
    const cur = queue.shift();
    for (const d of rt.dependencies) {
      if (d.active === false) continue;
      if (d.from === cur && !visited.has(d.to)) {
        visited.add(d.to);
        affected.push(d.to);
        if (rt.entities[d.to]) {
          if (mode === 'invalidate') rt.entities[d.to].valid = false;
          else if (mode === 'restore') rt.entities[d.to].valid = true;
          else rt.entities[d.to].dirty = true;
        }
        queue.push(d.to);
      }
    }
  }
  return affected;
}

export function stepIR(ir, runtimeState, event = { type: 'tick' }) {
  const rt = structuredClone(runtimeState);
  if (rt.status !== 'running') return rt;

  const resMeta = Object.fromEntries((ir.resources || []).map((r) => [r.id, r]));
  const appliedRules = [];

  if (event.type === 'tick') {
    rt.tick += 1;
    for (const r of ir.resources || []) {
      if (typeof r.ratePerTick === 'number' && r.ratePerTick !== 0) {
        rt.resources[r.id] = Math.max(r.min, Math.min(r.max, Number((rt.resources[r.id] + r.ratePerTick).toFixed(4))));
      }
    }
  }

  for (const rule of ir.rules || []) {
    const triggerMatch =
      rule.trigger === event.type &&
      (!rule.when || rule.when === event.actionId || rule.when === event.targetId || rule.when === 'always');
    if (!triggerMatch) continue;
    appliedRules.push(rule.id);
    for (const ef of rule.effects || []) {
      if (ef.op === 'add' && ef.target in rt.resources) {
        const meta = resMeta[ef.target];
        const nextVal = rt.resources[ef.target] + Number(ef.value || 0);
        rt.resources[ef.target] = meta ? Math.max(meta.min, Math.min(meta.max, Number(nextVal.toFixed(4)))) : nextVal;
      } else if (ef.op === 'set') {
        if (ef.target in rt.resources) {
          const meta = resMeta[ef.target];
          const v = Number(ef.value || 0);
          rt.resources[ef.target] = meta ? Math.max(meta.min, Math.min(meta.max, v)) : v;
        } else {
          rt.state[ef.target] = ef.value;
        }
      } else if (ef.op === 'move' && rt.entities[ef.target] && Array.isArray(ef.value)) {
        const pos = rt.entities[ef.target].position;
        for (let k = 0; k < 3; k++) {
          pos[k] = Math.max(-WORK_BUDGET.coordBound, Math.min(WORK_BUDGET.coordBound, Number((pos[k] + Number(ef.value[k] || 0)).toFixed(3))));
        }
      } else if (ef.op === 'toggle' && rt.entities[ef.target]) {
        rt.entities[ef.target].active = !rt.entities[ef.target].active;
        for (const d of rt.dependencies) {
          if (d.from === ef.target || d.to === ef.target) d.active = rt.entities[ef.target].active;
        }
      } else if (ef.op === 'invalidate') {
        const src = event.targetId || ef.target;
        const affected = propagateDependencies(rt, src, 'invalidate');
        rt.state.invalidatedNodes = affected;
      } else if (ef.op === 'propagate') {
        const src = event.targetId || ef.target;
        const affected = propagateDependencies(rt, src, ef.value === 'restore' ? 'restore' : 'dirty');
        rt.state.propagatedNodes = affected;
      } else if (ef.op === 'reveal_timer') {
        const ms = Math.max(100, Math.min(10000, Number(ef.value || 1000)));
        rt.state.visibilityTimerMs = ms;
        rt.state.wallsVisible = true;
      } else if (ef.op === 'emit_audio_cue') {
        rt.state.lastAudioCue = String(ef.value || ef.target || 'ping');
      } else if (ef.op === 'emit_visual_cue') {
        rt.state.lastVisualCue = String(ef.value || ef.target || 'pulse');
      } else if (ef.op === 'win') {
        rt.status = 'won';
      } else if (ef.op === 'lose') {
        rt.status = 'lost';
      }
    }
  }

  // Evaluate explicit win/loss conditions on resources
  for (const wc of ir.winConditions || []) {
    const cur = rt.resources[wc.target] ?? rt.state[wc.target];
    if (wc.op === '>=' && cur >= wc.value) rt.status = 'won';
    if (wc.op === '<=' && cur <= wc.value) rt.status = 'won';
    if (wc.op === '==' && cur === wc.value) rt.status = 'won';
  }
  for (const lc of ir.lossConditions || []) {
    const cur = rt.resources[lc.target] ?? rt.state[lc.target];
    if (lc.op === '<=' && cur <= lc.value) rt.status = 'lost';
    if (lc.op === '>=' && cur >= lc.value) rt.status = 'lost';
  }

  rt.trace.push({ tick: rt.tick, event, appliedRules, status: rt.status });
  return rt;
}

/** Extracts normalized rule-graph topology signature for behavioral diffing & Sentinel Grid ranking. */
export function normalizeRuleGraph(ir) {
  const entities = (ir.entities || []).map((e) => ({ id: e.id, role: e.role, shape: e.shape }));
  const deps = (ir.dependencies || []).map((d) => ({ from: d.from, to: d.to, kind: d.kind }));
  const rules = (ir.rules || []).map((r) => ({ trigger: r.trigger, ops: (r.effects || []).map((e) => e.op) }));
  return {
    domain: ir.domain,
    entityCount: entities.length,
    depCount: deps.length,
    resourceCount: (ir.resources || []).length,
    ruleCount: rules.length,
    controlCount: (ir.controls || []).length,
    roleCounts: entities.reduce((acc, e) => { acc[e.role] = (acc[e.role] || 0) + 1; return acc; }, {}),
    opSet: Array.from(new Set(rules.flatMap((r) => r.ops))).sort(),
    signatureHash: hashObject({ entities: entities.map((e) => e.role).sort(), deps: deps.map((d) => d.kind).sort(), rules }),
  };
}
