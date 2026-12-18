import { BATTLEFIELD_ROLES as ROLE, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';

export const INFANTRY_STANCES = Object.freeze({ STAND: 0, CROUCH: 1, PRONE: 2 });

export const INFANTRY_STANCE_LABELS = Object.freeze({
    [INFANTRY_STANCES.STAND]: { zh: '站立', en: 'Standing' },
    [INFANTRY_STANCES.CROUCH]: { zh: '蹲姿射击', en: 'Crouched' },
    [INFANTRY_STANCES.PRONE]: { zh: '卧倒射击', en: 'Prone' },
});

const STANCE_ROLES = new Set([
    ROLE.RIFLEMAN, ROLE.MG_TROOPER, ROLE.ARCHER, ROLE.ROCKET_TROOPER, ROLE.VANGUARD, ROLE.MILITIA,
]);

/** 卧姿/蹲姿对射击精度的加成（叠加在 unitAccuracy 的乘数上）。 */
export function stanceHitBonus(stance) {
    if (stance === INFANTRY_STANCES.PRONE) return 0.15;
    if (stance === INFANTRY_STANCES.CROUCH) return 0.08;
    return 0;
}

/** 卧倒/蹲姿的受弹面积减小带来的伤害减免。 */
export function stanceDamageMitigation(stance) {
    if (stance === INFANTRY_STANCES.PRONE) return 0.22;
    if (stance === INFANTRY_STANCES.CROUCH) return 0.10;
    return 0;
}

export function isStanceCapableRole(roleCode) {
    return STANCE_ROLES.has(roleCode);
}

/**
 * 步兵作战姿态：行军时站立；有敌情且停步时入掩体/卧倒。
 * 压制越强、距离越远越倾向卧倒，近距交火取蹲姿，兼顾射击稳定与起身机动。
 */
export function resolveInfantryStance(sim, i, spec, { nearestHostile, speedNow, hasHostileInRange, mode }) {
    if (!spec || spec.isVehicle || spec.isMounted) return INFANTRY_STANCES.STAND;
    if (!isStanceCapableRole(sim.role[i])) return INFANTRY_STANCES.STAND;
    if (mode === UNIT_ORDER_MODES.RALLY_TO_CAPTAIN || mode === UNIT_ORDER_MODES.RETREAT) {
        return INFANTRY_STANCES.STAND;
    }
    if (speedNow > 0.6) return INFANTRY_STANCES.STAND;
    if (!hasHostileInRange && nearestHostile < 0) return INFANTRY_STANCES.STAND;

    const range = Math.max(1e-4, spec.range || 0.02);
    const targetX = nearestHostile >= 0 ? sim.x[nearestHostile] : sim.lastThreatX[i];
    const targetY = nearestHostile >= 0 ? sim.y[nearestHostile] : sim.lastThreatY[i];
    const distance = Math.hypot((targetX - sim.x[i]), (targetY - sim.y[i]));
    const covered = (sim.coverBonus?.[i] || 0) >= 0.12 || (sim.entrenchCover?.[i] || 0) >= 0.12;
    const pinned = (sim.suppression?.[i] || 0) >= 0.45;
    // 迟滞：进入卧倒需更强压制/更远距离，退出需明显缓和，避免每拍在蹲/卧之间抽搐。
    const wasProne = (sim.stance?.[i] || 0) === INFANTRY_STANCES.PRONE;
    if (wasProne) {
        if ((sim.suppression?.[i] || 0) >= 0.3 || covered || distance >= range * 0.5) {
            return INFANTRY_STANCES.PRONE;
        }
        return INFANTRY_STANCES.CROUCH;
    }
    if (pinned || (covered && distance >= range * 0.55) || (distance >= range * 0.8 && (sim.suppression?.[i] || 0) >= 0.25)) {
        return INFANTRY_STANCES.PRONE;
    }
    return INFANTRY_STANCES.CROUCH;
}
