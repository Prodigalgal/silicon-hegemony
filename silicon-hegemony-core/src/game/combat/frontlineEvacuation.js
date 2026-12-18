/**
 * @file frontlineEvacuation.js
 * @description 占领后的强制撤离、包抄断路全歼、过时任务清理、将领撤离与首都重定位模块。
 */

import { appendFrontCombatEvent, findFriendlyEscapeTerritory } from './frontlineAttrition.js';
import {
    FIELD_SUPPLY_MAX,
    computeFactionSupplyNetworkSnapshot,
} from '../supplyLineRules.js';
import { FORMATION_SHATTERED_HP_RATIO, syncTerritoryArmyFromLiveFormations } from '../formations/formationApRules.js';
import {
    COMBAT_EVENT_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    indexMissions,
    indexWorldEntities,
} from '../totalWarSandboxSchema.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { applyCappedDiplomaticTension, areFactionsAllied, hasTerritoryControlShare, isAtWar } from '../diplomacySystem.js';
import { moveAssignedEntitiesToTarget, releaseMissionEntities } from '../missions/missionMovement.js';
import { isAssaultMissionType } from '../missions/airNavalMission.js';
import { queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';
import { recordChronicleFormationLoss } from '../matchChronicleAnalytics.js';

export function reassignCapitalIfLost(state, prevOwnerFactionId) {
    if (!prevOwnerFactionId || !state?.territories) return null;
    const owned = Object.values(state.territories).filter((t) => t && t.owner === prevOwnerFactionId);
    if (owned.length === 0) return null;
    if (owned.some((t) => Boolean(t.is_capital))) return null;

    const sorted = [...owned].sort((a, b) => (
        (Number(b.hubTier) || 0) - (Number(a.hubTier) || 0)
        || (Number(b.population) || 0) - (Number(a.population) || 0)
        || (Number(b.factories) || 0) - (Number(a.factories) || 0)
        || String(a.id).localeCompare(String(b.id))
    ));
    const newCapital = sorted[0];
    if (!newCapital || Object.isFrozen(newCapital)) return null;
    newCapital.is_capital = true;
    return newCapital.id;
}

/**
 * 领地易手或首都转移后立即重算涉及势力的补给线连通性，防止新占领区沿用前任孤立口袋的 `is_supplied: false` 过期状态。
 */
export function refreshFactionSupplyLines(state, factionIds = []) {
    if (!state?.territories) return;
    const targets = [...new Set((factionIds || []).filter(Boolean))];
    if (targets.length === 0) return;

    const allTerritories = Object.values(state.territories);
    const nowMs = Number(state?.simulationTimeMs) || 0;

    targets.forEach((fid) => {
        const snapshot = computeFactionSupplyNetworkSnapshot(state, fid, nowMs);
        allTerritories.forEach((t) => {
            if (!t || !hasTerritoryControlShare(t, fid) || Object.isFrozen(t)) return;
            const lineConnected = Boolean(t.is_capital || snapshot.allConnectedIds.has(t.id));
            const prevSupplied = t.is_supplied;
            t.supply_line_connected = lineConnected;
            if (lineConnected) {
                t.supply_source = (t.is_capital || snapshot.landConnectedIds.has(t.id)) ? 'land' : 'sea';
                t.field_supply = FIELD_SUPPLY_MAX;
                t.is_supplied = true;
                if ((Number(t.supply_load_ratio) || 0) >= 1.9) {
                    t.supply_load_ratio = 0.85;
                }
                if (prevSupplied === false) {
                    t.has_supply_shortage = false;
                    t.supply_shortage_severity = 0;
                }
                if ((Number(t.supply) || 0) <= 0) {
                    t.supply = Math.max(50, Number(t.supply_capacity) || 100);
                }
            } else {
                const curField = (prevSupplied === false && t.supply_source !== 'field')
                    ? 0
                    : (Number.isFinite(Number(t.field_supply))
                        ? Math.max(0, Math.min(FIELD_SUPPLY_MAX, Number(t.field_supply)))
                        : FIELD_SUPPLY_MAX);
                t.field_supply = curField;
                const effectiveSupplied = curField > 0;
                t.is_supplied = effectiveSupplied;
                t.supply_source = effectiveSupplied ? 'field' : 'none';
                if (effectiveSupplied && (Number(t.supply_load_ratio) || 0) >= 1.9) {
                    t.supply_load_ratio = 0.85;
                    t.has_supply_shortage = false;
                    t.supply_shortage_severity = 0;
                    t.supply = Math.max(40, Math.round(curField));
                }
            }
        });
    });
}

function evacuateCapturedTerritoryGeneral(state, territory, prevOwnerFactionId, newOwnerFactionId, escapeTerritory) {
    if (!territory?.generalId) return;
    const generalId = territory.generalId;
    const ownerId = prevOwnerFactionId || Object.keys(state?.factions || {}).find(
        (fid) => fid !== newOwnerFactionId && (state.factions[fid]?.generals || []).some((g) => g?.id === generalId),
    );
    territory.generalId = null;
    if (!ownerId || ownerId === newOwnerFactionId) return;
    const faction = state?.factions?.[ownerId];
    const general = faction?.generals?.find((g) => g?.id === generalId);
    if (!general) return;

    const fallbackCapital = Object.values(state.territories || {})
        .filter((t) => t && t.owner === ownerId && t.id !== territory.id && !t.generalId)
        .sort((a, b) => Number(Boolean(b.is_capital)) - Number(Boolean(a.is_capital)) || (b.population || 0) - (a.population || 0))[0];
    const destination = (escapeTerritory && escapeTerritory.owner === ownerId && !escapeTerritory.generalId)
        ? escapeTerritory
        : fallbackCapital;
    if (destination && !Object.isFrozen(destination)) {
        general.location = destination.id;
        destination.generalId = general.id;
    } else {
        general.location = null;
        general.status = 'ROUTED';
    }
}

/**
 * 领地易手后强制清理/撤离所有不属于新占领方的滞留作战与机动实体，防止幽灵滞留或锁死在敌境。
 */
export function evacuateForeignUnitsAfterCapture(state, territoryId, newOwnerFactionId, mission = null, now = 0, {
    powerRatio = 1,
    prevOwnerFactionId = null,
} = {}) {
    const sandbox = state?.totalWarSandbox;
    const targetTerritory = state?.territories?.[territoryId];
    if (!sandbox?.entities?.byId || !targetTerritory) {
        return { routedIds: [], annihilatedIds: [], touchedTerritoryIds: [] };
    }

    const isBlitzOverrun = powerRatio >= 3.6;
    const routedIds = [];
    const annihilatedIds = [];
    const evacuatedSet = new Set();
    const touchedTerritoryIds = new Set([territoryId]);
    let primaryEscape = null;

    const territoryEntityIds = [...(sandbox.entities.byTerritoryId?.[territoryId] || [])];
    territoryEntityIds.forEach((entityId, idx) => {
        const cur = sandbox.entities.byId[entityId];
        if (!cur || cur.state === ENTITY_STATES.DEAD) return;
        if (cur.category === ENTITY_CATEGORIES.BUILDING || cur.metadata?.isFacilityAnchor) {
            if (cur.factionId && cur.factionId !== newOwnerFactionId) {
                // 占领后的静态民建/防空建筑划归占领方控制
                sandbox.entities.byId[entityId] = { ...cur, factionId: newOwnerFactionId };
                markPendingRenderEntityDelta(sandbox.render, entityId);
            }
            return;
        }
        if (cur.factionId === newOwnerFactionId) return;
        // 同盟国协防/联军部队：新占领方绝不驱逐己方盟友的部队，允许继续留驻协防！
        if (cur.factionId && areFactionsAllied(state, newOwnerFactionId, cur.factionId)) return;

        const escapeTerritory = findFriendlyEscapeTerritory(state, territoryId, cur.factionId);
        if (!primaryEscape && escapeTerritory) {
            primaryEscape = escapeTerritory;
        }
        const maxHp = Math.max(1, Number(cur.maxHp) || 600);
        const curHp = Math.max(0, Number(cur.hp) || 0);
        const canEscape = Boolean(escapeTerritory && cur.factionId && !isBlitzOverrun);
        const pursuitHp = Math.round(curHp * 0.75);
        const survivesPursuit = canEscape && (pursuitHp / maxHp) > 0.08;

        if (survivesPursuit) {
            let nextTileId = cur.tileId ?? null;
            let nextSpatial = cur.spatial ?? null;
            if (state.campaignMap?.tilesById && state.tacticalTiles?.ownerByTileId) {
                const escReg = state.campaignMap.regionsById?.[escapeTerritory.id];
                const ownerMap = state.tacticalTiles.ownerByTileId;
                const escTileId = (escReg?.hubTileId && ownerMap[escReg.hubTileId] === cur.factionId)
                    ? escReg.hubTileId
                    : ((escReg?.tileIds || []).find((tid) => ownerMap[tid] === cur.factionId) || escReg?.hubTileId || escReg?.tileIds?.[0] || null);
                const escTile = escTileId ? state.campaignMap.tilesById[escTileId] : null;
                if (escTile) {
                    nextTileId = escTile.id;
                    nextSpatial = {
                        planeX: escTile.planeX,
                        planeY: escTile.planeY,
                        headingX: cur.spatial?.headingX ?? 1,
                        headingY: cur.spatial?.headingY ?? 0,
                    };
                }
            }
            sandbox.entities.byId[entityId] = {
                ...cur,
                territoryId: escapeTerritory.id,
                ...(nextTileId ? { tileId: nextTileId } : {}),
                ...(nextSpatial ? { spatial: nextSpatial } : {}),
                hp: pursuitHp,
                state: ENTITY_STATES.IDLE,
                missionId: null,
                position: {
                    longitude: escapeTerritory.longitude ?? 0,
                    latitude: escapeTerritory.latitude ?? 0,
                    localX: 0.36 + (idx % 3) * 0.14,
                    localY: 0.50,
                    altitude: 0,
                },
                metadata: {
                    ...(cur.metadata || {}),
                    ap: 0,
                    shattered: (pursuitHp / maxHp) < FORMATION_SHATTERED_HP_RATIO,
                    routedFromTerritoryId: territoryId,
                    routedAtMs: now,
                },
            };
            touchedTerritoryIds.add(escapeTerritory.id);
            routedIds.push(entityId);
            evacuatedSet.add(entityId);
            appendFrontCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.FORMATION_ROUTED,
                missionId: mission?.id ?? null,
                factionId: cur.factionId,
                territoryId,
                escapeTerritoryId: escapeTerritory.id,
                targetEntityId: entityId,
                at: Date.now(),
                occurredAtMs: now,
                message: `${cur.metadata?.formationName || cur.id} 因 ${targetTerritory.name || territoryId} 失守自动撤离至 ${escapeTerritory.name || escapeTerritory.id}。`,
            });
        } else {
            const reason = !escapeTerritory ? 'encircled' : (isBlitzOverrun ? 'overrun' : 'pursuit_wiped');
            sandbox.entities.byId[entityId] = {
                ...cur,
                hp: 0,
                state: ENTITY_STATES.DEAD,
                missionId: null,
                metadata: {
                    ...(cur.metadata || {}),
                    shattered: true,
                    annihilatedReason: reason,
                    annihilatedAtMs: now,
                },
            };
            annihilatedIds.push(entityId);
            evacuatedSet.add(entityId);
            recordChronicleFormationLoss(state, {
                killerFactionId: newOwnerFactionId,
                victimFactionId: cur.factionId ?? null,
                entity: cur,
            });
            appendFrontCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.FORMATION_ANNIHILATED,
                missionId: mission?.id ?? null,
                factionId: newOwnerFactionId,
                victimFactionId: cur.factionId ?? null,
                territoryId,
                targetEntityId: entityId,
                reason,
                at: Date.now(),
                occurredAtMs: now,
                message: `${cur.metadata?.formationName || cur.id} 在 ${targetTerritory.name || territoryId} 沦陷时无路可撤被全歼！`,
            });
        }
        markPendingRenderEntityDelta(sandbox.render, entityId);
    });

    // 清理从失守地块发起的己方残余任务，防止阵亡或已撤离单位后续被“传送回失守地块”或从敌占省继续进攻
    let missionsMutated = false;
    if (sandbox.missions?.byId) {
        Object.keys(sandbox.missions.byId).forEach((mid) => {
            const m = sandbox.missions.byId[mid];
            if (!m || (m.status !== MISSION_STATUSES.QUEUED && m.status !== MISSION_STATUSES.PREPARING && m.status !== MISSION_STATUSES.RUNNING && m.status !== MISSION_STATUSES.PAUSED)) {
                return;
            }
            if (m.factionId === newOwnerFactionId) return;
            const srcIds = Array.isArray(m.sourceTerritoryIds) ? m.sourceTerritoryIds : [];
            const originatesLost = srcIds.includes(territoryId) && m.factionId !== newOwnerFactionId;
            const remainingAssigned = (m.assignedEntityIds || []).filter((eid) => !evacuatedSet.has(eid));
            const allSourcesLost = originatesLost && srcIds.every((sid) => {
                const st = state.territories?.[sid];
                return !st || (st.owner !== m.factionId && !(st.owner && areFactionsAllied(state, m.factionId, st.owner)));
            });
            if (originatesLost && (remainingAssigned.length === 0 || allSourcesLost || m.type === MISSION_TYPES.CONSTRUCT_BUILDING || (srcIds.length === 1 && srcIds[0] === territoryId))) {
                sandbox.missions.byId[mid] = {
                    ...m,
                    assignedEntityIds: [],
                    status: MISSION_STATUSES.CANCELLED,
                    failureReason: '出发领地已失守，任务自动中止。',
                };
                remainingAssigned.forEach((eid) => {
                    const remEntity = sandbox.entities.byId?.[eid];
                    if (remEntity && remEntity.state !== ENTITY_STATES.DEAD) {
                        sandbox.entities.byId[eid] = {
                            ...remEntity,
                            state: ENTITY_STATES.IDLE,
                            missionId: remEntity.missionId === mid ? null : remEntity.missionId,
                        };
                        markPendingRenderEntityDelta(sandbox.render, eid);
                    }
                });
                missionsMutated = true;
            } else if (remainingAssigned.length !== (m.assignedEntityIds || []).length) {
                sandbox.missions.byId[mid] = {
                    ...m,
                    assignedEntityIds: remainingAssigned,
                };
                missionsMutated = true;
            }
        });
    }

    evacuateCapturedTerritoryGeneral(state, targetTerritory, prevOwnerFactionId, newOwnerFactionId, primaryEscape);

    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    if (missionsMutated && sandbox.missions?.byId) {
        sandbox.missions = indexMissions(Object.values(sandbox.missions.byId));
    }
    touchedTerritoryIds.forEach((tid) => {
        if (!Object.isFrozen(state.territories?.[tid])) {
            syncTerritoryArmyFromLiveFormations(state, tid);
        }
    });

    return {
        routedIds,
        annihilatedIds,
        touchedTerritoryIds: [...touchedTerritoryIds],
    };
}

