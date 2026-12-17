import { metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { isPassablePlanePoint, hasClearLandLine } from '../continuousPathfinding.js';
import { IMPACT_KINDS, IMPACT_SURFACES } from '../projectiles/projectileCatalog.js';
import { detachEquipmentCrew } from './equipmentCrew.js';
import { knockDownUnit } from './ragdollEvents.js';
import { VEHICLE_FAILURE, VEHICLE_FIRE_WINDOW_SEC } from './vehicleDamageSeverity.js';
import { recordMedicalTrauma } from './medicalWounds.js';

function present(sim, member) {
    return sim.alive[member.index] && sim.unitUid[member.index] === member.uid;
}

export function snapshotOccupiedCrew(sim, key) {
    const crew = sim.equipmentCrews?.get(key);
    return (crew?.members ?? []).filter((member) => member && (member.phase === 'seated' || member.phase === 'mounting'
        || (member.phase === 'dismounting' && member.progress > 0)))
        .map((member) => ({ index: member.index, uid: member.uid, exposure: member.phase === 'seated' ? 1 : 0.45 }));
}

function exitPoint(state, wreck, seat) {
    const angles = [Math.PI * 0.64, -Math.PI * 0.64, Math.PI, Math.PI * 0.38, -Math.PI * 0.38];
    for (let i = 0; i < angles.length; i += 1) {
        const angle = wreck.yaw + angles[(seat + i) % angles.length];
        const distance = metresToWorld((wreck.exitDistance ?? 3.4) + Math.floor(seat / 4) * 0.56);
        const point = [wreck.x + Math.sin(angle) * distance / SANDTABLE_WORLD_W, wreck.y + Math.cos(angle) * distance / SANDTABLE_WORLD_H];
        if (isPassablePlanePoint(state.campaignMap, ...point)
            && hasClearLandLine(state.campaignMap, wreck.x, wreck.y, ...point, 0)) return point;
    }
    return null;
}

export function applyWreckOccupantDamage(sim, member, wreck, fraction, { eject = false, point = null } = {}) {
    if (!present(sim, member)) return 'absent';
    const unit = member.index;
    const variation = 0.92 + ((member.uid * 17) % 11) * 0.014;
    const injury = Math.min(2, fraction * (member.exposure ?? 1) * variation);
    const direction = wreck.yaw + (member.uid % 2 ? 0.95 : -0.95);
    sim.embarkedFerryId[unit] = -1;
    sim.passengerTransfersByUnit.delete(unit);
    sim.lastHitDirX[unit] = Math.sin(direction);
    sim.lastHitDirY[unit] = Math.cos(direction);
    sim.lastHitSeverity[unit] = Math.min(1, injury);
    sim.hp[unit] = Math.max(0, sim.hp[unit] - sim.maxHp[unit] * injury);
    if (sim.hp[unit] > 0) recordMedicalTrauma(sim, unit, sim.maxHp[unit] * injury, eject);
    if (point) {
        sim.x[unit] = sim.prevX[unit] = sim.homeX[unit] = sim.goalX[unit] = point[0];
        sim.y[unit] = sim.prevY[unit] = sim.homeY[unit] = sim.goalY[unit] = point[1];
        sim._unitPatrolPath.delete(unit);
    }
    if (sim.hp[unit] <= 0) {
        sim.killUnit(unit, wreck.killerIdx, { launch: eject ? 4.2 : 0, liftMetres: wreck.liftMetres ?? 0 });
        return 'killed';
    }
    sim.suppression[unit] = Math.max(sim.suppression[unit], Math.min(1, injury * 1.7));
    sim.morale[unit] = Math.max(0.08, sim.morale[unit] - injury * 0.39);
    if (eject && injury >= 0.27) {
        knockDownUnit(sim, unit, 1.5 + injury * 2, 0.3);
    }
    return injury >= 0.27 ? 'wounded' : 'escaped';
}

function explosion(sim, wreck) {
    sim.projectiles.spawnImpact({ kind: IMPACT_KINDS.ARTILLERY_BLAST, surface: IMPACT_SURFACES.VEHICLE,
        factionIdx: wreck.factionIdx, x: wreck.x, y: wreck.y, z: 0.005, duration: 0.95, radius: 0.013 });
}

export function beginGroundCrewEvacuation(sim, state, key, wreck, occupants = snapshotOccupiedCrew(sim, key)) {
    const crew = sim.equipmentCrews?.get(key);
    if (crew) detachEquipmentCrew(sim, state, key);
    if (wreck.failure === VEHICLE_FAILURE.CATASTROPHIC) {
        for (const member of occupants) applyWreckOccupantDamage(sim, member, wreck, 1.32, { eject: true });
        return;
    }
    if (occupants.length === 0 && wreck.failure !== VEHICLE_FAILURE.BURNING) return;
    const startSec = sim.simTimeSec;
    for (const [seat, member] of occupants.entries()) {
        if (!present(sim, member)) continue;
        sim.x[member.index] = sim.prevX[member.index] = wreck.x;
        sim.y[member.index] = sim.prevY[member.index] = wreck.y;
        sim.embarkedFerryId[member.index] = crew?.cabinId ?? wreck.convoyId;
        member.exitAt = startSec + 0.65 + seat * 0.58;
    }
    sim.vehicleEvacuations.push({ ...wreck, occupants, startedAt: startSec, deadline: startSec + VEHICLE_FIRE_WINDOW_SEC });
    sim.summaryRevision += 1;
}

export function stepGroundCrewEvacuations(sim, state) {
    for (let i = sim.vehicleEvacuations.length - 1; i >= 0; i -= 1) {
        const wreck = sim.vehicleEvacuations[i];
        const detonating = wreck.failure === VEHICLE_FAILURE.BURNING && sim.simTimeSec >= wreck.deadline;
        for (const [seat, member] of wreck.occupants.entries()) {
            if (member.result) continue;
            if (!present(sim, member)) {
                member.result = 'absent';
                continue;
            }
            if (detonating) member.result = applyWreckOccupantDamage(sim, member, wreck, 1.22, { eject: true });
            else if (sim.simTimeSec >= member.exitAt) {
                const point = exitPoint(state, wreck, seat);
                if (point || wreck.failure === VEHICLE_FAILURE.DISABLED) {
                    member.result = applyWreckOccupantDamage(sim, member, wreck, wreck.failure === VEHICLE_FAILURE.BURNING ? 0.23 : 0.07, { point });
                }
            }
        }
        if (detonating) explosion(sim, wreck);
        if (detonating || (wreck.failure === VEHICLE_FAILURE.DISABLED && wreck.occupants.every((member) => member.result))) {
            sim.vehicleEvacuations.splice(i, 1);
            sim.summaryRevision += 1;
        }
    }
}
