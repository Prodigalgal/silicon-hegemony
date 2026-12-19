import { ACTION_POINT_TICK_MS, ECONOMY_TICK_MS, FORMATION_AP_TICK_MS, RESEARCH_TICK_MS, SUPPLY_TICK_MS } from './realtimeConstants.js';
import {
    GARRISON_SUPPRESSION_THRESHOLD,
    REALTIME_RESOURCE_TUNING,
    REBELLION_THRESHOLD,
    resolveGlobalCrisisModifiers,
    SEASONS,
    TURNS_PER_SEASON,
} from '../../game/constants.js';
import { getTerritoryCatalog, setTerritoryCatalog } from '../../game/territoryCatalog.js';
import { buildCampaignCatalogAdapter } from '../../game/campaignMap/campaignMapGenerator.js';
import { replenishFormationsApTick, replenishFormationsManpowerTick, syncTerritoryArmyFromLiveFormations } from '../../game/formations/formationApRules.js';
import { consolidatePeacetimeOccupationTick } from '../../game/combat/frontlineResolutionSystem.js';
import { advanceGlobalCrisisLifecycle } from './economy/globalCrisisLifecycle.js';
import { advanceEconomySimulation } from '../../game/economyResourceSystem.js';
import { getBattlefieldSimulation } from '../../game/battlefield/battlefieldRegistry.js';
import { calculateFactionEconomyBreakdown, getFactionComputingPowerPerSupplyTick } from './economy/territoryEconomy.js';
import { updateFactionTotals } from './realtimeState.js';
import { CHRONICLE_CATEGORIES, recordChronicleMilestone, recordChroniclePeakSnapshot } from '../../game/matchChronicleAnalytics.js';
import { FORMATION_BRANCHES, isAirFormation, isFormationEntity, isNavalFormation } from '../../game/formations/formationCatalog.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../../game/broadcastBubbles.js';
import { buildCameraHint, queueWorldEvent } from './realtimeWorldEvents.js';
import { summarizeDiplomacy } from '../../game/diplomacySystem.js';
import { getTerritoryGeneral, resolveEconomyModifiers } from '../../game/unifiedModifiers.js';
import { getFormationLiveStrength } from '../../game/formations/formationManagement.js';
import {
    computeFactionSupplyNetworkSnapshot,
    FIELD_SUPPLY_CONTESTED_DRAIN_PER_TICK,
    FIELD_SUPPLY_IDLE_DRAIN_PER_TICK,
    FIELD_SUPPLY_MAX,
    FIELD_SUPPLY_REFILL_PER_TICK,
} from '../../game/supplyLineRules.js';
import { isWinterAffectedTerritory } from '../../game/mapUtils.js';
import { evacuateForeignUnitsAfterCapture } from '../../game/combat/frontlineEvacuation.js';
import { getResourceProfile } from '../../game/economyResourceCatalog.js';
import { RESOURCE_SHORTAGE_METADATA } from '../../game/resourceShortageEffects.js';
import { advanceTechnologyResearch } from '../../game/technologySystem.js';
import { getTechnologyProfile } from '../../game/technologyCatalog.js';
import { advanceSupplyLogisticsSimulation } from '../../game/supplyLogisticsSystem.js';

export { calculateTerritoryEconomyMetrics, calculateFactionEconomyBreakdown } from './economy/territoryEconomy.js';

export function processActionPointTicks(state) {
  while (state.realtime.lastActionPointTickMs + ACTION_POINT_TICK_MS <= state.simulationTimeMs) {
    state.realtime.lastActionPointTickMs += ACTION_POINT_TICK_MS;
    Object.values(state.factions).forEach((faction) => {
      if (!faction || faction.isDefeated) return;
      const isBankrupt = (Number(faction.money) || 0) <= 0 && (Number(faction.lastUpkeepDeficit) || 0) > 0;
      if (isBankrupt) {
        faction.bankruptApSkip = !faction.bankruptApSkip;
        if (faction.bankruptApSkip) {
          return;
        }
      } else if (faction.bankruptApSkip) {
        faction.bankruptApSkip = false;
      }
      faction.actionPoints = Math.min(
        faction.actionPointCap ?? REALTIME_RESOURCE_TUNING.actionPointCap,
        (faction.actionPoints ?? 0) + 1,
      );
    });
  }
}

