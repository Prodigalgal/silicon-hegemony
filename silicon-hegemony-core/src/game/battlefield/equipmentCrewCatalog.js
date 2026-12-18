import { BATTLEFIELD_ROLES as ROLE } from './battlefieldCatalog.js';

export const CREW_JOB_NAMES = Object.freeze({
    commander: ['车长', 'Commander'],
    driver: ['驾驶员', 'Driver'],
    gunner: ['炮手', 'Gunner'],
    loader: ['装填手', 'Loader'],
    ammunition: ['弹药手', 'Ammunition handler'],
    observer: ['观测员', 'Observer'],
    engineer: ['机务员', 'Engineer'],
    pilot: ['驾驶员', 'Pilot'],
    copilot: ['副驾驶', 'Copilot'],
    navigator: ['领航员', 'Navigator'],
    captain: ['船长', 'Captain'],
    deckhand: ['甲板水手', 'Deckhand'],
    radio: ['通信员', 'Radio operator'],
});

const ARMOR_STATIONS = Object.freeze(['driver', 'gunner', 'commander']);
const FIELD_GUN_STATIONS = Object.freeze(['gunner', 'loader', 'commander']);
const HOWITZER_STATIONS = Object.freeze(['gunner', 'loader', 'commander', 'ammunition', 'observer']);
const ARMORED_ARTILLERY_STATIONS = Object.freeze(['driver', 'gunner', 'loader', 'commander']);
const LIGHT_VEHICLE_STATIONS = Object.freeze(['driver', 'gunner']);
const ROAD_STATIONS = Object.freeze(['driver']);
const RAIL_STATIONS = Object.freeze(['driver', 'engineer']);
const FERRY_STATIONS = Object.freeze(['captain', 'deckhand']);
const POWERED_FERRY_STATIONS = Object.freeze(['captain', 'deckhand', 'engineer']);
const AIR_FREIGHT_STATIONS = Object.freeze(['pilot', 'copilot', 'navigator']);
const STRATEGIC_STATIONS = Object.freeze({
    fighter_aircraft: ['pilot'],
    carrier_fighter: ['pilot'],
    bomber_aircraft: ['pilot', 'copilot', 'navigator'],
    helicopter: ['pilot', 'gunner'],
    warship: ['captain', 'navigator', 'gunner', 'engineer'],
    destroyer: ['captain', 'navigator', 'gunner', 'loader', 'engineer', 'radio'],
    strategic_ship: ['captain', 'navigator', 'gunner', 'gunner', 'loader', 'ammunition', 'engineer', 'radio'],
    submarine: ['captain', 'navigator', 'gunner', 'engineer', 'radio'],
    carrier: ['captain', 'navigator', 'deckhand', 'deckhand', 'observer', 'engineer', 'engineer', 'radio', 'gunner', 'loader'],
    anti_submarine_ship: ['captain', 'navigator', 'observer', 'gunner', 'engineer'],
    mobile_missile_launcher: ARMOR_STATIONS,
});

export function getGroundEquipmentCrewProfile(role, era) {
    switch (role) {
        case ROLE.TANK: return era >= 2 ? { enclosed: true, stations: ARMOR_STATIONS } : null;
        case ROLE.CHARIOT: return { enclosed: true, stations: era >= 3 ? ARMOR_STATIONS : LIGHT_VEHICLE_STATIONS };
        case ROLE.AA_VEHICLE: return { enclosed: true, stations: LIGHT_VEHICLE_STATIONS };
        case ROLE.SAM_VEHICLE: return { enclosed: true, stations: ARMOR_STATIONS };
        case ROLE.ARTILLERY: return era >= 3 ? { enclosed: true, stations: ARMORED_ARTILLERY_STATIONS }
            : { enclosed: false, stations: era === 2 ? HOWITZER_STATIONS.slice(0, 4) : FIELD_GUN_STATIONS };
        case ROLE.ANTI_TANK_GUN: return { enclosed: false, stations: FIELD_GUN_STATIONS };
        case ROLE.HOWITZER: return { enclosed: false, stations: HOWITZER_STATIONS };
        default: return null;
    }
}

export function getTransportCrewStations(mode, era) {
    switch (mode) {
        case 'road': return ROAD_STATIONS;
        case 'rail': return RAIL_STATIONS;
        case 'sea': return era >= 2 ? POWERED_FERRY_STATIONS : FERRY_STATIONS;
        case 'air': return AIR_FREIGHT_STATIONS;
        default: return [];
    }
}

export function getStrategicCrewStations(type) {
    return STRATEGIC_STATIONS[type] ?? [];
}
