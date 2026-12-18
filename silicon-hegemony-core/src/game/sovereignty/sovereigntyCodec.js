/**
 * @file sovereigntyCodec.js
 * @description 上层主权场 15x10 分块 RLE 编解码、调色板槽位映射与不可变写回（支持 WeakMap 解码缓存）。
 */

import {
    SOVEREIGNTY_CHUNKS_X,
    SOVEREIGNTY_CHUNK_H,
    SOVEREIGNTY_CHUNK_W,
    SOVEREIGNTY_H,
    SOVEREIGNTY_MOUNTAIN_SLOT,
    SOVEREIGNTY_NEUTRAL_SLOT,
    SOVEREIGNTY_SEA_SLOT,
    SOVEREIGNTY_TOTAL_CHUNKS,
    SOVEREIGNTY_W,
    getBaseMapRaster,
    planeToGrid,
} from './sovereigntyRaster.js';

const decodedGridCache = new WeakMap();
const paletteSlotMapCache = new WeakMap();
const _rlePartsScratch = [];

function getPaletteSlotMap(palette) {
    let map = paletteSlotMapCache.get(palette);
    if (map && map.size === Math.max(0, palette.length - 1)) {
        return map;
    }
    map = new Map();
    for (let i = 1; i < palette.length; i += 1) {
        if (palette[i]) map.set(palette[i], i);
    }
    paletteSlotMapCache.set(palette, map);
    return map;
}

export function encodeChunkRle(ownerGrid, chunkIdx, width = SOVEREIGNTY_W) {
    const cx = chunkIdx % SOVEREIGNTY_CHUNKS_X;
    const cy = (chunkIdx - cx) / SOVEREIGNTY_CHUNKS_X;
    const x0 = cx * SOVEREIGNTY_CHUNK_W;
    const y0 = cy * SOVEREIGNTY_CHUNK_H;

    _rlePartsScratch.length = 0;
    let runVal = -1;
    let runLen = 0;

    for (let ly = 0; ly < SOVEREIGNTY_CHUNK_H; ly += 1) {
        const rowOff = (y0 + ly) * width + x0;
        for (let lx = 0; lx < SOVEREIGNTY_CHUNK_W; lx += 1) {
            const v = ownerGrid[rowOff + lx];
            if (v === runVal) {
                runLen += 1;
            } else {
                if (runLen > 0) {
                    _rlePartsScratch.push(`${runVal}:${runLen}`);
                }
                runVal = v;
                runLen = 1;
            }
        }
    }
    if (runLen > 0) {
        _rlePartsScratch.push(`${runVal}:${runLen}`);
    }
    return _rlePartsScratch.join(',');
}

export function decodeChunkRleInto(rleString, ownerGrid, chunkIdx, width = SOVEREIGNTY_W) {
    const cx = chunkIdx % SOVEREIGNTY_CHUNKS_X;
    const cy = (chunkIdx - cx) / SOVEREIGNTY_CHUNKS_X;
    const x0 = cx * SOVEREIGNTY_CHUNK_W;
    const y0 = cy * SOVEREIGNTY_CHUNK_H;
    const total = SOVEREIGNTY_CHUNK_W * SOVEREIGNTY_CHUNK_H;

    if (typeof rleString !== 'string' || rleString.length === 0) {
        for (let ly = 0; ly < SOVEREIGNTY_CHUNK_H; ly += 1) {
            const rowOff = (y0 + ly) * width + x0;
            ownerGrid.fill(SOVEREIGNTY_SEA_SLOT, rowOff, rowOff + SOVEREIGNTY_CHUNK_W);
        }
        return;
    }

    let cursor = 0;
    let pos = 0;
    const len = rleString.length;
    while (pos < len && cursor < total) {
        // 零子串切片 charCodeAt 快速整数解析
        let val = 0;
        let sawVal = false;
        while (pos < len) {
            const c = rleString.charCodeAt(pos);
            if (c === 58) { pos += 1; break; } // ':'
            if (c >= 48 && c <= 57) {
                val = val * 10 + (c - 48);
                sawVal = true;
            }
            pos += 1;
        }
        if (!sawVal) break;
        val &= 255;

        let count = 0;
        while (pos < len) {
            const c = rleString.charCodeAt(pos);
            if (c === 44) { pos += 1; break; } // ','
            if (c >= 48 && c <= 57) {
                count = count * 10 + (c - 48);
            }
            pos += 1;
        }

        const end = cursor + count < total ? cursor + count : total;
        let k = cursor;
        while (k < end) {
            const ly = (k / SOVEREIGNTY_CHUNK_W) | 0;
            const lx = k - ly * SOVEREIGNTY_CHUNK_W;
            const remRow = SOVEREIGNTY_CHUNK_W - lx;
            const seg = (end - k) < remRow ? (end - k) : remRow;
            const rowOff = (y0 + ly) * width + x0 + lx;
            ownerGrid.fill(val, rowOff, rowOff + seg);
            k += seg;
        }
        cursor = end;
    }
}