export function processFormationApTicks(state) {
  if (!state?.campaignMap) {
    return 0;
  }
  if (getTerritoryCatalog()?.seed !== state.campaignMap.seed) {
    setTerritoryCatalog(buildCampaignCatalogAdapter(state.campaignMap));
  }
  let ranCycles = 0;
  while ((state.realtime.lastFormationApTickMs ?? 0) + FORMATION_AP_TICK_MS <= state.simulationTimeMs) {
    state.realtime.lastFormationApTickMs = (state.realtime.lastFormationApTickMs ?? 0) + FORMATION_AP_TICK_MS;
    replenishFormationsApTick(state);
    replenishFormationsManpowerTick(state);
    if (!state.pixelSandboxEnabled) consolidatePeacetimeOccupationTick(state, state.realtime.lastFormationApTickMs);
    ranCycles += 1;
  }
  return ranCycles;
}

export function processEconomyTicks(state) {
  let ranEconomy = false;
  while (state.realtime.lastEconomyTickMs + ECONOMY_TICK_MS <= state.simulationTimeMs) {
    ranEconomy = true;
    state.realtime.lastEconomyTickMs += ECONOMY_TICK_MS;
    const tickMs = state.realtime.lastEconomyTickMs;
    advanceGlobalCrisisLifecycle(state, tickMs);
    const result = advanceEconomySimulation(state, {
      nowMs: tickMs,
      battlefield: state.pixelSandboxEnabled ? getBattlefieldSimulation(state.battlefieldSessionId) : null,
    });
    updateRealtimeDemographicsAndSatisfaction(state, tickMs);
    updateFactionWarExhaustionAndCalendar(state, tickMs);
    const touchedBankruptTerritories = new Set();
    Object.keys(state.factions).forEach((factionId) => {
      const faction = state.factions[factionId];
      if (!faction || Object.isFrozen(faction)) return;
      const breakdown = calculateFactionEconomyBreakdown(state, factionId);
      const nextMoney = (Number(faction.money) || 0) + breakdown.netIncome - breakdown.upkeepDeficit;
      faction.money = Math.max(0, Math.round(nextMoney));
      faction.lastUpkeepDeficit = breakdown.upkeepDeficit;
      if (faction.money <= 0 && breakdown.upkeepDeficit > 0) {
        faction.consecutiveDeficitTicks = (Number(faction.consecutiveDeficitTicks) || 0) + 1;
        applyBankruptcyDesertionPenalty(state, faction, breakdown, tickMs, touchedBankruptTerritories);
      } else {
        faction.consecutiveDeficitTicks = 0;
      }
    });
    touchedBankruptTerritories.forEach((tid) => {
      if (!Object.isFrozen(state.territories?.[tid])) {
        syncTerritoryArmyFromLiveFormations(state, tid);
      }
    });
    queueEconomyEvents(state, result.events);
  }
  if (ranEconomy) {
    updateFactionTotals(state);
    recordChroniclePeakSnapshot(state);
  }
}

function applyBankruptcyDesertionPenalty(state, faction, breakdown, tickMs, touchedTerritories) {
  if (!faction?.id || (faction.consecutiveDeficitTicks ?? 0) < 3) return;
  const sandbox = state?.totalWarSandbox;
  if (sandbox?.entities?.byId) {
    Object.keys(sandbox.entities.byId).forEach((entityId) => {
      const e = sandbox.entities.byId[entityId];
      if (!e || e.factionId !== faction.id || e.state !== 'idle' || e.missionId || !isFormationEntity(e)) return;
      const maxHp = Math.max(1, Number(e.maxHp) || 1);
      const curHp = Math.max(0, Number(e.hp ?? maxHp));
      const minFloor = Math.max(1, Math.round(maxHp * 0.25));
      if (curHp <= minFloor) return;
      const nextHp = Math.max(minFloor, Math.round(curHp - maxHp * 0.02));
      if (nextHp < curHp) {
        sandbox.entities.byId[entityId] = { ...e, hp: nextHp };
        if (e.territoryId && touchedTerritories) {
          touchedTerritories.add(e.territoryId);
        }
      }
    });
  }
  recordChronicleMilestone(state, {
    dedupeKey: `first_bankrupt:${faction.id}`,
    category: CHRONICLE_CATEGORIES.ECONOMY,
    severity: 'warning',
    title: `财政危机：${faction.name ?? faction.id} 首次破产违约`,
    summary: `${faction.name ?? faction.id} 国库枯竭并触发军饷赤字逃兵。`,
    factionIds: [faction.id],
    timeMs: tickMs,
  });
  recordBroadcastBubble(state, {
    factionId: faction.id,
    category: BROADCAST_CATEGORIES.ECONOMY,
    priority: 76,
    title: '财政警报',
    text: `国库归零，赤字 ${breakdown.upkeepDeficit} 引发士气动荡与逃兵！`,
    createdAtMs: tickMs,
  });
  queueWorldEvent(state, {
    category: 'economy',
    severity: 'warning',
    factionIds: [faction.id],
    dedupeKey: `bankruptcy:${faction.id}:${Math.floor(tickMs / 30000)}`,
    watchPriority: 78,
    title: `${faction.name ?? faction.id} 财政破产警报`,
    summary: `${faction.name ?? faction.id} 国库枯竭且赤字达 ${breakdown.upkeepDeficit}，部队士气下滑、AP 恢复减半并出现逃兵减员！`,
    occurredAtMs: tickMs,
  });
}

