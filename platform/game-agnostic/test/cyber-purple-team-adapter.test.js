import test from 'node:test';
import assert from 'node:assert/strict';
import { runAdapterConformance } from '../src/lab/conformance.js';
import {
  cyberPurpleTeamAdapter,
  recommendCyberTurn,
  BLUE_ACTIONS,
  RED_ACTIONS,
} from '../src/adapters/cyber-purple-team/index.js';

test('cyberPurpleTeamAdapter passes strict R0 conformance for BOTH blue-defender and red-adversary', () => {
  for (const observerId of ['blue-defender', 'red-adversary']) {
    const report = runAdapterConformance(cyberPurpleTeamAdapter, { observerId, seed: 42, maxSteps: 6 });
    assert.equal(report.pass, true, `${observerId} failed: ${JSON.stringify(report.checks?.filter((c) => !c.pass))}`);
  }
  const m = cyberPurpleTeamAdapter.manifest();
  assert.equal(m.authority.tier, 'R0');
  assert.equal(m.authority.executionInterface, false);
  assert.equal(m.authority.canExecuteNetworkActions, false);
});

test('20-episode Purple-Team Arena: Sentinel Grid v0.1.4 Defense outperforms naive patch-only baseline', () => {
  function runArena(bluePolicy, episodes = 20) {
    let vaultProtected = 0, contained = 0;
    for (let ep = 0; ep < episodes; ep++) {
      let state = cyberPurpleTeamAdapter.initialState({ seed: 100 + ep });
      while (!cyberPurpleTeamAdapter.isTerminal(state)) {
        const obs = state.activeObserver;
        const actionName = obs === 'blue-defender'
          ? bluePolicy(state)
          : recommendCyberTurn(state, 'red-adversary').selectedAction;
        const res = cyberPurpleTeamAdapter.step(
          state,
          { actionId: `sentinel-cyber-purple-team/${obs}/${actionName}`, actorId: obs, target: { kind: 'network', id: 'enterprise-sim' }, parameters: {} },
          { mode: 'detached-simulation' },
        );
        state = res.state;
      }
      if (!state.vaultBreached) vaultProtected++;
      if (state.redContained) contained++;
    }
    return { episodes, vaultProtected, contained, protectRatePct: Number(((vaultProtected / episodes) * 100).toFixed(1)) };
  }

  const sentinelBlue = runArena((s) => recommendCyberTurn(s, 'blue-defender').selectedAction);
  const naivePatchOnly = runArena(() => 'patch-critical-node');

  assert.equal(BLUE_ACTIONS.length, 6);
  assert.equal(RED_ACTIONS.length, 6);
  assert.ok(sentinelBlue.protectRatePct >= naivePatchOnly.protectRatePct,
    `Expected Sentinel Grid defense (${sentinelBlue.protectRatePct}%) >= naive (${naivePatchOnly.protectRatePct}%)`);
  assert.ok(sentinelBlue.protectRatePct >= 85, `Expected strong defense protect rate >= 85%, got ${sentinelBlue.protectRatePct}%`);
  console.log('PURPLE_TEAM_ARENA:', JSON.stringify({ sentinelBlue, naivePatchOnly }));
});
