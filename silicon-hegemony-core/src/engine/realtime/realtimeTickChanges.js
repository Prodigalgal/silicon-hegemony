import {
    BUILDING_ENTITY_TYPES,
    MISSION_STATUSES,
    MISSION_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../../game/totalWarSandboxSchema.js';
import {
    ACTIVE_MISSION_STATUSES,
    ECONOMY_TICK_MS,
    FORMATION_AP_TICK_MS,
    SUPPLY_TICK_MS,
} from './realtimeConstants.js';
import { isFormationEntity } from '../../game/formations/formationCatalog.js';
import { getFormationStance } from '../../game/formations/formationCatalog.js';
import { readFormationApState } from '../../game/formations/formationApRules.js';
import { STRATEGIC_INTERCEPTOR_DEFAULT_AMMO, STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE } from '../../game/strategicCoverage.js';
import { STRATEGIC_LAUNCHER_ENTITY_TYPES } from '../../game/strategicWeaponCatalog.js';
import { collectMultiFactionMutableIds } from '../../game/combat/multiFactionCombatSystem.js';
import { hasPendingDefenderRollback } from '../../game/combat/frontlineTerritoryControl.js';
import { isAssaultMissionType } from '../../game/missions/airNavalMission.js';

function clampDelta(deltaMs) {
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return 0;
  return Math.min(deltaMs, 60000);
}

export function getEffectiveDelta(state, deltaMs) {
  return clampDelta(deltaMs) * (state?.simulationSpeed ?? 1);
}

/**
 * 一次性预计算单拍实时 tick 的可变性计划（将 collectMultiFactionMutableIds 等重复全图扫描合并为 1 次！）。
 */
export function buildRealtimeTickPlan(state, effectiveDelta = 0) {
  const positiveDelta = Number.isFinite(effectiveDelta) && effectiveDelta > 0;
  const hasLegacyGroundTick = positiveDelta && !state.pixelSandboxEnabled;
  const meleeMutable = hasLegacyGroundTick ? collectMultiFactionMutableIds(state) : { hasWork: false, entityIds: new Set(), territoryIds: new Set() };
  const hasMeleeWork = Boolean(meleeMutable.hasWork);
  const hasRollbackWork = hasLegacyGroundTick && hasPendingDefenderRollback(state);
  const economyTickDue = shouldProcessEconomyTick(state, effectiveDelta);
  const supplyTickDue = shouldProcessSupplyLogisticsTick(state, effectiveDelta);
  const formationApDue = shouldProcessFormationApTick(state, effectiveDelta);
  const hasAutonomyWork = positiveDelta && formationApDue && hasFormationStanceAutonomyWork(state, effectiveDelta);
  const hasStaffWork = hasTheaterStaffWork(state, effectiveDelta);
  const hasEventDue = hasTheaterEventDue(state, effectiveDelta);
  const hasProdWork = hasArmyProductionWork(state, effectiveDelta);
  const hasCompletingJob = hasCompletingEntityMutatingJob(state, effectiveDelta);
  const hasAdvancingMission = hasAdvancingMissionRecords(state?.totalWarSandbox?.missions?.byId);
  const hasMissionTerritoryMutation = hasAdvancingMission && hasMissionTerritoryMutationThisTick(state?.totalWarSandbox, effectiveDelta);

  const territoryStateMayChange = Boolean(
    hasMissionTerritoryMutation
    || hasMeleeWork
    || economyTickDue
    || (formationApDue && (hasAutonomyWork || hasDamagedIdleFormationForTick(state)))
    || hasStaffWork
    || hasEventDue
    || hasProdWork
    || hasCompletingJob,
  );

  return {
    effectiveDelta,
    meleeMutable,
    hasMeleeWork,
    hasRollbackWork,
    economyTickDue,
    supplyTickDue,
    formationApDue,
    hasAutonomyWork,
    hasStaffWork,
    hasEventDue,
    hasProdWork,
    hasCompletingJob,
    hasAdvancingMission,
    territoryStateMayChange,
  };
}

export function shouldCloneTerritoriesForRealtimeTick(state, effectiveDelta) {
  if (hasMissionTerritoryMutationThisTick(state?.totalWarSandbox, effectiveDelta)) {
    return true;
  }

  if (Number.isFinite(effectiveDelta) && effectiveDelta > 0 && collectMultiFactionMutableIds(state).hasWork) {
    return true;
  }

  if (shouldProcessEconomyTick(state, effectiveDelta)) {
    return true;
  }

  if (shouldProcessFormationApTick(state, effectiveDelta) && (
    hasDamagedIdleFormationForTick(state) || hasFormationStanceAutonomyWork(state, effectiveDelta)
  )) {
    return true;
  }

  if (hasTheaterStaffWork(state, effectiveDelta) || hasTheaterEventDue(state, effectiveDelta)) {
    return true;
  }

  if (hasArmyProductionWork(state, effectiveDelta)) {
    return true;
  }

  return hasCompletingEntityMutatingJob(state, effectiveDelta);
}

export function hasArmyProductionWork(state = {}, effectiveDelta = 0) {
  if (!Number.isFinite(effectiveDelta) || effectiveDelta <= 0 || state?.isPaused || state?.gameStatus === 'finished') {
    return false;
  }
  const sandbox = state?.totalWarSandbox;
  if (Array.isArray(sandbox?.productionQueue) && sandbox.productionQueue.length > 0) {
    return true;
  }
  const nextMs = (state?.simulationTimeMs ?? 0) + effectiveDelta;
  const lastAiCheck = Number(sandbox?.lastAiArmyTrainAtMs) || 0;
  return Boolean(state?.campaignMap && (nextMs - lastAiCheck) >= 14000);
}

export function hasTheaterStaffWork(state = {}, effectiveDelta = 0) {
  if (!Number.isFinite(effectiveDelta) || effectiveDelta <= 0 || state?.isPaused || state?.gameStatus === 'finished') {
    return false;
  }
  const root = state?.theaterStaffByFactionId;
  if (!root || typeof root !== 'object') return false;
  const nextMs = (state.simulationTimeMs ?? 0) + effectiveDelta;
  const factions = state.factions;
  for (const fid in root) {
    if (!Object.hasOwn(root, fid)) continue;
    const cfg = root[fid];
    if (
      Boolean(cfg?.enabled)
      && !factions?.[fid]?.isDefeated
      && (factions?.[fid]?.actionPoints ?? 0) >= 2
      && (nextMs - (cfg.lastActedAtMs || 0)) >= 5000
    ) {
      return true;
    }
  }
  return false;
}

export function hasTheaterEventDue(state = {}, effectiveDelta = 0) {
  if (!Number.isFinite(effectiveDelta) || effectiveDelta <= 0 || state?.isPaused || state?.gameStatus === 'finished') {
    return false;
  }
  const nextMs = (state.simulationTimeMs ?? 0) + effectiveDelta;
  const root = state?.theaterEvents;
  if (!root) {
    return nextMs >= 105000;
  }
  if (root.activeEvent && Number.isFinite(root.activeEvent.expiresAtMs) && nextMs >= root.activeEvent.expiresAtMs) {
    return true;
  }
  const nextAt = Number.isFinite(root.nextEventAtMs) ? root.nextEventAtMs : 105000;
  return !root.activeEvent && nextMs >= nextAt;
}

export function hasCompletingEntityMutatingJob(state, effectiveDelta = 0) {
  if (!Number.isFinite(effectiveDelta) || effectiveDelta <= 0 || state?.isPaused || state?.gameStatus === 'finished') {
    return false;
  }

  const jobs = state?.jobs;
  if (!jobs || typeof jobs !== 'object') return false;
  const nextSimulationTimeMs = (state?.simulationTimeMs ?? 0) + effectiveDelta;
  for (const jid in jobs) {
    if (!Object.hasOwn(jobs, jid)) continue;
    const job = jobs[jid];
    if (job?.status === 'running' && Number.isFinite(job.endsAtMs) && job.endsAtMs <= nextSimulationTimeMs) {
      return true;
    }
  }
  return false;
}

function hasMissionTerritoryMutationThisTick(sandbox = {}, effectiveDelta = 0) {
  return getAdvancingMissionRecords(sandbox?.missions?.byId).some((mission) => {
    if (mission.status === MISSION_STATUSES.PREPARING) {
      return false;
    }

    if (isAssaultMissionType(mission.type) && effectiveDelta > 0) {
      return true;
    }

    if (
      (
        mission.type === MISSION_TYPES.ADVANCE_TO_POINT
        || mission.type === MISSION_TYPES.MOVE_TO_POINT
        || mission.type === MISSION_TYPES.MOVE_TO_TILE
        || mission.type === MISSION_TYPES.ASSAULT_TILE
        || mission.type === MISSION_TYPES.FRONTLINE_ADVANCE
      ) && effectiveDelta > 0
    ) {
      return true;
    }

    const durationMs = Math.max(1, mission.metadata?.durationMs ?? 12000);
    const willComplete = Math.min(1, mission.progress + (effectiveDelta / durationMs)) >= 1;
    return willComplete && (
      mission.type === MISSION_TYPES.CONSTRUCT_BUILDING
      || isAssaultMissionType(mission.type)
      || mission.type === MISSION_TYPES.AIRBORNE_DROP
      || mission.type === MISSION_TYPES.AIR_SORTIE
      || mission.type === MISSION_TYPES.NAVAL_OPERATION
    );
  });
}

export function hasAdvancingMissions(state) {
  return hasAdvancingMissionRecords(state.totalWarSandbox?.missions?.byId);
}

export function hasAdvancingMissionRecords(missionsById = {}) {
  if (!missionsById || typeof missionsById !== 'object') return false;
  for (const id in missionsById) {
    if (!Object.hasOwn(missionsById, id)) continue;
    const mission = missionsById[id];
    if (mission?.id && ACTIVE_MISSION_STATUSES.has(mission.status) && mission.status !== MISSION_STATUSES.PAUSED) {
      return true;
    }
  }
  return false;
}

function getAdvancingMissionRecords(missionsById = {}) {
  return Object.values(missionsById ?? {})
    .filter((mission) => mission?.id && ACTIVE_MISSION_STATUSES.has(mission.status) && mission.status !== MISSION_STATUSES.PAUSED);
}

function collectMutableEntityIdsForAdvancingMissions(sandbox = {}) {
  const entityIds = new Set();
  getAdvancingMissionRecords(sandbox.missions?.byId).forEach((mission) => {
    mission.assignedEntityIds?.forEach((entityId) => entityIds.add(entityId));
    if (mission.metadata?.targetEntityId) {
      entityIds.add(mission.metadata.targetEntityId);
    }
    if (mission.targetTerritoryId) {
      (sandbox.entities?.byTerritoryId?.[mission.targetTerritoryId] ?? []).forEach((entityId) => entityIds.add(entityId));
    }
  });
  return entityIds;
}

export function collectMutableEntityIdsForRealtimeTick(state = {}, effectiveDelta = 0, cloneMilitaryState = false, tickPlan = null) {
  const sandbox = state.totalWarSandbox ?? {};
  const mutableEntityIds = cloneMilitaryState
    ? collectMutableEntityIdsForAdvancingMissions(sandbox)
    : new Set();
  if (Number.isFinite(effectiveDelta) && effectiveDelta > 0) {
    const meleeMutable = tickPlan?.meleeMutable || collectMultiFactionMutableIds(state);
    meleeMutable.entityIds.forEach((entityId) => mutableEntityIds.add(entityId));
  }
  collectMutableInterceptorResupplyEntityIds(state, effectiveDelta)
    .forEach((entityId) => mutableEntityIds.add(entityId));
  collectMutableSupplyLogisticsEntityIds(state, effectiveDelta)
    .forEach((entityId) => mutableEntityIds.add(entityId));
  collectMutableLauncherStockpileEntityIds(state, effectiveDelta)
    .forEach((entityId) => mutableEntityIds.add(entityId));
  collectMutableFormationApEntityIds(state, effectiveDelta)
    .forEach((entityId) => mutableEntityIds.add(entityId));
  return mutableEntityIds;
}

export function shouldProcessFormationApTick(state = {}, effectiveDelta = 0) {
  if (!state?.campaignMap) {
    return false;
  }
  const nextSimulationTimeMs = (state.simulationTimeMs ?? 0) + effectiveDelta;
  const lastTickMs = state.realtime?.lastFormationApTickMs ?? 0;
  return Number.isFinite(effectiveDelta)
    && effectiveDelta > 0
    && Number.isFinite(nextSimulationTimeMs)
    && Number.isFinite(lastTickMs)
    && lastTickMs + FORMATION_AP_TICK_MS <= nextSimulationTimeMs;
}

export function hasFormationStanceAutonomyWork(state = {}, effectiveDelta = 0) {
  if (state.pixelSandboxEnabled || !shouldProcessFormationApTick(state, effectiveDelta)) {
    return false;
  }
  const relations = state.totalWarSandbox?.diplomacy?.relations;
  if (!relations || typeof relations !== 'object') {
    return false;
  }
  const warFactions = new Set();
  for (const key in relations) {
    if (!Object.hasOwn(relations, key)) continue;
    const rel = relations[key];
    if (rel?.state === 'war') {
      const ids = Array.isArray(rel.factionIds) ? rel.factionIds : String(key || '').split('::');
      for (let i = 0; i < ids.length; i += 1) {
        if (ids[i]) warFactions.add(ids[i]);
      }
    }
  }
  if (warFactions.size === 0) {
    return false;
  }
  const entitiesById = state.totalWarSandbox?.entities?.byId || {};
  for (const id in entitiesById) {
    if (!Object.hasOwn(entitiesById, id)) continue;
    const entity = entitiesById[id];
    if (!isFormationEntity(entity) || !entity.factionId || !warFactions.has(entity.factionId)) continue;
    if (entity.state !== 'idle' || entity.missionId) continue;
    if (getFormationStance(entity) === 'defend') continue;
    if ((state.factions?.[entity.factionId]?.actionPoints ?? 0) >= 1) {
      return true;
    }
  }
  return false;
}

function hasDamagedIdleFormationForTick(state = {}) {
  const entitiesById = state.totalWarSandbox?.entities?.byId || {};
  const territories = state.territories || {};
  for (const id in entitiesById) {
    if (!Object.hasOwn(entitiesById, id)) continue;
    const entity = entitiesById[id];
    if (!isFormationEntity(entity) || !entity.factionId) continue;
    if (entity.state !== 'idle' || entity.missionId) continue;
    const maxHp = Number(entity.maxHp) || 1;
    const curHp = Number(entity.hp ?? maxHp);
    const homeT = territories[entity.territoryId];
    const starvingLoss = Boolean(homeT?.has_supply_shortage) && curHp > Math.max(1, Math.round(maxHp * 0.05));
    if ((curHp > 0 && curHp < maxHp) || starvingLoss) {
      return true;
    }
  }
  return false;
}

function collectMutableFormationApEntityIds(state = {}, effectiveDelta = 0) {
  if (!shouldProcessFormationApTick(state, effectiveDelta)) {
    return new Set();
  }
  const entitiesById = state.totalWarSandbox?.entities?.byId || {};
  const territories = state.territories || {};
  const ids = new Set();
  for (const id in entitiesById) {
    if (!Object.hasOwn(entitiesById, id)) continue;
    const entity = entitiesById[id];
    if (!isFormationEntity(entity) || !entity.factionId) continue;
    const { ap, maxAp } = readFormationApState(entity);
    const maxHp = Number(entity.maxHp) || 1;
    const curHp = Number(entity.hp ?? maxHp);
    const homeT = territories[entity.territoryId];
    const starvingLoss = entity.state === 'idle'
      && !entity.missionId
      && Boolean(homeT?.has_supply_shortage)
      && curHp > Math.max(1, Math.round(maxHp * 0.05));
    const needsHeal = entity.state === 'idle' && !entity.missionId && curHp > 0 && curHp < maxHp;
    const stanceCandidate = entity.state === 'idle' && !entity.missionId && getFormationStance(entity) !== 'defend';
    if (ap < maxAp || needsHeal || starvingLoss || stanceCandidate) ids.add(id);
  }
  return ids;
}

export function shouldProcessSupplyLogisticsTick(state = {}, effectiveDelta = 0) {
  const nextSimulationTimeMs = (state.simulationTimeMs ?? 0) + effectiveDelta;
  const lastSupplyTickMs = state.realtime?.lastSupplyTickMs ?? 0;
  return Number.isFinite(effectiveDelta)
    && effectiveDelta > 0
    && Number.isFinite(nextSimulationTimeMs)
    && Number.isFinite(lastSupplyTickMs)
    && lastSupplyTickMs + SUPPLY_TICK_MS <= nextSimulationTimeMs;
}

/**
 * 经济根只在经济 tick 中被写入（economyResourceSystem 是唯一写方）。
 * 绝大多数实时 tick 不触发经济 tick，此时无需深拷贝整个经济根；
 * 复用 sandbox.economy 引用可省下每次 tick 的克隆开销。
 */
export function shouldProcessEconomyTick(state = {}, effectiveDelta = 0) {
  const nextSimulationTimeMs = (state.simulationTimeMs ?? 0) + effectiveDelta;
  const lastEconomyTickMs = state.realtime?.lastEconomyTickMs ?? 0;
  return Number.isFinite(effectiveDelta)
    && effectiveDelta > 0
    && Number.isFinite(nextSimulationTimeMs)
    && Number.isFinite(lastEconomyTickMs)
    && lastEconomyTickMs + ECONOMY_TICK_MS <= nextSimulationTimeMs;
}

function collectMutableSupplyLogisticsEntityIds(state = {}, effectiveDelta = 0) {
  if (!shouldProcessSupplyLogisticsTick(state, effectiveDelta)) {
    return new Set();
  }
  const sandbox = state.totalWarSandbox ?? {};
  const nextSupplyTickMs = (state.realtime?.lastSupplyTickMs ?? 0) + SUPPLY_TICK_MS;
  return Object.values(sandbox.settlements?.byId || {}).reduce((entityIds, settlement) => {
    const territoryEntityIds = sandbox.entities?.byTerritoryId?.[settlement?.territoryId] || [];
    territoryEntityIds
      .map((entityId) => sandbox.entities?.byId?.[entityId])
      .filter((entity) => entity && entity.factionId === settlement.factionId)
      .forEach((entity) => {
        if (
          entity.type === VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK
          && !entity.missionId
          && entity.state !== 'dead'
          && entity.state !== 'disabled'
        ) {
          entityIds.add(entity.id);
        }
        if (
          entity.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE
          && entity.state !== 'dead'
          && entity.state !== 'disabled'
        ) {
          const currentAmmo = Number(entity.metadata?.interceptorAmmo);
          const normalizedAmmo = Number.isFinite(currentAmmo)
            ? Math.max(0, Math.floor(currentAmmo))
            : STRATEGIC_INTERCEPTOR_DEFAULT_AMMO;
          const cooldownUntilMs = Number(entity.metadata?.interceptorCooldownUntilMs);
          if (
            normalizedAmmo < STRATEGIC_INTERCEPTOR_DEFAULT_AMMO
            && (!Number.isFinite(cooldownUntilMs) || cooldownUntilMs <= nextSupplyTickMs)
          ) {
            entityIds.add(entity.id);
          }
        }
      });
    return entityIds;
  }, new Set());
}

function collectMutableInterceptorResupplyEntityIds(state = {}, effectiveDelta = 0) {
  const sandbox = state.totalWarSandbox ?? {};
  const nextSimulationTimeMs = (state.simulationTimeMs ?? 0) + effectiveDelta;
  const lastEconomyTickMs = state.realtime?.lastEconomyTickMs ?? 0;
  if (
    !Number.isFinite(effectiveDelta)
    || effectiveDelta <= 0
    || !Number.isFinite(nextSimulationTimeMs)
    || !Number.isFinite(lastEconomyTickMs)
    || lastEconomyTickMs + ECONOMY_TICK_MS > nextSimulationTimeMs
  ) {
    return new Set();
  }

  const nextEconomyTickMs = lastEconomyTickMs + ECONOMY_TICK_MS;
  return Object.values(sandbox.entities?.byId || {}).reduce((entityIds, entity) => {
    if (
      entity?.type !== BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE
      || entity.state === 'dead'
      || entity.state === 'disabled'
    ) {
      return entityIds;
    }

    const currentAmmo = Number(entity.metadata?.interceptorAmmo);
    const normalizedAmmo = Number.isFinite(currentAmmo)
      ? Math.max(0, Math.floor(currentAmmo))
      : STRATEGIC_INTERCEPTOR_DEFAULT_AMMO;
    const cooldownUntilMs = Number(entity.metadata?.interceptorCooldownUntilMs);
    if (
      normalizedAmmo < STRATEGIC_INTERCEPTOR_DEFAULT_AMMO
      && (!Number.isFinite(cooldownUntilMs) || cooldownUntilMs <= nextEconomyTickMs)
    ) {
      entityIds.add(entity.id);
    }
    return entityIds;
  }, new Set());
}

/**
 * 收集经济 tick 需要补导弹库存的发射平台。
 *
 * 导弹补给会写回 entity.metadata，因此这些实体必须在 tick 克隆时保持可写；
 * 否则在 Redux 冻结状态下会抛 "Cannot assign to read only property 'metadata'"，
 * 导致整次 advanceSimulation 被拒绝（表现为模拟卡住）。
 */
function collectMutableLauncherStockpileEntityIds(state = {}, effectiveDelta = 0) {
  const sandbox = state.totalWarSandbox ?? {};
  const nextSimulationTimeMs = (state.simulationTimeMs ?? 0) + effectiveDelta;
  const lastEconomyTickMs = state.realtime?.lastEconomyTickMs ?? 0;
  if (
    !Number.isFinite(effectiveDelta)
    || effectiveDelta <= 0
    || !Number.isFinite(nextSimulationTimeMs)
    || !Number.isFinite(lastEconomyTickMs)
    || lastEconomyTickMs + ECONOMY_TICK_MS > nextSimulationTimeMs
  ) {
    return new Set();
  }

  return Object.values(sandbox.entities?.byId || {}).reduce((entityIds, entity) => {
    if (
      !STRATEGIC_LAUNCHER_ENTITY_TYPES.includes(entity?.type)
      || entity.state === 'dead'
      || entity.state === 'disabled'
    ) {
      return entityIds;
    }

    const currentStockpile = Number(entity.metadata?.missileStockpile);
    const normalizedStockpile = Number.isFinite(currentStockpile)
      ? Math.max(0, Math.floor(currentStockpile))
      : STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE;
    if (normalizedStockpile < STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE) {
      entityIds.add(entity.id);
    }
    return entityIds;
  }, new Set());
}

export function collectMutableTerritoryIdsForAdvancingMissions(sandbox = {}, state = null) {
  const territoryIds = new Set();
  getAdvancingMissionRecords(sandbox.missions?.byId).forEach((mission) => {
    if (mission.targetTerritoryId) {
      territoryIds.add(mission.targetTerritoryId);
    }
    mission.sourceTerritoryIds?.forEach((territoryId) => territoryIds.add(territoryId));
  });
  if (state) {
    collectMultiFactionMutableIds(state).territoryIds.forEach((tid) => territoryIds.add(tid));
    const occByTid = sandbox.occupation?.byTerritoryId || {};
    Object.entries(occByTid).forEach(([tid, occ]) => {
      if (occ?.contested && occ.status !== 'partitioned') {
        territoryIds.add(tid);
      }
    });
  }
  return territoryIds;
}

export { hasPendingDefenderRollback };
