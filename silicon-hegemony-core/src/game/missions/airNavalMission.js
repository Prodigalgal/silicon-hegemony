/**
 * @file airNavalMission.js
 * @description 空军出击（制空/近距支援/战略轰炸）、海军行动（制海/岸炮支援/海上封锁）与跨海两栖修正引擎。
 */

import {
    AIR_MISSION_MODES,
    ensureTheaterControlRoot,
    getActiveTheaterAirControl,
    NAVAL_MISSION_MODES,
    normalizeAirMissionMode,
    normalizeNavalMissionMode,
    supportsAirMission,
    supportsNavalMission,
    THEATER_CONTROL_DURATION_MS,
} from './airNaval/theaterControl.js';
import { FORMATION_BRANCHES, getFormationProfile, isAirFormation, isGroundCombatFormation, isNavalFormation } from '../formations/formationCatalog.js';
import { COMBAT_EVENT_TYPES, ENTITY_STATES, indexWorldEntities, MISSION_STATUSES } from '../totalWarSandboxSchema.js';
import {
    buildTerritoryFacilitiesSnapshot,
    syncSettlementIndustryFromFacilities,
    syncTerritoryFieldsFromFacilities,
} from '../formations/territoryFacilities.js';
import { FORMATION_SHATTERED_HP_RATIO, syncTerritoryArmyFromLiveFormations } from '../formations/formationApRules.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { releaseMissionEntities } from './missionMovement.js';
import { escalateHostilitiesToWar } from '../diplomacySystem.js';
import {
    CHRONICLE_CATEGORIES,
    incrementFactionChronicleStat,
    recordChronicleFormationLoss,
    recordChronicleMilestone,
} from '../matchChronicleAnalytics.js';
import { damageTacticalTileInfrastructure, hasTacticalTileMap } from '../tactical/tacticalTileState.js';
import { appendCombatEvent, appendMissionEvent } from './missionState.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../broadcastBubbles.js';
import { buildMissionBattleReport, mergeMissionBattleReport } from './missionBattleReport.js';
import { isTerritoryCoastal } from './airNaval/seaRouteGeometry.js';

export { AIR_MISSION_MODES, NAVAL_MISSION_MODES, THEATER_CONTROL_DURATION_MS, AIR_BASE_RANGE_PLANE, NAVAL_BASE_RANGE_PLANE, AMPHIBIOUS_RANGE_PLANE, isAssaultMissionType, normalizeAirMissionMode, normalizeNavalMissionMode, ensureTheaterControlRoot, isWithinAirRange, supportsAirMission, supportsNavalMission, isWithinRawNavalDistance, isWithinNavalRange, isWithinRawAmphibiousDistance, isWithinAmphibiousRange, territoryHasNavalBaseOrFleet, getActiveTheaterAirControl, getActiveTheaterSeaControl, resolveTheaterAirNavalCombatModifiers } from './airNaval/theaterControl.js';
export { pickPreferredSeaRouteBend, isTerritoryCoastal, hasClearSeaRoute, computeTerritoryPlaneDistance } from './airNaval/seaRouteGeometry.js';

function inferAirMissionMode(state, mission, squadrons = []) {
    const requested = normalizeAirMissionMode(mission?.metadata?.airMission);
    const targetTerritory = state?.territories?.[mission?.targetTerritoryId];
    if (requested) {
        if (requested === AIR_MISSION_MODES.STRATEGIC_BOMBING && targetTerritory?.owner === mission?.factionId) {
            return AIR_MISSION_MODES.AIR_SUPERIORITY;
        }
        return requested;
    }
    if (squadrons.some((unit) => getFormationProfile(unit.metadata?.formationBranch || unit.type).id === FORMATION_BRANCHES.HELICOPTER_WING)) {
        return AIR_MISSION_MODES.CAS;
    }
    const hasStrikeWing = squadrons.some((s) => s?.metadata?.formationBranch === FORMATION_BRANCHES.STRIKE_WING);
    const occ = state?.totalWarSandbox?.occupation?.byTerritoryId?.[mission?.targetTerritoryId];
    if (occ?.contested && targetTerritory?.owner !== mission?.factionId) {
        return hasStrikeWing ? AIR_MISSION_MODES.CAS : AIR_MISSION_MODES.AIR_SUPERIORITY;
    }
    if (hasStrikeWing && targetTerritory?.owner && targetTerritory.owner !== mission?.factionId) {
        const hasIndustry = (Number(targetTerritory.factories) || 0) + (Number(targetTerritory.supply_depots) || 0) > 0;
        return hasIndustry ? AIR_MISSION_MODES.STRATEGIC_BOMBING : AIR_MISSION_MODES.CAS;
    }
    return AIR_MISSION_MODES.AIR_SUPERIORITY;
}

function isFighter(branch) {
    return branch === FORMATION_BRANCHES.FIGHTER_WING || branch === FORMATION_BRANCHES.CARRIER_FIGHTER;
}

