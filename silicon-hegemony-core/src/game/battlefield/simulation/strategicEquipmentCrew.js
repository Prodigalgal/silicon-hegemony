import { getStrategicCrewStations } from '../equipmentCrewCatalog.js';
import { clampToPassablePlanePoint, isPassablePlanePoint } from '../continuousPathfinding.js';
import { attachEquipmentCrew, fillStartingEquipmentCrew, relocateAircraftCrew } from './equipmentCrew.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { metresToWorld } from '../../physicalScale.js';
import { offsetInPlane } from '../navigation/planarCourse.js';
import { buildAirfieldParkingRoster } from '../../missions/airNaval/airfieldParking.js';

const aircraftEntry = {
    fighter_aircraft: [2.1, 3.3, 1.85],
    carrier_fighter: [2.3, 3.25, 1.92],
    bomber_aircraft: [3.3, 4.6, 2.4],
    helicopter: [2.4, 1.1, 0.86],
};

export function syncStrategicEquipmentCrews(sim, state) {
    if (!state.pixelSandboxEnabled) return;
    const entities = state.totalWarSandbox?.entities?.byId;
    const revision = state.worldSites?.structureRevision ?? state.worldSites?.revision;
    if (!entities || (sim._crewEntitiesRef === entities && sim._crewSitesRevision === revision)) return;
    sim._crewEntitiesRef = entities;
    sim._crewSitesRevision = revision;
    let parking = null;
    for (const entity of Object.values(entities)) {
        if (!entity.metadata?.physicalUnit || entity.hp <= 0) continue;
        const existing = sim.equipmentCrews.get(entity.id);
        if (existing && (!aircraftEntry[entity.type] || entity.missionId || entity.spatial?.carrierId
            || (existing.aircraftStand?.parkingBay === entity.spatial?.airfieldParkingBay
                && (!entity.spatial?.airfieldParkingBay || existing.aircraftStand?.planeX === entity.spatial?.planeX
                    && existing.aircraftStand?.planeY === entity.spatial?.planeY)))) continue;
        const stations = getStrategicCrewStations(entity.type);
        if (stations.length === 0) continue;
        const assemblySiteId = entity.metadata.crewAssemblySiteId;
        if (!existing && !assemblySiteId && !sim.staffStartingStrategicUnits) continue;
        const site = state.worldSites?.byId?.[assemblySiteId];
        if (assemblySiteId && !entity.spatial?.carrierId && (!site || site.ownerFactionId !== entity.factionId || site.status !== 'operational')) continue;
        if (aircraftEntry[entity.type]) parking ??= buildAirfieldParkingRoster(state.campaignMap, state.worldSites, state.totalWarSandbox);
        const station = parking?.get(entity.id);
        const position = station?.stand ?? entity.spatial ?? state.campaignMap.regionsById?.[entity.territoryId];
        if (!Number.isFinite(position?.planeX) || !Number.isFinite(position?.planeY)) continue;
        const { planeX: x, planeY: y, headingX, headingY } = position;
        const yaw = Number.isFinite(position.yaw) ? position.yaw : Math.atan2(headingX || 0, headingY || 0);
        let entry = null;
        const cockpit = station?.stand && aircraftEntry[entity.type];
        if (cockpit && !station.aboard) {
            const [beside, forward] = cockpit;
            const hatch = offsetInPlane(offsetInPlane([x, y], yaw, forward), yaw - Math.PI / 2, beside);
            entry = isPassablePlanePoint(state.campaignMap, ...hatch) ? hatch : clampToPassablePlanePoint(state.campaignMap, ...hatch, 3);
        } else if (site && !station?.aboard) {
            const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap });
            const direction = Math.abs(x - site.planeX) + Math.abs(y - site.planeY) > 1e-5
                ? Math.atan2(site.planeY - y, site.planeX - x) : Math.PI;
            entry = clampToPassablePlanePoint(state.campaignMap,
                ...getSiteFootprintWorkPoint(footprint, direction, metresToWorld(2.2)), 9);
        }
        if (existing) {
            if (station?.stand) relocateAircraftCrew(sim, state, existing, station.stand, entry);
            continue;
        }
        const crew = attachEquipmentCrew(sim, entity.id, { stations, enclosed: true }, {
            factionIdx: sim.registerFaction(entity.factionId), strategic: true, aircraftStand: station?.stand ?? null,
            siteId: site?.id ?? station?.site?.id, civilianOperators: true, musterRadius: 260,
            mountHeight: cockpit?.[2] ?? 1.3,
            era: entity.metadata.eraIndex ?? state.factions?.[entity.factionId]?.era?.index ?? 3,
            anchor: { x, y, yaw }, entry,
        });
        if (!assemblySiteId) fillStartingEquipmentCrew(sim, state, entity.id, crew);
    }
}

export function hasOperationalStrategicCrew(state, entity) {
    if (!state.pixelSandboxEnabled) return true;
    const crew = state.battlefieldSummary?.strategicCrews?.[entity.id];
    return crew ? crew.aboard === crew.required && !crew.accessOpen : !entity.metadata?.crewAssemblySiteId;
}
