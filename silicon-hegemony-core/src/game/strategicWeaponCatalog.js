import {
    BUILDING_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from './totalWarSandboxSchema.js';

export const STRATEGIC_WEAPON_TYPES = Object.freeze({
    THEATER_BALLISTIC_MISSILE: 'theater_ballistic_missile',
    CRUISE_MISSILE: 'cruise_missile',
    STRATEGIC_ICBM: 'strategic_icbm',
    EMP_PAYLOAD: 'emp_payload',
});

export const STRATEGIC_WEAPON_CATEGORIES = Object.freeze({
    STRIKE: 'strike',
    SPECIAL: 'special',
});

export const STRATEGIC_LAUNCHER_ENTITY_TYPES = Object.freeze([
    VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
    BUILDING_ENTITY_TYPES.MISSILE_SILO,
]);

export const STRATEGIC_INTERCEPTOR_ENTITY_TYPES = Object.freeze([
    BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
]);

export const STRATEGIC_WEAPON_CATALOG = Object.freeze({
    [STRATEGIC_WEAPON_TYPES.THEATER_BALLISTIC_MISSILE]: Object.freeze({
        id: STRATEGIC_WEAPON_TYPES.THEATER_BALLISTIC_MISSILE,
        labelKey: 'weapons.theaterBallisticMissile',
        category: STRATEGIC_WEAPON_CATEGORIES.STRIKE,
        rangeBand: 'regional',
        damage: 420,
        blastRadius: 3,
        flightTimeMs: 9000,
        cooldownMs: 12000,
        accuracy: 0.82,
        interceptable: true,
        evasion: 0.08,
        requiresLauncherTypes: [
            VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            BUILDING_ENTITY_TYPES.MISSILE_SILO,
        ],
        counteredBy: [BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE],
        payloadKind: 'kinetic',
        doctrineRole: 'front_breaker',
    }),
    [STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE]: Object.freeze({
        id: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        labelKey: 'weapons.cruiseMissile',
        category: STRATEGIC_WEAPON_CATEGORIES.STRIKE,
        rangeBand: 'regional',
        damage: 260,
        blastRadius: 2,
        flightTimeMs: 7000,
        cooldownMs: 8500,
        accuracy: 0.9,
        interceptable: true,
        evasion: 0.22,
        requiresLauncherTypes: [
            VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            BUILDING_ENTITY_TYPES.MISSILE_SILO,
        ],
        counteredBy: [BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE],
        payloadKind: 'precision',
        doctrineRole: 'infrastructure_suppression',
    }),
    [STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM]: Object.freeze({
        id: STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM,
        labelKey: 'weapons.strategicIcbm',
        category: STRATEGIC_WEAPON_CATEGORIES.STRIKE,
        rangeBand: 'global',
        damage: 720,
        blastRadius: 5,
        flightTimeMs: 14000,
        cooldownMs: 24000,
        accuracy: 0.78,
        interceptable: true,
        evasion: 0.03,
        requiresLauncherTypes: [BUILDING_ENTITY_TYPES.MISSILE_SILO],
        counteredBy: [BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE],
        payloadKind: 'strategic',
        doctrineRole: 'deterrence',
    }),
    [STRATEGIC_WEAPON_TYPES.EMP_PAYLOAD]: Object.freeze({
        id: STRATEGIC_WEAPON_TYPES.EMP_PAYLOAD,
        labelKey: 'weapons.empPayload',
        category: STRATEGIC_WEAPON_CATEGORIES.SPECIAL,
        rangeBand: 'regional',
        damage: 160,
        blastRadius: 4,
        flightTimeMs: 10000,
        cooldownMs: 18000,
        accuracy: 0.74,
        interceptable: true,
        evasion: 0.05,
        requiresLauncherTypes: [BUILDING_ENTITY_TYPES.MISSILE_SILO],
        counteredBy: [BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE],
        payloadKind: 'emp',
        doctrineRole: 'cyber_warfare_support',
    }),
});

export function listStrategicWeaponProfiles() {
    return Object.values(STRATEGIC_WEAPON_CATALOG);
}

export function getStrategicWeaponProfile(weaponType) {
    return STRATEGIC_WEAPON_CATALOG[weaponType] ?? null;
}

export function isStrategicLauncherEntity(entity) {
    return Boolean(entity?.type && STRATEGIC_LAUNCHER_ENTITY_TYPES.includes(entity.type));
}

export function isStrategicInterceptorEntity(entity) {
    return Boolean(entity?.type && STRATEGIC_INTERCEPTOR_ENTITY_TYPES.includes(entity.type));
}

export function selectStrategicWeaponProfileForEntity(entity, preferredWeaponType = null) {
    if (!entity?.type) {
        return null;
    }

    const preferredProfile = preferredWeaponType ? getStrategicWeaponProfile(preferredWeaponType) : null;
    if (preferredWeaponType) {
        return preferredProfile?.requiresLauncherTypes.includes(entity.type)
            ? preferredProfile
            : null;
    }

    return listStrategicWeaponProfiles()
        .find((profile) => profile.requiresLauncherTypes.includes(entity.type)) ?? null;
}

export function calculateStrategicInterceptionChance(profile, interceptors = []) {
    if (!profile?.interceptable || interceptors.length === 0) {
        return 0;
    }

    const layeredDefense = Math.min(0.76, interceptors.length * 0.32);
    const evasionPenalty = Math.max(0, Math.min(0.45, profile.evasion ?? 0));
    return Math.max(0.05, Math.min(0.86, 0.18 + layeredDefense - evasionPenalty));
}
