import { getActiveCommandCount, getPlayerMissionActionPointCost } from './realtimeSelectors.js';
import { createMissionFromCommandIntent } from '../../game/totalWarSandboxMissionSystem.js';
import { getAiMissionIntentActionPointCost } from '../../game/aiCommandIntentAdapter.js';
import { COMMAND_INTENT_TYPES } from '../../game/totalWarSandboxSchema.js';
import {
  mergeFormations,
  setFormationStance,
  splitFormation,
} from '../../game/formations/formationManagement.js';
import { createSpatialPointMission } from '../../game/sovereignty/spatialFormationSystem.js';
import { constructWorldSiteAtPoint } from '../../game/sovereignty/worldSites.js';
import { constructTacticalTileDefense, constructTacticalTileRailway, createTacticalTileMission } from '../../game/tactical/tacticalTileOrders.js';
import { dispatchRailSupplyTrain } from '../../game/tactical/tacticalRailLogistics.js';
import { dispatchProvincePioneer } from '../../game/tactical/tacticalProvinceFounding.js';
import { enqueueArmyProduction } from '../../game/formations/armyProductionSystem.js';
import { hasTacticalTileMap } from '../../game/tactical/tacticalTileState.js';
import { MISSION_TYPES } from '../../game/totalWarSandboxSchema.js';
import { ensureBattlefieldSimulation } from '../../game/battlefield/battlefieldRegistry.js';
import { executeAutonomyGoal } from '../../game/battlefield/autonomy/autonomyGoals.js';
import { strategicGoalError, STRATEGIC_COMMAND_REQUIRED, usesStrategicCommand } from '../../game/battlefield/autonomy/strategicCommandPolicy.js';
import { executeStrategicDirective } from '../../game/battlefield/doctrine/strategicDirectives.js';
import { planDirectSandboxRailCorridor } from '../../game/battlefield/sandboxLogistics.js';
import { dispatchSettlementSupplyOrder } from '../../game/battlefield/logistics/settlementSupplyOrders.js';
import { isRetiredGroundIntent, PIXEL_GROUND_FORMATION_ERROR } from '../../game/formations/pixelFormationRules.js';

const DIRECT_FORMATION_INTENT_TYPES = new Set([
  COMMAND_INTENT_TYPES.SET_STANCE,
  COMMAND_INTENT_TYPES.SPLIT_FORMATION,
  COMMAND_INTENT_TYPES.MERGE_FORMATIONS,
  COMMAND_INTENT_TYPES.MOVE_TO_POINT,
  COMMAND_INTENT_TYPES.ADVANCE_TO_POINT,
  COMMAND_INTENT_TYPES.BUILD_AT_POINT,
  COMMAND_INTENT_TYPES.MOVE_TO_TILE,
  COMMAND_INTENT_TYPES.ASSAULT_TILE,
  COMMAND_INTENT_TYPES.FRONTLINE_ADVANCE,
  COMMAND_INTENT_TYPES.BUILD_TILE_DEFENSE,
  COMMAND_INTENT_TYPES.BUILD_RAILWAY,
  COMMAND_INTENT_TYPES.DISPATCH_RAIL_SUPPLY,
  COMMAND_INTENT_TYPES.FOUND_PROVINCE,
  COMMAND_INTENT_TYPES.PRODUCE_FORMATION,
  COMMAND_INTENT_TYPES.ASSAULT_SECTOR,
  COMMAND_INTENT_TYPES.GARRISON_FRONTLINE,
  COMMAND_INTENT_TYPES.PATROL_AREA,
  COMMAND_INTENT_TYPES.RETREAT_REGROUP,
  COMMAND_INTENT_TYPES.FOUND_CITY,
  COMMAND_INTENT_TYPES.DISPATCH_LOGISTICS,
]);
const DIRECT_REORG_INTENT_TYPES = new Set([
  COMMAND_INTENT_TYPES.SPLIT_FORMATION,
  COMMAND_INTENT_TYPES.MERGE_FORMATIONS,
]);
const MAX_REORG_INTENTS_PER_BATCH = 3;

