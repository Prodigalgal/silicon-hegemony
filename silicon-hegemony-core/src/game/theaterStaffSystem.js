/**
 * @file theaterStaffSystem.js
 * @description AI 战区参谋长 / 前线托管系统：
 *              为人类玩家提供可控的自动化前线副官（固守防线 / 稳步反推 / 装甲穿插 / 后勤优先），
 *              自动执行后方健康师前调增援、残编轮换撤退、补给车队调度与空城战机捕捉，大幅减轻大地图微操负担。
 */

import { getAdjacentTerritories, findFriendlyLandPath } from './mapUtils.js';
import { summarizeDiplomacy } from './diplomacySystem.js';
import { evaluateFormationCombatReadiness } from './formations/formationApRules.js';
import { isAirFormation, isFormationEntity, isNavalFormation } from './formations/formationCatalog.js';
import { COMMAND_INTENT_TYPES, ENTITY_STATES, MISSION_STATUSES } from './totalWarSandboxSchema.js';
import { createMissionFromCommandIntent } from './totalWarSandboxMissionSystem.js';
import { RESOURCE_TYPES } from './economyResourceCatalog.js';
import { hasTacticalTileMap } from './tactical/tacticalTileState.js';
import { createTacticalTileMission } from './tactical/tacticalTileOrders.js';
import { MISSION_TYPES } from './totalWarSandboxSchema.js';
import { ensureBattlefieldSimulation } from './battlefield/battlefieldRegistry.js';
import { executeAutonomyGoal } from './battlefield/autonomy/autonomyGoals.js';
import {
    assessFactionStrategicSituation,
} from '../ai/strategy/sandboxStrategicAi.js';
import { WORLD_SITE_KINDS } from './sovereignty/worldSiteCatalog.js';
import { PLAYER_ENDPOINT_PLAN_SCOPES } from '../ai/strategy/factionPlanOptions.js';

export const STAFF_POSTURES = Object.freeze({
    DEFEND_LINE: 'defend_line',
    BALANCED_PUSH: 'balanced_push',
    BLITZ_BREAKTHROUGH: 'blitz_breakthrough',
    LOGISTICS_FIRST: 'logistics_first',
});

const STAFF_TICK_INTERVAL_MS = 5000;
const ACTIVE_MISSION_STATUSES = new Set([MISSION_STATUSES.QUEUED, MISSION_STATUSES.PREPARING, MISSION_STATUSES.RUNNING, MISSION_STATUSES.PAUSED]);

export function normalizeStaffPosture(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    return Object.values(STAFF_POSTURES).includes(clean) ? clean : STAFF_POSTURES.DEFEND_LINE;
}

export function ensureTheaterStaffRoot(state) {
    if (!state || Object.isFrozen(state)) return {};
    if (!state.theaterStaffByFactionId || Object.isFrozen(state.theaterStaffByFactionId)) {
        state.theaterStaffByFactionId = state.theaterStaffByFactionId ? { ...state.theaterStaffByFactionId } : {};
    }
    return state.theaterStaffByFactionId;
}

export function configureTheaterStaff(state, factionId, {
    enabled = false,
    posture = STAFF_POSTURES.DEFEND_LINE,
    directive = '',
    managedTerritoryIds = null,
    endpointPlanScopes,
    nowMs = null,
} = {}) {
    if (!state?.factions?.[factionId]) {
        return { ok: false, error: '无效势力，无法配置战区参谋长。' };
    }
    const root = ensureTheaterStaffRoot(state);
    const prev = root[factionId] || {};
    const previousScopes = Array.isArray(prev.endpointPlanScopes) ? prev.endpointPlanScopes : [];
    const scopes = Array.isArray(endpointPlanScopes)
        ? PLAYER_ENDPOINT_PLAN_SCOPES.filter((scope) => endpointPlanScopes.includes(scope))
        : previousScopes;
    const scopeChanged = scopes.length !== previousScopes.length
        || scopes.some((scope) => !previousScopes.includes(scope));
    const timeMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state.simulationTimeMs) || 0);
    const nextConfig = {
        enabled: Boolean(enabled),
        posture: normalizeStaffPosture(posture ?? prev.posture),
        directive: typeof directive === 'string' ? directive.trim().slice(0, 160) : (prev.directive || ''),
        managedTerritoryIds: Array.isArray(managedTerritoryIds)
            ? [...new Set(managedTerritoryIds.filter(Boolean))]
            : (Array.isArray(prev.managedTerritoryIds) ? [...prev.managedTerritoryIds] : []),
        endpointPlanScopes: scopes.slice(),
        endpointGrantRevision: (prev.endpointGrantRevision ?? 0) + Number(scopeChanged),
        ...(prev.appliedFactionPlans ? { appliedFactionPlans: prev.appliedFactionPlans } : {}),
        lastActedAtMs: prev.lastActedAtMs ?? 0,
        updatedAtMs: timeMs,
        recentActions: Array.isArray(prev.recentActions) ? [...prev.recentActions] : [],
    };
    root[factionId] = nextConfig;
    return { ok: true, config: nextConfig };
}

