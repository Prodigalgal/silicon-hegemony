import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { VEHICLE_EXIT_KINDS, VEHICLE_EXIT_THRESHOLD } from '@silicon-hegemony/core/game/battlefield/simulation/crewAccess.js';

export function collectVehicleEgress(sim) {
    if (!sim.vehicleEvacuations?.length) return null;
    const egress = new Map();
    for (const wreck of sim.vehicleEvacuations) {
        if (wreck.resolved) continue;
        for (const member of wreck.occupants ?? []) {
            const { index, uid, phase, progress, anchor } = member;
            if (!sim.alive[index] || sim.unitUid[index] !== uid) continue;
            if (phase === 'clearing') egress.set(index, { phase });
            else if (phase === 'exiting' && anchor && progress >= VEHICLE_EXIT_THRESHOLD
                && sim.embarkedFerryId[index] === wreck.cabinId) {
                egress.set(index, { phase, anchor, mountHeight: wreck.vehicleGeometry?.mountHeight ?? 1.15 });
            }
        }
    }
    return egress;
}

export function sampleVehicleEgress(egress, x, y) {
    if (egress?.phase !== 'exiting') return null;
    const { hatchPoint, dropPoint, kind } = egress.anchor;
    const dx = dropPoint[0] - hatchPoint[0];
    const dy = dropPoint[1] - hatchPoint[1];
    const ratio = ((x - hatchPoint[0]) * dx + (y - hatchPoint[1]) * dy) / (dx * dx + dy * dy || 1);
    const progress = Math.max(0, Math.min(1, ratio));
    return {
        x: hatchPoint[0] + dx * progress,
        y: hatchPoint[1] + dy * progress,
        climb: 1 - progress,
        lift: kind === VEHICLE_EXIT_KINDS.OPEN ? 0 : metresToWorld(egress.mountHeight) * (1 - progress),
    };
}
