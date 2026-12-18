import { getEraRoleSpec } from '../../eraCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';

export const VEHICLE_FAILURE = Object.freeze({ DISABLED: 'disabled', BURNING: 'burning', CATASTROPHIC: 'catastrophic' });

export const VEHICLE_HAZARD_STAGES = Object.freeze({
    DISABLED: 'disabled',
    BURNING: 'burning',
    DESTROYED: 'destroyed',
});

export const VEHICLE_FIRE_WINDOW_SEC = 2.8;

const FAILURE_SEVERITY_RANK = Object.freeze({
    [VEHICLE_FAILURE.DISABLED]: 1,
    [VEHICLE_FAILURE.BURNING]: 2,
    [VEHICLE_FAILURE.CATASTROPHIC]: 3,
});

export function compareVehicleFailureSeverity(a, b) {
    return (FAILURE_SEVERITY_RANK[a] ?? 0) - (FAILURE_SEVERITY_RANK[b] ?? 0);
}

// Game balance thresholds expressed as fractions of the vehicle's own hull HP.
// A lightly damaging hit against the last HP leaves time to get out.
export function classifyVehicleFailure({
    damage,
    hpBefore,
    maxHp,
    explosive = false,
    role = null,
    era = 3,
    ammo = 0,
    maxAmmo = 0,
}) {
    const strength = damage / Math.max(1, maxHp);
    const overkill = Math.max(0, damage - hpBefore) / Math.max(1, maxHp);
    const ammoRatio = maxAmmo > 0 ? Math.max(0, Math.min(1, (ammo ?? 0) / maxAmmo)) : 0;
    const loadedTank = role === ROLE.TANK && (era ?? 3) >= 2 && ammoRatio > 0;
    if (
        strength >= 0.86
        || (explosive && (strength >= 0.56 || overkill >= 0.29))
        || (loadedTank && explosive && ammoRatio >= 0.5 && overkill >= 0.24)
    ) {
        return VEHICLE_FAILURE.CATASTROPHIC;
    }
    if (explosive || strength >= 0.28 || (loadedTank && strength >= 0.22)) {
        return VEHICLE_FAILURE.BURNING;
    }
    return VEHICLE_FAILURE.DISABLED;
}

/**
 * Only armored combat tanks (era >= 2) carrying remaining main-gun munitions
 * can suffer an internal ammo cook-off secondary blast & shrapnel detonation.
 * Non-tank vehicles, soft/unarmed transports, mounted cavalry, and ammo-empty tanks do not cook off.
 */
export function canVehicleCookOff({
    role = null,
    era = 3,
    ammo = 0,
    maxAmmo = 0,
    convoyId = null,
} = {}) {
    if (convoyId != null || role !== ROLE.TANK) return false;
    const resolvedEra = Number.isFinite(era) ? (era | 0) : 3;
    if (resolvedEra < 2) return false;
    const spec = getEraRoleSpec(role, resolvedEra);
    if (!spec?.isVehicle || spec.isMounted) return false;
    const magazineCap = Number.isFinite(maxAmmo) && maxAmmo > 0 ? maxAmmo : (spec.maxAmmo ?? 0);
    if (magazineCap <= 0) return false;
    return Number.isFinite(ammo) && ammo > 0;
}

export function resolveVehicleCookOffProfile({
    role = null,
    era = 3,
    ammo = 0,
    maxAmmo = 0,
    convoyId = null,
    vehicleUid = 0,
    failure = VEHICLE_FAILURE.DISABLED,
} = {}) {
    const resolvedEra = Number.isFinite(era) ? (era | 0) : 3;
    const spec = role != null ? getEraRoleSpec(role, resolvedEra) : null;
    const magazineCap = Number.isFinite(maxAmmo) && maxAmmo > 0 ? maxAmmo : (spec?.maxAmmo ?? 0);
    const ammoRatio = magazineCap > 0
        ? Math.max(0, Math.min(1, (Number.isFinite(ammo) ? ammo : 0) / magazineCap))
        : 0;
    const canCookOff = canVehicleCookOff({ role, era: resolvedEra, ammo, maxAmmo: magazineCap, convoyId });
    const hash = Math.imul((vehicleUid | 0) ^ 0x9e3779b9, 2654435761) >>> 0;
    const deterministicJitter = ((hash % 5) - 2) * 0.08;
    const rawWindow = canCookOff
        ? VEHICLE_FIRE_WINDOW_SEC + deterministicJitter - ammoRatio * 0.12
        : VEHICLE_FIRE_WINDOW_SEC;
    const evacuationWindowSec = Math.round(Math.max(2.45, Math.min(3.25, rawWindow)) * 100) / 100;
    const initialStage = failure === VEHICLE_FAILURE.CATASTROPHIC
        ? VEHICLE_HAZARD_STAGES.DESTROYED
        : (failure === VEHICLE_FAILURE.BURNING
            ? VEHICLE_HAZARD_STAGES.BURNING
            : VEHICLE_HAZARD_STAGES.DISABLED);
    return Object.freeze({
        canCookOff,
        ammoRatio,
        evacuationWindowSec,
        blastRadiusMetres: canCookOff ? (8.5 + 3.0 * ammoRatio) : 0,
        infantryBlastDamage: canCookOff ? (96 + 54 * ammoRatio) : 0,
        vehicleBlastDamage: canCookOff ? (58 + 42 * ammoRatio) : 0,
        isEnergyCookOff: canCookOff && resolvedEra >= 4,
        initialStage,
    });
}

export function nextVehicleHazardStage(currentStage, trigger) {
    if (currentStage === VEHICLE_HAZARD_STAGES.DESTROYED) return VEHICLE_HAZARD_STAGES.DESTROYED;
    if (trigger === 'catastrophic' || trigger === 'destroy' || trigger === 'deadline' || trigger === 'cookoff') {
        return VEHICLE_HAZARD_STAGES.DESTROYED;
    }
    if (currentStage === VEHICLE_HAZARD_STAGES.DISABLED && (trigger === 'burning' || trigger === 'fire')) {
        return VEHICLE_HAZARD_STAGES.BURNING;
    }
    return currentStage;
}