function updateFactionWarExhaustionAndCalendar(state, tickMs) {
  const occByTerritory = state.totalWarSandbox?.occupation?.byTerritoryId || {};
  const contestedCountByFaction = {};
  for (const tid in state.territories || {}) {
    if (!Object.hasOwn(state.territories, tid)) continue;
    const t = state.territories[tid];
    if (t?.owner && occByTerritory[tid]?.contested) {
      contestedCountByFaction[t.owner] = (contestedCountByFaction[t.owner] || 0) + 1;
    }
  }
  Object.values(state.factions || {}).forEach((faction) => {
    if (!faction || faction.isDefeated || Object.isFrozen(faction)) return;
    const atWarCount = summarizeDiplomacy(state, faction.id)?.atWarWith?.length ?? 0;
    const contestedOwnedCount = contestedCountByFaction[faction.id] || 0;
    const econMods = resolveEconomyModifiers(state, faction.id);
    const cur = Math.max(0, Math.min(100, Number(faction.warExhaustion) || 0));
    const delta = (atWarCount > 0 || contestedOwnedCount > 0)
      ? (1.5 * atWarCount + 0.8 * contestedOwnedCount) * (econMods.warExhaustionAccumMult ?? 1.0)
      : -2.5 * (econMods.warExhaustionRecoverMult ?? 1.0);
    faction.warExhaustion = Math.max(0, Math.min(100, Math.round((cur + delta) * 10) / 10));

    if (faction.reputation_penalty && (Number(faction.reputation_penalty.turns) || 0) > 0) {
      const nextTurns = (Number(faction.reputation_penalty.turns) || 0) - 1;
      if (nextTurns <= 0) {
        faction.reputation_penalty = { turns: 0, value: 0 };
      } else {
        faction.reputation_penalty = {
          ...faction.reputation_penalty,
          turns: nextTurns,
        };
      }
    }
  });

  if (state.turn && !Object.isFrozen(state.turn)) {
    const dayNum = Math.max(1, Number(state.turn.number) || 1);
    state.turn.season = Math.floor((dayNum - 1) / Math.max(1, TURNS_PER_SEASON)) % 4;
  }

  // 每 30 秒衰减条约剩余周期（turns_left）并清理到期条约
  const lastTreatyDecayMs = state.realtime?.lastTreatyDecayTickMs ?? 0;
  if (state.diplomaticTies && !Object.isFrozen(state.diplomaticTies) && lastTreatyDecayMs + 30000 <= tickMs) {
    state.realtime.lastTreatyDecayTickMs = tickMs;
    Object.keys(state.diplomaticTies).forEach((fid) => {
      const peers = state.diplomaticTies[fid];
      if (!peers || Object.isFrozen(peers)) return;
      Object.keys(peers).forEach((pid) => {
        const tie = peers[pid];
        if (tie && Number.isFinite(tie.turns_left)) {
          const nextLeft = tie.turns_left - 1;
          if (nextLeft <= 0) {
            delete peers[pid];
          } else {
            tie.turns_left = nextLeft;
          }
        }
      });
    });
  }
}

