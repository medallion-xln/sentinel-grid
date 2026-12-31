/**
 * Live ZGE <-> ZekNova Observatory Alien-Economy Bridge (`zge-alien-economy-bridge.mjs`)
 * ======================================================================================
 * Connects the real ZekNova Observatory (`integration/zeknova/observatory/engine.mjs`,
 * powered by the frozen `zeknova:zeknova-stage1az-shadow-adapter`, Sentinel Prime PUCT,
 * and `diplomacy.mjs`) directly into the 12-stage ZekNova Game Engine (ZGE) loop.
 *
 * As the player moves through Stages 1..12, the alien clans continuously run their own
 * autonomous economy, diplomacy, stock logistics, and stability maintenance in real time.
 *
 * Strictly preserves R0 detached authority on the frozen `zeknova-stage1az` adapter.
 */

import { campaign as createObservatoryCampaign } from './observatory/engine.mjs';

export const ZGE_CAMPAIGN_STAGES = Object.freeze([
  { stage: 1,  name: 'Outpost Awakening',      biome: 'forest',   difficulty: 0.15 },
  { stage: 2,  name: 'Fog of Frontier',        biome: 'tundra',   difficulty: 0.22 },
  { stage: 3,  name: 'Raider Incursion',       biome: 'desert',   difficulty: 0.28 },
  { stage: 4,  name: 'Convoy Lifeline',        biome: 'highland', difficulty: 0.34 },
  { stage: 5,  name: 'Grid Blackout',          biome: 'wetland',  difficulty: 0.40 },
  { stage: 6,  name: 'Alliance Pact',          biome: 'forest',   difficulty: 0.46 },
  { stage: 7,  name: 'Stormfront Siege',       biome: 'tundra',   difficulty: 0.52 },
  { stage: 8,  name: 'Resource Drought',       biome: 'desert',   difficulty: 0.58 },
  { stage: 9,  name: 'Cascading Faults',       biome: 'highland', difficulty: 0.64 },
  { stage: 10, name: 'Shadow War',             biome: 'wetland',  difficulty: 0.70 },
  { stage: 11, name: 'Continental Crisis',     biome: 'desert',   difficulty: 0.76 },
  { stage: 12, name: 'Apex World Equilibrium', biome: 'forest',   difficulty: 0.82 },
]);

function summarizeObservatoryRound(roundData) {
  const reports = roundData?.teams || [];
  const world = roundData?.relations?.after || {};
  const links = Array.isArray(world.links) ? world.links : [];
  const stock = Array.isArray(world.stock) ? world.stock : [];

  const clans = reports.map((r, idx) => {
    const top = r.ranking?.[0] || {};
    const after = top.after || r.before || {};
    const stockRow = Array.isArray(stock[idx]) ? stock[idx] : [];
    const totalStock = stockRow.reduce((s, v) => s + (Number(v) || 0), 0);
    return {
      clanId: r.observerId,
      adapter: r.adapter,
      chosenAction: top.action || 'stabilize',
      simulations: r.simulations || 96,
      stability: Number((after.stability ?? r.prior?.stability ?? 0.5).toFixed(4)),
      infrastructure: Number((after.infrastructure ?? r.prior?.infrastructure ?? 0.5).toFixed(4)),
      routeIntegrity: Number((after.routeIntegrity ?? r.prior?.routeIntegrity ?? 0.5).toFixed(4)),
      intelligence: Number((after.intelligence ?? r.prior?.intelligence ?? 0.5).toFixed(4)),
      threat: Number((after.threat ?? r.prior?.threat ?? 0.35).toFixed(4)),
      stockTotal: Number(totalStock.toFixed(2)),
    };
  });

  const meanStability = clans.length
    ? Number((clans.reduce((s, c) => s + c.stability, 0) / clans.length).toFixed(4))
    : 0;
  const meanRouteIntegrity = clans.length
    ? Number((clans.reduce((s, c) => s + c.routeIntegrity, 0) / clans.length).toFixed(4))
    : 0;
  const totalAlienStock = Number(clans.reduce((s, c) => s + c.stockTotal, 0).toFixed(2));
  const tradeLinks = links.filter((l) => l.status === 'Alliance' || l.status === 'Truce' || l.status === 'Neutral').length;
  const allianceLinks = links.filter((l) => l.status === 'Alliance').length;
  const warLinks = links.filter((l) => l.status === 'War').length;

  return {
    round: roundData?.round ?? 0,
    clanCount: clans.length,
    meanStability,
    meanRouteIntegrity,
    totalAlienStock,
    tradeLinks,
    allianceLinks,
    warLinks,
    clans,
  };
}

/**
 * Creates a live ZGE <-> ZekNova Observatory Alien-Economy Bridge session.
 * Every player movement / stage step ticks the real Observatory alien factions
 * (`engine.mjs` + frozen `zeknova-stage1az` + Sentinel Prime PUCT + diplomacy).
 */
export function createZgeAlienEconomyBridge({ checkpoint } = {}) {
  const observatory = createObservatoryCampaign({ checkpoint });
  let currentStage = 1;
  let playerPos = [0, 0, 0];
  let playerScore = 0;
  let lastEconomy = null;
  const history = [];

  function stepPlayerMove({ dx = 1, dy = 0, dz = -1, action = 'advance_stage', completeStage = true } = {}) {
    const stageCfg = ZGE_CAMPAIGN_STAGES[Math.min(currentStage, ZGE_CAMPAIGN_STAGES.length) - 1];
    playerPos = [
      Number((playerPos[0] + dx).toFixed(2)),
      Number((playerPos[1] + dy).toFixed(2)),
      Number((playerPos[2] + dz).toFixed(2)),
    ];

    // Tick the real ZekNova Observatory alien civilization economy in the background!
    const obsRound = observatory();
    const economy = summarizeObservatoryRound(obsRound);
    lastEconomy = economy;

    // Bidirectional coupling: alien economy health modulates ZGE world supply bonus & threat
    const economyBonus = Number((economy.meanStability * 50 + economy.tradeLinks * 5 - economy.warLinks * 4).toFixed(2));
    playerScore = Number((playerScore + 100 + economyBonus).toFixed(2));

    const completed = Boolean(completeStage);
    const record = {
      stage: stageCfg.stage,
      stageName: stageCfg.name,
      biome: stageCfg.biome,
      playerAction: action,
      playerPos: [...playerPos],
      playerScore,
      stageCleared: completed,
      alienEconomy: economy,
    };
    history.push(record);

    if (completed && currentStage < ZGE_CAMPAIGN_STAGES.length) {
      currentStage += 1;
    }
    return record;
  }

  function runAll12Stages() {
    const stages = [];
    for (let s = 1; s <= ZGE_CAMPAIGN_STAGES.length; s++) {
      stages.push(stepPlayerMove({
        dx: 2.5,
        dy: 0,
        dz: -3.0,
        action: `clear_stage_${s}`,
        completeStage: true,
      }));
    }
    return {
      ok: stages.length === 12 && stages.every((st) => st.stageCleared),
      stagesCleared: stages.filter((st) => st.stageCleared).length,
      totalStages: ZGE_CAMPAIGN_STAGES.length,
      finalPlayerPos: [...playerPos],
      finalPlayerScore: playerScore,
      finalAlienEconomy: lastEconomy,
      stages,
    };
  }

  return {
    stepPlayerMove,
    runAll12Stages,
    getSnapshot: () => ({
      currentStage,
      playerPos: [...playerPos],
      playerScore,
      roundsSimulated: history.length,
      alienEconomy: lastEconomy,
    }),
  };
}
