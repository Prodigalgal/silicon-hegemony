import { IMPACT_KINDS as I, IMPACT_MATERIALS as M, IMPACT_SURFACES as S, PROJECTILE_KINDS as P,
    WEAPON_STYLE_CODES as W } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';
import { resolveCivicFxEnvironment } from './civicFxEnvironment.js';
import { CONTACT_CLOUD_STYLE as CLOUD } from './volumetric/volumetricImpactEffects.js';

export const COMBAT_VFX_PROFILES = Object.freeze({
    off: Object.freeze({
        tier: 'off',
        enabled: false,
        reducedMotion: false,
        countScale: 0,
        sparkScale: 0,
        debrisScale: 0,
        maxModelsPerEvent: 0,
        maxSparksPerEvent: 0,
        maxDebrisPerEvent: 0,
        maxActiveDebris: 0,
        maxActiveSparks: 0,
        lifeScale: 0,
        speedScale: 0,
        allowRigidDebris: false,
        allowContactClouds: false,
        allowScorchDecals: false,
        allowFlashLights: false,
        allowLightning: false,
        allowTrailPuffs: false,
        allowTumbleAndFlicker: false,
        allowShaftEmbeds: false,
        allowRibbons: false,
        maxTrackedTrails: 0,
        ribbonNodesCap: 0,
        allowDoubleLayerRibbon: false,
        explosionScale: 0,
    }),
    low: Object.freeze({
        tier: 'low',
        enabled: true,
        reducedMotion: false,
        countScale: 0.45,
        sparkScale: 0.40,
        debrisScale: 0.35,
        maxModelsPerEvent: 4,
        maxSparksPerEvent: 5,
        maxDebrisPerEvent: 4,
        maxActiveDebris: 64,
        maxActiveSparks: 96,
        lifeScale: 0.65,
        speedScale: 0.72,
        allowRigidDebris: false,
        allowContactClouds: false,
        allowScorchDecals: false,
        allowFlashLights: false,
        allowLightning: false,
        allowTrailPuffs: false,
        allowTumbleAndFlicker: false,
        allowShaftEmbeds: true,
        allowRibbons: true,
        maxTrackedTrails: 72,
        ribbonNodesCap: 6,
        allowDoubleLayerRibbon: false,
        explosionScale: 0.78,
    }),
    medium: Object.freeze({
        tier: 'medium',
        enabled: true,
        reducedMotion: false,
        countScale: 1.0,
        sparkScale: 1.0,
        debrisScale: 1.0,
        maxModelsPerEvent: 24,
        maxSparksPerEvent: 28,
        maxDebrisPerEvent: 18,
        maxActiveDebris: 220,
        maxActiveSparks: 300,
        lifeScale: 1.0,
        speedScale: 1.0,
        allowRigidDebris: true,
        allowContactClouds: true,
        allowScorchDecals: true,
        allowFlashLights: true,
        allowLightning: true,
        allowTrailPuffs: true,
        allowTumbleAndFlicker: true,
        allowShaftEmbeds: true,
        allowRibbons: true,
        maxTrackedTrails: 160,
        ribbonNodesCap: 12,
        allowDoubleLayerRibbon: true,
        explosionScale: 1.0,
    }),
    high: Object.freeze({
        tier: 'high',
        enabled: true,
        reducedMotion: false,
        countScale: 1.25,
        sparkScale: 1.25,
        debrisScale: 1.25,
        maxModelsPerEvent: 32,
        maxSparksPerEvent: 36,
        maxDebrisPerEvent: 24,
        maxActiveDebris: 320,
        maxActiveSparks: 420,
        lifeScale: 1.15,
        speedScale: 1.08,
        allowRigidDebris: true,
        allowContactClouds: true,
        allowScorchDecals: true,
        allowFlashLights: true,
        allowLightning: true,
        allowTrailPuffs: true,
        allowTumbleAndFlicker: true,
        allowShaftEmbeds: true,
        allowRibbons: true,
        maxTrackedTrails: 200,
        ribbonNodesCap: 16,
        allowDoubleLayerRibbon: true,
        explosionScale: 1.12,
    }),
});

