import { isWorldAutonomyEnabled } from '../../ai/policy/aiControlSwitches.js';
import { advanceCivilianSimulation } from '../../game/totalWarSandboxCivilianSystem.js';
import { buildCameraHint, queueWorldEvent } from './realtimeWorldEvents.js';
import { hasAdvancingMissions } from './realtimeTickChanges.js';
import { advanceTotalWarSandboxMissions } from '../../game/totalWarSandboxMissionSystem.js';
import { hasCoLocatedHostileEntities, resolveMultiFactionContestedTerritories } from '../../game/combat/multiFactionCombatSystem.js';
import { advanceDefenderFrontlineRollback, hasPendingDefenderRollback } from '../../game/combat/frontlineTerritoryControl.js';
import { applyCombatDiplomacyPressure } from './realtimeDiplomacy.js';
import { resolveCombatWorldEventTitle } from './realtimeSelectors.js';
import { isNoisyMicroCombatEvent } from '../../game/formatters/combatTextFormatter.js';
import { advanceSpatialPointMissions } from '../../game/sovereignty/spatialFormationSystem.js';
import { advanceTacticalTileMissions } from '../../game/tactical/tacticalTileCombat.js';
import { cloneTacticalTilesForMutation, hasTacticalTileMap } from '../../game/tactical/tacticalTileState.js';
import { ensureFormationTileAnchors } from '../../game/tactical/tacticalTilePathfinding.js';
import { OCCUPATION_STATUSES, createOccupationState } from '../../game/totalWarSandboxSchema.js';
import {
  commitOwnerGridEdits,
  decodeOwnerGrid,
  getBaseMapRaster,
  getChunkIndexForCell,
  getSlotForFaction,
} from '../../game/sovereignty/sovereigntyField.js';
import { syncDerivedTerritoriesAndSitesFromSovereignty } from '../../game/sovereignty/worldSites.js';

export function processCivilianSimulation(state, deltaMs) {
  // 世界自演化开关：关闭后不再自动生成/推进 civilian job（城市日常），
  // 但玩家与 AI 已提交的 Mission、战斗、移动结算不受影响。
  if (!isWorldAutonomyEnabled(state)) {
    return;
  }

  const result = advanceCivilianSimulation(state, deltaMs, {
    nowMs: state.simulationTimeMs ?? 0,
  });

  result.events
    .filter((event) => event.type === 'civilian_job_completed')
    .forEach((event) => {
      queueWorldEvent(state, {
        category: 'settlement',
        severity: 'info',
        factionIds: [event.factionId].filter(Boolean),
        territoryIds: [event.territoryId].filter(Boolean),
        watchPriority: 42,
        cameraHint: buildCameraHint(state, [event.territoryId].filter(Boolean)),
        dedupeKey: `civilian_job_completed:${event.jobId}`,
        title: '城市日常工作完成',
        summary: event.message,
        details: {
          jobId: event.jobId,
          jobType: event.jobType,
          settlementId: event.settlementId,
        },
      });
    });
}

