import { GPU_PARTICLE_SHAPES } from './gpuParticlePool.js';

/**
 * 3A 复合爆炸爆发（炮击 / 坦克炮命中 / 投石砸落）：
 * 白核闪爆 + 多瓣炙热火球 + 重力弹跳火星 + 卷曲翻腾硝烟柱 + 地面余烬弹坑 + 动态闪光点光！
 */
export function emitExplosion(particleLayer, wx, wy, wz, { intensity = 1.0, isArtillery = false, isEnergy = false } = {}) {
    const sc = Math.max(0.32, Math.min(1.55, intensity * 0.68));
    const flashColor = isEnergy ? 0x67e8f9 : 0xfff7ed;
    const fireColor0 = isEnergy ? 0x22d3ee : 0xfbbf24;
    const fireColor1 = isEnergy ? 0x0284c7 : 0xdc2626;

    // 1. 瞬时耀白闪爆核
    particleLayer.additivePool.spawn({
        x: wx, y: wy + 0.22 * sc, z: wz,
        vy: 0.35 * sc,
        life: 0.26,
        sizeStart: 1.55 * sc,
        sizeEnd: 2.6 * sc,
        alpha: 0.95,
        colorStart: flashColor,
        colorEnd: fireColor0,
        shape: GPU_PARTICLE_SHAPES.SOFT_GLOW,
    });

    // 2. 多簇火焰翻腾球
    const flameN = isArtillery ? 9 : 5;
    for (let k = 0; k < flameN; k += 1) {
        const ang = particleLayer._rand() * Math.PI * 2;
        const spd = (0.35 + particleLayer._rand() * 0.95) * sc;
        particleLayer.additivePool.spawn({
            x: wx + Math.cos(ang) * 0.14 * sc,
            y: wy + 0.10 + particleLayer._rand() * 0.14 * sc,
            z: wz + Math.sin(ang) * 0.14 * sc,
            vx: Math.cos(ang) * spd,
            vy: (0.85 + particleLayer._rand() * 1.45) * sc,
            vz: Math.sin(ang) * spd,
            gravity: 0.9,
            drag: 0.93,
            life: 0.36 + particleLayer._rand() * 0.26,
            sizeStart: (0.58 + particleLayer._rand() * 0.42) * sc,
            sizeEnd: 0.18 * sc,
            alpha: 0.90,
            colorStart: fireColor0,
            colorEnd: fireColor1,
            shape: isEnergy ? GPU_PARTICLE_SHAPES.SOFT_GLOW : GPU_PARTICLE_SHAPES.FLAME_TONGUE,
        });
    }

    // 3. 高速弹跳炽热火星弹片
    const sparkN = isArtillery ? 16 : 9;
    for (let k = 0; k < sparkN; k += 1) {
        const ang = particleLayer._rand() * Math.PI * 2;
        const spd = (1.6 + particleLayer._rand() * 2.8) * sc;
        particleLayer.additivePool.spawn({
            x: wx, y: wy + 0.12, z: wz,
            vx: Math.cos(ang) * spd,
            vy: (2.2 + particleLayer._rand() * 3.0) * sc,
            vz: Math.sin(ang) * spd,
            gravity: 9.2,
            drag: 0.97,
            life: 0.45 + particleLayer._rand() * 0.48,
            sizeStart: (0.28 + particleLayer._rand() * 0.18) * sc,
            sizeEnd: 0.05,
            alpha: 1.0,
            colorStart: isEnergy ? 0xe0f2fe : 0xfef08a,
            colorEnd: isEnergy ? 0x06b6d4 : 0xea580c,
            shape: GPU_PARTICLE_SHAPES.SPARK_STREAK,
            groundY: wy + 0.04,
        });
    }

    // 4. 体积升腾翻卷硝烟蘑菇云
    const smokeN = isArtillery ? 11 : 6;
    for (let k = 0; k < smokeN; k += 1) {
        const ang = particleLayer._rand() * Math.PI * 2;
        const spd = (0.35 + particleLayer._rand() * 0.85) * sc;
        const isStem = k < 3;
        particleLayer.alphaPool.spawn({
            x: wx + Math.cos(ang) * (isStem ? 0.10 : 0.25) * sc,
            y: wy + 0.14 + (isStem ? k * 0.14 : 0.06) * sc,
            z: wz + Math.sin(ang) * (isStem ? 0.10 : 0.25) * sc,
            vx: Math.cos(ang) * spd + 0.16, // 轻微自然顺风飘移
            vy: (isStem ? 1.15 : 0.62) * (0.75 + particleLayer._rand() * 0.5) * sc,
            vz: Math.sin(ang) * spd - 0.08,
            gravity: -0.15, // 烟雾受热缓缓上浮
            drag: 0.94,
            life: 1.25 + particleLayer._rand() * 1.15,
            sizeStart: (0.55 + particleLayer._rand() * 0.35) * sc,
            sizeEnd: (1.75 + particleLayer._rand() * 0.85) * sc,
            alpha: isEnergy ? 0.38 : 0.62,
            colorStart: isEnergy ? 0x38bdf8 : 0x475569,
            colorEnd: 0x1e293b,
            shape: GPU_PARTICLE_SHAPES.SMOKE_PUFF,
        });
    }

    // 5. 地面焦黑弹坑 + 瞬时动态照亮地形点光源
    if (isArtillery || sc >= 0.75) {
        particleLayer.spawnScorchDecal(wx, wy, wz, (isArtillery ? 0.95 : 0.56) * sc, isArtillery ? 22.0 : 14.0);
    }
    particleLayer.pushFlashLight(
        wx,
        wy + 0.85,
        wz,
        isEnergy ? 0x22d3ee : 0xfb923c,
        isArtillery ? 9.5 : 5.5,
        isArtillery ? 16.0 : 10.5,
        isArtillery ? 0.42 : 0.26,
    );
}