function collectNearbyEnemyInterceptors(state, attackerFactionId, targetTerritoryId) {
    const sandbox = state?.totalWarSandbox;
    const targetOwner = state?.territories?.[targetTerritoryId]?.owner ?? null;
    if (!sandbox?.entities?.byId || !targetTerritoryId) return [];

    const adjacent = state?.campaignMap?.adjacencyById?.[targetTerritoryId] || [];
    const zoneIds = new Set([targetTerritoryId, ...adjacent]);
    const squadrons = [];

    zoneIds.forEach((tid) => {
        const t = state.territories?.[tid];
        if (!t || t.owner === attackerFactionId) return;
        const isDirectOwner = tid === targetTerritoryId || (targetOwner && t.owner === targetOwner);
        if (!isDirectOwner) return;
        (sandbox.entities.byTerritoryId?.[tid] || []).forEach((eid) => {
            const e = sandbox.entities.byId?.[eid];
            if (!e || e.state === ENTITY_STATES.DEAD || (e.hp ?? 0) <= 0) return;
            if (e.factionId === attackerFactionId) return;
            if (isAirFormation(e) && isFighter(e.metadata?.formationBranch) && !e.spatial?.carrierId) {
                squadrons.push(e);
            }
        });
    });
    return squadrons;
}

export function computeTerritoryAirDefensePower(state, attackerFactionId, territoryId) {
    const territory = state?.territories?.[territoryId];
    const sandbox = state?.totalWarSandbox;
    if (!territory || territory.owner === attackerFactionId) {
        return { samPower: 0, samSites: 0 };
    }
    const facilities = buildTerritoryFacilitiesSnapshot(territory);
    let samSites = Number(facilities.airDefense) || 0;
    const tileAirDefs = state?.tacticalTiles?.airDefByTileId;
    const tileOwners = state?.tacticalTiles?.ownerByTileId;
    const stateTileIds = state?.campaignMap?.regionsById?.[territoryId]?.tileIds;
    if (tileAirDefs && Array.isArray(stateTileIds) && stateTileIds.length > 0) {
        let hexSamLevels = 0;
        for (let i = 0; i < stateTileIds.length; i += 1) {
            const tid = stateTileIds[i];
            const lv = Number(tileAirDefs[tid]) || 0;
            if (lv <= 0) continue;
            const tOwner = tileOwners?.[tid] ?? territory.owner ?? null;
            if (tOwner !== attackerFactionId) {
                hexSamLevels += lv;
            }
        }
        samSites = Math.max(samSites, hexSamLevels);
    }
    const aaBrigades = (sandbox?.entities?.byTerritoryId?.[territoryId] || [])
        .map((id) => sandbox?.entities?.byId?.[id])
        .filter((e) => (
            e
            && e.factionId !== attackerFactionId
            && e.state !== ENTITY_STATES.DEAD
            && (e.hp ?? 0) > 0
            && e.metadata?.formationBranch === FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE
        ));
    const aaPower = aaBrigades.reduce((sum, e) => {
        const hpRatio = e.maxHp > 0 ? Math.max(0.25, (e.hp ?? e.maxHp) / e.maxHp) : 1;
        return sum + 36 * hpRatio;
    }, 0);
    return {
        samPower: samSites * 42 + aaPower,
        samSites: samSites + aaBrigades.length,
    };
}

function applySquadronDamage(sandbox, entity, damage, now, destroyedIds) {
    if (!entity || damage <= 0 || entity.state === ENTITY_STATES.DEAD) return { actualDamage: 0, dead: false };
    const prevHp = Math.max(0, Number(entity.hp) || 0);
    const maxHp = Math.max(1, Number(entity.maxHp) || 760);
    const nextHp = Math.max(0, Math.round(prevHp - damage));
    const dead = nextHp <= 0;
    const nextEntity = {
        ...entity,
        hp: nextHp,
        state: dead ? ENTITY_STATES.DEAD : entity.state,
        missionId: dead ? null : entity.missionId,
        metadata: {
            ...(entity.metadata || {}),
            shattered: !dead && (nextHp / maxHp) < FORMATION_SHATTERED_HP_RATIO,
            destroyedAtMs: dead ? now : entity.metadata?.destroyedAtMs,
        },
    };
    sandbox.entities.byId[entity.id] = nextEntity;
    markPendingRenderEntityDelta(sandbox.render, entity.id);
    if (dead && Array.isArray(destroyedIds)) {
        destroyedIds.push(entity.id);
    }
    return { actualDamage: Math.max(0, prevHp - nextHp), dead };
}

