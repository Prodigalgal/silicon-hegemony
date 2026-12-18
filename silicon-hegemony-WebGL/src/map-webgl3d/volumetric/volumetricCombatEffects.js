import {
    MAX_DUST_SKIRTS,
    MAX_FIREBALLS,
    MAX_LIGHTNING_ARCS,
    MAX_MUZZLE_CONES,
    MAX_SHIELD_WAVES,
    MAX_SLASH_ARCS,
    MAX_SMOKE_VOLUMES,
    MAX_SPEAR_THRUSTS,
} from './volumetricEffectResources.js';

/**
 * 导弹冷/热点火发射助推动画（MISSILE_LAUNCH）：喷射多团翻滚助推浓烟 + 炙白/金橙发射火核 + 发射井定向尾焰锥！
 */
export function spawnMissileLaunchPlume(effectLayer, wx, wy, wz, { scale = 0.75, isAirLaunch = false, isEnergy = false, anchored = false } = {}) {
    const sc = Math.max(0.38, Math.min(1.35, scale));
    // 1. 发射瞬间白热/青白助推点火火核
    if (effectLayer.fireballs.length >= MAX_FIREBALLS) effectLayer.fireballs.shift();
    effectLayer.fireballs.push({
        x: wx,
        y: wy + (anchored || isAirLaunch ? 0 : 0.08),
        z: wz,
        riseRate: isAirLaunch ? 0.08 : 0.35,
        baseScale: 0.24 * sc,
        endScale: 0.58 * sc,
        age: 0,
        life: 0.28,
        seed: effectLayer._rand() * 10,
        isEnergy: isEnergy ? 1 : 0,
    });
    // 2. 3~4 团标志性翻滚发白助推排烟云团
    const puffs = isAirLaunch ? 2 : 4;
    for (let k = 0; k < puffs; k += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const ang = (k / puffs) * Math.PI * 2 + effectLayer._rand() * 0.7;
        const spreadR = isAirLaunch ? 0.06 * sc : (0.14 + k * 0.04) * sc;
        effectLayer.smokeVolumes.push({
            x: wx + Math.cos(ang) * spreadR,
            y: wy + (isAirLaunch ? 0 : 0.08 + k * 0.05 * sc),
            z: wz + Math.sin(ang) * spreadR,
            vx: Math.cos(ang) * (isAirLaunch ? 0.14 : 0.38) * sc + 0.06,
            vy: (isAirLaunch ? 0.10 : 0.42 + k * 0.12) * sc,
            vz: Math.sin(ang) * (isAirLaunch ? 0.14 : 0.38) * sc,
            baseScale: (isAirLaunch ? 0.22 : 0.30) * sc,
            endScale: (isAirLaunch ? 0.62 : 0.96) * sc,
            age: 0,
            life: (isAirLaunch ? 0.95 : 1.65) + effectLayer._rand() * 0.35,
            seed: effectLayer._rand() * 10,
            isEnergy: isEnergy ? 1 : 0,
        });
    }
    // 3. 地面发射架贴地冲击尘裙（冷发射燃气排导槽喷涌效果！）
    if (!isAirLaunch) {
        if (effectLayer.dustSkirts.length >= MAX_DUST_SKIRTS) effectLayer.dustSkirts.shift();
        effectLayer.dustSkirts.push({
            x: wx,
            y: wy + 0.03,
            z: wz,
            startR: 0.14 * sc,
            endR: 0.88 * sc,
            heightScale: 0.45 * sc,
            yaw: effectLayer._rand() * Math.PI * 2,
            age: 0,
            life: 0.56,
            seed: effectLayer._rand() * 10,
            isEnergy: isEnergy ? 1 : 0,
            alphaScale: 0.72,
        });
    }
    effectLayer.spawnMuzzleCone(wx, wy, wz, { yaw: effectLayer._rand() * Math.PI * 2, isHeavy: true, isEnergy });
}

/**
 * 触发克制微缩比例 3D 弯曲月牙金属刀光（仅限酋长战斧/百夫长短剑等刃器劈砍专属，尺寸严格贴合士兵身高！）。
 */
export function spawnMeleeSlashArc(effectLayer, wx, wy, wz, { yaw = null, isCavalry = false, isEnergy = false } = {}) {
    if (effectLayer.slashArcs.length >= MAX_SLASH_ARCS) effectLayer.slashArcs.shift();
    effectLayer.slashArcs.push({
        x: wx,
        y: wy + (isCavalry ? 0.18 : 0.12),
        z: wz,
        yaw: Number.isFinite(yaw) ? yaw : effectLayer._rand() * Math.PI * 2,
        pitch: (effectLayer._rand() - 0.5) * 0.34,
        roll: (effectLayer._rand() - 0.5) * 0.48,
        scale: isCavalry ? 0.42 : 0.26,
        age: 0,
        life: isCavalry ? 0.20 : 0.15,
        mode: isEnergy ? 2 : (isCavalry ? 1 : 0),
    });
}

