import { civicShuttleReceipts } from '../logistics/civicShuttleState.js';
import {
    BATTLEFIELD_ROLES,
    COMBAT_BEHAVIOR_STYLES,
    isCorpsEligibleRole,
    ROLE_KEY_BY_CODE,
    SANDBOX_NEUTRAL_FACTION_ID,
    SOCIETY_TASK_STATES as TASK,
    UNIT_ORDER_MODES,
    UNIT_TRAITS,
    ZOMBIE_BALANCE,
    ZOMBIE_FACTION_ID,
} from '../battlefieldCatalog.js';
import { getUnitFieldCoverFirePhase, getUnitFieldCoverProtection } from '../../../ai/tactics/fieldCoverAi.js';
import { INFANTRY_STANCE_LABELS, stanceHitBonus } from './infantryStance.js';
import { describeEquipmentCrew, equipmentLacksCrew } from './equipmentCrew.js';
import { refreshBattlefieldFactionIntel } from './battlefieldFactionIntel.js';
import { isAvailableForReserveAssault } from './battlefieldOrders.js';
import { getAssignedGarrisonPost, isOccupiedGarrisonPost } from './garrisonPosts.js';
import { buildTransportFleetSnapshot } from '../transportFleet.js';
import { describeWorkMaterialOrder, summarizeWorkMaterialOrders } from '../society/workMaterialLedger.js';
import { CONSTRUCTION_PULSE_SEC, getSiteConstructionStage } from '../../sovereignty/siteConstructionWork.js';
import { getEraDefinition, getEraRoleSpec } from '../../eraCatalog.js';
import { formatInfectedZombieName } from '../unitNaming.js';
import { METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { movementSpeedMetres } from '../unitLocomotion.js';
import { getMovementBounds, getUnitMarchSpeed } from '../unitPerformance.js';
import { crewFatigue } from '../movementPace.js';
import { currentHarvest } from '../society/harvestLoads.js';
import { hesitationLeft, unitAccuracy, unitTension } from '../unitComposure.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { canUseFieldAidKit, getMedicalWound, medicalCarePhase, medicalRecoveryMode } from './medicalWounds.js';
import { visibleAidRouteBlock } from './medicalTriage.js';
import { getGroundRepairJob, groundVehicleDamageRatio, vehicleDamageDriveFactor } from './repairDamage.js';
import { isCorpsCaptain } from './corpsLeadership.js';
import { shipmentEtaSec } from '../logistics/settlementSupplyForecast.js';
import { describeAutonomyGoal } from '../autonomy/autonomyGoalPolicy.js';
import { describeUnitTask } from '../autonomy/unitTaskStatus.js';

function estimatedArrival(convoy) {
    if (convoy.payloadDelivered || convoy.shipmentRecovery || convoy.status === 'crashing') return null;
    const eta = shipmentEtaSec(convoy);
    return Number.isFinite(eta) ? Math.ceil(eta) : null;
}

function buildUnitSpecialties(spec, role, commanding) {
    const out = [];
    if (!spec) return out;
    if (role === BATTLEFIELD_ROLES.ZOMBIE) {
        out.push({ key: 'bio_infect', zh: '一击即感染转化', en: 'One-hit infection' });
        out.push({ key: 'swift_mobility', zh: '狂暴疾驰', en: 'Feral Sprint' });
        return out;
    }
    if (role === BATTLEFIELD_ROLES.AA_VEHICLE || role === BATTLEFIELD_ROLES.SAM_VEHICLE) {
        out.push({ key: 'aa_dual_role', zh: '对空优先·兼顾对地', en: 'Air-Priority / Dual-Role' });
    }
    if (spec.behaviorStyle === COMBAT_BEHAVIOR_STYLES.CAVALRY_CYCLE) {
        out.push({ key: 'cavalry_cycle', zh: '铁骑破阵突进', en: 'Breakthrough Charge' });
    }
    if (spec.behaviorStyle === COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH && (spec.chargeBonusMult || 1) > 1) {
        out.push({ key: 'chariot_charge', zh: '战车冲锋撞击', en: 'Chariot Charge' });
        out.push({ key: 'mounted_archery', zh: '车上骑射', en: 'Mounted Archery' });
    }
    if (spec.cavalryClass === 'light') {
        out.push({ key: 'light_cavalry', zh: '轻骑疾行', en: 'Swift Light Cav' });
    } else if (spec.swiftMobility) {
        out.push({ key: 'swift_mobility', zh: '高速机动', en: 'Swift Mobility' });
    }
    if (spec.knockbackImmune) {
        out.push({ key: 'knockback_immune', zh: '免疫击退', en: 'Knockback Immune' });
    } else if ((spec.knockbackResist || 0) >= 0.55) {
        out.push({ key: 'knockback_resist', zh: '稳固抗击退', en: 'Sturdy Stance' });
    }
    if ((spec.frontalShieldReduction || 0) >= 0.20) {
        const pct = Math.round(spec.frontalShieldReduction * 100);
        out.push({ key: 'frontal_shield', zh: `正面盾防 -${pct}%`, en: `Front Shield -${pct}%` });
    }
    if ((spec.antiCavalryBonus || 1) > 1.2) {
        const pct = Math.round((spec.antiCavalryBonus - 1) * 100);
        out.push({ key: 'anti_cavalry', zh: `反骑架矛 +${pct}%`, en: `Anti-Cav +${pct}%` });
    }
    if ((spec.antiVehicleBonus || 1) > 1.2) {
        const pct = Math.round((spec.antiVehicleBonus - 1) * 100);
        out.push({ key: 'anti_vehicle', zh: `反载具 +${pct}%`, en: `Anti-Armor +${pct}%` });
    }
    if ((spec.siegeBonus || 1) > 1.2) {
        const pct = Math.round((spec.siegeBonus - 1) * 100);
        out.push({ key: 'siege_demolish', zh: `攻城破拆 +${pct}%`, en: `Siege +${pct}%` });
    }
    if (spec.behaviorStyle === COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH) {
        out.push({ key: 'chariot_skirmish', zh: '环绕游射', en: 'Flank Skirmish' });
    } else if (spec.behaviorStyle === COMBAT_BEHAVIOR_STYLES.ARCHER_KITE) {
        out.push({ key: 'archer_kite', zh: '游击拉扯', en: 'Skirmish Kite' });
    }
    if ((spec.bluntStagger || 0) > 0) {
        out.push({ key: 'blunt_stagger', zh: '钝击震慑', en: 'Blunt Stagger' });
    }
    if (spec.rallyAura || commanding) {
        out.push({ key: 'rally_aura', zh: '指挥鼓舞', en: 'Command Aura' });
    }
    return out;
}

export function buildSummarySnapshot(battlefield) {
    const factionIntel = refreshBattlefieldFactionIntel(battlefield, battlefield._lastStateRef);
    const cacheKey = `${battlefield.stepCount}|${battlefield.summaryRevision}|${battlefield.activeCount}|${battlefield.convoys.length}|${battlefield.pioneerMissions.length}|${battlefield.projectiles.activeCount}|${battlefield._siteCacheRev}`;
    if (battlefield._summaryCache?.factionIntel === factionIntel && battlefield._summaryCacheKey === cacheKey) {
        return battlefield._summaryCache;
    }
    const factionTotals = {};
    for (let f = 0; f < battlefield.factionIds.length; f += 1) {
        const fid = battlefield.factionIds[f];
        const st = battlefield.societyStats[fid] || {};
        factionTotals[fid] = {
            total: 0,
            regulars: 0,
            loose: 0,
            availableAssaultUnits: 0,
            corpsUnits: 0,
            encircled: 0,
            rifleman: 0,
            mg_trooper: 0,
            archer: 0,
            chariot: 0,
            rocket_trooper: 0,
            vanguard: 0,
            tank: 0,
            artillery: 0,
            aa_vehicle: 0,
            sam_vehicle: 0,
            pioneer: 0,
            captain: 0,
            worker: 0,
            civilian: 0,
            militia: 0,
            gdpGenerated: st.gdpGenerated || 0,
            grainHarvested: st.grainHarvested || 0,
            grainInTransit: 0,
            grainStored: st.grainStored || 0,
            grainLost: st.grainLost || 0,
            workerDeliveries: st.workerDeliveries || 0,
            sitesBuilt: st.sitesBuilt || 0,
            sitesRepaired: st.sitesRepaired || 0,
            militiaEnlisted: st.militiaEnlisted || 0,
            regularsPromoted: st.regularsPromoted || 0,
            workersTrained: st.workersTrained || 0,
            pioneersTrained: st.pioneersTrained || 0,
            farmlandsReclaimed: st.farmlandsReclaimed || 0,
            civiliansBorn: st.civiliansBorn || 0,
            ruinsCaptured: st.ruinsCaptured || 0,
            cratesCaptured: st.cratesCaptured || 0,
        };
    }
    let totalEncircled = 0;
    let suppressedCount = 0;
    let inCoverCount = 0;
    let veteranCount = 0;
    let heroCount = 0;
    let routingCount = 0;
    const aliveIndices = battlefield.aliveIndices;
    const useCompact = battlefield.aliveListLen > 0 && battlefield.aliveListLen === battlefield.activeCount;
    const aliveLen = useCompact ? battlefield.aliveListLen : battlefield.capacity;
    for (let ai = 0; ai < aliveLen; ai += 1) {
        const i = useCompact ? aliveIndices[ai] : ai;
        if (!battlefield.alive[i]) continue;
        if (battlefield.suppression[i] >= 0.45) suppressedCount += 1;
        if (battlefield.coverBonus[i] >= 0.12 || getUnitFieldCoverProtection(battlefield, i) >= 0.12) inCoverCount += 1;
        if (battlefield.veteranRank[i] >= 1) veteranCount += 1;
        if (battlefield.veteranRank[i] >= 3) heroCount += 1;
        if (battlefield.orderMode[i] === UNIT_ORDER_MODES.ROUTING) routingCount += 1;
        const fid = battlefield.factionIds[battlefield.factionIdx[i]];
        if (!fid || !factionTotals[fid]) continue;
        const bag = factionTotals[fid];
        const load = currentHarvest(battlefield, i);
        if (load?.resource === 'grain') bag.grainInTransit += load.amount;
        const rCode = battlefield.role[i];
        const rk = ROLE_KEY_BY_CODE[rCode] || 'rifleman';
        bag.total += 1;
        bag[rk] = (bag[rk] || 0) + 1;
        if (isCorpsEligibleRole(rCode) || rCode === BATTLEFIELD_ROLES.CAPTAIN || rCode === BATTLEFIELD_ROLES.PIONEER) {
            bag.regulars += 1;
        }
        if (battlefield.corpsId[i] >= 0) bag.corpsUnits += 1;
        else if (isCorpsEligibleRole(rCode) && battlefield.embarkedFerryId[i] < 0 && !battlefield.equipmentCrewByUnit.has(i)
            && !equipmentLacksCrew(battlefield, i)) {
            bag.loose += 1;
            if (isAvailableForReserveAssault(battlefield, i)) bag.availableAssaultUnits += 1;
        }
        if (battlefield.encircled[i]) {
            bag.encircled += 1;
            totalEncircled += 1;
        }
    }

    const r4 = (v) => Math.round(v * 10000) / 10000;
    const corps = [];
    battlefield.corpsById.forEach((c) => {
        if (c.captainIdx < 0 || !battlefield.alive[c.captainIdx]) return;
        const coverTask = c.defense?.coverTask;
        corps.push({
            id: c.id,
            factionId: c.factionId,
            name: c.name,
            orderType: c.orderType,
            ...(c.autonomyGoalId ? { goalId: c.autonomyGoalId } : {}),
            state: c.state,
            eraIndex: battlefield.unitEra[c.captainIdx] ?? (battlefield._factionEraByIdx[battlefield.factionIdx[c.captainIdx]] ?? 3),
            captainX: r4(battlefield.x[c.captainIdx]),
            captainY: r4(battlefield.y[c.captainIdx]),
            rallyX: r4(c.rallyX),
            rallyY: r4(c.rallyY),
            targetX: r4(c.targetX),
            targetY: r4(c.targetY),
            lineFrom: c.lineFrom,
            lineTo: c.lineTo,
            ...(c.defense ? { defense: {
                posts: c.defense.posts.length,
                vacantPosts: c.defense.posts.filter((post) => !isOccupiedGarrisonPost(battlefield, c, post)).length,
                reinforcements: c.defense.reinforcements ?? 0,
                coverTask: coverTask ? {
                    id: coverTask.id,
                    status: coverTask.status,
                    reason: coverTask.reason,
                    siteId: coverTask.siteId ?? null,
                } : null,
            } } : {}),
            unitCount: c.unitCount,
            initialUnitCount: c.initialUnitCount ?? c.unitCount,
            countsByRole: { ...c.countsByRole },
            ammoRatio: c.ammoRatio ?? 1,
            moraleRatio: c.moraleRatio ?? 1,
            encircledRatio: c.encircledRatio ?? 0,
            avgVeteranRank: c.avgVeteranRank ?? 0,
            avgAccuracyPct: c.avgAccuracyPct ?? 50,
            veteranCount: c.veteranCount ?? 0,
            inCombat: Boolean(c.inCombat),
            phaseDecision: c.phaseDecision ? { ...c.phaseDecision } : null,
            waypointIndex: c.waypointIdx ?? 0,
            waypointCount: c.waypoints?.length ?? 0,
            ferryPhase: c.ferryPlan?.phase || null,
            captainHpPct: battlefield.maxHp[c.captainIdx] > 0
                ? Math.round((battlefield.hp[c.captainIdx] / battlefield.maxHp[c.captainIdx]) * 100)
                : 100,
        });
    });

    const zCount = factionTotals[ZOMBIE_FACTION_ID]?.total || 0;
    const snap = {
        revision: battlefield.summaryRevision,
        simTimeSec: Math.round(battlefield.simTimeSec * 100) / 100,
        totalAlive: battlefield.activeCount,
        encircledTotal: totalEncircled,
        suppressedCount,
        inCoverCount,
        veteranCount,
        heroCount,
        routingCount,
        footpathRevision: battlefield.footpathRevision,
        activeProjectiles: battlefield.projectiles.activeCount,
        activeImpacts: battlefield.projectiles.impactActiveCount,
        activeConvoys: battlefield.convoys.length,
        activeAirSorties: Array.isArray(battlefield.airSorties) ? battlefield.airSorties.length : 0,
        activeSupplyCrates: Array.isArray(battlefield.supplyCrates) ? battlefield.supplyCrates.length : 0,
        activeParatrooperDrops: Array.isArray(battlefield.paratrooperDrops) ? battlefield.paratrooperDrops.length : 0,
        activePioneers: battlefield.pioneerMissions.length,
        autonomyGoals: [...battlefield.autonomyGoals.values()].map(describeAutonomyGoal),
        civicShuttles: civicShuttleReceipts(battlefield),
        workMaterialsByFactionId: summarizeWorkMaterialOrders(battlefield),
        strategicCrews: Object.fromEntries([...battlefield.equipmentCrews]
            .filter(([, crew]) => crew.strategic).map(([id]) => [id, describeEquipmentCrew(battlefield, id)])),
        settlementShipmentHistory: battlefield.settlementShipmentHistory,
        convoys: battlefield.convoys.map((c) => ({
            id: c.id,
            factionId: c.factionId,
            targetFactionId: c.targetFactionId || null,
            ...(c.autonomyGoalId ? { goalId: c.autonomyGoalId } : {}),
            purpose: c.purpose || 'supply',
            mode: c.mode,
            cargoScale: c.cargoScale,
            carriedUnitCount: c.carriedUnitCount || 0,
            ...(c.crewKey ? { crew: describeEquipmentCrew(battlefield, c.crewKey) } : {}),
            destHasDock: Boolean(c.destHasDock),
            unidirectionalUnloadOnly: Boolean(c.unidirectionalUnloadOnly),
            carryingReturnCargo: Boolean(c.carryingReturnCargo),
            status: c.status,
            ...(c.purpose === 'supply' && !c.shipment && c.mode !== 'air' ? {
                pickupOpen: Boolean(c.pickupOpen), ammoPayload: c.ammoPayload,
            } : {}),
            ...(c.shipment ? {
                shipment: {
                    originTerritory: c.shipment.originTerritory,
                    targetTerritory: c.shipment.targetTerritory,
                    targetSiteId: c.targetSiteId ?? null,
                    cargo: { ...c.shipment.cargo },
                    etaSec: estimatedArrival(c),
                    dispatchReason: c.shipment.dispatchReason ?? null,
                    ...(c.shipment.goalId ? { goalId: c.shipment.goalId } : {}),
                    status: c.shipmentSettlementPending
                        ? 'settling'
                        : c.payloadDelivered
                            ? 'settled'
                            : c.shipmentRecovery
                            ? (c.shipmentRecovery.siteId ? 'returning_cargo' : 'waiting_for_recovery')
                            : c.shipmentCapacityWait
                            ? 'waiting_warehouse_capacity'
                            : c.status,
                    ...(c.shipmentRecovery ? { reason: c.shipmentRecovery.reason }
                        : c.shipmentCapacityWait ? { reason: 'destination_full' } : {}),
                    ...(c.shipmentReplans ? { routeReplans: c.shipmentReplans } : {}),
                },
            } : {}),
            x: r4(c.x),
            y: r4(c.y),
            targetX: r4(c.targetX),
            targetY: r4(c.targetY),
        })),
        transportFleet: buildTransportFleetSnapshot(battlefield, battlefield._lastStateRef),
        groundEquipmentOrders: battlefield.groundEquipmentOrders.map((order) => ({
            id: order.id, factionId: order.factionId, siteId: order.siteId, mode: order.mode,
            progress: Math.round(order.elapsed / Math.max(0.1, order.duration) * 100),
        })),
        pioneerMissions: battlefield.pioneerMissions.map((m) => ({
            id: m.id,
            factionId: m.factionId,
            status: m.status,
            progress: m.status === 'building'
                ? Math.round(Math.min(1, m.buildElapsedSec / Math.max(0.1, m.buildDurationSec)) * 100) / 100
                : 0,
            targetX: r4(m.targetX),
            targetY: r4(m.targetY),
        })),
        factionTotals,
        corps,
        factionIntel,
        zombieCount: zCount,
        zombieOutbreakActive: Boolean(battlefield._zombieOutbreakActive && zCount > 0),
    };
    battlefield._summaryCache = snap;
    battlefield._summaryCacheKey = cacheKey;
    return snap;
}

export function findUnitIdxByUid(battlefield, uid) {
    const targetUid = Number(uid) >>> 0;
    if (!targetUid) return -1;
    for (let i = 0; i < battlefield.capacity; i += 1) {
        if (battlefield.alive[i] && battlefield.unitUid[i] === targetUid) return i;
    }
    return -1;
}

export function pickUnitAtPlane(battlefield, px, py, maxDist = 0.016) {
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    let bestIdx = -1;
    let bestD2 = maxDist * maxDist;
    for (let i = 0; i < battlefield.capacity; i += 1) {
        if (!battlefield.alive[i]) continue;
        if (battlefield.embarkedFerryId?.[i] >= 0) continue;
        const dx = battlefield.x[i] - px;
        const dy = battlefield.y[i] - py;
        const d2 = dx * dx + dy * dy;
        if (d2 <= bestD2) {
            bestD2 = d2;
            bestIdx = i;
        }
    }
    if (bestIdx < 0) return null;
    return {
        unitIdx: bestIdx,
        unitUid: battlefield.unitUid[bestIdx],
        dist: Math.sqrt(bestD2),
    };
}

export function getUnitDetailSnapshot(battlefield, unitIdx, state = null) {
    const idx = Number(unitIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= battlefield.capacity || !battlefield.alive[idx]) {
        return null;
    }
    const fIdx = battlefield.factionIdx[idx];
    const factionId = battlefield.factionIds[fIdx] || null;
    const role = battlefield.role[idx];
    const eraIndex = battlefield.unitEra[idx] ?? 3;
    const spec = getEraRoleSpec(role, eraIndex);
    const eraDef = getEraDefinition(eraIndex);
    const hp = Math.max(0, Math.round(battlefield.hp[idx] || 0));
    const maxHp = Math.max(1, Math.round(battlefield.maxHp[idx] || spec.hp || 100));
    const ammo = Math.max(0, Math.round(battlefield.ammo[idx] || 0));
    const trip = battlefield.supplyTrips.get(idx);
    const share = battlefield.supplyShares.find(event => event.from === idx && event.fromUid === battlefield.unitUid[idx]
        || event.to === idx && event.toUid === battlefield.unitUid[idx]);
    let supplyPhase = trip?.phase ?? null;
    if (trip?.convoyId != null) supplyPhase = trip.phase === 'loading' ? 'collecting' : 'approaching';
    if (share) supplyPhase = share.from === idx ? 'sharing' : 'receiving';
    const maxAmmo = Math.max(0, Math.round(battlefield.maxAmmo[idx] || spec.maxAmmo || 0));
    const morale = Math.max(0, Math.min(1, Number(battlefield.morale[idx]) || 0));
    const vetRank = battlefield.veteranRank[idx] || 0;
    const traitFlags = battlefield.traitFlags[idx] || 0;
    const hitRate = unitAccuracy(battlefield, idx, spec);
    const cId = battlefield.corpsId[idx] ?? -1;
    const workMaterialOrder = battlefield.workMaterialOrdersByUnit.get(idx);
    const project = battlefield.taskState[idx] === TASK.WORKER_BUILD_OR_REPAIR && !workMaterialOrder
        ? (state ?? battlefield._lastStateRef)?.worldSites?.byId?.[battlefield.taskTargetSiteId[idx]] : null;
    const harvest = currentHarvest(battlefield, idx);
    const approach = harvest?.approach;
    const delivering = (battlefield.taskState[idx] === TASK.CIV_HAUL_HARVEST
        || battlefield.taskState[idx] === TASK.CIV_UNLOAD_HARVEST) && approach?.siteId === battlefield.taskTargetSiteId[idx];
    const door = harvest?.bayKey && battlefield.receivingBays.get(harvest.bayKey);
    const corps = cId >= 0 ? battlefield.corpsById.get(cId) : null;
    const commanding = isCorpsCaptain(battlefield, idx);
    const post = getAssignedGarrisonPost(battlefield, corps, idx);
    const garrisonCover = corps?.defense?.coverTask;
    const isZombie = role === BATTLEFIELD_ROLES.ZOMBIE || factionId === ZOMBIE_FACTION_ID;
    const isNeutral = factionId === SANDBOX_NEUTRAL_FACTION_ID;
    const traits = [];
    if ((traitFlags & UNIT_TRAITS.BRAVE) !== 0) traits.push({ key: 'brave', zh: '勇猛', en: 'Brave' });
    if ((traitFlags & UNIT_TRAITS.CAUTIOUS) !== 0) traits.push({ key: 'cautious', zh: '谨慎', en: 'Cautious' });
    if ((traitFlags & UNIT_TRAITS.DILIGENT) !== 0) traits.push({ key: 'diligent', zh: '勤劳', en: 'Diligent' });
    if ((traitFlags & UNIT_TRAITS.SHARPSHOOTER) !== 0) traits.push({ key: 'sharpshooter', zh: '神射手', en: 'Sharpshooter' });

    const factionObj = factionId ? (state?.factions?.[factionId] || null) : null;
    const factionName = isZombie
        ? '丧尸狂潮'
        : (isNeutral ? '中立' : factionObj?.name || factionId || '未知势力');
    const factionEnName = isZombie
        ? 'Zombie Horde'
        : (isNeutral ? 'Neutral' : factionObj?.enName || factionObj?.name || factionId || 'Unknown');
    const factionColor = isZombie ? '#84cc16' : (isNeutral ? '#94a3b8' : factionObj?.color || '#38bdf8');
    const dimensions = getGroundUnitDimensions(role, eraIndex);
    const embarkedId = battlefield.embarkedFerryId[idx];
    const carrier = embarkedId >= 0 ? battlefield.convoys.find((convoy) => convoy.id === embarkedId) : null;
    const speed = carrier ? movementSpeedMetres(carrier.vx ?? 0, carrier.vy ?? 0)
        : movementSpeedMetres(battlefield.vx[idx], battlefield.vy[idx]);
    const wound = getMedicalWound(battlefield, idx);
    const responder = battlefield.medicalResponders?.get(idx);
    const repair = getGroundRepairJob(battlefield, idx);
    const technician = battlefield.repairTechnicians?.get(idx);
    const operators = spec.isVehicle && !spec.isMounted ? battlefield.equipmentCrews?.get(idx) : null;

    return {
        unitIdx: idx,
        unitUid: battlefield.unitUid[idx],
        taskStatus: describeUnitTask(battlefield, state, idx),
        name: battlefield.unitName[idx] || formatInfectedZombieName('', battlefield.unitUid[idx]),
        alive: true,
        factionId,
        factionIdx: fIdx,
        factionName,
        factionEnName,
        factionColor,
        isZombie,
        role,
        roleKey: ROLE_KEY_BY_CODE[role] || 'rifleman',
        roleLabelZh: spec.zh || '士兵',
        roleLabelEn: spec.en || 'Unit',
        eraIndex,
        eraLabelZh: eraDef?.zh || '现代',
        eraLabelEn: eraDef?.shortEn || 'Modern',
        hp,
        maxHp,
        hpPct: Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100))),
        ammo,
        maxAmmo,
        supplyPhase,
        supplyConvoyId: trip?.convoyId ?? null,
        fuel: Math.round(battlefield.unitFuel[idx] * 100) / 100,
        crew: describeEquipmentCrew(battlefield, idx),
        ammoPct: maxAmmo > 0 ? Math.max(0, Math.min(100, Math.round((ammo / maxAmmo) * 100))) : 100,
        morale: Number(morale.toFixed(2)),
        moralePct: Math.round(morale * 100),
        suppressionPct: Math.round(Math.max(0, Math.min(1, battlefield.suppression[idx] || 0)) * 100),
        coverFirePhase: getUnitFieldCoverFirePhase(battlefield, idx),
        garrisonPost: post ? {
            x: post.x,
            y: post.y,
            reinforcedAtSec: post.reinforcedAtSec ?? null,
            lastCoverSiteId: post.coverSiteId ?? null,
            coverShortage: Boolean(post.coverGap && battlefield.simTimeSec - post.coverGap.observedAtSec < 0.6),
            coverWorkStatus: corps.defense.posts[garrisonCover?.postIndex] === post ? garrisonCover.status : null,
        } : null,
        fatiguePct: Math.round(Math.max(0, Math.min(1, battlefield.fatigue[idx] || 0)) * 100),
        stance: battlefield.stance?.[idx] || 0,
        stanceLabel: INFANTRY_STANCE_LABELS[battlefield.stance?.[idx] || 0] || INFANTRY_STANCE_LABELS[0],
        stanceHitBonusPct: Math.round(stanceHitBonus(battlefield.stance?.[idx] || 0) * 100),
        entrenchmentPct: Math.round(Math.max(0, Math.min(1, battlefield.entrenchment?.[idx] || 0)) * 100),
        coverBonusPct: Math.round(Math.max(0, Math.min(1, Math.max(
            battlefield.coverBonus[idx] || 0,
            battlefield.entrenchCover?.[idx] || 0,
            getUnitFieldCoverProtection(battlefield, idx),
        ))) * 100),
        kills: battlefield.killCount[idx] || 0,
        veteranRank: vetRank,
        hitRatePct: Math.round(hitRate * 100),
        lastRangedChancePct: battlefield.lastRangedChance[idx] ? Math.round(battlefield.lastRangedChance[idx] * 100) : null,
        tensionPct: Math.round(unitTension(battlefield, idx) * 100),
        hesitating: hesitationLeft(battlefield, idx) > 0,
        infectedCount: battlefield.infectedCount[idx] || 0,
        infectionBites: battlefield._getZombieExposure(idx),
        infectionBitesToTurn: ZOMBIE_BALANCE.bitesToTurn,
        speed: Number((spec.speed || 0).toFixed(4)),
        movementSpeedMetres: Number(speed.toFixed(1)),
        movementBounds: getMovementBounds(role, eraIndex, spec),
        crewFatiguePct: operators ? Math.round(crewFatigue(battlefield, operators) * 100) : null,
        marchSpeedMetres: getUnitMarchSpeed(role, eraIndex, spec),
        heightMetres: Number((dimensions.height * METRES_PER_WORLD_UNIT).toFixed(2)),
        workSpeedMult: spec.workSpeedMult ?? 1,
        harvestMult: spec.harvestMult ?? 1,
        passengerPhase: battlefield.passengerTransfersByUnit?.get(idx)?.phase ?? null,
        carrierMode: carrier?.mode ?? null,
        firing: battlefield.attackAnimPhase[idx] > 0,
        medical: wound ? { bleeding: Number((wound.bleedPerSec ?? 0).toFixed(2)), missingLimbs: wound.missingLimbs,
            fieldKit: wound.fieldKit, selfTreating: Boolean(wound.treatmentUntil), requested: Boolean(wound.requested),
            phase: medicalCarePhase(battlefield, idx, wound), aidRequest: wound.aidRequest?.reason ?? null,
            careBlock: wound.careBlock ?? null, approachBlocked: visibleAidRouteBlock(battlefield, state, wound),
            inHospital: wound.inHospital ?? null, transport: wound.transport ?? null,
            canUseFieldAidKit: canUseFieldAidKit(wound), recoveryMode: medicalRecoveryMode(wound),
            lightDutyCount: wound.lightDutyCount ?? 0 } : null,
        medicalResponder: responder ? { kits: responder.kits, smokes: responder.smokes,
            phase: responder.job?.phase ?? (responder.assist != null ? 'assisting' : responder.resupplyTrip ? 'resupply' : 'idle'),
            triage: responder.job?.phase === 'approach' && responder.job.triage ? { ...responder.job.triage } : null } : null,
        repair: spec.isVehicle && !spec.isMounted ? { damagePct: Math.round(groundVehicleDamageRatio(battlefield, idx) * 100),
            phase: repair?.phase ?? null, drivePct: Math.round(vehicleDamageDriveFactor(battlefield, idx) * 100) } : null,
        repairTechnician: technician ? { kits: technician.kits,
            phase: getGroundRepairJob(battlefield, technician.target)?.phase ?? null } : null,
        damage: Math.round(spec.damage || 0),
        range: Number((spec.range || 0).toFixed(4)),
        rangeMetres: [SANDTABLE_WORLD_H, SANDTABLE_WORLD_W].map((axis) => Math.round((spec.range || 0) * axis * METRES_PER_WORLD_UNIT)),
        armorTier: spec.armorTier ?? 1,
        penetrationTier: spec.penetrationTier ?? 1,
        fireIntervalSec: Number((spec.fireIntervalSec || 0.7).toFixed(2)),
        isMelee: Boolean(spec.isMelee),
        isVehicle: Boolean(spec.isVehicle),
        weaponKind: spec.weaponKind || 'rifle',
        meleeWeaponKind: spec.meleeWeaponKind || null,
        burstShots: Math.max(1, spec.burstShots || 1),
        behaviorStyle: spec.behaviorStyle || COMBAT_BEHAVIOR_STYLES.STANDARD,
        specialties: buildUnitSpecialties(spec, role, commanding),
        orderMode: battlefield.orderMode[idx] ?? 0,
        taskState: battlefield.taskState[idx] ?? 0,
        preparingTool: project?.status === 'constructing' && battlefield.taskTimer[idx] > CONSTRUCTION_PULSE_SEC + 1e-5
            ? getSiteConstructionStage(project.buildProgress) : null,
        carryKind: battlefield.carryKind[idx] ?? 0,
        harvest: harvest ? { id: harvest.id, source: harvest.siteId, resource: harvest.resource,
            amount: harvest.amount, destination: battlefield.taskTargetSiteId[idx],
            bayNumber: delivering && approach ? approach.index + 1 : null,
            phase: delivering && approach ? (door?.phase ?? (approach.waiting ? 'waiting' : 'approaching')) : null,
            ahead: delivering && approach ? (approach.ahead ?? 0) : 0 } : null,
        workMaterialOrder: workMaterialOrder?.unitUid === battlefield.unitUid[idx]
            ? describeWorkMaterialOrder(workMaterialOrder, battlefield)
            : null,
        corpsId: cId >= 0 ? cId : null,
        isCorpsCaptain: commanding,
        corpsName: corps?.name || null,
        traits,
        x: Number(battlefield.x[idx].toFixed(4)),
        y: Number(battlefield.y[idx].toFixed(4)),
        embarked: embarkedId >= 0,
    };
}