export function completeAirSortieMission(state, mission, now, { continueFlight = false } = {}) {
    const sandbox = state.totalWarSandbox;
    const targetTerritory = state.territories?.[mission.targetTerritoryId];
    if (!targetTerritory) {
        if (continueFlight) return { ...mission, metadata: { ...mission.metadata, airActionFailure: '目标战区不存在。' } };
        releaseMissionEntities(sandbox, mission);
        return { ...mission, status: MISSION_STATUSES.FAILED, failureReason: '目标战区不存在' };
    }

    const squadrons = mission.assignedEntityIds
        .map((id) => sandbox.entities.byId?.[id])
        .filter((e) => e && e.factionId === mission.factionId && e.state !== ENTITY_STATES.DEAD && (e.hp ?? 0) > 0
            && supportsAirMission(e, normalizeAirMissionMode(mission.metadata?.airMission)));
    if (squadrons.length === 0) {
        if (continueFlight) return { ...mission, metadata: { ...mission.metadata, airActionFailure: '无可用飞机抵达目标。' } };
        releaseMissionEntities(sandbox, mission);
        return { ...mission, status: MISSION_STATUSES.FAILED, failureReason: '无可用战机联队执行出击' };
    }

    const airMission = inferAirMissionMode(state, mission, squadrons);
    const targetOwner = targetTerritory.owner ?? null;
    if (targetOwner && targetOwner !== mission.factionId && state.factions?.[targetOwner]) {
        escalateHostilitiesToWar(state, mission.factionId, targetOwner, {
            nowMs: now,
            targetTerritoryId: targetTerritory.id,
            reason: `air_${airMission}`,
        });
    }

    const destroyedEntityIds = [];
    const enemyInterceptors = collectNearbyEnemyInterceptors(state, mission.factionId, targetTerritory.id);
    const { samPower, samSites } = computeTerritoryAirDefensePower(state, mission.factionId, targetTerritory.id);

    const branches = squadrons.map((unit) => getFormationProfile(unit.metadata?.formationBranch || unit.type).id);
    const attackerFighterCount = branches.filter(isFighter).length;
    const helicopterCount = branches.filter((branch) => branch === FORMATION_BRANCHES.HELICOPTER_WING).length;
    const attackerBomberCount = branches.length - attackerFighterCount - helicopterCount;
    const attackerAirPower = squadrons.reduce((sum, s) => {
        const profile = getFormationProfile(s.metadata?.formationBranch || s.type);
        const ratio = s.maxHp > 0 ? Math.max(0.25, (s.hp ?? s.maxHp) / s.maxHp) : 1;
        const capBonus = profile.sortiePower ?? (profile.id === FORMATION_BRANCHES.FIGHTER_WING ? 68 : 34);
        return sum + capBonus * ratio;
    }, 0);
    const enemyFighterPower = enemyInterceptors.reduce((sum, s) => {
        const ratio = s.maxHp > 0 ? Math.max(0.25, (s.hp ?? s.maxHp) / s.maxHp) : 1;
        return sum + 62 * ratio;
    }, 0);

    const isHostileAirspace = targetOwner !== mission.factionId;
    const totalDefensePressure = isHostileAirspace
        ? enemyFighterPower + samPower * (airMission === AIR_MISSION_MODES.AIR_SUPERIORITY ? 0.65 : 1.0)
        : enemyFighterPower * 0.6;

    let damageTaken = 0;
    let damageDealt = 0;
    if (totalDefensePressure > 0) {
        // 防空压力分配到每支突击中队，有战斗机护航能显著分担轰炸机拦截伤害
        const escortMitigation = attackerFighterCount > 0 ? Math.max(0.58, 1 - attackerFighterCount * 0.14) : 1.0;
        const perSqDamage = Math.min(260, (totalDefensePressure * 1.45 * escortMitigation) / squadrons.length);
        squadrons.forEach((sq) => {
            const branchMult = isFighter(sq.metadata?.formationBranch) ? 0.88 : 1.12;
            const res = applySquadronDamage(sandbox, sq, Math.round(perSqDamage * branchMult), now, destroyedEntityIds);
            damageTaken += res.actualDamage;
            if (res.dead) {
                recordChronicleFormationLoss(state, {
                    killerFactionId: targetOwner,
                    victimFactionId: sq.factionId ?? mission.factionId,
                    entity: sq,
                });
            }
        });
    }

    if (enemyInterceptors.length > 0 && attackerAirPower > 0) {
        const counterPerEnemy = Math.min(240, (attackerAirPower * 1.28) / enemyInterceptors.length);
        enemyInterceptors.forEach((enemySq) => {
            const res = applySquadronDamage(sandbox, enemySq, Math.round(counterPerEnemy), now, destroyedEntityIds);
            damageDealt += res.actualDamage;
            if (res.dead) {
                recordChronicleFormationLoss(state, {
                    killerFactionId: mission.factionId,
                    victimFactionId: enemySq.factionId ?? targetOwner,
                    entity: enemySq,
                });
            }
        });
    }

    const survivingSquadrons = squadrons
        .map((sq) => sandbox.entities.byId?.[sq.id])
        .filter((sq) => sq && sq.state !== ENTITY_STATES.DEAD && (sq.hp ?? 0) > 0);
    const interceptedHeavy = (damageTaken >= 140 && enemyInterceptors.length + samSites > 0) || survivingSquadrons.length === 0;

    let damagedFacilityKey = null;
    let blackoutTriggered = false;
    let grantedAirControl = false;
    const theaterControl = ensureTheaterControlRoot(sandbox);

    if (survivingSquadrons.length > 0) {
        const missionSucceeded = survivingSquadrons.length > 0
            && (attackerAirPower * 1.35 >= totalDefensePressure * 0.72 || enemyFighterPower === 0);

        if (airMission === AIR_MISSION_MODES.AIR_SUPERIORITY) {
            if (missionSucceeded) {
                theaterControl.airByTerritoryId[targetTerritory.id] = {
                    factionId: mission.factionId,
                    mission: AIR_MISSION_MODES.AIR_SUPERIORITY,
                    startedAtMs: now,
                    expiresAtMs: now + THEATER_CONTROL_DURATION_MS,
                    strength: Math.round(attackerAirPower),
                };
                grantedAirControl = true;
            }
        } else if (airMission === AIR_MISSION_MODES.CAS) {
            theaterControl.airByTerritoryId[targetTerritory.id] = {
                factionId: mission.factionId,
                mission: AIR_MISSION_MODES.CAS,
                startedAtMs: now,
                expiresAtMs: now + THEATER_CONTROL_DURATION_MS,
                strength: Math.round(attackerAirPower),
            };
            grantedAirControl = true;

            const targetGroundUnits = (sandbox.entities.byTerritoryId?.[targetTerritory.id] || [])
                .map((id) => sandbox.entities.byId?.[id])
                .filter((e) => e && e.factionId !== mission.factionId && isGroundCombatFormation(e) && (e.hp ?? 0) > 0);
            const strikePower = (110 + attackerBomberCount * 85 + attackerFighterCount * 35 + helicopterCount * 100)
                * Math.max(0.45, Math.min(1.4, survivingSquadrons.length / squadrons.length));
            targetGroundUnits.slice(0, 2).forEach((ground) => {
                const res = applySquadronDamage(sandbox, ground, Math.round(strikePower / Math.min(2, targetGroundUnits.length)), now, destroyedEntityIds);
                damageDealt += res.actualDamage;
            });
            const occ = sandbox.occupation?.byTerritoryId?.[targetTerritory.id];
            if (occ?.contested && targetTerritory.owner !== mission.factionId && !Object.isFrozen(occ)) {
                occ.cohesion = Number(Math.max(0.08, (occ.cohesion ?? 1) - 0.16).toFixed(3));
            }
            if (hasTacticalTileMap(state) && targetTerritory.owner !== mission.factionId) {
                damageTacticalTileInfrastructure(state, {
                    territoryId: targetTerritory.id,
                    tileId: mission.metadata?.targetTileId || null,
                    targetPriority: 'defense',
                    maxRailHits: attackerBomberCount > 0 ? 1 : 0,
                    maxBuildingHits: attackerBomberCount > 0 ? 1 : 0,
                    hitRatio: survivingSquadrons.length / Math.max(1, squadrons.length),
                    nowMs: now,
                });
            }
            if (!Object.isFrozen(targetTerritory)) {
                syncTerritoryArmyFromLiveFormations(state, targetTerritory.id);
            }
        } else if (airMission === AIR_MISSION_MODES.STRATEGIC_BOMBING && targetTerritory.owner !== mission.factionId) {
            if (hasTacticalTileMap(state)) {
                const infraHit = damageTacticalTileInfrastructure(state, {
                    territoryId: targetTerritory.id,
                    tileId: mission.metadata?.targetTileId || null,
                    targetPriority: 'logistics',
                    maxRailHits: Math.min(2, Math.max(1, attackerBomberCount + 1)),
                    maxBuildingHits: Math.min(2, Math.max(1, attackerBomberCount)),
                    hitRatio: survivingSquadrons.length / Math.max(1, squadrons.length),
                    nowMs: now,
                });
                if (infraHit.destroyedBuildings.length > 0) {
                    damagedFacilityKey = infraHit.destroyedBuildings[0].kind;
                } else if (infraHit.damagedRailTileIds.length > 0) {
                    damagedFacilityKey = 'railway';
                }
            } else {
                const facilities = buildTerritoryFacilitiesSnapshot(targetTerritory);
                const destroyPriority = ['militaryFactory', 'supplyDepot', 'airbase', 'fortification', 'serverNode', 'civilianFactory'];
                const hitKey = destroyPriority.find((k) => (facilities[k] || 0) > 0) || null;
                if (hitKey && !Object.isFrozen(targetTerritory)) {
                    facilities[hitKey] = Math.max(0, facilities[hitKey] - 1);
                    syncTerritoryFieldsFromFacilities(targetTerritory, facilities);
                    damagedFacilityKey = hitKey;
                    const sid = sandbox.settlements?.byTerritoryId?.[targetTerritory.id];
                    const settlement = sid ? sandbox.settlements?.byId?.[sid] : null;
                    if (settlement && !Object.isFrozen(settlement)) {
                        syncSettlementIndustryFromFacilities(settlement, facilities);
                    }
                }
            }
            const refreshedTarget = state.territories?.[targetTerritory.id];
            if (refreshedTarget && !Object.isFrozen(refreshedTarget)) {
                refreshedTarget.is_blackout = true;
                refreshedTarget.blackoutUntilMs = now + 20000;
                refreshedTarget.supply = Math.max(0, Math.round((refreshedTarget.supply ?? 60) * 0.72));
                blackoutTriggered = true;
            }
            const garrison = (sandbox.entities.byTerritoryId?.[targetTerritory.id] || [])
                .map((id) => sandbox.entities.byId?.[id])
                .filter((e) => e && e.factionId !== mission.factionId && isGroundCombatFormation(e) && (e.hp ?? 0) > 0);
            if (garrison[0]) {
                const res = applySquadronDamage(sandbox, garrison[0], Math.round(75 + attackerBomberCount * 55), now, destroyedEntityIds);
                damageDealt += res.actualDamage;
            }
        }
    }

    const factionName = state.factions?.[mission.factionId]?.name || mission.factionId;
    const cityName = targetTerritory.name || targetTerritory.id;
    const eventType = survivingSquadrons.length === 0 || (interceptedHeavy && !grantedAirControl && !blackoutTriggered && damageDealt === 0)
        ? COMBAT_EVENT_TYPES.AIR_INTERCEPTED
        : (airMission === AIR_MISSION_MODES.AIR_SUPERIORITY
            ? COMBAT_EVENT_TYPES.AIR_SUPERIORITY_ESTABLISHED
            : COMBAT_EVENT_TYPES.AIR_STRIKE_IMPACT);

    appendCombatEvent(sandbox, {
        type: eventType,
        missionId: mission.id,
        factionId: mission.factionId,
        sourceTerritoryId: mission.sourceTerritoryIds?.[0] ?? null,
        territoryId: targetTerritory.id,
        airMission,
        interceptorTerritoryIds: enemyInterceptors.map((e) => e.territoryId).filter(Boolean),
        damageDealt: Math.round(damageDealt),
        damageTaken: Math.round(damageTaken),
        damagedFacilityKey,
        blackoutTriggered,
        at: Date.now(),
        occurredAtMs: now,
        message: `${factionName} 空军在 ${cityName} 执行 ${airMission} 出击${damagedFacilityKey ? `（炸毁 ${damagedFacilityKey}）` : ''}。`,
    });

    if (eventType === COMBAT_EVENT_TYPES.AIR_SUPERIORITY_ESTABLISHED || eventType === COMBAT_EVENT_TYPES.AIR_STRIKE_IMPACT) {
        incrementFactionChronicleStat(state, mission.factionId, 'airSorties', 1);
        if (airMission === AIR_MISSION_MODES.STRATEGIC_BOMBING && (damagedFacilityKey || blackoutTriggered)) {
            incrementFactionChronicleStat(state, mission.factionId, 'strategicBombings', 1);
        }
        recordBroadcastBubble(state, {
            factionId: mission.factionId,
            territoryId: targetTerritory.id,
            category: BROADCAST_CATEGORIES.STRIKE,
            priority: 74,
            title: airMission === AIR_MISSION_MODES.AIR_SUPERIORITY ? '夺取制空权' : (airMission === AIR_MISSION_MODES.CAS ? '近距空中支援' : '战略大轰炸'),
            text: airMission === AIR_MISSION_MODES.AIR_SUPERIORITY
                ? `${factionName} 战机联队肃清 ${cityName} 空域，掌控战区制空权！`
                : (airMission === AIR_MISSION_MODES.CAS
                    ? `${factionName} 攻击机群低空呼啸俯冲，猛烈轰炸 ${cityName} 守军防线！`
                    : `${factionName} 战略轰炸编队空袭 ${cityName}${damagedFacilityKey ? '，摧毁敌方战略设施并致电网瘫痪！' : '，实施纵深电网瘫痪打击！'}`),
            createdAtMs: now,
        });
        if (airMission === AIR_MISSION_MODES.STRATEGIC_BOMBING && damagedFacilityKey) {
            recordChronicleMilestone(state, {
                dedupeKey: `air_bombing:${mission.factionId}:${targetTerritory.id}:${Math.floor(now / 60000)}`,
                category: CHRONICLE_CATEGORIES.STRIKE,
                severity: 'warning',
                factionId: mission.factionId,
                territoryId: targetTerritory.id,
                title: `${factionName} 空袭摧毁 ${cityName} 设施`,
                summary: `${factionName} 轰炸机编队穿透防空火力，炸毁 ${cityName} 的 ${damagedFacilityKey}。`,
                timeMs: now,
            });
        }
    }

    mergeMissionBattleReport(mission, {
        damageDealt: Math.round(damageDealt),
        damageTaken: Math.round(damageTaken),
        destroyedEntityIds,
        airMission,
        grantedAirControl,
        damagedFacilityKey,
        blackoutTriggered,
    }, now);
    if (continueFlight) {
        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
        return { ...mission, metadata: {
            ...mission.metadata,
            airActionSucceeded: Boolean(mission.metadata.airActionSucceeded || survivingSquadrons.length > 0),
            airActionFailure: survivingSquadrons.length > 0 ? null : '抵达目标的飞机被击毁。',
        } };
    }
    const nextStatus = survivingSquadrons.length > 0 ? MISSION_STATUSES.COMPLETED : MISSION_STATUSES.FAILED;
    const completed = {
        ...mission,
        status: nextStatus,
        progress: 1,
        failureReason: nextStatus === MISSION_STATUSES.FAILED ? '空军出击机群遭敌方空防全歼' : null,
    };
    completed.metadata = { ...mission.metadata, battleReport: buildMissionBattleReport(completed, now) };
    releaseMissionEntities(sandbox, completed);
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    appendMissionEvent(sandbox, {
        type: nextStatus === MISSION_STATUSES.COMPLETED ? 'mission_completed' : 'mission_failed',
        missionId: mission.id,
        factionId: mission.factionId,
        territoryIds: [targetTerritory.id, ...mission.sourceTerritoryIds].filter(Boolean),
        message: `${factionName} 空军出击任务 (${airMission}) 已${nextStatus === MISSION_STATUSES.COMPLETED ? '返航完成' : '折损失败'}。`,
        occurredAtMs: now,
    });
    return completed;
}

