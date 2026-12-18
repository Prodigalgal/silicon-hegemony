import { getEraRoleSpec } from '../../eraCatalog.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { PROJECTILE_KINDS } from '../projectiles/projectileCatalog.js';
import { isUnitIndoors } from '../society/residentialVisits.js';
import { isUnitRecoveringFromImpact, knockDownUnit, startVehicleWaveRecovery } from './ragdollEvents.js';

// An authored game reaction. This file never deals damage or changes projectile flight.
export function hasArcadeWave(pool, index) {
    if (!(pool.splashRadius?.[index] > 0)) return false;
    const kind = pool.kind[index];
    return kind === PROJECTILE_KINDS.BOULDER || kind === PROJECTILE_KINDS.ARTILLERY_SHELL
        || kind === PROJECTILE_KINDS.AT_ROCKET || kind === PROJECTILE_KINDS.DRONE_MISSILE
        || kind === PROJECTILE_KINDS.AA_MISSILE || pool.isMissile?.[index] === 1;
}

function unavailable(sim, slot, uid) {
    if (sim.embarkedFerryId?.[slot] >= 0 || isUnitIndoors(sim.residentialVisits?.get(slot))) return true;
    const member = sim.equipmentCrewByUnit?.get(slot);
    if (member && member.uid === uid && member.phase !== 'clearing') return true;
    if (sim.passengerTransfersByUnit?.has(slot)) return true;
    const wound = sim.medicalWoundsByUnit?.get(slot);
    if (wound && wound.uid === uid && (wound.carriedBy != null || wound.inHospital || wound.awaitingLift
        || wound.roadTransportId != null || wound.treatmentUntil || wound.fieldAidUntil > sim.simTimeSec)) return true;
    const responder = sim.medicalResponders?.get(slot);
    return Boolean(responder && responder.uid === uid && responder.job);
}

// The existing per-hit HP falloff is authoritative. Position in the game's
// own effect radius picks an animation beat, not a second damage amount.
export function applyArcadeWave(sim, slot, ratio, dx, dy, fallbackX, fallbackY) {
    if (!sim.impactRecoveryByUnit || !sim.alive?.[slot] || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) return false;
    const uid = sim.unitUid?.[slot];
    if (!uid || !Number.isFinite(sim.simTimeSec) || unavailable(sim, slot, uid) || isUnitRecoveringFromImpact(sim, slot)) return false;
    const role = sim.role[slot];
    const spec = getEraRoleSpec(role, sim.unitEra?.[slot] ?? 3);
    if (spec.isMounted || spec.isTowed || spec.knockbackImmune) return false;
    if (ratio > 0.82) return false;
    // Stable heading even on the exact centre or a stationary, reloaded event.
    if (Math.hypot(dx, dy) < 1e-7) { dx = fallbackX; dy = fallbackY; }
    let len = Math.hypot(dx, dy);
    if (!Number.isFinite(len) || len < 1e-7) { dx = uid % 2 === 0 ? 1 : -1; dy = 0; len = 1; }
    dx /= len; dy /= len;
    if (spec.isVehicle) {
        const light = role === BATTLEFIELD_ROLES.CHARIOT;
        const tier = light && ratio <= 0.33 ? 'flip' : (ratio <= 0.53 ? 'hop' : 'rock');
        const yaw = sim.yaw?.[slot] || 0;
        const sideDot = dx * Math.cos(yaw) - dy * Math.sin(yaw);
        const side = Math.abs(sideDot) < 1e-6 ? (uid % 2 === 0 ? 1 : -1) : Math.sign(sideDot);
        return startVehicleWaveRecovery(sim, slot, dx, dy, side, tier);
    }
    const strength = (1 - ratio) * (1 - 0.5 * (spec.knockbackResist || 0));
    if (strength < 0.25) return false;
    sim.lastHitDirX[slot] = dx;
    sim.lastHitDirY[slot] = dy;
    knockDownUnit(sim, slot, 1 + 2.8 * strength, 0.13 + 0.24 * strength);
    return sim.impactRecoveryByUnit.has(slot);
}
