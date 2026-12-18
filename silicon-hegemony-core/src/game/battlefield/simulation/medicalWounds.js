import { getEraRoleSpec } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { PROJECTILE_KINDS } from '../projectiles/projectileCatalog.js';
import { routeDistance } from '../navigation/routeGeometry.js';
import { isUnitRecoveringFromImpact } from './ragdollEvents.js';
import { recordHumanCare } from './humanCostLedger.js';
import { HUMAN_ACTION_TIMING } from '../humanActionTiming.js';

export const LIMB_INJURY = Object.freeze({ LEFT_ARM: 1, RIGHT_ARM: 2, LEFT_LEG: 4, RIGHT_LEG: 8 });
export const LEG_INJURY_MASK = LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG;
export const ARM_INJURY_MASK = LIMB_INJURY.LEFT_ARM | LIMB_INJURY.RIGHT_ARM;
const KNOWN_LIMBS = Object.values(LIMB_INJURY);

export const TRAUMA_SOURCES = Object.freeze({
    MELEE_BLADE: 'melee_blade',
    MELEE_PIERCE: 'melee_pierce',
    MELEE_BLUNT: 'melee_blunt',
    BULLET: 'bullet',
    ARROW_JAVELIN: 'arrow_javelin',
    BOULDER: 'boulder',
    SHELL_EXPLOSION: 'explosion',
    MISSILE: 'missile',
    VEHICLE_SHOCK: 'vehicle_shock',
});

export const TRAUMA_SEVERITY = Object.freeze({
    NONE: 'none',
    MINOR: 'minor',
    SEVERE: 'severe',
    AMPUTATION: 'amputation',
});

export const TRAUMA_HIT_ZONES = Object.freeze({
    TORSO: 'torso',
    LEFT_ARM: 'left_arm',
    RIGHT_ARM: 'right_arm',
    LEFT_LEG: 'left_leg',
    RIGHT_LEG: 'right_leg',
    HEAD: 'head',
});

const SEVERITY_RANK = Object.freeze({
    [TRAUMA_SEVERITY.NONE]: 0,
    [TRAUMA_SEVERITY.MINOR]: 1,
    [TRAUMA_SEVERITY.SEVERE]: 2,
    [TRAUMA_SEVERITY.AMPUTATION]: 3,
});

const HIT_ZONE_TO_LIMB = Object.freeze({
    [TRAUMA_HIT_ZONES.LEFT_ARM]: LIMB_INJURY.LEFT_ARM,
    [TRAUMA_HIT_ZONES.RIGHT_ARM]: LIMB_INJURY.RIGHT_ARM,
    [TRAUMA_HIT_ZONES.LEFT_LEG]: LIMB_INJURY.LEFT_LEG,
    [TRAUMA_HIT_ZONES.RIGHT_LEG]: LIMB_INJURY.RIGHT_LEG,
});

const UPPER_LIMB_POOL = Object.freeze([
    LIMB_INJURY.LEFT_ARM,
    LIMB_INJURY.RIGHT_ARM,
    LIMB_INJURY.LEFT_LEG,
    LIMB_INJURY.RIGHT_LEG,
]);

const BLAST_LIMB_POOL = Object.freeze([
    LIMB_INJURY.LEFT_LEG,
    LIMB_INJURY.RIGHT_LEG,
    LIMB_INJURY.LEFT_ARM,
    LIMB_INJURY.RIGHT_ARM,
]);

const MELEE_ZONE_POOL = Object.freeze([
    TRAUMA_HIT_ZONES.TORSO,
    TRAUMA_HIT_ZONES.LEFT_ARM,
    TRAUMA_HIT_ZONES.RIGHT_ARM,
    TRAUMA_HIT_ZONES.LEFT_LEG,
    TRAUMA_HIT_ZONES.RIGHT_LEG,
    TRAUMA_HIT_ZONES.HEAD,
]);