export function decodeOwnerGrid(sovereigntyField) {
    if (!sovereigntyField?.chunks) {
        return null;
    }
    const cached = decodedGridCache.get(sovereigntyField.chunks);
    if (cached && cached.revision === sovereigntyField.revision) {
        return cached.grid;
    }

    const W = sovereigntyField.width || SOVEREIGNTY_W;
    const H = sovereigntyField.height || SOVEREIGNTY_H;
    const grid = new Uint8Array(W * H);
    grid.fill(SOVEREIGNTY_SEA_SLOT);
    const chunks = sovereigntyField.chunks;
    for (let c = 0; c < SOVEREIGNTY_TOTAL_CHUNKS; c += 1) {
        const rle = chunks[c];
        if (rle !== undefined) {
            decodeChunkRleInto(rle, grid, c, W);
        }
    }
    decodedGridCache.set(sovereigntyField.chunks, {
        revision: sovereigntyField.revision ?? 0,
        grid,
    });
    return grid;
}

export function buildFactionPalette(factions = {}) {
    const ids = Object.keys(factions || {}).sort();
    return ['', ...ids];
}

export function getSlotForFaction(sovereigntyField, factionId) {
    const palette = sovereigntyField?.palette;
    if (!factionId || !Array.isArray(palette)) return SOVEREIGNTY_NEUTRAL_SLOT;
    const map = getPaletteSlotMap(palette);
    return map.get(factionId) ?? SOVEREIGNTY_NEUTRAL_SLOT;
}

export function getFactionForSlot(sovereigntyField, slot) {
    if (!slot || slot === SOVEREIGNTY_SEA_SLOT || slot === SOVEREIGNTY_MOUNTAIN_SLOT || !Array.isArray(sovereigntyField?.palette)) return null;
    return sovereigntyField.palette[slot] || null;
}

export function cloneSovereigntyFieldForMutation(field) {
    if (!field?.chunks) return null;
    const nextChunks = { ...field.chunks };
    const prevCached = decodedGridCache.get(field.chunks);
    if (prevCached && prevCached.revision === field.revision && prevCached.grid) {
        decodedGridCache.set(nextChunks, {
            revision: field.revision ?? 0,
            grid: new Uint8Array(prevCached.grid),
        });
    }
    return {
        ...field,
        palette: Array.isArray(field.palette) ? [...field.palette] : [''],
        chunks: nextChunks,
        activeFrontCells: Array.isArray(field.activeFrontCells) ? field.activeFrontCells.slice() : [],
    };
}

/**
 * 基于 campaignMap 与初始 territories 分配，构建初始上层自由主权场（150 个紧凑 RLE 分块）。
 */
