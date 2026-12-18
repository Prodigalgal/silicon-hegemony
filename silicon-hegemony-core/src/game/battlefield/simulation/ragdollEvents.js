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

// An unsettled wave owns the vehicle's movement until its landing is applied.
// This read-only check must not complete that landing inside a damage pass.
export function ownsVehicleWaveMotion(sim, unit) {
    const event = sim.impactRecoveryByUnit?.get(unit);
    return event?.kind === 'vehicle-wave' && event.uid === sim.unitUid?.[unit];
}

export function isUnitRecoveringFromImpact(sim, unit) {
    const event = sim.impactRecoveryByUnit?.get(unit);
    if (!event) return false;
    if (event.uid === sim.unitUid[unit]) {
        if (event.untilSec > sim.simTimeSec) return true;
        if (sim.alive[unit]) {
            if (event.landing) {
                [sim.x[unit], sim.y[unit]] = event.landing;
                [sim.prevX[unit], sim.prevY[unit]] = event.landing;
                sim.vx[unit] = sim.vy[unit] = 0;
            }
            // Covers a blocked landing and residual motion from a restored
            // frame or a separate legacy hit path during the recovery.
            if (event.kind === 'vehicle-wave') resetImpactMotion(sim, unit);
        }
    }
    sim.impactRecoveryByUnit.delete(unit);
    return false;
}

// Reject off-board, water and obstructed destinations instead of clamping a
// unit through a barrier. A rejected path still permits a reaction in place.
function waveLanding(sim, unit, dx, dy, travel) {
    const x = sim.x[unit], y = sim.y[unit];
    const tx = dx * SANDTABLE_WORLD_W, ty = dy * SANDTABLE_WORLD_H;
    const length = Math.hypot(tx, ty);
    const map = sim._lastStateRef?.campaignMap;
    if (!map || !Number.isFinite(length) || length < 1e-7 || !(travel > 0)) return null;
    const landing = [x + travel * tx / length / SANDTABLE_WORLD_W, y + travel * ty / length / SANDTABLE_WORLD_H];
    return isPassablePlanePoint(map, ...landing) && hasClearLandLine(map, x, y, ...landing, 0) ? landing : null;
}

function resetImpactMotion(sim, unit) {
    sim.vx[unit] = sim.vy[unit] = 0;
    sim.knockbackX[unit] = sim.knockbackY[unit] = 0;
}

// Unit rebinding and completion are handled by the same recovery map as a
// foot knockdown, but a live vehicle is never replaced with a ragdoll mesh.
export function startVehicleWaveRecovery(sim, unit, dx, dy, side, tier) {
    if (!sim.impactRecoveryByUnit || isUnitRecoveringFromImpact(sim, unit)) return false;
    const flip = tier === 'flip', hop = tier === 'hop';
    const travel = flip ? 0.018 : (hop ? 0.009 : 0);
    sim.impactRecoveryByUnit.set(unit, { kind: 'vehicle-wave', uid: sim.unitUid[unit],
        startedSec: sim.simTimeSec, untilSec: sim.simTimeSec + (flip ? 1.08 : (hop ? 0.76 : 0.46)),
        side, tier, landing: waveLanding(sim, unit, dx, dy, travel) });
    resetImpactMotion(sim, unit);
    sim.summaryRevision += 1;
    return true;
}

export function knockDownUnit(sim, unit, launch, liftMetres = 0.18) {
    if (!sim.impactRecoveryByUnit || isUnitRecoveringFromImpact(sim, unit)) return;
    const role = getEraRoleSpec(sim.role[unit], sim.unitEra[unit]);
    if (role.isVehicle || role.isMounted || sim.embarkedFerryId[unit] >= 0) return;
    recordRagdollEvent(sim, unit, { fatal: false, launch, liftMetres });
    const landing = waveLanding(sim, unit, sim.lastHitDirX[unit], sim.lastHitDirY[unit], metresToWorld(launch * 0.42));
    sim.impactRecoveryByUnit.set(unit, { uid: sim.unitUid[unit], untilSec: sim.simTimeSec + 1.37, landing });
    resetImpactMotion(sim, unit);
    sim.summaryRevision += 1;
}