const BLAST_ZONE_POOL = Object.freeze([
    TRAUMA_HIT_ZONES.TORSO,
    TRAUMA_HIT_ZONES.LEFT_LEG,
    TRAUMA_HIT_ZONES.RIGHT_LEG,
    TRAUMA_HIT_ZONES.LEFT_ARM,
    TRAUMA_HIT_ZONES.RIGHT_ARM,
]);

export const TRAUMA_PROFILES = Object.freeze({
    [TRAUMA_SOURCES.MELEE_BLADE]: Object.freeze({
        source: TRAUMA_SOURCES.MELEE_BLADE,
        sourceCode: 1,
        category: 'melee',
        minHitRatio: 0.16,
        maxRemainingHpRatio: 0.78,
        bleedScale: 1.95,
        severeHitRatio: 0.36,
        amputationHitRatio: 0.48,
        guaranteedAmputationHitRatio: 0.66,
        amputationMod: 3,
        knockdownHitRatio: 0.50,
        knockdownLaunch: 1.15,
        severeBlast: false,
        limbPool: UPPER_LIMB_POOL,
        zonePool: MELEE_ZONE_POOL,
    }),
    [TRAUMA_SOURCES.MELEE_PIERCE]: Object.freeze({
        source: TRAUMA_SOURCES.MELEE_PIERCE,
        sourceCode: 2,
        category: 'melee',
        minHitRatio: 0.18,
        maxRemainingHpRatio: 0.76,
        bleedScale: 1.75,
        severeHitRatio: 0.38,
        amputationHitRatio: 0.56,
        guaranteedAmputationHitRatio: 0.74,
        amputationMod: 4,
        knockdownHitRatio: 0.46,
        knockdownLaunch: 1.55,
        severeBlast: false,
        limbPool: UPPER_LIMB_POOL,
        zonePool: MELEE_ZONE_POOL,
    }),
    [TRAUMA_SOURCES.MELEE_BLUNT]: Object.freeze({
        source: TRAUMA_SOURCES.MELEE_BLUNT,
        sourceCode: 3,
        category: 'melee',
        minHitRatio: 0.20,
        maxRemainingHpRatio: 0.75,
        bleedScale: 1.15,
        severeHitRatio: 0.40,
        amputationHitRatio: 0.58,
        guaranteedAmputationHitRatio: 0.76,
        amputationMod: 5,
        knockdownHitRatio: 0.42,
        knockdownLaunch: 1.85,
        severeBlast: false,
        limbPool: BLAST_LIMB_POOL,
        zonePool: MELEE_ZONE_POOL,
    }),
    [TRAUMA_SOURCES.BULLET]: Object.freeze({
        source: TRAUMA_SOURCES.BULLET,
        sourceCode: 4,
        category: 'ranged',
        minHitRatio: 0.18,
        maxRemainingHpRatio: 0.76,
        bleedScale: 1.55,
        severeHitRatio: 0.40,
        amputationHitRatio: 0.60,
        guaranteedAmputationHitRatio: 0.78,
        amputationMod: 5,
        knockdownHitRatio: 0.52,
        knockdownLaunch: 1.35,
        severeBlast: false,
        limbPool: UPPER_LIMB_POOL,
        zonePool: MELEE_ZONE_POOL,
    }),
    [TRAUMA_SOURCES.ARROW_JAVELIN]: Object.freeze({
        source: TRAUMA_SOURCES.ARROW_JAVELIN,
        sourceCode: 5,
        category: 'ranged',
        minHitRatio: 0.16,
        maxRemainingHpRatio: 0.78,
        bleedScale: 1.65,
        severeHitRatio: 0.38,
        amputationHitRatio: 0.62,
        guaranteedAmputationHitRatio: 0.80,
        amputationMod: 6,
        knockdownHitRatio: 0.54,
        knockdownLaunch: 1.15,
        severeBlast: false,
        limbPool: UPPER_LIMB_POOL,
        zonePool: MELEE_ZONE_POOL,
    }),
    [TRAUMA_SOURCES.BOULDER]: Object.freeze({
        source: TRAUMA_SOURCES.BOULDER,
        sourceCode: 6,
        category: 'explosion',
        minHitRatio: 0.18,
        maxRemainingHpRatio: 0.80,
        bleedScale: 1.55,
        severeHitRatio: 0.36,
        amputationHitRatio: 0.48,
        guaranteedAmputationHitRatio: 0.66,
        amputationMod: 3,
        knockdownHitRatio: 0.28,
        knockdownLaunch: 2.30,
        severeBlast: true,
        limbPool: BLAST_LIMB_POOL,
        zonePool: BLAST_ZONE_POOL,
    }),
    [TRAUMA_SOURCES.SHELL_EXPLOSION]: Object.freeze({
        source: TRAUMA_SOURCES.SHELL_EXPLOSION,
        sourceCode: 7,
        category: 'explosion',
        minHitRatio: 0.18,
        maxRemainingHpRatio: 0.80,
        bleedScale: 2.60,
        severeHitRatio: 0.35,
        amputationHitRatio: 0.50,
        guaranteedAmputationHitRatio: 0.66,
        amputationMod: 4,
        knockdownHitRatio: 0.34,
        knockdownLaunch: 2.50,
        severeBlast: true,
        limbPool: BLAST_LIMB_POOL,
        zonePool: BLAST_ZONE_POOL,
    }),
    [TRAUMA_SOURCES.MISSILE]: Object.freeze({
        source: TRAUMA_SOURCES.MISSILE,
        sourceCode: 8,
        category: 'explosion',
        minHitRatio: 0.18,
        maxRemainingHpRatio: 0.82,
        bleedScale: 2.85,
        severeHitRatio: 0.34,
        amputationHitRatio: 0.44,
        guaranteedAmputationHitRatio: 0.62,
        amputationMod: 3,
        knockdownHitRatio: 0.30,
        knockdownLaunch: 2.90,
        severeBlast: true,
        limbPool: BLAST_LIMB_POOL,
        zonePool: BLAST_ZONE_POOL,
    }),
    [TRAUMA_SOURCES.VEHICLE_SHOCK]: Object.freeze({
        source: TRAUMA_SOURCES.VEHICLE_SHOCK,
        sourceCode: 9,
        category: 'vehicle',
        minHitRatio: 0.16,
        maxRemainingHpRatio: 0.84,
        bleedScale: 2.15,
        severeHitRatio: 0.32,
        amputationHitRatio: 0.46,
        guaranteedAmputationHitRatio: 0.64,
        amputationMod: 3,
        knockdownHitRatio: 0.26,
        knockdownLaunch: 2.65,
        severeBlast: true,
        limbPool: BLAST_LIMB_POOL,
        zonePool: BLAST_ZONE_POOL,
    }),
});