function updateRealtimeDemographicsAndSatisfaction(state, tickMs = 0) {
  const sandbox = state.totalWarSandbox;
  const occByTerritory = sandbox?.occupation?.byTerritoryId || {};

  const liveArmyByTerritoryId = {};
  const logisticsBonusByTerritoryId = {};
  if (sandbox?.entities?.byId) {
    Object.values(sandbox.entities.byId).forEach((entity) => {
      if (!entity || entity.state === 'dead' || !entity.territoryId || !isFormationEntity(entity)) return;
      if (!isAirFormation(entity) && !isNavalFormation(entity)) {
        liveArmyByTerritoryId[entity.territoryId] = (liveArmyByTerritoryId[entity.territoryId] || 0)
          + getFormationLiveStrength(entity);
      }
      const branch = entity.metadata?.formationBranch;
      if (branch === FORMATION_BRANCHES.LOGISTICS_CORPS || entity.metadata?.role === 'logistics') {
        const hpRatio = entity.maxHp > 0 ? Math.max(0.2, (entity.hp ?? entity.maxHp) / entity.maxHp) : 1;
        const stance = entity.metadata?.stance || 'defend';
        const perCorps = (stance === 'attack' || stance === 'counterattack') ? 25 : 55;
        logisticsBonusByTerritoryId[entity.territoryId] = (logisticsBonusByTerritoryId[entity.territoryId] || 0)
          + perCorps * hpRatio;
      }
    });
  }

  const seasonIndex = Number(state.turn?.season ?? 0);
  const seasonSupplyBase = SEASONS[seasonIndex]?.supply_mod ?? 1.0;
  const crisisMods = resolveGlobalCrisisModifiers(state);
  const nowSimMs = Number(state?.simulationTimeMs) || tickMs || 0;
  const supplySnapshotByFaction = {};
  Object.values(state.territories || {}).forEach((t) => {
    if (t?.owner && !supplySnapshotByFaction[t.owner]) {
      supplySnapshotByFaction[t.owner] = computeFactionSupplyNetworkSnapshot(state, t.owner, nowSimMs);
    }
  });

  Object.values(state.territories || {}).forEach((territory) => {
    if (!territory || !territory.owner || Object.isFrozen(territory)) return;
    const faction = state.factions?.[territory.owner];
    if (!faction) return;

    // 停电计时过期自动恢复；破坏冷却与游说疲劳逐周期自然消退
    if (territory.is_blackout && Number.isFinite(territory.blackoutUntilMs) && (state.simulationTimeMs ?? 0) >= territory.blackoutUntilMs) {
      territory.is_blackout = false;
      delete territory.blackoutUntilMs;
    }
    if ((territory.sabotaged_turns || 0) > 0) {
      territory.sabotaged_turns = Math.max(0, territory.sabotaged_turns - 1);
    }
    if ((territory.lobbying_fatigue || 0) > 0) {
      territory.lobbying_fatigue = Math.max(0, Math.round((territory.lobbying_fatigue - 0.1) * 100) / 100);
    }

    const settlementId = sandbox?.settlements?.byTerritoryId?.[territory.id];
    const settlement = settlementId ? sandbox?.settlements?.byId?.[settlementId] : null;
    const econSummary = settlementId ? sandbox?.economy?.bySettlementId?.[settlementId] : null;
    const shortages = econSummary?.shortages || {};
    const foodShort = shortages.food?.severity || 0;
    const medShort = shortages.medicine?.severity || 0;
    const powerShort = shortages.power?.severity || 0;
    const isContested = Boolean(occByTerritory[territory.id]?.contested);

    const unifiedEcon = resolveEconomyModifiers(state, faction.id, territory.id);
    const stationedGeneral = getTerritoryGeneral(state, faction.id, territory.id);

    // 计算地方实时补给承载与军队超载情况（工业+补给站+铁路+枢纽+后勤编组+季节气候 vs 驻扎实兵+交战+后勤天才将领）
    const garrisonCount = state?.campaignMap && liveArmyByTerritoryId[territory.id] !== undefined
      ? liveArmyByTerritoryId[territory.id]
      : (liveArmyByTerritoryId[territory.id] !== undefined
        ? liveArmyByTerritoryId[territory.id]
        : ((Number(territory.army?.regulars) || 0) + (Number(territory.army?.militia) || 0)));
    const railLevel = Math.max(Number(territory.rail_level) || 0, territory.hasRail ? 1 : 0);
    const navalBaseLevel = Math.max(Number(territory.naval_bases) || 0, Number(territory.facilities?.navalBase) || 0);
    const seaCtrl = sandbox?.theaterControl?.seaByTerritoryId?.[territory.id] || null;
    const isNavalBlockaded = Boolean(
      seaCtrl
      && seaCtrl.mission === 'blockade'
      && seaCtrl.factionId
      && seaCtrl.factionId !== territory.owner
      && (seaCtrl.expiresAtMs ?? Number.POSITIVE_INFINITY) >= nowSimMs,
    );
    const blockadeSupplyMult = isNavalBlockaded ? 0.65 : 1.0;
    const hubBonus = (Number(territory.hubTier) || 1) >= 2 ? (Number(territory.hubTier) - 1) * 20 : 0;
    const logisticsCorpBonus = logisticsBonusByTerritoryId[territory.id] || 0;
    const winterAffected = isWinterAffectedTerritory(territory, seasonIndex)
      || (seasonIndex === 3 && (String(territory.terrain || '').toUpperCase().includes('MOUNTAIN') || (Number(territory.latitude) || 0) >= 20));
    const effectiveSeasonMod = seasonIndex === 3 ? (winterAffected ? seasonSupplyBase : 0.88) : seasonSupplyBase;

    const supplySnap = supplySnapshotByFaction[faction.id];
    const lineConnected = Boolean(territory.is_capital || (supplySnap ? supplySnap.allConnectedIds.has(territory.id) : true));
    territory.supply_line_connected = lineConnected;
    if (lineConnected) {
      territory.supply_source = (territory.is_capital || supplySnap?.landConnectedIds.has(territory.id)) ? 'land' : 'sea';
      const prevField = Number.isFinite(Number(territory.field_supply)) ? Number(territory.field_supply) : FIELD_SUPPLY_MAX;
      territory.field_supply = Math.min(FIELD_SUPPLY_MAX, Math.round(prevField + FIELD_SUPPLY_REFILL_PER_TICK));
      territory.is_supplied = true;
    } else {
      const prevField = (territory.is_supplied === false && territory.supply_source !== 'field')
        ? 0
        : (Number.isFinite(Number(territory.field_supply)) ? Number(territory.field_supply) : FIELD_SUPPLY_MAX);
      let drain = isContested
        ? FIELD_SUPPLY_CONTESTED_DRAIN_PER_TICK
        : (garrisonCount > 0 ? FIELD_SUPPLY_IDLE_DRAIN_PER_TICK : 8);
      if (garrisonCount > 10000) {
        drain += ((garrisonCount - 10000) / 10000) * 3.5;
      }
      if (logisticsCorpBonus > 0) drain *= 0.65;
      if (stationedGeneral?.trait === 'LOGISTICS_GENIUS') drain *= 0.75;
      if ((Number(territory.supply_depots) || 0) > 0) {
        drain *= Math.max(0.55, 1 - Number(territory.supply_depots) * 0.22);
      }
      if (winterAffected) drain *= 1.25;
      const nextField = Math.max(0, Math.round(prevField - Math.max(6, drain)));
      territory.field_supply = nextField;
      territory.is_supplied = nextField > 0;
      territory.supply_source = nextField > 0 ? 'field' : 'none';
    }

    if (sandbox?.entities?.byId && sandbox?.entities?.byTerritoryId?.[territory.id] && !Object.isFrozen(sandbox.entities.byId)) {
      sandbox.entities.byTerritoryId[territory.id].forEach((eid) => {
        const ent = sandbox.entities.byId[eid];
        if (!ent || ent.factionId !== faction.id || ent.state === 'dead' || isAirFormation(ent) || isNavalFormation(ent) || Object.isFrozen(ent)) {
          return;
        }
        if ((ent.metadata?.fieldSupply ?? null) !== territory.field_supply) {
          sandbox.entities.byId[eid] = {
            ...ent,
            metadata: {
              ...(ent.metadata || {}),
              fieldSupply: territory.field_supply,
            },
          };
        }
      });
    }

    const baseSupplyCapacity = (Number(territory.factories) || 0) * 75
      + (Number(territory.supply_depots) || 0) * 120
      + (isNavalBlockaded ? 0 : navalBaseLevel * 45)
      + railLevel * 40
      + hubBonus
      + logisticsCorpBonus
      + (territory.is_capital ? 180 : 75);
    const supplyCapacity = Math.max(25, Math.round(baseSupplyCapacity * (unifiedEcon.supplyProdMult ?? 1) * effectiveSeasonMod * blockadeSupplyMult * (crisisMods.supplyCapacityMult ?? 1.0)));
    const combatSurgeMult = isContested ? 1.35 : 1.0;
    const generalDemandMult = stationedGeneral?.trait === 'LOGISTICS_GENIUS' ? 0.75 : 1.0;
    const rawSupplyDemand = (garrisonCount / 1000) * 1.5 * combatSurgeMult * generalDemandMult;
    const supplyDemand = Math.round(rawSupplyDemand * 10) / 10;
    const supplyLoadRatio = !territory.is_supplied
      ? 2.0
      : Math.round((rawSupplyDemand / Math.max(1, supplyCapacity)) * 100) / 100;

    territory.supply_capacity = supplyCapacity;
    territory.supply_demand = supplyDemand;
    territory.supply_load_ratio = supplyLoadRatio;

    const overloadSeverity = territory.is_supplied
      ? (supplyLoadRatio > 1.0 ? Math.min(1.0, (supplyLoadRatio - 1.0) / 0.85) : 0)
      : 1.0;
    // 补给线/超载/粮食短缺归入后勤断粮强度；弹药/燃料/电力/建材/芯片/算力/医疗各自独立生效，绝不混为一谈扣人员！
    const supplyShortageSeverity = Math.max(
      overloadSeverity,
      foodShort >= 0.35 ? foodShort : 0,
    );
    territory.supply_shortage_severity = Math.round(supplyShortageSeverity * 100) / 100;
    territory.supply = territory.supply_source === 'field'
      ? Math.max(0, Math.round(territory.field_supply))
      : (territory.is_supplied
        ? Math.max(0, Math.min(999, Math.round(supplyCapacity - rawSupplyDemand)))
        : 0);

    const stabilityTech = Number(faction?.technology?.modifiers?.civilianStability) || 0;
    const taxMode = faction.tax_rate ?? 'MEDIUM';
    const taxSatDelta = taxMode === 'LOW' ? 1.2 : (taxMode === 'HIGH' ? -1.2 : 0.2);

    let satDelta = taxSatDelta + (unifiedEcon.satisfactionBonus || 0);
    if (foodShort >= 0.25) satDelta -= 2.0 * foodShort;
    else satDelta += 0.45;
    if (medShort >= 0.25) satDelta -= 1.2 * medShort;
    else satDelta += 0.25;
    if (powerShort >= 0.35 || territory.is_blackout) satDelta -= 1.4;
    if (isContested) satDelta -= 2.2;
    if (crisisMods.satisfactionDelta) satDelta += crisisMods.satisfactionDelta;
    if ((Number(faction.money) || 0) <= 0 && (Number(faction.lastUpkeepDeficit) || 0) > 0) {
      satDelta -= Math.min(4.0, 1.2 + ((Number(faction.lastUpkeepDeficit) || 0) / 100) * 1.5);
    }
    if (satDelta < 0 && stabilityTech > 0) {
      satDelta *= Math.max(0.65, 1 - stabilityTech);
    }

    // 向民心均衡锚点产生阻尼：高不满危机中不强行把民意拉回，允许低民心触发真实动荡与叛乱
    const eqTarget = Math.min(92, 74 + Math.min(8, (territory.civilian_factories || 0) * 2) + Math.round(stabilityTech * 100));
    const curSat = Number.isFinite(Number(territory.satisfaction)) ? Number(territory.satisfaction) : 70;
    let drift = (eqTarget - curSat) * 0.08;
    if (curSat < REBELLION_THRESHOLD) {
      drift = satDelta >= 0 ? drift * 0.35 : 0;
    } else if (satDelta < 0 && drift > 0) {
      drift *= 0.35;
    }
    const nextSat = Math.max(0, Math.min(98, Math.round((curSat + satDelta + drift) * 10) / 10));
    territory.satisfaction = Math.round(nextSat);
    territory.has_supply_shortage = Boolean(
      !territory.is_supplied
      || supplyLoadRatio > 1.05
      || foodShort >= 0.55,
    );

    if (settlement && !Object.isFrozen(settlement)) {
      settlement.safety = Math.max(15, Math.min(100, Math.round(territory.satisfaction * 0.85 + (territory.fort_level || 0) * 8 - (isContested ? 22 : 0))));
    }
    if (state.pixelSandboxEnabled) {
      // Entity births, casualties and schisms own these changes in the physical sandbox.
      delete territory.is_suppressed;
      delete territory.unrest_ticks;
      return;
    }

    // 人口随民心与粮药保障动态变化（含生化瘟疫危机减员）
    const curPop = Math.max(50000, Number(territory.population) || 500000);
    let growthRate = isContested || foodShort >= 0.45
      ? -0.0008
      : 0.00085 * (0.5 + (territory.satisfaction / 100) * 0.8);
    if (crisisMods.populationGrowthMode === 'plague') {
      const hasMed = (settlement?.storage?.medicine ?? 0) > 5 && medShort < 0.25;
      growthRate = hasMed ? -0.002 : -0.004;
    }
    const nextPop = Math.max(50000, Math.round(curPop * (1 + growthRate)));
    territory.population = nextPop;
    if (settlement && !Object.isFrozen(settlement)) {
      settlement.population = nextPop;
    }

    // 叛乱 / 戒严镇压结算（REBELLION_THRESHOLD & GARRISON_SUPPRESSION_THRESHOLD）
    if (territory.satisfaction < REBELLION_THRESHOLD) {
      const suppressionNeed = Math.max(5000, nextPop * 0.005);
      const suppressionRatio = garrisonCount / suppressionNeed;
      if (suppressionRatio >= GARRISON_SUPPRESSION_THRESHOLD) {
        territory.is_suppressed = true;
        territory.unrest_ticks = 0;
      } else {
        territory.is_suppressed = false;
        territory.unrest_ticks = (Number(territory.unrest_ticks) || 0) + 1;
        if (territory.unrest_ticks === 1) {
          queueWorldEvent(state, {
            category: 'economy',
            severity: 'warning',
            factionIds: [faction.id],
            territoryIds: [territory.id],
            watchPriority: 74,
            dedupeKey: `unrest_warning:${territory.id}:${faction.id}`,
            title: `${territory.name ?? territory.id} 爆发民变前兆`,
            summary: `${territory.name ?? territory.id} 满意度跌至 ${territory.satisfaction}% 且缺乏驻军弹压，若不改善民生或调兵镇压将爆发独立叛乱！`,
            occurredAtMs: tickMs,
          });
        } else if (territory.unrest_ticks >= 3) {
          if (territory.is_capital) {
            faction.money = Math.round((Number(faction.money) || 0) * 0.88);
            territory.sabotaged_turns = (Number(territory.sabotaged_turns) || 0) + 2;
            territory.satisfaction = 30;
            territory.unrest_ticks = 0;
            queueWorldEvent(state, {
              category: 'economy',
              severity: 'warning',
              factionIds: [faction.id],
              territoryIds: [territory.id],
              watchPriority: 84,
              dedupeKey: `capital_riot:${territory.id}:${tickMs}`,
              title: `${territory.name ?? territory.id} 首都暴动`,
              summary: `${faction.name ?? faction.id} 首都因持续极度不满爆发市民暴动，国库损失 12% 且设施遭到破坏。`,
              occurredAtMs: tickMs,
            });
          } else {
            const oldOwnerName = faction.name ?? faction.id;
            territory.owner = null;
            territory.satisfaction = 45;
            territory.unrest_ticks = 0;
            territory.is_suppressed = false;
            if (settlement && !Object.isFrozen(settlement)) {
              settlement.factionId = null;
            }
            if (sandbox?.entities?.byId) {
              evacuateForeignUnitsAfterCapture(state, territory.id, null, null, state.simulationTimeMs ?? tickMs, {
                prevOwnerFactionId: faction.id,
              });
            } else {
              territory.army = { regulars: 0, militia: Math.min(8000, Math.max(2000, Math.round(nextPop * 0.008))) };
            }
            queueWorldEvent(state, {
              category: 'combat',
              severity: 'important',
              factionIds: [faction.id],
              territoryIds: [territory.id],
              watchPriority: 86,
              dedupeKey: `rebellion:${territory.id}:${tickMs}`,
              title: `${territory.name ?? territory.id} 起义脱离控制`,
              summary: `因长期不满且无重兵驻守镇压，${territory.name ?? territory.id} 爆发武装起义脱离 ${oldOwnerName} 宣告中立！`,
              occurredAtMs: tickMs,
            });
          }
        }
      }
    } else {
      territory.is_suppressed = false;
      territory.unrest_ticks = 0;
    }
  });
}

