import { SANDTABLE_WORLD_W, metresToWorld } from '../physicalScale.js';
import { getGroundUnitDimensions } from './groundUnitDimensions.js';
import { ROLE_SPEC_BY_CODE } from './battlefieldCatalog.js';

// 兵种实际握持武器的有效伸出长度（从握持点到枪尖/刃口，单位：米）。
// 近战触及距离据此从模型尺度推导，避免按旧的数据表 range 在空中挥砍。
const MELEE_WEAPON_REACH_METRES = Object.freeze({
    melee_pike: 2.7,
    melee_spear: 2.1,
    melee_cavalry: 2.2,
    melee_chariot: 1.1,
    melee_shield: 0.55,
    melee_blade: 0.85,
    melee_club: 0.95,
    melee_bite: 0.5,
});
const DEFAULT_WEAPON_REACH_METRES = 0.8;
const CONTACT_MARGIN_METRES = 0.12;
const SEPARATION_MARGIN_METRES = 0.12;

const BODY_RADIUS_PLANE_LUT = [];
for (let role = 0; role < ROLE_SPEC_BY_CODE.length; role += 1) {
    BODY_RADIUS_PLANE_LUT[role] = [];
    for (let era = 0; era < 5; era += 1) {
        BODY_RADIUS_PLANE_LUT[role][era] = getGroundUnitDimensions(role, era).radius / SANDTABLE_WORLD_W;
    }
}

function planeFromMetres(metres) {
    return metresToWorld(metres) / SANDTABLE_WORLD_W;
}

export function getBodyRadiusPlane(roleCode, eraIndex = 3) {
    const role = BODY_RADIUS_PLANE_LUT[roleCode] ?? BODY_RADIUS_PLANE_LUT[0];
    return role[eraIndex] ?? role[3];
}

export function getMeleeWeaponReachPlane(spec) {
    const weapon = spec?.meleeWeaponKind || spec?.weaponKind;
    return planeFromMetres(MELEE_WEAPON_REACH_METRES[weapon] ?? DEFAULT_WEAPON_REACH_METRES);
}

/**
 * 近战触及距离：双方身体半径 + 攻击者武器有效伸出长度 + 极小接触余量。
 * 这正是"枪尖/刀刃刚好抵到对方身体表面"的中心距，挥砍不再隔空。
 */
export function getMeleeContactReachPlane(attackerRole, attackerEra, attackerSpec, targetRole, targetEra) {
    return getBodyRadiusPlane(attackerRole, attackerEra)
        + getBodyRadiusPlane(targetRole, targetEra)
        + getMeleeWeaponReachPlane(attackerSpec)
        + planeFromMetres(CONTACT_MARGIN_METRES);
}

/**
 * 单位间最小分离半径：按模型身体尺寸（Rapier 碰撞同源）而非旧数据表半径，
 * 让近战单位能被推到武器触达范围内，而不是隔着一层看不见的气泡对砍。
 */
export function getUnitSeparationRadiusPlane(roleCode, eraIndex = 3) {
    return getBodyRadiusPlane(roleCode, eraIndex) + planeFromMetres(SEPARATION_MARGIN_METRES);
}