/**
 * 长矛武士 / 铁盾矛兵直线穿刺矛芒（克制微缩直线前突针锥，绝不生成弯月刀光！）。
 */
export function spawnSpearThrustVfx(effectLayer, wx, wy, wz, { yaw = 0, isEnergy = false, scale = 0.28 } = {}) {
    if (effectLayer.spearThrusts.length >= MAX_SPEAR_THRUSTS) effectLayer.spearThrusts.shift();
    const sc = Math.max(0.18, Math.min(0.46, scale));
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    effectLayer.spearThrusts.push({
        x: wx - dirX * 0.08,
        y: wy + 0.12,
        z: wz - dirZ * 0.08,
        yaw,
        pitch: 0.03,
        roll: (effectLayer._rand() - 0.5) * 0.18,
        scaleX: sc * 0.54,
        scaleY: sc * 0.54,
        scaleZ: sc * 0.96,
        age: 0,
        life: 0.14,
        mode: isEnergy ? 2 : 0,
    });
}

/**
 * 石棒乡勇 / 攻城工兵钝器重砸震尘冲击（微缩砂土木尘团 + 紧致贴地尘波，绝无金属刀光！）。
 */
export function spawnBluntSmashVfx(effectLayer, wx, wy, wz, { yaw = 0, scale = 0.30 } = {}) {
    const sc = Math.max(0.20, Math.min(0.55, scale));
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    for (let k = 0; k < 3; k += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const spread = (k - 1) * 0.55;
        const ang = Math.atan2(dirZ, dirX) + spread + (effectLayer._rand() - 0.5) * 0.35;
        effectLayer.smokeVolumes.push({
            x: wx + Math.cos(ang) * 0.06 * sc,
            y: wy + 0.03,
            z: wz + Math.sin(ang) * 0.06 * sc,
            vx: Math.cos(ang) * (0.28 + effectLayer._rand() * 0.24) * sc,
            vy: (0.30 + effectLayer._rand() * 0.24) * sc,
            vz: Math.sin(ang) * (0.28 + effectLayer._rand() * 0.24) * sc,
            baseScale: 0.11 * sc,
            endScale: 0.30 * sc,
            age: 0,
            life: 0.32 + effectLayer._rand() * 0.14,
            seed: effectLayer._rand() * 10,
            isEnergy: 0,
            style: 2,
            heat: 0,
        });
    }
    if (effectLayer.dustSkirts.length >= MAX_DUST_SKIRTS) effectLayer.dustSkirts.shift();
    effectLayer.dustSkirts.push({
        x: wx,
        y: wy + 0.015,
        z: wz,
        startR: 0.13 * sc,
        endR: 0.44 * sc,
        heightScale: 0.15 * sc,
        yaw,
        age: 0,
        life: 0.24,
        seed: effectLayer._rand() * 10,
        isEnergy: 0,
        alphaScale: 0.50,
    });
}

/**
 * 巨盾勇士 / 重甲盾卫立体盾墙冲击波 & 正面盾防格挡护盾闪光（尺寸贴合盾面，绝无弯月刀光！）。
 */
export function spawnShieldBashVfx(effectLayer, wx, wy, wz, { yaw = 0, isBlock = false, scale = 0.32 } = {}) {
    if (effectLayer.shieldWaves.length >= MAX_SHIELD_WAVES) effectLayer.shieldWaves.shift();
    const sc = Math.max(0.22, Math.min(0.52, scale));
    effectLayer.shieldWaves.push({
        x: wx,
        y: wy + 0.13,
        z: wz,
        yaw,
        scale: (isBlock ? 0.78 : 0.96) * sc,
        age: 0,
        life: isBlock ? 0.15 : 0.19,
        isBlock: isBlock ? 1 : 0,
        seed: effectLayer._rand() * 10,
    });
    if (!isBlock) {
        if (effectLayer.dustSkirts.length >= MAX_DUST_SKIRTS) effectLayer.dustSkirts.shift();
        effectLayer.dustSkirts.push({
            x: wx + Math.sin(yaw) * 0.06,
            y: wy + 0.015,
            z: wz + Math.cos(yaw) * 0.06,
            startR: 0.11 * sc,
            endR: 0.36 * sc,
            heightScale: 0.13 * sc,
            yaw,
            age: 0,
            life: 0.21,
            seed: effectLayer._rand() * 10,
            isEnergy: 0,
            alphaScale: 0.42,
        });
    }
}

/**
 * 重装铁骑纵马贯阵冲锋专属特效：精干赤金骑枪穿刺芒 + 贴地马蹄扬尘（克制清晰不遮挡战场！）。
 */
