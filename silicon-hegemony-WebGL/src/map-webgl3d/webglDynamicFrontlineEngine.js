/**
 * @file webglDynamicFrontlineEngine.js
 * @description 路线 1 连续动态疆域与推进战线引擎（视觉层与逻辑层解耦）：
 *              1. 统一消费微地块战斗 (`tacticalTiles.combatByTileId`) 与宏观进攻 (`sandbox.occupation.byTerritoryId`)，
 *                 彻底杜绝传统 `ASSAULT_TERRITORY` 战线隐身；
 *              2. 在 320x200 连续陆地场上实时合成“平滑有机主权场 + 格内连续推进波前 (0%->100%) + 多向夹击挤压”，
 *                 输出 2x 超采样 (640x400) `uSovereigntyTex` 供地形着色器像素级精准染色与推进斜纹渲染；
 *              3. 通过 Marching Squares + Chaikin 平滑抽取流畅的 Steel Division 2 / Eastory 发光双轨动态战线曲线，
 *                 与静态和平国界/战时对峙线无缝衔接，零六角锯齿阶梯感。
 */

import * as THREE from 'three';
import { LAND_SEAM_BASE_Y, parseHexRgb255 } from './webglSandtableLayout.js';
import { areFactionsAllied, isAtWar } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { extractZeroSegmentsFromGrid, smoothPolylineChaikin, stitchDirectedSegments } from './webglFrontlineContours.js';
import { collectUnifiedTileCombats, rasterizeBaseLandmask } from './frontlines/tacticalTileFronts.js';

const FIELD_W = 320;

const FIELD_H = 200;

const SEA_SLOT = 255;

function resolveWarSignature(diplomacy, diplomaticTies, coalitionTarget) {
    const parts = [];
    const rels = diplomacy?.relations;
    if (rels && typeof rels === 'object') {
        Object.keys(rels).sort().forEach((k) => {
            const st = String(rels[k]?.state || rels[k]?.status || rels[k] || '').toLowerCase();
            if (st === 'war') parts.push(`w:${k}`);
        });
    }
    if (diplomaticTies && typeof diplomaticTies === 'object') {
        Object.keys(diplomaticTies).sort().forEach((fid) => {
            const row = diplomaticTies[fid];
            if (!row) return;
            Object.keys(row).sort().forEach((pid) => {
                if (fid < pid && row[pid]?.type === 'MILITARY_ALLIANCE') {
                    parts.push(`a:${fid}:${pid}`);
                }
            });
        });
    }
    if (coalitionTarget) parts.push(`c:${coalitionTarget}`);
    return parts.join(',');
}

export class WebglDynamicFrontlineEngine {
    constructor(campaignMap, tileElevById = {}, sampleBorderElevFn = null) {
        this.campaignMap = campaignMap;
        this.tileElevById = tileElevById || {};
        this.sampleBorderElevFn = typeof sampleBorderElevFn === 'function' ? sampleBorderElevFn : null;

        this.width = FIELD_W;
        this.height = FIELD_H;
        this.regionIds = Array.isArray(campaignMap?.tileIds) && campaignMap.tileIds.length > 0
            ? campaignMap.tileIds
            : Object.keys(campaignMap?.tilesById || {});
        this.tileIndexById = new Map(this.regionIds.map((id, idx) => [id, idx]));

        const totalCells = FIELD_W * FIELD_H;
        this.regionGrid = new Int16Array(totalCells);
        this.regionGrid.fill(-1);
        this.noiseGrid = new Float32Array(totalCells);

        // 2x 超采样平滑连续疆域纹理 (640x400 RGBA8)
        this.texW = FIELD_W * 2;
        this.texH = FIELD_H * 2;
        this.texData = new Uint8Array(this.texW * this.texH * 4);
        this.texture = new THREE.DataTexture(
            this.texData,
            this.texW,
            this.texH,
            THREE.RGBAFormat,
            THREE.UnsignedByteType,
        );
        this.texture.minFilter = THREE.LinearFilter;
        this.texture.magFilter = THREE.LinearFilter;
        this.texture.wrapS = THREE.ClampToEdgeWrapping;
        this.texture.wrapT = THREE.ClampToEdgeWrapping;
        this.texture.generateMipmaps = false;
        this.texture.needsUpdate = true;

        // 复用的每帧工作缓冲，避免 GC 抖动
        this._ownerGrid = new Uint8Array(totalCells);
        this._smoothOwnerGrid = new Uint8Array(totalCells);
        this._hotGrid = new Uint8Array(totalCells);
        this._momentumGrid = new Float32Array(totalCells);
        this._phiA = new Float32Array(totalCells);
        this._phiB = new Float32Array(totalCells);
        this._validMask = new Uint8Array(totalCells);

        this.activeFrontLines = [];
        this.staticHostileLines = [];
        this.activeFrontMetaByTerritoryId = new Map();
        this.revision = 0;
        this._lastSyncSig = '';
        this._lastRebuildSec = -Infinity;

        this._rasterizeBaseLandmask();
    }

