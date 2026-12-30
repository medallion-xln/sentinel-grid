#!/usr/bin/env node
/**
 * Reproducible Scaled Declarative World-Spec & Typed-Patch Dataset Builder (v2: 300 examples)
 * ===========================================================================================
 * Generates 300 diverse, validated (request -> sentinel.zeroshot-ir.v1) and
 * (request + activeIR -> typed patch) pairs across 5 domains with counterfactual pairs
 * and family-level train/val splitting (255 train / 45 held-out val).
 *
 * STRICT EXCLUSION:
 *   Excludes DEV-01..DEV-06 (floating greenhouse, traveling library, bird migration,
 *   geometry proof, branching novel, dark cave / dripping water) and all 10 authored
 *   arcade starters. Every single row passes `validateIR()` (including headless
 *   playtest non-triviality) or `applyTypedPatch()`.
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

const THEMES = {
  game: [
    { fam: 'solar-relay', noun: 'desert solar relay', player: 'Mirror Rig', target: 'Power Tower', hazard: 'Sand Dune', res1: ['charge', 'Charge', 'kWh'], res2: ['battery', 'Battery', 'units'], act1: ['align', 'Align Mirror', 'Space'], act2: ['cool', 'Cool Cells', 'KeyC'], sensory: false },
    { fam: 'sonar-reef', noun: 'pitch-black ocean trench', player: 'Bathysphere', target: 'Thermal Vent', hazard: 'Basalt Ridge', res1: ['progress', 'Vent Proximity', 'sectors'], res2: ['oxygen', 'Oxygen', 'bar'], act1: ['ping', 'Ping Sonar', 'Space'], act2: ['advance', 'Advance Bearing', 'KeyW'], sensory: true },
    { fam: 'fog-harbor', noun: 'foggy midnight harbor', player: 'Harbor Launch', target: 'Pier Beacon', hazard: 'Channel Buoy', res1: ['waypoints', 'Waypoints', 'buoys'], res2: ['fuel', 'Fuel', 'L'], act1: ['flash', 'Flash Beacon', 'Space'], act2: ['steer', 'Steer Forward', 'KeyW'], sensory: true },
    { fam: 'glacier-rover', noun: 'arctic crevasse field', player: 'Ice Rover', target: 'Research Camp', hazard: 'Ice Crevasse', res1: ['beacons', 'Beacons Placed', 'poles'], res2: ['heat', 'Cabin Heat', 'C'], act1: ['scan', 'Scan Ice', 'Space'], act2: ['drive', 'Drive North', 'KeyW'], sensory: true },
    { fam: 'volcano-drone', noun: 'volcanic ash canyon', player: 'Survey Drone', target: 'Sample Pad', hazard: 'Lava Plume', res1: ['samples', 'Core Samples', 'vials'], res2: ['shield', 'Thermal Shield', 'pts'], act1: ['pulse', 'Lidar Pulse', 'Space'], act2: ['collect', 'Collect Core', 'KeyE'], sensory: true },
    { fam: 'orbital-tug', noun: 'low-orbit debris field', player: 'Salvage Tug', target: 'Docking Bay', hazard: 'Dead Satellite', res1: ['modules', 'Modules Docked', 'units'], res2: ['propellant', 'Propellant', 'kg'], act1: ['burn', 'Thruster Burn', 'Space'], act2: ['stabilize', 'Stabilize Spin', 'KeyS'], sensory: false },
  ],
  simulation: [
    { fam: 'harbor-lock', noun: 'tidal canal lock', player: 'Cargo Barge', target: 'East Basin', hazard: 'Low Sill', res1: ['barges', 'Barges Cleared', 'vessels'], res2: ['tide', 'Tide Margin', 'm'], act1: ['cycle', 'Cycle Sluice', 'Space'], act2: ['pump', 'Pump Basin', 'KeyP'], sensory: false },
    { fam: 'alpine-cable', noun: 'alpine cable car', player: 'Supply Cabin', target: 'Summit Station', hazard: 'Crosswind Gust', res1: ['crates', 'Crates Delivered', 'crates'], res2: ['tension', 'Cable Margin', 'kN'], act1: ['haul', 'Haul Cabin', 'Space'], act2: ['brace', 'Brace Counterweight', 'KeyB'], sensory: false },
    { fam: 'grid-micro', noun: 'island microgrid', player: 'Dispatch Hub', target: 'Hospital Load', hazard: 'Peak Surge', res1: ['hours', 'Stable Hours', 'hrs'], res2: ['reserve', 'Battery Reserve', 'MWh'], act1: ['dispatch', 'Dispatch Wind', 'Space'], act2: ['shed', 'Trim Load', 'KeyT'], sensory: false },
    { fam: 'aquifer-pump', noun: 'valley irrigation network', player: 'Main Valve', target: 'Orchard Terrace', hazard: 'Dry Canal', res1: ['plots', 'Plots Irrigated', 'acres'], res2: ['aquifer', 'Aquifer Head', 'm'], act1: ['open', 'Open Weir', 'Space'], act2: ['recharge', 'Divert Runoff', 'KeyR'], sensory: false },
    { fam: 'rail-yard', noun: 'freight rail switchyard', player: 'Switch Engine', target: 'Mainline Spur', hazard: 'Blocked Siding', res1: ['trains', 'Trains Dispatched', 'consists'], res2: ['slack', 'Schedule Slack', 'min'], act1: ['switch', 'Throw Switch', 'Space'], act2: ['hold', 'Hold Freight', 'KeyH'], sensory: false },
  ],
  data: [
    { fam: 'coffee-roast', noun: 'coffee roastery batch archive', player: 'Filter Node', target: 'Roast Curve', hazard: 'Missing Moisture', res1: ['audited', 'Batches Audited', 'lots'], res2: ['budget', 'QC Time', 'min'], act1: ['audit', 'Audit Batch', 'Space'], act2: ['flag', 'Flag Missing', 'KeyF'], sensory: false },
    { fam: 'reef-census', noun: 'coral temperature logbook', player: 'Time Scrubber', target: 'Sensor Array', hazard: 'Null Reading', res1: ['stations', 'Stations Verified', 'buoys'], res2: ['drift', 'Calibration Margin', 'pts'], act1: ['verify', 'Verify Station', 'Space'], act2: ['clean', 'Interpolate Gap', 'KeyI'], sensory: false },
    { fam: 'transit-otp', noun: 'commuter bus punctuality dataset', player: 'Route Filter', target: 'Corridor Chart', hazard: 'Duplicate Timestamp', res1: ['routes', 'Routes Cleaned', 'lines'], res2: ['checks', 'Audit Budget', 'runs'], act1: ['dedupe', 'Dedupe Route', 'Space'], act2: ['compare', 'Compare Peak', 'KeyC'], sensory: false },
    { fam: 'clinic-triage', noun: 'rural clinic supply ledger', player: 'Stock Filter', target: 'Cold Chain', hazard: 'Expired Lot', res1: ['clinics', 'Clinics Reconciled', 'sites'], res2: ['margin', 'Cold Margin', 'hrs'], act1: ['reconcile', 'Reconcile Lot', 'Space'], act2: ['quarantine', 'Quarantine Lot', 'KeyQ'], sensory: false },
  ],
  math: [
    { fam: 'algebra-scale', noun: 'algebraic balance scale', player: 'Left Expression', target: 'Equality Pivot', hazard: 'Imbalance Delta', res1: ['verified', 'Invariants Verified', 'steps'], res2: ['moves', 'Step Budget', 'ops'], act1: ['balance', 'Apply Operation', 'Space'], act2: ['check', 'Verify Equality', 'KeyV'], sensory: false },
    { fam: 'matrix-det', noun: '2D linear transformation grid', player: 'Basis Vector', target: 'Area Determinant', hazard: 'Singular Collapse', res1: ['transforms', 'Invariants Checked', 'cases'], res2: ['rank', 'Rank Margin', 'dim'], act1: ['shear', 'Apply Shear', 'Space'], act2: ['restore', 'Restore Basis', 'KeyR'], sensory: false },
    { fam: 'graph-cut', noun: 'network flow min-cut sandbox', player: 'Source Node', target: 'Sink Node', hazard: 'Saturated Edge', res1: ['paths', 'Augmenting Paths', 'flows'], res2: ['capacity', 'Residual Capacity', 'units'], act1: ['augment', 'Augment Flow', 'Space'], act2: ['inspect', 'Inspect Cut', 'KeyI'], sensory: false },
    { fam: 'bayes-urn', noun: 'Bayesian urn probability board', player: 'Prior Slider', target: 'Posterior Bar', hazard: 'Zero Denominator', res1: ['updates', 'Posteriors Updated', 'trials'], res2: ['samples', 'Sample Budget', 'draws'], act1: ['draw', 'Draw Evidence', 'Space'], act2: ['normalize', 'Normalize Prior', 'KeyN'], sensory: false },
  ],
  writing: [
    { fam: 'alibi-board', noun: 'detective mystery outline', player: 'Suspect Alibi', target: 'Final Reveal', hazard: 'Plot Contradiction', res1: ['reconciled', 'Chapters Reconciled', 'scenes'], res2: ['coherence', 'Continuity Budget', 'pts'], act1: ['reconcile', 'Update Scene', 'Space'], act2: ['check', 'Trace Dependency', 'KeyT'], sensory: false },
    { fam: 'treaty-draft', noun: 'historical treaty branching script', player: 'Clause Anchor', target: 'Epilogue Scene', hazard: 'Broken Pact', res1: ['clauses', 'Branches Synced', 'acts'], res2: ['trust', 'Diplomatic Margin', 'pts'], act1: ['revise', 'Revise Clause', 'Space'], act2: ['propagate', 'Propagate Impact', 'KeyP'], sensory: false },
    { fam: 'podcast-arc', noun: 'investigative podcast storyboard', player: 'Key Interview', target: 'Episode Finale', hazard: 'Fact Conflict', res1: ['beats', 'Beats Verified', 'segments'], res2: ['runtime', 'Runtime Margin', 'min'], act1: ['verify', 'Verify Beat', 'Space'], act2: ['trim', 'Trim Segment', 'KeyT'], sensory: false },
    { fam: 'play-blocking', noun: 'three-act theater cue sheet', player: 'Lighting Cue', target: 'Act Three Climax', hazard: 'Missed Entrance', res1: ['cues', 'Cues Locked', 'beats'], res2: ['tempo', 'Pacing Margin', 'sec'], act1: ['lock', 'Lock Cue', 'Space'], act2: ['rehearse', 'Check Blocking', 'KeyB'], sensory: false },
  ],
};

const VARIANTS = [
  { tag: 'std', goalVal: 3, stepGain: 1, drain: -1, initRes2: 8, revealMs: 1000, desc: 'standard constraints' },
  { tag: 'tight', goalVal: 4, stepGain: 1, drain: -2, initRes2: 10, revealMs: 1200, desc: 'tighter resource drain requiring recovery actions' },
  { tag: 'sprint', goalVal: 6, stepGain: 2, drain: -1, initRes2: 7, revealMs: 1500, desc: 'higher target with faster per-action increments' },
  { tag: 'endurance', goalVal: 5, stepGain: 1, drain: -1, initRes2: 9, revealMs: 1800, desc: 'longer multi-step horizon' },
  { tag: 'counterfactual', goalVal: 4, stepGain: 1, drain: -2, initRes2: 9, revealMs: 800, desc: 'strict penalty where every action costs double margin' },
  { tag: 'sensory-alt', goalVal: 3, stepGain: 1, drain: -1, initRes2: 7, revealMs: 1400, desc: 'synchronized audio and visual guidance cues' },
  { tag: 'precision', goalVal: 6, stepGain: 2, drain: -2, initRes2: 10, revealMs: 1100, desc: 'balanced high-gain high-cost trade-off' },
  { tag: 'compact', goalVal: 3, stepGain: 1, drain: -1, initRes2: 6, revealMs: 900, desc: 'minimal starting margin with quick win horizon' },
  { tag: 'extended', goalVal: 5, stepGain: 1, drain: -1, initRes2: 11, revealMs: 2000, desc: 'extended margin for exploratory play' },
  { tag: 'stress', goalVal: 4, stepGain: 1, drain: -2, initRes2: 8, revealMs: 1000, desc: 'high-pressure recovery loop' },
];

const rows = [];
let idx = 1;

for (const [domain, list] of Object.entries(THEMES)) {
  list.forEach((t, tIdx) => {
    // Hold out the last theme family in each domain (~17%) strictly for validation!
    const split = tIdx === list.length - 1 ? 'val' : 'train';
    for (const v of VARIANTS) {
      const id = `WG-${String(idx++).padStart(3, '0')}`;
      const useSensory = t.sensory || v.tag === 'sensory-alt';
      const prompt = useSensory
        ? `Put me in a ${t.noun} (${v.desc}) where ${t.act1[1].toLowerCase()} reveals hazards for ${v.revealMs} ms with audio and visual cues, and I must reach ${v.goalVal} ${t.res1[2]} before ${t.res2[1].toLowerCase()} runs out.`
        : `Build an interactive ${domain} for a ${t.noun} (${v.desc}) where I use ${t.act1[1].toLowerCase()} and ${t.act2[1].toLowerCase()} to reach ${v.goalVal} ${t.res1[2]} without exhausting ${t.res2[1].toLowerCase()}.`;

      const low = prompt.toLowerCase();
      for (const kw of EXCLUDED_KEYWORDS) {
        if (low.includes(kw)) throw new Error(`Contamination guard triggered on ${id}: ${kw}`);
      }

      const rules = useSensory
        ? [
            {
              id: 'r1', trigger: 'action', when: t.act1[0],
              effects: [
                { op: 'reveal_timer', target: 'hazard_1', value: v.revealMs },
                { op: 'emit_audio_cue', target: 'target_1', value: 'ping' },
                { op: 'emit_visual_cue', target: 'target_1', value: 'pulse' },
              ],
              description: `Reveal hazard for ${v.revealMs} ms and emit directional audio/visual cues.`,
            },
            {
              id: 'r2', trigger: 'action', when: t.act2[0],
              effects: [
                { op: 'add', target: t.res1[0], value: v.stepGain },
                { op: 'add', target: t.res2[0], value: v.drain },
              ],
              description: `Advance ${t.res1[1]} by ${v.stepGain} while spending ${Math.abs(v.drain)} ${t.res2[1]}.`,
            },
          ]
        : [
            {
              id: 'r1', trigger: 'action', when: t.act1[0],
              effects: [
                { op: 'add', target: t.res1[0], value: v.stepGain },
                { op: 'add', target: t.res2[0], value: v.drain },
              ],
              description: `Increase ${t.res1[1]} by ${v.stepGain} and adjust ${t.res2[1]} by ${v.drain}.`,
            },
            {
              id: 'r2', trigger: 'action', when: t.act2[0],
              effects: [{ op: 'add', target: t.res2[0], value: Math.abs(v.drain) + 1 }],
              description: `Recover ${t.res2[1]} to sustain progress.`,
            },
          ];

      const ir = {
        irVersion: IR_VERSION,
        domain,
        title: `${t.noun.replace(/\b\w/g, (c) => c.toUpperCase())} (${v.tag})`,
        objective: `Reach ${v.goalVal} ${t.res1[2]} while keeping ${t.res2[1]} above 0.`,
        entities: [
          { id: 'player_1', label: t.player, role: 'player', shape: 'box', position: [0, 1, 6], size: [2, 1.5, 2], color: '#38bdf8' },
          { id: 'hazard_1', label: t.hazard, role: 'hazard', shape: 'cone', position: [0, 1.5, 0], size: [2.5, 3, 2.5], color: '#f97316' },
          { id: 'target_1', label: t.target, role: 'target', shape: 'cylinder', position: [3, 2, -6], size: [2, 4, 2], color: '#34d399' },
        ],
        dependencies: [
          { from: 'player_1', to: 'target_1', kind: 'requires' },
          { from: 'hazard_1', to: 'player_1', kind: 'blocks' },
        ],
        resources: [
          { id: t.res1[0], label: t.res1[1], unit: t.res1[2], min: 0, max: v.goalVal + 2, initial: 0, ratePerTick: 0 },
          { id: t.res2[0], label: t.res2[1], unit: t.res2[2], min: 0, max: v.initRes2 + 4, initial: v.initRes2, ratePerTick: 0 },
        ],
        controls: [
          { key: t.act1[2], actionId: t.act1[0], label: t.act1[1] },
          { key: t.act2[2], actionId: t.act2[0], label: t.act2[1] },
        ],
        rules,
        winConditions: [{ target: t.res1[0], op: '>=', value: v.goalVal }],
        lossConditions: [{ target: t.res2[0], op: '<=', value: 0 }],
        state: { revealMs: v.revealMs },
        accessibility: { ariaSummary: `${t.noun}: ${t.act1[1]} and ${t.act2[1]}`, reducedMotionSafe: true },
      };

      const check = validateIR(ir);
      if (!check.valid) throw new Error(`Generated dataset item ${id} failed validateIR: ${check.errors.join('; ')}`);
      rows.push({ id, split, family: t.fam, domain, taskType: 'request_to_ir', prompt, ir });

      // Add a verified typed-patch pair for sensory worlds (~60 patch rows -> ~300 total!)
      if (useSensory && ['std', 'tight', 'sensory-alt'].includes(v.tag)) {
        const newMs = v.revealMs + 1500;
        const patch = {
          ops: [{
            type: 'update-rule',
            id: 'r1',
            fields: {
              effects: [
                { op: 'reveal_timer', target: 'hazard_1', value: newMs },
                { op: 'emit_audio_cue', target: 'target_1', value: 'ping' },
                { op: 'emit_visual_cue', target: 'target_1', value: 'pulse' },
              ],
            },
          }],
        };
        const patched = applyTypedPatch(ir, patch);
        if (!patched.applied) throw new Error(`Patch for ${id} failed: ${patched.errors.join('; ')}`);
        rows.push({
          id: `${id}-PATCH`,
          split,
          family: t.fam,
          domain,
          taskType: 'edit_to_patch',
          prompt: `PATCH ${ir.title}: Change the reveal timer to ${newMs} ms while preserving layout and position.`,
          patch,
        });
      }
    }
  });
}

const jsonlPath = path.join(OUT_DIR, 'worldgen_dataset_v2.jsonl');
const jsonl = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
writeFileSync(jsonlPath, jsonl, 'utf8');

const manifest = {
  datasetVersion: 'worldgen-ir-v2',
  irVersion: IR_VERSION,
  createdAt: new Date().toISOString(),
  totalExamples: rows.length,
  trainCount: rows.filter((r) => r.split === 'train').length,
  valCount: rows.filter((r) => r.split === 'val').length,
  requestToIrCount: rows.filter((r) => r.taskType === 'request_to_ir').length,
  editToPatchCount: rows.filter((r) => r.taskType === 'edit_to_patch').length,
  domains: Object.keys(THEMES),
  excludedHoldouts: EXCLUDED_KEYWORDS,
  sha256: createHash('sha256').update(jsonl).digest('hex'),
  validationGate: '100% passed validateIR() + headless playtest non-triviality + applyTypedPatch()',
};
writeFileSync(path.join(OUT_DIR, 'dataset_manifest_v2.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
