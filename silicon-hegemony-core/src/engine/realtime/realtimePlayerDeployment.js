import { ACTION_TYPES } from '../../game/constants.js';
import { formatCivicPrerequisiteError } from '../../game/civicPrerequisites.js';
import {
    BUILDING_ENTITY_TYPES,
    COMMAND_INTENT_TYPES,
    createWorldEntity,
    isTotalWarSandboxStateReady,
    normalizeTotalWarSandboxState,
    resolveEntityCategory,
    updateWorldEntityInIndexes,
} from '../../game/totalWarSandboxSchema.js';
import { PLAYER_DEPLOY_COUNT_MAX, PLAYER_DEPLOY_LOCAL_POSITIONS } from './realtimeConstants.js';
import { executeAutonomyGoal } from '../../game/battlefield/autonomy/autonomyGoals.js';
import { strategicPlayerActionError, STRATEGIC_COMMAND_REQUIRED, usesStrategicCommand } from '../../game/battlefield/autonomy/strategicCommandPolicy.js';
import { applyPlayerFactionPlan } from './realtimePlayerFactionPlan.js';
import { applyCampaignFacilityConstruction } from '../../game/formations/missionFormationAdapter.js';
import { buildFormationDisplayLabel, getFormationProfile } from '../../game/formations/formationCatalog.js';
import { syncTerritoryArmyFromLiveFormations } from '../../game/formations/formationApRules.js';
import {
    FORMATION_STANCES,
    mergeFormations,
    setFormationStance,
    splitFormation,
} from '../../game/formations/formationManagement.js';
import { resolveEconomyModifiers } from '../../game/unifiedModifiers.js';
import { markPendingRenderEntityDelta } from '../renderDeltaTracker.js';
import { normalizeProductionLineFocus } from '../../game/productionFocusSystem.js';
import { cancelMission, createMissionFromCommandIntent } from '../../game/totalWarSandboxMissionSystem.js';
import { areFactionsAllied, escalateHostilitiesToWar, isAtWar } from '../../game/diplomacySystem.js';
import { handleDiplomaticResponses, handleProposeAlliance, handleProposeCeasefire } from '../../game/actionHandlers/diplomacyHandler.js';
import { sendDiplomaticCable } from '../../game/diplomaticCables.js';
import { deployCognitiveDecoy } from '../../game/cognitiveWarfare.js';
import { applyScorchedEarth } from '../../game/tacticalOperations.js';
import { configureTheaterStaff } from '../../game/theaterStaffSystem.js';
import { resolveTheaterEventChoice } from '../../game/theaterEventsSystem.js';
import { createSpatialPointMission } from '../../game/sovereignty/spatialFormationSystem.js';
import { constructWorldSiteAtPoint } from '../../game/sovereignty/worldSites.js';
import { WORLD_SITE_KINDS } from '../../game/sovereignty/worldSiteCatalog.js';
import { constructTacticalTileDefense, constructTacticalTileRailway, createTacticalTileMission } from '../../game/tactical/tacticalTileOrders.js';
import { dispatchRailSupplyTrain } from '../../game/tactical/tacticalRailLogistics.js';
import { dispatchProvincePioneer } from '../../game/tactical/tacticalProvinceFounding.js';
import { planDirectSandboxRailCorridor, requestCivicRoadShuttle } from '../../game/battlefield/sandboxLogistics.js';
import { dispatchSettlementSupplyOrder } from '../../game/battlefield/logistics/settlementSupplyOrders.js';
import { resupplyBoardPieceCharge, useBoardPieceCharge } from '../../game/formations/boardPieceCharge.js';
import { cancelArmyProduction, enqueueArmyProduction } from '../../game/formations/armyProductionSystem.js';
import { hasTacticalTileMap } from '../../game/tactical/tacticalTileState.js';
import { MISSION_TYPES } from '../../game/totalWarSandboxSchema.js';
import { ensureBattlefieldSimulation } from '../../game/battlefield/battlefieldRegistry.js';
import { executeStrategicDirective } from '../../game/battlefield/doctrine/strategicDirectives.js';
import { applyCivilFactoryDispatch } from '../../game/civilFactoryDispatch.js';
import { useMapSmokeItem } from '../../game/mapSmokeItem.js';
import { applyCivicTradePolicy } from '../../game/civicTradePolicy.js';
import { CIVILIAN_TECH_IDS } from '../../game/technologyCatalog.js';
import { selectResearchTechnology } from '../../game/technologySystem.js';
import { selectFactionEraPlan } from '../../game/eraProgressionSystem.js';
import { isPixelFormationProfile, isRetiredGroundAction, PIXEL_GROUND_FORMATION_ERROR, toPixelModeledUnit } from '../../game/formations/pixelFormationRules.js';

function nextPlayerEntityId(state, territoryId, entityType) {
  state.realtime = state.realtime || {};
  state.realtime.nextPlayerEntityId = state.realtime.nextPlayerEntityId ?? 1;

  let entityId = '';
  do {
    const next = state.realtime.nextPlayerEntityId;
    state.realtime.nextPlayerEntityId = next + 1;
    entityId = `player:${sanitizeEntityIdPart(territoryId)}:${sanitizeEntityIdPart(entityType)}:${String(next).padStart(5, '0')}`;
  } while (state.totalWarSandbox?.entities?.byId?.[entityId]);

  return entityId;
}

function sanitizeEntityIdPart(value) {
  return String(value || 'unknown')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'unknown';
}