    _rasterizeBaseLandmask() {
        return rasterizeBaseLandmask(this);
    }

    getAllFrontlineCurves() {
        return [...this.staticHostileLines, ...this.activeFrontLines];
    }

    _collectUnifiedTileCombats(tacticalTiles, sandbox) {
        return collectUnifiedTileCombats(this, tacticalTiles, sandbox);
    }

    sync({
        tacticalTiles = null,
        factions = {},
        sandbox = {},
        diplomaticTies = null,
        coalitionTarget = null,
        elapsedSec = 0,
    } = {}) {
        const ownerByTileId = tacticalTiles?.ownerByTileId;
        const tilesById = this.campaignMap?.tilesById;
        if (!ownerByTileId || !tilesById) {
            this.activeFrontLines = [];
            this.staticHostileLines = [];
            return false;
        }

        const unifiedCombats = this._collectUnifiedTileCombats(tacticalTiles, sandbox);
        const combatSigParts = [];
        unifiedCombats.forEach((c, tid) => {
            combatSigParts.push(`${tid}:${c.attackerFactionId}:${Math.round(c.progress * 32)}`);
        });
        combatSigParts.sort();

        const warSig = resolveWarSignature(sandbox?.diplomacy, diplomaticTies, coalitionTarget);
        const colorSig = Object.keys(factions || {}).sort().map((id) => `${id}:${factions[id]?.color || ''}`).join(',');
        const ownerRev = tacticalTiles.ownerRevision ?? tacticalTiles.revision ?? 0;
        const sig = `${ownerRev}|${combatSigParts.join(';')}|${warSig}|${colorSig}`;
        if (sig === this._lastSyncSig) return false;
        if (unifiedCombats.size > 0 && Number.isFinite(elapsedSec) && (elapsedSec - this._lastRebuildSec) < 0.05 && this._lastSyncSig !== '') {
            return false;
        }
        this._lastSyncSig = sig;
        this._lastRebuildSec = elapsedSec;

        const W = this.width;
        const H = this.height;
        const palette = [''];
        const slotByFactionId = new Map();
        const getSlot = (fid) => {
            if (!fid) return 0;
            let s = slotByFactionId.get(fid);
            if (!s) {
                s = palette.length;
                palette.push(fid);
                slotByFactionId.set(fid, s);
            }
            return s;
        };

        const tileOwnerSlots = new Uint8Array(this.regionIds.length);
        const tileCombatArr = new Array(this.regionIds.length);
        for (let i = 0; i < this.regionIds.length; i += 1) {
            const tid = this.regionIds[i];
            tileOwnerSlots[i] = getSlot(ownerByTileId[tid] ?? null);
            const c = unifiedCombats.get(tid);
            if (c) {
                const tile = tilesById[tid];
                tileCombatArr[i] = {
                    atkSlot: getSlot(c.attackerFactionId),
                    progress: c.progress,
                    momentum: c.momentum,
                    axes: c.axes,
                    cx: tile?.planeX ?? 0.5,
                    cy: tile?.planeY ?? 0.5,
                    rad: Math.max(0.008, Number(tile?.radius) || 0.02),
                };
            }
        }

        const slotRgb = new Array(palette.length);
        slotRgb[0] = [0, 0, 0];
        for (let s = 1; s < palette.length; s += 1) {
            slotRgb[s] = parseHexRgb255(factions?.[palette[s]]?.color || '#dc2626');
        }

        // 1. 填充连续像素主权网格与格内实时推进波前（多方向夹击取最小有符号推进距离，形成真实合围挤压！）
        const ownerGrid = this._ownerGrid;
        const hotGrid = this._hotGrid;
        const momGrid = this._momentumGrid;
        const rGrid = this.regionGrid;
        const nGrid = this.noiseGrid;

        for (let gy = 0; gy < H; gy += 1) {
            const py = (gy + 0.5) / H;
            const row = gy * W;
            for (let gx = 0; gx < W; gx += 1) {
                const idx = row + gx;
                const tIdx = rGrid[idx];
                if (tIdx < 0) {
                    ownerGrid[idx] = SEA_SLOT;
                    hotGrid[idx] = 0;
                    momGrid[idx] = 0;
                    continue;
                }
                let slot = tileOwnerSlots[tIdx];
                let isHot = 0;
                let mom = 0;
                const combat = tileCombatArr[tIdx];
                if (combat) {
                    const px = (gx + 0.5) / W;
                    const dx = (px - combat.cx) * 1.6;
                    const dy = (py - combat.cy);
                    const rad = combat.rad * 1.22;
                    let bestSigned = 99;
                    for (let a = 0; a < combat.axes.length; a += 1) {
                        const ax = combat.axes[a];
                        const axLen = Math.hypot(ax.dx * 1.6, ax.dy) || 1;
                        const sNorm = (dx * ax.dx * 1.6 + dy * ax.dy) / (axLen * rad);
                        const threshold = -0.92 + 1.84 * combat.progress;
                        const signed = sNorm - threshold + nGrid[idx] * 0.24;
                        if (signed < bestSigned) bestSigned = signed;
                    }
                    if (bestSigned < 0) {
                        slot = combat.atkSlot;
                        isHot = 1;
                        mom = combat.momentum;
                    } else if (bestSigned < 0.35) {
                        // 紧贴推进波前的守方边界带同样标记活跃交火热点，驱动发光双轨丝带
                        isHot = 2;
                        mom = combat.momentum;
                    }
                }
                ownerGrid[idx] = slot;
                hotGrid[idx] = isHot;
                momGrid[idx] = mom;
            }
        }

        // 2. 仅对交火前线区执行轻柔平滑；非交火和平六角格严格保留精准六角边界，杜绝国界切掉六角尖端造成露底！
        const smoothOwner = this._smoothOwnerGrid;
        for (let gy = 0; gy < H; gy += 1) {
            const row = gy * W;
            const y0 = gy > 0 ? gy - 1 : gy;
            const y1 = gy + 1 < H ? gy + 1 : gy;
            for (let gx = 0; gx < W; gx += 1) {
                const idx = row + gx;
                const cur = ownerGrid[idx];
                if (cur === SEA_SLOT || hotGrid[idx] === 0) {
                    smoothOwner[idx] = cur;
                    continue;
                }
                const x0 = gx > 0 ? gx - 1 : gx;
                const x1 = gx + 1 < W ? gx + 1 : gx;
                const nU = ownerGrid[y0 * W + gx];
                const nD = ownerGrid[y1 * W + gx];
                const nL = ownerGrid[row + x0];
                const nR = ownerGrid[row + x1];
                if (nU !== SEA_SLOT && nU !== cur && ((nU === nD && (nU === nL || nU === nR)) || (nU === nL && nU === nR))) {
                    smoothOwner[idx] = nU;
                } else if (nD !== SEA_SLOT && nD !== cur && nD === nL && nD === nR) {
                    smoothOwner[idx] = nD;
                } else {
                    smoothOwner[idx] = cur;
                }
            }
        }

        // 2b. 海岸外扩防漏色缓冲：让紧贴海岸的 2 圈海洋 texel 继承相邻陆地势力，杜绝 LinearFilter 把海面 alpha=0 渗入海岸六角尖端！
        const paddedOwner = new Uint8Array(smoothOwner);
        const paddedHot = new Uint8Array(hotGrid);
        for (let pass = 0; pass < 2; pass += 1) {
            const srcO = pass === 0 ? smoothOwner : new Uint8Array(paddedOwner);
            const srcH = pass === 0 ? hotGrid : new Uint8Array(paddedHot);
            for (let gy = 0; gy < H; gy += 1) {
                const row = gy * W;
                for (let gx = 0; gx < W; gx += 1) {
                    const idx = row + gx;
                    if (srcO[idx] !== SEA_SLOT) continue;
                    let foundSlot = SEA_SLOT;
                    let foundHot = 0;
                    const offsets = [-1, 1, -W, W, -W - 1, -W + 1, W - 1, W + 1];
                    for (let k = 0; k < offsets.length; k += 1) {
                        const ni = idx + offsets[k];
                        if (ni < 0 || ni >= W * H) continue;
                        const nx = ni % W;
                        if (Math.abs(nx - gx) > 1) continue;
                        if (srcO[ni] !== SEA_SLOT) {
                            foundSlot = srcO[ni];
                            foundHot = srcH[ni];
                            if (foundSlot > 0) break;
                        }
                    }
                    if (foundSlot !== SEA_SLOT) {
                        paddedOwner[idx] = foundSlot;
                        paddedHot[idx] = foundHot;
                    }
                }
            }
        }

        // 3. 写入 2x 超采样平滑连续主权纹理 (640x400 RGBA8)
        const td = this.texData;
        const TW = this.texW;
        for (let gy = 0; gy < H; gy += 1) {
            const row = gy * W;
            const gyUp = gy > 0 ? gy - 1 : gy;
            const gyDn = gy + 1 < H ? gy + 1 : gy;
            for (let gx = 0; gx < W; gx += 1) {
                const idx = row + gx;
                const slot = paddedOwner[idx];
                const isLand = slot !== SEA_SLOT;
                const gxLt = gx > 0 ? gx - 1 : gx;
                const gxRt = gx + 1 < W ? gx + 1 : gx;
                const isOccupiedStrip = paddedHot[idx] === 1;

                const quads = [
                    [gxLt, gyUp, 0, 0],
                    [gxRt, gyUp, 1, 0],
                    [gxLt, gyDn, 0, 1],
                    [gxRt, gyDn, 1, 1],
                ];
                for (let q = 0; q < 4; q += 1) {
                    const [nx, ny, ox, oy] = quads[q];
                    let effSlot = isLand ? slot : 0;
                    if (isLand && paddedHot[idx] > 0) {
                        const sH = paddedOwner[gy * W + nx];
                        const sV = paddedOwner[ny * W + gx];
                        const sD = paddedOwner[ny * W + nx];
                        if (sH === sV && sH !== slot && sH !== SEA_SLOT && (sD === sH || sH > 0)) {
                            effSlot = sH;
                        }
                    }
                    const rgb = (effSlot > 0 && effSlot < slotRgb.length) ? slotRgb[effSlot] : [0, 0, 0];
                    // alpha = 178 表示活跃推进斜纹占领区；255 表示稳固和平实控区；0 表示中立无涂色
                    const alphaByte = effSlot > 0 ? (isOccupiedStrip ? 178 : 255) : 0;
                    const p4 = ((gy * 2 + oy) * TW + (gx * 2 + ox)) * 4;
                    td[p4] = rgb[0];
                    td[p4 + 1] = rgb[1];
                    td[p4 + 2] = rgb[2];
                    td[p4 + 3] = alphaByte;
                }
            }
        }
        this.texture.needsUpdate = true;

        // 4. 扫描全部接壤势力对（含势力 vs 中立）并抽取 Marching Squares + Chaikin 有机战线曲线
        const pairBoxes = new Map();
        for (let gy = 0; gy < H; gy += 1) {
            const row = gy * W;
            for (let gx = 0; gx < W; gx += 1) {
                const idx = row + gx;
                const sA = smoothOwner[idx];
                if (sA === SEA_SLOT) continue;
                const registerEdge = (sB, bx, by) => {
                    if (sB === SEA_SLOT || sB === sA || (sA === 0 && sB === 0)) return;
                    const leftSlot = sB === 0 ? sA : (sA === 0 ? sB : Math.min(sA, sB));
                    const rightSlot = (sA === 0 || sB === 0) ? 0 : Math.max(sA, sB);
                    const pKey = `${leftSlot}:${rightSlot}`;
                    let box = pairBoxes.get(pKey);
                    if (!box) {
                        box = { leftSlot, rightSlot, minX: W, minY: H, maxX: -1, maxY: -1, hasActive: false };
                        pairBoxes.set(pKey, box);
                    }
                    const xLo = gx < bx ? gx : bx;
                    const xHi = gx > bx ? gx : bx;
                    const yLo = gy < by ? gy : by;
                    const yHi = gy > by ? gy : by;
                    if (xLo < box.minX) box.minX = xLo;
                    if (xHi > box.maxX) box.maxX = xHi;
                    if (yLo < box.minY) box.minY = yLo;
                    if (yHi > box.maxY) box.maxY = yHi;
                    if (hotGrid[idx] > 0 || hotGrid[by * W + bx] > 0) {
                        box.hasActive = true;
                    }
                };
                if (gx + 1 < W) registerEdge(smoothOwner[idx + 1], gx + 1, gy);
                if (gy + 1 < H) registerEdge(smoothOwner[idx + W], gx, gy + 1);
            }
        }

        const diploState = {
            factions,
            diplomaticTies: diplomaticTies || {},
            coalitionTarget: coalitionTarget || null,
            totalWarSandbox: { diplomacy: sandbox?.diplomacy || null },
        };

        const nextActive = [];
        const nextStatic = [];
        const nextFrontMeta = new Map();
        const macroCurvePtsByKey = new Map();
        const tileCurvePtsByKey = new Map();
        const regionsById = this.campaignMap?.regionsById || {};
        const occByTerritory = sandbox?.occupation?.byTerritoryId || {};
        const phiA = this._phiA;
        const phiB = this._phiB;
        const validMask = this._validMask;

        // 4a. 预分组精确六角格矢量边界：所有非活跃交火的和平国界/停火线/荒野前沿严格沿正六角格边绘制，100% 贴合六角领土且永不飘入海中！
        const staticHexSegsByPair = new Map();
        const tileBorders = Array.isArray(this.campaignMap?.tileBorders) ? this.campaignMap.tileBorders : [];
        for (let i = 0; i < tileBorders.length; i += 1) {
            const b = tileBorders[i];
            if (!b?.a || !b?.b) continue;
            const fA = ownerByTileId[b.leftId] ?? '';
            const fB = ownerByTileId[b.rightId] ?? '';
            if ((!fA && !fB) || fA === fB) continue;
            const sA = getSlot(fA);
            const sB = getSlot(fB);
            const leftSlot = sB === 0 ? sA : (sA === 0 ? sB : Math.min(sA, sB));
            const rightSlot = (sA === 0 || sB === 0) ? 0 : Math.max(sA, sB);
            const pKey = `${leftSlot}:${rightSlot}`;
            const box = pairBoxes.get(pKey);
            if (box?.hasActive) continue;
            if (!box) {
                pairBoxes.set(pKey, { leftSlot, rightSlot, minX: 0, minY: 0, maxX: 1, maxY: 1, hasActive: false });
            }
            const tL = tilesById[b.leftId];
            const tR = tilesById[b.rightId];
            if (!tL || !tR) continue;
            let ax = b.a[0];
            let ay = b.a[1];
            let bx = b.b[0];
            let by = b.b[1];
            // 确保向量 (a -> b) 左侧为 leftId、右侧为 rightId
            const crossRight = (tR.planeX - tL.planeX) * (by - ay) - (tR.planeY - tL.planeY) * (bx - ax);
            if (crossRight < 0) {
                const tx = ax; ax = bx; bx = tx;
                const ty = ay; ay = by; by = ty;
            }
            const needSwap = sA !== leftSlot;
            const seg = needSwap ? { ax: bx, ay: by, bx: ax, by: ay } : { ax, ay, bx, by };
            let list = staticHexSegsByPair.get(pKey);
            if (!list) {
                list = [];
                staticHexSegsByPair.set(pKey, list);
            }
            const eL = this.tileElevById[b.leftId] ?? LAND_SEAM_BASE_Y;
            const eR = this.tileElevById[b.rightId] ?? LAND_SEAM_BASE_Y;
            list.push({ ...seg, elev: (eL + eR) * 0.5 });
        }

        pairBoxes.forEach((box, pKey) => {
            const leftSlot = box.leftSlot;
            const rightSlot = box.rightSlot;
            const fLeft = palette[leftSlot] || '';
            const fRight = rightSlot > 0 ? (palette[rightSlot] || '') : '';
            const isWarPair = Boolean(fLeft && fRight && isAtWar(diploState, fLeft, fRight));
            const isAlliedPair = Boolean(fLeft && fRight && !isWarPair && areFactionsAllied(diploState, fLeft, fRight));
            const baseModeVal = fRight
                ? (isWarPair ? 0.55 : (isAlliedPair ? 0.25 : 0.30))
                : 0.22;
            const baseIntensity = isWarPair ? 0.42 : (fRight ? 0.20 : 0.16);
            const leftRgb = slotRgb[leftSlot] || [220, 38, 38];
            const rightRgb = rightSlot > 0 ? (slotRgb[rightSlot] || [37, 99, 235]) : [0, 0, 0];

            // 非活跃交火边界：直接沿精确正六角格共享边拼接国界，零切角变形、与领土填色 100% 咬合
            if (!box.hasActive && tileBorders.length > 0) {
                const exactSegs = staticHexSegsByPair.get(pKey);
                if (!exactSegs || exactSegs.length === 0) return;
                const chains = stitchDirectedSegments(exactSegs);
                let elevSum = 0;
                for (let k = 0; k < exactSegs.length; k += 1) elevSum += exactSegs[k].elev;
                const avgElev = elevSum / exactSegs.length;
                chains.forEach((chain, cIdx) => {
                    if (!chain.points || chain.points.length < 2) return;
                    const vMeta = new Float32Array(chain.points.length * 4);
                    for (let p = 0; p < chain.points.length; p += 1) {
                        const off = p * 4;
                        vMeta[off] = 0;
                        vMeta[off + 1] = baseIntensity;
                        vMeta[off + 2] = 1.0;
                        vMeta[off + 3] = baseModeVal;
                    }
                    nextStatic.push({
                        curveKey: `hex_sta:${fLeft}|${fRight}:${cIdx}`,
                        pairKey: `${fLeft}|${fRight}`,
                        points: chain.points,
                        closed: chain.closed,
                        elev: avgElev,
                        attackerRgb: leftRgb,
                        defenderRgb: rightRgb,
                        momentum: 0,
                        intensity: baseIntensity,
                        cohesion: 1,
                        isActiveCombat: false,
                        borderStyle: isWarPair ? 'war_standoff' : (fRight ? 'peace_national' : 'neutral_national'),
                        borderModeVal: baseModeVal,
                        vertexMeta: vMeta,
                    });
                });
                return;
            }

            const x0 = Math.max(0, box.minX - 2);
            const y0 = Math.max(0, box.minY - 2);
            const x1 = Math.min(W - 1, box.maxX + 2);
            const y1 = Math.min(H - 1, box.maxY + 2);
            const bw = x1 - x0 + 1;
            const bh = y1 - y0 + 1;
            if (bw < 2 || bh < 2) return;

            for (let ly = 0; ly < bh; ly += 1) {
                const gy = y0 + ly;
                const gRow = gy * W;
                const lRow = ly * bw;
                for (let lx = 0; lx < bw; lx += 1) {
                    const gx = x0 + lx;
                    const s = smoothOwner[gRow + gx];
                    const lIdx = lRow + lx;
                    if (s === leftSlot) {
                        phiA[lIdx] = -1.0;
                        validMask[lIdx] = 1;
                    } else if (s === rightSlot) {
                        phiA[lIdx] = 1.0;
                        validMask[lIdx] = 1;
                    } else {
                        phiA[lIdx] = 0.0;
                        validMask[lIdx] = 0;
                    }
                }
            }

            // 2 轮局部标量平滑，令 Marching Squares 0-等值线呈现顺滑自然的战役弧线
            let src = phiA;
            let dst = phiB;
            for (let pass = 0; pass < 2; pass += 1) {
                for (let ly = 0; ly < bh; ly += 1) {
                    const lRow = ly * bw;
                    for (let lx = 0; lx < bw; lx += 1) {
                        const lIdx = lRow + lx;
                        if (!validMask[lIdx]) {
                            dst[lIdx] = 0;
                            continue;
                        }
                        let sum = src[lIdx] * 2.0;
                        let wSum = 2.0;
                        if (lx > 0 && validMask[lIdx - 1]) { sum += src[lIdx - 1]; wSum += 1; }
                        if (lx + 1 < bw && validMask[lIdx + 1]) { sum += src[lIdx + 1]; wSum += 1; }
                        if (ly > 0 && validMask[lIdx - bw]) { sum += src[lIdx - bw]; wSum += 1; }
                        if (ly + 1 < bh && validMask[lIdx + bw]) { sum += src[lIdx + bw]; wSum += 1; }
                        dst[lIdx] = sum / wSum;
                    }
                }
                const tmp = src;
                src = dst;
                dst = tmp;
            }

            const segs = extractZeroSegmentsFromGrid(src, validMask, x0, y0, bw, bh, W, H);
            if (segs.length === 0) return;
            const chains = stitchDirectedSegments(segs);

            chains.forEach((chain, cIdx) => {
                if (!chain.points || chain.points.length < 2) return;
                const smoothedPts = smoothPolylineChaikin(chain.points, { closed: chain.closed, iterations: 2 });
                if (smoothedPts.length < 2) return;

                // 逐顶点采样是否位于活跃推进波前，实现同一条长战线上“激战段发光跳动 + 休战段沉稳对峙”无缝过渡！
                const vMeta = new Float32Array(smoothedPts.length * 4);
                let hasHotVertex = false;
                let elevSum = 0;
                let elevCnt = 0;

                for (let p = 0; p < smoothedPts.length; p += 1) {
                    const [px, py] = smoothedPts[p];
                    const gx = Math.max(0, Math.min(W - 1, Math.floor(px * W)));
                    const gy = Math.max(0, Math.min(H - 1, Math.floor(py * H)));
                    let hot = 0;
                    let mom = 0;
                    for (let dy = -2; dy <= 2 && !hot; dy += 1) {
                        const ny = gy + dy;
                        if (ny < 0 || ny >= H) continue;
                        for (let dx = -2; dx <= 2; dx += 1) {
                            const nx = gx + dx;
                            if (nx < 0 || nx >= W) continue;
                            const hVal = hotGrid[ny * W + nx];
                            if (hVal > 0) {
                                hot = 1;
                                mom = momGrid[ny * W + nx];
                                break;
                            }
                        }
                    }
                    if (hot) hasHotVertex = true;
                    const off = p * 4;
                    vMeta[off] = hot ? mom : 0;
                    vMeta[off + 1] = hot ? 0.92 : baseIntensity;
                    vMeta[off + 2] = hot ? 0.68 : 1.0;
                    vMeta[off + 3] = hot ? 1.0 : baseModeVal;

                    const tIdx = rGrid[gy * W + gx];
                    if (tIdx >= 0) {
                        const tid = this.regionIds[tIdx];
                        const e = this.tileElevById[tid];
                        if (Number.isFinite(e)) {
                            elevSum += e;
                            elevCnt += 1;
                        }
                    }
                }

                const avgElev = elevCnt > 0 ? elevSum / elevCnt : LAND_SEAM_BASE_Y;
                const curveObj = {
                    curveKey: `dyn:${fLeft}|${fRight}:${hasHotVertex ? 'hot' : 'sta'}:${cIdx}`,
                    pairKey: `${fLeft}|${fRight}`,
                    points: smoothedPts,
                    closed: chain.closed,
                    elev: avgElev,
                    attackerRgb: leftRgb,
                    defenderRgb: rightRgb,
                    momentum: hasHotVertex ? 0.42 : 0,
                    intensity: hasHotVertex ? 0.92 : baseIntensity,
                    cohesion: hasHotVertex ? 0.72 : 1,
                    isActiveCombat: hasHotVertex,
                    borderStyle: hasHotVertex ? 'active_combat' : (isWarPair ? 'war_standoff' : (fRight ? 'peace_national' : 'neutral_national')),
                    borderModeVal: hasHotVertex ? 1.0 : baseModeVal,
                    vertexMeta: vMeta,
                };
                if (hasHotVertex) {
                    nextActive.push(curveObj);
                    // 按战线实际曲线逐点采集活跃前线锚点与攻->守法线，供兵牌与战况圆环严密锁在战线丝带上（绝不在兵牌后面！）
                    const nPts = smoothedPts.length;
                    for (let p = 0; p < nPts; p += 1) {
                        if (vMeta[p * 4 + 3] < 0.85) continue;
                        const [px, py] = smoothedPts[p];
                        const pPrev = smoothedPts[Math.max(0, p - 1)];
                        const pNext = smoothedPts[Math.min(nPts - 1, p + 1)];
                        const tdx = pNext[0] - pPrev[0];
                        const tdy = pNext[1] - pPrev[1];
                        const tLen = Math.hypot(tdx, tdy) || 1;
                        // Marching Squares 零等值线右侧法线 (+dy, -dx) 指向 phi=+1 (fRight)
                        const baseNx = tdy / tLen;
                        const baseNy = -tdx / tLen;

                        const gx = Math.max(0, Math.min(W - 1, Math.floor(px * W)));
                        const gy = Math.max(0, Math.min(H - 1, Math.floor(py * H)));
                        let matchedTileId = null;
                        let matchedCombat = null;
                        for (let dy = -2; dy <= 2 && !matchedCombat; dy += 1) {
                            const ny = gy + dy;
                            if (ny < 0 || ny >= H) continue;
                            for (let dx = -2; dx <= 2; dx += 1) {
                                const nx = gx + dx;
                                if (nx < 0 || nx >= W) continue;
                                const tIdx = rGrid[ny * W + nx];
                                if (tIdx < 0) continue;
                                const candTid = this.regionIds[tIdx];
                                const candC = unifiedCombats.get(candTid);
                                if (candC && (candC.attackerFactionId === fLeft || candC.attackerFactionId === fRight)) {
                                    matchedTileId = candTid;
                                    matchedCombat = candC;
                                    break;
                                }
                            }
                        }
                        if (!matchedTileId || !matchedCombat) continue;
                        const atkId = matchedCombat.attackerFactionId;
                        const nSign = atkId === fLeft ? 1 : -1;
                        let nx = baseNx * nSign;
                        let ny = baseNy * nSign;
                        const mTile = tilesById[matchedTileId];
                        if (mTile && Number.isFinite(mTile.planeX) && Number.isFinite(mTile.planeY)) {
                            const toTileX = mTile.planeX - px;
                            const toTileY = mTile.planeY - py;
                            if (toTileX * nx + toTileY * ny < -1e-4 && matchedCombat.progress < 0.48) {
                                nx = -nx;
                                ny = -ny;
                            }
                        }
                        const samplePt = { px, py, nx, ny };
                        const tKey = `${matchedTileId}|${atkId}`;
                        let tArr = tileCurvePtsByKey.get(tKey);
                        if (!tArr) {
                            tArr = { tid: matchedTileId, atkId, ratio: matchedCombat.progress, pts: [] };
                            tileCurvePtsByKey.set(tKey, tArr);
                        }
                        tArr.pts.push(samplePt);

                        const sid = mTile?.stateId;
                        if (sid) {
                            const mKey = `${sid}|${atkId}`;
                            let mArr = macroCurvePtsByKey.get(mKey);
                            if (!mArr) {
                                const occ = occByTerritory[sid];
                                const macroRatio = Number(occ?.progressByFactionId?.[atkId]) || matchedCombat.progress;
                                mArr = { sid, atkId, ratio: macroRatio, pts: [] };
                                macroCurvePtsByKey.set(mKey, mArr);
                            }
                            mArr.pts.push(samplePt);
                        }
                    }
                } else {
                    nextStatic.push(curveObj);
                }
            });
        });

        const buildMetaFromPts = (pts, metaBase) => {
            if (!Array.isArray(pts) || pts.length === 0) return null;
            const n = pts.length;
            const curveSamples = [];
            const stride = Math.max(1, Math.floor((n - 1) / 20));
            const baseElev = Number.isFinite(metaBase?.elev) ? metaBase.elev : LAND_SEAM_BASE_Y;
            for (let k = 0; k < n; k += stride) {
                const pt = pts[k];
                const sampledElev = typeof this.sampleBorderElevFn === 'function'
                    ? this.sampleBorderElevFn(pt.px, pt.py)
                    : null;
                curveSamples.push({
                    ...pt,
                    elev: Number.isFinite(sampledElev) ? sampledElev : baseElev,
                    u: n > 1 ? (k / (n - 1)) : 0.5,
                });
            }
            if (n > 1 && curveSamples[curveSamples.length - 1]?.u !== 1) {
                const lastPt = pts[n - 1];
                const sampledElev = typeof this.sampleBorderElevFn === 'function'
                    ? this.sampleBorderElevFn(lastPt.px, lastPt.py)
                    : null;
                curveSamples.push({
                    ...lastPt,
                    elev: Number.isFinite(sampledElev) ? sampledElev : baseElev,
                    u: 1,
                });
            }
            const mid = pts[Math.floor(n * 0.5)];
            return {
                ...metaBase,
                isActiveCombat: true,
                anchorPlane: [mid.px, mid.py],
                anchorNormal: [mid.nx, mid.ny],
                curveSamples,
                samplePoints: curveSamples,
            };
        };

        macroCurvePtsByKey.forEach((entry) => {
            const reg = regionsById[entry.sid];
            const meta = buildMetaFromPts(entry.pts, {
                territoryId: entry.sid,
                invaderId: entry.atkId,
                ratio: entry.ratio,
                elev: reg?.hubTileId ? (this.tileElevById[reg.hubTileId] ?? LAND_SEAM_BASE_Y) : LAND_SEAM_BASE_Y,
            });
            if (!meta) return;
            nextFrontMeta.set(`${entry.sid}|${entry.atkId}`, meta);
            const prevPrimary = nextFrontMeta.get(entry.sid);
            if (!prevPrimary || entry.ratio > (prevPrimary.ratio ?? 0)) {
                nextFrontMeta.set(entry.sid, meta);
            }
        });

        tileCurvePtsByKey.forEach((entry) => {
            const meta = buildMetaFromPts(entry.pts, {
                tileId: entry.tid,
                territoryId: tilesById[entry.tid]?.stateId ?? null,
                invaderId: entry.atkId,
                ratio: entry.ratio,
                elev: this.tileElevById[entry.tid] ?? LAND_SEAM_BASE_Y,
            });
            if (!meta) return;
            nextFrontMeta.set(`tile:${entry.tid}|${entry.atkId}`, meta);
            if (!nextFrontMeta.has(`tile:${entry.tid}`)) {
                nextFrontMeta.set(`tile:${entry.tid}`, meta);
            }
        });

        this.activeFrontLines = nextActive;
        this.staticHostileLines = nextStatic;
        this.activeFrontMetaByTerritoryId = nextFrontMeta;
        this.revision += 1;
        return true;
    }

    dispose() {
        this.texture?.dispose?.();
        this.activeFrontLines = [];
        this.staticHostileLines = [];
        this.activeFrontMetaByTerritoryId?.clear?.();
        this.revision += 1;
    }
}
