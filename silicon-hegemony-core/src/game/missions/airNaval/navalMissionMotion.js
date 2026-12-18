import { isPhysicalStrategicUnit } from '../../formations/formationCatalog.js';
import { SHIP_MOTION_PROFILES } from '../../formations/physicalFormationProfiles.js';
import { buildNavalVoyage, recallNavalVoyage, sampleNavalVoyage } from './navalVoyage.js';
import { deckReservations } from './carrierDeck.js';
import { VEHICLE_ENTITY_TYPES as TYPE } from '../../sandboxSchema/sandboxTypes.js';

export function getPhysicalShipOrigin(formation, campaignMap) {
    const position = formation.spatial;
    if (Number.isFinite(position?.planeX) && Number.isFinite(position?.planeY)) {
        return [position.planeX, position.planeY];
    }
    const home = campaignMap?.regionsById?.[formation.territoryId];
    return home && [home.planeX, home.planeY];
}

export function planPhysicalNavalMission(state, entityIds, targetTerritoryId) {
    if (!state.pixelSandboxEnabled || !state.campaignMap) return null;
    const voyages = {};
    const target = state.campaignMap.regionsById?.[targetTerritoryId];
    let minDurationMs = 0;
    let contactProgress = 0;
    for (const id of entityIds) {
        const fleet = state.totalWarSandbox.entities.byId[id];
        const profile = SHIP_MOTION_PROFILES[fleet?.type];
        if (!profile || !isPhysicalStrategicUnit(fleet)) continue;
        if (fleet.type === TYPE.CARRIER && deckReservations(state.totalWarSandbox, id).busy) {
            return { error: '甲板仍有起降或待回收的飞机，请等飞行任务结束后再启航。' };
        }
        const start = getPhysicalShipOrigin(fleet, state.campaignMap);
        const voyage = start && target && buildNavalVoyage(state.campaignMap, start, [target.planeX, target.planeY], profile,
            fleet.spatial?.yaw);
        if (!voyage) return { error: '当前舰船的船体宽度和回转半径无法在目标水域安全往返。' };
        voyages[id] = voyage;
        minDurationMs = Math.max(minDurationMs, voyage.totalSec * 1000);
        contactProgress = Math.max(contactProgress, voyage.onStationSec / voyage.totalSec);
    }
    return minDurationMs > 0 ? { voyages, minDurationMs: Math.ceil(minDurationMs), contactProgress } : null;
}

export function getNavalMissionPose(entity, mission, progress = mission?.progress ?? 0) {
    const profile = SHIP_MOTION_PROFILES[entity.type];
    const voyage = mission?.metadata?.navalVoyagesById?.[entity.id];
    if (!profile || !voyage) return null;
    const pose = sampleNavalVoyage(voyage, progress, profile);
    const durationSec = (mission.metadata.durationMs ?? voyage.totalSec * 1000) / 1000;
    const timingRatio = voyage.totalSec / Math.max(durationSec, 0.001);
    return { ...pose, speedMetres: pose.speedMetres * timingRatio, turnRate: pose.turnRate * timingRatio };
}

export function planNavalRecall(state, mission) {
    const voyages = {};
    let durationMs = 0;
    for (const [id, outbound] of Object.entries(mission.metadata.navalVoyagesById)) {
        const entity = state.totalWarSandbox.entities.byId[id];
        if (!entity || entity.hp <= 0) continue;
        const pose = getNavalMissionPose(entity, mission);
        const course = recallNavalVoyage(state.campaignMap, outbound, mission.progress, pose.speedMetres,
            SHIP_MOTION_PROFILES[entity.type]);
        if (!course) return null;
        voyages[id] = course;
        durationMs = Math.max(durationMs, course.totalSec * 1000);
    }
    return durationMs > 0 ? { navalVoyagesById: voyages, durationMs: Math.ceil(durationMs), navalRecallRevision: 1 } : null;
}
