import { BATTLEFIELD_ROLES as ROLE, UNIT_TRAITS, computeUnitHitRate } from './battlefieldCatalog.js';
import { getMedicalWound, ARM_INJURY_MASK } from './simulation/medicalWounds.js';
import { crewFatigue } from './movementPace.js';
import { INFANTRY_STANCES, stanceHitBonus } from './simulation/infantryStance.js';

const clamp = value => Math.min(1, Math.max(0, value));
const RECOVERY_SEC = 3;
export const HESITATION_SEC = 0.8;

export function resetComposure(sim, i) {
    sim.tension[i] = 0;
    sim.actionRetry[i] = 0;
    sim.lastRangedChance[i] = 0;
}

// Tension lingers after an incident. Suppression is a short-lived stimulus,
// never a second multiplier on the same accuracy roll.
export function stepComposure(sim, i, dt, composure) {
    if (sim.role[i] === ROLE.ZOMBIE) return;
    if (sim.actionRetry[i] > 0) sim.actionRetry[i] = Math.max(0, sim.actionRetry[i] - dt);
    const previous = sim.tension[i];
    const threat = Math.max(sim.suppression[i], 0.48 * clamp(1 - sim.lastThreatAge[i] / 3));
    const deficit = Math.max(0, 0.8 - sim.morale[i]);
    if (!previous && !threat && !deficit) return;
    const calm = composure * (1 + 0.08 * sim.veteranRank[i]);
    const demand = clamp((1.18 * threat + 0.61 * deficit + threat * sim.fatigue[i] * 0.3) / calm);
    const rate = demand > previous ? 1.65 : 0.24 * calm;
    const next = demand + (previous - demand) * Math.exp(-dt * rate);
    sim.tension[i] = next < 0.001 ? 0 : next;
}

export function unitTension(sim, i) {
    let value = sim.tension?.[i] || 0;
    const crew = sim.equipmentCrews?.get(i);
    if (crew) {
        for (const member of crew.members) {
            if (member && (member.phase === 'seated' || member.phase === 'stationed')
                && sim.alive[member.index] && sim.unitUid[member.index] === member.uid) {
                value = Math.max(value, sim.tension[member.index]);
            }
        }
    }
    return value;
}

export function hesitationLeft(sim, i) {
    return Math.max(0, (sim.actionRetry?.[i] || 0) - RECOVERY_SEC);
}

// Check once at a real action boundary. After a hesitation the next attempt
// has a grace period. Polling at 20 Hz must never cause 20 rolls per second.
export function actionInterrupted(sim, i) {
    if (sim.actionRetry?.[i] > 0) return hesitationLeft(sim, i) > 0;
    const pressure = clamp((unitTension(sim, i) - 0.55) / 0.45);
    if (!pressure || sim.role[i] === ROLE.ZOMBIE) return false;
    const chance = 0.32 * pressure * pressure * (1 - 0.13 * sim.veteranRank[i]);
    if (sim._nextRand() >= chance) return false;
    sim.actionRetry[i] = RECOVERY_SEC + HESITATION_SEC;
    return true;
}

// Game balance, not a measured hit rate. The score gates the initial roll;
// collisions, obstructions, and subsequent movement still decide the outcome.
export function unitAccuracy(sim, i, spec, rangeFraction = 0.5) {
    const stars = Math.min(3, sim.veteranRank[i] || 0);
    const traits = sim.traitFlags[i];
    if (spec.isMelee) return computeUnitHitRate(stars, traits, spec);
    const role = sim.role[i];
    const era = sim.unitEra[i];
    const specialist = role === ROLE.ARCHER && era >= 2;
    const base = specialist ? (era >= 3 ? 0.64 : 0.46)
        : role === ROLE.MILITIA ? 0.21 : spec.isVehicle ? 0.45 : role === ROLE.ARCHER ? 0.32 : 0.3;
    const rating = base + (spec.accuracyBonus ?? 0) + stars * 0.067 + ((traits & UNIT_TRAITS.SHARPSHOOTER) ? 0.06 : 0);
    const fatigue = Math.max(sim.fatigue[i], crewFatigue(sim, sim.equipmentCrews?.get(i)));
    const strain = unitTension(sim, i);
    const condition = (1 - 0.24 * fatigue) * (1 - strain * (specialist ? 0.39 : 0.62));
    const injured = (getMedicalWound(sim, i)?.missingLimbs || 0) & ARM_INJURY_MASK;
    const challenge = 1.14 - (Number.isFinite(rangeFraction) ? clamp(rangeFraction) : 0.5) * (specialist ? 0.3 : 0.64);
    // 蹲姿/卧姿提供更稳定的抵肩与支撑，直接提高命中率（移动起身时姿态归零）。
    const stance = sim.stance?.[i] || INFANTRY_STANCES.STAND;
    const stanceMult = 1 + stanceHitBonus(stance);
    return Math.min(0.95, Math.max(0.03, rating * condition * challenge * (injured ? 0.61 : 1) * stanceMult));
}

export function recordRangedChance(sim, i, spec, fraction) {
    const chance = unitAccuracy(sim, i, spec, fraction);
    sim.lastRangedChance[i] = chance;
    return chance;
}