function executeDirectFormationIntent(state, factionId, intent) {
  if (
    intent.type === COMMAND_INTENT_TYPES.ASSAULT_SECTOR
    || intent.type === COMMAND_INTENT_TYPES.GARRISON_FRONTLINE
    || intent.type === COMMAND_INTENT_TYPES.PATROL_AREA
    || intent.type === COMMAND_INTENT_TYPES.RETREAT_REGROUP
    || intent.type === COMMAND_INTENT_TYPES.FOUND_CITY
    || intent.type === COMMAND_INTENT_TYPES.DISPATCH_LOGISTICS
  ) {
    const bfSim = ensureBattlefieldSimulation(state);
    if (!bfSim) return { ok: false, error: '当前战局未启用动态像素沙盒' };
    const res = executeStrategicDirective(bfSim, state, factionId, intent);
    if (res.ok) {
      state.battlefieldSummary = bfSim.buildSummarySnapshot();
    }
    return res;
  }
  if (intent.type === COMMAND_INTENT_TYPES.SET_STANCE) {
    return setFormationStance(state, factionId, intent);
  }
  if (intent.type === COMMAND_INTENT_TYPES.SPLIT_FORMATION) {
    return splitFormation(state, factionId, intent);
  }
  if (intent.type === COMMAND_INTENT_TYPES.MERGE_FORMATIONS) {
    return mergeFormations(state, factionId, intent);
  }
  if (
    intent.type === COMMAND_INTENT_TYPES.MOVE_TO_TILE
    || intent.type === COMMAND_INTENT_TYPES.ASSAULT_TILE
    || intent.type === COMMAND_INTENT_TYPES.FRONTLINE_ADVANCE
  ) {
    const mType = intent.type === COMMAND_INTENT_TYPES.MOVE_TO_TILE
      ? MISSION_TYPES.MOVE_TO_TILE
      : (intent.type === COMMAND_INTENT_TYPES.FRONTLINE_ADVANCE ? MISSION_TYPES.FRONTLINE_ADVANCE : MISSION_TYPES.ASSAULT_TILE);
    const res = createTacticalTileMission(state, {
      factionId,
      entityIds: intent.entityIds,
      targetTileId: intent.targetTileId,
      targetStateId: intent.targetStateId,
      targetPlaneX: intent.targetPlaneX,
      targetPlaneY: intent.targetPlaneY,
      missionType: mType,
      createdBy: 'ai',
      reason: intent.reason,
      nowMs: state.simulationTimeMs ?? 0,
    });
    return res.ok ? res : { ok: false, error: res.errors?.join('; ') || '战术微地块指令执行失败' };
  }
  if (intent.type === COMMAND_INTENT_TYPES.BUILD_TILE_DEFENSE) {
    return constructTacticalTileDefense(state, {
      factionId,
      kind: intent.kind,
      tileId: intent.tileId,
      planeX: intent.planeX,
      planeY: intent.planeY,
      nowMs: state.simulationTimeMs ?? 0,
    });
  }
  if (intent.type === COMMAND_INTENT_TYPES.BUILD_RAILWAY) {
    if (state.pixelSandboxEnabled) {
      const bfSim = ensureBattlefieldSimulation(state);
      const tTile = intent.tileId ? state.campaignMap?.tilesById?.[intent.tileId] : null;
      const tx = Number.isFinite(Number(intent.planeX)) ? Number(intent.planeX) : (tTile?.planeX ?? 0.5);
      const ty = Number.isFinite(Number(intent.planeY)) ? Number(intent.planeY) : (tTile?.planeY ?? 0.5);
      if (bfSim) {
        return planDirectSandboxRailCorridor(bfSim, state, factionId, tx, ty);
      }
    }
    return constructTacticalTileRailway(state, {
      factionId,
      tileId: intent.tileId,
      stateId: intent.stateId,
      autoConnectCorridor: Boolean(intent.autoConnectCorridor),
      repairAllInState: Boolean(intent.repairAllInState),
      planeX: intent.planeX,
      planeY: intent.planeY,
      nowMs: state.simulationTimeMs ?? 0,
    });
  }
  if (intent.type === COMMAND_INTENT_TYPES.DISPATCH_RAIL_SUPPLY) {
    if (state.pixelSandboxEnabled) {
      const bfSim = ensureBattlefieldSimulation(state);
      const res = dispatchSettlementSupplyOrder(bfSim, state, factionId, intent);
      if (res.ok) state.battlefieldSummary = bfSim.buildSummarySnapshot();
      return res;
    }
    const resolvedTargetTileId = intent.targetTileId
      || (intent.targetTerritory ? state.campaignMap?.regionsById?.[intent.targetTerritory]?.hubTileId : null);
    return dispatchRailSupplyTrain(state, {
      factionId,
      originTileId: intent.originTileId || null,
      targetTileId: resolvedTargetTileId,
      transportMode: intent.transportMode || 'auto',
      cargoScale: intent.cargoScale ?? null,
      nowMs: state.simulationTimeMs ?? 0,
      createdBy: 'ai',
    });
  }
  if (intent.type === COMMAND_INTENT_TYPES.FOUND_PROVINCE) {
    if (state.pixelSandboxEnabled) {
      const bfSim = ensureBattlefieldSimulation(state);
      const tTile = intent.targetTileId ? state.campaignMap?.tilesById?.[intent.targetTileId] : null;
      const tx = Number.isFinite(Number(intent.planeX)) ? Number(intent.planeX) : tTile?.planeX;
      const ty = Number.isFinite(Number(intent.planeY)) ? Number(intent.planeY) : tTile?.planeY;
      if (bfSim && Number.isFinite(tx) && Number.isFinite(ty)) {
        const pRes = bfSim.dispatchPioneerCity(state, factionId, tx, ty, { chargeCost: true });
        if (pRes.ok) state.battlefieldSummary = bfSim.buildSummarySnapshot();
        return pRes;
      }
    }
    return dispatchProvincePioneer(state, {
      factionId,
      targetTileId: intent.targetTileId,
      planeX: intent.planeX,
      planeY: intent.planeY,
      nowMs: state.simulationTimeMs ?? 0,
      createdBy: 'ai',
    });
  }
  if (intent.type === COMMAND_INTENT_TYPES.PRODUCE_FORMATION) {
    const res = enqueueArmyProduction(state, factionId, {
      territoryId: intent.territoryId,
      tileId: intent.tileId,
      branch: intent.branch,
      entityType: intent.entityType,
      createdBy: 'ai',
      nowMs: state.simulationTimeMs ?? 0,
    });
    return res.ok ? res : { ok: false, error: res.errors?.join('; ') || '兵团整训生产排队失败' };
  }
  if (intent.type === COMMAND_INTENT_TYPES.MOVE_TO_POINT || intent.type === COMMAND_INTENT_TYPES.ADVANCE_TO_POINT) {
    if (hasTacticalTileMap(state)) {
      const res = createTacticalTileMission(state, {
        factionId,
        entityIds: intent.entityIds,
        targetPlaneX: intent.targetPlaneX,
        targetPlaneY: intent.targetPlaneY,
        missionType: intent.type === COMMAND_INTENT_TYPES.MOVE_TO_POINT ? MISSION_TYPES.MOVE_TO_TILE : MISSION_TYPES.ASSAULT_TILE,
        createdBy: 'ai',
        reason: intent.reason,
        nowMs: state.simulationTimeMs ?? 0,
      });
      return res.ok ? res : { ok: false, error: res.errors?.join('; ') || '战术微地块指令执行失败' };
    }
    const res = createSpatialPointMission(state, {
      factionId,
      entityIds: intent.entityIds,
      targetPlaneX: intent.targetPlaneX,
      targetPlaneY: intent.targetPlaneY,
      missionType: intent.type === COMMAND_INTENT_TYPES.MOVE_TO_POINT ? MISSION_TYPES.MOVE_TO_POINT : MISSION_TYPES.ADVANCE_TO_POINT,
      createdBy: 'ai',
      reason: intent.reason,
      nowMs: state.simulationTimeMs ?? 0,
    });
    return res.ok ? res : { ok: false, error: res.errors?.join('; ') || '自由坐标指令执行失败' };
  }
  if (intent.type === COMMAND_INTENT_TYPES.BUILD_AT_POINT) {
    if (hasTacticalTileMap(state) && !state.pixelSandboxEnabled) {
      return constructTacticalTileDefense(state, {
        factionId,
        kind: intent.kind,
        planeX: intent.planeX,
        planeY: intent.planeY,
        nowMs: state.simulationTimeMs ?? 0,
      });
    }
    return constructWorldSiteAtPoint(state, {
      factionId,
      kind: intent.kind,
      planeX: intent.planeX,
      planeY: intent.planeY,
      nowMs: state.simulationTimeMs ?? 0,
    });
  }
  return { ok: false, error: `未知编制指令：${intent.type}` };
}

