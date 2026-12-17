/**
 * @file armorBallistics.js
 * @description 装甲碰撞面、防护判定与跳弹游戏规则模块（可调参数 + 确定性计算）：
 * - 弹体运动与连续碰撞由 Rapier 物理引擎计算；
 * - 命中简化对齐车体后，按弹种、防护等级、接触面朝向与入射角判定：
 *   阻挡（BLOCKED）/ 跳弹（RICOCHET）/ 贯穿（PENETRATE）/ 引爆（DETONATE）；
 * - 跳弹后的剩余伤害、速度衰减、射程上限与寿命均由游戏参数控制，便于平衡及存读档/联机复现。
 */

import { getEraRoleSpec } from '../../eraCatalog.js';
import { METRES_PER_WORLD_UNIT, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../physicalScale.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { PROJECTILE_KINDS, WEAPON_STYLE_CODES } from './projectileCatalog.js';
import { ALTITUDE_WORLD_SCALE } from './shaftMotion.js';

export const PLANE_X_METRES = SANDTABLE_WORLD_W * METRES_PER_WORLD_UNIT;
export const PLANE_Y_METRES = SANDTABLE_WORLD_H * METRES_PER_WORLD_UNIT;
export const ALTITUDE_METRES = ALTITUDE_WORLD_SCALE * METRES_PER_WORLD_UNIT;

const RAD_TO_DEG = 180 / Math.PI;

export const ARMOR_OUTCOMES = Object.freeze({
    NONE: 0,
    BLOCKED: 1,
    RICOCHET: 2,
    PENETRATE: 3,
    DETONATE: 4,
});

export const ARMOR_ZONES = Object.freeze({
    FRONT: 'front',
    SIDE: 'side',
    REAR: 'rear',
    TOP: 'top',
});

/**
 * 可调的装甲反应与跳弹游戏规则参数表。
 */
export const ARMOR_BALLISTICS_CONFIG = Object.freeze({
    minArmoredHullTier: 2,
    // 接触点沿外法线推出距离（米），防止跳弹首步或同帧续飞再次穿回首撞车体。
    ricochetExitOffsetMetres: 0.06,
    // 车体主装甲高度带占比（当直射弹以传统较高 spawnZ 发射时，落点贴合真实车体侧甲/首上高度）。
    defaultHullImpactHeightFraction: 0.42,
    // 车体不同装甲面的有效防护修正（相对于兵种基准 armorTier）。
    zoneArmorDelta: Object.freeze({
        [ARMOR_ZONES.FRONT]: 0.35,
        [ARMOR_ZONES.SIDE]: 0.0,
        [ARMOR_ZONES.REAR]: -0.65,
        [ARMOR_ZONES.TOP]: -0.50,
    }),
    // 贯穿后的部位伤害倍率（绕侧/绕后/攻顶回报）。
    zoneDamageScale: Object.freeze({
        [ARMOR_ZONES.FRONT]: 0.90,
        [ARMOR_ZONES.SIDE]: 1.0,
        [ARMOR_ZONES.REAR]: 1.25,
        [ARMOR_ZONES.TOP]: 1.15,
    }),
    // 车体正面首上倾斜角（弧度），与 WebGL 坦克/步战车体素模型首上倾角对齐，同时保证正面对射仍可贯穿。
    frontGlacisPitchRad: Object.freeze({
        [BATTLEFIELD_ROLES.TANK]: 0.24,
        [BATTLEFIELD_ROLES.CHARIOT]: 0.28,
        default: 0.08,
    }),
    profiles: Object.freeze({
        tankAp: Object.freeze({
            category: 'ap_cannon',
            canRicochet: true,
            maxRicochets: 1,
            baseRicochetAngleDeg: 52,
            overmatchAngleStepDeg: 8,
            minRicochetAngleDeg: 36,
            maxRicochetAngleDeg: 74,
            blockOvermatchThreshold: -1.45,
            ricochetDamageScale: 0.55,
            ricochetSpeedScale: 0.78,
            ricochetMaxRangeMetres: 145,
            ricochetMaxLifeSec: 1.35,
            ricochetGravityScale: 1.5,
            ricochetArmorChipDamage: 0,
            ricochetClearSplash: true,
        }),
        autocannon: Object.freeze({
            category: 'ap_cannon',
            canRicochet: true,
            maxRicochets: 1,
            baseRicochetAngleDeg: 46,
            overmatchAngleStepDeg: 8,
            minRicochetAngleDeg: 32,
            maxRicochetAngleDeg: 70,
            blockOvermatchThreshold: -1.15,
            ricochetDamageScale: 0.50,
            ricochetSpeedScale: 0.72,
            ricochetMaxRangeMetres: 110,
            ricochetMaxLifeSec: 1.10,
            ricochetGravityScale: 1.7,
            ricochetArmorChipDamage: 0,
            ricochetClearSplash: true,
        }),
        railgunSlug: Object.freeze({
            category: 'ap_cannon',
            canRicochet: true,
            maxRicochets: 1,
            baseRicochetAngleDeg: 62,
            overmatchAngleStepDeg: 8,
            minRicochetAngleDeg: 44,
            maxRicochetAngleDeg: 78,
            blockOvermatchThreshold: -1.75,
            ricochetDamageScale: 0.55,
            ricochetSpeedScale: 0.80,
            ricochetMaxRangeMetres: 175,
            ricochetMaxLifeSec: 1.35,
            ricochetGravityScale: 1.0,
            ricochetArmorChipDamage: 0,
            ricochetClearSplash: true,
        }),
        smallArms: Object.freeze({
            category: 'small_arms',
            canRicochet: false,
            maxRicochets: 0,
            blockArmorTier: 1.75,
            blockMaxArmorPiercing: 0.84,
            blockMaxPenAdvantage: 1.9,
        }),
        heavySmallArms: Object.freeze({
            category: 'heavy_small_arms',
            canRicochet: false,
            maxRicochets: 0,
            blockArmorTier: 2.55,
            blockObliqueArmorTier: 1.95,
            blockObliqueAngleDeg: 48,
            blockMaxArmorPiercing: 0.84,
            blockMaxPenAdvantage: 1.5,
        }),
        explosive: Object.freeze({
            category: 'explosive',
            detonateOnContact: true,
            canRicochet: false,
            maxRicochets: 0,
        }),
        energy: Object.freeze({
            category: 'energy',
            canRicochet: false,
            maxRicochets: 0,
            blockOvermatchThreshold: -1.45,
        }),
    }),
});

export function getBallisticArmorProfile(projectileKind, weaponStyle = 0, config = ARMOR_BALLISTICS_CONFIG) {
    const profiles = config.profiles || ARMOR_BALLISTICS_CONFIG.profiles;
    if (weaponStyle === WEAPON_STYLE_CODES.RAILGUN_HYPER_SLUG) {
        return profiles.railgunSlug;
    }
    switch (projectileKind) {
        case PROJECTILE_KINDS.TANK_AP:
            return profiles.tankAp;
        case PROJECTILE_KINDS.AUTOCANNON:
            return profiles.autocannon;
        case PROJECTILE_KINDS.RIFLE_TRACER:
        case PROJECTILE_KINDS.ARROW:
            return profiles.smallArms;
        case PROJECTILE_KINDS.MG_BURST:
        case PROJECTILE_KINDS.SNIPER_ROUND:
        case PROJECTILE_KINDS.AA_MG:
        case PROJECTILE_KINDS.JAVELIN:
            return profiles.heavySmallArms;
        case PROJECTILE_KINDS.ARTILLERY_SHELL:
        case PROJECTILE_KINDS.AT_ROCKET:
        case PROJECTILE_KINDS.DRONE_MISSILE:
        case PROJECTILE_KINDS.AA_MISSILE:
        case PROJECTILE_KINDS.BOULDER:
        case PROJECTILE_KINDS.AA_FLAK:
            return profiles.explosive;
        case PROJECTILE_KINDS.ENERGY_BEAM:
        case PROJECTILE_KINDS.AA_LASER:
            return profiles.energy;
        default:
            return profiles.smallArms;
    }
}

export function getDefaultMaxRicochets(projectileKind, weaponStyle = 0, config = ARMOR_BALLISTICS_CONFIG) {
    const profile = getBallisticArmorProfile(projectileKind, weaponStyle, config);
    return profile?.canRicochet ? (profile.maxRicochets ?? 0) : 0;
}

/**
 * 判断单位是否具备与可见车体对齐的简化刚体装甲包围盒。
 * 软目标载具（木战车、投石机、牵引炮、轻型敞篷防空卡车等 armorTier < 2）不视为封闭装甲车体。
 */
export function isArmoredHullUnit(roleCode, eraIndex = 3, config = ARMOR_BALLISTICS_CONFIG) {
    const spec = getEraRoleSpec(roleCode, eraIndex);
    if (!spec?.isVehicle || spec.isTowed) return false;
    if ((spec.armorTier ?? 0) < (config.minArmoredHullTier ?? 2)) return false;
    const dims = getGroundUnitDimensions(roleCode, eraIndex);
    return Boolean(dims && dims.width > 0 && dims.length > 0 && dims.height > 0);
}

const HULL_PROFILE_CACHE = new Map();

/**
 * 返回与可见车体模型对齐的简化碰撞盒尺寸（单位：米），局部 +Z 为车头，+X 为右侧，+Y 为车顶。
 */
export function getUnitArmorHullProfile(roleCode, eraIndex = 3) {
    const key = ((eraIndex | 0) << 8) | (roleCode & 255);
    let cached = HULL_PROFILE_CACHE.get(key);
    if (cached !== undefined) return cached;
    if (!isArmoredHullUnit(roleCode, eraIndex)) {
        HULL_PROFILE_CACHE.set(key, null);
        return null;
    }
    const dims = getGroundUnitDimensions(roleCode, eraIndex);
    const glacisPitch = ARMOR_BALLISTICS_CONFIG.frontGlacisPitchRad[roleCode]
        ?? ARMOR_BALLISTICS_CONFIG.frontGlacisPitchRad.default;
    cached = Object.freeze({
        halfWidthM: dims.width * METRES_PER_WORLD_UNIT * 0.5,
        halfHeightM: dims.height * METRES_PER_WORLD_UNIT * 0.5,
        halfLengthM: dims.length * METRES_PER_WORLD_UNIT * 0.5,
        heightWorld: dims.height,
        heightZ: dims.height / ALTITUDE_WORLD_SCALE,
        frontGlacisPitchRad: glacisPitch,
    });
    HULL_PROFILE_CACHE.set(key, cached);
    return cached;
}

export function classifyVehicleHitZone(localNormalX, localNormalY, localNormalZ) {
    const ax = Math.abs(localNormalX);
    const ay = Math.abs(localNormalY);
    const az = Math.abs(localNormalZ);
    if (ay >= ax && ay >= az && localNormalY > 0) return ARMOR_ZONES.TOP;
    if (az >= ax) return localNormalZ >= 0 ? ARMOR_ZONES.FRONT : ARMOR_ZONES.REAR;
    return ARMOR_ZONES.SIDE;
}

/**
 * 根据局部接触面法线、车体航向 yaw 与车体倾角配置，计算世界米制空间下的单位外法线（+X 东/+Y 上/+Z 南）。
 */
export function resolveArmorFaceNormalWorld(localNormalX, localNormalY, localNormalZ, yaw, roleCode, eraIndex = 3) {
    const zone = classifyVehicleHitZone(localNormalX, localNormalY, localNormalZ);
    let lx = localNormalX;
    let ly = localNormalY;
    let lz = localNormalZ;
    if (zone === ARMOR_ZONES.FRONT) {
        const hull = getUnitArmorHullProfile(roleCode, eraIndex);
        const pitch = hull?.frontGlacisPitchRad || 0;
        if (pitch > 0) {
            // 正面首上倾斜：外法线从 (0, 0, +1) 向 +Y 抬起 pitch 弧度
            lx = 0;
            ly = Math.sin(pitch);
            lz = Math.cos(pitch);
        }
    }
    const len = Math.hypot(lx, ly, lz);
    if (len > 1e-6) {
        lx /= len;
        ly /= len;
        lz /= len;
    } else {
        lx = 0;
        ly = 0;
        lz = 1;
    }
    const cos = Math.cos(yaw || 0);
    const sin = Math.sin(yaw || 0);
    // 与 Three.js rotation.y = yaw 及 Rapier Y 轴四元数完全一致：
    // local (lx, ly, lz) -> world (lx*cos + lz*sin, ly, -lx*sin + lz*cos)
    return {
        zone,
        x: lx * cos + lz * sin,
        y: ly,
        z: -lx * sin + lz * cos,
    };
}

/**
 * 在统一米制空间计算装甲接触判定与（若跳弹）后续三维飞行初值。
 */
export function evaluateArmorContact({
    projectileKind,
    weaponStyle = 0,
    armorPiercing = 0.6,
    penetrationTier = 1,
    damage = 0,
    gravity = 0,
    ricochetCount = 0,
    maxRicochets = 0,
    vx = 0,
    vy = 0,
    vz = 0,
    faceNormalWorld,
    zone = ARMOR_ZONES.SIDE,
    targetArmorTier = 0,
    isArmoredTarget = false,
    config = ARMOR_BALLISTICS_CONFIG,
}) {
    if (!isArmoredTarget) {
        return {
            outcome: ARMOR_OUTCOMES.NONE,
            zone,
            incidenceAngleDeg: 0,
            damageMultiplier: 1,
        };
    }

    const profile = getBallisticArmorProfile(projectileKind, weaponStyle, config);
    const vmx = vx * PLANE_X_METRES;
    const vmy = vz * ALTITUDE_METRES;
    const vmz = vy * PLANE_Y_METRES;
    const speedM = Math.hypot(vmx, vmy, vmz);

    let nx = faceNormalWorld?.x ?? 0;
    let ny = faceNormalWorld?.y ?? 0;
    let nz = faceNormalWorld?.z ?? 1;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-6) {
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;
    }

    // 确认外法线朝向入射侧（避免内部起点或数值误差导致法线反向）
    let vDotN = vmx * nx + vmy * ny + vmz * nz;
    if (vDotN > 0 && speedM > 1e-6) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
        vDotN = -vDotN;
    }

    const cosIncidence = speedM > 1e-6 ? Math.max(0, Math.min(1, -vDotN / speedM)) : 1;
    const incidenceAngleDeg = Math.acos(cosIncidence) * RAD_TO_DEG;

    const zoneDelta = config.zoneArmorDelta?.[zone] ?? 0;
    const zoneDmgScale = config.zoneDamageScale?.[zone] ?? 1;
    const effectiveArmor = Math.max(0, (Number(targetArmorTier) || 0) + zoneDelta);
    const effectivePen = (Number(penetrationTier) || 0) + ((Number(armorPiercing) || 0) - 0.85) * 2.0;
    const overmatch = effectivePen - effectiveArmor;
    const normalYaw = Math.atan2(nx, nz);

    if (profile.detonateOnContact) {
        return {
            outcome: ARMOR_OUTCOMES.DETONATE,
            zone,
            incidenceAngleDeg,
            effectiveArmor,
            effectivePen,
            overmatch,
            damageMultiplier: zoneDmgScale,
            normalYaw,
            normalWorld: { x: nx, y: ny, z: nz },
        };
    }

    if (profile.category === 'small_arms') {
        const penAdv = (Number(penetrationTier) || 0) - effectiveArmor;
        const blocked = armorPiercing <= (profile.blockMaxArmorPiercing ?? 0.84)
            && effectiveArmor >= (profile.blockArmorTier ?? 1.75)
            && penAdv < (profile.blockMaxPenAdvantage ?? 1.9);
        return {
            outcome: blocked ? ARMOR_OUTCOMES.BLOCKED : ARMOR_OUTCOMES.PENETRATE,
            zone,
            incidenceAngleDeg,
            effectiveArmor,
            effectivePen,
            overmatch,
            damageMultiplier: blocked ? 0 : zoneDmgScale,
            normalYaw,
            normalWorld: { x: nx, y: ny, z: nz },
        };
    }

    if (profile.category === 'heavy_small_arms') {
        const penAdv = (Number(penetrationTier) || 0) - effectiveArmor;
        const canBeBlocked = armorPiercing <= (profile.blockMaxArmorPiercing ?? 0.84)
            && penAdv < (profile.blockMaxPenAdvantage ?? 1.5);
        const blockedByThickness = effectiveArmor >= (profile.blockArmorTier ?? 2.55);
        const blockedByOblique = effectiveArmor >= (profile.blockObliqueArmorTier ?? 1.95)
            && incidenceAngleDeg >= (profile.blockObliqueAngleDeg ?? 48);
        const blocked = canBeBlocked && (blockedByThickness || blockedByOblique);
        return {
            outcome: blocked ? ARMOR_OUTCOMES.BLOCKED : ARMOR_OUTCOMES.PENETRATE,
            zone,
            incidenceAngleDeg,
            effectiveArmor,
            effectivePen,
            overmatch,
            damageMultiplier: blocked ? 0 : zoneDmgScale,
            normalYaw,
            normalWorld: { x: nx, y: ny, z: nz },
        };
    }

    if (profile.category === 'energy') {
        const blocked = overmatch <= (profile.blockOvermatchThreshold ?? -1.45);
        return {
            outcome: blocked ? ARMOR_OUTCOMES.BLOCKED : ARMOR_OUTCOMES.PENETRATE,
            zone,
            incidenceAngleDeg,
            effectiveArmor,
            effectivePen,
            overmatch,
            damageMultiplier: blocked ? 0 : zoneDmgScale,
            normalYaw,
            normalWorld: { x: nx, y: ny, z: nz },
        };
    }

    // 穿甲炮弹 / 机关炮 / 磁轨动能弹：按入射角与穿甲余量判定跳弹、阻挡或贯穿
    const rawThreshold = (profile.baseRicochetAngleDeg ?? 52) + overmatch * (profile.overmatchAngleStepDeg ?? 8);
    const ricochetAngleDeg = Math.max(
        profile.minRicochetAngleDeg ?? 36,
        Math.min(profile.maxRicochetAngleDeg ?? 74, rawThreshold),
    );
    const allowedRicochets = maxRicochets > 0 ? maxRicochets : (profile.maxRicochets ?? 0);
    const canBounceNow = Boolean(profile.canRicochet)
        && ricochetCount < allowedRicochets
        && speedM > 1.0
        && incidenceAngleDeg >= ricochetAngleDeg;

    if (canBounceNow) {
        const speedScale = profile.ricochetSpeedScale ?? 0.78;
        // 三维镜面反射：r = v - 2*(v·n)*n（全在各向同性的世界米制空间进行，零宽高比畸变）
        const rmx = (vmx - 2 * vDotN * nx) * speedScale;
        const rmy = (vmy - 2 * vDotN * ny) * speedScale;
        const rmz = (vmz - 2 * vDotN * nz) * speedScale;
        const reflectedSpeedM = Math.max(1e-3, Math.hypot(rmx, rmy, rmz));
        const maxRangeM = profile.ricochetMaxRangeMetres ?? 145;
        const maxLifeSec = profile.ricochetMaxLifeSec ?? 1.35;
        const remainingLifeSec = Math.max(0.08, Math.min(maxLifeSec, maxRangeM / reflectedSpeedM));
        const nextVx = rmx / PLANE_X_METRES;
        const nextVy = rmz / PLANE_Y_METRES;
        const nextVz = rmy / ALTITUDE_METRES;
        return {
            outcome: ARMOR_OUTCOMES.RICOCHET,
            zone,
            incidenceAngleDeg,
            ricochetAngleDeg,
            effectiveArmor,
            effectivePen,
            overmatch,
            damageMultiplier: 0,
            armorChipDamage: profile.ricochetArmorChipDamage ?? 0,
            nextDamage: Math.max(1, damage * (profile.ricochetDamageScale ?? 0.55)),
            nextVx,
            nextVy,
            nextVz,
            nextGravity: (Number.isFinite(gravity) ? gravity : 0) * (profile.ricochetGravityScale ?? 1.5),
            remainingLifeSec,
            clearSplash: profile.ricochetClearSplash !== false,
            reflectionYaw: Math.atan2(rmx, rmz),
            normalYaw,
            normalWorld: { x: nx, y: ny, z: nz },
        };
    }

    if (overmatch <= (profile.blockOvermatchThreshold ?? -1.45)) {
        return {
            outcome: ARMOR_OUTCOMES.BLOCKED,
            zone,
            incidenceAngleDeg,
            ricochetAngleDeg,
            effectiveArmor,
            effectivePen,
            overmatch,
            damageMultiplier: 0,
            normalYaw,
            normalWorld: { x: nx, y: ny, z: nz },
        };
    }

    return {
        outcome: ARMOR_OUTCOMES.PENETRATE,
        zone,
        incidenceAngleDeg,
        ricochetAngleDeg,
        effectiveArmor,
        effectivePen,
        overmatch,
        damageMultiplier: zoneDmgScale,
        normalYaw,
        normalWorld: { x: nx, y: ny, z: nz },
    };
}
