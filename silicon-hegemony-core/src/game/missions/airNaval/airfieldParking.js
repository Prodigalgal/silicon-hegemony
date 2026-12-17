import { AIRCRAFT_MOTION_PROFILES } from '../../formations/physicalFormationProfiles.js';
import { isPhysicalStrategicUnit } from '../../formations/formationCatalog.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, getSiteFootprintWorkPoint, getSitePlacementFootprints, siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { apronParkingPose, getAirfieldApron } from '../../sovereignty/sites/airfieldApronGeometry.js';
import { metresToWorld } from '../../physicalScale.js';
import { isPassablePlanePoint } from '../../battlefield/navigation/terrainPassability.js';
import { offsetInPlane, planeDistanceMetres } from '../../battlefield/navigation/planarCourse.js';
import { MISSION_STATUSES } from '../../sandboxSchema/sandboxTypes.js';
import { airfieldHasRunwayForProfile, fixedWingStand } from './formationFlightPlans.js';
import { canUseApronBay } from './fixedWingTaxiCourse.js';
import { deckStand, resolveCarrierDeck } from './carrierDeck.js';

const flying = new Set([MISSION_STATUSES.QUEUED, MISSION_STATUSES.PREPARING, MISSION_STATUSES.RUNNING, MISSION_STATUSES.PAUSED]);
const clearance = (profile) => 2 + Math.hypot(profile.dimensions[0], profile.dimensions[2]) * 0.5;
const pointOf = ({ planeX, planeY }) => [planeX, planeY];

export function isOperationalAirfield(site, factionId) {
    return site?.kind === WORLD_SITE_KINDS.AIRBASE && site.ownerFactionId === factionId
        && (site.hp ?? 1) > 0 && (site.status === 'operational' || (site.status === 'constructing' && site.wasOperational));
}

function findAirfields(entity, profile, campaignMap, sites) {
    const saved = sites[entity.spatial?.airfieldId ?? entity.metadata?.crewAssemblySiteId];
    const existing = isOperationalAirfield(saved, entity.factionId) ? saved : null;
    const source = entity.spatial ?? campaignMap.regionsById?.[entity.territoryId];
    if (!source) return existing ? [existing] : [];
    const departable = (site) => {
        if (profile.vertical || !airfieldHasRunwayForProfile(site, profile)) return profile.vertical;
        const apron = getAirfieldApron(site.runway);
        return !apron || canUseApronBay(apron, profile);
    };
    const candidates = Object.values(sites).filter((site) => site.regionId === entity.territoryId
        && site.id !== existing?.id && isOperationalAirfield(site, entity.factionId))
        .map((site) => ({ site, distance: planeDistanceMetres(pointOf(source), pointOf(site)), ready: departable(site) }))
        .sort((a, b) => Number(b.ready) - Number(a.ready) || a.distance - b.distance || a.site.id.localeCompare(b.site.id))
        .map(({ site }) => site);
    return existing ? [existing, ...candidates] : candidates;
}

function findUnpavedStand(entity, station, campaignMap, sites, parked) {
    const { site, profile } = station;
    const source = entity.spatial ?? campaignMap.regionsById?.[entity.territoryId];
    if (!source) return null;
    const footprint = site && getSiteFootprint(site, { campaignMap });
    const radius = clearance(profile);
    const neighbours = Object.values(sites).filter((other) => other.status !== 'ruined'
        && other.kind !== WORLD_SITE_KINDS.FARMLAND && other.kind !== WORLD_SITE_KINDS.LANDMINE
        && Math.abs(other.planeX - source.planeX) < 0.2 && Math.abs(other.planeY - source.planeY) < 0.2)
        .flatMap((other) => getSitePlacementFootprints(other, { campaignMap }));
    const safe = (center) => isPassablePlanePoint(campaignMap, ...center)
        && parked.every(({ position, extent }) => planeDistanceMetres(position, center) >= extent + radius)
        && neighbours.every((item) => siteFootprintDistance(item, ...center) >= metresToWorld(radius))
        && Array.from({ length: 8 }, (_, i) => i * Math.PI / 4)
            .every((yaw) => isPassablePlanePoint(campaignMap, ...offsetInPlane(center, yaw, radius)));
    const origin = pointOf(source);
    if ((!site || source.airfieldId === site.id) && safe(origin)) {
        return { planeX: origin[0], planeY: origin[1], yaw: source.yaw ?? 0 };
    }
    for (const extra of [0, 12, 24, 40, 62, 90, 120, 156]) {
        for (let i = 0; i < 16; i += 1) {
            const angle = i * Math.PI / 8;
            const position = footprint ? getSiteFootprintWorkPoint(footprint, angle, metresToWorld(radius + extra))
                : offsetInPlane(origin, angle, radius + extra);
            if (safe(position)) return { planeX: position[0], planeY: position[1], yaw: Math.PI / 2 - angle };
        }
    }
    return null;
}

function assignBay(station, site, apron, bay, claims, parked) {
    const key = `${site.id}:${bay}`;
    if (claims.has(key)) return false;
    const stand = apronParkingPose(apron, bay);
    claims.add(key);
    Object.assign(station, { site, apron, stand, canDepart: true });
    parked.push({ position: pointOf(stand), extent: clearance(station.profile) });
    return true;
}