export function submitPlayerMissionActions(state, factionId, missionActions = [], metadata = {}) {
  const faction = state.factions?.[factionId];
  let remainingActionPoints = faction?.actionPoints ?? 0;
  const queueCap = faction?.commandQueueCap ?? 4;

  return missionActions.reduce((acc, item) => {
    if (usesStrategicCommand(state)) {
      acc.rejected.push({ ...item, reason: STRATEGIC_COMMAND_REQUIRED });
      acc.rejectedReasons.push(STRATEGIC_COMMAND_REQUIRED);
      return acc;
    }
    const apCost = getPlayerMissionActionPointCost(item.action);
    if (remainingActionPoints < apCost) {
      const reason = `行动点不足，需要 ${apCost}。`;
      acc.rejectedReasons.push(reason);
      acc.rejected.push({
        action: item.action,
        intent: item.intent,
        reason,
      });
      return acc;
    }

    if (getActiveCommandCount(state, factionId) >= queueCap) {
      const reason = 'operation/Mission 队列已满。';
      acc.rejectedReasons.push(reason);
      acc.rejected.push({
        action: item.action,
        intent: item.intent,
        reason,
      });
      return acc;
    }

    const result = createMissionFromCommandIntent(state, item.intent, {
      createdBy: 'player',
      nowMs: state.simulationTimeMs ?? 0,
    });

    if (result.ok) {
      remainingActionPoints -= apCost;
      faction.actionPoints = remainingActionPoints;
      acc.acceptedMissionIds.push(result.mission.id);
      acc.accepted.push({
        action: item.action,
        intent: item.intent,
        mission: result.mission,
      });
    } else {
      const reason = result.errors.join('; ');
      acc.rejectedReasons.push(reason);
      acc.rejected.push({
        action: item.action,
        intent: item.intent,
        reason,
      });
    }

    return acc;
  }, {
    accepted: [],
    acceptedMissionIds: [],
    rejected: [],
    rejectedReasons: [],
    reasoningSummary: metadata.reasoningSummary ?? `玩家提交 ${missionActions.length} 个 Mission 指令。`,
  });
}