export function processTotalWarSandboxMissions(state, deltaMs) {
  const hasMissions = hasAdvancingMissions(state);
  const hasLegacyGround = !state.pixelSandboxEnabled;
  const hasTileCombat = hasLegacyGround && hasTacticalTileMap(state);
  const hasMelee = hasLegacyGround && hasCoLocatedHostileEntities(state);
  const hasRollback = hasLegacyGround && hasPendingDefenderRollback(state);
  if (!hasMissions && !hasMelee && !hasRollback) {
    return;
  }

  const eventsBefore = state.totalWarSandbox?.missionEvents?.recent?.length ?? 0;
  const combatHeadIdBefore = state.totalWarSandbox?.combatEvents?.recent?.[0]?.id ?? null;
  if (hasTileCombat) {
    syncLegacyStateFlipsToTacticalTiles(state);
  }
  if (hasMissions) {
    advanceTotalWarSandboxMissions(state, deltaMs, {
      nowMs: state.simulationTimeMs ?? 0,
    });
  }
  if (hasTileCombat) {
    syncLegacyStateFlipsToTacticalTiles(state);
    advanceTacticalTileMissions(state, deltaMs, state.simulationTimeMs ?? 0);
  } else if (state.sovereigntyField && hasLegacyGround) {
    advanceSpatialPointMissions(state, deltaMs, state.simulationTimeMs ?? 0);
    syncLegacyMissionsToSovereigntyField(state, deltaMs, state.simulationTimeMs ?? 0);
  }
  if (hasLegacyGround && !hasTileCombat) {
    resolveMultiFactionContestedTerritories(state, deltaMs, state.simulationTimeMs ?? 0);
  }
  if (hasLegacyGround && (hasRollback || hasPendingDefenderRollback(state))) {
    advanceDefenderFrontlineRollback(state, deltaMs, state.simulationTimeMs ?? 0);
  }
  // 用战斗事件同步外交战争态与战报事件：彻底消除“开战许久仍显示和平”问题。
  applyCombatDiplomacyPressure(state, combatHeadIdBefore);

  const recentMissionEvents = state.totalWarSandbox?.missionEvents?.recent ?? [];
  recentMissionEvents.slice(0, Math.max(0, recentMissionEvents.length - eventsBefore)).forEach((event) => {
    if (
      event.type !== 'mission_completed'
      && event.type !== 'mission_started'
      && event.type !== 'mission_failed'
      && event.type !== 'supply_cargo_transferred'
      && event.type !== 'supply_cargo_unavailable'
    ) {
      return;
    }
    if (event.type === 'supply_cargo_transferred' || event.type === 'supply_cargo_unavailable') {
      queueWorldEvent(state, {
        category: 'logistics',
        severity: event.type === 'supply_cargo_transferred' ? 'notice' : 'warning',
        factionIds: [event.factionId].filter(Boolean),
        territoryIds: event.territoryIds || [],
        watchPriority: event.type === 'supply_cargo_transferred' ? 66 : 74,
        cameraHint: buildCameraHint(state, event.territoryIds || []),
        dedupeKey: `${event.type}:${event.missionId}`,
        title: event.type === 'supply_cargo_transferred' ? '补给车队卸货' : '补给车队空载',
        summary: event.message,
        details: {
          missionId: event.missionId,
          cargoReport: event.cargoReport ?? null,
        },
      });
      return;
    }
    const isCompleted = event.type === 'mission_completed';
    const isFailed = event.type === 'mission_failed';
    queueWorldEvent(state, {
      category: 'mission',
      severity: isFailed ? 'important' : isCompleted ? 'info' : 'notice',
      factionIds: [event.factionId].filter(Boolean),
      territoryIds: event.territoryIds || [],
      watchPriority: isFailed ? 78 : isCompleted ? 60 : 52,
      cameraHint: buildCameraHint(state, event.territoryIds || []),
      dedupeKey: `${event.type}:${event.missionId}`,
      title: isFailed ? '作战任务失败' : isCompleted ? '作战任务完成' : '作战任务启动',
      summary: event.message,
      details: {
        missionId: event.missionId,
      },
    });
  });
  const recentCombatEvents = state.totalWarSandbox?.combatEvents?.recent ?? [];
  const newCombatEvents = [];
  for (let i = 0; i < recentCombatEvents.length; i += 1) {
    const ev = recentCombatEvents[i];
    if (!ev || ev.id === combatHeadIdBefore) break;
    newCombatEvents.push(ev);
  }
  newCombatEvents.forEach((event) => {
    // 单发开火/命中/未命中属于底层微遥测，不再刷屏世界日志与观战热点
    if (isNoisyMicroCombatEvent(event.type)) {
      return;
    }
    const mission = event.missionId
      ? state.totalWarSandbox?.missions?.byId?.[event.missionId]
      : null;
    const isStrategicEvent = event.type === 'missile_launched'
      || event.type === 'missile_intercepted'
      || event.type === 'strategic_impact';
    const isSingleTileCap = Boolean(event.isTileCapture && !event.stateFlipped);
    queueWorldEvent(state, {
      category: 'combat',
      severity: event.type === 'entity_destroyed' || (event.type === 'occupation_changed' && !isSingleTileCap) || event.type === 'retreat' || event.type === 'strategic_impact' ? 'important' : 'notice',
      factionIds: [event.factionId].filter(Boolean),
      territoryIds: [event.territoryId].filter(Boolean),
      tileId: event.tileId ?? null,
      watchPriority: event.type === 'occupation_changed' ? (isSingleTileCap ? 74 : 86) : event.type === 'retreat' ? 82 : isStrategicEvent ? 80 : 72,
      cameraHint: buildCameraHint(state, [event.territoryId].filter(Boolean)),
      dedupeKey: isSingleTileCap ? `tile_cap:${event.territoryId}:${event.factionId}` : `combat:${event.id}`,
      title: isSingleTileCap
        ? '前线微地块易手'
        : (event.collapsed ? '防线崩塌！突破占领' : resolveCombatWorldEventTitle(event.type)),
      summary: event.message,
      details: {
        missionId: event.missionId,
        combatEventType: event.type,
        tileId: event.tileId ?? null,
        isTileCapture: Boolean(event.isTileCapture),
        targetEntityId: event.targetEntityId ?? null,
        damage: event.damage ?? null,
        progress: event.progress ?? null,
        retreatedEntityIds: event.retreatedEntityIds ?? [],
        battleReport: mission?.metadata?.battleReport ?? null,
      },
    });
  });
}