/**
 * 3A 近战刀矛拼杀爆发：十字金白星芒 + 迸溅火星 + 脚下扬尘！
 */
export function emitMeleeClash(particleLayer, wx, wy, wz, { isCavalry = false } = {}) {
    const sc = isCavalry ? 0.52 : 0.34;
    particleLayer.additivePool.spawn({
        x: wx, y: wy + 0.13, z: wz,
        life: 0.13,
        sizeStart: 0.26 * sc,
        sizeEnd: 0.38 * sc,
        alpha: 0.78,
        colorStart: 0xffffff,
        colorEnd: 0xfde047,
        shape: GPU_PARTICLE_SHAPES.STAR_SLASH,
    });
    const sparkN = isCavalry ? 5 : 3;
    for (let k = 0; k < sparkN; k += 1) {
        const ang = particleLayer._rand() * Math.PI * 2;
        const spd = (0.70 + particleLayer._rand() * 1.05) * (isCavalry ? 1.15 : 0.85);
        particleLayer.additivePool.spawn({
            x: wx, y: wy + 0.12, z: wz,
            vx: Math.cos(ang) * spd,
            vy: (0.75 + particleLayer._rand() * 0.95) * (isCavalry ? 1.1 : 0.85),
            vz: Math.sin(ang) * spd,
            gravity: 8.5,
            drag: 0.95,
            life: 0.15 + particleLayer._rand() * 0.12,
            sizeStart: 0.10 * (isCavalry ? 1.18 : 0.92),
            sizeEnd: 0.025,
            alpha: 0.88,
            colorStart: 0xfffbeb,
            colorEnd: 0xf59e0b,
            shape: GPU_PARTICLE_SHAPES.SPARK_STREAK,
            groundY: wy + 0.02,
        });
    }
    // 拼杀脚步微尘
    for (let k = 0; k < (isCavalry ? 3 : 2); k += 1) {
        const ang = particleLayer._rand() * Math.PI * 2;
        particleLayer.alphaPool.spawn({
            x: wx + Math.cos(ang) * 0.07,
            y: wy + 0.03,
            z: wz + Math.sin(ang) * 0.07,
            vx: Math.cos(ang) * 0.28,
            vy: 0.16 + particleLayer._rand() * 0.14,
            vz: Math.sin(ang) * 0.28,
            drag: 0.91,
            life: 0.34 + particleLayer._rand() * 0.18,
            sizeStart: 0.11 * (isCavalry ? 1.25 : 1.0),
            sizeEnd: 0.26 * (isCavalry ? 1.35 : 1.0),
            alpha: 0.22,
            colorStart: 0xc8b28e,
            colorEnd: 0xa69070,
            shape: GPU_PARTICLE_SHAPES.DUST_WISP,
        });
    }
    particleLayer.pushFlashLight(wx, wy + 0.22, wz, 0xfef08a, 1.1, 2.2, 0.09);
}