function getLandNeighbors(state, tid) {
    const adj = state?.campaignMap?.adjacencyById;
    return adj ? (adj[tid] || []) : getAdjacentTerritories(tid);
}

function recordStaffAction(config, nowMs, text) {
    const day = Math.max(1, Math.floor(nowMs / 60000) + 1);
    const next = [{ atMs: nowMs, day, text }, ...(config.recentActions || [])].slice(0, 12);
    config.recentActions = next;
}

function processPixelSandboxTheaterStaffForFaction(state, bfSim, factionId, cfg, timeMs) {
    const summary = bfSim.buildSummarySnapshot();
    const preferredBuildKinds = cfg.posture === STAFF_POSTURES.LOGISTICS_FIRST
        ? [WORLD_SITE_KINDS.AMMO_DEPOT, WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, WORLD_SITE_KINDS.GRANARY, WORLD_SITE_KINDS.FUEL_DEPOT]
        : (cfg.posture === STAFF_POSTURES.DEFEND_LINE
            ? [WORLD_SITE_KINDS.FORTIFICATION, WORLD_SITE_KINDS.AMMO_DEPOT, WORLD_SITE_KINDS.BARRACKS]
            : null);
    const allowOffense = cfg.posture === STAFF_POSTURES.BALANCED_PUSH || cfg.posture === STAFF_POSTURES.BLITZ_BREAKTHROUGH;
    const sit = assessFactionStrategicSituation(state, factionId, summary, bfSim, {
        includeDirectives: true, includeOffensiveDirectives: allowOffense,
        includeCitySpot: false, includeConstruction: true, preferredBuildKinds,
    });
    if (!sit) return 0;
    const managed = cfg.managedTerritoryIds?.length ? new Set(cfg.managedTerritoryIds) : null;
    let issued = 0;
    for (const directive of sit.recommendedDirectives) {
        if (issued >= 2) break;
        if (managed && !managed.has(directive.territoryId)) continue;
        const result = executeAutonomyGoal(bfSim, state, factionId, directive, { actor: 'staff' });
        if (!result.ok) continue;
        issued++;
        recordStaffAction(cfg, timeMs, `参谋目标 ${result.goalId}：${directive.reason || directive.kind}`);
    }
    if (issued) state.battlefieldSummary = bfSim.buildSummarySnapshot();
    return issued;
}