function syncLegacyStateFlipsToTacticalTiles(state) {
  if (!hasTacticalTileMap(state)) return;
  const regionsById = state.campaignMap.regionsById || {};
  const occByTid = state.totalWarSandbox?.occupation?.byTerritoryId || {};
  const tt = state.tacticalTiles;
  let workingTt = null;

  for (const sid in regionsById) {
    if (!Object.hasOwn(regionsById, sid)) continue;
    const reg = regionsById[sid];
    const t = state.territories?.[sid];
    const occ = occByTid[sid];
    if (!reg?.tileIds?.length || !t || t.partitionByFactionId || occ?.contested || occ?.status === 'partitioned') continue;
    const hasTileCombat = reg.tileIds.some((tid) => Boolean(tt.combatByTileId?.[tid]));
    if (hasTileCombat) continue;
    const targetOwner = t.owner ?? null;
    const hubId = reg.hubTileId || reg.tileIds[0];
    if ((tt.ownerByTileId[hubId] ?? null) === targetOwner) continue;

    if (!workingTt) workingTt = cloneTacticalTilesForMutation(tt);
    reg.tileIds.forEach((tid) => {
      workingTt.ownerByTileId[tid] = targetOwner;
    });
    if (occ && !occ.contested && (occ.controllerFactionId ?? null) !== targetOwner) {
      occByTid[sid] = createOccupationState({
        territoryId: sid,
        controllerFactionId: targetOwner,
        status: targetOwner ? OCCUPATION_STATUSES.CONTROLLED : OCCUPATION_STATUSES.NEUTRAL,
        contested: false,
        progressByFactionId: targetOwner ? { [targetOwner]: 1 } : {},
        updatedAtMs: state.simulationTimeMs ?? 0,
      });
    }
  }

  if (workingTt) {
    workingTt.revision = (Number(workingTt.revision) || 0) + 1;
    workingTt.ownerRevision = (Number(workingTt.ownerRevision) || 0) + 1;
    state.tacticalTiles = workingTt;
    ensureFormationTileAnchors(state);
  }
}

function syncLegacyMissionsToSovereigntyField(state, deltaMs, nowMs) {
  const field = state?.sovereigntyField;
  const raster = getBaseMapRaster(state?.campaignMap);
  const sandbox = state?.totalWarSandbox;
  if (!field || !raster || !sandbox?.missions?.byId) return;

  // 仅将已由旧式 ASSAULT 链路完成整区占领的领土同步至上层主权场（不干扰进行中的 5 战段攻防、守军反推或和平分治）
  const baseGrid = decodeOwnerGrid(field);
  if (!baseGrid) return;

  let working = null;
  const dirtyChunks = new Set();
  const W = field.width;
  const H = field.height;
  const regionGrid = raster.regionGrid;

  for (let rIdx = 0; rIdx < raster.regionIds.length; rIdx += 1) {
    const tid = raster.regionIds[rIdx];
    const t = state.territories?.[tid];
    const occ = sandbox.occupation?.byTerritoryId?.[tid];
    if (!t?.owner || t.partitionByFactionId || occ?.contested || occ?.status === 'partitioned') continue;
    const targetSlot = getSlotForFaction(field, t.owner);
    if (targetSlot <= 0) continue;
    const bbox = raster.regionBBoxes[rIdx];
    const reg = state.campaignMap.regionsById?.[tid];
    if (!bbox || !reg) continue;
    const hx = Math.max(0, Math.min(W - 1, Math.floor(reg.planeX * W)));
    const hy = Math.max(0, Math.min(H - 1, Math.floor(reg.planeY * H)));
    if (baseGrid[hy * W + hx] === targetSlot) continue;

    if (!working) working = new Uint8Array(baseGrid);
    for (let gy = bbox.minY; gy <= bbox.maxY; gy += 1) {
      const row = gy * W;
      for (let gx = bbox.minX; gx <= bbox.maxX; gx += 1) {
        const idx = row + gx;
        if (regionGrid[idx] === rIdx && working[idx] !== targetSlot) {
          working[idx] = targetSlot;
          dirtyChunks.add(getChunkIndexForCell(gx, gy));
        }
      }
    }
  }

  if (working && dirtyChunks.size > 0) {
    commitOwnerGridEdits(state, working, dirtyChunks);
    if (state.worldSites) {
      syncDerivedTerritoriesAndSitesFromSovereignty(state, nowMs, {
        preserveLegacyContested: true,
        preserveOccupation: true,
      });
    }
  }
}
