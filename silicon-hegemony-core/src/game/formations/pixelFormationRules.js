import { ACTION_TYPES } from '../constants.js';
import { COMMAND_INTENT_TYPES, MISSION_TYPES } from '../totalWarSandboxSchema.js';
import { FORMATION_BRANCHES, getFormationProfile, isPhysicalStrategicUnit } from './formationCatalog.js';
import { AIRCRAFT_MOTION_PROFILES, SHIP_MOTION_PROFILES } from './physicalFormationProfiles.js';
import { getNavalMissionPose } from '../missions/airNaval/navalMissionMotion.js';
import { getAirMissionPose } from '../missions/airNaval/airMissionMotion.js';
import { deckReservations, deckStand, resolveCarrierDeck } from '../missions/airNaval/carrierDeck.js';

export const PIXEL_GROUND_FORMATION_ERROR = '像素沙盘的地面部队由战场单位和军团指挥。请使用驻守防线、巡逻或区域突击。';

export function isPixelFormationProfile(profile) {
    return profile?.gameUseCapacity === 1 || profile?.domain === 'air' || profile?.domain === 'naval' || profile?.id === FORMATION_BRANCHES.MISSILE_BRIGADE;
}

const MODELED_UNIT_NAMES = Object.freeze({
    [FORMATION_BRANCHES.FIGHTER_WING]: ['战斗机', 'Fighter'],
    [FORMATION_BRANCHES.STRIKE_WING]: ['攻击机', 'Strike Aircraft'],
    [FORMATION_BRANCHES.NAVAL_FLEET]: ['近海巡逻舰', 'Coastal Patrol Ship'],
    [FORMATION_BRANCHES.HELICOPTER_WING]: ['武装直升机', 'Attack Helicopter'],
    [FORMATION_BRANCHES.MISSILE_BRIGADE]: ['导弹发射车', 'Mobile Missile Launcher'],
});

export function getPixelModeledUnitName(profile, language) {
    return language === 'en'
        ? (MODELED_UNIT_NAMES[profile.id]?.[1] ?? profile.enTitle)
        : (MODELED_UNIT_NAMES[profile.id]?.[0] ?? profile.zhTitle);
}

export function toPixelModeledUnit(entity) {
    const profile = getFormationProfile(entity?.metadata?.formationBranch ?? entity?.type, { strict: true });
    if (!entity || entity.category === 'building' || entity.metadata?.isFacilityAnchor || !isPixelFormationProfile(profile)) return entity;
    const metadata = { ...entity.metadata };
    for (const key of ['isFormation', 'formationCode', 'ap', 'maxAp', 'lastApSpentAtMs', 'stance', 'entrenched', 'shattered']) {
        delete metadata[key];
    }
    return {
        ...entity,
        metadata: {
            ...metadata,
            formationBranch: profile.id,
            representedCount: 1,
            physicalUnit: true,
            formationName: getPixelModeledUnitName(profile, 'zh'),
            formationEnName: getPixelModeledUnitName(profile, 'en'),
        },
    };
}

export function summarizePhysicalStrategicUnit(entity, mission = null, sandbox = null, campaignMap = null) {
    if (!isPhysicalStrategicUnit(entity)) return null;
    const profile = getFormationProfile(entity.metadata.formationBranch ?? entity.type, { strict: true });
    if (!isPixelFormationProfile(profile)) return null;
    const ship = SHIP_MOTION_PROFILES[entity.type];
    const air = AIRCRAFT_MOTION_PROFILES[entity.type];
    const motion = ship ? getNavalMissionPose(entity, mission) : getAirMissionPose(entity, mission);
    const carrierId = entity.spatial?.carrierId;
    const host = carrierId && resolveCarrierDeck(campaignMap, sandbox, carrierId, entity.factionId);
    const deckPose = host && deckStand(host, entity.spatial.deckBay);
    const deck = profile.id === FORMATION_BRANCHES.CARRIER && sandbox && deckReservations(sandbox, entity.id);
    return {
        id: entity.id,
        type: entity.type,
        factionId: entity.factionId,
        territoryId: entity.territoryId,
        branch: profile.id,
        formationName: getPixelModeledUnitName(profile, 'zh'),
        formationEnName: getPixelModeledUnitName(profile, 'en'),
        state: entity.state,
        missionId: entity.missionId,
        hp: Math.round(entity.hp),
        maxHp: Math.round(entity.maxHp),
        hpPct: Math.max(0, Math.min(100, Math.round(entity.hp / Math.max(1, entity.maxHp) * 100))),
        spatial: motion ? { planeX: motion.planeX, planeY: motion.planeY, yaw: motion.yaw } : (deckPose || entity.spatial || null),
        ...(deck && { deck: { capacity: deck.capacity, occupied: deck.bays.size, busy: deck.busy,
            available: !entity.missionId && entity.state === 'idle' && entity.hp > 0 } }),
        ...(air?.carrierCapable && { carrierId: carrierId ?? null, deckBay: entity.spatial?.deckBay ?? null,
            wingFold: motion?.wingFold ?? (carrierId ? 1 : 0), hook: motion?.hook ?? 0,
            foldedSpan: air.foldedSpan, deckAvailable: Boolean(host?.available) }),
        ...(air && { airframe: {
            spanMetres: air.dimensions[0], heightMetres: air.dimensions[1], lengthMetres: air.dimensions[2], vertical: Boolean(air.vertical),
        }, flightPhase: motion?.phase ?? 'parked', altitudeMetres: motion?.altitudeMetres ?? 0,
        parkingBay: motion?.parkingBay ?? entity.spatial?.airfieldParkingBay ?? null,
        speedMetresPerSec: motion?.speedMetres ?? 0 }),
        ...(ship && { hull: {
            lengthMetres: ship.dimensions[2], beamMetres: ship.dimensions[0], draftMetres: ship.draft,
            cruiseMetresPerSec: ship.cruise, turningRadiusMetres: ship.turnRadius,
        }, speedMetresPerSec: mission?.status === 'running' ? (motion?.speedMetres ?? 0) : 0 }),
    };
}

