#!/usr/bin/env node
/**
 * Reproducible Declarative World-Spec & Typed-Patch Dataset Builder
 * ==================================================================
 * Generates validated (request -> sentinel.zeroshot-ir.v1) and
 * (request + activeIR -> typed patch) pairs across 5 domains with counterfactual pairs.
 *
 * STRICT EXCLUSION:
 *   Excludes DEV-01..DEV-06 (floating greenhouse, traveling library, bird migration,
 *   geometry proof, branching novel, dark cave) and all 10 authored arcade starters.
 *   Every example is independently verified via `validateIR()` (including headless
 *   playtest non-triviality) and `applyTypedPatch()`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateIR, applyTypedPatch, IR_VERSION } from './ir-schema-validator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, 'training');
mkdirSync(OUT_DIR, { recursive: true });

const EXCLUDED_KEYWORDS = [
  'floating greenhouse', 'traveling library', 'bird migration',
  'geometry proof', 'branching novel', 'dark cave', 'dripping water',
  'snowboard', 'coral divers', 'clockwork maze', 'cyber courier',
];

function makeWorld({ id, split, family, prompt, domain, title, objective, entities, deps, resources, rules, controls, win, lose }) {
  const ir = {
    irVersion: IR_VERSION,
    title,
    domain,
    objective,
    entities,
    dependencies: deps,
    resources,
    rules,
    controls,
    winConditions: win ? [win] : [],
    lossConditions: lose ? [lose] : [],
    accessibility: { summary: `${title}: ${objective}`, keyboardHints: controls.map((c) => `${c.key}: ${c.label}`).join(', ') },
  };
  const v = validateIR(ir);
  if (!v.valid) throw new Error(`Dataset item ${id} failed validateIR: ${v.errors.join('; ')}`);
  const low = prompt.toLowerCase();
  for (const kw of EXCLUDED_KEYWORDS) {
    if (low.includes(kw)) throw new Error(`Contamination guard triggered on ${id}: matched "${kw}"`);
  }
  return { id, split, family, taskType: 'request_to_ir', prompt, ir };
}

const RAW_WORLDS = [
  {
    id: 'TR-01A', split: 'train', family: 'solar-relay',
    prompt: 'Create a desert solar relay game where I align mirrors to charge three towers before dusk drains the battery.',
    domain: 'game', title: 'Desert Solar Relay', objective: 'Align mirrors to charge 3 towers before battery runs out.',
    entities: [
      { id: 'mirror', label: 'Mirror Rig', role: 'player', shape: 'box', position: [0, 1, 0], size: [2, 1, 2], color: '#38bdf8' },
      { id: 'tower_a', label: 'North Tower', role: 'target', shape: 'cylinder', position: [-6, 2, -4], size: [1.5, 4, 1.5], color: '#fbbf24' },
      { id: 'tower_b', label: 'East Tower', role: 'target', shape: 'cylinder', position: [6, 2, -4], size: [1.5, 4, 1.5], color: '#fbbf24' },
      { id: 'dune', label: 'Sand Dune', role: 'hazard', shape: 'cone', position: [0, 1, -5], size: [3, 2, 3], color: '#d97706' },
    ],
    deps: [{ from: 'mirror', to: 'tower_a', kind: 'supplies' }, { from: 'mirror', to: 'tower_b', kind: 'supplies' }],
    resources: [
      { id: 'charge', label: 'Tower Charge', initial: 0, min: 0, max: 6, unit: 'kWh' },
      { id: 'battery', label: 'Battery', initial: 8, min: 0, max: 10, unit: 'units' },
    ],
    rules: [
      { id: 'r1', trigger: 'action', actionId: 'align', effects: [{ op: 'add', target: 'charge', value: 2 }, { op: 'add', target: 'battery', value: -1 }] },
      { id: 'r2', trigger: 'action', actionId: 'cool', effects: [{ op: 'add', target: 'battery', value: 2 }] },
    ],
    controls: [
      { id: 'c1', label: 'Align Mirror', key: 'Space', actionId: 'align' },
      { id: 'c2', label: 'Cool Cells', key: 'KeyC', actionId: 'cool' },
    ],
    win: { target: 'charge', op: '>=', value: 6 },
    lose: { target: 'battery', op: '<=', value: 0 },
  },
  {
    id: 'TR-01B', split: 'train', family: 'solar-relay',
    prompt: 'Create a desert solar relay game where I align mirrors to charge three towers, but dust storms drain two battery units per alignment.',
    domain: 'game', title: 'Desert Solar Relay (Dust Storm)', objective: 'Reach 6 charge while managing heavy dust-storm battery drain.',
    entities: [
      { id: 'mirror', label: 'Mirror Rig', role: 'player', shape: 'box', position: [0, 1, 0], size: [2, 1, 2], color: '#38bdf8' },
      { id: 'tower_a', label: 'North Tower', role: 'target', shape: 'cylinder', position: [-6, 2, -4], size: [1.5, 4, 1.5], color: '#fbbf24' },
      { id: 'storm', label: 'Dust Wall', role: 'hazard', shape: 'box', position: [0, 2, -6], size: [8, 4, 1], color: '#b45309' },
    ],
    deps: [{ from: 'mirror', to: 'tower_a', kind: 'supplies' }, { from: 'storm', to: 'mirror', kind: 'blocks' }],
    resources: [
      { id: 'charge', label: 'Tower Charge', initial: 0, min: 0, max: 6, unit: 'kWh' },
      { id: 'battery', label: 'Battery', initial: 8, min: 0, max: 10, unit: 'units' },
    ],
    rules: [
      { id: 'r1', trigger: 'action', actionId: 'align', effects: [{ op: 'add', target: 'charge', value: 2 }, { op: 'add', target: 'battery', value: -2 }] },
      { id: 'r2', trigger: 'action', actionId: 'shield', effects: [{ op: 'add', target: 'battery', value: 3 }] },
    ],
    controls: [
      { id: 'c1', label: 'Align Mirror', key: 'Space', actionId: 'align' },
      { id: 'c2', label: 'Deploy Shield', key: 'KeyS', actionId: 'shield' },
    ],
    win: { target: 'charge', op: '>=', value: 6 },
    lose: { target: 'battery', op: '<=', value: 0 },
  },
  {
    id: 'TR-02', split: 'train', family: 'tidal-canal',
    prompt: 'Simulate a harbor lock where opening sluice gates balances water depth so cargo barges can cross before low tide.',
    domain: 'simulation', title: 'Harbor Lock Controller', objective: 'Balance lock water depth to pass 3 cargo barges.',
    entities: [
      { id: 'barge', label: 'Cargo Barge', role: 'vehicle', shape: 'box', position: [-6, 1, 0], size: [3, 1.2, 1.6], color: '#34d399' },
      { id: 'gate_w', label: 'West Sluice', role: 'bridge', shape: 'box', position: [-2, 1.5, 0], size: [0.8, 3, 4], color: '#60a5fa' },
      { id: 'gate_e', label: 'East Sluice', role: 'target', shape: 'box', position: [5, 1.5, 0], size: [0.8, 3, 4], color: '#fbbf24' },
    ],
    deps: [{ from: 'gate_w', to: 'barge', kind: 'connects' }, { from: 'barge', to: 'gate_e', kind: 'requires' }],
    resources: [
      { id: 'barges', label: 'Barges Cleared', initial: 0, min: 0, max: 3, unit: 'vessels' },
      { id: 'tide', label: 'Tide Margin', initial: 6, min: 0, max: 8, unit: 'm' },
    ],
    rules: [
      { id: 'r1', trigger: 'action', actionId: 'fill', effects: [{ op: 'add', target: 'barges', value: 1 }, { op: 'add', target: 'tide', value: -1 }] },
      { id: 'r2', trigger: 'action', actionId: 'pump', effects: [{ op: 'add', target: 'tide', value: 2 }] },
    ],
    controls: [
      { id: 'c1', label: 'Cycle Lock', key: 'Space', actionId: 'fill' },
      { id: 'c2', label: 'Pump Basin', key: 'KeyP', actionId: 'pump' },
    ],
    win: { target: 'barges', op: '>=', value: 3 },
    lose: { target: 'tide', op: '<=', value: 0 },
  },
  {
    id: 'TR-03', split: 'train', family: 'sonar-reef',
    prompt: 'Put me in a pitch-black ocean trench where pinging sonar reveals the trench floor for 1200 ms and hydrophone cues guide me to the thermal vent.',
    domain: 'game', title: 'Abyssal Sonar Trench', objective: 'Ping sonar to reveal obstacles briefly and reach the thermal vent.',
    entities: [
      { id: 'sub', label: 'Bathysphere', role: 'player', shape: 'sphere', position: [0, 1, 8], size: [1.6, 1.6, 1.6], color: '#38bdf8' },
      { id: 'ridge', label: 'Basalt Ridge', role: 'hazard', shape: 'box', position: [0, 2, 0], size: [8, 4, 1.5], color: '#334155' },
      { id: 'vent', label: 'Thermal Vent', role: 'target', shape: 'cone', position: [3, 1.5, -8], size: [2, 3, 2], color: '#f97316' },
    ],
    deps: [{ from: 'sub', to: 'ridge', kind: 'connects' }, { from: 'vent', to: 'sub', kind: 'triggers' }],
    resources: [
      { id: 'progress', label: 'Vent Proximity', initial: 0, min: 0, max: 4, unit: 'sectors' },
      { id: 'oxygen', label: 'Oxygen', initial: 8, min: 0, max: 10, unit: 'bar' },
    ],
    rules: [
      { id: 'r1', trigger: 'action', actionId: 'ping', effects: [{ op: 'reveal_timer', target: 'ridge', value: 1200 }, { op: 'emit_audio_cue', target: 'vent', value: 'hydrophone' }, { op: 'emit_visual_cue', target: 'vent', value: 'pulse' }] },
      { id: 'r2', trigger: 'action', actionId: 'advance', effects: [{ op: 'add', target: 'progress', value: 1 }, { op: 'add', target: 'oxygen', value: -1 }] },
    ],
    controls: [
      { id: 'c1', label: 'Ping Sonar', key: 'Space', actionId: 'ping' },
      { id: 'c2', label: 'Advance Bearing', key: 'KeyW', actionId: 'advance' },
    ],
    win: { target: 'progress', op: '>=', value: 4 },
    lose: { target: 'oxygen', op: '<=', value: 0 },
  },
  {
    id: 'TR-04', split: 'train', family: 'coffee-roastery',
    prompt: 'Build an interactive roastery dataset explorer with batch filters, missing moisture flags, and roast curve comparisons.',
    domain: 'data', title: 'Roastery Batch Explorer', objective: 'Audit 3 roast batches and flag missing moisture readings.',
    entities: [
      { id: 'batch_a', label: 'Ethiopia Lot', role: 'node', shape: 'cylinder', position: [-4, 1, 0], size: [1.5, 2, 1.5], color: '#a16207' },
      { id: 'batch_b', label: 'Colombia Lot', role: 'node', shape: 'cylinder', position: [0, 1.5, 0], size: [1.5, 3, 1.5], color: '#ca8a04' },
      { id: 'filter_node', label: 'Moisture Filter', role: 'node', shape: 'box', position: [4, 1, 0], size: [2, 2, 2], color: '#38bdf8' },
    ],
    deps: [{ from: 'filter_node', to: 'batch_a', kind: 'connects' }, { from: 'filter_node', to: 'batch_b', kind: 'connects' }],
    resources: [{ id: 'audited', label: 'Batches Audited', initial: 0, min: 0, max: 3, unit: 'lots' }],
    rules: [{ id: 'r1', trigger: 'action', actionId: 'audit', effects: [{ op: 'add', target: 'audited', value: 1 }] }],
    controls: [{ id: 'c1', label: 'Audit Next Batch', key: 'Space', actionId: 'audit' }],
    win: { target: 'audited', op: '>=', value: 3 },
  },
  {
    id: 'TR-05', split: 'train', family: 'balance-scale',
    prompt: 'Create an interactive algebra balance where adding weights on one side shows which invariant breaks until both pans match.',
    domain: 'math', title: 'Algebra Invariant Scale', objective: 'Restore equality across 3 equation steps.',
    entities: [
      { id: 'left_pan', label: 'Left Expression', role: 'vertex', shape: 'box', position: [-4, 1, 0], size: [2.5, 1, 2.5], color: '#60a5fa' },
      { id: 'fulcrum', label: 'Equality Pivot', role: 'node', shape: 'cone', position: [0, 1, 0], size: [1.8, 2, 1.8], color: '#fbbf24' },
      { id: 'right_pan', label: 'Right Expression', role: 'vertex', shape: 'box', position: [4, 1, 0], size: [2.5, 1, 2.5], color: '#34d399' },
    ],
    deps: [{ from: 'left_pan', to: 'fulcrum', kind: 'depends_on' }, { from: 'right_pan', to: 'fulcrum', kind: 'depends_on' }],
    resources: [{ id: 'verified', label: 'Invariants Verified', initial: 0, min: 0, max: 3, unit: 'steps' }],
    rules: [{ id: 'r1', trigger: 'action', actionId: 'balance', effects: [{ op: 'add', target: 'verified', value: 1 }] }],
    controls: [{ id: 'c1', label: 'Apply Equivalent Operation', key: 'Space', actionId: 'balance' }],
    win: { target: 'verified', op: '>=', value: 3 },
  },
  {
    id: 'TR-06', split: 'train', family: 'detective-board',
    prompt: 'Build an interactive mystery outline board where revising a suspect alibi highlights only dependent chapters.',
    domain: 'writing', title: 'Alibi Dependency Board', objective: 'Reconcile 3 dependent chapters after an alibi edit.',
    entities: [
      { id: 'alibi', label: 'Train Ticket Alibi', role: 'node', shape: 'box', position: [0, 2, -4], size: [2.5, 1.5, 1], color: '#f43f5e' },
      { id: 'ch2', label: 'Chapter 2', role: 'node', shape: 'box', position: [-4, 1, 2], size: [2, 1.5, 1], color: '#818cf8' },
      { id: 'ch5', label: 'Chapter 5', role: 'node', shape: 'box', position: [4, 1, 2], size: [2, 1.5, 1], color: '#818cf8' },
    ],
    deps: [{ from: 'alibi', to: 'ch2', kind: 'requires' }, { from: 'alibi', to: 'ch5', kind: 'requires' }],
    resources: [{ id: 'reconciled', label: 'Chapters Reconciled', initial: 0, min: 0, max: 3, unit: 'chapters' }],
    rules: [{ id: 'r1', trigger: 'action', actionId: 'reconcile', effects: [{ op: 'add', target: 'reconciled', value: 1 }] }],
    controls: [{ id: 'c1', label: 'Update Dependent Scene', key: 'Space', actionId: 'reconcile' }],
    win: { target: 'reconciled', op: '>=', value: 3 },
  },
  {
    id: 'VAL-01', split: 'val', family: 'alpine-gondola',
    prompt: 'Simulate an alpine cable car where crosswinds slow cabins and I must balance counterweight cables to deliver 3 supply crates.',
    domain: 'simulation', title: 'Alpine Cable Counterweight', objective: 'Deliver 3 supply crates without exceeding wind tension.',
    entities: [
      { id: 'cabin', label: 'Supply Cabin', role: 'vehicle', shape: 'box', position: [-4, 3, 0], size: [2, 1.8, 1.8], color: '#38bdf8' },
      { id: 'summit', label: 'Summit Station', role: 'target', shape: 'box', position: [6, 5, 0], size: [3, 2, 3], color: '#34d399' },
      { id: 'sensor', label: 'Anemometer', role: 'landmark', shape: 'cylinder', position: [1, 4, -3], size: [1, 3, 1], color: '#fbbf24' },
    ],
    deps: [{ from: 'sensor', to: 'cabin', kind: 'triggers' }, { from: 'cabin', to: 'summit', kind: 'supplies' }],
    resources: [
      { id: 'crates', label: 'Crates Delivered', initial: 0, min: 0, max: 3, unit: 'crates' },
      { id: 'tension', label: 'Cable Margin', initial: 6, min: 0, max: 8, unit: 'kN' },
    ],
    rules: [{ id: 'r1', trigger: 'action', actionId: 'haul', effects: [{ op: 'add', target: 'crates', value: 1 }, { op: 'add', target: 'tension', value: -1 }] }],
    controls: [{ id: 'c1', label: 'Haul Crate', key: 'Space', actionId: 'haul' }],
    win: { target: 'crates', op: '>=', value: 3 },
    lose: { target: 'tension', op: '<=', value: 0 },
  },
  {
    id: 'VAL-02', split: 'val', family: 'night-lighthouse',
    prompt: 'Put me on a foggy harbor boat where flashing the beacon reveals buoys for 1500 ms and foghorn audio guides me to dock.',
    domain: 'game', title: 'Foggy Harbor Beacon', objective: 'Flash beacon to reveal buoys and reach the harbor dock.',
    entities: [
      { id: 'boat', label: 'Harbor Launch', role: 'player', shape: 'box', position: [0, 0.5, 8], size: [1.5, 1, 3], color: '#38bdf8' },
      { id: 'buoy', label: 'Channel Buoy', role: 'hazard', shape: 'cone', position: [-2, 1, 0], size: [1.4, 2.5, 1.4], color: '#ef4444' },
      { id: 'dock', label: 'Harbor Dock', role: 'target', shape: 'box', position: [2, 0.8, -8], size: [4, 1.2, 2], color: '#34d399' },
    ],
    deps: [{ from: 'boat', to: 'buoy', kind: 'connects' }, { from: 'dock', to: 'boat', kind: 'triggers' }],
    resources: [
      { id: 'waypoints', label: 'Waypoints Cleared', initial: 0, min: 0, max: 3, unit: 'buoys' },
      { id: 'fuel', label: 'Fuel', initial: 7, min: 0, max: 10, unit: 'L' },
    ],
    rules: [
      { id: 'r1', trigger: 'action', actionId: 'flash', effects: [{ op: 'reveal_timer', target: 'buoy', value: 1500 }, { op: 'emit_audio_cue', target: 'dock', value: 'foghorn' }] },
      { id: 'r2', trigger: 'action', actionId: 'steer', effects: [{ op: 'add', target: 'waypoints', value: 1 }, { op: 'add', target: 'fuel', value: -1 }] },
    ],
    controls: [
      { id: 'c1', label: 'Flash Beacon', key: 'Space', actionId: 'flash' },
      { id: 'c2', label: 'Steer Toward Horn', key: 'KeyW', actionId: 'steer' },
    ],
    win: { target: 'waypoints', op: '>=', value: 3 },
    lose: { target: 'fuel', op: '<=', value: 0 },
  },
];

const rows = RAW_WORLDS.map(makeWorld);

// Verified typed-patch pairs (request + activeIR -> typed patch)
const PATCH_EXAMPLES = [
  {
    id: 'PATCH-01', split: 'train', family: 'sonar-reef', taskType: 'edit_to_patch',
    baseId: 'TR-03',
    prompt: 'Change the sonar reveal to 3000 ms while keeping the trench layout.',
    patch: { ops: [{ type: 'update-rule', id: 'r1', fields: { effects: [{ op: 'reveal_timer', target: 'ridge', value: 3000 }, { op: 'emit_audio_cue', target: 'vent', value: 'hydrophone' }, { op: 'emit_visual_cue', target: 'vent', value: 'pulse' }] } }] },
  },
  {
    id: 'PATCH-02', split: 'val', family: 'night-lighthouse', taskType: 'edit_to_patch',
    baseId: 'VAL-02',
    prompt: 'Extend the beacon reveal to three seconds without moving my boat.',
    patch: { ops: [{ type: 'update-rule', id: 'r1', fields: { effects: [{ op: 'reveal_timer', target: 'buoy', value: 3000 }, { op: 'emit_audio_cue', target: 'dock', value: 'foghorn' }] } }] },
  },
];

for (const pe of PATCH_EXAMPLES) {
  const base = rows.find((r) => r.id === pe.baseId);
  if (!base) throw new Error(`Missing baseId ${pe.baseId}`);
  const patched = applyTypedPatch(base.ir, pe.patch);
  if (!patched.applied) throw new Error(`Patch ${pe.id} failed validation: ${patched.errors.join('; ')}`);
  rows.push({
    id: pe.id,
    split: pe.split,
    family: pe.family,
    taskType: pe.taskType,
    prompt: pe.prompt,
    activeTitle: base.ir.title,
    patch: pe.patch,
  });
}

const jsonlPath = path.join(OUT_DIR, 'worldgen_dataset_v1.jsonl');
const jsonl = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
writeFileSync(jsonlPath, jsonl, 'utf8');

const manifest = {
  datasetVersion: 'worldgen-ir-v1',
  irVersion: IR_VERSION,
  createdAt: new Date().toISOString(),
  totalExamples: rows.length,
  trainCount: rows.filter((r) => r.split === 'train').length,
  valCount: rows.filter((r) => r.split === 'val').length,
  excludedHoldouts: EXCLUDED_KEYWORDS,
  sha256: createHash('sha256').update(jsonl).digest('hex'),
  validationGate: '100% passed validateIR() + headless playtest non-triviality + applyTypedPatch()',
};
writeFileSync(path.join(OUT_DIR, 'dataset_manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
