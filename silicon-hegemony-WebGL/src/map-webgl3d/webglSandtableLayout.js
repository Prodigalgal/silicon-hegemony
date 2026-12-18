/**
 * @file webglSandtableLayout.js
 * @description 3D WebGL 兵棋沙盘坐标系与地貌海拔布局工具：将归一化战役平面 [0..1] 映射到桌面三维空间。
 */

import { SANDTABLE_WORLD_W, SANDTABLE_WORLD_H } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';

export const SANDTABLE_WIDTH = SANDTABLE_WORLD_W;
export const SANDTABLE_DEPTH = SANDTABLE_WORLD_H;
export const SEA_LEVEL_Y = 0.08;
export const LAND_SEAM_BASE_Y = 0.64;

const TERRAIN_BASE_ELEVATION = Object.freeze({
    SWAMP: 0.44,
    DESERT: 0.60,
    PLAINS: 0.68,
    FOREST: 0.84,
    URBAN: 0.90,
    MOUNTAINS: 1.72,
    MOUNTAIN: 1.72,
});

function deterministicHash01(text = '') {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return ((hash >>> 0) % 1000) / 1000;
}

export function getTerrainElevation(region = {}, { isDenseWorld = false } = {}) {
    const key = String(region?.terrain || 'PLAINS').toUpperCase();
    const base = TERRAIN_BASE_ELEVATION[key] ?? TERRAIN_BASE_ELEVATION.PLAINS;
    const jitter = deterministicHash01(region?.id || '') * 0.08;
    const hubLift = (region?.hubTier || 1) >= 3 ? 0.10 : 0;
    const scale = isDenseWorld ? 0.68 : 1.05;
    return Number((SEA_LEVEL_Y + (base + jitter + hubLift - SEA_LEVEL_Y) * scale).toFixed(3));
}

export function planeXToWorldX(planeX) {
    return (planeX - 0.5) * SANDTABLE_WIDTH;
}

export function planeYToWorldZ(planeY) {
    return (planeY - 0.5) * SANDTABLE_DEPTH;
}

export function planeToWorld(planeX, planeY, y = 0) {
    return [
        (planeX - 0.5) * SANDTABLE_WIDTH,
        y,
        (planeY - 0.5) * SANDTABLE_DEPTH,
    ];
}

export function commitInstancedRange(mesh, count, hasColor = true) {
    if (!mesh) return;
    mesh.count = count;
    mesh.visible = count > 0;
    if (count > 0) {
        const im = mesh.instanceMatrix;
        if (im) {
            if (typeof im.clearUpdateRanges === 'function') {
                im.clearUpdateRanges();
                im.addUpdateRange(0, count * 16);
            }
            im.needsUpdate = true;
        }
        if (hasColor && mesh.instanceColor) {
            const ic = mesh.instanceColor;
            if (typeof ic.clearUpdateRanges === 'function') {
                ic.clearUpdateRanges();
                ic.addUpdateRange(0, count * 3);
            }
            ic.needsUpdate = true;
        }
    }
}

export function worldToPlane(wx, wz) {
    return [
        wx / SANDTABLE_WIDTH + 0.5,
        wz / SANDTABLE_DEPTH + 0.5,
    ];
}

export function nextPowerOfTwo(n) {
    let p = 1;
    while (p < n) p *= 2;
    return p;
}

const HEX_RGB_CACHE = new Map();

export function parseHexRgb255(hex = '#64748b') {
    if (Array.isArray(hex) && hex.length >= 3) {
        return hex;
    }
    const key = typeof hex === 'string' ? hex : String(hex || '');
    const cached = HEX_RGB_CACHE.get(key);
    if (cached) {
        return cached;
    }
    const clean = key.replace('#', '').trim();
    const full = clean.length === 3
        ? clean.split('').map((c) => c + c).join('')
        : clean.padEnd(6, '0').slice(0, 6);
    const num = Number.parseInt(full, 16);
    const rgb = Number.isFinite(num)
        ? [(num >> 16) & 255, (num >> 8) & 255, num & 255]
        : [100, 116, 139];
    if (HEX_RGB_CACHE.size < 512) {
        HEX_RGB_CACHE.set(key, rgb);
    }
    return rgb;
}