function queueEconomyEvents(state, events = []) {
  events
    .filter((event) => event.type === 'resource_shortage')
    .forEach((event) => {
      const profile = getResourceProfile(event.resourceType);
      const meta = RESOURCE_SHORTAGE_METADATA[event.resourceType];
      const resourceLabel = meta?.labelZh || profile?.id || event.resourceType;
      const effectHint = meta?.effectZh ? `（影响：${meta.effectZh}）` : '';
      queueWorldEvent(state, {
        category: 'economy',
        severity: event.shortageSeverity >= 0.5 ? 'warning' : 'notice',
        factionIds: [event.factionId].filter(Boolean),
        territoryIds: [event.territoryId].filter(Boolean),
        watchPriority: event.shortageSeverity >= 0.5 ? 76 : 58,
        cameraHint: buildCameraHint(state, [event.territoryId].filter(Boolean)),
        dedupeKey: `resource_shortage:${event.settlementId}:${event.resourceType}`,
        title: `${resourceLabel}短缺`,
        summary: `${state.territories?.[event.territoryId]?.name ?? event.territoryId ?? event.settlementId} 缺少${resourceLabel}，缺口强度 ${Math.round((event.shortageSeverity ?? 0) * 100)}%${effectHint}。`,
        details: {
          economyEventId: event.id,
          resourceType: event.resourceType,
          settlementId: event.settlementId,
          shortageAmount: event.shortageAmount,
          shortageSeverity: event.shortageSeverity,
        },
      });
    });
  events
    .filter((event) => event.type === 'production_focus_applied')
    .forEach((event) => {
      const territoryName = state.territories?.[event.territoryId]?.name ?? event.territoryId ?? event.settlementId;
      queueWorldEvent(state, {
        category: 'economy',
        severity: 'notice',
        factionIds: [event.factionId].filter(Boolean),
        territoryIds: [event.territoryId].filter(Boolean),
        watchPriority: 64,
        cameraHint: buildCameraHint(state, [event.territoryId].filter(Boolean)),
        dedupeKey: `production_focus_applied:${event.settlementId}:${event.focusSignature}`,
        title: '生产线取向已应用',
        summary: `${territoryName} 生产线取向：${event.previousFocusPreset ?? 'none'} -> ${event.focusPreset}。`,
        details: {
          economyEventId: event.id,
          settlementId: event.settlementId,
          focusPreset: event.focusPreset,
          previousFocusPreset: event.previousFocusPreset,
          focusSignature: event.focusSignature,
        },
      });
    });
}

