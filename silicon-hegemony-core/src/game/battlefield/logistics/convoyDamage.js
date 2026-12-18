import { IMPACT_KINDS, IMPACT_SURFACES } from '../projectilePool.js';
import { recordTransportVehicleDestroyed } from '../transportFleet.js';
import { closeSettlementShipment } from './settlementCargo.js';
import { releasePassengerTransfer } from './passengerRampTransfer.js';
import { beginRoadTroopWreck } from './roadTroopWreck.js';
import { applyWreckOccupantDamage, beginGroundCrewEvacuation, snapshotOccupiedCrew } from '../simulation/vehicleOccupantSurvival.js';
import { classifyVehicleFailure, VEHICLE_FAILURE } from '../simulation/vehicleDamageSeverity.js';

/**
 * 对在途运输载具（公路马车/卡车、铁路专列、跨岛轮渡、运输机）施加敌方战火伤害：
 * - 若生命归零：永久扣除该势力实体交通工具保有量（`total -= 1, destroyed += 1`）；
 * - 空中运输机进入带火螺旋坠毁，地面/铁路/水上载具触发爆炸损毁（若渡船沉没，船上登船官兵同步蒙受灭顶战损）。
 */
export function applyConvoyCombatDamage(sim, convoy, damage, {
    impactKind = IMPACT_KINDS.SPARK,
    impactX = convoy?.x,
    impactY = convoy?.y,
    projectileKind = -1,
    impactYaw = 0,
    impactEnergy = false,
    explosive = impactKind === IMPACT_KINDS.ARTILLERY_BLAST,
    attackerIdx = -1,
    emitImpact = true,
} = {}) {
    if (!sim || !convoy || convoy.status === 'crashing') {
        return { hit: false, destroyed: false };
    }
    const dmg = Math.max(0, Number(damage) || 0);
    if (dmg <= 0) return { hit: false, destroyed: false };
    const maxHp = Number.isFinite(convoy.maxHp) && convoy.maxHp > 0 ? convoy.maxHp : 120;
    const curHp = Number.isFinite(convoy.hp) ? convoy.hp : maxHp;
    const failure = classifyVehicleFailure({ damage: dmg, hpBefore: curHp, maxHp, explosive });
    if (convoy.wreckEvacuation) {
        if (failure === VEHICLE_FAILURE.CATASTROPHIC) {
            convoy.wreckEvacuation.failure = failure;
            convoy.wreckEvacuation.deadline = sim.simTimeSec;
        }
        return { hit: true, destroyed: true, hp: 0, failure: convoy.wreckEvacuation.failure };
    }
    convoy.hp = Math.max(0, curHp - dmg);
    if (emitImpact) {
        sim.projectiles?.spawnImpact({
            kind: impactKind,
            projectileKind,
            surface: IMPACT_SURFACES.VEHICLE,
            yaw: impactYaw,
            isEnergy: impactEnergy,
            factionIdx: convoy.factionIdx,
            x: impactX,
            y: impactY,
            z: Math.max(0.004, Number.isFinite(convoy.z) ? convoy.z : 0.005),
            duration: 0.34,
            radius: 0.008,
        });
    }
    if (convoy.hp > 0) {
        return { hit: true, destroyed: false, hp: convoy.hp };
    }

    // 载具彻底被击毁：永久核销 1 辆/艘/架实体库存！
    recordTransportVehicleDestroyed(sim, convoy);
    closeSettlementShipment(sim, null, convoy, true, {
        action: convoy.status === 'pickup' || convoy.status === 'loading' ? 'release' : 'lost',
        reason: 'vehicle_destroyed',
    });
    const state = sim._lastStateRef;
    const wreck = { x: convoy.x, y: convoy.y, yaw: convoy.yaw || 0, factionIdx: convoy.factionIdx, convoyId: convoy.id, killerIdx: attackerIdx,
        failure, crew: snapshotOccupiedCrew(sim, convoy.crewKey) };
    if (state?.campaignMap && convoy.purpose === 'road_troops') {
        if (beginRoadTroopWreck(sim, state, convoy, wreck)) return { hit: true, destroyed: true, hp: 0, failure };
    } else if (state?.campaignMap && convoy.crewKey) {
        const hazard = convoy.mode === 'road' || convoy.mode === 'rail' ? wreck : { ...wreck, failure: VEHICLE_FAILURE.CATASTROPHIC };
        beginGroundCrewEvacuation(sim, state, convoy.crewKey, hazard);
    }

    if (convoy.mode === 'air') {
        if (convoy.passengerTransfer) releasePassengerTransfer(sim, convoy);
        if (Array.isArray(convoy.carriedUnitIndices) && convoy.carriedUnitIndices.length > 0) {
            for (let ku = 0; ku < convoy.carriedUnitIndices.length; ku += 1) {
                const u = convoy.carriedUnitIndices[ku];
                if (u >= 0 && u < sim.capacity && sim.alive[u]) {
                    applyWreckOccupantDamage(sim, { index: u, uid: sim.unitUid[u] }, { ...wreck, liftMetres: 8 }, 1.32, { eject: true });
                }
            }
            convoy.carriedUnitIndices = [];
            convoy.carriedUnitCount = 0;
        }
        convoy.status = 'crashing';
        convoy.crashAgeSec = 0;
        convoy.vx = Math.sin(convoy.yaw || 0) * (convoy.speed || 0.025) * 0.72;
        convoy.vy = Math.cos(convoy.yaw || 0) * (convoy.speed || 0.025) * 0.72;
        convoy.vz = -0.014;
        sim.summaryRevision += 1;
        return { hit: true, destroyed: true, hp: 0 };
    }

    // 公路/铁路/海上载具击毁：触发爆炸特效，若为沉没运兵渡船则清理船上官兵并解除登船状态
    if (convoy.mode === 'sea' && Array.isArray(convoy.carriedUnitIndices) && convoy.carriedUnitIndices.length > 0) {
        for (let k = 0; k < convoy.carriedUnitIndices.length; k += 1) {
            const u = convoy.carriedUnitIndices[k];
            const crossing = sim.passengerTransfersByUnit?.get(u);
            if (u >= 0 && u < sim.capacity && sim.alive[u]
                && (sim.embarkedFerryId?.[u] === convoy.id || crossing?.ramp)) {
                applyWreckOccupantDamage(sim, { index: u, uid: sim.unitUid[u], exposure: crossing?.ramp ? 0.45 : 1 }, wreck, 1.32, { eject: true });
            }
        }
        convoy.carriedUnitIndices = [];
        if (convoy.pioneerMissionId && Array.isArray(sim.pioneerMissions)) {
            const pmIdx = sim.pioneerMissions.findIndex((m) => m.id === convoy.pioneerMissionId);
            if (pmIdx >= 0) sim.pioneerMissions.splice(pmIdx, 1);
        }
    }
    if (convoy.passengerTransfer) releasePassengerTransfer(sim, convoy);

    if (failure === VEHICLE_FAILURE.CATASTROPHIC || convoy.mode === 'sea') sim.projectiles?.spawnImpact({
        kind: IMPACT_KINDS.ARTILLERY_BLAST,
        factionIdx: convoy.factionIdx,
        x: convoy.x,
        y: convoy.y,
        z: 0.005,
        duration: 0.95,
        radius: convoy.mode === 'sea' || convoy.mode === 'rail' ? 0.017 : 0.013,
    });
    const idx = Array.isArray(sim.convoys) ? sim.convoys.indexOf(convoy) : -1;
    if (idx >= 0) {
        sim.convoys.splice(idx, 1);
    }
    sim.summaryRevision += 1;
    return { hit: true, destroyed: true, hp: 0, failure };
}
