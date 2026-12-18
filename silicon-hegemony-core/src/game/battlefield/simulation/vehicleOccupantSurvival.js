import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { getEraRoleSpec } from '../../eraCatalog.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_STEP_DT } from '../battlefieldCatalog.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { getUnitPerformance } from '../unitPerformance.js';
import { IMPACT_KINDS, IMPACT_SURFACES } from '../projectiles/projectileCatalog.js';
import { detachEquipmentCrew } from './equipmentCrew.js';
import { moveTo, selectVehicleExitAnchor, VEHICLE_EXIT_THRESHOLD } from './crewAccess.js';
import { knockDownUnit } from './ragdollEvents.js';
import {
    classifyVehicleFailure,
    compareVehicleFailureSeverity,
    nextVehicleHazardStage,
    resolveVehicleCookOffProfile,
    VEHICLE_FAILURE,
    VEHICLE_FIRE_WINDOW_SEC,
    VEHICLE_HAZARD_STAGES,
} from './vehicleDamageSeverity.js';
import {
    ARM_INJURY_MASK,
    getMedicalWound,
    hasMedicalMovementOverride,
    LIMB_INJURY,
    medicalMovementFactor,
    recordMedicalTrauma,
    TRAUMA_SOURCES,
} from './medicalWounds.js';

const RESOLVED_RETENTION_SEC = 20.0;
const MAX_RESOLVED_HAZARDS = 32;
const DISABLED_FLEE_SPEED_METRES_PER_SEC = 2.6;
const MAX_SUBSTEP_DT = 0.05;
const MAX_SUBSTEPS = 240;

function present(sim, member) {
    return member != null
        && Number.isInteger(member.index)
        && member.index >= 0
        && member.index < sim.capacity
        && sim.alive[member.index]
        && sim.unitUid[member.index] === member.uid;
}

