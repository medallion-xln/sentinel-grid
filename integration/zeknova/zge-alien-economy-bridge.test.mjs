import test from 'node:test';
import assert from 'node:assert/strict';
import { createZgeAlienEconomyBridge, ZGE_CAMPAIGN_STAGES } from './zge-alien-economy-bridge.mjs';

test('Live ZGE <-> ZekNova Observatory bridge keeps all 5 alien clans running economy, logistics, and stability across Stages 1-12', () => {
  assert.equal(ZGE_CAMPAIGN_STAGES.length, 12);
  const bridge = createZgeAlienEconomyBridge();
  const run = bridge.runAll12Stages();

  // Player cleared all 12 stages while moving through the world
  assert.equal(run.ok, true);
  assert.equal(run.stagesCleared, 12);
  assert.equal(run.stages.length, 12);
  assert.equal(run.finalPlayerPos[0], 30);
  assert.equal(run.finalPlayerPos[2], -36);

  // Every single stage ticked the real frozen zeknova-stage1az adapter across all 5 alien clans
  for (let i = 0; i < 12; i++) {
    const st = run.stages[i];
    assert.equal(st.stage, i + 1);
    assert.equal(st.alienEconomy.clanCount, 5);
    assert.ok(st.alienEconomy.meanStability > 0.1, `Stage ${i + 1} alien stability collapsed`);
    assert.ok(st.alienEconomy.meanRouteIntegrity > 0.1, `Stage ${i + 1} alien logistics collapsed`);
    assert.ok(st.alienEconomy.totalAlienStock >= 0, `Stage ${i + 1} alien stock invalid`);
    for (const clan of st.alienEconomy.clans) {
      assert.equal(clan.adapter, 'zeknova-stage1az-shadow-adapter');
      assert.equal(clan.simulations, 96);
      assert.ok(typeof clan.chosenAction === 'string' && clan.chosenAction.length > 0);
    }
  }

  // Verify live alien diplomacy/trade links remained active at Stage 12
  const fin = run.finalAlienEconomy;
  assert.ok(fin.tradeLinks + fin.warLinks > 0, 'Expected active inter-clan diplomatic/trade links');
  console.log(
    `ZGE_ALIEN_BRIDGE PASS | 12/12 stages cleared | 5 alien clans live | ` +
    `final meanStability=${fin.meanStability} | meanRoute=${fin.meanRouteIntegrity} | ` +
    `stock=${fin.totalAlienStock} | tradeLinks=${fin.tradeLinks} | warLinks=${fin.warLinks}`
  );
});
