/**
 * @file campaignMapPrng.js
 * @description 确定性种子伪随机数与 2D 分形噪声工具，保证相同种子生成完全一致的战役素板版图。
 */

export function normalizeCampaignSeed(seed) {
    if (typeof seed === 'number' && Number.isFinite(seed)) {
        return String(Math.abs(Math.floor(seed)));
    }
    const text = String(seed ?? '').trim();
    return text || 'SH-1948-ALPHA';
}

export function hashSeedToUint32(seed) {
    const normalized = normalizeCampaignSeed(seed);
    let hash = 2166136261;
    for (let i = 0; i < normalized.length; i += 1) {
        hash ^= normalized.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

export function createSeededRng(seed) {
    let state = hashSeedToUint32(seed) || 0x9e3779b9;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function generateRandomSeedCode() {
    const prefixes = ['OP', '战役', 'IRON', 'DRAGON', 'VANGUARD', 'SH'];
    const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
    const num = Math.floor(1000 + Math.random() * 9000);
    const suffix = String.fromCharCode(65 + Math.floor(Math.random() * 26))
        + String.fromCharCode(65 + Math.floor(Math.random() * 26));
    return `${prefix}-${num}-${suffix}`;
}

export function seededRange(rng, min, max) {
    return min + rng() * (max - min);
}

export function seededInt(rng, minInclusive, maxInclusive) {
    return Math.floor(seededRange(rng, minInclusive, maxInclusive + 0.999999));
}

export function seededShuffle(items, rng) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
    }
    return copy;
}

function hashGrid2D(ix, iy, seedInt) {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seedInt, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t) {
    return t * t * (3 - 2 * t);
}

export function valueNoise2D(x, y, seedInt) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = smoothstep(x - ix);
    const fy = smoothstep(y - iy);
    const v00 = hashGrid2D(ix, iy, seedInt);
    const v10 = hashGrid2D(ix + 1, iy, seedInt);
    const v01 = hashGrid2D(ix, iy + 1, seedInt);
    const v11 = hashGrid2D(ix + 1, iy + 1, seedInt);
    const nx0 = v00 + fx * (v10 - v00);
    const nx1 = v01 + fx * (v11 - v01);
    return nx0 + fy * (nx1 - nx0);
}

export function fbm2D(x, y, seedInt, octaves = 3) {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i += 1) {
        sum += amp * valueNoise2D(x * freq, y * freq, seedInt + i * 97);
        norm += amp;
        amp *= 0.5;
        freq *= 2.03;
    }
    return norm > 0 ? sum / norm : 0;
}
