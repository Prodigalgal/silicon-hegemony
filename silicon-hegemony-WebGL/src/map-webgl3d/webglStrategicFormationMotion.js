import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { SHIP_MOTION_PROFILES } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';
import { buildNavalVoyage, findNavalBerth, sampleNavalVoyage } from '@silicon-hegemony/core/game/missions/airNaval/navalVoyage.js';
import { getAirMissionPose } from '@silicon-hegemony/core/game/missions/airNaval/airMissionMotion.js';
import { carrierBerth } from '@silicon-hegemony/core/game/missions/airNaval/carrierDeck.js';

const MOVING_MISSION_STATUSES = new Set(['running', 'paused']);
const STATIONED_MISSION_STATUSES = new Set(['queued', 'preparing']);

function resolveShipAnchor(formation, base, campaignMap, mission, target, progress, cache) {
    const profile = SHIP_MOTION_PROFILES[formation.type] ?? SHIP_MOTION_PROFILES.warship;
    const { planeX, planeY } = base;
    const yaw = formation.spatial?.yaw;
    const berthKey = `berth:${formation.type}:${planeX},${planeY},${yaw}`;
    const active = MOVING_MISSION_STATUSES.has(mission?.status) || STATIONED_MISSION_STATUSES.has(mission?.status);
    let voyage = active ? mission.metadata?.navalVoyagesById?.[formation.id] : null;
    if (!voyage && target && mission.type === 'NAVAL_OPERATION') {
        const key = `voyage:${berthKey}:${target.planeX},${target.planeY}`;
        if (!cache.has(key)) cache.set(key, buildNavalVoyage(campaignMap, [planeX, planeY], [target.planeX, target.planeY], profile, yaw));
        voyage = cache.get(key);
    }
    if (voyage) {
        const pose = sampleNavalVoyage(voyage, progress, profile);
        return { ...base, ...pose, voyage, profile, progress,
            durationSec: (mission.metadata?.durationMs ?? voyage.totalSec * 1000) / 1000,
            isMoving: mission.status === 'running' && pose.speedMetres > 0.03,
            frontNormalPlane: [Math.sin(pose.yaw) / SANDTABLE_WORLD_W, Math.cos(pose.yaw) / SANDTABLE_WORLD_H],
        };
    }
    if (formation.type === 'carrier') {
        const berth = carrierBerth(campaignMap, formation);
        return berth && { ...base, ...berth, profile };
    }
    if (!cache.has(berthKey)) cache.set(berthKey, findNavalBerth(campaignMap, planeX, planeY, profile, yaw));
    const berth = cache.get(berthKey);
    return berth && { ...base, planeX: berth[0], planeY: berth[1], profile, yaw };
}

function sampleFlightMission(formation, x, y, target, progress) {
    const dx = target.planeX - x;
    const dy = target.planeY - y;
    const heading = Math.atan2(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H);
    const progressAngle = progress * Math.PI;
    const distanceFraction = Math.sin(progressAngle);
    const cos = Math.cos(progressAngle);
    if (formation.type === 'helicopter') {
        const turn = Math.max(0, Math.min(1, (progress - 0.43) / 0.14));
        const yaw = heading + Math.PI * turn * turn * (3 - 2 * turn);
        return {
            planeX: x + dx * distanceFraction, planeY: y + dy * distanceFraction,
            frontNormalPlane: [Math.sin(yaw) / SANDTABLE_WORLD_W, Math.cos(yaw) / SANDTABLE_WORLD_H],
        };
    }
    const span = Math.min(metresToWorld(55), Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H) * 0.22);
    const sideX = Math.cos(heading) * span / SANDTABLE_WORLD_W;
    const sideY = -Math.sin(heading) * span / SANDTABLE_WORLD_H;
    const lateral = Math.sin(progressAngle * 2) * distanceFraction;
    const tangent = 2 * Math.cos(progressAngle * 2) * distanceFraction + Math.sin(progressAngle * 2) * cos;
    return {
        planeX: x + dx * distanceFraction + sideX * lateral,
        planeY: y + dy * distanceFraction + sideY * lateral,
        frontNormalPlane: [dx * cos + sideX * tangent, dy * cos + sideY * tangent],
    };
}

export function resolveSpecializedFormationAnchor(formation, domain, campaignMap, mission, cache, aircraftStation) {
    const home = campaignMap.regionsById[formation.territoryId];
    if (!home) return null;
    const usesSpatial = Number.isFinite(formation.spatial?.planeX) && Number.isFinite(formation.spatial?.planeY);
    const planeX = usesSpatial ? formation.spatial.planeX : home.planeX;
    const planeY = usesSpatial ? formation.spatial.planeY : home.planeY;
    const base = { planeX, planeY, anchorRegionId: home.id, isMoving: false, isFrontline: false };
    const target = MOVING_MISSION_STATUSES.has(mission?.status) && campaignMap.regionsById[mission.targetTerritoryId];
    const progress = Math.max(0, Math.min(1, Number(mission?.progress) || 0));

    if (domain === 'naval') {
        return resolveShipAnchor(formation, base, campaignMap, mission, target, progress, cache);
    } else if (domain === 'aircraft') {
        const active = MOVING_MISSION_STATUSES.has(mission?.status) || STATIONED_MISSION_STATUSES.has(mission?.status);
        const flightPlan = active ? mission.metadata?.airFlightPlansById?.[formation.id] : null;
        if (flightPlan) {
            const pose = getAirMissionPose(formation, mission);
            return { ...base, ...pose, flightPlan, groundDatum: flightPlan.groundDatum,
                isMoving: mission.status === 'running' && pose.phase !== 'parked',
            };
        }
        if (target && mission.type === 'AIR_SORTIE') {
            return { ...base, ...sampleFlightMission(formation, planeX, planeY, target, progress), isMoving: true };
        }
        if (aircraftStation?.aboard && !aircraftStation.stand) return null;
        if (aircraftStation?.stand) {
            const { stand, profile, site, canDepart } = aircraftStation;
            const runway = !profile.vertical && canDepart && site?.runway;
            return { ...base, ...stand, groundDatum: runway ? [runway.x, runway.y] : [stand.planeX, stand.planeY] };
        }
    }
    return base;
}