export function processResearchTicks(state) {
  while (state.realtime.lastResearchTickMs + RESEARCH_TICK_MS <= state.simulationTimeMs) {
    state.realtime.lastResearchTickMs += RESEARCH_TICK_MS;
    const result = advanceTechnologyResearch(state, {
      nowMs: state.realtime.lastResearchTickMs,
      tickMs: RESEARCH_TICK_MS,
    });
    queueTechnologyEvents(state, result.events);
  }
}

function queueTechnologyEvents(state, events = []) {
  events
    .filter((event) => event.type === 'technology_completed')
    .forEach((event) => {
      const profile = getTechnologyProfile(event.technologyId);
      const factionName = state.factions?.[event.factionId]?.name ?? event.factionId;
      queueWorldEvent(state, {
        category: 'technology',
        severity: event.tier >= 2 ? 'important' : 'notice',
        factionIds: [event.factionId].filter(Boolean),
        watchPriority: event.tier >= 2 ? 74 : 62,
        dedupeKey: `technology_completed:${event.factionId}:${event.technologyId}`,
        title: '科技完成',
        summary: `${factionName} 完成科技 ${profile?.id ?? event.technologyId}，解锁 ${event.unlocks.join(', ') || '新能力'}。`,
        details: {
          technologyEventId: event.id,
          technologyId: event.technologyId,
          domain: event.domain,
          tier: event.tier,
          unlocks: event.unlocks,
          researchOutput: event.researchOutput,
        },
      });
    });
}

