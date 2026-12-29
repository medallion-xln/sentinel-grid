import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAdapterConformance } from '../src/lab/conformance.js';
import {
  medallionSocialPersonalityAdapter,
  SOCIAL_OBSERVER_ID,
  SOCIAL_ADAPTER_VERSION,
  recommendSocialTurn,
  classifyMiloIntentLive,
} from '../src/adapters/medallion-social-personality/index.js';
import { getPixal3DStatus } from '../../../integration/medallion-creator/pixal3d-bridge.mjs';
import { prepare, manifest } from '../../../integration/medallion-creator/adapter.mjs';

test('Medallion Social Personality adapter conforms strictly to Sentinel Grid R0 SDK', () => {
  const report = runAdapterConformance(medallionSocialPersonalityAdapter, {
    observerId: SOCIAL_OBSERVER_ID,
  });
  assert.deepEqual(report.checks.filter((c) => !c.pass), []);
  assert.equal(report.pass, true);
  assert.equal(medallionSocialPersonalityAdapter.manifest().adapterVersion, SOCIAL_ADAPTER_VERSION);
  assert.equal(medallionSocialPersonalityAdapter.manifest().authority.tier, 'R0');
  assert.equal(medallionSocialPersonalityAdapter.manifest().authority.executionInterface, false);
});

test('Sentinel Grid v0.1.2 routes personality banter, drafting, and clarifying turns cleanly', () => {
  const banter = recommendSocialTurn({ query: 'Hey Milo! How is the creative vibe today?', history: [] });
  assert.equal(banter.sentinel.version, '0.1.4');
  assert.equal(banter.authority.tier, 'R0');
  assert.equal(banter.authority.canDispatch, false);
  assert.equal(banter.mode, 'chat');
  assert.equal(banter.miloStageCue.wave, true);

  const ugc = recommendSocialTurn({
    query: 'Write a 30 second TikTok UGC video script showing my ceramic mug glaze reveal.',
    history: [],
  });
  assert.equal(ugc.mode, 'video');
  assert.equal(ugc.strategy, 'draft-ugc-video');

  const reply = recommendSocialTurn({
    query: 'Help me reply to this follower comment asking if I ship internationally.',
    history: [],
  });
  assert.equal(reply.mode, 'reply');
  assert.equal(reply.strategy, 'draft-comment-reply');

  const vague = recommendSocialTurn({ query: 'write a post', history: [], samples: [] });
  assert.equal(vague.strategy, 'ask-clarifying-question');
  assert.equal(vague.miloStageCue.mood, 'curious');

  const onboard = recommendSocialTurn({
    query: 'Hey Milo! I’m new here — give me a quick interactive tour of Sentinel Grid and show me how to prompt you.',
    history: [],
  });
  assert.equal(onboard.onboarding, true);
  assert.equal(onboard.mode, 'chat');
  assert.equal(onboard.miloStageCue.wave, true);
  assert.match(onboard.personaDirective, /Sentinel Grid v0\.1\.4/);
});

test('Milo adapter integrates Sentinel Grid v0.1.2 personality context and Pixal3D status without breaking contract', () => {
  const pix = getPixal3DStatus();
  assert.equal(pix.provider, 'TencentARC/Pixal3D');
  assert.equal(pix.fallbackRenderer, 'procedural-threejs-milo');

  const out = prepare({
    query: 'Hey Milo, help me brainstorm a fun launch angle for my indie coffee roastery!',
    voice: 'Warm, witty, no hashtags',
    history: [],
    samples: [],
  });
  assert.equal(out.sentinel.version, '0.1.4');
  assert.equal(out.authority.tier, 'R0');
  assert.ok(out.miloStageCue.mood);
  assert.equal(out.pixal3d.provider, 'TencentARC/Pixal3D');
  assert.match(out.messages[0].content, /Personality direction:/);
  assert.equal(manifest.canPublish, false);
  assert.equal(manifest.canMessage, false);
});

test('Live 8-action T4-trained Milo NL-Execution & Accessibility head routes indirect prompts cleanly', () => {
  const a11y = classifyMiloIntentLive({ query: 'everything sliding around on screen is giving me vertigo' });
  assert.equal(a11y.trainedHeadLoaded, true);
  assert.equal(a11y.sentinelVersion, '0.1.4');
  assert.equal(a11y.authority.tier, 'R0');
  assert.equal(a11y.selectedAction, 'accessibility-ux-assist');

  const sim = classifyMiloIntentLive({ query: 'that frozen tundra looks lonely, let us warm it up with some cabins at dusk' });
  assert.equal(sim.selectedAction, 'execute-simulation-intent');
});