const WEAPON_KIND_TO_TRAUMA = Object.freeze({
    melee_blade: TRAUMA_SOURCES.MELEE_BLADE,
    melee_spear: TRAUMA_SOURCES.MELEE_PIERCE,
    melee_pike: TRAUMA_SOURCES.MELEE_PIERCE,
    melee_cavalry: TRAUMA_SOURCES.MELEE_PIERCE,
    melee_club: TRAUMA_SOURCES.MELEE_BLUNT,
    melee_shield: TRAUMA_SOURCES.MELEE_BLUNT,
    melee_chariot: TRAUMA_SOURCES.MELEE_BLUNT,
    melee_bite: TRAUMA_SOURCES.MELEE_BLUNT,
    arrow: TRAUMA_SOURCES.ARROW_JAVELIN,
    crossbow: TRAUMA_SOURCES.ARROW_JAVELIN,
    javelin: TRAUMA_SOURCES.ARROW_JAVELIN,
    sling: TRAUMA_SOURCES.ARROW_JAVELIN,
    boulder: TRAUMA_SOURCES.BOULDER,
    artillery: TRAUMA_SOURCES.SHELL_EXPLOSION,
    tank_ap: TRAUMA_SOURCES.SHELL_EXPLOSION,
    aa_flak: TRAUMA_SOURCES.SHELL_EXPLOSION,
    landmine: TRAUMA_SOURCES.SHELL_EXPLOSION,
    at_rocket: TRAUMA_SOURCES.MISSILE,
    energy_rocket: TRAUMA_SOURCES.MISSILE,
    guided_rocket: TRAUMA_SOURCES.MISSILE,
    drone_missile: TRAUMA_SOURCES.MISSILE,
    aa_missile: TRAUMA_SOURCES.MISSILE,
    vehicle_fire: TRAUMA_SOURCES.VEHICLE_SHOCK,
    vehicle_cookoff: TRAUMA_SOURCES.VEHICLE_SHOCK,
    vehicle_shock: TRAUMA_SOURCES.VEHICLE_SHOCK,
    vehicle_catastrophic: TRAUMA_SOURCES.VEHICLE_SHOCK,
    rifle: TRAUMA_SOURCES.BULLET,
    musket: TRAUMA_SOURCES.BULLET,
    sniper: TRAUMA_SOURCES.BULLET,
    mg: TRAUMA_SOURCES.BULLET,
    autocannon: TRAUMA_SOURCES.BULLET,
    breacher_shotgun: TRAUMA_SOURCES.BULLET,
    aa_mg: TRAUMA_SOURCES.BULLET,
    aa_laser: TRAUMA_SOURCES.BULLET,
    energy_rifle: TRAUMA_SOURCES.BULLET,
    energy_sniper: TRAUMA_SOURCES.BULLET,
    energy_mg: TRAUMA_SOURCES.BULLET,
    energy_autocannon: TRAUMA_SOURCES.BULLET,
    energy_aa: TRAUMA_SOURCES.BULLET,
    railgun: TRAUMA_SOURCES.BULLET,
});