function navalProfile(entity) {
    return getFormationProfile(entity.metadata?.formationBranch || entity.type);
}

function resolveFleetPower(fleets, opposition, mode, fallbackPower) {
    const submergedShare = opposition.filter((fleet) => navalProfile(fleet).submerged).length / Math.max(1, opposition.length);
    return fleets.reduce((sum, fleet) => {
        const profile = navalProfile(fleet);
        const readiness = fleet.maxHp > 0 ? Math.max(0.25, (fleet.hp ?? fleet.maxHp) / fleet.maxHp) : 1;
        const blockade = mode === NAVAL_MISSION_MODES.BLOCKADE ? (profile.blockadeBonus ?? 1) : 1;
        return sum + (profile.navalPower ?? fallbackPower) * readiness * blockade * (1 + (profile.antiSubBonus ?? 0) * submergedShare);
    }, 0);
}

function resolveFleetDamageShares(fleets, opposition) {
    const antiSubBonus = opposition.reduce((best, fleet) => Math.max(best, navalProfile(fleet).antiSubBonus ?? 0), 0);
    // 潜艇无反潜对手时较难被命中，专用舰加强对潜艇的分配权重。
    const weights = fleets.map((fleet) => navalProfile(fleet).submerged ? 0.45 + antiSubBonus : 1);
    const total = Math.max(1, weights.reduce((sum, weight) => sum + weight, 0));
    return weights.map((weight) => weight / total);
}

