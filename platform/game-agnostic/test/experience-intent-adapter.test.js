import test from 'node:test';
import assert from 'node:assert/strict';
import { runAdapterConformance } from '../src/lab/conformance.js';
import {
  experienceIntentAdapter,
  classifyExperienceIntent,
  readExperienceIntentDeterministic,
  verifyGroundedSpan,
  EXPERIENCE_INTENT_CLASSES,
} from '../src/adapters/experience-intent/index.js';

test('experienceIntentAdapter passes strict R0 adapter conformance', () => {
  const report = runAdapterConformance(experienceIntentAdapter, {
    observerId: 'milo-experience-router',
    seed: 42,
    maxSteps: 4,
  });
  assert.equal(report.pass, true, JSON.stringify(report.checks?.filter((c) => !c.pass)));
  assert.equal(experienceIntentAdapter.manifest().authority.tier, 'R0');
  assert.equal(experienceIntentAdapter.manifest().authority.executionInterface, false);
});

test('AOE grounded-span verifier only accepts exact source substrings', () => {
  const src = 'Put me in a dark cave where I can only see the walls for a second after I clap.';
  const hit = verifyGroundedSpan('dark cave', src);
  assert.ok(hit);
  assert.equal(hit.text, 'dark cave');
  assert.equal(verifyGroundedSpan('space station', src), null);
});

test('Public dark-cave prompt + counterfactual matrix with live T4 challenger', () => {
  // 1. Public development dark-cave case -> interactive-create (NOT draft-ugc-video)
  const cave = classifyExperienceIntent(
    'Put me in a dark cave where I can only see the walls for a second after I clap. Let me find the exit by listening for dripping water. Give me a visual cue too.'
  );
  assert.equal(cave.requestedOutput, 'interactive-create');
  assert.equal(cave.challengerLoaded, true);
  assert.equal(cave.challengerPrediction, 'interactive-create');
  assert.equal(cave.gateAgreed, true);
  assert.equal(cave.authority.tier, 'R0');
  assert.equal(cave.authority.canDispatch, false);
  assert.ok(cave.timingAndUnits.length >= 1, 'should extract timing span');
  assert.ok(cave.sensoryFeedback.length >= 2, 'should extract sensory spans');
  assert.ok(cave.playerVerbs.includes('clap'));

  // 2. Same dark-cave setting, explicit video script -> writing-draft
  const script = classifyExperienceIntent(
    'Write a 30-second video script about being trapped in a dark cave and clapping to see the walls.'
  );
  assert.equal(script.requestedOutput, 'writing-draft');
  assert.equal(script.challengerPrediction, 'writing-draft');

  // 3. Negation of launch -> chat-explain (never false-launch!)
  const negated = classifyExperienceIntent(
    "Don't launch a cave game — just explain how echo visibility timers work."
  );
  assert.equal(negated.requestedOutput, 'chat-explain');
  assert.equal(negated.signals.negatesLaunch, 1);

  // 4. Active-world follow-up edit -> interactive-edit
  const edit = classifyExperienceIntent(
    'Change the reveal to three seconds while keeping my position.',
    { activeProjectId: 'proj_cave_01' }
  );
  assert.equal(edit.requestedOutput, 'interactive-edit');
  assert.equal(edit.challengerPrediction, 'interactive-edit');

  // 5. Active-world resume -> interactive-resume
  const resume = classifyExperienceIntent(
    'Resume my cave world',
    { activeProjectId: 'proj_cave_01' }
  );
  assert.equal(resume.requestedOutput, 'interactive-resume');

  // 6. Accessibility request -> accessibility-assist
  const a11y = classifyExperienceIntent('Enable high contrast and reduce motion please.');
  assert.equal(a11y.requestedOutput, 'accessibility-assist');
});

test('Deterministic reader handles quoted examples and explicit format override', () => {
  const quoted = readExperienceIntentDeterministic('"Put me in a dark cave where I clap"');
  assert.notEqual(quoted.requestedOutput, 'interactive-create');

  const forcedPost = readExperienceIntentDeterministic(
    'Put me in a dark cave where I clap',
    { format: 'post' }
  );
  assert.equal(forcedPost.requestedOutput, 'writing-draft');
  assert.equal(EXPERIENCE_INTENT_CLASSES.length, 7);
});