export function resolveTraumaSource(input = false) {
    if (typeof input === 'boolean') {
        return input ? TRAUMA_SOURCES.SHELL_EXPLOSION : TRAUMA_SOURCES.BULLET;
    }
    if (typeof input === 'string') {
        if (Object.hasOwn(TRAUMA_PROFILES, input)) return input;
        if (Object.hasOwn(WEAPON_KIND_TO_TRAUMA, input)) return WEAPON_KIND_TO_TRAUMA[input];
        return TRAUMA_SOURCES.BULLET;
    }
    if (input && typeof input === 'object') {
        if (typeof input.source === 'string') {
            if (Object.hasOwn(TRAUMA_PROFILES, input.source)) return input.source;
            if (Object.hasOwn(WEAPON_KIND_TO_TRAUMA, input.source)) return WEAPON_KIND_TO_TRAUMA[input.source];
        }
        if (input.cookOff || input.vehicleFailure || input.lateExit) {
            return TRAUMA_SOURCES.VEHICLE_SHOCK;
        }
        if (typeof input.weaponKind === 'string' && Object.hasOwn(WEAPON_KIND_TO_TRAUMA, input.weaponKind)) {
            return WEAPON_KIND_TO_TRAUMA[input.weaponKind];
        }
        if (Number.isInteger(input.projectileKind)) {
            const kind = input.projectileKind;
            if (kind === PROJECTILE_KINDS.ARROW || kind === PROJECTILE_KINDS.JAVELIN) {
                return TRAUMA_SOURCES.ARROW_JAVELIN;
            }
            if (kind === PROJECTILE_KINDS.BOULDER) {
                return TRAUMA_SOURCES.BOULDER;
            }
            if (kind === PROJECTILE_KINDS.AT_ROCKET
                || kind === PROJECTILE_KINDS.DRONE_MISSILE
                || kind === PROJECTILE_KINDS.AA_MISSILE
                || input.isMissile) {
                return TRAUMA_SOURCES.MISSILE;
            }
            if (kind === PROJECTILE_KINDS.ARTILLERY_SHELL
                || kind === PROJECTILE_KINDS.TANK_AP
                || kind === PROJECTILE_KINDS.AA_FLAK
                || input.isSplash
                || input.explosive
                || input.severeBlast) {
                return TRAUMA_SOURCES.SHELL_EXPLOSION;
            }
            return TRAUMA_SOURCES.BULLET;
        }
        if (input.isMissile) return TRAUMA_SOURCES.MISSILE;
        if (input.severeBlast || input.explosive || input.isSplash) return TRAUMA_SOURCES.SHELL_EXPLOSION;
    }
    return TRAUMA_SOURCES.BULLET;
}