export function submitPlayerDirectActions(state, factionId, directActions = [], metadata = {}) {
  return directActions.reduce((acc, item) => {
    const actionType = item.directAction.type;
    if (usesStrategicCommand(state)) {
      const original = item.action ?? item.directAction;
      const reason = original.type !== actionType ? STRATEGIC_COMMAND_REQUIRED : strategicPlayerActionError(original);
      if (reason) {
        acc.rejectedReasons.push(reason);
        acc.rejected.push({ action: original, directAction: item.directAction, reason });
        return acc;
      }
    }
    if (state.pixelSandboxEnabled && isRetiredGroundAction(actionType)) {
      acc.rejectedReasons.push(PIXEL_GROUND_FORMATION_ERROR);
      acc.rejected.push({ action: item.action, directAction: item.directAction, reason: PIXEL_GROUND_FORMATION_ERROR });
      return acc;
    }
    const isSupported = (
      actionType === ACTION_TYPES.SANDBOX_AUTONOMY_GOAL
      || actionType === ACTION_TYPES.DEPLOY_ENTITY
      || actionType === ACTION_TYPES.ADJUST_PRODUCTION_FOCUS
      || actionType === ACTION_TYPES.SANDBOX_SET_CIVIC_PRODUCTION_FOCUS
      || actionType === ACTION_TYPES.SPLIT_FORMATION
      || actionType === ACTION_TYPES.MERGE_FORMATIONS
      || actionType === ACTION_TYPES.SET_FORMATION_STANCE
      || actionType === ACTION_TYPES.CANCEL_MISSION
      || actionType === ACTION_TYPES.DECLARE_WAR
      || actionType === ACTION_TYPES.PROPOSE_CEASEFIRE
      || actionType === ACTION_TYPES.PROPOSE_ALLIANCE
      || actionType === ACTION_TYPES.RESPOND_DIPLOMACY
      || actionType === ACTION_TYPES.SEND_DIPLOMATIC_CABLE
      || actionType === ACTION_TYPES.COGNITIVE_DECOY
      || actionType === ACTION_TYPES.SCORCHED_EARTH
      || actionType === ACTION_TYPES.CONFIGURE_THEATER_STAFF
      || actionType === ACTION_TYPES.APPLY_FACTION_PLAN
      || actionType === ACTION_TYPES.RESOLVE_THEATER_EVENT
      || actionType === ACTION_TYPES.MOVE_TO_POINT
      || actionType === ACTION_TYPES.ADVANCE_TO_POINT
      || actionType === ACTION_TYPES.BUILD_AT_POINT
      || actionType === ACTION_TYPES.MOVE_TO_TILE
      || actionType === ACTION_TYPES.ASSAULT_TILE
      || actionType === ACTION_TYPES.FRONTLINE_ADVANCE
      || actionType === ACTION_TYPES.BUILD_TILE_DEFENSE
      || actionType === ACTION_TYPES.BUILD_RAILWAY
      || actionType === ACTION_TYPES.DISPATCH_RAIL_SUPPLY
      || actionType === ACTION_TYPES.FOUND_PROVINCE
      || actionType === ACTION_TYPES.USE_BOARD_PIECE_CHARGE
      || actionType === ACTION_TYPES.RESUPPLY_BOARD_PIECE_CHARGE
      || actionType === ACTION_TYPES.PRODUCE_FORMATION
      || actionType === ACTION_TYPES.CANCEL_FORMATION_PRODUCTION
      || actionType === ACTION_TYPES.SANDBOX_ASSAULT_SECTOR
      || actionType === ACTION_TYPES.SANDBOX_GARRISON_LINE
      || actionType === ACTION_TYPES.SANDBOX_PATROL_AREA
      || actionType === ACTION_TYPES.SANDBOX_RETREAT_CORPS
      || actionType === ACTION_TYPES.SANDBOX_FOUND_CITY
      || actionType === ACTION_TYPES.SANDBOX_DISPATCH_LOGISTICS
      || actionType === ACTION_TYPES.SANDBOX_BUILD_VEHICLE
      || actionType === ACTION_TYPES.SANDBOX_SELECT_ERA_PLAN
      || actionType === ACTION_TYPES.SANDBOX_SELECT_CIVILIAN_TECH
      || actionType === ACTION_TYPES.SANDBOX_USE_SMOKE_ITEM
      || actionType === ACTION_TYPES.SANDBOX_SET_CIVIL_FACTORY_MODE
      || actionType === ACTION_TYPES.SANDBOX_SET_CIVIC_TRADE
      || actionType === ACTION_TYPES.SANDBOX_CIVIC_SHUTTLE
      || actionType === ACTION_TYPES.SANDBOX_AIRDROP_TROOPS
      || actionType === ACTION_TYPES.SANDBOX_ROAD_TROOP_TRANSFER
      || actionType === ACTION_TYPES.SANDBOX_MEDICAL_AID
      || actionType === ACTION_TYPES.SANDBOX_REPAIR_VEHICLE
      || actionType === ACTION_TYPES.SANDBOX_CHARIOT_CREW
      || actionType === ACTION_TYPES.SANDBOX_TRIGGER_REBELLION
      || actionType === ACTION_TYPES.SANDBOX_TRIGGER_ZOMBIE_OUTBREAK
    );
    if (!isSupported) {
      const reason = `不支持的直接玩家动作：${actionType}`;
      acc.rejectedReasons.push(reason);
      acc.rejected.push({ action: item.action, directAction: item.directAction, reason });
      return acc;
    }

    let result;
    if (actionType === ACTION_TYPES.SANDBOX_SET_CIVIC_PRODUCTION_FOCUS) {
      result = state.pixelSandboxEnabled && state.factions?.[factionId]?.isHuman
        ? adjustSettlementProductionFocus(state, factionId, item.directAction)
        : { ok: false, errors: ['民用区域调度只对沙盒玩家开放。'] };
      if (result.productionFocus) result.productionFocus.operationType = actionType;
    } else if (actionType === ACTION_TYPES.ADJUST_PRODUCTION_FOCUS) {
      result = adjustSettlementProductionFocus(state, factionId, item.directAction);
    } else if (actionType === ACTION_TYPES.SPLIT_FORMATION) {
      const res = splitFormation(state, factionId, item.directAction);
      result = res.ok
        ? { ok: true, formationOp: { type: actionType, entityIds: [res.primaryFormation.id, res.splitFormation.id], territoryId: res.primaryFormation.territoryId } }
        : { ok: false, errors: [res.error || '拆分兵团失败'] };
    } else if (actionType === ACTION_TYPES.MERGE_FORMATIONS) {
      const res = mergeFormations(state, factionId, item.directAction);
      result = res.ok
        ? { ok: true, formationOp: { type: actionType, entityIds: [res.mergedFormation.id], territoryId: res.mergedFormation.territoryId } }
        : { ok: false, errors: [res.error || '合并兵团失败'] };
    } else if (actionType === ACTION_TYPES.SET_FORMATION_STANCE) {
      const res = setFormationStance(state, factionId, item.directAction);
      result = res.ok
        ? { ok: true, formationOp: { type: actionType, entityIds: res.updatedIds, stance: res.stance, territoryId: item.directAction.territoryId ?? state.totalWarSandbox?.entities?.byId?.[res.updatedIds?.[0]]?.territoryId ?? null } }
        : { ok: false, errors: [res.error || '调整姿态失败'] };
    } else if (actionType === ACTION_TYPES.CANCEL_MISSION) {
      const missionId = item.directAction.missionId;
      const mission = state.totalWarSandbox?.missions?.byId?.[missionId];
      if (!mission) {
        result = { ok: false, errors: ['未找到可撤回的任务'] };
      } else if (mission.factionId !== factionId) {
        result = { ok: false, errors: ['无法撤回其他势力的任务'] };
      } else {
        const res = cancelMission(state, missionId, '玩家手动撤回作战指令');
        result = res.ok
          ? { ok: true, directOp: { type: actionType, missionId, territoryId: mission.targetTerritoryId ?? mission.sourceTerritoryIds?.[0] ?? null } }
          : { ok: false, errors: res.errors || ['撤回任务失败'] };
      }
    } else if (actionType === ACTION_TYPES.DECLARE_WAR) {
      const targetFactionId = item.directAction.targetFactionId;
      if (!targetFactionId || targetFactionId === factionId || !state.factions?.[targetFactionId]) {
        result = { ok: false, errors: ['无效的宣战目标势力'] };
      } else if (isAtWar(state, factionId, targetFactionId)) {
        result = { ok: false, errors: ['已与该势力处于交战状态'] };
      } else {
        const warRes = escalateHostilitiesToWar(state, factionId, targetFactionId, {
          nowMs: state.simulationTimeMs ?? 0,
          reason: 'player_declared_war',
        });
        result = warRes?.ok
          ? { ok: true, directOp: { type: actionType, targetFactionId } }
          : { ok: false, errors: [warRes?.reason || '宣战失败'] };
      }
    } else if (actionType === ACTION_TYPES.PROPOSE_CEASEFIRE) {
      const targetFactionId = item.directAction.targetFactionId;
      if (!targetFactionId || !state.factions?.[targetFactionId]) {
        result = { ok: false, errors: ['无效的停火目标势力'] };
      } else if (!isAtWar(state, factionId, targetFactionId)) {
        result = { ok: false, errors: ['当前未与该势力交战'] };
      } else {
        handleProposeCeasefire(state, factionId, { to_faction_id: targetFactionId });
        // 缩短 AI 冷却，让对方尽快看到停火提案并给出回应
        const aiState = state.aiStates?.[targetFactionId];
        const nowMs = state.simulationTimeMs ?? 0;
        if (aiState && !state.factions[targetFactionId]?.isHuman && aiState.status === 'cooldown') {
          aiState.cooldownUntilMs = Math.min(aiState.cooldownUntilMs ?? (nowMs + 2500), nowMs + 2500);
        }
        result = { ok: true, directOp: { type: actionType, targetFactionId } };
      }
    } else if (actionType === ACTION_TYPES.PROPOSE_ALLIANCE) {
      const targetFactionId = item.directAction.targetFactionId;
      if (!targetFactionId || targetFactionId === factionId || !state.factions?.[targetFactionId]) {
        result = { ok: false, errors: ['无效的结盟目标势力'] };
      } else if (isAtWar(state, factionId, targetFactionId)) {
        result = { ok: false, errors: ['正在交战中，无法直接缔结军事同盟'] };
      } else if (areFactionsAllied(state, factionId, targetFactionId)) {
        result = { ok: false, errors: ['已与该势力处于军事同盟状态'] };
      } else {
        handleProposeAlliance(state, factionId, { to_faction_id: targetFactionId });
        const aiState = state.aiStates?.[targetFactionId];
        const nowMs = state.simulationTimeMs ?? 0;
        if (aiState && !state.factions[targetFactionId]?.isHuman && aiState.status === 'cooldown') {
          aiState.cooldownUntilMs = Math.min(aiState.cooldownUntilMs ?? (nowMs + 2500), nowMs + 2500);
        }
        result = { ok: true, directOp: { type: actionType, targetFactionId } };
      }
    } else if (actionType === ACTION_TYPES.RESPOND_DIPLOMACY) {
      const beforeCount = Array.isArray(state.diplomaticProposals) ? state.diplomaticProposals.length : 0;
      handleDiplomaticResponses(state, factionId, [{
        from_faction_id: item.directAction.fromFactionId,
        proposal_type: item.directAction.proposalType,
        response: item.directAction.response,
      }]);
      const afterCount = Array.isArray(state.diplomaticProposals) ? state.diplomaticProposals.length : 0;
      result = afterCount < beforeCount
        ? { ok: true, directOp: { type: actionType, fromFactionId: item.directAction.fromFactionId, response: item.directAction.response } }
        : { ok: false, errors: ['未找到对应的待回应外交提案'] };
    } else if (actionType === ACTION_TYPES.SEND_DIPLOMATIC_CABLE) {
      const res = sendDiplomaticCable(state, {
        fromFactionId: factionId,
        toFactionIds: item.directAction.toFactionIds,
        subject: item.directAction.subject,
        message: item.directAction.message,
        stance: item.directAction.stance,
        replyToId: item.directAction.replyToId,
        nowMs: state.simulationTimeMs ?? 0,
      });
      result = res.ok
        ? { ok: true, directOp: { type: actionType, cableId: res.cable.id, toFactionIds: res.cable.toFactionIds } }
        : { ok: false, errors: [res.error || '发送外交电报失败'] };
    } else if (actionType === ACTION_TYPES.COGNITIVE_DECOY) {
      const res = deployCognitiveDecoy(state, {
        attackerFactionId: factionId,
        targetFactionId: item.directAction.targetFactionId,
        territoryId: item.directAction.territoryId,
        fakeDefenders: item.directAction.fakeDefenders,
        fakeBranch: item.directAction.fakeBranch,
        nowMs: state.simulationTimeMs ?? 0,
      });
      result = res.ok
        ? { ok: true, directOp: { type: actionType, decoyId: res.decoy.id, territoryId: res.decoy.territoryId, targetFactionId: res.decoy.targetFactionId } }
        : { ok: false, errors: [res.error || '部署认知战假情报失败'] };
    } else if (actionType === ACTION_TYPES.SCORCHED_EARTH) {
      const res = applyScorchedEarth(state, factionId, {
        territoryId: item.directAction.territoryId,
        nowMs: state.simulationTimeMs ?? 0,
      });
      result = res.ok
        ? { ok: true, directOp: { type: actionType, territoryId: res.territoryId, scorchedUntilMs: res.scorchedUntilMs } }
        : { ok: false, errors: [res.error || '焦土撤退执行失败'] };
    } else if (actionType === ACTION_TYPES.CONFIGURE_THEATER_STAFF) {
      const res = configureTheaterStaff(state, factionId, {
        enabled: item.directAction.enabled,
        posture: item.directAction.posture,
        directive: item.directAction.directive,
        managedTerritoryIds: item.directAction.managedTerritoryIds,
        endpointPlanScopes: item.directAction.endpointPlanScopes,
        nowMs: state.simulationTimeMs ?? 0,
      });
      result = res.ok
        ? { ok: true, directOp: { type: actionType, enabled: res.config.enabled, posture: res.config.posture } }
        : { ok: false, errors: [res.error || '配置战区参谋长失败'] };
    } else if (actionType === ACTION_TYPES.APPLY_FACTION_PLAN) {
      result = applyPlayerFactionPlan(state, factionId, item.directAction);
    } else if (actionType === ACTION_TYPES.RESOLVE_THEATER_EVENT) {
      const res = resolveTheaterEventChoice(state, factionId, {
        eventId: item.directAction.eventId,
        optionId: item.directAction.optionId,
        nowMs: state.simulationTimeMs ?? 0,
      });
      result = res.ok
        ? { ok: true, directOp: { type: actionType, eventId: res.event?.id ?? item.directAction.eventId, optionId: res.option?.id ?? item.directAction.optionId } }
        : { ok: false, errors: [res.error || '地缘事件抉择失败'] };
    } else if (
      actionType === ACTION_TYPES.MOVE_TO_TILE
      || actionType === ACTION_TYPES.ASSAULT_TILE
      || actionType === ACTION_TYPES.FRONTLINE_ADVANCE
    ) {
      const mType = actionType === ACTION_TYPES.MOVE_TO_TILE
        ? MISSION_TYPES.MOVE_TO_TILE
        : (actionType === ACTION_TYPES.FRONTLINE_ADVANCE ? MISSION_TYPES.FRONTLINE_ADVANCE : MISSION_TYPES.ASSAULT_TILE);
      const res = createTacticalTileMission(state, {
        factionId,
        entityIds: item.directAction.entityIds,
        targetTileId: item.directAction.targetTileId,
        targetStateId: item.directAction.targetStateId,
        targetPlaneX: item.directAction.targetPlaneX,
        targetPlaneY: item.directAction.targetPlaneY,
        missionType: mType,
        createdBy: 'player',
        reason: item.directAction.reason,
        nowMs: state.simulationTimeMs ?? 0,
      });
      result = res.ok
        ? { ok: true, directOp: { type: actionType, missionId: res.mission.id, axisCount: res.axisCount ?? 1, targetTileId: res.mission.metadata?.targetTileId ?? null } }
        : { ok: false, errors: res.errors || ['战术微地块指令执行失败'] };
    } else if (actionType === ACTION_TYPES.BUILD_TILE_DEFENSE) {
      const res = constructTacticalTileDefense(state, {
        factionId,
        tileId: item.directAction.tileId,
        autoConnectCorridor: Boolean(item.directAction.autoConnectCorridor),
        planeX: item.directAction.planeX,
        planeY: item.directAction.planeY,
        kind: item.directAction.kind,
        nowMs: state.simulationTimeMs ?? 0,
      });
      result = res.ok
        ? { ok: true, directOp: { type: actionType, tileId: res.tileId, kind: res.kind, level: res.level, stateId: res.stateId, builtCount: res.builtCount ?? 1, repaired: Boolean(res.repaired) } }
        : { ok: false, errors: [res.error || '微地块工事修筑失败'] };
    } else if (actionType === ACTION_TYPES.BUILD_RAILWAY) {
      if (state.pixelSandboxEnabled) {
        const bfSim = ensureBattlefieldSimulation(state);
        const tTile = item.directAction.tileId ? state.campaignMap?.tilesById?.[item.directAction.tileId] : null;
        const tx = Number.isFinite(Number(item.directAction.planeX)) ? Number(item.directAction.planeX) : (tTile?.planeX ?? 0.5);
        const ty = Number.isFinite(Number(item.directAction.planeY)) ? Number(item.directAction.planeY) : (tTile?.planeY ?? 0.5);
        const pRes = bfSim
          ? planDirectSandboxRailCorridor(bfSim, state, factionId, tx, ty)
          : { ok: false, error: '当前战局未启用像素沙盒' };
        if (pRes.ok) {
          state.battlefieldSummary = bfSim.buildSummarySnapshot();
          result = { ok: true, directOp: { type: actionType, corridorId: pRes.corridor?.id ?? null, underConstruction: true } };
        } else {
          result = { ok: false, errors: [pRes.error || '规划工人铺设城际铁路失败'] };
        }
      } else {
        const res = constructTacticalTileRailway(state, {
          factionId,
          tileId: item.directAction.tileId,
          stateId: item.directAction.stateId,
          autoConnectCorridor: Boolean(item.directAction.autoConnectCorridor),
          repairAllInState: Boolean(item.directAction.repairAllInState),
          planeX: item.directAction.planeX,
          planeY: item.directAction.planeY,
          nowMs: state.simulationTimeMs ?? 0,
        });
        result = res.ok
          ? { ok: true, directOp: { type: actionType, tileId: res.tileId, tileIds: res.tileIds, builtCount: res.builtCount ?? 1, repaired: Boolean(res.repaired), underConstruction: Boolean(res.underConstruction), stateId: res.stateId } }
          : { ok: false, errors: [res.error || '修筑铁路失败'] };
      }
    } else if (actionType === ACTION_TYPES.FOUND_PROVINCE) {
      if (state.pixelSandboxEnabled) {
        const bfSim = ensureBattlefieldSimulation(state);
        const tTile = item.directAction.targetTileId ? state.campaignMap?.tilesById?.[item.directAction.targetTileId] : null;
        const tx = Number.isFinite(Number(item.directAction.planeX)) ? Number(item.directAction.planeX) : tTile?.planeX;
        const ty = Number.isFinite(Number(item.directAction.planeY)) ? Number(item.directAction.planeY) : tTile?.planeY;
        if (bfSim && Number.isFinite(tx) && Number.isFinite(ty)) {
          const pRes = bfSim.dispatchPioneerCity(state, factionId, tx, ty, { chargeCost: true });
          if (pRes.ok) {
            state.battlefieldSummary = bfSim.buildSummarySnapshot();
            result = { ok: true, directOp: { type: ACTION_TYPES.SANDBOX_FOUND_CITY, missionId: pRes.mission?.id ?? null, detouredMountain: Boolean(pRes.detouredMountain) } };
          } else {
            result = { ok: false, errors: [pRes.error || '派遣工兵开拓队建城失败'] };
          }
        } else {
          result = { ok: false, errors: ['缺少有效的荒野目标坐标'] };
        }
      } else {
        const res = dispatchProvincePioneer(state, {
          factionId,
          targetTileId: item.directAction.targetTileId,
          planeX: item.directAction.planeX,
          planeY: item.directAction.planeY,
          nowMs: state.simulationTimeMs ?? 0,
          createdBy: 'player',
        });
        result = res.ok
          ? { ok: true, directOp: { type: actionType, pioneerId: res.pioneer?.id ?? null, targetTileId: item.directAction.targetTileId, hops: res.hops ?? 0 } }
          : { ok: false, errors: [res.error || '派遣工兵开拓队建省失败'] };
      }
    } else if (actionType === ACTION_TYPES.SANDBOX_AUTONOMY_GOAL) {
      const sim = ensureBattlefieldSimulation(state);
      const outcome = executeAutonomyGoal(sim, state, factionId, item.action ?? item.directAction, { actor: 'player' });
      if (outcome.ok) {
        state.battlefieldSummary = sim.buildSummarySnapshot();
        result = { ok: true, directOp: { type: actionType, goalId: outcome.goalId, revision: outcome.goal.revision,
          requestId: item.action?.requestId ?? outcome.goal.requestId, status: outcome.goal.status } };
      } else {
        result = { ok: false, errors: [outcome.error] };
      }
    } else if (actionType===ACTION_TYPES.SANDBOX_CIVIC_SHUTTLE) {
      const sim=ensureBattlefieldSimulation(state);
      const res=requestCivicRoadShuttle(sim,state,factionId,item.directAction);
      if (res.ok) state.battlefieldSummary=sim.buildSummarySnapshot();
      result=res.ok?{ok:true,directOp:{type:actionType,shuttleId:res.id,deduplicated:res.deduplicated===true}}
        :{ok:false,errors:[res.error]};
    } else if (actionType === ACTION_TYPES.SANDBOX_USE_SMOKE_ITEM) {
      const res = useMapSmokeItem(state, factionId, item.directAction);
      result = res.ok ? { ok: true, directOp: { type: actionType, territoryId: res.territoryId, revision: res.revision } }
        : { ok: false, errors: [res.reason] };
    } else if (actionType===ACTION_TYPES.SANDBOX_SET_CIVIC_TRADE) {
      const res=applyCivicTradePolicy(state,factionId,item.directAction);
      result=res.ok?{ok:true,directOp:{type:actionType,targetFactionId:res.targetFactionId,mode:res.mode,revision:res.revision}}
        :{ok:false,errors:[res.error]};
    } else if (actionType===ACTION_TYPES.SANDBOX_SET_CIVIL_FACTORY_MODE) {
      const res=applyCivilFactoryDispatch(state,factionId,item.directAction);
      result=res.ok?{ok:true,directOp:{type:actionType,siteId:res.siteId,mode:res.mode,revision:res.revision}}
        :{ok:false,errors:[res.error]};
    } else if (actionType === ACTION_TYPES.SANDBOX_SELECT_CIVILIAN_TECH) {
      const faction = state.factions?.[factionId];
      const id = item.directAction.technologyId;
      if (!state.pixelSandboxEnabled || !faction?.isHuman || !CIVILIAN_TECH_IDS.includes(id)) {
        result = { ok:false, errors:['请选择己方可用的民生科研节点。'] };
      } else if (faction.technology?.researching) {
        result = { ok:false, errors:['正在研究另一项科技，完成后再选。'] };
      } else {
        const res = selectResearchTechnology(faction,id,{state, nowMs:state.simulationTimeMs ?? 0});
        result = res.ok ? { ok:true, directOp:{type:actionType,technologyId:id} }
          : { ok:false, errors:[res.missingFacilities?.length ? formatCivicPrerequisiteError(res.missingFacilities)
              : res.missingPrerequisites?.length ? '前置科研尚未完成。' : '该项科技不可开始研究。'] };
      }
    } else if (actionType === ACTION_TYPES.SANDBOX_SELECT_ERA_PLAN) {
      const res = selectFactionEraPlan(state, factionId, item.directAction.planId);
      result = res.ok
        ? { ok: true, directOp: { type: actionType, activePlanId: res.activePlanId, efficiency: res.efficiency } }
        : { ok: false, errors: [res.error] };
    } else if (
      actionType === ACTION_TYPES.SANDBOX_ASSAULT_SECTOR
      || actionType === ACTION_TYPES.SANDBOX_GARRISON_LINE
      || actionType === ACTION_TYPES.SANDBOX_PATROL_AREA
      || actionType === ACTION_TYPES.SANDBOX_RETREAT_CORPS
      || actionType === ACTION_TYPES.SANDBOX_FOUND_CITY
      || actionType === ACTION_TYPES.SANDBOX_DISPATCH_LOGISTICS
      || actionType === ACTION_TYPES.SANDBOX_BUILD_VEHICLE
      || actionType === ACTION_TYPES.SANDBOX_AIRDROP_TROOPS
      || actionType === ACTION_TYPES.SANDBOX_ROAD_TROOP_TRANSFER
      || actionType === ACTION_TYPES.SANDBOX_MEDICAL_AID
      || actionType === ACTION_TYPES.SANDBOX_REPAIR_VEHICLE
      || actionType === ACTION_TYPES.SANDBOX_CHARIOT_CREW
      || actionType === ACTION_TYPES.SANDBOX_TRIGGER_REBELLION
      || actionType === ACTION_TYPES.SANDBOX_TRIGGER_ZOMBIE_OUTBREAK
    ) {
      const bfSim = ensureBattlefieldSimulation(state);
      if (!bfSim) {
        result = { ok: false, errors: ['当前战局未启用动态像素沙盒战场'] };
      } else {
        const res = executeStrategicDirective(bfSim, state, factionId, item.directAction);
        if (res.ok) {
          state.battlefieldSummary = bfSim.buildSummarySnapshot();
          result = {
            ok: true,
            directOp: {
              type: actionType,
              corpsId: res.corpsId ?? null,
              ...(res.goalId ? { goalId: res.goalId } : {}),
              recruitedCount: res.recruitedCount ?? res.assignedCount ?? null,
              convoyId: res.convoy?.id ?? null,
              missionId: res.mission?.id ?? null,
              vehicleMode: res.mode ?? null,
              labelZh: res.labelZh ?? null,
              cost: res.cost ?? null,
              buildSec: res.buildSec ?? null,
              rebelFactionId: res.rebelFactionId ?? null,
              inheritedAiEndpointFrom: res.inheritedAiEndpointFrom ?? null,
              mutatedCount: res.mutatedCount ?? null,
              zombieCount: res.zombieCount ?? null,
              detouredMountain: Boolean(res.detouredMountain),
            },
          };
        } else {
          result = { ok: false, errors: [res.error || '动态像素沙盒战略指令执行失败'] };
        }
      }
    } else if (actionType === ACTION_TYPES.USE_BOARD_PIECE_CHARGE || actionType === ACTION_TYPES.RESUPPLY_BOARD_PIECE_CHARGE) {
      const apply = actionType === ACTION_TYPES.USE_BOARD_PIECE_CHARGE ? useBoardPieceCharge : resupplyBoardPieceCharge;
      const outcome = apply(state, factionId, item.directAction);
      result = outcome.ok ? { ok: true, directOp: { type: actionType, unitId: outcome.unitId, usesLeft: outcome.usesLeft } }
        : { ok: false, errors: [outcome.error] };
    } else if (actionType === ACTION_TYPES.PRODUCE_FORMATION) {
      result = startPlayerFormationProduction(state, factionId, item.directAction);
    } else if (actionType === ACTION_TYPES.CANCEL_FORMATION_PRODUCTION) {
      const res = cancelArmyProduction(state, factionId, item.directAction.orderId);
      result = res.ok
        ? { ok: true, directOp: { type: actionType, cancelledOrderId: res.cancelledOrderId, refundMoney: res.refundMoney } }
        : { ok: false, errors: res.errors || ['取消军队生产失败'] };
    } else if (actionType === ACTION_TYPES.DISPATCH_RAIL_SUPPLY) {
      if (state.pixelSandboxEnabled) {
        const bfSim = ensureBattlefieldSimulation(state);
        const res = dispatchSettlementSupplyOrder(bfSim, state, factionId, item.directAction);
        if (res.ok) state.battlefieldSummary = bfSim.buildSummarySnapshot();
        result = res.ok
          ? { ok: true, directOp: {
            type: actionType,
            convoyId: res.convoy.id,
            transportMode: res.convoy.mode,
            targetTileId: item.directAction.targetTileId,
          } }
          : { ok: false, errors: [res.error] };
      } else {
        const res = dispatchRailSupplyTrain(state, {
          factionId,
          originTileId: item.directAction.originTileId,
          targetTileId: item.directAction.targetTileId,
          transportMode: item.directAction.transportMode || 'auto',
          cargoScale: item.directAction.cargoScale ?? null,
          nowMs: state.simulationTimeMs ?? 0,
          createdBy: 'player',
        });
        result = res.ok
          ? {
            ok: true,
            directOp: {
              type: actionType,
              trainId: res.train.id,
              transportMode: res.train.transportMode || 'rail',
              targetTileId: res.train.targetTileId,
              hops: res.train.flightDistanceTiles ?? Math.max(1, res.train.routeTileIds.length - 1),
              etaMs: res.train.etaMs,
            },
          }
          : { ok: false, errors: [res.error || '物资运输发车失败'] };
      }
    } else if (actionType === ACTION_TYPES.MOVE_TO_POINT || actionType === ACTION_TYPES.ADVANCE_TO_POINT) {
      if (hasTacticalTileMap(state)) {
        const res = createTacticalTileMission(state, {
          factionId,
          entityIds: item.directAction.entityIds,
          targetPlaneX: item.directAction.targetPlaneX,
          targetPlaneY: item.directAction.targetPlaneY,
          missionType: actionType === ACTION_TYPES.MOVE_TO_POINT ? MISSION_TYPES.MOVE_TO_TILE : MISSION_TYPES.ASSAULT_TILE,
          createdBy: 'player',
          reason: item.directAction.reason,
          nowMs: state.simulationTimeMs ?? 0,
        });
        result = res.ok
          ? { ok: true, directOp: { type: actionType, missionId: res.mission.id, targetTileId: res.mission.metadata?.targetTileId ?? null } }
          : { ok: false, errors: res.errors || ['战术指令执行失败'] };
      } else {
        const res = createSpatialPointMission(state, {
          factionId,
          entityIds: item.directAction.entityIds,
          targetPlaneX: item.directAction.targetPlaneX,
          targetPlaneY: item.directAction.targetPlaneY,
          missionType: actionType === ACTION_TYPES.MOVE_TO_POINT ? MISSION_TYPES.MOVE_TO_POINT : MISSION_TYPES.ADVANCE_TO_POINT,
          createdBy: 'player',
          reason: item.directAction.reason,
          nowMs: state.simulationTimeMs ?? 0,
        });
        result = res.ok
          ? { ok: true, directOp: { type: actionType, missionId: res.mission.id, targetPlaneX: item.directAction.targetPlaneX, targetPlaneY: item.directAction.targetPlaneY } }
          : { ok: false, errors: res.errors || ['自由坐标指挥指令执行失败'] };
      }
    } else if (actionType === ACTION_TYPES.BUILD_AT_POINT) {
      if (hasTacticalTileMap(state) && !state.pixelSandboxEnabled) {
        const res = constructTacticalTileDefense(state, {
          factionId,
          kind: item.directAction.kind,
          planeX: item.directAction.planeX,
          planeY: item.directAction.planeY,
          nowMs: state.simulationTimeMs ?? 0,
        });
        result = res.ok
          ? { ok: true, directOp: { type: actionType, tileId: res.tileId, kind: res.kind, level: res.level } }
          : { ok: false, errors: [res.error || '微地块工事建设失败'] };
      } else {
        const res = constructWorldSiteAtPoint(state, {
          factionId,
          kind: item.directAction.kind,
          planeX: item.directAction.planeX,
          planeY: item.directAction.planeY,
          nowMs: state.simulationTimeMs ?? 0,
        });
        result = res.ok
          ? { ok: true, directOp: { type: actionType, siteId: res.site.id, kind: res.site.kind, planeX: res.site.planeX, planeY: res.site.planeY, upgraded: res.upgraded } }
          : { ok: false, errors: [res.error || '坐标建设设施失败'] };
      }
    } else {
      result = deployPlayerEntity(state, factionId, item.directAction);
    }

    if (result.ok) {
      if (result.entity?.id) {
        acc.acceptedEntityIds.push(result.entity.id);
      }
      if (result.productionFocus) {
        acc.acceptedProductionFocuses.push(result.productionFocus);
      }
      if (result.formationOp) {
        acc.acceptedFormationOps.push(result.formationOp);
      }
      if (result.directOp) {
        acc.acceptedDirectOps.push(result.directOp);
      }
      acc.accepted.push({
        action: item.action,
        directAction: item.directAction,
        entity: result.entity ?? null,
        productionFocus: result.productionFocus ?? null,
        formationOp: result.formationOp ?? null,
        directOp: result.directOp ?? null,
      });
    } else {
      const reason = result.errors.join('; ');
      acc.rejectedReasons.push(reason);
      acc.rejected.push({
        action: item.action,
        directAction: item.directAction,
        reason,
      });
    }

    return acc;
  }, {
    accepted: [],
    acceptedEntityIds: [],
    acceptedProductionFocuses: [],
    acceptedFormationOps: [],
    acceptedDirectOps: [],
    rejected: [],
    rejectedReasons: [],
    reasoningSummary: metadata.reasoningSummary ?? `玩家提交 ${directActions.length} 个直接动作。`,
  });
}