export function submitAiCommandIntents(state, factionId, commandIntents = [], metadata = {}) {
  const faction = state.factions[factionId];
  let remainingActionPoints = faction?.actionPoints ?? 0;
  const queueCap = faction?.commandQueueCap ?? 4;
  let directReorgCount = 0;

  // Strategic commands are validated before normalization. They create
  // objectives, never legacy Mission records or direct tactical orders.
  if (usesStrategicCommand(state)) {
    const result = { accepted: [], acceptedMissionIds: [], rejected: [], rejectedReasons: [],
      reasoningSummary: metadata.reasoningSummary ?? '' };
    const pending = [];
    commandIntents.forEach((raw, index) => {
      const error = strategicGoalError(raw);
      const intent = { ...raw, intentId: raw?.intentId ?? `intent_${index + 1}` };
      if (error) {
        result.rejected.push({ intent, reason: error });
        result.rejectedReasons.push(error);
      } else pending.push(intent);
    });
    if (!pending.length) return result;
    const sim = ensureBattlefieldSimulation(state);
    pending.sort((a, b) => (b.priority ?? 2) - (a.priority ?? 2));
    for (const intent of pending) {
      const outcome = executeAutonomyGoal(sim, state, factionId, intent, { actor: metadata.actor ?? 'ai' });
      if (outcome.ok) result.accepted.push({ intent, mission: null, directResult: outcome });
      else {
        result.rejected.push({ intent, reason: outcome.error });
        result.rejectedReasons.push(outcome.error);
      }
    }
    if (result.accepted.length) state.battlefieldSummary = sim.buildSummarySnapshot();
    return result;
  }
  return commandIntents.reduce((acc, intent) => {
    if (state.pixelSandboxEnabled && isRetiredGroundIntent(intent?.type)) {
      acc.rejectedReasons.push(PIXEL_GROUND_FORMATION_ERROR);
      acc.rejected.push({ intent, reason: PIXEL_GROUND_FORMATION_ERROR });
      return acc;
    }
    if (DIRECT_FORMATION_INTENT_TYPES.has(intent?.type)) {
      if (DIRECT_REORG_INTENT_TYPES.has(intent.type) && directReorgCount >= MAX_REORG_INTENTS_PER_BATCH) {
        const reason = `单轮最多执行 ${MAX_REORG_INTENTS_PER_BATCH} 次兵团拆分/合并操作。`;
        acc.rejectedReasons.push(reason);
        acc.rejected.push({ intent, reason });
        return acc;
      }
      const directRes = executeDirectFormationIntent(state, factionId, intent);
      if (directRes.ok) {
        if (DIRECT_REORG_INTENT_TYPES.has(intent.type)) {
          directReorgCount += 1;
        }
        acc.accepted.push({ intent, mission: null, directResult: directRes });
      } else {
        const reason = directRes.error || '编制指令执行失败。';
        acc.rejectedReasons.push(reason);
        acc.rejected.push({ intent, reason });
      }
      return acc;
    }

    const apCost = getAiMissionIntentActionPointCost(intent);
    if (remainingActionPoints < apCost) {
      const reason = `行动点不足，需要 ${apCost}。`;
      acc.rejectedReasons.push(reason);
      acc.rejected.push({ intent, reason });
      return acc;
    }

    if (getActiveCommandCount(state, factionId) >= queueCap) {
      const reason = 'operation/Mission 队列已满。';
      acc.rejectedReasons.push(reason);
      acc.rejected.push({ intent, reason });
      return acc;
    }

    const result = createMissionFromCommandIntent(state, intent, {
      createdBy: 'ai',
      nowMs: state.simulationTimeMs ?? 0,
    });

    if (result.ok) {
      remainingActionPoints -= apCost;
      faction.actionPoints = remainingActionPoints;
      acc.acceptedMissionIds.push(result.mission.id);
      acc.accepted.push({ intent, mission: result.mission });
    } else {
      const reason = result.errors.join('; ');
      acc.rejectedReasons.push(reason);
      acc.rejected.push({ intent, reason });
    }

    return acc;
  }, {
    accepted: [],
    acceptedMissionIds: [],
    rejected: [],
    rejectedReasons: [],
    reasoningSummary: metadata.reasoningSummary ?? `AI 提交 ${commandIntents.length} 个 command intent。`,
  });
}
