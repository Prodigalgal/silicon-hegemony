import { MAX_DUST_SKIRTS, MAX_FIREBALLS, MAX_SMOKE_VOLUMES } from './volumetricEffectResources.js';

export const CONTACT_CLOUD_STYLE = Object.freeze({ SOIL: 2, WATER: 3, SAND: 4, STONE: 5, MUD: 6, WOOD: 7 });

export function impactRandom(id, x, z) {
    let seed = (Math.imul(id, 0x9e3779b1) ^ Math.imul(Math.round(x * 1000), 0x85ebca6b)
        ^ Math.imul(Math.round(z * 1000), 0xc2b2ae35)) >>> 0;
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

function beginBurst(effectLayer, random) {
    effectLayer._spawnStamp += 1;
    const rand = random ?? (() => effectLayer._rand());
    return { rand, turn: rand() * Math.PI * 2, width: 0.86 + rand() * 0.28, rise: 0.84 + rand() * 0.32,
        lifetime: 0.90 + rand() * 0.20 };
}

export function spawnContactCloud(effectLayer, wx, wy, wz, { style, yaw = 0, size, count = 1, lift = 0.08, drift = 0.06, life = 0.45, random }) {
    const { rand, rise } = beginBurst(effectLayer, random);
    for (let i = 0; i < count; i += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const direction = yaw + (rand() - 0.5) * (count > 1 ? 3.6 : 1.1);
        const radius = size * (0.83 + rand() * 0.34);
        const dx = Math.sin(direction);
        const dz = Math.cos(direction);
        effectLayer.smokeVolumes.push({
            x: wx + dx * radius * i * 0.16,
            y: wy + radius * 0.30,
            z: wz + dz * radius * i * 0.16,
            vx: dx * drift,
            vy: lift * rise,
            vz: dz * drift,
            baseScale: radius * 0.30,
            endScale: radius,
            age: i === 0 ? 0 : -rand() * 0.075,
            life: life * (0.85 + rand() * 0.30),
            seed: rand() * 10,
            heat: 0,
            style,
        });
    }
}

/**
 * 触发 3D 体积炮击/装甲爆炸（克制紧致范围：火球 + 翻卷蘑菇烟云 + 不规则贴地尘裙，零圆形光环！）。
 */
export function spawnVolumetricExplosion(effectLayer, wx, wy, wz, {
    scale = 1.0, isArtillery = true, isEnergy = false, groundContact = true, variant = 'shell', random,
} = {}) {
    const { rand, turn, width, rise, lifetime } = beginBurst(effectLayer, random);
    const sc = Math.max(0.32, Math.min(1.65, scale * 0.65)) * width;
    const lowBurst = variant === 'mine' || variant === 'grenade' || variant === 'water';
    const fireLobes = variant === 'water' ? 1 : (isArtillery ? 3 : 2) + Number(rand() < 0.26);
    const fireAge = lowBurst ? 0.23 : (isArtillery ? 0.39 : 0.28);
    for (let k = 0; k < fireLobes; k += 1) {
        if (effectLayer.fireballs.length >= MAX_FIREBALLS) effectLayer.fireballs.shift();
        const ang = turn + k * 2.399 + (rand() - 0.5) * 1.2;
        const offR = k === 0 ? 0 : (0.08 + rand() * 0.22) * sc;
        effectLayer.fireballs.push({
            x: wx + Math.cos(ang) * offR,
            y: wy + (lowBurst ? 0.036 : 0.10) + k * (0.025 + rand() * 0.05) * sc,
            z: wz + Math.sin(ang) * offR,
            riseRate: (isArtillery ? 0.68 : 0.36) * rise * (0.85 + rand() * 0.35),
            baseScale: (k === 0 ? 0.56 : 0.36) * sc,
            endScale: (k === 0 ? 1.24 : 0.88) * sc,
            age: 0,
            life: fireAge * lifetime * (0.85 + rand() * 0.3),
            seed: rand() * 10,
            aspect: rise,
            isEnergy: isEnergy ? 1 : 0,
        });
    }

    const smokeLobes = variant === 'water' ? 0 : (isArtillery ? 4 : 2);
    for (let k = 0; k < smokeLobes; k += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const ang = turn + (k / smokeLobes) * Math.PI * 2 + rand() * 0.8;
        const isStem = k === 0;
        effectLayer.smokeVolumes.push({
            x: wx + (isStem ? 0 : Math.cos(ang) * 0.18 * sc),
            y: wy + (isStem ? 0.14 : 0.26) * sc,
            z: wz + (isStem ? 0 : Math.sin(ang) * 0.18 * sc),
            vx: (isStem ? 0.05 : Math.cos(ang) * 0.22) + Math.cos(turn) * 0.14,
            vy: (lowBurst ? 0.37 : (isStem ? 0.78 : 0.54)) * sc * rise,
            vz: (isStem ? -0.04 : Math.sin(ang) * 0.22) + Math.sin(turn) * 0.14,
            baseScale: (isStem ? 0.38 : 0.48) * sc,
            endScale: (isStem ? 0.96 : 1.46) * sc,
            age: k < (isArtillery ? 3 : 1) ? 0 : -rand() * 0.08,
            life: ((isArtillery ? 1.65 : 1.05) + rand() * 0.35) * lifetime,
            seed: rand() * 10,
            aspect: rise,
            isEnergy: isEnergy ? 1 : 0,
        });
    }

    if (groundContact) pushDustSkirt(effectLayer, {
        x: wx,
        y: wy + 0.04,
        z: wz,
        startR: 0.20 * sc,
        endR: (isArtillery ? 1.38 : 0.86) * sc,
        heightScale: (isArtillery ? 0.92 : 0.58) * sc,
        yaw: turn,
        age: 0,
        life: (isArtillery ? 0.72 : 0.46) * lifetime,
        seed: rand() * 10,
        aspect: rise,
        isEnergy: isEnergy ? 1 : 0,
        alphaScale: isArtillery ? 0.92 : 0.76,
    });

    if (isEnergy) {
        effectLayer.spawnLightningBurst(wx, wy + 0.16, wz, { count: 3, radius: 0.88 * sc });
    }
}

function pushDustSkirt(effectLayer, event) {
    if (effectLayer.dustSkirts.length >= MAX_DUST_SKIRTS) effectLayer.dustSkirts.shift();
    effectLayer.dustSkirts.push(event);
}

/**
 * 投石器巨石砸地特效（BOULDER_IMPACT）：翻滚土石扬尘团 + 贴地不规则冲击尘裙，绝不生成近战刀光与现代火球！
 */
export function spawnBoulderImpact(effectLayer, wx, wy, wz, {
    scale = 1.0, yaw = 0, groundContact = true, style = CONTACT_CLOUD_STYLE.SOIL, random,
} = {}) {
    const { rand, width, rise, lifetime } = beginBurst(effectLayer, random);
    const sc = Math.max(0.32, Math.min(1.55, scale * 0.88)) * width;
    const dustLobes = 5;
    for (let k = 0; k < dustLobes; k += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const ang = yaw + (k - 2) * 0.94 + rand() * 0.55;
        const isCenter = k === 0;
        effectLayer.smokeVolumes.push({
            x: wx + (isCenter ? 0 : Math.sin(ang) * 0.16 * sc),
            y: wy + (isCenter ? 0.10 : 0.14) * sc,
            z: wz + (isCenter ? 0 : Math.cos(ang) * 0.16 * sc),
            vx: isCenter ? 0.02 : Math.sin(ang) * 0.58,
            vy: (isCenter ? 0.37 : 0.22) * sc * rise,
            vz: isCenter ? -0.02 : Math.cos(ang) * 0.58,
            baseScale: (isCenter ? 0.34 : 0.28) * sc,
            endScale: (isCenter ? 0.98 : 0.84) * sc,
            age: 0,
            life: (0.78 + rand() * 0.28) * lifetime,
            aspect: rise,
            seed: rand() * 10,
            heat: 0,
            style,
            isEnergy: 0,
        });
    }

    if (groundContact) pushDustSkirt(effectLayer, {
        x: wx,
        y: wy + 0.03,
        z: wz,
        startR: 0.16 * sc,
        endR: 1.05 * sc,
        heightScale: 0.56 * sc,
        yaw,
        age: 0,
        life: 0.54,
        seed: rand() * 10,
        isEnergy: 0,
        alphaScale: 0.86,
    });
}

/**
 * 导弹击中地面/建筑 100x 多阶段精细爆轰（MISSILE_HIT）：高热闪爆核心 + 4 瓣烈焰火团 + 5 瓣细高蘑菇烟柱 + 紧凑不规则尘裙！
 */
export function spawnMissileImpactBlast(effectLayer, wx, wy, wz, { scale = 0.85, isEnergy = false, groundContact = true, random } = {}) {
    const { rand, turn, width, rise, lifetime } = beginBurst(effectLayer, random);
    const sc = Math.max(0.42, Math.min(1.65, scale * 0.76)) * width;
    const lobes = 4 + Number(rand() < 0.43);
    for (let k = 0; k < lobes; k += 1) {
        if (effectLayer.fireballs.length >= MAX_FIREBALLS) effectLayer.fireballs.shift();
        const ang = turn + (k / lobes) * Math.PI * 2 + rand() * 0.6;
        const offR = k === 0 ? 0 : (0.09 + rand() * 0.23) * sc;
        effectLayer.fireballs.push({
            x: wx + Math.cos(ang) * offR,
            y: wy + 0.08 + k * 0.07 * sc,
            z: wz + Math.sin(ang) * offR,
            riseRate: (k === 0 ? 0.92 : 0.62) * sc * rise,
            baseScale: (k === 0 ? 0.48 : 0.30) * sc,
            endScale: (k === 0 ? 1.18 : 0.82) * sc,
            age: 0,
            life: ((k === 0 ? 0.48 : 0.37) + rand() * 0.12) * lifetime,
            aspect: rise,
            seed: rand() * 10,
            isEnergy: isEnergy ? 1 : 0,
        });
    }
    // 5 瓣升腾蘑菇云（2 瓣烟柱 + 3 瓣顶冠）
    for (let k = 0; k < 5; k += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const isStem = k < 2;
        const ang = turn + (k / 3) * Math.PI * 2 + rand() * 0.7;
        effectLayer.smokeVolumes.push({
            x: wx + (isStem ? 0 : Math.cos(ang) * 0.18 * sc),
            y: wy + (isStem ? (0.12 + k * 0.16) : 0.34) * sc,
            z: wz + (isStem ? 0 : Math.sin(ang) * 0.18 * sc),
            vx: (isStem ? 0.04 : Math.cos(ang) * 0.24) + 0.08,
            vy: (isStem ? 0.96 : 0.64) * sc * rise,
            vz: (isStem ? -0.03 : Math.sin(ang) * 0.24) - 0.04,
            baseScale: (isStem ? 0.30 : 0.44) * sc,
            endScale: (isStem ? 0.86 : 1.38) * sc,
            age: 0,
            life: (1.85 + rand() * 0.45) * lifetime,
            aspect: rise,
            seed: rand() * 10,
            isEnergy: isEnergy ? 1 : 0,
        });
    }
    if (groundContact) pushDustSkirt(effectLayer, {
        x: wx,
        y: wy + 0.04,
        z: wz,
        startR: 0.18 * sc,
        endR: 1.32 * sc,
        heightScale: 0.86 * sc,
        yaw: turn,
        age: 0,
        life: 0.78,
        seed: rand() * 10,
        isEnergy: isEnergy ? 1 : 0,
        alphaScale: 0.96,
    });
    if (isEnergy) {
        effectLayer.spawnLightningBurst(wx, wy + 0.16, wz, { count: 4, radius: 0.95 * sc });
    }
}

/**
 * 导弹空中被防空击落引爆（MISSILE_INTERCEPT）：高空炫目爆裂火球 + 多瓣黑银拦截烟团（无地面尘裙）+ 高压电弧！
 */
export function spawnMissileInterceptBlast(effectLayer, wx, wy, wz, { scale = 0.82, isEnergy = false, random } = {}) {
    const { rand, turn, width, rise, lifetime } = beginBurst(effectLayer, random);
    const sc = Math.max(0.42, Math.min(1.40, scale * 0.74)) * width;
    for (let k = 0; k < 3; k += 1) {
        if (effectLayer.fireballs.length >= MAX_FIREBALLS) effectLayer.fireballs.shift();
        const ang = turn + (k / 3) * Math.PI * 2 + rand() * 0.8;
        const off = k === 0 ? 0 : (0.08 + rand() * 0.13) * sc;
        effectLayer.fireballs.push({
            x: wx + Math.cos(ang) * off,
            y: wy + (k === 0 ? 0 : (rand() - 0.5) * 0.12 * sc),
            z: wz + Math.sin(ang) * off,
            riseRate: 0.22,
            baseScale: (k === 0 ? 0.46 : 0.30) * sc,
            endScale: (k === 0 ? 1.12 : 0.76) * sc,
            age: 0,
            life: (0.43 + rand() * 0.14) * lifetime,
            aspect: rise,
            seed: rand() * 10,
            isEnergy: isEnergy ? 1 : 0,
        });
    }
    for (let k = 0; k < 4; k += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const ang = turn + (k / 4) * Math.PI * 2 + rand() * 0.6;
        effectLayer.smokeVolumes.push({
            x: wx + Math.cos(ang) * 0.14 * sc,
            y: wy + (rand() - 0.5) * 0.10 * sc,
            z: wz + Math.sin(ang) * 0.14 * sc,
            vx: Math.cos(ang) * 0.34,
            vy: 0.28 + rand() * 0.18,
            vz: Math.sin(ang) * 0.34,
            baseScale: 0.36 * sc,
            endScale: 1.18 * sc,
            age: 0,
            life: (1.55 + rand() * 0.35) * lifetime,
            aspect: rise,
            seed: rand() * 10,
            isEnergy: isEnergy ? 1 : 0,
        });
    }
    if (isEnergy) {
        effectLayer.spawnLightningBurst(wx, wy, wz, { count: 4, radius: 0.92 * sc });
    }
}

/**
 * 高射炮空中炭黑防空爆烟团（FLAK_BURST）：精致紧凑空爆火核 + 滞空浓黑炮烟！
 */
export function spawnFlakAirburst(effectLayer, wx, wy, wz, { scale = 1.0, random } = {}) {
    const { rand, turn, width, rise, lifetime } = beginBurst(effectLayer, random);
    const sc = Math.max(0.32, Math.min(1.35, scale * 0.68)) * width;
    if (effectLayer.fireballs.length >= MAX_FIREBALLS) effectLayer.fireballs.shift();
    effectLayer.fireballs.push({
        x: wx,
        y: wy,
        z: wz,
        riseRate: 0.12,
        baseScale: 0.34 * sc,
        endScale: 0.72 * sc,
        age: 0,
        life: 0.24 * lifetime,
        aspect: rise,
        seed: rand() * 10,
        isEnergy: 0,
    });
    const smokeLobes = rand() < 0.32 ? 3 : 2;
    for (let k = 0; k < smokeLobes; k += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const ang = turn + k * 2.399 + rand() * 0.7;
        const off = k === 0 ? 0 : (0.12 + rand() * 0.15) * sc;
        effectLayer.smokeVolumes.push({
            x: wx + Math.cos(ang) * off,
            y: wy + (k === 0 ? 0 : 0.08 * sc),
            z: wz + Math.sin(ang) * off,
            vx: Math.cos(ang) * 0.16 + 0.08,
            vy: 0.18 + rand() * 0.14,
            vz: Math.sin(ang) * 0.16 - 0.04,
            baseScale: 0.48 * sc,
            endScale: 1.25 * sc,
            age: 0,
            life: (1.55 + rand() * 0.45) * lifetime,
            aspect: rise,
            seed: rand() * 10,
            isEnergy: 0,
        });
    }
}

/**
 * 地空导弹空中近炸爆裂火球（SAM_AIRBURST）：高空紧致炽热爆球 + 翻卷浓烟（无地面尘裙）+ 硅基分叉电弧！
 */
export function spawnSamAirburst(effectLayer, wx, wy, wz, { scale = 1.0, isEnergy = false, random } = {}) {
    const { rand, turn, width, rise, lifetime } = beginBurst(effectLayer, random);
    const sc = Math.max(0.38, Math.min(1.45, scale * 0.68)) * width;
    for (let k = 0; k < 2; k += 1) {
        if (effectLayer.fireballs.length >= MAX_FIREBALLS) effectLayer.fireballs.shift();
        const ang = turn + k * 2.399 + rand() * 0.7;
        const off = k === 0 ? 0 : (0.10 + rand() * 0.14) * sc;
        effectLayer.fireballs.push({
            x: wx + Math.cos(ang) * off,
            y: wy + k * 0.06,
            z: wz + Math.sin(ang) * off,
            riseRate: 0.28,
            baseScale: (k === 0 ? 0.54 : 0.36) * sc,
            endScale: (k === 0 ? 1.22 : 0.84) * sc,
            age: 0,
            life: 0.43 * lifetime,
            aspect: rise,
            seed: rand() * 10,
            isEnergy: isEnergy ? 1 : 0,
        });
    }
    for (let k = 0; k < 3; k += 1) {
        if (effectLayer.smokeVolumes.length >= MAX_SMOKE_VOLUMES) effectLayer.smokeVolumes.shift();
        const ang = turn + (k / 3) * Math.PI * 2 + rand() * 0.6;
        effectLayer.smokeVolumes.push({
            x: wx + Math.cos(ang) * 0.18 * sc,
            y: wy + 0.04,
            z: wz + Math.sin(ang) * 0.18 * sc,
            vx: Math.cos(ang) * 0.34,
            vy: 0.32,
            vz: Math.sin(ang) * 0.34,
            baseScale: 0.44 * sc,
            endScale: 1.42 * sc,
            age: 0,
            life: (1.30 + rand() * 0.30) * lifetime,
            aspect: rise,
            seed: rand() * 10,
            isEnergy: isEnergy ? 1 : 0,
        });
    }
    if (isEnergy) {
        effectLayer.spawnLightningBurst(wx, wy, wz, { count: 4, radius: 1.25 * sc });
    }
}