/**
 * 中立地块争夺结束后（或途中被非敌对第三方抢先占领），让未宣战竞争方的突击任务有序取消并无伤撤回原阵地，
 * 只产生温和外交摩擦（绝不自动宣战），不留在目标地块触发幽灵交战或战后惨重溃退惩罚。
 */
export function withdrawNonHostileAssaultMission(
    state,
    mission,
    territoryId,
    winnerFactionId,
    now = 0,
    { reason = '目标中立领地已被非敌对势力抢先占领，部队有序撤回原阵地', reindexMissions = true } = {},
) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox?.entities?.byId || !mission) {
        return mission;
    }

    const cancelled = {
        ...mission,
        status: MISSION_STATUSES.CANCELLED,
        failureReason: reason,
    };
    if (sandbox.missions?.byId && mission.id) {
        sandbox.missions.byId[mission.id] = cancelled;
    }
    releaseMissionEntities(sandbox, cancelled);

    const touchedTerritoryIds = new Set([territoryId].filter(Boolean));
    (mission.assignedEntityIds || []).forEach((entityId, idx) => {
        const cur = sandbox.entities.byId?.[entityId];
        if (!cur || cur.state === ENTITY_STATES.DEAD) return;

        const savedOrigin = mission.metadata?.entityOriginsById?.[entityId];
        const originId = savedOrigin?.territoryId || mission.sourceTerritoryIds?.[0] || null;
        const originTerritory = originId && state.territories?.[originId]?.owner === mission.factionId
            ? state.territories[originId]
            : findFriendlyEscapeTerritory(state, territoryId, mission.factionId);

        if (cur.territoryId) touchedTerritoryIds.add(cur.territoryId);
        if (originTerritory) {
            touchedTerritoryIds.add(originTerritory.id);
            const useSavedPos = originTerritory.id === savedOrigin?.territoryId && savedOrigin?.position;
            let nextTileId = cur.tileId ?? null;
            let nextSpatial = cur.spatial ?? null;
            if (state.campaignMap?.tilesById && state.tacticalTiles?.ownerByTileId) {
                const orgReg = state.campaignMap.regionsById?.[originTerritory.id];
                const ownerMap = state.tacticalTiles.ownerByTileId;
                const orgTileId = (orgReg?.hubTileId && ownerMap[orgReg.hubTileId] === mission.factionId)
                    ? orgReg.hubTileId
                    : ((orgReg?.tileIds || []).find((tid) => ownerMap[tid] === mission.factionId) || orgReg?.hubTileId || orgReg?.tileIds?.[0] || null);
                const orgTile = orgTileId ? state.campaignMap.tilesById[orgTileId] : null;
                if (orgTile) {
                    nextTileId = orgTile.id;
                    nextSpatial = {
                        planeX: orgTile.planeX,
                        planeY: orgTile.planeY,
                        headingX: cur.spatial?.headingX ?? 1,
                        headingY: cur.spatial?.headingY ?? 0,
                    };
                }
            }
            sandbox.entities.byId[entityId] = {
                ...cur,
                territoryId: originTerritory.id,
                ...(nextTileId ? { tileId: nextTileId } : {}),
                ...(nextSpatial ? { spatial: nextSpatial } : {}),
                state: ENTITY_STATES.IDLE,
                missionId: null,
                position: useSavedPos
                    ? { ...savedOrigin.position }
                    : {
                        longitude: originTerritory.longitude ?? 0,
                        latitude: originTerritory.latitude ?? 0,
                        localX: 0.36 + (idx % 3) * 0.14,
                        localY: 0.50,
                        altitude: 0,
                    },
            };
        } else {
            sandbox.entities.byId[entityId] = {
                ...cur,
                state: ENTITY_STATES.IDLE,
                missionId: null,
            };
        }
        markPendingRenderEntityDelta(sandbox.render, entityId);
    });

    if (winnerFactionId && mission.factionId && winnerFactionId !== mission.factionId) {
        applyCappedDiplomaticTension(state, mission.factionId, winnerFactionId, 10, {
            maxTension: 80,
            nowMs: now,
            reason: 'neutral_capture_scramble',
        });
        if (state?.realtime) {
            const loserName = state.factions?.[mission.factionId]?.name ?? mission.factionId;
            const winnerName = state.factions?.[winnerFactionId]?.name ?? winnerFactionId;
            const territoryName = state.territories?.[territoryId]?.name ?? territoryId;
            queueWorldEvent(state, {
                category: 'diplomacy',
                severity: 'info',
                factionIds: [mission.factionId, winnerFactionId],
                territoryIds: [territoryId].filter(Boolean),
                dedupeKey: `neutral_scramble_resolved:${territoryId}:${mission.factionId}`,
                watchPriority: 42,
                title: `${territoryName} 争夺落定`,
                summary: `${winnerName} 率先控制 ${territoryName}，非敌对的 ${loserName} 部队有序撤回出发地（边境摩擦上升）。`,
            });
        }
    }

    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    if (reindexMissions && sandbox.missions?.byId) {
        sandbox.missions = indexMissions(Object.values(sandbox.missions.byId));
    }
    touchedTerritoryIds.forEach((tid) => {
        if (!Object.isFrozen(state.territories?.[tid])) {
            syncTerritoryArmyFromLiveFormations(state, tid);
        }
    });

    return cancelled;
}

