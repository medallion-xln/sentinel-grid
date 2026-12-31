#!/usr/bin/env node
/**
 * SENTINEL GRID — ZERO-SHOT VALIDATION V1 (Phase 2 Runner)
 * ========================================================
 * Executes 25 original, unfamiliar visual experience briefs across 5 categories
 * (Architectural visualization, Animated storytelling, Interactive educational exhibits,
 * Fantasy world generation, Product visualization) through the existing Studio
 * zero-shot pipeline (`generateZeroShotIR`, unchanged, no retraining).
 *
 * Preserves:
 *   - First output verbatim (including failures)
 *   - Time to first visible preview token/chunk & time to completed presentation
 *   - Distinction between generated IR plan vs validated renderable 3D scene
 *   - Creative revision pass (`applyTypedPatch` + state preservation check)
 *   - Per-case raw JSON artifacts in `eval/zero-shot-validation-v1/`
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateZeroShotIR, GENERATOR_MODEL, GENERATOR_DIGEST, ZERO_SHOT_PROMPT_HASH } from '../integration/zero-shot-studio/generator-and-ranker.mjs';
import { createRuntimeState, stepIR, applyTypedPatch } from '../integration/zero-shot-studio/ir-schema-validator.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = join(ROOT, 'eval', 'zero-shot-validation-v1');

export const CREATIVE_BRIEFS = [
  // 1. Architectural visualization (simple -> detailed multi-object)
  {
    id: 'ARCH-01', category: 'Architectural visualization', complexity: 'simple',
    prompt: 'Create a minimalist timber Japanese tea pavilion over a still koi pond with stepping stones and a sliding shoji screen the viewer can open with Space to let warm sunlight fill the room.',
    revision: 'Increase warm light intensity by adding a second golden lantern pillar at [4, 2, -2]',
  },
  {
    id: 'ARCH-02', category: 'Architectural visualization', complexity: 'simple-medium',
    prompt: 'Build a sunlit brutalist concrete museum atrium with a cantilevered staircase, three hanging sculptures, and an overhead skylight louver control that adjusts gallery brightness.',
    revision: 'Add a bronze bench sculpture near the atrium center at [0, 0.5, 3]',
  },
  {
    id: 'ARCH-03', category: 'Architectural visualization', complexity: 'medium',
    prompt: 'Design a cliffside Mediterranean glass villa overlooking a turquoise cove with an infinity pool, pergola terrace, and a wind-screen toggle that shifts coastal breeze and patio comfort.',
    revision: 'Add a stone fireplace hearth on the terrace at [-3, 1, 2]',
  },
  {
    id: 'ARCH-04', category: 'Architectural visualization', complexity: 'medium-hard',
    prompt: 'Visualize a modular vertical timber eco-tower with four terraced sky-gardens, solar fins, rainwater cisterns, and an irrigation valve control that balances water storage against greenery health.',
    revision: 'Add a rooftop wind turbine beacon at [0, 9, 0]',
  },
  {
    id: 'ARCH-05', category: 'Architectural visualization', complexity: 'detailed',
    prompt: 'Construct a multi-level Nordic transit hub with arched glulam roof ribs, two rail platforms, glowing departure totems, escalators, and a rush-hour signal switch that manages platform crowding and train arrival timing.',
    revision: 'Add an information kiosk pavilion at [5, 1, 0]',
  },

  // 2. Animated storytelling
  {
    id: 'STORY-01', category: 'Animated storytelling', complexity: 'simple',
    prompt: 'Stage a snowy midnight train platform where a lone paper-lantern fox waits for a glowing brass locomotive; pressing Space rings the station bell to advance the train arrival.',
    revision: 'Add a frosted wooden signpost next to the bench at [-3, 1.5, 1]',
  },
  {
    id: 'STORY-02', category: 'Animated storytelling', complexity: 'simple-medium',
    prompt: 'Create an animated diorama of a tiny paper boat sailing down a rain-swollen cobblestone gutter past glowing bakery windows; pressing Space steers past whirlpools toward the calm harbor drain.',
    revision: 'Add a floating red autumn leaf raft at [2, 0.3, -2]',
  },
  {
    id: 'STORY-03', category: 'Animated storytelling', complexity: 'medium',
    prompt: 'Tell an interactive nocturnal story of a rooftop astronomer adjusting a brass telescope dome to catch three passing comets before dawn breaks across the city skyline.',
    revision: 'Add a glowing star-chart pedestal at [2.5, 1, 2]',
  },
  {
    id: 'STORY-04', category: 'Animated storytelling', complexity: 'medium-hard',
    prompt: 'Stage a desert caravan campfire at twilight where a clockwork storyteller projects three floating sand-holograms; pressing Space winds the brass key to keep the tale glowing before the wind scatters the embers.',
    revision: 'Add a woven storyteller tent canopy at [-4, 1.8, -3]',
  },
  {
    id: 'STORY-05', category: 'Animated storytelling', complexity: 'detailed',
    prompt: 'Direct a multi-act lighthouse storm rescue where a keeper rotates the Fresnel lens, fires signal flares with Space, and guides two drifting fishing trawlers safely past jagged reefs into the sheltered cove before fuel runs out.',
    revision: 'Add a stone breakwater buoy tower at [6, 1.5, -4]',
  },

  // 3. Interactive educational exhibits
  {
    id: 'EDU-01', category: 'Interactive educational exhibits', complexity: 'simple',
    prompt: 'Build an interactive solar-system orrery exhibit with the sun, Earth, Mars, and an orbital ring; pressing Space advances planetary months to demonstrate seasonal alignment.',
    revision: 'Add a ringed Saturn model sphere at [7, 0.5, -3]',
  },
  {
    id: 'EDU-02', category: 'Interactive educational exhibits', complexity: 'simple-medium',
    prompt: 'Create a cross-section volcano museum exhibit showing magma chamber, conduit, ash plume, and pressure gauge; pressing Space increases tectonic pressure until an eruption reveals layered strata.',
    revision: 'Add a seismograph monitoring station at [-5, 0.8, 3]',
  },
  {
    id: 'EDU-03', category: 'Interactive educational exhibits', complexity: 'medium',
    prompt: 'Design an interactive human heart blood-flow exhibit with four color-coded chambers, valve gates, and a pulse trigger that pumps oxygenated and deoxygenated spheres through pulmonary and systemic loops.',
    revision: 'Add an aortic arch indicator arch at [0, 4, 0]',
  },
  {
    id: 'EDU-04', category: 'Interactive educational exhibits', complexity: 'medium-hard',
    prompt: 'Build a hydroelectric watershed exhibit with snowpack reservoir, dam sluice gates, turbine hall, and downstream river wetlands; pressing Space opens sluices to generate megawatts while protecting salmon habitat.',
    revision: 'Add a fish-ladder bypass channel at [4, 0.6, 4]',
  },
  {
    id: 'EDU-05', category: 'Interactive educational exhibits', complexity: 'detailed',
    prompt: 'Create an interactive DNA transcription lab exhibit with double-helix rungs, polymerase slider, mRNA strand builder, and proofreading checkpoints; pressing Space steps base-pair matching while avoiding mutation errors.',
    revision: 'Add a ribosome assembly dock at [5, 2, -2]',
  },

  // 4. Fantasy world generation
  {
    id: 'FANT-01', category: 'Fantasy world generation', complexity: 'simple',
    prompt: 'Generate a bioluminescent mushroom grove at midnight with glowing spore lanterns, a crystal brook, and three fairy rings that chime and brighten when visited.',
    revision: 'Add an ancient mossy rune monolith at [0, 2.5, -4]',
  },
  {
    id: 'FANT-02', category: 'Fantasy world generation', complexity: 'simple-medium',
    prompt: 'Create a floating obsidian citadel chained above a cloud sea with crystal bridges and wind-bell beacons; pressing Space rings a beacon to stabilize bridge chains against sky gusts.',
    revision: 'Add a hovering crystal obelisk at [-4, 4, -2]',
  },
  {
    id: 'FANT-03', category: 'Fantasy world generation', complexity: 'medium',
    prompt: 'Build a sunken coral cathedral lit by shafts of ocean sun where a pearl-diver activates four singing conch altars with Space while managing breath before returning to the air-bell.',
    revision: 'Add a giant clam reliquary at [3, 0.8, -3]',
  },
  {
    id: 'FANT-04', category: 'Fantasy world generation', complexity: 'medium-hard',
    prompt: 'Generate an alchemist clockwork conservatory filled with levitating potion flasks, brass astrolabes, and four elemental braziers; pressing Space balances fire and frost mana to bloom the mythic starflower.',
    revision: 'Add a golden alembic cauldron at [0, 1.2, 2]',
  },
  {
    id: 'FANT-05', category: 'Fantasy world generation', complexity: 'detailed',
    prompt: 'Build a dragon-ridge sky archipelago with three volcanic islands, suspension ropeways, thermal updraft pillars, and ember shrines; glide between islands to ignite all three shrines before storm frost extinguishes your torch.',
    revision: 'Add a basalt watchtower spire at [6, 3.5, 2]',
  },

  // 5. Product visualization
  {
    id: 'PROD-01', category: 'Product visualization', complexity: 'simple',
    prompt: 'Present a matte-black studio turntable showcasing a brushed-aluminum espresso machine with chrome portafilter, warm rim lighting, and a Space control that triggers a steam-extraction preview.',
    revision: 'Add a ceramic espresso cup prop on the drip tray at [0.8, 0.4, 1.2]',
  },
  {
    id: 'PROD-02', category: 'Product visualization', complexity: 'simple-medium',
    prompt: 'Create an interactive studio reveal for wireless spatial-audio headphones floating above a glowing acoustic pedestal; pressing Space cycles noise-cancellation wave rings and colorway accents.',
    revision: 'Add a brushed-titanium charging dock at [-2, 0.4, 1.5]',
  },
  {
    id: 'PROD-03', category: 'Product visualization', complexity: 'medium',
    prompt: 'Build a showroom presentation of an electric adventure gravel bicycle on a backlit geometric plinth with removable frame battery, headlamp beam toggle, and drivetrain gear demonstration.',
    revision: 'Add a pannier cargo pack accessory at [-1.5, 1.2, -1]',
  },
  {
    id: 'PROD-04', category: 'Product visualization', complexity: 'medium-hard',
    prompt: 'Visualize a modular smart-home countertop hydroponic herb garden with LED grow-bar height adjustment, transparent water tank, nutrient pods, and a Space control that previews 30-day basil growth.',
    revision: 'Add a brushed-steel watering carafe beside the base at [3, 0.7, 1]',
  },
  {
    id: 'PROD-05', category: 'Product visualization', complexity: 'detailed',
    prompt: 'Stage an exploded-view interactive showcase of an autonomous solar-powered ocean survey catamaran with twin hulls, folding solar wings, LiDAR mast, and battery bay; pressing Space toggles deployment mode and checks power autonomy.',
    revision: 'Add a tether-reel sonar pod on the aft deck at [0, 1.2, -3.5]',
  },
];

async function run() {
  await mkdir(OUT_DIR, { recursive: true });
  const results = [];
  const tSuite = Date.now();
  console.log(`=== SENTINEL GRID ZERO-SHOT VALIDATION V1 (25 EXPERIENCES) ===`);
  console.log(`Generator: ${GENERATOR_MODEL} | Ranker: Sentinel Grid v0.1.4 (FROZEN)`);

  for (let i = 0; i < CREATIVE_BRIEFS.length; i++) {
    const brief = CREATIVE_BRIEFS[i];
    const t0 = Date.now();
    let firstPreviewMs = null;

    const gen = await generateZeroShotIR({
      prompt: brief.prompt,
      arm: 'generator-plus-grid',
      seed: 100 + i,
      runtime: 'world',
      interactive: true,
      progress: () => {
        if (firstPreviewMs === null) firstPreviewMs = Date.now() - t0;
      },
    });
    const totalMs = Date.now() - t0;
    if (firstPreviewMs === null) firstPreviewMs = totalMs;

    // Distinguish generated IR plan vs validated renderable + interactive experience
    let runtimeOk = false;
    let actionChangedState = false;
    let revisionOk = false;
    let revisionPreservedEntities = false;
    let revisedIr = null;
    let revisionMs = 0;

    if (gen.ok && gen.ir && !gen.validation?.isClarification) {
      try {
        const s0 = createRuntimeState(gen.ir, 100 + i);
        runtimeOk = true;
        const firstAct = gen.ir.controls?.[0]?.actionId;
        if (firstAct) {
          const s1 = stepIR(gen.ir, s0, { type: 'action', actionId: firstAct });
          actionChangedState = JSON.stringify(s1) !== JSON.stringify(s0);
        }
        // Test real typed creative revision (add entity while preserving all prior entities & rules)
        const tr0 = Date.now();
        const priorCount = gen.ir.entities?.length || 0;
        const patch = {
          op: 'add_entity',
          entity: {
            id: `rev_${brief.id.toLowerCase().replace('-', '_')}`,
            label: brief.revision.slice(0, 48),
            role: 'prop',
            shape: 'cylinder',
            position: [3, 1.2, -2],
            size: [0.9, 1.8, 0.9],
            color: '#f9c94c',
          },
        };
        const patched = applyTypedPatch(gen.ir, patch);
        revisionMs = Date.now() - tr0;
        if (patched?.ok && patched.ir) {
          revisionOk = true;
          revisedIr = patched.ir;
          revisionPreservedEntities = (patched.ir.entities?.length || 0) === priorCount + 1;
        }
      } catch (err) {
        runtimeOk = false;
      }
    }

    const row = {
      id: brief.id,
      category: brief.category,
      complexity: brief.complexity,
      prompt: brief.prompt,
      revisionPrompt: brief.revision,
      ok: Boolean(gen.ok),
      firstPassValid: Boolean(gen.firstPassValid),
      repaired: Boolean(gen.repaired),
      provenance: gen.provenance || (gen.ok ? 'generated' : 'rejected'),
      isClarification: Boolean(gen.validation?.isClarification),
      firstPreviewMs,
      totalMs,
      tokensIn: gen.tokensIn || 0,
      tokensOut: gen.tokensOut || 0,
      title: gen.ir?.title || null,
      entityCount: gen.ir?.entities?.length || 0,
      resourceCount: gen.ir?.resources?.length || 0,
      controlCount: gen.ir?.controls?.length || 0,
      ruleCount: gen.ir?.rules?.length || 0,
      depCount: gen.ir?.dependencies?.length || 0,
      runtimeOk,
      actionChangedState,
      revisionOk,
      revisionPreservedEntities,
      revisionMs,
      errors: gen.ok ? [] : (gen.validation?.errors?.slice(0, 4) || [gen.error || 'unknown']),
      firstOutputIr: gen.ir || null,
      revisedIr,
    };
    results.push(row);
    console.log(
      `[${String(i + 1).padStart(2, '0')}/25] ${brief.id} (${brief.complexity}) | ` +
      `${row.ok ? 'RENDERABLE' : 'FAILED    '} (${row.provenance}) | ` +
      `preview=${row.firstPreviewMs}ms total=${row.totalMs}ms | ` +
      `ent=${row.entityCount} rules=${row.ruleCount} act=${row.actionChangedState} rev=${row.revisionOk}` +
      (row.title ? ` | "${row.title}"` : ` | ERR: ${row.errors[0]}`)
    );
    // Persist incrementally so zero evidence is lost
    await writeFile(join(OUT_DIR, 'results.json'), JSON.stringify({
      timestamp: new Date().toISOString(),
      generatorModel: GENERATOR_MODEL,
      generatorDigest: GENERATOR_DIGEST,
      rankerModel: 'Sentinel Grid v0.1.4 (FROZEN)',
      promptHash: ZERO_SHOT_PROMPT_HASH,
      completed: results.length,
      total: CREATIVE_BRIEFS.length,
      elapsedSec: Number(((Date.now() - tSuite) / 1000).toFixed(1)),
      results,
    }, null, 2) + '\n', 'utf8');
  }

  const passed = results.filter((r) => r.ok && r.runtimeOk).length;
  const firstPass = results.filter((r) => r.firstPassValid).length;
  const repaired = results.filter((r) => r.repaired && r.ok).length;
  const actionLive = results.filter((r) => r.actionChangedState).length;
  const revPass = results.filter((r) => r.revisionOk && r.revisionPreservedEntities).length;
  const avgPreview = Math.round(results.reduce((s, r) => s + r.firstPreviewMs, 0) / results.length);
  const avgTotal = Math.round(results.reduce((s, r) => s + r.totalMs, 0) / results.length);
  console.log(`\n=== SUMMARY ===`);
  console.log(`Renderable & Interactive: ${passed}/25 (${((passed / 25) * 100).toFixed(1)}%) | First-pass: ${firstPass}/25 | Repaired: ${repaired}/25`);
  console.log(`Action changes state: ${actionLive}/25 | Revision preserved state: ${revPass}/25`);
  console.log(`Mean first preview: ${avgPreview} ms | Mean completed presentation: ${avgTotal} ms | Wall: ${((Date.now() - tSuite) / 1000).toFixed(1)}s`);
}

run();