/**
 * 长矛直刺穿刺微粒（定向克制钢银飞星，零刀光十字 STAR_SLASH！）。
 */
export function emitSpearThrust(particleLayer, wx, wy, wz, { yaw = 0, isEnergy = false } = {}) {
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    const baseAng = Math.atan2(dirZ, dirX);
    for (let k = 0; k < 3; k += 1) {
        const ang = baseAng + (particleLayer._rand() - 0.5) * 0.45;
        const spd = 0.85 + particleLayer._rand() * 1.15;
        particleLayer.additivePool.spawn({
            x: wx, y: wy + 0.12, z: wz,
            vx: Math.cos(ang) * spd,
            vy: 0.28 + particleLayer._rand() * 0.52,
            vz: Math.sin(ang) * spd,
            gravity: 6.8,
            drag: 0.94,
            life: 0.14 + particleLayer._rand() * 0.10,
            sizeStart: 0.085,
            sizeEnd: 0.02,
            alpha: 0.86,
            colorStart: isEnergy ? 0xe0f2fe : 0xf8fafc,
            colorEnd: isEnergy ? 0x22d3ee : 0x7dd3fc,
            shape: GPU_PARTICLE_SHAPES.SPARK_STREAK,
            groundY: wy + 0.02,
        });
    }
    particleLayer.pushFlashLight(wx, wy + 0.18, wz, isEnergy ? 0x38bdf8 : 0xbae6fd, 0.75, 1.8, 0.08);
}

/**
 * 石棒 / 攻城工兵钝器重砸震尘（紧凑砂土木尘，绝无金属剑光星芒！）。
 */
export function emitBluntSmash(particleLayer, wx, wy, wz, { scale = 0.35 } = {}) {
    const sc = Math.max(0.24, Math.min(0.65, scale));
    for (let k = 0; k < 4; k += 1) {
        const ang = (k / 4) * Math.PI * 2 + particleLayer._rand() * 0.5;
        const spd = (0.34 + particleLayer._rand() * 0.52) * sc;
        particleLayer.alphaPool.spawn({
            x: wx + Math.cos(ang) * 0.05,
            y: wy + 0.04,
            z: wz + Math.sin(ang) * 0.05,
            vx: Math.cos(ang) * spd,
            vy: (0.24 + particleLayer._rand() * 0.30) * sc,
            vz: Math.sin(ang) * spd,
            gravity: 2.0,
            drag: 0.90,
            life: 0.32 + particleLayer._rand() * 0.18,
            sizeStart: 0.18 * sc,
            sizeEnd: 0.44 * sc,
            alpha: 0.30,
            colorStart: k % 2 === 0 ? 0xc2aa88 : 0x9b8668,
            colorEnd: 0x726452,
            shape: GPU_PARTICLE_SHAPES.DUST_WISP,
            groundY: wy + 0.015,
        });
    }
}

/**
 * 盾兵重盾冲击 / 正面盾防格挡火花（微缩古铜踏尘与克制金蓝格挡火星！）。
 */
export function emitShieldImpact(particleLayer, wx, wy, wz, { yaw = 0, isBlock = false } = {}) {
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const baseAng = Math.atan2(fwdZ, fwdX);
    const sparkN = isBlock ? 5 : 3;
    for (let k = 0; k < sparkN; k += 1) {
        const fan = isBlock ? ((particleLayer._rand() - 0.5) * 1.9) : ((particleLayer._rand() - 0.5) * 0.95);
        const ang = baseAng + fan;
        const spd = (isBlock ? 0.95 : 0.65) + particleLayer._rand() * 0.95;
        particleLayer.additivePool.spawn({
            x: wx, y: wy + 0.13, z: wz,
            vx: Math.cos(ang) * spd,
            vy: 0.65 + particleLayer._rand() * 0.85,
            vz: Math.sin(ang) * spd,
            gravity: 8.8,
            drag: 0.94,
            life: 0.14 + particleLayer._rand() * 0.11,
            sizeStart: isBlock ? 0.095 : 0.075,
            sizeEnd: 0.02,
            alpha: 0.88,
            colorStart: isBlock ? 0xe0f2fe : 0xfef3c7,
            colorEnd: isBlock ? 0x38bdf8 : 0xd97706,
            shape: GPU_PARTICLE_SHAPES.SPARK_STREAK,
            groundY: wy + 0.02,
        });
    }
    if (!isBlock) {
        for (let k = 0; k < 2; k += 1) {
            const ang = baseAng + (particleLayer._rand() - 0.5) * 1.2;
            particleLayer.alphaPool.spawn({
                x: wx, y: wy + 0.03, z: wz,
                vx: Math.cos(ang) * 0.34,
                vy: 0.16 + particleLayer._rand() * 0.14,
                vz: Math.sin(ang) * 0.34,
                drag: 0.90,
                life: 0.30 + particleLayer._rand() * 0.14,
                sizeStart: 0.10,
                sizeEnd: 0.24,
                alpha: 0.22,
                colorStart: 0xcbb695,
                colorEnd: 0x91816a,
                shape: GPU_PARTICLE_SHAPES.DUST_WISP,
            });
        }
    }
    particleLayer.pushFlashLight(wx, wy + 0.20, wz, isBlock ? 0x38bdf8 : 0xf59e0b, 0.95, 2.0, 0.09);
}