export function createInitialSovereigntyField(campaignMap, territories = {}, factions = {}, options = {}) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster) {
        return null;
    }
    const palette = buildFactionPalette(factions);
    const slotByFactionId = new Map();
    for (let i = 1; i < palette.length; i += 1) {
        slotByFactionId.set(palette[i], i);
    }

    const W = raster.width;
    const H = raster.height;
    const total = W * H;
    const ownerGrid = new Uint8Array(total);
    ownerGrid.fill(SOVEREIGNTY_SEA_SLOT);

    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const organicNoise = raster.organicNoise;

    if (options.organicStartDisks) {
        // 动态像素沙盒模式：全陆地默认中立荒野，山脉设为不可占领障碍槽位，
        // 仅围绕各势力已建主城/首都以自然有机水系半径展开初始实控领土（零六角格硬边界！）
        for (let i = 0; i < total; i += 1) {
            if (regionGrid[i] >= 0) {
                ownerGrid[i] = mountainMask?.[i] ? SOVEREIGNTY_MOUNTAIN_SLOT : SOVEREIGNTY_NEUTRAL_SLOT;
            }
        }

        const seeds = [];
        for (let rIdx = 0; rIdx < raster.regionIds.length; rIdx += 1) {
            const tid = raster.regionIds[rIdx];
            const t = territories?.[tid];
            const reg = campaignMap.regionsById?.[tid];
            if (!t?.owner || !reg) continue;
            const slot = slotByFactionId.get(t.owner);
            if (!slot) continue;
            const [cx, cy] = planeToGrid(reg.planeX, reg.planeY, W, H);
            seeds.push({
                cx,
                cy,
                slot,
                radius: t.is_capital ? 14.5 : 10.5,
            });
        }

        // 多源有机扩展：离己方主城更近（带有机噪声扰动）的陆地归属对应势力，遇山脉/海洋止步
        const bestScore = new Float32Array(total);
        bestScore.fill(-1);
        for (let s = 0; s < seeds.length; s += 1) {
            const seed = seeds[s];
            const rCeil = Math.ceil(seed.radius + 4);
            const x0 = Math.max(0, seed.cx - rCeil);
            const x1 = Math.min(W - 1, seed.cx + rCeil);
            const y0 = Math.max(0, seed.cy - rCeil);
            const y1 = Math.min(H - 1, seed.cy + rCeil);
            for (let gy = y0; gy <= y1; gy += 1) {
                const row = gy * W;
                const dy = gy - seed.cy;
                for (let gx = x0; gx <= x1; gx += 1) {
                    const idx = row + gx;
                    if (regionGrid[idx] < 0 || mountainMask?.[idx]) continue;
                    const d = Math.hypot(gx - seed.cx, dy);
                    const effRad = seed.radius * (0.82 + (organicNoise?.[idx] ?? 0.5) * 0.36);
                    if (d > effRad) continue;
                    const score = (effRad - d) / effRad;
                    if (score > bestScore[idx]) {
                        bestScore[idx] = score;
                        ownerGrid[idx] = seed.slot;
                    }
                }
            }
        }
    } else {
        const regionSlotByIdx = new Uint8Array(raster.regionIds.length);
        for (let rIdx = 0; rIdx < raster.regionIds.length; rIdx += 1) {
            const tid = raster.regionIds[rIdx];
            const ownerId = territories?.[tid]?.owner ?? null;
            regionSlotByIdx[rIdx] = ownerId ? (slotByFactionId.get(ownerId) ?? SOVEREIGNTY_NEUTRAL_SLOT) : SOVEREIGNTY_NEUTRAL_SLOT;
        }

        for (let i = 0; i < total; i += 1) {
            const rIdx = regionGrid[i];
            if (rIdx >= 0) {
                ownerGrid[i] = mountainMask?.[i] ? SOVEREIGNTY_MOUNTAIN_SLOT : regionSlotByIdx[rIdx];
            }
        }
    }

    const chunks = {};
    for (let c = 0; c < SOVEREIGNTY_TOTAL_CHUNKS; c += 1) {
        chunks[c] = encodeChunkRle(ownerGrid, c, W);
    }

    const field = {
        version: 1,
        width: W,
        height: H,
        chunkW: SOVEREIGNTY_CHUNK_W,
        chunkH: SOVEREIGNTY_CHUNK_H,
        palette,
        chunks,
        revision: 1,
        activeFrontCells: [],
    };
    decodedGridCache.set(chunks, { revision: 1, grid: ownerGrid });
    return field;
}

export function ensureSovereigntyField(state) {
    if (!state?.campaignMap) return null;
    if (state.sovereigntyField?.chunks && Array.isArray(state.sovereigntyField?.palette)) {
        const palette = state.sovereigntyField.palette;
        const factions = state.factions;
        if (factions) {
            const slotMap = getPaletteSlotMap(palette);
            let missing = null;
            for (const fid in factions) {
                if (!Object.hasOwn(factions, fid)) continue;
                if (!slotMap.has(fid)) {
                    if (!missing) missing = [];
                    missing.push(fid);
                }
            }
            if (missing && !Object.isFrozen(state)) {
                missing.sort();
                state.sovereigntyField = {
                    ...state.sovereigntyField,
                    palette: [...palette, ...missing],
                };
            }
        }
        return state.sovereigntyField;
    }
    const created = createInitialSovereigntyField(state.campaignMap, state.territories, state.factions);
    if (created && !Object.isFrozen(state)) {
        state.sovereigntyField = created;
    }
    return created;
}

/**
 * 批量写回被改动网格，仅重编脏分块并原子递增 revision。
 */
export function commitOwnerGridEdits(state, nextOwnerGrid, dirtyChunkSet, activeFrontCells = null) {
    const field = state?.sovereigntyField;
    if (!field || !nextOwnerGrid) return false;
    if ((!dirtyChunkSet || dirtyChunkSet.size === 0) && activeFrontCells === null) {
        return false;
    }

    const nextChunks = { ...field.chunks };
    if (dirtyChunkSet) {
        dirtyChunkSet.forEach((chunkIdx) => {
            nextChunks[chunkIdx] = encodeChunkRle(nextOwnerGrid, chunkIdx, field.width);
        });
    }
    const nextRevision = (field.revision ?? 0) + (dirtyChunkSet && dirtyChunkSet.size > 0 ? 1 : 0);
    const nextField = {
        ...field,
        chunks: nextChunks,
        revision: nextRevision,
        activeFrontCells: activeFrontCells !== null ? activeFrontCells : (field.activeFrontCells || []),
    };
    state.sovereigntyField = nextField;
    decodedGridCache.set(nextChunks, { revision: nextRevision, grid: nextOwnerGrid });
    return true;
}