export function resolveTraumaProfile(input = false) {
    return TRAUMA_PROFILES[resolveTraumaSource(input)] ?? TRAUMA_PROFILES[TRAUMA_SOURCES.BULLET];
}

export function resolveTraumaKnockdownLaunch(sim, index, damage, sourceOrSevere = false) {
    if (!sim || index < 0 || index >= sim.capacity || !sim.alive[index] || sim.hp[index] <= 0) return 0;
    if (!Number.isFinite(damage) || damage <= 0 || sim.role[index] === ROLE.ZOMBIE) return 0;
    const spec = getEraRoleSpec(sim.role[index], sim.unitEra?.[index] ?? 3);
    if (spec.isVehicle || spec.isMounted) return 0;
    const opts = sourceOrSevere && typeof sourceOrSevere === 'object' ? sourceOrSevere : null;
    if (opts?.shieldBlocked) return 0;
    const profile = resolveTraumaProfile(sourceOrSevere);
    const hit = damage / Math.max(1, sim.maxHp[index]);
    const hpRatio = sim.hp[index] / Math.max(1, sim.maxHp[index]);
    if (profile.category === 'melee') {
        const chargeKnock = (opts?.chargeMult ?? 1) >= 1.35 && hit >= 0.34;
        if (!chargeKnock && !(hit >= profile.knockdownHitRatio && hpRatio <= 0.60)) return 0;
        return profile.knockdownLaunch + hit * 1.4;
    }
    if (profile.severeBlast) {
        if (hit < profile.knockdownHitRatio) return 0;
        return 1.2 + hit * profile.knockdownLaunch;
    }
    if (hit < profile.knockdownHitRatio || hpRatio > 0.55) return 0;
    return profile.knockdownLaunch + hit * 1.2;
}

function resolveHitZone(profile, selector, explicitZone) {
    if (typeof explicitZone === 'string' && Object.values(TRAUMA_HIT_ZONES).includes(explicitZone)) {
        return explicitZone;
    }
    const pool = profile.zonePool ?? MELEE_ZONE_POOL;
    return pool[(selector >>> 1) % pool.length];
}

export function getMedicalWound(sim, index) {
    const wound = sim.medicalWoundsByUnit?.get(index);
    return wound && wound.uid === sim.unitUid[index] ? wound : null;
}

// A game-only functional state, derived from the existing persisted wound.
export function medicalRecoveryMode(wound) {
    if (!wound?.rehabilitated) return null;
    const legs = (wound.missingLimbs ?? 0) & LEG_INJURY_MASK;
    const arms = (wound.missingLimbs ?? 0) & ARM_INJURY_MASK;
    if (legs === LEG_INJURY_MASK || (legs && arms === ARM_INJURY_MASK)) return 'assisted';
    if (legs) return 'mobility_aid';
    return arms ? 'restricted_handling' : 'independent';
}

export function canUseFieldAidKit(wound) {
    return Boolean(wound?.fieldKit && ((wound.missingLimbs ?? 0) & ARM_INJURY_MASK) !== ARM_INJURY_MASK);
}