/**
 * 重装铁骑贯阵冲锋微粒（紧凑马蹄扬尘 + 克制炽金飞星！）。
 */
export function emitCavalryCharge(particleLayer, wx, wy, wz, { yaw = 0, scale = 0.46 } = {}) {
    const sc = Math.max(0.32, Math.min(0.68, scale));
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    const baseAng = Math.atan2(dirZ, dirX);
    for (let k = 0; k < 5; k += 1) {
        const ang = baseAng + (particleLayer._rand() - 0.5) * 0.95;
        const spd = (1.1 + particleLayer._rand() * 1.45) * (0.75 + sc);
        particleLayer.additivePool.spawn({
            x: wx, y: wy + 0.16, z: wz,
            vx: Math.cos(ang) * spd,
            vy: (0.65 + particleLayer._rand() * 0.95) * (0.75 + sc),
            vz: Math.sin(ang) * spd,
            gravity: 8.5,
            drag: 0.95,
            life: 0.17 + particleLayer._rand() * 0.12,
            sizeStart: 0.11 * (0.75 + sc * 0.5),
            sizeEnd: 0.025,
            alpha: 0.88,
            colorStart: 0xfff7ed,
            colorEnd: 0xf97316,
            shape: GPU_PARTICLE_SHAPES.SPARK_STREAK,
            groundY: wy + 0.02,
        });
    }
    for (let k = 0; k < 4; k += 1) {
        const ang = baseAng + Math.PI + (particleLayer._rand() - 0.5) * 1.5;
        const spd = (0.38 + particleLayer._rand() * 0.62) * (0.7 + sc);
        particleLayer.alphaPool.spawn({
            x: wx + Math.cos(ang) * 0.09,
            y: wy + 0.04,
            z: wz + Math.sin(ang) * 0.09,
            vx: Math.cos(ang) * spd,
            vy: (0.22 + particleLayer._rand() * 0.26) * (0.7 + sc),
            vz: Math.sin(ang) * spd,
            gravity: 1.2,
            drag: 0.91,
            life: 0.38 + particleLayer._rand() * 0.22,
            sizeStart: 0.16 * (0.75 + sc * 0.5),
            sizeEnd: 0.42 * (0.75 + sc * 0.5),
            alpha: 0.28,
            colorStart: 0xd0ba97,
            colorEnd: 0x8f7d63,
            shape: GPU_PARTICLE_SHAPES.DUST_WISP,
        });
    }
    particleLayer.pushFlashLight(wx, wy + 0.26, wz, 0xfb923c, 1.35, 2.8, 0.11);
}

/**
 * 丧尸感染体剧毒扑咬飞溅（微缩翠绿毒雾与酸液飞沫，零刀光！）。
 */