function hashString(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function planeDistanceMetres(ax, ay, bx, by) {
    return Math.hypot((bx - ax) * SANDTABLE_WORLD_W, (by - ay) * SANDTABLE_WORLD_H) * METRES_PER_WORLD_UNIT;
}

function resolveHazardId(key, wreck, vehicleUid) {
    if (wreck?.hazardId != null) return String(wreck.hazardId);
    if (Number.isInteger(vehicleUid) && vehicleUid > 0) return `unit:${vehicleUid}`;
    if (wreck?.convoyId != null) return `convoy:${wreck.convoyId}`;
    return `key:${String(key)}`;
}

function resolveNumericCabinId(rawId, key, hazardId) {
    if (Number.isInteger(rawId) && rawId >= 0) return rawId;
    if (typeof key === 'number' && Number.isInteger(key) && key >= 0) return 2_000_000 + key;
    return 3_500_000 + (hashString(hazardId) % 500_000);
}

function appendStageHistory(wreck, stage) {
    wreck.stageHistory ??= [];
    if (wreck.stageHistory.at(-1) !== stage) wreck.stageHistory.push(stage);
}

function pruneResolvedHazards(sim) {
    const now = sim.simTimeSec;
    let resolvedCount = 0;
    for (let i = sim.vehicleEvacuations.length - 1; i >= 0; i -= 1) {
        const entry = sim.vehicleEvacuations[i];
        const expiredResolved = entry.resolved && Number.isFinite(entry.retainUntilSec) && now >= entry.retainUntilSec;
        const expiredDisabled = entry.hazardStage === VEHICLE_HAZARD_STAGES.DISABLED
            && entry.evacuationComplete
            && Number.isFinite(entry.retainUntilSec)
            && now >= entry.retainUntilSec;
        if (expiredResolved || expiredDisabled) {
            sim.vehicleEvacuations.splice(i, 1);
            continue;
        }
        if (entry.resolved) {
            resolvedCount += 1;
            if (resolvedCount > MAX_RESOLVED_HAZARDS) {
                sim.vehicleEvacuations.splice(i, 1);
            }
        }
    }
}

export function snapshotOccupiedCrew(sim, key) {
    const crew = sim.equipmentCrews?.get(key);
    return (crew?.members ?? []).filter((member) => member && (member.phase === 'seated' || member.phase === 'mounting'
        || (member.phase === 'dismounting' && member.progress > 0)))
        .map((member) => ({
            index: member.index,
            uid: member.uid,
            seat: member.seat ?? 0,
            job: crew?.stations?.[member.seat] ?? null,
            phaseAtImpact: member.phase,
            exposure: member.phase === 'seated' ? 1 : 0.45,
        }));
}

/**
 * Computes egress speed multiplier (0.22..1.0) reflecting wounds, limb loss, active bleeding,
 * low HP, and heavy suppression so injured crew climb out and clear noticeably slower.
 */
export function crewEvacuationSpeedFactor(sim, unit) {
    if (!sim || unit < 0 || unit >= sim.capacity || !sim.alive[unit]) return 1;
    let factor = 1;
    const maxHp = Math.max(1, sim.maxHp?.[unit] ?? 100);
    const hpRatio = Math.max(0, Math.min(1, (sim.hp?.[unit] ?? maxHp) / maxHp));
    if (hpRatio < 0.75) {
        factor *= 0.74 + 0.26 * (hpRatio / 0.75);
    }
    const wound = getMedicalWound(sim, unit);
    if (wound) {
        const legFactor = medicalMovementFactor(sim, unit);
        if (legFactor < 1) {
            factor *= Math.max(0.26, legFactor);
        }
        const arms = (wound.missingLimbs ?? 0) & ARM_INJURY_MASK;
        if (arms === ARM_INJURY_MASK) factor *= 0.48;
        else if (arms & (LIMB_INJURY.LEFT_ARM | LIMB_INJURY.RIGHT_ARM)) factor *= 0.74;
        if ((wound.bleedPerSec ?? 0) > 0) factor *= 0.82;
    }
    if ((sim.suppression?.[unit] ?? 0) > 0.5) factor *= 0.90;
    return Math.max(0.22, Math.min(1, factor));
}

export function getVehicleHazard(sim, hazardIdOrUid) {
    if (!sim?.vehicleEvacuations?.length || hazardIdOrUid == null) return null;
    const asUnitId = typeof hazardIdOrUid === 'number' ? `unit:${hazardIdOrUid}` : null;
    const asStr = String(hazardIdOrUid);
    return sim.vehicleEvacuations.find((entry) => (
        entry.hazardId === asStr
        || (asUnitId != null && entry.hazardId === asUnitId)
        || (typeof hazardIdOrUid === 'number' && (entry.vehicleUid === hazardIdOrUid || entry.equipment === hazardIdOrUid))
        || (entry.convoyId != null && entry.convoyId === hazardIdOrUid)
    )) ?? null;
}

export function applyWreckOccupantDamage(sim, member, wreck, fraction, {
    eject = false,
    point = null,
    cookOff = false,
    lateExit = false,
    hitZone = null,
    dirX = null,
    dirY = null,
} = {}) {
    if (!present(sim, member)) return 'absent';
    const unit = member.index;
    const variation = 0.92 + ((member.uid * 17) % 11) * 0.014;
    const injury = Math.min(2, Math.max(0, fraction) * (member.exposure ?? 1) * variation);
    const fallbackAngle = (wreck.yaw ?? 0) + (member.uid % 2 ? 0.95 : -0.95);
    const rawDx = Number.isFinite(dirX) ? dirX : Math.sin(fallbackAngle);
    const rawDy = Number.isFinite(dirY) ? dirY : Math.cos(fallbackAngle);
    const dLen = Math.hypot(rawDx, rawDy);
    const kx = dLen > 1e-5 ? rawDx / dLen : Math.sin(fallbackAngle);
    const ky = dLen > 1e-5 ? rawDy / dLen : Math.cos(fallbackAngle);

    sim.embarkedFerryId[unit] = -1;
    sim.passengerTransfersByUnit?.delete(unit);
    if (sim.lastHitDirX) {
        sim.lastHitDirX[unit] = kx;
        sim.lastHitDirY[unit] = ky;
        sim.lastHitSeverity[unit] = Math.min(1, injury);
        if (sim.lastHitIsEnergy) sim.lastHitIsEnergy[unit] = (wreck.era ?? 3) >= 4 ? 1 : 0;
    }
    const damage = sim.maxHp[unit] * injury;
    sim.hp[unit] = Math.max(0, sim.hp[unit] - damage);
    if (point) {
        sim.x[unit] = sim.prevX[unit] = sim.homeX[unit] = sim.goalX[unit] = point[0];
        sim.y[unit] = sim.prevY[unit] = sim.homeY[unit] = sim.goalY[unit] = point[1];
        sim._unitPatrolPath?.delete(unit);
    }
    if (sim.hp[unit] <= 0) {
        sim.killUnit(unit, wreck.killerIdx ?? -1, {
            launch: eject ? 4.2 : 0,
            liftMetres: wreck.liftMetres ?? 0,
        });
        return 'killed';
    }
    const traumaSource = {
        source: TRAUMA_SOURCES.VEHICLE_SHOCK,
        cookOff: Boolean(cookOff || (eject && wreck.canCookOff)),
        lateExit: Boolean(lateExit),
        vehicleFailure: wreck.failure,
        severeBlast: Boolean(eject || cookOff),
        hitZone,
    };
    const wound = recordMedicalTrauma(sim, unit, damage, traumaSource);
    sim.suppression[unit] = Math.max(sim.suppression[unit], Math.min(1, injury * 1.7));
    sim.morale[unit] = Math.max(0.08, sim.morale[unit] - injury * 0.39);
    if (injury >= 0.16 && typeof sim.applyUnitKnockback === 'function') {
        sim.applyUnitKnockback(unit, kx, ky, (eject ? 0.014 : 0.008) * Math.min(1.2, injury * 1.8));
    }
    if ((eject || cookOff || lateExit) && injury >= 0.25) {
        knockDownUnit(sim, unit, 1.5 + injury * 2.2, eject ? 0.32 : 0.20);
    }
    return (wound || injury >= 0.25) ? 'wounded' : 'escaped';
}

function emitVehicleBlastImpact(sim, wreck, { cookOff = false } = {}) {
    const radiusWorld = cookOff
        ? Math.max(0.013, metresToWorld(wreck.cookOffBlastRadiusMetres || 9.5) / SANDTABLE_WORLD_W)
        : 0.010;
    sim.projectiles?.spawnImpact({
        kind: IMPACT_KINDS.ARTILLERY_BLAST,
        surface: IMPACT_SURFACES.VEHICLE,
        factionIdx: wreck.factionIdx ?? 0,
        x: wreck.x,
        y: wreck.y,
        z: 0.005,
        isEnergy: Boolean(cookOff && wreck.isEnergyCookOff),
        duration: cookOff ? 1.05 : 0.72,
        radius: radiusWorld,
    });
}

function triggerTankCookOffBlast(sim, state, wreck, alreadyHandledUids = new Set()) {
    if (!wreck.canCookOff || wreck.cookOffTriggered) return null;
    wreck.cookOffTriggered = true;
    wreck.cookOffCount = (wreck.cookOffCount ?? 0) + 1;
    wreck.detonatedAtSec = sim.simTimeSec;

    emitVehicleBlastImpact(sim, wreck, { cookOff: true });

    const blastRadiusMetres = wreck.cookOffBlastRadiusMetres || 9.5;
    const baseInfantryDamage = wreck.cookOffInfantryDamage || 120;
    const baseVehicleDamage = wreck.cookOffVehicleDamage || 75;
    const occupantsByUid = new Map((wreck.occupants ?? []).map((member) => [member.uid, member]));
    let unitsAffected = 0;
    let vehiclesAffected = 0;

    for (let u = 0; u < sim.capacity; u += 1) {
        if (!sim.alive[u]) continue;
        const uid = sim.unitUid[u];
        if (alreadyHandledUids.has(uid)) continue;
        if (u === wreck.equipment && uid === wreck.vehicleUid) continue;
        if (sim.embarkedFerryId[u] >= 0) continue;

        const distMetres = planeDistanceMetres(wreck.x, wreck.y, sim.x[u], sim.y[u]);
        if (distMetres > blastRadiusMetres) continue;

        const falloff = Math.max(0.22, 1 - (distMetres / blastRadiusMetres) * 0.78);
        const dx = (sim.x[u] - wreck.x) * SANDTABLE_WORLD_W;
        const dy = (sim.y[u] - wreck.y) * SANDTABLE_WORLD_H;
        const dLen = Math.hypot(dx, dy);
        const angle = (wreck.yaw ?? 0) + ((uid * 19) % 13) * 0.48;
        const kx = dLen > 1e-5 ? dx / dLen : Math.sin(angle);
        const ky = dLen > 1e-5 ? dy / dLen : Math.cos(angle);

        const role = sim.role[u];
        const era = sim.unitEra?.[u] ?? 3;
        const spec = getEraRoleSpec(role, era);

        if (spec.isVehicle) {
            vehiclesAffected += 1;
            const armorMit = (spec.armorTier ?? 1) >= 3 ? 0.72 : 1.0;
            const dmg = baseVehicleDamage * falloff * armorMit;
            const hpBefore = sim.hp[u];
            sim.hp[u] -= dmg;
            if (sim.lastHitDirX) {
                sim.lastHitDirX[u] = kx;
                sim.lastHitDirY[u] = ky;
                sim.lastHitSeverity[u] = Math.min(1, 0.55 + 0.45 * falloff);
                if (sim.lastHitIsEnergy) sim.lastHitIsEnergy[u] = wreck.isEnergyCookOff ? 1 : 0;
            }
            if (sim.hp[u] <= 0) {
                sim.hp[u] = 0;
                const vehicleFailure = classifyVehicleFailure({
                    damage: dmg,
                    hpBefore,
                    maxHp: sim.maxHp[u],
                    explosive: true,
                    role,
                    era,
                    ammo: sim.ammo?.[u] ?? 0,
                    maxAmmo: sim.maxAmmo?.[u] ?? 0,
                });
                sim.killUnit(u, wreck.killerIdx ?? -1, { vehicleFailure, cookOffSplash: true });
            }
            continue;
        }

        unitsAffected += 1;
        const dmg = baseInfantryDamage * falloff;
        const occupant = occupantsByUid.get(uid);
        if (sim.lastHitDirX) {
            sim.lastHitDirX[u] = kx;
            sim.lastHitDirY[u] = ky;
            sim.lastHitSeverity[u] = Math.min(1, 0.48 + 0.52 * falloff);
            if (sim.lastHitIsEnergy) sim.lastHitIsEnergy[u] = wreck.isEnergyCookOff ? 1 : 0;
        }
        sim.hp[u] = Math.max(0, sim.hp[u] - dmg);
        sim.morale[u] = Math.max(0.05, sim.morale[u] - 0.32 * falloff);
        if (sim.suppression) {
            sim.suppression[u] = Math.min(1, sim.suppression[u] + 0.65 * falloff);
        }
        if (typeof sim.applyUnitKnockback === 'function') {
            sim.applyUnitKnockback(u, kx, ky, 0.014 * falloff);
        }
        if (sim.hp[u] <= 0) {
            sim.killUnit(u, wreck.killerIdx ?? -1, { launch: 2.4 + 2.4 * falloff, liftMetres: 0.25 });
            if (occupant) {
                occupant.result = 'killed';
                occupant.phase = 'killed';
                occupant.blastExposure = 'beside_hull';
            }
        } else {
            const wound = recordMedicalTrauma(sim, u, dmg, {
                source: TRAUMA_SOURCES.VEHICLE_SHOCK,
                cookOff: true,
                severeBlast: true,
                vehicleFailure: VEHICLE_FAILURE.BURNING,
            });
            knockDownUnit(sim, u, 1.4 + 2.4 * falloff, 0.28);
            if (occupant) {
                occupant.result = wound ? 'wounded' : (occupant.result ?? 'escaped');
                occupant.blastExposure = 'beside_hull';
            }
        }
    }

    // Secondary blast can ignite adjacent disabled wrecks without re-triggering already burning/destroyed ones.
    for (const other of sim.vehicleEvacuations) {
        if (!other || other === wreck || other.resolved) continue;
        if (other.hazardStage !== VEHICLE_HAZARD_STAGES.DISABLED) continue;
        if (planeDistanceMetres(wreck.x, wreck.y, other.x, other.y) <= blastRadiusMetres) {
            escalateVehicleHazard(sim, state, other.hazardId, VEHICLE_FAILURE.BURNING, { killerIdx: wreck.killerIdx });
        }
    }

    wreck.cookOffSummary = {
        blastRadiusMetres,
        unitsAffected,
        vehiclesAffected,
        detonatedAtSec: sim.simTimeSec,
    };
    return wreck.cookOffSummary;
}

function resolveVehicleGeometry(sim, key, wreck, crew, role, era) {
    const dims = role != null ? getGroundUnitDimensions(role, era) : null;
    const halfWidth = crew?.halfWidth ?? (dims && dims.width > 0 ? (dims.width * METRES_PER_WORLD_UNIT) / 2 : 1.6);
    const halfLength = crew?.halfLength ?? (dims && dims.length > 0 ? (dims.length * METRES_PER_WORLD_UNIT) / 2 : 2.8);
    const clearanceRadius = crew?.clearanceRadius
        ?? (dims ? dims.radius * METRES_PER_WORLD_UNIT : (wreck.exitDistance ?? 3.4));
    return {
        anchor: { x: wreck.x, y: wreck.y, yaw: wreck.yaw ?? 0 },
        role,
        era,
        halfWidth,
        halfLength,
        mountHeight: crew?.mountHeight ?? (dims?.height ? dims.height * METRES_PER_WORLD_UNIT * 0.6 : 1.15),
        clearanceRadius,
        enclosed: crew?.enclosed ?? (role != null ? !getEraRoleSpec(role, era)?.isTowed : true),
        openPlatform: Boolean(crew?.openPlatform),
        rearEntry: Boolean(crew?.rearEntry),
        cabScale: crew?.cabScale ?? null,
        cartScale: crew?.cartScale ?? null,
        entrySide: crew?.entrySide ?? -1,
        convoyId: wreck.convoyId ?? null,
    };
}

function finalizeBurningDetonation(sim, state, wreck) {
    if (wreck.resolved) return;
    wreck.hazardStage = nextVehicleHazardStage(wreck.hazardStage, 'deadline');
    wreck.destroyedAt = sim.simTimeSec;
    appendStageHistory(wreck, wreck.hazardStage);

    const alreadyHandledUids = new Set();
    for (const member of wreck.occupants ?? []) {
        if (!present(sim, member)) {
            member.result ??= 'absent';
            member.phase = 'absent';
            continue;
        }
        if (member.phase === 'queued' || member.phase === 'opening') {
            alreadyHandledUids.add(member.uid);
            member.seatReleased = true;
            member.seatReleasedAtSec ??= sim.simTimeSec;
            member.blastExposure = 'inside_hull';
            const interiorFraction = wreck.canCookOff ? 1.28 : 0.85;
            member.result = applyWreckOccupantDamage(sim, member, wreck, interiorFraction, {
                eject: true,
                cookOff: wreck.canCookOff,
            });
            member.phase = member.result === 'killed' ? 'killed' : 'escaped';
        } else if (member.phase === 'exiting') {
            alreadyHandledUids.add(member.uid);
            member.seatReleased = true;
            member.seatReleasedAtSec ??= sim.simTimeSec;
            member.blastExposure = 'in_hatch';
            const progress = Math.max(0, Math.min(1, member.progress ?? 0));
            const hatchFraction = (wreck.canCookOff ? 0.54 : 0.32) + (1 - progress) * (wreck.canCookOff ? 0.26 : 0.16);
            const dropPoint = member.anchor?.dropPoint ?? null;
            const dx = dropPoint ? (dropPoint[0] - wreck.x) * SANDTABLE_WORLD_W : null;
            const dy = dropPoint ? (dropPoint[1] - wreck.y) * SANDTABLE_WORLD_H : null;
            member.result = applyWreckOccupantDamage(sim, member, wreck, hatchFraction, {
                eject: true,
                cookOff: wreck.canCookOff,
                point: dropPoint,
                dirX: dx,
                dirY: dy,
            });
            member.phase = member.result === 'killed' ? 'killed' : 'escaped';
        }
    }

    if (wreck.canCookOff && !wreck.cookOffTriggered) {
        triggerTankCookOffBlast(sim, state, wreck, alreadyHandledUids);
    } else if (!wreck.canCookOff) {
        // Non-tank burning vehicle finishes burning out without tank ammo cook-off shrapnel blast.
        emitVehicleBlastImpact(sim, wreck, { cookOff: false });
    }

    for (const member of wreck.occupants ?? []) {
        if (!present(sim, member)) {
            member.result ??= 'absent';
            continue;
        }
        if (member.phase === 'clearing') {
            member.phase = 'escaped';
            member.blastExposure ??= 'clear_safe';
            member.result ??= getMedicalWound(sim, member.index) ? 'wounded' : 'escaped';
        } else if (member.phase === 'escaped') {
            member.blastExposure ??= 'clear_safe';
            member.result ??= getMedicalWound(sim, member.index) ? 'wounded' : 'escaped';
        }
    }

    wreck.resolved = true;
    wreck.evacuationComplete = true;
    wreck.retainUntilSec = sim.simTimeSec + RESOLVED_RETENTION_SEC;
    sim.summaryRevision += 1;
}

export function escalateVehicleHazard(sim, state, hazardIdOrUid, nextFailure, { killerIdx = null } = {}) {
    const wreck = getVehicleHazard(sim, hazardIdOrUid);
    if (!wreck || wreck.resolved) return wreck;
    if (compareVehicleFailureSeverity(nextFailure, wreck.failure) <= 0) return wreck;

    if (Number.isInteger(killerIdx) && killerIdx >= 0) wreck.killerIdx = killerIdx;
    wreck.failure = nextFailure;
    wreck.evacuationComplete = false;
    wreck.retainUntilSec = null;

    if (nextFailure === VEHICLE_FAILURE.BURNING) {
        wreck.hazardStage = nextVehicleHazardStage(wreck.hazardStage, 'burning');
        wreck.burningAt = sim.simTimeSec;
        wreck.deadline = sim.simTimeSec + (wreck.evacuationWindowSec ?? VEHICLE_FIRE_WINDOW_SEC);
        wreck.lastSteppedAtSec = sim.simTimeSec;
        appendStageHistory(wreck, wreck.hazardStage);
        sim.summaryRevision += 1;
        return wreck;
    }

    if (nextFailure === VEHICLE_FAILURE.CATASTROPHIC) {
        finalizeBurningDetonation(sim, state, wreck);
        return wreck;
    }
    return wreck;
}

export function beginGroundCrewEvacuation(sim, state, key, wreck, occupants = snapshotOccupiedCrew(sim, key)) {
    const isUnitKey = typeof key === 'number';
    const crew = sim.equipmentCrews?.get(key);
    const role = wreck.role ?? crew?.role ?? (isUnitKey ? sim.role?.[key] : null);
    const era = wreck.era ?? crew?.era ?? (isUnitKey ? (sim.unitEra?.[key] ?? 3) : 3);
    const vehicleUid = wreck.vehicleUid ?? crew?.uid ?? (isUnitKey ? sim.unitUid?.[key] : null);
    const ammo = wreck.ammo ?? (isUnitKey ? (sim.ammo?.[key] ?? 0) : 0);
    const maxAmmo = wreck.maxAmmo ?? (isUnitKey ? (sim.maxAmmo?.[key] ?? 0) : 0);
    const hazardId = resolveHazardId(key, wreck, vehicleUid);

    const existing = getVehicleHazard(sim, hazardId);
    if (existing) {
        if (existing.resolved) return existing;
        return escalateVehicleHazard(sim, state, existing.hazardId, wreck.failure, { killerIdx: wreck.killerIdx });
    }

    const cookOffProfile = resolveVehicleCookOffProfile({
        role,
        era,
        ammo,
        maxAmmo,
        convoyId: wreck.convoyId ?? null,
        vehicleUid: vehicleUid ?? 0,
        failure: wreck.failure,
    });
    const geometry = resolveVehicleGeometry(sim, key, wreck, crew, role, era);
    geometry.clearDistanceMetres = cookOffProfile.blastRadiusMetres + 0.85;
    const cabinId = resolveNumericCabinId(crew?.cabinId ?? wreck.cabinId ?? wreck.convoyId, key, hazardId);
    const startSec = sim.simTimeSec;

    if (crew) {
        crew.evacuating = true;
        detachEquipmentCrew(sim, state, key);
    }

    const record = {
        ...wreck,
        hazardId,
        vehicleUid: vehicleUid ?? null,
        role,
        era,
        cabinId,
        hazardStage: cookOffProfile.initialStage,
        stageHistory: [cookOffProfile.initialStage],
        canCookOff: cookOffProfile.canCookOff,
        ammoRatio: cookOffProfile.ammoRatio,
        cookOffTriggered: false,
        cookOffCount: 0,
        detonatedAtSec: null,
        cookOffBlastRadiusMetres: cookOffProfile.blastRadiusMetres,
        cookOffInfantryDamage: cookOffProfile.infantryBlastDamage,
        cookOffVehicleDamage: cookOffProfile.vehicleBlastDamage,
        isEnergyCookOff: cookOffProfile.isEnergyCookOff,
        evacuationWindowSec: cookOffProfile.evacuationWindowSec,
        startedAt: startSec,
        burningAt: wreck.failure === VEHICLE_FAILURE.BURNING ? startSec : null,
        deadline: wreck.failure === VEHICLE_FAILURE.BURNING ? startSec + cookOffProfile.evacuationWindowSec : null,
        destroyedAt: wreck.failure === VEHICLE_FAILURE.CATASTROPHIC ? startSec : null,
        lastSteppedAtSec: startSec,
        accessOpen: geometry.enclosed && !geometry.openPlatform ? 0 : 1,
        openedAnchors: {},
        vehicleGeometry: geometry,
        resolved: false,
        evacuationComplete: false,
        retainUntilSec: null,
        occupants: [],
    };

    const normalizedOccupants = [];
    for (let i = 0; i < occupants.length; i += 1) {
        const raw = occupants[i];
        if (!present(sim, raw)) continue;
        const seat = Number.isInteger(raw.seat) ? raw.seat : i;
        const selected = selectVehicleExitAnchor(state, geometry, seat);
        normalizedOccupants.push({
            index: raw.index,
            uid: raw.uid,
            seat,
            job: raw.job ?? crew?.stations?.[seat] ?? null,
            exposure: raw.exposure ?? 1,
            phase: 'queued',
            progress: 0,
            openProgress: 0,
            seatReleased: false,
            seatReleasedAtSec: null,
            exitStartedAtSec: null,
            anchor: selected?.anchor ?? null,
            exitKind: selected?.anchor?.kind ?? null,
            anchorId: selected?.anchor?.id ?? null,
            blockedPrimary: Boolean(selected?.blockedPrimary),
            fallbackUsed: Boolean(selected?.fallbackUsed),
            blockedAnchorIds: selected?.blockedAnchorIds ?? [],
            lateExitInjured: false,
            blastExposure: null,
            result: null,
        });
    }
    record.occupants = normalizedOccupants;

    if (wreck.failure === VEHICLE_FAILURE.CATASTROPHIC) {
        const alreadyHandledUids = new Set();
        for (const member of record.occupants) {
            alreadyHandledUids.add(member.uid);
            member.seatReleased = true;
            member.seatReleasedAtSec = startSec;
            member.blastExposure = 'inside_hull';
            member.result = applyWreckOccupantDamage(sim, member, record, 1.32, {
                eject: true,
                cookOff: record.canCookOff,
            });
            member.phase = member.result === 'killed' ? 'killed' : 'escaped';
        }
        if (record.canCookOff) {
            triggerTankCookOffBlast(sim, state, record, alreadyHandledUids);
        }
        record.resolved = true;
        record.evacuationComplete = true;
        record.retainUntilSec = startSec + RESOLVED_RETENTION_SEC;
        sim.vehicleEvacuations.push(record);
        pruneResolvedHazards(sim);
        sim.summaryRevision += 1;
        return record;
    }

    for (const member of record.occupants) {
        sim.x[member.index] = sim.prevX[member.index] = wreck.x;
        sim.y[member.index] = sim.prevY[member.index] = wreck.y;
        sim.vx[member.index] = sim.vy[member.index] = 0;
        sim.embarkedFerryId[member.index] = cabinId;
    }

    if (record.occupants.length === 0 && wreck.failure === VEHICLE_FAILURE.DISABLED) {
        record.evacuationComplete = true;
        record.retainUntilSec = startSec + RESOLVED_RETENTION_SEC;
    }

    sim.vehicleEvacuations.push(record);
    pruneResolvedHazards(sim);
    sim.summaryRevision += 1;
    return record;
}

function interpolateExitPosition(wreck, anchor, progress) {
    const t = Math.max(0, Math.min(1, progress));
    if (t <= VEHICLE_EXIT_THRESHOLD) {
        const u = t / VEHICLE_EXIT_THRESHOLD;
        return [
            wreck.x + (anchor.hatchPoint[0] - wreck.x) * u,
            wreck.y + (anchor.hatchPoint[1] - wreck.y) * u,
        ];
    }
    const u = (t - VEHICLE_EXIT_THRESHOLD) / (1 - VEHICLE_EXIT_THRESHOLD);
    return [
        anchor.hatchPoint[0] + (anchor.dropPoint[0] - anchor.hatchPoint[0]) * u,
        anchor.hatchPoint[1] + (anchor.dropPoint[1] - anchor.hatchPoint[1]) * u,
    ];
}

function normalizeLegacyWreck(sim, state, wreck) {
    if (!wreck.hazardStage) {
        wreck.hazardStage = wreck.failure === VEHICLE_FAILURE.BURNING
            ? VEHICLE_HAZARD_STAGES.BURNING
            : VEHICLE_HAZARD_STAGES.DISABLED;
    }
    wreck.stageHistory ??= [wreck.hazardStage];
    wreck.openedAnchors ??= {};
    wreck.hazardId ??= resolveHazardId(wreck.equipment ?? wreck.convoyId ?? 'legacy', wreck, wreck.vehicleUid);
    wreck.cabinId ??= resolveNumericCabinId(wreck.convoyId, wreck.equipment, wreck.hazardId);
    wreck.vehicleGeometry ??= resolveVehicleGeometry(sim, wreck.equipment, wreck, null, wreck.role ?? null, wreck.era ?? 3);
    wreck.evacuationWindowSec ??= VEHICLE_FIRE_WINDOW_SEC;
    if (wreck.burningAt == null && wreck.hazardStage === VEHICLE_HAZARD_STAGES.BURNING) {
        wreck.burningAt = wreck.startedAt ?? sim.simTimeSec;
    }
    for (let i = 0; i < (wreck.occupants?.length ?? 0); i += 1) {
        const member = wreck.occupants[i];
        if (!member.phase) {
            member.seat ??= i;
            member.phase = member.result ? 'escaped' : 'queued';
            member.progress ??= 0;
            member.openProgress ??= 0;
            member.seatReleased ??= sim.embarkedFerryId[member.index] < 0;
            if (!member.anchor && !member.result) {
                const selected = selectVehicleExitAnchor(state, wreck.vehicleGeometry, member.seat);
                member.anchor = selected?.anchor ?? null;
                member.exitKind = selected?.anchor?.kind ?? null;
                member.anchorId = selected?.anchor?.id ?? null;
                member.blockedPrimary = Boolean(selected?.blockedPrimary);
                member.fallbackUsed = Boolean(selected?.fallbackUsed);
                member.blockedAnchorIds = selected?.blockedAnchorIds ?? [];
            }
        }
    }
}

function stepWreckOccupantsSubstep(sim, state, wreck, substepDt, substepTime) {
    const activeByAnchor = new Map();
    for (const member of wreck.occupants) {
        if ((member.phase === 'opening' || member.phase === 'exiting') && member.anchorId) {
            activeByAnchor.set(member.anchorId, (activeByAnchor.get(member.anchorId) ?? 0) + 1);
        }
    }

    const burning = wreck.hazardStage === VEHICLE_HAZARD_STAGES.BURNING;

    for (const member of wreck.occupants) {
        if (member.phase === 'escaped' || member.phase === 'killed' || member.phase === 'absent') continue;
        if (!present(sim, member)) {
            if (member.anchorId && (member.phase === 'opening' || member.phase === 'exiting')) {
                activeByAnchor.set(member.anchorId, Math.max(0, (activeByAnchor.get(member.anchorId) ?? 1) - 1));
            }
            member.phase = 'absent';
            member.result ??= 'absent';
            continue;
        }

        const unit = member.index;
        const speedFactor = crewEvacuationSpeedFactor(sim, unit);

        if (member.phase === 'queued') {
            sim.x[unit] = sim.prevX[unit] = wreck.x;
            sim.y[unit] = sim.prevY[unit] = wreck.y;
            sim.vx[unit] = sim.vy[unit] = 0;
            sim.embarkedFerryId[unit] = wreck.cabinId;

            if (!member.anchor) {
                const selected = selectVehicleExitAnchor(state, wreck.vehicleGeometry, member.seat);
                if (!selected) continue;
                member.anchor = selected.anchor;
                member.exitKind = selected.anchor.kind;
                member.anchorId = selected.anchor.id;
                member.blockedPrimary = selected.blockedPrimary;
                member.fallbackUsed = selected.fallbackUsed;
                member.blockedAnchorIds = selected.blockedAnchorIds;
            }
            const anchor = member.anchor;
            const currentUsers = activeByAnchor.get(anchor.id) ?? 0;
            if (currentUsers >= (anchor.capacity ?? 1)) continue;

            activeByAnchor.set(anchor.id, currentUsers + 1);
            member.exitStartedAtSec = substepTime;
            if (anchor.openSec > 0 && !wreck.openedAnchors[anchor.id]) {
                member.phase = 'opening';
                member.openProgress = 0;
            } else {
                member.phase = 'exiting';
                member.progress = 0;
            }
        }

        if (member.phase === 'opening') {
            const anchor = member.anchor;
            sim.embarkedFerryId[unit] = wreck.cabinId;
            member.openProgress = Math.min(1, member.openProgress + (substepDt * speedFactor) / Math.max(0.05, anchor.openSec));
            wreck.accessOpen = Math.max(wreck.accessOpen ?? 0, member.openProgress);
            if (member.openProgress >= 1) {
                wreck.openedAnchors[anchor.id] = true;
                wreck.accessOpen = 1;
                member.phase = 'exiting';
                member.progress = 0;
            }
            continue;
        }

        if (member.phase === 'exiting') {
            const anchor = member.anchor;
            const climbSec = Math.max(0.15, anchor.climbSec ?? 0.85);
            member.progress = Math.min(1, member.progress + (substepDt * speedFactor) / climbSec);
            const [ex, ey] = interpolateExitPosition(wreck, anchor, member.progress);
            sim.x[unit] = ex;
            sim.y[unit] = ey;
            sim.yaw[unit] = Math.atan2((anchor.dropPoint[0] - wreck.x) * SANDTABLE_WORLD_W, (anchor.dropPoint[1] - wreck.y) * SANDTABLE_WORLD_H);
            if (member.progress < 1) {
                sim.embarkedFerryId[unit] = wreck.cabinId;
                continue;
            }

            // Reached actual egress contact point -> release seat and step onto passable ground.
            activeByAnchor.set(anchor.id, Math.max(0, (activeByAnchor.get(anchor.id) ?? 1) - 1));
            member.seatReleased = true;
            member.seatReleasedAtSec = substepTime;
            sim.embarkedFerryId[unit] = -1;
            sim.passengerTransfersByUnit?.delete(unit);
            sim.x[unit] = sim.prevX[unit] = anchor.dropPoint[0];
            sim.y[unit] = sim.prevY[unit] = anchor.dropPoint[1];
            sim.homeX[unit] = sim.goalX[unit] = anchor.clearPoint[0];
            sim.homeY[unit] = sim.goalY[unit] = anchor.clearPoint[1];
            sim._unitPatrolPath?.delete(unit);

            if (wreck.hazardStage === VEHICLE_HAZARD_STAGES.BURNING) {
                const fireDuration = Math.max(0.5, (wreck.deadline ?? (substepTime + VEHICLE_FIRE_WINDOW_SEC)) - (wreck.burningAt ?? wreck.startedAt));
                const fireProgress = Math.max(0, Math.min(1, (substepTime - (wreck.burningAt ?? wreck.startedAt)) / fireDuration));
                if (fireProgress > 0.42) {
                    const lateBurnFraction = 0.19 + (fireProgress - 0.42) * 0.32;
                    const dx = (anchor.dropPoint[0] - wreck.x) * SANDTABLE_WORLD_W;
                    const dy = (anchor.dropPoint[1] - wreck.y) * SANDTABLE_WORLD_H;
                    const outcome = applyWreckOccupantDamage(sim, member, wreck, lateBurnFraction, {
                        point: anchor.dropPoint,
                        lateExit: true,
                        dirX: dx,
                        dirY: dy,
                    });
                    if (outcome === 'killed') {
                        member.phase = 'killed';
                        member.result = 'killed';
                        continue;
                    }
                    if (outcome === 'wounded') {
                        member.lateExitInjured = true;
                        member.result = 'wounded';
                    }
                }
            }
            member.phase = 'clearing';
            continue;
        }

        if (member.phase === 'clearing') {
            const anchor = member.anchor;
            if (!anchor) {
                member.phase = 'escaped';
                member.result ??= getMedicalWound(sim, unit) ? 'wounded' : 'escaped';
                continue;
            }
            if (hasMedicalMovementOverride(sim, unit)) {
                // Knocked down, self-aiding, or under medic care — let H1/H2 own movement.
                continue;
            }
            const paceLimit = burning ? getUnitPerformance(sim.role[unit]).run : DISABLED_FLEE_SPEED_METRES_PER_SEC;
            const arrived = moveTo(sim, unit, anchor.clearPoint, paceLimit * speedFactor, substepDt, Infinity, burning);
            const clearsBlast = burning && wreck.canCookOff;
            const clear = clearsBlast
                ? planeDistanceMetres(wreck.x, wreck.y, sim.x[unit], sim.y[unit]) >= wreck.cookOffBlastRadiusMetres + 0.85
                : arrived;
            if (clear) {
                sim.vx[unit] = sim.vy[unit] = 0;
                member.phase = 'escaped';
                member.blastExposure ??= 'clear_safe';
                member.result ??= getMedicalWound(sim, unit) ? 'wounded' : 'escaped';
            }
        }
    }
}

export function stepGroundCrewEvacuations(sim, state, dtOverride = null) {
    sim?.vehicleEvacuationMovement?.clear();
    if (!sim?.vehicleEvacuations?.length) return;
    const now = sim.simTimeSec;

    for (let i = sim.vehicleEvacuations.length - 1; i >= 0; i -= 1) {
        const wreck = sim.vehicleEvacuations[i];
        if (wreck.resolved) continue;
        normalizeLegacyWreck(sim, state, wreck);

        const prevTime = Number.isFinite(wreck.lastSteppedAtSec) ? wreck.lastSteppedAtSec : now - BATTLEFIELD_STEP_DT;
        const targetTime = Number.isFinite(dtOverride) ? prevTime + Math.max(0, dtOverride) : now;
        const stepLimitTime = wreck.hazardStage === VEHICLE_HAZARD_STAGES.BURNING && Number.isFinite(wreck.deadline)
            ? Math.min(targetTime, wreck.deadline)
            : targetTime;
        const totalDt = Math.max(0, stepLimitTime - prevTime);

        if (totalDt > 1e-6 && !wreck.evacuationComplete) {
            const steps = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(totalDt / MAX_SUBSTEP_DT)));
            const subDt = totalDt / steps;
            for (let s = 1; s <= steps; s += 1) {
                stepWreckOccupantsSubstep(sim, state, wreck, subDt, prevTime + subDt * s);
            }
        }
        wreck.lastSteppedAtSec = targetTime;

        const detonating = wreck.hazardStage === VEHICLE_HAZARD_STAGES.BURNING
            && Number.isFinite(wreck.deadline)
            && targetTime + 1e-6 >= wreck.deadline;
        if (detonating) {
            finalizeBurningDetonation(sim, state, wreck);
            continue;
        }

        if (wreck.hazardStage === VEHICLE_HAZARD_STAGES.DISABLED && !wreck.evacuationComplete) {
            const anyActive = (wreck.occupants ?? []).some((member) => (
                member.phase === 'queued'
                || member.phase === 'opening'
                || member.phase === 'exiting'
                || member.phase === 'clearing'
            ));
            if (!anyActive) {
                wreck.evacuationComplete = true;
                wreck.retainUntilSec = now + RESOLVED_RETENTION_SEC;
                sim.summaryRevision += 1;
            }
        }
        for (const member of wreck.occupants ?? []) {
            if (member.phase === 'clearing' && present(sim, member)) {
                sim.vehicleEvacuationMovement?.add(member.index);
            }
        }
    }

    pruneResolvedHazards(sim);
}
