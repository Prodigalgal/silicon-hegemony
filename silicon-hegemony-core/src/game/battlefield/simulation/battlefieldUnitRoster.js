import { resetComposure } from '../unitComposure.js';
import { discardHarvest } from '../society/harvestLoads.js';
import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    CARRY_KINDS,
    isCorpsEligibleRole,
    MAX_UNITS_PER_FACTION,
    SOCIETY_TASK_STATES,
    SQUAD_MICRO_ROLES,
    UNIT_INTENT_KINDS,
    UNIT_ORDER_MODES,
    UNIT_TRAITS,
    ZOMBIE_BALANCE,
    ZOMBIE_FACTION_ID,
} from '../battlefieldCatalog.js';
import { clampToPassablePlanePoint } from '../continuousPathfinding.js';
import { getEraRoleSpec, getFactionEraIndex, getInitialFactionCompositionForEra } from '../../eraCatalog.js';
import { getVehicleFuelCapacity } from '../logistics/unitFieldSupplies.js';
import { generateUniqueUnitName } from '../unitNaming.js';
import { emitUnitIntent, propagateComradeFallShock } from '../../../ai/tactics/unitMicroAi.js';
import { releaseFieldCoverSlot } from '../../../ai/tactics/fieldCoverAi.js';
import { staffStartingEquipment } from './equipmentCrew.js';
import { recordRagdollEvent } from './ragdollEvents.js';
import { recordHumanCare } from './humanCostLedger.js';
import { beginGroundCrewEvacuation } from './vehicleOccupantSurvival.js';
import { isCorpsCaptain, replaceCorpsCaptain } from './corpsLeadership.js';

