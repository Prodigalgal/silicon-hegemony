import { getEraRoleSpec } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { hasClearLandLine, isPassablePlanePoint } from '../continuousPathfinding.js';

const EVENT_LIMIT = 128;

export function recordRagdollEvent(sim, unit, { fatal = true, launch = 0, liftMetres = 0 } = {}) {
    const role = sim.role[unit];
    const era = sim.unitEra[unit];
    const spec = getEraRoleSpec(role, era);
    if (spec.isVehicle || spec.isMounted || !sim.ragdollEvents) return;
    sim.ragdollEvents.push({
        id: sim.nextRagdollEventId++, uid: sim.unitUid[unit], unit, role, era, factionIdx: sim.factionIdx[unit],
        x: sim.x[unit], y: sim.y[unit], yaw: sim.yaw[unit], vx: sim.vx[unit], vy: sim.vy[unit],
        impulseX: sim.lastHitDirX[unit], impulseY: sim.lastHitDirY[unit],
        severity: sim.lastHitSeverity[unit], timeSec: sim.simTimeSec, fatal, launch, liftMetres,
        missingLimbs: sim.medicalWoundsByUnit?.get(unit)?.missingLimbs ?? 0,
    });
    if (sim.ragdollEvents.length > EVENT_LIMIT) sim.ragdollEvents.shift();
}

export function isUnitRecoveringFromImpact(sim, unit) {
    const event = sim.impactRecoveryByUnit?.get(unit);
    if (!event) return false;
    if (event.uid === sim.unitUid[unit] && event.untilSec > sim.simTimeSec) return true;
    if (event.uid === sim.unitUid[unit] && event.landing && sim.alive[unit]) {
        [sim.x[unit], sim.y[unit]] = event.landing;
        [sim.prevX[unit], sim.prevY[unit]] = event.landing;
        sim.vx[unit] = sim.vy[unit] = 0;
    }
    sim.impactRecoveryByUnit.delete(unit);
    return false;
}

export function knockDownUnit(sim, unit, launch, liftMetres = 0.18) {
    if (!sim.impactRecoveryByUnit || isUnitRecoveringFromImpact(sim, unit)) return;
    const role = getEraRoleSpec(sim.role[unit], sim.unitEra[unit]);
    if (role.isVehicle || role.isMounted || sim.embarkedFerryId[unit] >= 0) return;
    recordRagdollEvent(sim, unit, { fatal: false, launch, liftMetres });
    const dx = sim.lastHitDirX[unit] * SANDTABLE_WORLD_W;
    const dy = sim.lastHitDirY[unit] * SANDTABLE_WORLD_H;
    const distance = Math.hypot(dx, dy);
    const offset = metresToWorld(launch * 0.42) / Math.max(1e-5, distance);
    const x = sim.x[unit], y = sim.y[unit];
    const landing = [x + dx * offset / SANDTABLE_WORLD_W, y + dy * offset / SANDTABLE_WORLD_H];
    const map = sim._lastStateRef?.campaignMap;
    sim.impactRecoveryByUnit.set(unit, { uid: sim.unitUid[unit], untilSec: sim.simTimeSec + 1.37,
        landing: map && isPassablePlanePoint(map, ...landing) && hasClearLandLine(map, x, y, ...landing, 0) ? landing : null });
    sim.vx[unit] = sim.vy[unit] = 0;
    sim.knockbackX[unit] = sim.knockbackY[unit] = 0;
    sim.summaryRevision += 1;
}