const COMBAT_VFX_REDUCED_MOTION_PROFILE = Object.freeze({
    ...COMBAT_VFX_PROFILES.low,
    tier: 'low',
    reducedMotion: true,
    countScale: 0.35,
    sparkScale: 0.32,
    debrisScale: 0.25,
    maxModelsPerEvent: 3,
    maxSparksPerEvent: 4,
    maxDebrisPerEvent: 2,
    maxActiveDebris: 40,
    maxActiveSparks: 64,
    lifeScale: 0.55,
    speedScale: 0.55,
    maxTrackedTrails: 56,
    ribbonNodesCap: 5,
    explosionScale: 0.72,
});

function tierFromPresentationProfile(profile) {
    if (!profile || typeof profile !== 'object') return null;
    if (typeof profile.tier === 'string' && Object.hasOwn(COMBAT_VFX_PROFILES, profile.tier)) {
        return profile.tier;
    }
    const slots = Number(profile.slots);
    if (!Number.isFinite(slots)) return null;
    if (slots <= 0) return 'off';
    if (slots <= 2) return 'low';
    if (slots <= 4) return 'medium';
    return 'high';
}

export function resolveCombatVfxBudget({
    combatVfxBudget = null,
    vfxQuality = undefined,
    reducedMotion = undefined,
    presentationProfile = null,
    host = globalThis,
} = {}) {
    if (combatVfxBudget && typeof combatVfxBudget === 'object' && typeof combatVfxBudget.enabled === 'boolean') {
        return combatVfxBudget;
    }
    const dataset = host?.document?.documentElement?.dataset;
    const isReducedMotion = typeof reducedMotion === 'boolean'
        ? reducedMotion
        : Boolean(
            dataset?.reducedMotion === 'true'
            || host?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
        );

    let tier = null;
    if (typeof vfxQuality === 'string') {
        const normalized = vfxQuality.trim().toLowerCase();
        if (Object.hasOwn(COMBAT_VFX_PROFILES, normalized)) tier = normalized;
    }
    if (!tier) {
        tier = tierFromPresentationProfile(presentationProfile);
    }
    if (!tier && dataset) {
        tier = resolveCivicFxEnvironment(dataset.civicFxQuality, {
            logicalCores: host?.navigator?.hardwareConcurrency,
            coarsePointer: Boolean(host?.matchMedia?.('(pointer: coarse)')?.matches),
            prefersReducedMotion: isReducedMotion,
            reduceGameMotion: dataset.reducedMotion === 'true',
        }).effective;
    }
    if (!tier) tier = 'medium';
    if (tier === 'off') return COMBAT_VFX_PROFILES.off;
    if (isReducedMotion) return COMBAT_VFX_REDUCED_MOTION_PROFILE;
    return COMBAT_VFX_PROFILES[tier] ?? COMBAT_VFX_PROFILES.medium;
}

function budgetCount(raw, scale, maxCount, minWhenPositive = 1) {
    if (!(raw > 0) || !(maxCount > 0) || !(scale > 0)) return 0;
    return Math.min(maxCount, Math.max(minWhenPositive, Math.round(raw * scale)));
}