export function hashUnitSeed(seed) {
    let x = (seed ^ 0x6D2B79F5) >>> 0;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

export function spawnUnit(battlefield, {
    factionId,
    role = BATTLEFIELD_ROLES.RIFLEMAN,
    x,
    y,
    homeX = x,
    homeY = y,
    corpsId = -1,
    orderMode = UNIT_ORDER_MODES.LOOSE_PATROL,
    campaignMap = null,
    eraIndex = null,
    state = null,
    name = null,
    exactPosition = false,
    ignoreFactionLimit = false,
    lockEra = false,
}) {
    const fIdx = battlefield.registerFaction(factionId);
    if (fIdx < 0) return -1;
    const maxPerFaction = factionId === ZOMBIE_FACTION_ID ? ZOMBIE_BALANCE.maxHorde : MAX_UNITS_PER_FACTION;
    if (!ignoreFactionLimit && battlefield.countFactionUnits(factionId) >= maxPerFaction) return -1;
    const idx = battlefield._allocSlot();
    if (idx < 0) return -1;

    const [px, py] = campaignMap && !exactPosition
        ? clampToPassablePlanePoint(campaignMap, x, y, 28, { minMountainDist: 2, minSeaDist: 2 })
        : [Math.max(0.01, Math.min(0.99, x)), Math.max(0.01, Math.min(0.99, y))];
    const resolvedEra = Number.isFinite(eraIndex)
        ? Math.max(0, Math.min(4, Math.floor(eraIndex)))
        : (state?.factions?.[factionId]
            ? getFactionEraIndex(state.factions[factionId], battlefield._factionEraByIdx[fIdx] ?? 3)
            : (battlefield._factionEraByIdx[fIdx] ?? 3));
    const spec = getEraRoleSpec(role, resolvedEra);

    const uid = battlefield._nextUnitUid;
    battlefield.unitSightMemory?.delete(idx);
    battlefield.suspendedWorkerJobs?.delete(idx);
    battlefield._nextUnitUid += 1;
    battlefield.alive[idx] = 1;
    battlefield.unitUid[idx] = uid;
    let nameRngState = (battlefield.seed ^ Math.imul(uid, 2654435761)) >>> 0;
    const nextNameRand = () => {
        nameRngState = (nameRngState + 0x6D2B79F5) >>> 0;
        let t = Math.imul(nameRngState ^ (nameRngState >>> 15), 1 | nameRngState);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    battlefield.unitName[idx] = (typeof name === 'string' && name.trim())
        ? name.trim()
        : generateUniqueUnitName(battlefield._usedUnitNames, nextNameRand, {
            role: spec.code,
            eraIndex: resolvedEra,
            unitUid: uid,
        });
    battlefield.infectedCount[idx] = 0;
    battlefield.infectionBites[idx] = 0;
    battlefield.lastZombieBiteSec[idx] = 0;
    battlefield._zombieTargetIdx[idx] = -1;
    battlefield._militiaTargetIdx[idx] = -1;
    battlefield._militiaFallbackTimer[idx] = 0;
    battlefield.knockbackX[idx] = 0;
    battlefield.knockbackY[idx] = 0;
    battlefield.chargePhase[idx] = 0;
    battlefield.chargeTimer[idx] = 0;
    battlefield.chargeDirX[idx] = 0;
    battlefield.chargeDirY[idx] = 0;
    battlefield.burstShotsLeft[idx] = 0;
    battlefield.burstTimer[idx] = 0;
    battlefield.stance[idx] = 0;
    battlefield.entrenchment[idx] = 0;
    battlefield.entrenchCover[idx] = 0;
    battlefield.entrenchBuilt[idx] = 0;
    battlefield._lockedSiteIdx[idx] = -1;
    battlefield.factionIdx[idx] = fIdx;
    battlefield.role[idx] = spec.code;
    battlefield.unitEra[idx] = resolvedEra;
    battlefield.unitEraLocked[idx] = lockEra ? 1 : 0;
    battlefield.corpsId[idx] = corpsId;
    battlefield.orderMode[idx] = orderMode;
    battlefield.encircled[idx] = 0;
    battlefield.x[idx] = px;
    battlefield.y[idx] = py;
    battlefield.prevX[idx] = px;
    battlefield.prevY[idx] = py;
    battlefield.vx[idx] = 0;
    battlefield.vy[idx] = 0;
    const initYaw = battlefield._nextRand() * Math.PI * 2;
    const initPhase = battlefield._nextRand() * Math.PI * 2;
    battlefield.yaw[idx] = initYaw;
    battlefield.prevYaw[idx] = initYaw;
    battlefield.turretYaw[idx] = initYaw;
    battlefield.prevTurretYaw[idx] = initYaw;
    battlefield.aimElevation[idx] = battlefield.prevAimElevation[idx] = 0;
    battlefield.groundTravel[idx] = battlefield.prevGroundTravel[idx] = 0;
    battlefield.groundTurn[idx] = battlefield.prevGroundTurn[idx] = 0;
    battlefield.stridePhase[idx] = initPhase;
    battlefield.prevStridePhase[idx] = initPhase;
    battlefield.fireRecoil[idx] = 0;
    battlefield.attackAnimKind[idx] = ATTACK_ANIM_KINDS.NONE;
    battlefield.attackAnimPhase[idx] = 0;
    battlefield.killCount[idx] = 0;
    battlefield.veteranRank[idx] = 0;
    battlefield.homeSiteId[idx] = null;
    battlefield.fleeTargetX[idx] = px;
    battlefield.fleeTargetY[idx] = py;
    battlefield.hp[idx] = spec.hp;
    battlefield.maxHp[idx] = spec.hp;
    battlefield.ammo[idx] = spec.maxAmmo;
    battlefield.maxAmmo[idx] = spec.maxAmmo;
    battlefield.morale[idx] = 1.0;
    battlefield.homeX[idx] = homeX ?? px;
    battlefield.homeY[idx] = homeY ?? py;
    battlefield.goalX[idx] = px;
    battlefield.goalY[idx] = py;
    battlefield.wanderTimer[idx] = 0.5 + battlefield._nextRand() * 3.0;
    battlefield.formSlotX[idx] = 0;
    battlefield.formSlotY[idx] = 0;
    battlefield.attackCooldown[idx] = 0;
    battlefield.taskState[idx] = SOCIETY_TASK_STATES.IDLE;
    battlefield.socialPeerSlot[idx] = battlefield.socialPeerUid[idx] = 0;
    battlefield.carryKind[idx] = CARRY_KINDS.NONE;
    battlefield.taskTimer[idx] = 0;
    battlefield.taskTargetSiteId[idx] = null;
    battlefield._unitStallSec[idx] = 0;
    battlefield._unitProgX[idx] = px;
    battlefield._unitProgY[idx] = py;
    battlefield.suppression[idx] = 0;
    battlefield.fatigue[idx] = 0;
    resetComposure(battlefield, idx);
    battlefield.lastThreatX[idx] = px;
    battlefield.lastThreatY[idx] = py;
    battlefield.lastThreatAge[idx] = 99;
    battlefield.coverX[idx] = px;
    battlefield.coverY[idx] = py;
    battlefield.coverBonus[idx] = 0;
    battlefield.intentKind[idx] = UNIT_INTENT_KINDS.NONE;
    battlefield.intentTimer[idx] = 0;
    battlefield.squadRole[idx] = SQUAD_MICRO_ROLES.FREE;
    battlefield.escortTankIdx[idx] = -1;
    const pSeed = Math.floor(battlefield._nextRand() * 256) & 255;
    battlefield.personalitySeed[idx] = pSeed;
    let traits = UNIT_TRAITS.NONE;
    if (pSeed < 56) traits |= UNIT_TRAITS.BRAVE;
    else if (pSeed >= 204) traits |= UNIT_TRAITS.CAUTIOUS;
    if (spec.code === BATTLEFIELD_ROLES.WORKER || spec.code === BATTLEFIELD_ROLES.CIVILIAN) {
        if ((pSeed & 3) === 0) traits |= UNIT_TRAITS.DILIGENT;
    } else if ((pSeed % 5) === 0) {
        traits |= UNIT_TRAITS.SHARPSHOOTER;
    }
    battlefield.traitFlags[idx] = traits;
    battlefield.captainWhistleAge[idx] = 10;
    battlefield.lastHitDirX[idx] = 0;
    battlefield.lastHitDirY[idx] = 0;
    battlefield.lastHitSeverity[idx] = 0;
    battlefield.lastHitIsEnergy[idx] = 0;
    battlefield.embarkedFerryId[idx] = -1;
    battlefield.unitFuel[idx] = getVehicleFuelCapacity(role, resolvedEra);
    battlefield._losValid[idx] = 0;
    battlefield._factionUnitCounts[fIdx] += 1;

    battlefield.activeCount += 1;
    return idx;
}

export function awardUnitKill(battlefield, killerIdx, _victimIdx = -1) {
    if (killerIdx < 0 || killerIdx >= battlefield.capacity || !battlefield.alive[killerIdx]) return 0;
    const nextKills = Math.min(65535, (battlefield.killCount[killerIdx] || 0) + 1);
    battlefield.killCount[killerIdx] = nextKills;
    const prevRank = battlefield.veteranRank[killerIdx] || 0;
    const nextRank = nextKills >= 9 ? 3 : (nextKills >= 5 ? 2 : (nextKills >= 2 ? 1 : 0));
    if (nextRank > prevRank) {
        battlefield.veteranRank[killerIdx] = nextRank;
        battlefield.maxHp[killerIdx] = Math.round(battlefield.maxHp[killerIdx] * 1.14);
        battlefield.hp[killerIdx] = Math.min(battlefield.maxHp[killerIdx], battlefield.hp[killerIdx] + battlefield.maxHp[killerIdx] * 0.35);
        battlefield.morale[killerIdx] = 1.0;
        emitUnitIntent(battlefield, killerIdx, UNIT_INTENT_KINDS.RALLY_PROMOTE, 2.4, true);
        if (nextRank >= 3) {
            const fid = battlefield.factionIds[battlefield.factionIdx[killerIdx]] || null;
            if (fid) {
                battlefield.recentHeroPromotions.push({
                    unitIdx: killerIdx,
                    factionId: fid,
                    role: battlefield.role[killerIdx],
                    eraIndex: battlefield.unitEra[killerIdx],
                    kills: nextKills,
                    x: battlefield.x[killerIdx],
                    y: battlefield.y[killerIdx],
                    timeSec: battlefield.simTimeSec,
                });
                if (battlefield.recentHeroPromotions.length > 24) {
                    battlefield.recentHeroPromotions.shift();
                }
            }
        }
        battlefield.summaryRevision += 1;
    }
    return nextRank;
}

export function killUnit(battlefield, idx, killerIdx = -1, cause = {}) {
    if (idx < 0 || idx >= battlefield.capacity || !battlefield.alive[idx]) return;
    discardHarvest(battlefield, idx);
    const state = battlefield._lastStateRef;
    if (cause.vehicleFailure && state?.campaignMap) {
        const dimensions = getEraRoleSpec(battlefield.role[idx], battlefield.unitEra[idx]);
        beginGroundCrewEvacuation(battlefield, state, idx, { equipment: idx, x: battlefield.x[idx], y: battlefield.y[idx],
            yaw: battlefield.yaw[idx], factionIdx: battlefield.factionIdx[idx], failure: cause.vehicleFailure,
            exitDistance: dimensions.isTowed ? 3.0 : 4.6, killerIdx });
    }
    recordRagdollEvent(battlefield, idx, cause);
    battlefield.impactRecoveryByUnit?.delete(idx);
    if (battlefield.hp[idx] <= 0 || killerIdx >= 0) recordHumanCare(battlefield, idx, 'deceased', { state });
    battlefield.medicalWoundsByUnit?.delete(idx);
    releaseFieldCoverSlot(battlefield, idx);
    battlefield.residentialVisits.delete(idx);
    battlefield.civilianRefuges?.delete(idx);
    battlefield.civicDecisions?.delete(idx);
    battlefield.civicWorkStands?.delete(idx);
    battlefield.cargoHandlingByUnit.delete(idx);
    battlefield.passengerTransfersByUnit.delete(idx);
    battlefield.equipmentCrewByUnit.delete(idx);
    const cId = battlefield.corpsId[idx];
    const deadFIdx = battlefield.factionIdx[idx];
    const deadRole = battlefield.role[idx];
    const deadVetRank = battlefield.veteranRank[idx] || 0;
    const deadEra = battlefield.unitEra[idx] || 0;
    const deadX = battlefield.x[idx];
    const deadY = battlefield.y[idx];
    const deadFid = battlefield.factionIds[deadFIdx] || null;
    const wasCaptain = isCorpsCaptain(battlefield, idx);

    battlefield.alive[idx] = 0;
    battlefield.supplyTrips.delete(idx);
    battlefield.supplyShareCooldowns.delete(idx);
    battlefield.corpsId[idx] = -1;
    battlefield.embarkedFerryId[idx] = -1;
    battlefield.encircled[idx] = 0;
    battlefield._unitStallSec[idx] = 0;
    battlefield.suppression[idx] = 0;
    battlefield.fatigue[idx] = 0;
    resetComposure(battlefield, idx);
    battlefield.coverBonus[idx] = 0;
    battlefield.intentKind[idx] = UNIT_INTENT_KINDS.NONE;
    battlefield.intentTimer[idx] = 0;
    battlefield.squadRole[idx] = SQUAD_MICRO_ROLES.FREE;
    battlefield.escortTankIdx[idx] = -1;
    battlefield.attackAnimKind[idx] = ATTACK_ANIM_KINDS.NONE;
    battlefield.attackAnimPhase[idx] = 0;
    battlefield.killCount[idx] = 0;
    battlefield.veteranRank[idx] = 0;
    battlefield.infectedCount[idx] = 0;
    battlefield.knockbackX[idx] = 0;
    battlefield.knockbackY[idx] = 0;
    battlefield.chargePhase[idx] = 0;
    battlefield.chargeTimer[idx] = 0;
    battlefield.chargeDirX[idx] = 0;
    battlefield.chargeDirY[idx] = 0;
    battlefield.burstShotsLeft[idx] = 0;
    battlefield.burstTimer[idx] = 0;
    battlefield.stance[idx] = 0;
    battlefield.entrenchment[idx] = 0;
    battlefield.entrenchCover[idx] = 0;
    battlefield.entrenchBuilt[idx] = 0;
    battlefield._lockedSiteIdx[idx] = -1;
    battlefield.traitFlags[idx] = 0;
    battlefield.homeSiteId[idx] = null;
    battlefield._unitPatrolPath.delete(idx);
    battlefield._losValid[idx] = 0;
    if (deadFIdx >= 0 && deadFIdx < 32 && battlefield._factionUnitCounts[deadFIdx] > 0) {
        battlefield._factionUnitCounts[deadFIdx] -= 1;
    }
    if (idx < battlefield._freeSlotHint) battlefield._freeSlotHint = idx;
    battlefield.activeCount = Math.max(0, battlefield.activeCount - 1);

    propagateComradeFallShock(battlefield, idx, deadFIdx, deadX, deadY,
        wasCaptain ? BATTLEFIELD_ROLES.CAPTAIN : deadRole, deadVetRank);

    let killerFid = cause.killerFactionId ?? null;
    let killerEra = Number.isFinite(cause.killerEra) ? cause.killerEra : deadEra;
    if (killerIdx >= 0 && killerIdx !== idx && killerIdx < battlefield.capacity && battlefield.alive[killerIdx]) {
        const killerFIdx = battlefield.factionIdx[killerIdx];
        killerFid = battlefield.factionIds[killerFIdx] || killerFid;
        killerEra = battlefield.unitEra[killerIdx] || killerEra;
        // 友军跳弹误伤保留归因记录，但不为误伤者记战功与晋升。
        if (killerFIdx !== deadFIdx) {
            battlefield.awardUnitKill(killerIdx, idx);
        }
    }
    if (deadFid) {
        const casualty = {
            victimUid: battlefield.unitUid[idx],
            vehicleFailure: cause.vehicleFailure ?? null,
            x: deadX,
            y: deadY,
            victimFactionId: deadFid,
            killerFactionId: killerFid,
            victimEra: deadEra,
            killerEra,
            victimRole: deadRole,
            timeSec: battlefield.simTimeSec,
        };
        if (cause.ricochet) {
            casualty.ricochet = true;
            if (cause.projId != null) casualty.projId = cause.projId;
        }
        battlefield.recentBattleCasualties.push(casualty);
        if (battlefield.recentBattleCasualties.length > 64) {
            battlefield.recentBattleCasualties.shift();
        }
    }

    const corps = battlefield.corpsById.get(cId);
    if (corps?.captainIdx === idx && replaceCorpsCaptain(battlefield, corps, deadX, deadY)) {
        battlefield._recomputeCorpsCounts(corps);
    }
}

export function setUnitFaction(battlefield, idx, newFIdx) {
    if (idx < 0 || idx >= battlefield.capacity || !battlefield.alive[idx]) return;
    const oldFIdx = battlefield.factionIdx[idx];
    if (oldFIdx === newFIdx) return;
    discardHarvest(battlefield, idx);
    if (oldFIdx >= 0 && oldFIdx < 32 && battlefield._factionUnitCounts[oldFIdx] > 0) {
        battlefield._factionUnitCounts[oldFIdx] -= 1;
    }
    battlefield.factionIdx[idx] = newFIdx;
    if (newFIdx >= 0 && newFIdx < 32) {
        battlefield._factionUnitCounts[newFIdx] += 1;
    }
}

export function detachUnitFromCorps(battlefield, idx) {
    const corpsId = battlefield.corpsId[idx];
    battlefield.corpsId[idx] = -1;
    const corps = battlefield.corpsById.get(corpsId);
    if (!corps) return;
    if (corps.captainIdx === idx && !replaceCorpsCaptain(battlefield, corps, battlefield.x[idx], battlefield.y[idx])) return;
    battlefield._recomputeCorpsCounts(corps);
}

export function moveUnitForSandbox(battlefield, idx, x, y) {
    battlefield.detachUnitFromCorps(idx);
    releaseFieldCoverSlot(battlefield, idx);
    battlefield.x[idx] = battlefield.prevX[idx] = battlefield.homeX[idx] = battlefield.goalX[idx] = x;
    battlefield.y[idx] = battlefield.prevY[idx] = battlefield.homeY[idx] = battlefield.goalY[idx] = y;
    battlefield.vx[idx] = battlefield.vy[idx] = battlefield.knockbackX[idx] = battlefield.knockbackY[idx] = 0;
    battlefield._unitPatrolPath.delete(idx);
    battlefield._societyPathByUnit?.delete(idx);
    battlefield._zombieTargetIdx[idx] = -1;
    battlefield._militiaTargetIdx[idx] = -1;
    battlefield._militiaFallbackTimer[idx] = 0;
    battlefield._losValid[idx] = 0;
    battlefield.orderMode[idx] = UNIT_ORDER_MODES.LOOSE_PATROL;
    battlefield.taskTargetSiteId[idx] = null;
    battlefield.homeSiteId[idx] = null;
    battlefield.taskState[idx] = SOCIETY_TASK_STATES.IDLE;
    battlefield.socialPeerSlot[idx] = battlefield.socialPeerUid[idx] = 0;
}

export function refreshAfterSandboxEdit(battlefield, state) {
    battlefield._lastStateRef = state;
    battlefield._syncSiteSpatialCache(state);
    battlefield._refreshWarMask(state);
    battlefield._rebuildSpatialHash();
    battlefield.summaryRevision += 1;
    state.battlefieldSummary = battlefield.buildSummarySnapshot();
}

export function seedInitialArmies(battlefield, state) {
    if (battlefield.seeded || !state?.campaignMap || !state?.factions) return 0;
    battlefield._lastStateRef = state;
    const campaignMap = state.campaignMap;
    const factions = state.factions;
    const factionList = Object.keys(factions).sort();
    let spawned = 0;

    for (let fi = 0; fi < factionList.length; fi += 1) {
        battlefield.registerFaction(factionList[fi]);
    }
    battlefield._syncTerritoryPatrolPoints(state);

    for (let fi = 0; fi < factionList.length; fi += 1) {
        const fid = factionList[fi];
        const fIdx = battlefield.registerFaction(fid);
        const factionEra = getFactionEraIndex(factions[fid], 3);
        battlefield._factionEraByIdx[fIdx] = factionEra;
        const anchors = battlefield._collectFactionCityAnchors(state, fid);
        if (anchors.length === 0) continue;
        const patrolPool = battlefield._patrolPointsByFIdx.get(fIdx)?.all || [];
        const composition = getInitialFactionCompositionForEra(factionEra);

        let anchorCursor = 0;
        let patrolCursor = 0;
        for (let ci = 0; ci < composition.length; ci += 1) {
            const { role, count } = composition[ci];
            const isRegularPatrol = isCorpsEligibleRole(role) || role === BATTLEFIELD_ROLES.PIONEER;
            for (let k = 0; k < count; k += 1) {
                let sx;
                let sy;
                let hx;
                let hy;
                if (isRegularPatrol && patrolPool.length > 0) {
                    const pt = patrolPool[(patrolCursor * 5 + fi * 3) % patrolPool.length];
                    patrolCursor += 1;
                    const ang = battlefield._nextRand() * Math.PI * 2;
                    const jitter = 0.002 + battlefield._nextRand() * 0.005;
                    sx = pt[0] + Math.cos(ang) * jitter;
                    sy = pt[1] + Math.sin(ang) * jitter;
                    hx = pt[0];
                    hy = pt[1];
                } else {
                    const anchor = anchors[anchorCursor % anchors.length];
                    anchorCursor += 1;
                    const ang = battlefield._nextRand() * Math.PI * 2;
                    const dist = 0.012 + battlefield._nextRand() * 0.024;
                    sx = anchor[0] + Math.cos(ang) * dist;
                    sy = anchor[1] + Math.sin(ang) * dist;
                    hx = anchor[0];
                    hy = anchor[1];
                }
                const idx = battlefield.spawnUnit({
                    factionId: fid,
                    role,
                    x: sx,
                    y: sy,
                    homeX: hx,
                    homeY: hy,
                    orderMode: UNIT_ORDER_MODES.LOOSE_PATROL,
                    campaignMap,
                    eraIndex: factionEra,
                });
                if (idx >= 0) {
                    spawned += 1;
                    if (isRegularPatrol && patrolPool.length > 0) {
                        battlefield._assignTerritoryPatrolTarget(state, idx, fIdx, battlefield.x[idx], battlefield.y[idx]);
                        battlefield.wanderTimer[idx] = 1.2 + battlefield._nextRand() * 4.0;
                    }
                }
            }
        }
    }
    if (state.pixelSandboxEnabled) {
        for (let index = 0; index < battlefield.capacity; index += 1) {
            if (battlefield.alive[index]) spawned += staffStartingEquipment(battlefield, state, index);
        }
    }
    battlefield.seeded = true;
    battlefield.summaryRevision += 1;
    battlefield._rebuildSpatialHash();
    return spawned;
}

export function collectFactionCityAnchors(battlefield, state, factionId) {
    const anchors = [];
    const sitesById = state?.worldSites?.byId;
    if (sitesById) {
        for (const id in sitesById) {
            if (!Object.hasOwn(sitesById, id)) continue;
            const s = sitesById[id];
            if (s && s.ownerFactionId === factionId && s.kind === 'city') {
                anchors.push([s.planeX, s.planeY, s.isCapital ? 2 : (s.isMainCity ? 1 : 0)]);
            }
        }
    }
    if (anchors.length === 0 && state?.territories && state?.campaignMap?.regionsById) {
        for (const tid in state.territories) {
            if (!Object.hasOwn(state.territories, tid)) continue;
            const t = state.territories[tid];
            const reg = state.campaignMap.regionsById[tid];
            if (t?.owner === factionId && reg) {
                anchors.push([reg.planeX, reg.planeY, t.is_capital ? 2 : 0]);
            }
        }
    }
    anchors.sort((a, b) => b[2] - a[2]);
    return anchors.map(([px, py]) => clampToPassablePlanePoint(state.campaignMap, px, py, 28, { minMountainDist: 2, minSeaDist: 2 }));
}