export function deployPlayerEntity(state, factionId, directAction) {
  if (usesStrategicCommand(state)) return { ok: false, errors: [STRATEGIC_COMMAND_REQUIRED] };
  state.totalWarSandbox = isTotalWarSandboxStateReady(state.totalWarSandbox)
    ? state.totalWarSandbox
    : normalizeTotalWarSandboxState(state.totalWarSandbox);

  const territory = state.territories?.[directAction.territoryId];
  if (!territory) {
    return { ok: false, errors: ['deploy target territory does not exist'] };
  }

  const entityType = directAction.entityType;
  if (!resolveEntityCategory(entityType)) {
    return { ok: false, errors: ['deploy entity type is unsupported'] };
  }

  const existingCount = state.totalWarSandbox.entities.byTerritoryId?.[territory.id]?.length ?? 0;
  const requestedCount = Number(directAction.count ?? directAction.entityCount);
  const deployCount = Number.isFinite(requestedCount)
    ? Math.max(1, Math.min(PLAYER_DEPLOY_COUNT_MAX, Math.floor(requestedCount)))
    : 1;

  const formationProfile = getFormationProfile(entityType, { strict: true });
  if (state.pixelSandboxEnabled && resolveEntityCategory(entityType) !== 'building' && !isPixelFormationProfile(formationProfile)) {
    return { ok: false, errors: [PIXEL_GROUND_FORMATION_ERROR] };
  }
  if (formationProfile?.productionFacility || (state.pixelSandboxEnabled && isPixelFormationProfile(formationProfile))
    || entityType === BUILDING_ENTITY_TYPES.MISSILE_SILO) {
    if (deployCount !== 1) {
      return { ok: false, errors: ['每条建造或生产指令只能提交一个订单。'] };
    }
    return entityType === BUILDING_ENTITY_TYPES.MISSILE_SILO
      ? orderPlayerMissileSilo(state, factionId, territory, directAction)
      : startPlayerFormationProduction(state, factionId, { ...directAction, branch: formationProfile.id });
  }

  const profileCheck = state.campaignMap ? getFormationProfile(entityType) : null;
  if (directAction.chargeMoney === true && profileCheck) {
    const unitCost = Math.round((Number(profileCheck.deployCostMoney) || 0) * resolveEconomyModifiers(state, factionId).buildCostMult);
    const totalCost = unitCost * deployCount;
    const faction = state.factions?.[factionId];
    if (faction && Number.isFinite(faction.money) && totalCost > 0) {
      if (faction.money < totalCost) {
        return { ok: false, errors: [`资金不足，部署需要 ${totalCost}`] };
      }
      faction.money -= totalCost;
    }
  }

  const requestedTileId = directAction.tileId || directAction.tile_id || null;
  const requestedTile = requestedTileId && state.campaignMap?.tilesById?.[requestedTileId]
    ? state.campaignMap.tilesById[requestedTileId]
    : null;
  const deployTile = requestedTile && (requestedTile.stateId === territory.id || state.tacticalTiles?.ownerByTileId?.[requestedTile.id] === factionId)
    ? requestedTile
    : null;

  const deployedEntities = [];
  for (let index = 0; index < deployCount; index += 1) {
    if (state.campaignMap && resolveEntityCategory(entityType) === 'building') {
      applyCampaignFacilityConstruction(state, { targetTerritoryId: territory.id }, entityType);
      continue;
    }
    const [localX, localY] = PLAYER_DEPLOY_LOCAL_POSITIONS[
      (existingCount + index) % PLAYER_DEPLOY_LOCAL_POSITIONS.length
    ];
    const profile = state.campaignMap ? getFormationProfile(entityType) : null;
    const ord = state.campaignMap ? (existingCount + index + 1) : 1;
    let entity = createWorldEntity({
      id: nextPlayerEntityId(state, territory.id, entityType),
      type: entityType,
      factionId,
      territoryId: deployTile?.stateId || territory.id,
      ...(deployTile ? {
        tileId: deployTile.id,
        spatial: { planeX: deployTile.planeX, planeY: deployTile.planeY, headingX: 1, headingY: 0 },
      } : {}),
      ...(profile ? { hp: profile.hp, maxHp: profile.hp } : {}),
      position: {
        longitude: territory.longitude,
        latitude: territory.latitude,
        localX,
        localY,
      },
      createdAtMs: state.simulationTimeMs ?? 0,
      metadata: {
        source: 'player_deploy',
        directAction: true,
        deployedAtMs: state.simulationTimeMs ?? 0,
        ...(profile ? {
          isFormation: true,
          formationBranch: profile.id,
          formationName: buildFormationDisplayLabel(ord, profile, 'zh'),
          formationEnName: buildFormationDisplayLabel(ord, profile, 'en'),
          formationCode: `${ord}${profile.codePrefix}`,
          ap: profile.maxAp,
          maxAp: profile.maxAp,
          representedCount: profile.baseStrength,
          role: profile.role,
          stance: FORMATION_STANCES.DEFEND,
        } : {}),
      },
    });

    if (state.pixelSandboxEnabled) entity = toPixelModeledUnit(entity);
    state.totalWarSandbox.entities.byId[entity.id] = entity;
    updateWorldEntityInIndexes(state.totalWarSandbox.entities, null, entity);
    markPendingRenderEntityDelta(state.totalWarSandbox.render, entity.id);
    deployedEntities.push(entity);
  }

  if (state.campaignMap && !Object.isFrozen(territory)) {
    syncTerritoryArmyFromLiveFormations(state, territory.id);
  }

  return { ok: true, entity: deployedEntities[0], entities: deployedEntities, count: deployedEntities.length };
}

