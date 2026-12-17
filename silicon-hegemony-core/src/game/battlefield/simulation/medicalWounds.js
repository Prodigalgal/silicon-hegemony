import { getEraRoleSpec } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { routeDistance } from '../navigation/routeGeometry.js';
import { isUnitRecoveringFromImpact } from './ragdollEvents.js';
import { recordHumanCare } from './humanCostLedger.js';
import { HUMAN_ACTION_TIMING } from '../humanActionTiming.js';

export const LIMB_INJURY = Object.freeze({ LEFT_ARM: 1, RIGHT_ARM: 2, LEFT_LEG: 4, RIGHT_LEG: 8 });
export const LEG_INJURY_MASK = LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG;
export const ARM_INJURY_MASK = LIMB_INJURY.LEFT_ARM | LIMB_INJURY.RIGHT_ARM;
const KNOWN_LIMBS = Object.values(LIMB_INJURY);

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

export function recordMedicalTrauma(sim, index, damage, severeBlast = false) {
    if (!sim.medicalWoundsByUnit || !sim.alive[index] || sim.hp[index] <= 0 || sim.role[index] === ROLE.ZOMBIE) return null;
    const spec = getEraRoleSpec(sim.role[index], sim.unitEra[index]);
    const hit = damage / Math.max(1, sim.maxHp[index]);
    if (spec.isVehicle || spec.isMounted || hit < 0.22 || sim.hp[index] > sim.maxHp[index] * 0.69) return null;
    const wound = getMedicalWound(sim, index) ?? { uid: sim.unitUid[index], bleedPerSec: 0, missingLimbs: 0, fieldKit: 1 };
    if (wound.rehabilitated || (wound.stabilized && !wound.inHospital && !wound.requested && !wound.careBlock)) delete wound.historyRecorded;
    wound.bleedPerSec = Math.max(wound.bleedPerSec, hit * (severeBlast ? 2.6 : 1.45));
    wound.lastTraumaAt = sim.simTimeSec;
    wound.recoveredAt = null;
    delete wound.lightDuty;
    wound.treatmentUntil = null;
    wound.stabilized = false;
    wound.rehabilitated = false;
    const selector = (wound.uid * 31 + sim.stepCount * 17) >>> 0;
    if (severeBlast && hit >= 0.52 && selector % 4 === 0) {
        wound.missingLimbs |= KNOWN_LIMBS[(selector >>> 3) % KNOWN_LIMBS.length];
    }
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

export function hasMedicalMovementOverride(sim, index) {
    const wound = getMedicalWound(sim, index);
    return isUnitRecoveringFromImpact(sim, index) || Boolean(wound && (wound.carriedBy != null || wound.inHospital
        || wound.awaitingLift || wound.roadTransportId != null || wound.treatmentUntil || wound.fieldAidUntil > sim.simTimeSec));
}

export function startSelfAid(sim, index) {
    const wound = getMedicalWound(sim, index);
    if (!canUseFieldAidKit(wound) || !wound.bleedPerSec || wound.carriedBy != null || wound.inHospital || wound.fieldAidUntil > sim.simTimeSec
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
        if (!sim.alive[index] || sim.unitUid[index] !== wound.uid) {
            sim.medicalWoundsByUnit.delete(index);
            continue;
        }
        if (wound.inHospital) continue;
        if (wound.treatmentUntil && sim.simTimeSec >= wound.treatmentUntil) stabilizeMedicalWound(sim, index, wound, 6);
        let safeToTreat = false;
        if (wound.bleedPerSec > 0) {
            sim.hp[index] -= wound.bleedPerSec * dt;
            if (sim.hp[index] <= 0) {
                sim.killUnit(index);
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