export function medicalCarePhase(sim, index, wound) {
    if (!wound) return null;
    if (wound.inHospital) return 'hospital_treatment';
    if (wound.roadHandoff) return wound.roadHandoff;
    if (wound.roadTransportId != null) return sim.embarkedFerryId[index] === wound.roadTransportId
        ? 'vehicle_evacuation' : 'waiting_medical_vehicle';
    if (wound.carriedBy != null) return 'evacuating';
    if (wound.awaitingLift) return 'awaiting_transport';
    if (wound.treatmentUntil > sim.simTimeSec) return 'self_aid';
    if (wound.fieldAidUntil > sim.simTimeSec) return 'field_aid';
    const responder = sim.medicalResponders?.get(wound.responder);
    if (responder?.job?.patient === index && responder.job.patientUid === wound.uid
        && sim.alive[wound.responder] && responder.uid === sim.unitUid[wound.responder]
        && sim.factionIdx[wound.responder] === sim.factionIdx[index]) return 'medic_approaching';
    if (wound.careBlock) return 'awaiting_transport';
    if (wound.requested || wound.aidRequest) return 'wait_for_aid';
    if (wound.rehabilitated) return 'discharged';
    return wound.stabilized ? 'stabilized' : null;
}

function updateAidRequest(sim, index, wound, safeToTreat) {
    const now = sim.simTimeSec;
    if (wound.responder != null || wound.carriedBy != null || wound.awaitingLift || wound.roadTransportId != null) return;
    const available = !wound.rehabilitated && !wound.treatmentUntil && !(wound.fieldAidUntil > now) && sim.embarkedFerryId[index] < 0
        && !sim.passengerTransfersByUnit?.has(index) && !sim.equipmentCrewByUnit?.has(index);
    let reason = null;
    if (available) {
        if (wound.careBlock) reason = 'evacuation';
        else if (wound.missingLimbs) reason = 'limb_injury';
        else if (wound.bleedPerSec > 0) {
            const critical = sim.hp[index] <= wound.bleedPerSec * 9;
            const unsafeForSelfAid = !safeToTreat && (sim.hp[index] <= sim.maxHp[index] * 0.50 || now >= wound.lastTraumaAt + 3);
            if (!canUseFieldAidKit(wound) || critical || unsafeForSelfAid) reason = 'bleeding';
        }
    }
    if (reason === (wound.aidRequest?.reason ?? null)) return;
    wound.aidRequest = reason ? { reason, sinceSec: wound.aidRequest?.sinceSec ?? now } : null;
    sim.summaryRevision += 1;
}