export function spawnCavalryChargeVfx(effectLayer, wx, wy, wz, { yaw = 0, scale = 0.46, isEnergy = false } = {}) {
    const sc = Math.max(0.30, Math.min(0.62, scale));
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    for (let k = -1; k <= 1; k += 1) {
        if (effectLayer.spearThrusts.length >= MAX_SPEAR_THRUSTS) effectLayer.spearThrusts.shift();
        const isMain = k === 0;
        const sideX = dirZ * k * 0.07 * sc;
        const sideZ = -dirX * k * 0.07 * sc;
        effectLayer.spearThrusts.push({
            x: wx - dirX * (isMain ? 0.13 : 0.09) + sideX,
            y: wy + (isMain ? 0.18 : 0.14),
            z: wz - dirZ * (isMain ? 0.13 : 0.09) + sideZ,
            yaw: yaw + k * 0.07,
            pitch: 0.02,
            roll: k * 0.28,
            scaleX: (isMain ? 0.62 : 0.40) * sc,
            scaleY: (isMain ? 0.58 : 0.40) * sc,
            scaleZ: (isMain ? 1.15 : 0.78) * sc,
            age: 0,
            life: isMain ? 0.20 : 0.15,
            mode: isEnergy ? 2 : 1,
        });
    }
    if (effectLayer.dustSkirts.length >= MAX_DUST_SKIRTS) effectLayer.dustSkirts.shift();
    effectLayer.dustSkirts.push({
        x: wx,
        y: wy + 0.02,
        z: wz,
        startR: 0.18 * sc,
        endR: 0.60 * sc,
        heightScale: 0.22 * sc,
        yaw,
        age: 0,
        life: 0.30,
        seed: effectLayer._rand() * 10,
        isEnergy: 0,
        alphaScale: 0.56,
    });
    for (let d = 0; d < 2; d += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const side = d === 0 ? 1 : -1;
        effectLayer.smokeVolumes.push({
            x: wx - dirX * 0.09 + dirZ * side * 0.08,
            y: wy + 0.04,
            z: wz - dirZ * 0.09 - dirX * side * 0.08,
            vx: (-dirX * 0.24 + dirZ * side * 0.36) * sc,
            vy: (0.28 + effectLayer._rand() * 0.18) * sc,
            vz: (-dirZ * 0.24 - dirX * side * 0.36) * sc,
            baseScale: 0.14 * sc,
            endScale: 0.38 * sc,
            age: 0,
            life: 0.40 + effectLayer._rand() * 0.14,
            seed: effectLayer._rand() * 10,
            isEnergy: 0,
            style: 2,
            heat: 0,
        });
    }
}

/**
 * 丧尸感染体剧毒爪击/扑咬翠绿交叉裂痕（贴合体型的紧凑毒爪，绝非金属刀光！）。
 */
export function spawnZombieBiteVfx(effectLayer, wx, wy, wz, { yaw = 0, scale = 0.26 } = {}) {
    const sc = Math.max(0.18, Math.min(0.42, scale));
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    for (let k = -1; k <= 1; k += 2) {
        if (effectLayer.spearThrusts.length >= MAX_SPEAR_THRUSTS) effectLayer.spearThrusts.shift();
        effectLayer.spearThrusts.push({
            x: wx - dirX * 0.06 + dirZ * k * 0.03,
            y: wy + 0.12,
            z: wz - dirZ * 0.06 - dirX * k * 0.03,
            yaw: yaw + k * 0.24,
            pitch: k * 0.18,
            roll: k * 0.48,
            scaleX: sc * 0.56,
            scaleY: sc * 0.56,
            scaleZ: sc * 0.82,
            age: 0,
            life: 0.17,
            mode: 3,
        });
    }
}

/**
 * 触发定向炮口/枪口 V 形制退焰锥。
 */
export function spawnMuzzleCone(effectLayer, wx, wy, wz, { yaw = 0, pitch = 0, isHeavy = false, isEnergy = false, anchored = false } = {}) {
    if (effectLayer.muzzleCones.length >= MAX_MUZZLE_CONES) effectLayer.muzzleCones.shift();
    effectLayer.muzzleCones.push({
        x: wx,
        y: anchored ? wy : wy + (isHeavy ? 0.24 : 0.17),
        z: wz,
        yaw,
        pitch,
        scale: isHeavy ? 0.62 : 0.36,
        age: 0,
        life: isHeavy ? 0.16 : 0.10,
        isEnergy: isEnergy ? 1 : 0,
        seed: effectLayer._rand() * 10,
    });
}

/**
 * 触发硅基时代分叉锯齿高压电弧群（Era 4 电磁炮与光塔专属！）。
 */
export function spawnLightningBurst(effectLayer, wx, wy, wz, { count = 3, radius = 1.0 } = {}) {
    for (let k = 0; k < count; k += 1) {
        if (effectLayer.lightningArcs.length >= MAX_LIGHTNING_ARCS) effectLayer.lightningArcs.shift();
        effectLayer.lightningArcs.push({
            x: wx,
            y: wy,
            z: wz,
            yaw: (k / count) * Math.PI * 2 + effectLayer._rand() * 0.9,
            pitch: -0.25 + (effectLayer._rand() - 0.5) * 0.75,
            length: radius * (0.72 + effectLayer._rand() * 0.58),
            age: 0,
            life: 0.18 + effectLayer._rand() * 0.14,
            seed: effectLayer._rand() * 10,
        });
    }
}