export function buildAirfieldParkingRoster(campaignMap, worldSites, sandbox, extra = null) {
    const sites = worldSites?.byId ?? {};
    const entities = Object.values(sandbox?.entities?.byId ?? {});
    if (extra && !sandbox?.entities?.byId?.[extra.id]) entities.push(extra);
    const aircraft = entities.filter((entity) => entity.hp > 0 && isPhysicalStrategicUnit(entity) && AIRCRAFT_MOTION_PROFILES[entity.type])
        .sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id));
    const roster = new Map();
    const claims = new Set();
    const parked = [];
    for (const entity of aircraft) {
        const profile = AIRCRAFT_MOTION_PROFILES[entity.type];
        const mission = sandbox?.missions?.byId?.[entity.missionId];
        const plan = flying.has(mission?.status) && mission.metadata?.airFlightPlansById?.[entity.id];
        if (plan?.endStand && !plan.endStand.carrierId && !plan.groundRecall && !mission.metadata.airGroundedUnitIds?.includes(entity.id)) {
            claims.add(`${plan.arrivalSiteId}:${plan.endStand.parkingBay ?? 'runway'}`);
            parked.push({ position: pointOf(plan.endStand), extent: clearance(profile) });
        }
        if (profile.carrierCapable && entity.spatial?.carrierId) {
            const deck = resolveCarrierDeck(campaignMap, sandbox, entity.spatial.carrierId, entity.factionId);
            const stand = deckStand(deck, entity.spatial.deckBay);
            roster.set(entity.id, { profile, deck, aboard: true, site: null, airfields: [], stand,
                canDepart: Boolean(deck?.available && stand) });
            continue;
        }
        const airfields = findAirfields(entity, profile, campaignMap, sites);
        const site = airfields[0] ?? null;
        const apron = !profile.vertical && getAirfieldApron(site?.runway);
        const station = { profile, site, apron, airfields, stand: null, canDepart: profile.vertical };
        roster.set(entity.id, station);
        if (plan) {
            station.stand = plan.stand;
            station.canDepart = true;
            claims.add(`${plan.siteId}:${plan.stand.parkingBay ?? 'runway'}`);
            parked.push({ position: pointOf(plan.stand), extent: clearance(profile) });
        }
    }
    for (const entity of aircraft) {
        const station = roster.get(entity.id);
        const saved = entity.spatial?.airfieldParkingBay;
        if (!station.stand && Number.isInteger(saved) && entity.spatial?.airfieldId === station.site?.id && saved >= 1
            && canUseApronBay(station.apron, station.profile) && saved <= station.apron.bays) {
            assignBay(station, station.site, station.apron, saved, claims, parked);
        }
    }
    for (const entity of aircraft) {
        const station = roster.get(entity.id);
        if (station.stand || station.profile.vertical) continue;
        for (const site of station.airfields) {
            if (!airfieldHasRunwayForProfile(site, station.profile)) continue;
            const apron = getAirfieldApron(site.runway);
            if (canUseApronBay(apron, station.profile)) {
                for (let bay = 1; bay <= apron.bays; bay += 1) {
                    if (assignBay(station, site, apron, bay, claims, parked)) break;
                }
            } else if (!apron && !claims.has(`${site.id}:runway`)) {
                claims.add(`${site.id}:runway`);
                const stand = fixedWingStand(site, station.profile);
                Object.assign(station, { site, apron, stand, canDepart: true });
                parked.push({ position: pointOf(stand), extent: clearance(station.profile) });
            }
            if (station.stand) break;
        }
    }
    for (const entity of aircraft) {
        const station = roster.get(entity.id);
        if (station.stand || station.aboard) continue;
        station.stand = findUnpavedStand(entity, station, campaignMap, sites, parked);
        station.canDepart = Boolean(station.stand && station.profile.vertical);
        if (station.stand) parked.push({ position: pointOf(station.stand), extent: clearance(station.profile) });
    }
    return roster;
}

export function resolvePhysicalAircraftStation(entity, campaignMap, worldSites, sandbox = null) {
    if (!campaignMap || !isPhysicalStrategicUnit(entity) || !AIRCRAFT_MOTION_PROFILES[entity.type]) return null;
    return buildAirfieldParkingRoster(campaignMap, worldSites, sandbox, entity).get(entity.id) ?? null;
}

export function parkAircraftAtAssignedBay(entity, campaignMap, worldSites, sandbox) {
    const station = resolvePhysicalAircraftStation(entity, campaignMap, worldSites, sandbox);
    return assignParkingPosition(entity, station);
}

function assignParkingPosition(entity, station) {
    if (!station?.stand?.parkingBay || entity.missionId) return entity;
    const { planeX, planeY, yaw, parkingBay } = station.stand;
    if (entity.spatial?.airfieldParkingBay === parkingBay && entity.spatial.airfieldId === station.site.id
        && entity.spatial.planeX === planeX && entity.spatial.planeY === planeY && entity.spatial.yaw === yaw) return entity;
    return { ...entity,
        ...(entity.metadata?.crewAssemblySiteId && { metadata: { ...entity.metadata, crewAssemblySiteId: station.site.id } }),
        spatial: { ...entity.spatial, planeX, planeY, yaw, airfieldId: station.site.id, airfieldParkingBay: parkingBay },
    };
}

export function restoreAirfieldParking(state) {
    if (!state?.pixelSandboxEnabled || !state.campaignMap || !state.totalWarSandbox?.entities) return;
    const entities = state.totalWarSandbox.entities;
    const roster = buildAirfieldParkingRoster(state.campaignMap, state.worldSites, state.totalWarSandbox);
    let updated = null;
    for (const [id, station] of roster) {
        const entity = entities.byId[id];
        const parked = assignParkingPosition(entity, station);
        if (parked === entity) continue;
        updated ??= { ...entities.byId };
        updated[id] = parked;
    }
    if (updated) state.totalWarSandbox = { ...state.totalWarSandbox, entities: { ...entities, byId: updated } };
}