export function emitZombieBite(particleLayer, wx, wy, wz, { yaw = 0 } = {}) {
    const baseAng = Math.atan2(Math.cos(yaw), Math.sin(yaw));
    for (let k = 0; k < 4; k += 1) {
        const ang = baseAng + (particleLayer._rand() - 0.5) * 1.3;
        const spd = 0.60 + particleLayer._rand() * 0.95;
        particleLayer.additivePool.spawn({
            x: wx, y: wy + 0.12, z: wz,
            vx: Math.cos(ang) * spd,
            vy: 0.55 + particleLayer._rand() * 0.80,
            vz: Math.sin(ang) * spd,
            gravity: 7.8,
            drag: 0.94,
            life: 0.16 + particleLayer._rand() * 0.11,
            sizeStart: 0.085,
            sizeEnd: 0.02,
            alpha: 0.84,
            colorStart: 0xd9f99d,
            colorEnd: 0x65a30d,
            shape: GPU_PARTICLE_SHAPES.SPARK_STREAK,
            groundY: wy + 0.02,
        });
    }
    for (let k = 0; k < 3; k += 1) {
        const ang = particleLayer._rand() * Math.PI * 2;
        particleLayer.alphaPool.spawn({
            x: wx, y: wy + 0.09, z: wz,
            vx: Math.cos(ang) * 0.24,
            vy: 0.20 + particleLayer._rand() * 0.20,
            vz: Math.sin(ang) * 0.24,
            drag: 0.90,
            life: 0.30 + particleLayer._rand() * 0.16,
            sizeStart: 0.10,
            sizeEnd: 0.26,
            alpha: 0.28,
            colorStart: 0x84cc16,
            colorEnd: 0x365314,
            shape: GPU_PARTICLE_SHAPES.DUST_WISP,
        });
    }
    particleLayer.pushFlashLight(wx, wy + 0.20, wz, 0x84cc16, 0.85, 1.8, 0.09);
}

/**
 * 投石器巨石砸地四溅土尘气浪（纯砂土烟尘，绝不触发近战刀光 STAR_SLASH 或现代火球！）
 */
export function emitBoulderImpact(particleLayer, wx, wy, wz, { scale = 1.0 } = {}) {
    const sc = Math.max(0.55, Math.min(1.6, scale));
    for (let k = 0; k < 9; k += 1) {
        const ang = (k / 9) * Math.PI * 2 + particleLayer._rand() * 0.55;
        const spd = (0.55 + particleLayer._rand() * 1.15) * sc;
        particleLayer.alphaPool.spawn({
            x: wx + Math.cos(ang) * 0.10 * sc,
            y: wy + 0.08,
            z: wz + Math.sin(ang) * 0.10 * sc,
            vx: Math.cos(ang) * spd,
            vy: (0.45 + particleLayer._rand() * 0.65) * sc,
            vz: Math.sin(ang) * spd,
            gravity: 1.6,
            drag: 0.90,
            life: 0.62 + particleLayer._rand() * 0.34,
            sizeStart: 0.28 * sc,
            sizeEnd: 0.92 * sc,
            alpha: 0.44,
            colorStart: k % 2 === 0 ? 0xc2b298 : 0x9c9286,
            colorEnd: 0x78716c,
            shape: GPU_PARTICLE_SHAPES.DUST_WISP,
            groundY: wy + 0.02,
        });
    }
}

/**
 * 3A 枪口 / 炮口瞬时火光与后坐轻烟
 */
export function emitMuzzleFlash(particleLayer, wx, wy, wz, { isEnergy = false, isHeavy = false, anchored = false } = {}) {
    const sc = isHeavy ? 1.25 : 0.72;
    particleLayer.additivePool.spawn({
        x: wx, y: anchored ? wy : wy + 0.18, z: wz,
        life: 0.14,
        sizeStart: 0.78 * sc,
        sizeEnd: 0.22 * sc,
        alpha: 0.95,
        colorStart: isEnergy ? 0xa5f3fc : 0xfffbeb,
        colorEnd: isEnergy ? 0x06b6d4 : 0xf97316,
        shape: GPU_PARTICLE_SHAPES.STAR_SLASH,
    });
    if (isHeavy && !isEnergy) {
        particleLayer.alphaPool.spawn({
            x: wx, y: anchored ? wy : wy + 0.16, z: wz,
            vx: (particleLayer._rand() - 0.5) * 0.4,
            vy: 0.42,
            vz: (particleLayer._rand() - 0.5) * 0.4,
            drag: 0.93,
            life: 0.65,
            sizeStart: 0.35,
            sizeEnd: 0.95,
            alpha: 0.38,
            colorStart: 0xcbd5e1,
            colorEnd: 0x64748b,
            shape: GPU_PARTICLE_SHAPES.SMOKE_PUFF,
        });
    }
}