export function completeNavalOperationMission(state, mission, now, { continueVoyage = false } = {}) {
    const sandbox = state.totalWarSandbox;
    const targetTerritory = state.territories?.[mission.targetTerritoryId];
    if (!targetTerritory || !isTerritoryCoastal(state, targetTerritory.id)) {
        releaseMissionEntities(sandbox, mission);
        return { ...mission, status: MISSION_STATUSES.FAILED, failureReason: '目标不是沿海地区，海军无法抵达' };
    }

    const navalMission = normalizeNavalMissionMode(mission.metadata?.navalMission)
        || (targetTerritory.owner && targetTerritory.owner !== mission.factionId
            ? NAVAL_MISSION_MODES.BLOCKADE
            : NAVAL_MISSION_MODES.SEA_CONTROL);
    const fleets = mission.assignedEntityIds
        .map((id) => sandbox.entities.byId?.[id])
        .filter((e) => e && e.factionId === mission.factionId && e.state !== ENTITY_STATES.DEAD && (e.hp ?? 0) > 0
            && supportsNavalMission(e, navalMission));
    if (fleets.length === 0) {
        releaseMissionEntities(sandbox, mission);
        return { ...mission, status: MISSION_STATUSES.FAILED, failureReason: '无可执行此任务的舰队' };
    }

    const targetOwner = targetTerritory.owner ?? null;
    if (targetOwner && targetOwner !== mission.factionId && state.factions?.[targetOwner]) {
        escalateHostilitiesToWar(state, mission.factionId, targetOwner, {
            nowMs: now,
            targetTerritoryId: targetTerritory.id,
            reason: `naval_${navalMission}`,
        });
    }

    const destroyedEntityIds = [];
    const enemyFleets = (sandbox.entities.byTerritoryId?.[targetTerritory.id] || [])
        .map((id) => sandbox.entities.byId?.[id])
        .filter((e) => e && e.factionId !== mission.factionId && e.state !== ENTITY_STATES.DEAD && (e.hp ?? 0) > 0 && isNavalFormation(e));

    const attackerNavalPower = resolveFleetPower(fleets, enemyFleets, navalMission, 95);
    const enemyNavalPower = resolveFleetPower(enemyFleets, fleets, NAVAL_MISSION_MODES.SEA_CONTROL, 88);

    let damageDealt = 0;
    let damageTaken = 0;

    if (enemyFleets.length > 0) {
        const enemyDamageShares = resolveFleetDamageShares(enemyFleets, fleets);
        enemyFleets.forEach((ef, index) => {
            const damage = attackerNavalPower * 1.6 * enemyDamageShares[index];
            const res = applySquadronDamage(sandbox, ef, Math.round(damage), now, destroyedEntityIds);
            damageDealt += res.actualDamage;
            if (res.dead) {
                recordChronicleFormationLoss(state, {
                    killerFactionId: mission.factionId,
                    victimFactionId: ef.factionId ?? targetOwner,
                    entity: ef,
                });
            }
        });
        const fleetDamageShares = resolveFleetDamageShares(fleets, enemyFleets);
        fleets.forEach((af, index) => {
            const damage = enemyNavalPower * 1.35 * fleetDamageShares[index];
            const res = applySquadronDamage(sandbox, af, Math.round(damage), now, destroyedEntityIds);
            damageTaken += res.actualDamage;
            if (res.dead) {
                recordChronicleFormationLoss(state, {
                    killerFactionId: targetOwner,
                    victimFactionId: af.factionId ?? mission.factionId,
                    entity: af,
                });
            }
        });
    }

    const survivingFleets = fleets
        .map((f) => sandbox.entities.byId?.[f.id])
        .filter((f) => f && f.state !== ENTITY_STATES.DEAD && (f.hp ?? 0) > 0);
    const wonSeaZone = survivingFleets.length > 0 && (enemyFleets.length === 0 || attackerNavalPower >= enemyNavalPower * 0.85);
    const theaterControl = ensureTheaterControlRoot(sandbox);

    let fortReduced = false;
    if (wonSeaZone) {
        theaterControl.seaByTerritoryId[targetTerritory.id] = {
            factionId: mission.factionId,
            mission: navalMission,
            startedAtMs: now,
            expiresAtMs: now + THEATER_CONTROL_DURATION_MS,
            strength: Math.round(attackerNavalPower),
        };

        // Physical aircraft establish air control only when their flight reaches the objective.
        const carrierSupport = state.pixelSandboxEnabled ? 0
            : survivingFleets.reduce((sum, fleet) => sum + (navalProfile(fleet).carrierAirSupport ?? 0), 0);
        if (carrierSupport > 0 && navalMission === NAVAL_MISSION_MODES.SEA_CONTROL
            && !getActiveTheaterAirControl(state, targetTerritory.id, now)) {
            theaterControl.airByTerritoryId[targetTerritory.id] = {
                factionId: mission.factionId,
                mission: AIR_MISSION_MODES.CAS,
                startedAtMs: now,
                expiresAtMs: now + THEATER_CONTROL_DURATION_MS,
                strength: carrierSupport,
            };
        }

        if (navalMission === NAVAL_MISSION_MODES.SHORE_BOMBARDMENT && targetTerritory.owner !== mission.factionId) {
            if (hasTacticalTileMap(state)) {
                const shoreInfra = damageTacticalTileInfrastructure(state, {
                    territoryId: targetTerritory.id,
                    tileId: mission.metadata?.targetTileId || null,
                    targetPriority: 'defense',
                    maxRailHits: 1,
                    maxBuildingHits: 1,
                    hitRatio: 1,
                    nowMs: now,
                });
                if (shoreInfra.destroyedBuildings.length > 0 || shoreInfra.damagedRailTileIds.length > 0) {
                    fortReduced = true;
                }
            } else if (!Object.isFrozen(targetTerritory) && (targetTerritory.fort_level || 0) > 0) {
                const facilities = buildTerritoryFacilitiesSnapshot(targetTerritory);
                facilities.fortification = Math.max(0, facilities.fortification - 1);
                syncTerritoryFieldsFromFacilities(targetTerritory, facilities);
                fortReduced = true;
            }
            const coastalDefenders = (sandbox.entities.byTerritoryId?.[targetTerritory.id] || [])
                .map((id) => sandbox.entities.byId?.[id])
                .filter((e) => e && e.factionId !== mission.factionId && isGroundCombatFormation(e) && (e.hp ?? 0) > 0);
            const shoreSupport = survivingFleets.reduce((sum, fleet) => sum + (navalProfile(fleet).shoreSupport ?? 85), 0);
            coastalDefenders.slice(0, 2).forEach((def) => {
                const res = applySquadronDamage(sandbox, def, Math.round(shoreSupport / Math.min(2, coastalDefenders.length)), now, destroyedEntityIds);
                damageDealt += res.actualDamage;
            });
            const occ = sandbox.occupation?.byTerritoryId?.[targetTerritory.id];
            if (occ?.contested && targetTerritory.owner !== mission.factionId && !Object.isFrozen(occ)) {
                occ.cohesion = Number(Math.max(0.08, (occ.cohesion ?? 1) - 0.14).toFixed(3));
            }
            if (!Object.isFrozen(targetTerritory)) {
                syncTerritoryArmyFromLiveFormations(state, targetTerritory.id);
            }
        }
    }

    const factionName = state.factions?.[mission.factionId]?.name || mission.factionId;
    const cityName = targetTerritory.name || targetTerritory.id;
    const eventType = enemyFleets.length > 0 && !wonSeaZone
        ? COMBAT_EVENT_TYPES.NAVAL_ENGAGEMENT
        : (navalMission === NAVAL_MISSION_MODES.BLOCKADE
            ? COMBAT_EVENT_TYPES.NAVAL_BLOCKADE_ACTIVE
            : (navalMission === NAVAL_MISSION_MODES.SHORE_BOMBARDMENT
                ? COMBAT_EVENT_TYPES.NAVAL_BOMBARDMENT
                : COMBAT_EVENT_TYPES.NAVAL_ENGAGEMENT));

    appendCombatEvent(sandbox, {
        type: eventType,
        missionId: mission.id,
        factionId: mission.factionId,
        sourceTerritoryId: mission.sourceTerritoryIds?.[0] ?? null,
        territoryId: targetTerritory.id,
        navalMission,
        wonSeaZone,
        fortReduced,
        damageDealt: Math.round(damageDealt),
        damageTaken: Math.round(damageTaken),
        at: Date.now(),
        occurredAtMs: now,
        message: `${factionName} 特混舰队对 ${cityName} 近海执行 ${navalMission}（${wonSeaZone ? '夺得制海权' : '海战胶着'}）。`,
    });

    if (wonSeaZone) {
        incrementFactionChronicleStat(state, mission.factionId, 'navalOperations', 1);
        recordBroadcastBubble(state, {
            factionId: mission.factionId,
            territoryId: targetTerritory.id,
            category: BROADCAST_CATEGORIES.COMBAT,
            priority: 72,
            title: navalMission === NAVAL_MISSION_MODES.BLOCKADE ? '海上经济封锁' : (navalMission === NAVAL_MISSION_MODES.SHORE_BOMBARDMENT ? '舰炮对岸轰击' : '夺取近海制海权'),
            text: navalMission === NAVAL_MISSION_MODES.BLOCKADE
                ? `${factionName} 舰队彻底封锁 ${cityName} 航道，截断其海外财税与补给航线！`
                : (navalMission === NAVAL_MISSION_MODES.SHORE_BOMBARDMENT
                    ? `${factionName} 舰队齐射轰击 ${cityName} 岸防工事与守军阵地，为登陆部队清障！`
                    : `${factionName} 特混舰队巡弋 ${cityName} 外海，确立制海权与两栖护航通道！`),
            createdAtMs: now,
        });
    }

    mergeMissionBattleReport(mission, {
        damageDealt: Math.round(damageDealt),
        damageTaken: Math.round(damageTaken),
        destroyedEntityIds,
        navalMission,
        wonSeaZone,
        fortReduced,
    }, now);
    const nextStatus = survivingFleets.length > 0 ? MISSION_STATUSES.COMPLETED : MISSION_STATUSES.FAILED;
    const completed = {
        ...mission,
        status: nextStatus,
        progress: 1,
        failureReason: nextStatus === MISSION_STATUSES.FAILED ? '海军特混舰队在海战中被击沉' : null,
    };
    completed.metadata = { ...mission.metadata, battleReport: buildMissionBattleReport(completed, now) };
    if (continueVoyage && nextStatus === MISSION_STATUSES.COMPLETED) {
        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
        return { ...mission, metadata: { ...completed.metadata, navalActionResolvedAtMs: now } };
    }
    releaseMissionEntities(sandbox, completed);
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    appendMissionEvent(sandbox, {
        type: nextStatus === MISSION_STATUSES.COMPLETED ? 'mission_completed' : 'mission_failed',
        missionId: mission.id,
        factionId: mission.factionId,
        territoryIds: [targetTerritory.id, ...mission.sourceTerritoryIds].filter(Boolean),
        message: `${factionName} 海军行动 (${navalMission}) 已${nextStatus === MISSION_STATUSES.COMPLETED ? '完成巡弋返港' : '受挫'}。`,
        occurredAtMs: now,
    });
    return completed;
}