/**
 * 领地占领完成时调解所有仍在同时进攻该领地的竞争突击任务：
 * - 非敌对竞争方：和平取消并无伤有序撤回出发地（防呆、不宣战、不惨遭全歼）；
 * - 已处于交战关系的敌对竞争方：保留其突击任务与既有突出部进度，无缝转为进攻新领主！
 */
export function reconcileCompetingAssaultsAfterCapture(
    state,
    territoryId,
    winnerFactionId,
    now = 0,
    { prevOcc = null } = {},
) {
    const sandbox = state?.totalWarSandbox;
    const hostileProgressByFactionId = {};
    const hostileFrontSources = {};
    const hostileFrontSourcesList = {};
    const withdrawnFactionIds = [];
    const alliedCompletedFactionIds = [];
    if (!sandbox?.missions?.byId || !territoryId || !winnerFactionId) {
        return { hostileProgressByFactionId, hostileFrontSources, hostileFrontSourcesList, withdrawnFactionIds, alliedCompletedFactionIds };
    }

    const activeStatuses = new Set([
        MISSION_STATUSES.QUEUED,
        MISSION_STATUSES.PREPARING,
        MISSION_STATUSES.RUNNING,
        MISSION_STATUSES.PAUSED,
    ]);
    let touchedMissions = false;

    Object.values(sandbox.missions.byId).forEach((m) => {
        if (
            !m
            || !isAssaultMissionType(m.type)
            || !activeStatuses.has(m.status)
            || m.targetTerritoryId !== territoryId
            || !m.factionId
            || m.factionId === winnerFactionId
        ) {
            return;
        }

        // 1. 同联盟联军联合进攻胜出：盟友任务和平圆满完成、零外交摩擦，并允许盟友远征部队顺势进驻协助防卫！
        if (areFactionsAllied(state, m.factionId, winnerFactionId)) {
            moveAssignedEntitiesToTarget(sandbox, state.territories, m);
            const finishedAllyMission = {
                ...m,
                status: MISSION_STATUSES.COMPLETED,
                progress: 1,
                metadata: {
                    ...(m.metadata || {}),
                    alliedJointVictoryWith: winnerFactionId,
                },
            };
            sandbox.missions.byId[m.id] = finishedAllyMission;
            releaseMissionEntities(sandbox, finishedAllyMission);
            alliedCompletedFactionIds.push(m.factionId);
            touchedMissions = true;
            return;
        }

        // 2. 敌对阵营围殴竞争：保留敌对第三方的突击任务与多向突出部，无缝转为对新占领方的省内激战！
        if (isAtWar(state, m.factionId, winnerFactionId)) {
            const prevRatio = Number(prevOcc?.progressByFactionId?.[m.factionId]);
            hostileProgressByFactionId[m.factionId] = Math.max(
                0.04,
                Math.min(0.95, Number.isFinite(prevRatio) && prevRatio > 0 ? prevRatio : 0.06),
            );
            const srcList = [
                ...(Array.isArray(prevOcc?.frontSourcesByFactionId?.[m.factionId]) ? prevOcc.frontSourcesByFactionId[m.factionId] : []),
                ...(Array.isArray(m.sourceTerritoryIds) ? m.sourceTerritoryIds : []),
            ].filter(Boolean);
            const src = prevOcc?.frontSourceByFactionId?.[m.factionId] || srcList[0] || null;
            if (src) {
                hostileFrontSources[m.factionId] = src;
            }
            if (srcList.length > 0) {
                hostileFrontSourcesList[m.factionId] = [...new Set(srcList)];
            }
            return;
        }

        // 3. 非敌对非同盟第三方：和平撤回出发地，记录温和边境摩擦
        withdrawNonHostileAssaultMission(state, m, territoryId, winnerFactionId, now, {
            reindexMissions: false,
        });
        withdrawnFactionIds.push(m.factionId);
        touchedMissions = true;
    });

    if (touchedMissions && sandbox.missions?.byId) {
        sandbox.missions = indexMissions(Object.values(sandbox.missions.byId));
    }

    return {
        hostileProgressByFactionId,
        hostileFrontSources,
        hostileFrontSourcesList,
        withdrawnFactionIds,
        alliedCompletedFactionIds,
    };
}