function startPlayerFormationProduction(state, factionId, { territoryId, tileId, branch, entityType }) {
  const result = enqueueArmyProduction(state, factionId, {
    territoryId,
    tileId,
    branch,
    entityType,
    createdBy: 'player',
    nowMs: state.simulationTimeMs ?? 0,
  });
  if (!result.ok) return { ok: false, errors: result.errors };
  const { id: orderId, branch: queuedBranch, durationMs } = result.order;
  return { ok: true, directOp: { type: ACTION_TYPES.PRODUCE_FORMATION, orderId, branch: queuedBranch, territoryId, durationMs } };
}

function orderPlayerMissileSilo(state, factionId, territory, { tileId }) {
  if (territory.owner !== factionId) {
    return { ok: false, errors: ['只能在己方实控行省建设导弹发射井。'] };
  }
  const kind = WORLD_SITE_KINDS.MISSILE_SILO;
  if (!state.pixelSandboxEnabled) {
    const result = createMissionFromCommandIntent(state, {
      type: COMMAND_INTENT_TYPES.BUILD,
      factionId,
      territoryId: territory.id,
      buildingType: kind,
      createdBy: 'player',
    });
    return result.ok
      ? { ok: true, directOp: { type: ACTION_TYPES.DEPLOY_ENTITY, missionId: result.mission.id, kind } }
      : { ok: false, errors: result.errors };
  }

  const tile = state.campaignMap?.tilesById?.[tileId];
  const anchor = tile?.stateId === territory.id ? tile : Object.values(state.worldSites?.byId ?? {}).find((site) => (
    site.kind === WORLD_SITE_KINDS.CITY && site.regionId === territory.id && site.ownerFactionId === factionId
  ));
  if (!anchor) return { ok: false, errors: ['请选择己方领土上的导弹发射井建造位置。'] };
  const result = constructWorldSiteAtPoint(state, {
    factionId,
    kind,
    planeX: anchor.planeX,
    planeY: anchor.planeY,
    nowMs: state.simulationTimeMs ?? 0,
  });
  return result.ok
    ? { ok: true, directOp: { type: ACTION_TYPES.BUILD_AT_POINT, siteId: result.site.id, kind } }
    : { ok: false, errors: [result.error] };
}