export function processTheaterStaffTick(state, nowMs = null) {
    const root = state?.theaterStaffByFactionId;
    if (!root || typeof root !== 'object') return 0;
    const timeMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state?.simulationTimeMs) || 0);
    const sandbox = state?.totalWarSandbox;
    const bfSim = state?.pixelSandboxEnabled ? ensureBattlefieldSimulation(state) : null;
    if (!sandbox?.entities?.byId && !bfSim) return 0;

    let totalIssued = 0;

    Object.entries(root).forEach(([factionId, rawCfg]) => {
        if (!rawCfg?.enabled) return;
        const faction = state.factions?.[factionId];
        if (!faction || faction.isDefeated) return;
        if (timeMs - (rawCfg.lastActedAtMs || 0) < STAFF_TICK_INTERVAL_MS) return;

        const cfg = Object.isFrozen(rawCfg) ? { ...rawCfg, recentActions: [...(rawCfg.recentActions || [])] } : rawCfg;
        root[factionId] = cfg;

        // 动态像素沙盒模式下优先执行连续战场参谋长副官（无需依赖旧六角格编队 AP！）
        if (state.pixelSandboxEnabled) {
            if (!bfSim || bfSim.isRemoteReplica) return;
            cfg.lastActedAtMs = timeMs;
            totalIssued += processPixelSandboxTheaterStaffForFaction(state, bfSim, factionId, cfg, timeMs);
            return;
        }

        if ((faction.actionPoints ?? 0) < 2) return; // 始终为玩家保留至少 1 点应急 AP
        cfg.lastActedAtMs = timeMs;

        const managedSet = Array.isArray(cfg.managedTerritoryIds) && cfg.managedTerritoryIds.length > 0
            ? new Set(cfg.managedTerritoryIds)
            : null;
        const ownedTerritories = Object.values(state.territories || {}).filter((t) => (
            t && t.owner === factionId && (!managedSet || managedSet.has(t.id))
        ));
        if (ownedTerritories.length === 0) return;

        const atWarSet = new Set(summarizeDiplomacy(state, factionId)?.atWarWith ?? []);
        const activeMissions = Object.values(sandbox.missions?.byId || {}).filter((m) => (
            m && m.factionId === factionId && ACTIVE_MISSION_STATUSES.has(m.status)
        ));
        if (activeMissions.length >= 4) return;

        const frontlineTerritories = [];
        const rearTerritories = [];
        ownedTerritories.forEach((t) => {
            const nbs = getLandNeighbors(state, t.id);
            const bordersHostile = nbs.some((nbId) => {
                const nb = state.territories?.[nbId];
                return nb && nb.owner !== factionId && (atWarSet.size === 0 || (nb.owner && atWarSet.has(nb.owner)));
            });
            const bordersAnyForeign = nbs.some((nbId) => {
                const nb = state.territories?.[nbId];
                return nb && nb.owner !== factionId;
            });
            if (bordersHostile || bordersAnyForeign) {
                frontlineTerritories.push({ territory: t, bordersHostile });
            } else {
                rearTerritories.push(t);
            }
        });

        const getIdleGroundFormations = (tid) => (sandbox.entities.byTerritoryId?.[tid] || [])
            .map((eid) => sandbox.entities.byId?.[eid])
            .filter((e) => (
                e
                && e.factionId === factionId
                && e.state === ENTITY_STATES.IDLE
                && !e.missionId
                && isFormationEntity(e)
                && !isAirFormation(e)
                && !isNavalFormation(e)
            ))
            .map((e) => ({ entity: e, readiness: evaluateFormationCombatReadiness(e) }));

        let actionsThisTick = 0;
        const maxActionsPerTick = 2;

        // 1. 残编轮换撤休：前线血量 < 22% 的残编自动后撤至安全后方休整
        if (rearTerritories.length > 0 && actionsThisTick < maxActionsPerTick) {
            for (const { territory: frontT } of frontlineTerritories) {
                if (actionsThisTick >= maxActionsPerTick) break;
                const shattered = getIdleGroundFormations(frontT.id).find((item) => item.readiness.isShattered && item.readiness.canMove);
                if (!shattered) continue;
                const safeRear = rearTerritories.find((r) => Boolean(findFriendlyLandPath(
                    frontT.id,
                    r.id,
                    factionId,
                    state.territories,
                    state.campaignMap?.adjacencyById || null,
                    { campaignMap: state.campaignMap },
                )));
                if (!safeRear) continue;
                let res = hasTacticalTileMap(state)
                    ? createTacticalTileMission(state, {
                        factionId,
                        entityIds: [shattered.entity.id],
                        targetStateId: safeRear.id,
                        missionType: MISSION_TYPES.MOVE_TO_TILE,
                        createdBy: 'theater_staff',
                        reason: `参谋长轮换残编撤往 ${safeRear.name || safeRear.id} 休整`,
                        nowMs: timeMs,
                    })
                    : null;
                if (!res?.ok) {
                    res = createMissionFromCommandIntent(state, {
                        type: COMMAND_INTENT_TYPES.MOVE,
                        factionId,
                        sourceTerritories: [frontT.id],
                        targetTerritory: safeRear.id,
                        entityPolicy: { count: 1, entityIds: [shattered.entity.id] },
                        reason: `参谋长轮换残编撤往 ${safeRear.name || safeRear.id} 休整`,
                    }, { nowMs: timeMs, createdBy: 'theater_staff' });
                }
                if (res.ok) {
                    actionsThisTick += 1;
                    totalIssued += 1;
                    recordStaffAction(cfg, timeMs, `残编轮换：${shattered.entity.metadata?.formationName || shattered.entity.id} 由 ${frontT.name || frontT.id} 撤回 ${safeRear.name || safeRear.id}`);
                }
            }
        }

        // 2. 后方健康主力前调填线：优先增援正在交战或兵力最薄弱的前线边界省
        if (frontlineTerritories.length > 0 && rearTerritories.length > 0 && actionsThisTick < maxActionsPerTick) {
            const rankedFronts = [...frontlineTerritories]
                .map((item) => {
                    const defendersCount = getIdleGroundFormations(item.territory.id).length;
                    const contested = Boolean(sandbox.occupation?.byTerritoryId?.[item.territory.id]?.contested);
                    return { ...item, defendersCount, contested };
                })
                .sort((a, b) => (
                    Number(b.contested) - Number(a.contested)
                    || Number(b.bordersHostile) - Number(a.bordersHostile)
                    || a.defendersCount - b.defendersCount
                ));
            const needyFront = rankedFronts[0];
            if (needyFront && needyFront.defendersCount < 2) {
                for (const rearT of rearTerritories) {
                    if (actionsThisTick >= maxActionsPerTick) break;
                    const healthy = getIdleGroundFormations(rearT.id).find((item) => (
                        !item.readiness.isShattered && item.readiness.hpRatio >= 0.65 && item.readiness.canMove
                    ));
                    if (!healthy) continue;
                    const route = findFriendlyLandPath(
                        rearT.id,
                        needyFront.territory.id,
                        factionId,
                        state.territories,
                        state.campaignMap?.adjacencyById || null,
                        { campaignMap: state.campaignMap },
                    );
                    if (!route) continue;
                    let res = hasTacticalTileMap(state)
                        ? createTacticalTileMission(state, {
                            factionId,
                            entityIds: [healthy.entity.id],
                            targetStateId: needyFront.territory.id,
                            missionType: MISSION_TYPES.MOVE_TO_TILE,
                            createdBy: 'theater_staff',
                            reason: `参谋长调遣预备队增援前线 ${needyFront.territory.name || needyFront.territory.id}`,
                            nowMs: timeMs,
                        })
                        : null;
                    if (!res?.ok) {
                        res = createMissionFromCommandIntent(state, {
                            type: COMMAND_INTENT_TYPES.MOVE,
                            factionId,
                            sourceTerritories: [rearT.id],
                            targetTerritory: needyFront.territory.id,
                            entityPolicy: { count: 1, entityIds: [healthy.entity.id] },
                            reason: `参谋长调遣预备队增援前线 ${needyFront.territory.name || needyFront.territory.id}`,
                        }, { nowMs: timeMs, createdBy: 'theater_staff' });
                    }
                    if (res.ok) {
                        actionsThisTick += 1;
                        totalIssued += 1;
                        recordStaffAction(cfg, timeMs, `前线增援：${healthy.entity.metadata?.formationName || healthy.entity.id} 由 ${rearT.name || rearT.id} 驰援 ${needyFront.territory.name || needyFront.territory.id}`);
                        break;
                    }
                }
            }
        }

        // 3. 后勤优先或断补救急：自动向缺补给前线派遣补给车队
        if (actionsThisTick < maxActionsPerTick) {
            const starvedFront = ownedTerritories.find((t) => t.has_supply_shortage || (t.supply_shortage_severity ?? 0) > 0.25);
            if (starvedFront) {
                const stockedSource = ownedTerritories.find((t) => (
                    t.id !== starvedFront.id
                    && !t.has_supply_shortage
                    && Boolean(findFriendlyLandPath(t.id, starvedFront.id, factionId, state.territories, state.campaignMap?.adjacencyById || null))
                ));
                if (stockedSource) {
                    const res = createMissionFromCommandIntent(state, {
                        type: COMMAND_INTENT_TYPES.SUPPLY,
                        factionId,
                        sourceTerritories: [stockedSource.id],
                        targetTerritory: starvedFront.id,
                        resourceType: RESOURCE_TYPES.AMMUNITION,
                        amount: 40,
                        reason: `参谋长紧急调拨补给至 ${starvedFront.name || starvedFront.id}`,
                    }, { nowMs: timeMs, createdBy: 'theater_staff' });
                    if (res.ok) {
                        actionsThisTick += 1;
                        totalIssued += 1;
                        recordStaffAction(cfg, timeMs, `应急补给：由 ${stockedSource.name || stockedSource.id} 发往 ${starvedFront.name || starvedFront.id}`);
                    }
                }
            }
        }

        // 4. 进攻/穿插姿态下捕捉无人把守的敌方或中立战机
        if (
            (cfg.posture === STAFF_POSTURES.BALANCED_PUSH || cfg.posture === STAFF_POSTURES.BLITZ_BREAKTHROUGH)
            && actionsThisTick < maxActionsPerTick
        ) {
            const minReserveToAttack = cfg.posture === STAFF_POSTURES.BLITZ_BREAKTHROUGH ? 1 : 2;
            for (const { territory: frontT } of frontlineTerritories) {
                if (actionsThisTick >= maxActionsPerTick) break;
                const readyAttackers = getIdleGroundFormations(frontT.id).filter((item) => (
                    !item.readiness.isShattered && item.readiness.hpRatio >= 0.70 && item.readiness.canAssault
                ));
                if (readyAttackers.length < minReserveToAttack) continue;
                const nbs = getLandNeighbors(state, frontT.id);
                const weakTargetId = nbs.find((nbId) => {
                    const nb = state.territories?.[nbId];
                    if (!nb || nb.owner === factionId) return false;
                    // 只主动进攻已交战敌军或中立地块，绝不擅自帮玩家向和平友邦宣战！
                    if (nb.owner && !atWarSet.has(nb.owner)) return false;
                    const enemyCount = (sandbox.entities.byTerritoryId?.[nbId] || [])
                        .map((eid) => sandbox.entities.byId?.[eid])
                        .filter((e) => e && e.factionId !== factionId && e.state !== ENTITY_STATES.DEAD && !isAirFormation(e) && !isNavalFormation(e) && (e.category === 'unit' || e.category === 'vehicle'))
                        .length;
                    return enemyCount === 0 || (cfg.posture === STAFF_POSTURES.BLITZ_BREAKTHROUGH && enemyCount < readyAttackers.length);
                });
                if (!weakTargetId) continue;
                const spearhead = readyAttackers[0];
                const targetName = state.territories?.[weakTargetId]?.name || weakTargetId;
                const res = createMissionFromCommandIntent(state, {
                    type: COMMAND_INTENT_TYPES.ASSAULT,
                    factionId,
                    sourceTerritories: [frontT.id],
                    targetTerritory: weakTargetId,
                    entityPolicy: { count: 1, entityIds: [spearhead.entity.id] },
                    reason: `参谋长(${cfg.posture})捕捉薄弱缺口突击 ${targetName}`,
                }, { nowMs: timeMs, createdBy: 'theater_staff' });
                if (res.ok) {
                    actionsThisTick += 1;
                    totalIssued += 1;
                    recordStaffAction(cfg, timeMs, `战机穿插：${spearhead.entity.metadata?.formationName || spearhead.entity.id} 突袭 ${targetName}`);
                }
            }
        }
    });

    return totalIssued;
}