export function recordMedicalTrauma(sim, index, damage, sourceOrSevere = false) {
    if (!sim?.medicalWoundsByUnit || index < 0 || index >= sim.capacity
        || !sim.alive[index] || sim.hp[index] <= 0 || sim.role[index] === ROLE.ZOMBIE) return null;
    if (!Number.isFinite(damage) || damage <= 0) return null;
    const spec = getEraRoleSpec(sim.role[index], sim.unitEra?.[index] ?? 3);
    if (spec.isVehicle || spec.isMounted) return null;

    const opts = sourceOrSevere && typeof sourceOrSevere === 'object' ? sourceOrSevere : null;
    const profile = resolveTraumaProfile(sourceOrSevere);
    const maxHp = Math.max(1, sim.maxHp[index]);
    const hit = damage / maxHp;
    const hpRatio = sim.hp[index] / maxHp;
    const existing = getMedicalWound(sim, index);
    if (hit < profile.minHitRatio) return null;
    if (!existing && hpRatio > profile.maxRemainingHpRatio) return null;

    const wound = existing ?? {
        uid: sim.unitUid[index],
        bleedPerSec: 0,
        missingLimbs: 0,
        fieldKit: 1,
        traumaCount: 0,
    };
    const resetEpisode = Boolean(wound.rehabilitated
        || (wound.stabilized && !wound.inHospital && !wound.requested && !wound.careBlock));
    if (resetEpisode) delete wound.historyRecorded;

    const traumaCount = (wound.traumaCount ?? 0) + 1;
    // Keep stepCount stride (17) coprime to all amputationMod values so consecutive steps cover every residue.
    const selector = (
        Math.imul(wound.uid | 0, 31)
        + Math.imul((sim.stepCount ?? 0) | 0, 17)
        + Math.imul(profile.sourceCode, 13)
    ) >>> 0;
    const detailSelector = (selector + Math.imul(traumaCount, 29)) >>> 0;
    const hitZone = resolveHitZone(profile, detailSelector, opts?.hitZone);
    const zoneLimb = HIT_ZONE_TO_LIMB[hitZone] ?? 0;

    const zoneBleedMult = hitZone === TRAUMA_HIT_ZONES.HEAD ? 1.18 : 1.0;
    const shockMult = (opts?.cookOff ? 1.22 : 1.0) * ((opts?.chargeMult ?? 1) > 1.15 ? 1.12 : 1.0);
    const computedBleed = hit * profile.bleedScale * zoneBleedMult * shockMult;
    wound.bleedPerSec = Math.max(wound.bleedPerSec ?? 0, computedBleed);
    wound.lastTraumaAt = sim.simTimeSec;
    wound.recoveredAt = null;
    delete wound.lightDuty;
    wound.treatmentUntil = null;
    wound.stabilized = false;
    wound.rehabilitated = false;
    wound.traumaCount = traumaCount;
    wound.source = profile.source;
    wound.hitZone = hitZone;

    const limbPool = profile.limbPool ?? KNOWN_LIMBS;
    const canSeverFromHit = Boolean(opts?.forceAmputation)
        || hit >= profile.guaranteedAmputationHitRatio
        || (hit >= profile.amputationHitRatio && (selector % profile.amputationMod === 0))
        || (zoneLimb !== 0
            && hit >= profile.severeHitRatio
            && (profile.severeBlast || profile.source === TRAUMA_SOURCES.MELEE_BLADE)
            && (selector % profile.amputationMod === 0));
    if (canSeverFromHit) {
        const severedLimb = zoneLimb || limbPool[(detailSelector >>> 3) % limbPool.length];
        wound.missingLimbs = (wound.missingLimbs ?? 0) | severedLimb;
    }

    const hitSeverity = (wound.missingLimbs ?? 0) > 0
        ? TRAUMA_SEVERITY.AMPUTATION
        : (hit >= profile.severeHitRatio ? TRAUMA_SEVERITY.SEVERE : TRAUMA_SEVERITY.MINOR);
    const priorSeverity = resetEpisode ? TRAUMA_SEVERITY.NONE : (wound.severity ?? TRAUMA_SEVERITY.NONE);
    wound.severity = (SEVERITY_RANK[hitSeverity] ?? 0) >= (SEVERITY_RANK[priorSeverity] ?? 0)
        ? hitSeverity
        : priorSeverity;

    sim.medicalWoundsByUnit.set(index, wound);
    recordHumanCare(sim, index, 'injured', { wound });
    sim.summaryRevision += 1;
    return wound;
}

export function medicalMovementFactor(sim, index) {
    const wound = getMedicalWound(sim, index);
    const mask = wound?.missingLimbs ?? 0;
    if (medicalRecoveryMode(wound) === 'assisted') return 0;
    if ((mask & LEG_INJURY_MASK) === LEG_INJURY_MASK) return 0.08;
    return (mask & LEG_INJURY_MASK) !== 0 ? 0.39 : 1;
}

function receivingFieldAid(sim, wound) {
    if (wound.fieldAidUntil == null) return false;
    const job = sim.medicalResponders.get(wound.responder)?.job;
    // Movement runs before the medic can complete the treatment on its final tick.
    return wound.fieldAidUntil > sim.simTimeSec || (job?.phase === 'treat' && job.patientUid === wound.uid);
}