export function summarizeTerritoryPhysicalUnits(sandbox, territoryId, campaignMap = null) {
    const entities = sandbox?.entities;
    return (entities?.byTerritoryId?.[territoryId] ?? []).map((id) => {
        const unit = entities.byId[id];
        return unit?.hp > 0 && summarizePhysicalStrategicUnit(unit, sandbox.missions?.byId?.[unit?.missionId], sandbox, campaignMap);
    }).filter(Boolean);
}

export function isRetiredGroundFormation(entity) {
    if (!entity || entity.category === 'building' || entity.metadata?.isFacilityAnchor) return false;
    const profile = getFormationProfile(entity.metadata?.formationBranch ?? entity.type, { strict: true });
    return Boolean(profile && !isPixelFormationProfile(profile) && (
        entity.metadata?.isFormation || entity.metadata?.formationBranch
        || profile.id === FORMATION_BRANCHES.INFANTRY_DIVISION
        || profile.id === FORMATION_BRANCHES.ARMORED_DIVISION
        || profile.id === FORMATION_BRANCHES.ARTILLERY_BRIGADE
        || profile.id === FORMATION_BRANCHES.GARRISON_BRIGADE
    ));
}

const RETIRED_GROUND_INTENTS = new Set([
    COMMAND_INTENT_TYPES.MUSTER,
    COMMAND_INTENT_TYPES.MOVE,
    COMMAND_INTENT_TYPES.MOVE_TO_POINT,
    COMMAND_INTENT_TYPES.ADVANCE_TO_POINT,
    COMMAND_INTENT_TYPES.MOVE_TO_TILE,
    COMMAND_INTENT_TYPES.ASSAULT_TILE,
    COMMAND_INTENT_TYPES.FRONTLINE_ADVANCE,
    COMMAND_INTENT_TYPES.BUILD_TILE_DEFENSE,
    COMMAND_INTENT_TYPES.ASSAULT,
    COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
    COMMAND_INTENT_TYPES.AIRBORNE_DROP,
    COMMAND_INTENT_TYPES.DEFEND,
    COMMAND_INTENT_TYPES.SET_STANCE,
    COMMAND_INTENT_TYPES.SPLIT_FORMATION,
    COMMAND_INTENT_TYPES.MERGE_FORMATIONS,
]);

const RETIRED_GROUND_MISSIONS = new Set([
    MISSION_TYPES.MUSTER_FORCE,
    MISSION_TYPES.MOVE_TO_TERRITORY,
    MISSION_TYPES.MOVE_TO_POINT,
    MISSION_TYPES.ADVANCE_TO_POINT,
    MISSION_TYPES.MOVE_TO_TILE,
    MISSION_TYPES.ASSAULT_TILE,
    MISSION_TYPES.FRONTLINE_ADVANCE,
    MISSION_TYPES.ASSAULT_TERRITORY,
    MISSION_TYPES.AMPHIBIOUS_ASSAULT,
    MISSION_TYPES.AIRBORNE_DROP,
    MISSION_TYPES.PATROL,
]);

export function isRetiredGroundIntent(type) {
    return RETIRED_GROUND_INTENTS.has(type);
}

export function isRetiredGroundMission(type) {
    return RETIRED_GROUND_MISSIONS.has(type);
}

export function isRetiredGroundAction(type) {
    return isRetiredGroundIntent(type) || type === ACTION_TYPES.ATTACK
        || type === ACTION_TYPES.RECRUIT || type === ACTION_TYPES.SET_FORMATION_STANCE;
}