// Visual sizes and lifetimes in sandtable units. Flight and damage use the event from Core.
export const PROJECTILE_IMPACT_PROFILES = Object.freeze({
    [P.RIFLE_TRACER]: { count: 4, size: 0.006, speed: 0.54, lift: 0.21, spread: 1.10, sparks: 3, color: 0xffcc8c },
    [P.MG_BURST]: { count: 5, size: 0.005, speed: 0.72, lift: 0.25, spread: 1.30, sparks: 5, color: 0xffa650 },
    [P.TANK_AP]: { count: 10, size: 0.014, speed: 1.65, lift: 0.38, spread: 0.76, sparks: 12, color: 0xffedba },
    [P.ARTILLERY_SHELL]: { count: 16, size: 0.024, speed: 1.52, lift: 0.93, spread: 6.28, sparks: 7, color: 0xffa66d, blast: 'shell' },
    [P.AA_MISSILE]: { count: 10, size: 0.016, speed: 1.38, lift: 0.62, spread: 5.7, sparks: 8, color: 0xffe4ae, blast: 'sam' },
    [P.ARROW]: { count: 2, size: 0.0032, speed: 0.17, lift: 0.10, spread: 1.15, sparks: 0, color: 0xc4a288, shaft: 'arrow' },
    [P.BOULDER]: { count: 10, size: 0.014, speed: 0.78, lift: 0.64, spread: 3.1, sparks: 0, color: 0x928574 },
    [P.ENERGY_BEAM]: { count: 5, size: 0.007, speed: 0.95, lift: 0.42, spread: 0.75, sparks: 8, color: 0x67e8f9 },
    [P.AA_FLAK]: { count: 11, size: 0.009, speed: 1.27, lift: 0.58, spread: 6.28, sparks: 9, color: 0xfbbc69, blast: 'flak' },
    [P.AA_LASER]: { count: 4, size: 0.006, speed: 0.69, lift: 0.33, spread: 0.90, sparks: 6, color: 0x95f5ff },
    [P.DRONE_MISSILE]: { count: 15, size: 0.024, speed: 1.77, lift: 0.89, spread: 6.28, sparks: 13, color: 0xf97b42, blast: 'missile' },
    [P.AA_MG]: { count: 4, size: 0.007, speed: 1.10, lift: 0.28, spread: 1.20, sparks: 5, color: 0xffc875 },
    [P.AT_ROCKET]: { count: 11, size: 0.015, speed: 1.54, lift: 0.55, spread: 4.1, sparks: 7, color: 0xffae6d, blast: 'rocket' },
    [P.JAVELIN]: { count: 4, size: 0.0044, speed: 0.30, lift: 0.15, spread: 1.03, sparks: 1, color: 0xd6c1a6, shaft: 'javelin' },
    [P.SNIPER_ROUND]: { count: 3, size: 0.006, speed: 1.04, lift: 0.20, spread: 0.52, sparks: 4, color: 0xffefce },
    [P.AUTOCANNON]: { count: 8, size: 0.011, speed: 1.20, lift: 0.36, spread: 1.90, sparks: 7, color: 0xffb268 },
});

export const ENVIRONMENT_IMPACT_PROFILES = Object.freeze({
    [I.LANDMINE_BLAST]: { count: 17, size: 0.018, speed: 0.85, lift: 1.46, spread: 6.28, sparks: 5, color: 0xffb579, blast: 'mine' },
    [I.STRUCTURE_COLLAPSE]: { count: 18, size: 0.025, speed: 0.48, lift: 0.34, spread: 6.28, sparks: 0, color: 0xaaa092 },
    [I.CARGO_LANDING]: { count: 5, size: 0.009, speed: 0.22, lift: 0.14, spread: 5.6, sparks: 0, color: 0xae9270 },
});

const MATERIAL_PROFILES = Object.freeze({
    [M.SOIL]: { mesh: 'grit', color: 0x9e8265, cloud: CLOUD.SOIL, embeds: true, bounce: 0.08 },
    [M.SAND]: { mesh: 'grit', color: 0xd3b489, cloud: CLOUD.SAND, embeds: true, bounce: 0.03 },
    [M.MUD]: { mesh: 'grit', color: 0x654938, cloud: CLOUD.MUD, embeds: true, bounce: 0.02 },
    [M.STONE]: { mesh: 'rock', color: 0xa29d91, cloud: CLOUD.STONE, hard: true, bounce: 0.20 },
    [M.WOOD]: { mesh: 'splinter', color: 0xb08154, cloud: CLOUD.WOOD, embeds: true, bounce: 0.14 },
    [M.METAL]: { mesh: 'metal', color: 0xaaa6a1, hard: true, bounce: 0.28 },
    [M.FLESH]: { mesh: 'droplet', color: 0x762b2a, bounce: 0 },
});