export function hasMedicalMovementOverride(sim, index) {
    const wound = getMedicalWound(sim, index);
    return isUnitRecoveringFromImpact(sim, index) || Boolean(wound && (wound.carriedBy != null || wound.inHospital
        || wound.awaitingLift || wound.roadTransportId != null || wound.treatmentUntil || receivingFieldAid(sim, wound)));
}

export function startSelfAid(sim, index) {
    const wound = getMedicalWound(sim, index);
    if (!canUseFieldAidKit(wound) || !wound.bleedPerSec || wound.carriedBy != null || wound.inHospital || receivingFieldAid(sim, wound)
        || wound.awaitingLift || wound.roadTransportId != null
        || wound.treatmentUntil || sim.embarkedFerryId[index] >= 0 || isUnitRecoveringFromImpact(sim, index)) return false;
    wound.fieldKit -= 1;
    wound.treatmentUntil = sim.simTimeSec + HUMAN_ACTION_TIMING.selfAid;
    sim.attackAnimPhase[index] = 0;
    sim.vx[index] = sim.vy[index] = 0;
    sim.summaryRevision += 1;
    return true;
}

export function stabilizeMedicalWound(sim, index, wound, hpRestored) {
    wound.bleedPerSec = 0;
    wound.stabilized = true;
    wound.treatmentUntil = null;
    sim.hp[index] = Math.min(sim.maxHp[index], sim.hp[index] + hpRestored);
    recordHumanCare(sim, index, 'stabilized', { wound });
    sim.summaryRevision += 1;
}

export function stepMedicalWounds(sim, dt) {
    for (const [index, wound] of sim.medicalWoundsByUnit) {
        if (!sim.alive[index] || sim.hp[index] <= 0 || sim.unitUid[index] !== wound.uid) {
            sim.medicalWoundsByUnit.delete(index);
            continue;
        }
        if (wound.inHospital) continue;
        if (wound.treatmentUntil && sim.simTimeSec >= wound.treatmentUntil) stabilizeMedicalWound(sim, index, wound, 6);
        let safeToTreat = false;
        if (wound.bleedPerSec > 0) {
            sim.hp[index] -= wound.bleedPerSec * dt;
            if (sim.hp[index] <= 0) {
                sim.hp[index] = 0;
                sim.killUnit(index, -1, { bleedOut: true });
                continue;
            }
            safeToTreat = sim.suppression[index] < 0.35 && sim.lastThreatAge[index] > 3.0
                && routeDistance(0, 0, sim.vx[index], sim.vy[index]) < metresToWorld(0.60);
            if (safeToTreat && wound.lastTraumaAt + 1.4 <= sim.simTimeSec) startSelfAid(sim, index);
        }
        updateAidRequest(sim, index, wound, safeToTreat);
    }
}

export function deployRescueSmoke(sim, index) {
    sim.medicalSmoke.push({ id: sim.nextMedicalSmokeId++, x: sim.x[index], y: sim.y[index],
        radius: metresToWorld(6.5), startsAt: sim.simTimeSec, expiresAt: sim.simTimeSec + 12.0 });
    if (sim.medicalSmoke.length > 24) sim.medicalSmoke.shift();
}

export function medicalSmokeBlocksAim(sim, fromX, fromY, toX, toY) {
    if (!sim.medicalSmoke?.length) return false;
    const dx = (toX - fromX) * SANDTABLE_WORLD_W, dz = (toY - fromY) * SANDTABLE_WORLD_H;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < metresToWorld(2.2) ** 2) return false;
    return sim.medicalSmoke.some((cloud) => {
        if (sim.simTimeSec < cloud.startsAt + 0.55 || cloud.expiresAt <= sim.simTimeSec) return false;
        const cx = (cloud.x - fromX) * SANDTABLE_WORLD_W, cz = (cloud.y - fromY) * SANDTABLE_WORLD_H;
        const t = Math.max(0, Math.min(1, (cx * dx + cz * dz) / lengthSq));
        return Math.hypot(cx - dx * t, cz - dz * t) < cloud.radius;
    });
}
