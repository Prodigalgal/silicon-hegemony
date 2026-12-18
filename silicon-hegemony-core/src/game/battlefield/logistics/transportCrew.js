import { getTransportCrewStations } from '../equipmentCrewCatalog.js';
import { getSurfaceConvoyBodyScale } from '../battlefieldVehicleBounds.js';
import { attachEquipmentCrew, detachEquipmentCrew, equipmentLacksCrew } from '../simulation/equipmentCrew.js';

const TRANSPORT_STEP_HEIGHT = { road: 1.15, rail: 1.42, sea: 0.72, air: 2.35 };

export function assignTransportCrew(sim, convoy, requiresCrew, entry) {
    if (!requiresCrew) return;
    const stations = getTransportCrewStations(convoy.mode, convoy.eraIndex);
    if (stations.length === 0) return;
    convoy.crewKey = `transport:${convoy.id}`;
    attachEquipmentCrew(sim, convoy.crewKey, { stations, enclosed: true }, {
        factionIdx: convoy.factionIdx, civilianOperators: true, transportId: convoy.id,
        acceptsFarmingOperators: convoy.purpose === 'road_troops',
        mountHeight: TRANSPORT_STEP_HEIGHT[convoy.mode],
        ...(convoy.mode === 'road' && convoy.eraIndex >= 2 ? { cabScale: getSurfaceConvoyBodyScale(convoy) } : {}),
        ...(convoy.mode === 'road' && convoy.eraIndex <= 1 ? {
            cartScale: getSurfaceConvoyBodyScale(convoy), parkingYardSiteId: convoy.homeParkingSiteId,
        } : {}),
        openPlatform: convoy.eraIndex <= 1 && (convoy.mode === 'road' || convoy.mode === 'sea'),
        anchor: { x: convoy.x, y: convoy.y, yaw: convoy.yaw ?? 0 }, entry,
        musterRadius: 230, halfWidth: 1.7, halfLength: 2.4,
    });
}

export function waitForTransportCrew(sim, state, convoy) {
    if (!convoy.crewKey) return false;
    if (convoy.vehicleLossRecorded || convoy.status === 'crashing') {
        detachEquipmentCrew(sim, state, convoy.crewKey, { lost: true });
        return false;
    }
    const crew = sim.equipmentCrews.get(convoy.crewKey);
    if (!crew || equipmentLacksCrew(sim, convoy.crewKey)) {
        convoy.vx = convoy.vy = 0;
        return true;
    }
    crew.anchor = { x: convoy.x, y: convoy.y, yaw: convoy.yaw };
    if (convoy.vx || convoy.vy) {
        crew.underway = true;
        crew.entry = null;
    }
    return false;
}