function surfaceMaterial(surface, material) {
    if (MATERIAL_PROFILES[material]) return material;
    switch (surface) {
        case S.UNIT: return M.FLESH;
        case S.VEHICLE:
        case S.AIR: return M.METAL;
        case S.STRUCTURE: return M.STONE;
        default: return M.SOIL;
    }
}

function reflectedYaw(yaw, normalYaw) {
    if (!Number.isFinite(normalYaw)) return yaw + Math.PI;
    const nx = Math.sin(normalYaw);
    const nz = Math.cos(normalYaw);
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    const incidence = dx * nx + dz * nz;
    return incidence < 0 ? Math.atan2(dx - 2 * incidence * nx, dz - 2 * incidence * nz) : normalYaw;
}

function spawnWaterImpact({ models, volume, at, profile, scale, blast, energy, isBoulder, budget }) {
    const power = blast ? scale * 1.35 : scale;
    const mistSize = (blast ? 0.55 : (isBoulder ? 0.28 : 0.11)) * power;
    const dropCount = budgetCount(Math.max(3, profile.count), budget.countScale, budget.maxModelsPerEvent, 1);
    const foamCount = budgetCount(blast ? 12 : (isBoulder ? 8 : 3), budget.countScale, budget.maxModelsPerEvent, 1);
    if (dropCount > 0) {
        models.spawn('drop', {
            ...at,
            count: dropCount,
            speed: profile.speed * 0.52 * power * budget.speedScale,
            lift: profile.lift * power * budget.speedScale,
            size: profile.size * power,
            life: (blast ? 0.88 : 0.54) * budget.lifeScale,
            spread: 5.8,
            color: 0xbcdde8,
        });
    }
    if (foamCount > 0) {
        models.spawn('foam', {
            ...at,
            count: foamCount,
            speed: profile.speed * 0.35 * power * budget.speedScale,
            size: Math.max(0.006, mistSize * 0.094),
            life: (blast ? 0.92 : 0.49) * budget.lifeScale,
            spread: 6.28,
            color: 0xe1edf0,
        });
    }
    if (budget.allowContactClouds) {
        volume?.spawnContactCloud?.(at.x, at.y, at.z, {
            style: CLOUD.WATER,
            yaw: at.yaw,
            size: mistSize,
            count: blast ? 4 : (isBoulder ? 3 : 1),
            lift: mistSize * 0.82,
            drift: mistSize * 0.38,
            life: (blast ? 0.92 : 0.39) * budget.lifeScale,
            random: at.random,
        });
    }
    if (blast) {
        volume?.spawnVolumetricExplosion?.(at.x, at.y, at.z, {
            scale: scale * 0.58 * budget.explosionScale,
            variant: 'water',
            isArtillery: false,
            isEnergy: energy,
            groundContact: false,
            random: at.random,
        });
    } else if (energy && budget.allowLightning) {
        volume?.spawnLightningBurst?.(at.x, at.y, at.z, { count: 2, radius: 0.22 * scale });
    }
}

function spawnBlast(volume, blast, at, scale, energy, terrain, air, budget) {
    const { x, y, z } = at;
    const effScale = scale * budget.explosionScale;
    const options = { scale: effScale, isEnergy: energy, groundContact: terrain, random: at.random };
    if (blast === 'flak' && air) volume?.spawnFlakAirburst?.(x, y, z, options);
    else if (blast === 'sam' && air) volume?.spawnSamAirburst?.(x, y, z, options);
    else if (blast === 'missile') volume?.spawnMissileImpactBlast?.(x, y, z, options);
    else volume?.spawnVolumetricExplosion?.(x, y, z, {
        ...options,
        scale: blast === 'rocket' || blast === 'grenade' || blast === 'sam' ? effScale * 0.70 : effScale,
        isArtillery: blast === 'shell',
        variant: blast,
    });
}