export function processSupplyTicks(state) {
  while (state.realtime.lastSupplyTickMs + SUPPLY_TICK_MS <= state.simulationTimeMs) {
    state.realtime.lastSupplyTickMs += SUPPLY_TICK_MS;
    Object.keys(state.factions).forEach((factionId) => {
      const computingPowerGain = getFactionComputingPowerPerSupplyTick(state, factionId);
      state.factions[factionId].computing_power += computingPowerGain;
    });
    const result = advanceSupplyLogisticsSimulation(state, {
      nowMs: state.realtime.lastSupplyTickMs,
    });
    queueSupplyLogisticsEvents(state, result.events);
  }
}

function queueSupplyLogisticsEvents(state, events = []) {
  events
    .filter((event) => event.type === 'supply_truck_loaded' || event.type === 'supply_truck_unloaded')
    .forEach((event) => {
      queueWorldEvent(state, {
        category: 'logistics',
        severity: event.type === 'supply_truck_unloaded' ? 'notice' : 'info',
        factionIds: [event.factionId].filter(Boolean),
        territoryIds: [event.territoryId].filter(Boolean),
        watchPriority: event.type === 'supply_truck_unloaded' ? 68 : 50,
        cameraHint: buildCameraHint(state, [event.territoryId].filter(Boolean)),
        dedupeKey: `${event.type}:${event.truckId}:${event.settlementId}:${event.occurredAtMs}`,
        title: event.type === 'supply_truck_unloaded' ? '补给车卸载弹药' : '补给车装载弹药',
        summary: event.message,
        details: {
          ammunitionAmount: event.ammunitionAmount,
          resourceType: event.resourceType,
          logisticsEventId: event.id,
          resuppliedEntityIds: event.resuppliedEntityIds || [],
          settlementId: event.settlementId,
          truckId: event.truckId,
        },
      });
    });
}