function adjustSettlementProductionFocus(state, factionId, directAction) {
  state.totalWarSandbox = isTotalWarSandboxStateReady(state.totalWarSandbox)
    ? state.totalWarSandbox
    : normalizeTotalWarSandboxState(state.totalWarSandbox);

  const territory = state.territories?.[directAction.territoryId];
  if (!territory) {
    return { ok: false, errors: ['production focus target territory does not exist'] };
  }
  if (territory.owner !== factionId) {
    return { ok: false, errors: ['production focus target territory is not owned by faction'] };
  }

  const settlementId = state.totalWarSandbox.settlements?.byTerritoryId?.[territory.id];
  const settlement = settlementId ? state.totalWarSandbox.settlements?.byId?.[settlementId] : null;
  if (!settlement) {
    return { ok: false, errors: ['target settlement is not available'] };
  }
  if (settlement.factionId !== factionId) {
    return { ok: false, errors: ['target settlement faction mismatch'] };
  }

  const previousFocus = normalizeProductionLineFocus(settlement.productionLineFocus ?? settlement.productionFocus);
  const nextFocus = normalizeProductionLineFocus({
    preset: directAction.focusPreset,
    updatedAtMs: state.simulationTimeMs ?? 0,
    updatedByFactionId: factionId,
  });
  const updatedAtMs = state.simulationTimeMs ?? 0;
  settlement.productionLineFocus = {
    preset: nextFocus.preset,
    weightsByLineType: nextFocus.weightsByLineType,
    signature: nextFocus.signature,
    updatedAtMs,
    updatedByFactionId: factionId,
  };
  settlement.updatedAtMs = updatedAtMs;

  return {
    ok: true,
    productionFocus: {
      focusPreset: nextFocus.preset,
      previousFocusPreset: previousFocus.preset,
      focusSignature: nextFocus.signature,
      previousFocusSignature: previousFocus.signature,
      settlementId: settlement.id,
      territoryId: territory.id,
    },
  };
}