const ARMOR_BLOCK_FALLBACK = Object.freeze({ count: 4, size: 0.008, speed: 1.05, lift: 0.26, spread: 0.90, sparks: 7, color: 0xffdf9a });
const ARMOR_RICOCHET_FALLBACK = Object.freeze({ count: 6, size: 0.011, speed: 1.75, lift: 0.34, spread: 0.56, sparks: 15, color: 0xfff0b3 });

export function spawnProjectileImpactEffects({ impactKind, projectileKind, surface = S.UNSPECIFIED, material = M.UNSPECIFIED,
    isEnergy, visualProfile, weaponStyle, wx, wz, groundY, contactY, yaw = 0, pitch = 0, normalYaw, worldRad,
    models, volumetricVfx: volume, gpuParticles, playSound, random, vfxQuality, reducedMotion, combatVfxBudget }) {
    const armorBlock = impactKind === I.ARMOR_BLOCK;
    const armorRicochet = impactKind === I.ARMOR_RICOCHET;
    const profile = ENVIRONMENT_IMPACT_PROFILES[impactKind]
        ?? PROJECTILE_IMPACT_PROFILES[projectileKind]
        ?? (armorRicochet ? ARMOR_RICOCHET_FALLBACK : (armorBlock ? ARMOR_BLOCK_FALLBACK : null));
    if (!profile) return false;
    const impStyle = visualProfile?.impact;
    const terrain = surface === S.TERRAIN || surface === S.UNSPECIFIED;
    const air = surface === S.AIR;
    const water = surface === S.WATER;
    const isBoulder = projectileKind === P.BOULDER;
    const collapse = impactKind === I.STRUCTURE_COLLAPSE;
    const shield = impactKind === I.SHIELD_BLOCK;
    const energy = Boolean(isEnergy || visualProfile?.isEnergy || projectileKind === P.ENERGY_BEAM || projectileKind === P.AA_LASER);
    const blast = (armorBlock || armorRicochet || shield)
        ? undefined
        : (weaponStyle === W.AT_GRENADE_INDUSTRIAL ? 'grenade' : profile.blast);
    const baseScale = Math.max(0.55, Math.min(1.6, worldRad / 0.48));
    const scale = profile.shaft ? 1 : baseScale;
    const variation = random ? 0.88 + random() * 0.24 : 1;
    const blastScale = scale * variation * (weaponStyle === W.SILO_BALLISTIC_MISSILE ? 1.45 : impStyle?.volumeScale ?? 1);
    const color = armorRicochet
        ? (energy ? 0x95f5ff : 0xfff0b3)
        : (impStyle?.colorHex ?? (energy ? 0x67e8f9 : profile.color));
    const at = { x: wx, y: terrain || water || collapse ? groundY : contactY, z: wz, yaw, floor: groundY, random };
    const materialKind = (armorBlock || armorRicochet) ? M.METAL : surfaceMaterial(surface, material);
    const mat = MATERIAL_PROFILES[materialKind];

    playSound?.({
        kind: water
            ? 'water'
            : (armorRicochet
                ? 'ricochet'
                : (armorBlock
                    ? 'armorBlock'
                    : (shield
                        ? 'shieldBlock'
                        : (blast || (collapse ? 'collapse' : isBoulder ? 'stone' : impactKind === I.CARGO_LANDING ? 'cargo' : mat.mesh))))),
        power: blast ? blastScale : (armorRicochet ? Math.max(0.95, scale) : (shield ? Math.max(0.65, scale) : (collapse || isBoulder ? scale : profile.size / 0.014))),
        x: wx, y: at.y, z: wz,
    });

    const budget = resolveCombatVfxBudget({ combatVfxBudget, vfxQuality, reducedMotion });
    if (!budget.enabled) return false;

    // The contact fragments stay on the actor; the authored ground wave is
    // the existing pooled dust skirt, not a second explosion or overlay.
    const actorWave = !armorBlock && !armorRicochet && !shield && budget.allowContactClouds && !budget.reducedMotion
        && (surface === S.VEHICLE || surface === S.UNIT);
    if (water) {
        spawnWaterImpact({
            models, volume, at: { ...at, y: at.y + 0.003 }, profile,
            scale: blast ? blastScale : scale, blast, energy, isBoulder, budget,
        });
        return true;
    }

    const reboundYaw = (mat.hard || shield) && !terrain ? reflectedYaw(yaw, normalYaw) : yaw;
    const scatter = { ...at, y: at.y + 0.008, yaw: reboundYaw };
    if (profile.shaft && budget.allowShaftEmbeds) {
        const shaft = visualProfile?.meshKind === 'crossbow_bolt' ? 'crossbow_bolt' : profile.shaft;
        const embeds = mat.embeds && !shield && (terrain || surface === S.STRUCTURE);
        if (embeds || mat.hard || shield) {
            models.spawn(shaft, {
                ...at,
                y: embeds ? at.y : at.y + 0.002,
                yaw: embeds ? yaw : reboundYaw,
                pitch,
                speed: embeds ? 0 : profile.speed * 0.64 * budget.speedScale,
                lift: embeds ? 0 : 0.15 * budget.speedScale,
                size: 1,
                life: (embeds ? (shaft === 'javelin' ? 2.1 : 1.55) : 0.56) * budget.lifeScale,
                bounce: 0.14,
                color: visualProfile?.coreColorHex ?? 0xffffff,
            });
        }
    }

    if (isBoulder && (terrain || surface === S.STRUCTURE)) {
        if (terrain && materialKind !== M.MUD && materialKind !== M.SAND) {
            models.spawn('crack', {
                ...at,
                y: groundY + 0.006,
                size: scale * 0.18,
                life: 1.8 * budget.lifeScale,
                color: 0x4f4638,
            });
        }
        const rockCount = budgetCount(8, budget.countScale, budget.maxModelsPerEvent, 2);
        if (rockCount > 0) {
            models.spawn('rock', {
                ...scatter,
                count: rockCount,
                size: profile.size * scale,
                speed: profile.speed * scale * budget.speedScale,
                lift: profile.lift * scale * budget.speedScale,
                life: 1.18 * budget.lifeScale,
                spread: profile.spread,
                bounce: 0.27,
                rigid: budget.allowRigidDebris,
                color: 0x91877a,
            });
        }
        if (budget.allowContactClouds) {
            volume?.spawnBoulderImpact?.(wx, at.y, wz, {
                scale: scale * 0.64 * budget.explosionScale,
                yaw,
                groundContact: terrain,
                style: mat.cloud ?? CLOUD.STONE,
                random,
            });
        }
    }

    if (isBoulder && actorWave) {
        volume?.spawnBoulderImpact?.(wx, groundY, wz, { scale: scale * 0.64 * budget.explosionScale,
            yaw, groundContact: true, style: CLOUD.SOIL, random });
    }

    if (shield) {
        const shieldYaw = Number.isFinite(normalYaw) ? normalYaw : reboundYaw;
        volume?.spawnShieldBashVfx?.(wx, groundY, wz, {
            yaw: shieldYaw,
            isBlock: true,
            scale: Math.max(0.24, Math.min(0.46, scale * 0.42)),
        });
    }

    const airburst = air && blast;
    const bodyHit = materialKind === M.FLESH;
    const size = profile.size * scale * (bodyHit ? 0.63 : 1);
    const lift = profile.lift * scale * (materialKind === M.MUD ? 0.55 : 1) * budget.speedScale;
    const rawPrimaryCount = bodyHit ? Math.min(4, profile.count) : Math.max(1, Math.round(profile.count * (blast ? variation : 1)));
    const primaryCount = budgetCount(rawPrimaryCount, budget.countScale, budget.maxModelsPerEvent, 1);
    if (primaryCount > 0) {
        models.spawn(airburst || energy ? 'metal' : mat.mesh, {
            ...scatter,
            count: primaryCount,
            size,
            speed: profile.speed * scale * (bodyHit ? 0.54 : 1) * budget.speedScale,
            lift,
            life: (bodyHit ? 0.30 : (blast || collapse ? 0.95 : 0.48)) * budget.lifeScale,
            spread: profile.spread,
            bounce: mat.bounce,
            color: airburst ? 0x8b8a84 : mat.color,
        });
    }

    if (mat.cloud && !isBoulder && budget.allowContactClouds) {
        const cloudSize = (collapse ? 0.63 : (blast ? 0.44 : Math.max(0.020, size * 8.2))) * scale;
        volume?.spawnContactCloud?.(wx, at.y, wz, {
            style: mat.cloud,
            yaw: reboundYaw,
            size: cloudSize,
            count: collapse ? 5 : (blast ? 3 : 1),
            lift: blast === 'mine' ? 0.54 : cloudSize * 0.36,
            drift: cloudSize * 0.65,
            life: (collapse ? 1.15 : (blast ? 0.78 : 0.32)) * budget.lifeScale,
            random,
        });
    }

    const rawSparks = armorRicochet
        ? Math.max(14, profile.sparks, impStyle?.sparks ?? 0)
        : (armorBlock
            ? Math.max(5, Math.round(Math.max(profile.sparks, impStyle?.sparks ?? 0) * 1.15))
            : (shield
                ? Math.max(3, profile.sparks, impStyle?.sparks ?? 0)
                : (energy || mat.hard ? Math.max(profile.sparks, impStyle?.sparks ?? 0) : (blast ? profile.sparks : 0))));
    const baseSparkCount = profile.shaft && !armorBlock && !shield ? Math.min(rawSparks, 2) : rawSparks;
    const minSparks = armorRicochet ? 3 : (armorBlock || shield ? 2 : 1);
    const sparks = budgetCount(baseSparkCount, budget.sparkScale, budget.maxSparksPerEvent, minSparks);
    if (sparks > 0) {
        const sparkSpeed = (armorRicochet ? profile.speed * 1.68 * scale : profile.speed * 1.35 * scale) * budget.speedScale;
        const sparkSpread = armorRicochet ? Math.min(profile.spread, 0.54) : (armorBlock || shield ? Math.min(profile.spread, 0.85) : profile.spread);
        models.spawn('sliver', {
            ...scatter,
            count: sparks,
            size: size * (armorRicochet ? 0.88 : 0.75),
            speed: sparkSpeed,
            lift: lift * (armorRicochet ? 0.82 : 0.72),
            life: (blast ? 0.32 : (armorRicochet ? 0.24 : 0.16)) * budget.lifeScale,
            spread: sparkSpread,
            color,
        });
    }

    if (blast) spawnBlast(volume, blast, actorWave ? { ...at, y: groundY } : at, blastScale, energy, terrain || actorWave, air, budget);
    if (terrain && blast && !energy && budget.allowScorchDecals) {
        const scorch = (blast === 'missile' || blast === 'shell' ? 0.34 : 0.16) * blastScale;
        gpuParticles?.spawnScorchDecal?.(wx, groundY, wz, scorch, 13 + variation * 6);
    }
    if (energy && !blast && budget.allowLightning) {
        volume?.spawnLightningBurst?.(wx, at.y, wz, {
            count: Math.max(2, impStyle?.lightningCount ?? 0),
            radius: 0.18 * scale,
        });
    }
    if (budget.allowFlashLights && (blast || armorRicochet || (energy && !profile.shaft) || (mat.hard && projectileKind === P.TANK_AP))) {
        gpuParticles?.pushFlashLight?.(
            wx,
            at.y + 0.05,
            wz,
            color,
            blast ? 4.5 * scale : (armorRicochet ? 2.1 * scale : 1.45),
            blast ? 4.5 * scale : 3.2,
            blast ? 0.12 : 0.08,
        );
    }
    return true;
}
