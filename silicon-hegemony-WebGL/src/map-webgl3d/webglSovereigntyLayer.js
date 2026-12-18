/**
 * @file webglSovereigntyLayer.js
 * @description 上层连续自由主权场 GPU 纹理与自然有机边界曲线抽取器：
 * - 直接从 state.sovereigntyField (240x150) 构建 2x 超采样平滑抗锯齿领土染色纹理 (480x300)；
 * - 零省界切割：自动按 Marching Squares + Chaikin 柔化抽取任意相邻阵营间的自由连续国界/战线；
 *   - 交战两国 (isAtWar) -> 双轨动态战线（交火热点段带火花高亮）；
 *   - 非交战邻国/和平分治 -> 干净锐利的和平双色国界（绝无战争斜纹与漂移）；
 *   - 实控领土 vs 中立荒野 -> 单侧实色锋线（绝不向中立区溢色）；
 * - 仅在 sovereigntyField.revision / 外交 / 阵营色变更时重建，60fps 稳态零 CPU 开销！
 */

import * as THREE from 'three';
import {
    SOVEREIGNTY_MOUNTAIN_SLOT,
    SOVEREIGNTY_SEA_SLOT,
    decodeOwnerGrid,
    getBaseMapRaster,
} from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { isAtWar } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { getTerrainElevation, parseHexRgb255 } from './webglSandtableLayout.js';
import {
    extractZeroSegmentsFromGrid,
    smoothPolylineChaikin,
    stitchDirectedSegments,
} from './webglFrontlineContours.js';

const NEUTRAL_KEY = '__neutral__';

export class WebglSovereigntyRenderer {
    constructor(campaignMap, regionIds = [], regionElevById = {}) {
        this.campaignMap = campaignMap;
        this.regionIds = regionIds;
        this.regionElevById = regionElevById;

        const raster = getBaseMapRaster(campaignMap);
        this.gridW = raster?.width || 240;
        this.gridH = raster?.height || 150;
        this.width = this.gridW;
        this.height = this.gridH;
        this.regionGrid = raster?.regionGrid || null;
        this.sampleBorderElevFn = null;
        // 2x 超采样平滑纹理，在任意缩放级别消除锯齿并精准贴合 Chaikin 光滑曲线边界
        this.texW = this.gridW * 2;
        this.texH = this.gridH * 2;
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

        this.revision = 0;
        this.borderCurves = [];
        this.partitionAnchorsByKey = new Map();
        this._lastSyncSig = '';
        this._lastFieldRev = -1;
        this._lastChunksRef = null;
        this._lastFactionsRef = null;
        this._lastWarRelsRef = null;
        this._lastCoalitionTarget = null;
        this._lastActiveFrontRef = null;
        this._lastActiveFrontLen = -1;
        this._lastSkipBorderCurves = null;

        this._phiScratch = new Float32Array(this.gridW * this.gridH);
        this._rawPhiScratch = new Float32Array(this.gridW * this.gridH);
        this._validScratch = new Uint8Array(this.gridW * this.gridH);
        this._activeCombatMask = new Uint8Array(this.gridW * this.gridH);
        this._slotRgbFlat = new Uint8Array(256 * 3);

        // 预计算距离陆地曼哈顿距离 <= 2 的近岸海域子像素索引列表：
        // 将 pass 1b 海岸外扩从 288,000 次全图遍历 + 2 次 576KB 整图拷贝压缩至 ~4,500 近岸像素（40x+ 提速！）
        const coastList = [];
        if (this.regionGrid) {
            const W = this.gridW;
            const H = this.gridH;
            const TW = this.texW;
            const TH = this.texH;
            const rg = this.regionGrid;
            for (let ty = 0; ty < TH; ty += 1) {
                const gy = ty >> 1;
                const gRow = gy * W;
                for (let tx = 0; tx < TW; tx += 1) {
                    const gx = tx >> 1;
                    if (rg[gRow + gx] >= 0) continue;
                    let nearLand = false;
                    for (let dy = -2; dy <= 2 && !nearLand; dy += 1) {
                        const ny = ty + dy;
                        if (ny < 0 || ny >= TH) continue;
                        const ngyRow = (ny >> 1) * W;
                        const maxDx = 2 - Math.abs(dy);
                        for (let dx = -maxDx; dx <= maxDx; dx += 1) {
                            const nx = tx + dx;
                            if (nx < 0 || nx >= TW) continue;
                            if (rg[ngyRow + (nx >> 1)] >= 0) {
                                nearLand = true;
                                break;
                            }
                        }
                    }
                    if (nearLand) {
                        coastList.push((ty << 12) | tx);
                    }
                }
            }
        }
        this._coastSeaSubpixels = new Int32Array(coastList);
        this._coastTmp = new Uint8Array(coastList.length * 4);
    }

    sync({
        sovereigntyField = null,
        factions = {},
        sandbox = {},
        diplomaticTies = null,
        coalitionTarget = null,
        skipBorderCurves = false,
    }) {
        if (!sovereigntyField?.chunks) {
            return false;
        }
        const fieldRev = sovereigntyField.revision ?? 0;
        const warRels = sandbox?.diplomacy?.relations || null;
        const activeCells = Array.isArray(sovereigntyField.activeFrontCells) ? sovereigntyField.activeFrontCells : null;
        const activeLen = activeCells ? activeCells.length : 0;
        const skipCurves = Boolean(skipBorderCurves);

        // O(1) 引用 + 版本号快路径：稳态 60fps 零字符串拼接、零数组分配！
        if (
            fieldRev === this._lastFieldRev
            && sovereigntyField.chunks === this._lastChunksRef
            && factions === this._lastFactionsRef
            && warRels === this._lastWarRelsRef
            && coalitionTarget === this._lastCoalitionTarget
            && activeCells === this._lastActiveFrontRef
            && activeLen === this._lastActiveFrontLen
            && skipCurves === this._lastSkipBorderCurves
        ) {
            return false;
        }

        const palette = Array.isArray(sovereigntyField.palette) ? sovereigntyField.palette : [''];
        let colorSig = '';
        for (let s = 1; s < palette.length; s += 1) {
            const fid = palette[s];
            colorSig += `${fid}:${factions?.[fid]?.color || ''}|`;
        }
        let warSig = '';
        if (!skipCurves && warRels) {
            const wKeys = [];
            for (const k in warRels) {
                if (Object.hasOwn(warRels, k) && warRels[k]?.state === 'war') {
                    wKeys.push(k);
                }
            }
            if (wKeys.length > 1) wKeys.sort();
            warSig = wKeys.join(',');
        }
        const activeFrontSig = (!skipCurves && activeLen > 0)
            ? `${activeLen}:${activeCells[0]?.[0] ?? ''},${activeCells[0]?.[1] ?? ''}`
            : '0';
        const syncSig = `${fieldRev}|${skipCurves ? 1 : 0}|${colorSig}|${warSig}|${coalitionTarget || ''}|${activeFrontSig}`;
        this._lastFieldRev = fieldRev;
        this._lastChunksRef = sovereigntyField.chunks;
        this._lastFactionsRef = factions;
        this._lastWarRelsRef = warRels;
        this._lastCoalitionTarget = coalitionTarget;
        this._lastActiveFrontRef = activeCells;
        this._lastActiveFrontLen = activeLen;
        this._lastSkipBorderCurves = skipCurves;
        if (syncSig === this._lastSyncSig) {
            return false;
        }
        this._lastSyncSig = syncSig;

        const ownerGrid = decodeOwnerGrid(sovereigntyField);
        const raster = getBaseMapRaster(this.campaignMap);
        if (!ownerGrid || !raster) {
            return false;
        }

        const W = this.gridW;
        const H = this.gridH;
        const palLen = palette.length;
        if (this._slotRgbFlat.length < palLen * 3) {
            this._slotRgbFlat = new Uint8Array(Math.max(256, palLen) * 3);
        }
        const slotRgbFlat = this._slotRgbFlat;
        slotRgbFlat[0] = 0; slotRgbFlat[1] = 0; slotRgbFlat[2] = 0;
        const slotRgb = skipCurves ? null : new Array(palLen);
        if (slotRgb) slotRgb[0] = [0, 0, 0];
        for (let s = 1; s < palLen; s += 1) {
            const fid = palette[s];
            const rgb = parseHexRgb255(factions?.[fid]?.color || '#dc2626');
            const o = s * 3;
            slotRgbFlat[o] = rgb[0];
            slotRgbFlat[o + 1] = rgb[1];
            slotRgbFlat[o + 2] = rgb[2];
            if (slotRgb) slotRgb[s] = rgb;
        }

        // 1. 生成 2x 超采样平滑主权染色纹理 (480x300 RGBA8) — 完全展开 4 象限、零临时数组分配！
        const td = this.texData;
        const TW = this.texW;
        const TH = this.texH;
        const regionGrid = raster.regionGrid;
        const mountainMask = raster.mountainMask;

        for (let gy = 0; gy < H; gy += 1) {
            const row = gy * W;
            const rowUp = (gy > 0 ? gy - 1 : gy) * W;
            const rowDn = (gy + 1 < H ? gy + 1 : gy) * W;
            const texRow0 = (gy * 2) * TW * 4;
            const texRow1 = (gy * 2 + 1) * TW * 4;
            for (let gx = 0; gx < W; gx += 1) {
                const idx = row + gx;
                const slot = ownerGrid[idx];
                const isLand = regionGrid[idx] >= 0
                    && slot !== SOVEREIGNTY_SEA_SLOT
                    && slot !== SOVEREIGNTY_MOUNTAIN_SLOT
                    && !(mountainMask && mountainMask[idx]);
                const p00 = texRow0 + gx * 8;
                const p10 = p00 + 4;
                const p01 = texRow1 + gx * 8;
                const p11 = p01 + 4;

                if (!isLand) {
                    td[p00] = 0; td[p00 + 1] = 0; td[p00 + 2] = 0; td[p00 + 3] = 0;
                    td[p10] = 0; td[p10 + 1] = 0; td[p10 + 2] = 0; td[p10 + 3] = 0;
                    td[p01] = 0; td[p01 + 1] = 0; td[p01 + 2] = 0; td[p01 + 3] = 0;
                    td[p11] = 0; td[p11 + 1] = 0; td[p11 + 2] = 0; td[p11 + 3] = 0;
                    continue;
                }
                const gxLt = gx > 0 ? gx - 1 : gx;
                const gxRt = gx + 1 < W ? gx + 1 : gx;
                const sL = ownerGrid[row + gxLt];
                const sR = ownerGrid[row + gxRt];
                const sU = ownerGrid[rowUp + gx];
                const sD = ownerGrid[rowDn + gx];

                // 象限 0 (左上)
                let e00 = slot;
                if (sL === sU && sL !== slot && sL !== SOVEREIGNTY_SEA_SLOT && sL !== SOVEREIGNTY_MOUNTAIN_SLOT && (sL > 0 || ownerGrid[rowUp + gxLt] === sL)) {
                    e00 = sL;
                }
                if (e00 > 0 && e00 < palLen) {
                    const o = e00 * 3;
                    td[p00] = slotRgbFlat[o]; td[p00 + 1] = slotRgbFlat[o + 1]; td[p00 + 2] = slotRgbFlat[o + 2]; td[p00 + 3] = 255;
                } else {
                    td[p00] = 0; td[p00 + 1] = 0; td[p00 + 2] = 0; td[p00 + 3] = 0;
                }
                // 象限 1 (右上)
                let e10 = slot;
                if (sR === sU && sR !== slot && sR !== SOVEREIGNTY_SEA_SLOT && sR !== SOVEREIGNTY_MOUNTAIN_SLOT && (sR > 0 || ownerGrid[rowUp + gxRt] === sR)) {
                    e10 = sR;
                }
                if (e10 > 0 && e10 < palLen) {
                    const o = e10 * 3;
                    td[p10] = slotRgbFlat[o]; td[p10 + 1] = slotRgbFlat[o + 1]; td[p10 + 2] = slotRgbFlat[o + 2]; td[p10 + 3] = 255;
                } else {
                    td[p10] = 0; td[p10 + 1] = 0; td[p10 + 2] = 0; td[p10 + 3] = 0;
                }
                // 象限 2 (左下)
                let e01 = slot;
                if (sL === sD && sL !== slot && sL !== SOVEREIGNTY_SEA_SLOT && sL !== SOVEREIGNTY_MOUNTAIN_SLOT && (sL > 0 || ownerGrid[rowDn + gxLt] === sL)) {
                    e01 = sL;
                }
                if (e01 > 0 && e01 < palLen) {
                    const o = e01 * 3;
                    td[p01] = slotRgbFlat[o]; td[p01 + 1] = slotRgbFlat[o + 1]; td[p01 + 2] = slotRgbFlat[o + 2]; td[p01 + 3] = 255;
                } else {
                    td[p01] = 0; td[p01 + 1] = 0; td[p01 + 2] = 0; td[p01 + 3] = 0;
                }
                // 象限 3 (右下)
                let e11 = slot;
                if (sR === sD && sR !== slot && sR !== SOVEREIGNTY_SEA_SLOT && sR !== SOVEREIGNTY_MOUNTAIN_SLOT && (sR > 0 || ownerGrid[rowDn + gxRt] === sR)) {
                    e11 = sR;
                }
                if (e11 > 0 && e11 < palLen) {
                    const o = e11 * 3;
                    td[p11] = slotRgbFlat[o]; td[p11 + 1] = slotRgbFlat[o + 1]; td[p11 + 2] = slotRgbFlat[o + 2]; td[p11 + 3] = 255;
                } else {
                    td[p11] = 0; td[p11 + 1] = 0; td[p11 + 2] = 0; td[p11 + 3] = 0;
                }
            }
        }

        // 1b. 海岸防漏色外扩（仅遍历预计算的近岸海域子像素，零整图拷贝、零全图遍历！）
        const coastSub = this._coastSeaSubpixels;
        const coastTmp = this._coastTmp;
        const coastLen = coastSub.length;
        const rowStride4 = TW * 4;
        for (let pass = 0; pass < 2; pass += 1) {
            let wroteAny = false;
            for (let k = 0; k < coastLen; k += 1) {
                const packed = coastSub[k];
                const tx = packed & 0xfff;
                const ty = packed >>> 12;
                const p4 = (ty * TW + tx) * 4;
                const k4 = k * 4;
                if (td[p4 + 3] > 0) {
                    coastTmp[k4 + 3] = 0;
                    continue;
                }
                let rSum = 0;
                let gSum = 0;
                let bSum = 0;
                let aMax = 0;
                let cnt = 0;
                if (tx > 0 && td[p4 - 1] > 0) { rSum += td[p4 - 4]; gSum += td[p4 - 3]; bSum += td[p4 - 2]; if (td[p4 - 1] > aMax) aMax = td[p4 - 1]; cnt += 1; }
                if (tx + 1 < TW && td[p4 + 7] > 0) { rSum += td[p4 + 4]; gSum += td[p4 + 5]; bSum += td[p4 + 6]; if (td[p4 + 7] > aMax) aMax = td[p4 + 7]; cnt += 1; }
                const up4 = p4 - rowStride4;
                if (ty > 0 && td[up4 + 3] > 0) { rSum += td[up4]; gSum += td[up4 + 1]; bSum += td[up4 + 2]; if (td[up4 + 3] > aMax) aMax = td[up4 + 3]; cnt += 1; }
                const dn4 = p4 + rowStride4;
                if (ty + 1 < TH && td[dn4 + 3] > 0) { rSum += td[dn4]; gSum += td[dn4 + 1]; bSum += td[dn4 + 2]; if (td[dn4 + 3] > aMax) aMax = td[dn4 + 3]; cnt += 1; }
                if (cnt > 0) {
                    coastTmp[k4] = ((rSum + (cnt >> 1)) / cnt) | 0;
                    coastTmp[k4 + 1] = ((gSum + (cnt >> 1)) / cnt) | 0;
                    coastTmp[k4 + 2] = ((bSum + (cnt >> 1)) / cnt) | 0;
                    coastTmp[k4 + 3] = aMax;
                    wroteAny = true;
                } else {
                    coastTmp[k4 + 3] = 0;
                }
            }
            if (!wroteAny) break;
            for (let k = 0; k < coastLen; k += 1) {
                const k4 = k * 4;
                const a = coastTmp[k4 + 3];
                if (a === 0) continue;
                const packed = coastSub[k];
                const p4 = ((packed >>> 12) * TW + (packed & 0xfff)) * 4;
                td[p4] = coastTmp[k4];
                td[p4 + 1] = coastTmp[k4 + 1];
                td[p4 + 2] = coastTmp[k4 + 2];
                td[p4 + 3] = a;
            }
        }

        // 1c. RGB 边缘外扩抗黑边（快速邻域 alpha 位或剪枝，97% 透明海洋像素单条分支跳过）
        for (let ty = 0; ty < TH; ty += 1) {
            const rowBase = ty * rowStride4;
            const hasUp = ty > 0;
            const hasDn = ty + 1 < TH;
            for (let tx = 0; tx < TW; tx += 1) {
                const p4 = rowBase + tx * 4;
                if (td[p4 + 3] > 0) continue;
                const aL = tx > 0 ? td[p4 - 1] : 0;
                const aR = tx + 1 < TW ? td[p4 + 7] : 0;
                const aU = hasUp ? td[p4 - rowStride4 + 3] : 0;
                const aD = hasDn ? td[p4 + rowStride4 + 3] : 0;
                if ((aL | aR | aU | aD) === 0) continue;
                let rSum = 0;
                let gSum = 0;
                let bSum = 0;
                let cnt = 0;
                if (aL > 0) { rSum += td[p4 - 4]; gSum += td[p4 - 3]; bSum += td[p4 - 2]; cnt += 1; }
                if (aR > 0) { rSum += td[p4 + 4]; gSum += td[p4 + 5]; bSum += td[p4 + 6]; cnt += 1; }
                if (aU > 0) { const up4 = p4 - rowStride4; rSum += td[up4]; gSum += td[up4 + 1]; bSum += td[up4 + 2]; cnt += 1; }
                if (aD > 0) { const dn4 = p4 + rowStride4; rSum += td[dn4]; gSum += td[dn4 + 1]; bSum += td[dn4 + 2]; cnt += 1; }
                td[p4] = ((rSum + (cnt >> 1)) / cnt) | 0;
                td[p4 + 1] = ((gSum + (cnt >> 1)) / cnt) | 0;
                td[p4 + 2] = ((bSum + (cnt >> 1)) / cnt) | 0;
            }
        }
        this.texture.needsUpdate = true;

        // 像素沙盒模式下无旧版战线管线与分省旗帜，跳过 Marching Squares + Chaikin 曲线抽取！
        if (skipCurves) {
            this.borderCurves = [];
            this.partitionAnchorsByKey.clear();
            this.revision += 1;
            return true;
        }

        const activeCombatMask = this._activeCombatMask;
        activeCombatMask.fill(0);
        if (activeCells) {
            for (let i = 0; i < activeCells.length; i += 1) {
                const [cx, cy] = activeCells[i];
                for (let dy = -3; dy <= 3; dy += 1) {
                    const ny = cy + dy;
                    if (ny < 0 || ny >= H) continue;
                    for (let dx = -3; dx <= 3; dx += 1) {
                        const nx = cx + dx;
                        if (nx < 0 || nx >= W) continue;
                        activeCombatMask[ny * W + nx] = 1;
                    }
                }
            }
        }

        // 2. 一次性扫描所有接壤阵营对 (slotA, slotB) + 统计多方共管区真实质心
        const pairBoxes = new Map();
        const regionCentroidAcc = new Map(); // `${tid}|${fid}` -> [sx, sy, cnt]

        for (let gy = 0; gy < H; gy += 1) {
            const row = gy * W;
            for (let gx = 0; gx < W; gx += 1) {
                const idx = row + gx;
                const rIdx = regionGrid[idx];
                if (rIdx < 0 || mountainMask?.[idx]) continue;
                const sA = ownerGrid[idx];
                if (sA === SOVEREIGNTY_SEA_SLOT || sA === SOVEREIGNTY_MOUNTAIN_SLOT) continue;

                if (sA > 0 && sA < palette.length) {
                    const fid = palette[sA];
                    const tid = raster.regionIds[rIdx];
                    if (fid && tid) {
                        const ck = `${tid}|${fid}`;
                        let acc = regionCentroidAcc.get(ck);
                        if (!acc) {
                            acc = [0, 0, 0];
                            regionCentroidAcc.set(ck, acc);
                        }
                        acc[0] += (gx + 0.5) / W;
                        acc[1] += (gy + 0.5) / H;
                        acc[2] += 1;
                    }
                }

                const checkPair = (sB, bx, by) => {
                    if (sB === SOVEREIGNTY_SEA_SLOT || sB === SOVEREIGNTY_MOUNTAIN_SLOT || sB === sA) return;
                    if (sA === 0 && sB === 0) return;
                    // 若一方是中立 (0)，始终把实控势力放左侧 (leftSlot > 0, rightSlot = 0)
                    const leftSlot = sB === 0 ? sA : (sA === 0 ? sB : Math.min(sA, sB));
                    const rightSlot = (sA === 0 || sB === 0) ? 0 : Math.max(sA, sB);
                    const pKey = `${leftSlot}:${rightSlot}`;
                    let box = pairBoxes.get(pKey);
                    if (!box) {
                        box = {
                            leftSlot,
                            rightSlot,
                            minX: W,
                            minY: H,
                            maxX: -1,
                            maxY: -1,
                        };
                        pairBoxes.set(pKey, box);
                    }
                    const xMin = gx < bx ? gx : bx;
                    const xMax = gx > bx ? gx : bx;
                    const yMin = gy < by ? gy : by;
                    const yMax = gy > by ? gy : by;
                    if (xMin < box.minX) box.minX = xMin;
                    if (xMax > box.maxX) box.maxX = xMax;
                    if (yMin < box.minY) box.minY = yMin;
                    if (yMax > box.maxY) box.maxY = yMax;
                };

                if (gx + 1 < W && regionGrid[idx + 1] >= 0) checkPair(ownerGrid[idx + 1], gx + 1, gy);
                if (gy + 1 < H && regionGrid[idx + W] >= 0) checkPair(ownerGrid[idx + W], gx, gy + 1);
            }
        }

        this.partitionAnchorsByKey.clear();
        regionCentroidAcc.forEach((acc, ck) => {
            if (acc[2] > 0) {
                this.partitionAnchorsByKey.set(`partition:${ck}`, {
                    planeX: acc[0] / acc[2],
                    planeY: acc[1] / acc[2],
                });
            }
        });

        // 3. 为每一对接壤阵营抽取光滑有机曲线 (Marching Squares + Chaikin)
        const diploState = {
            factions,
            diplomaticTies: diplomaticTies || {},
            coalitionTarget: coalitionTarget || null,
            totalWarSandbox: { diplomacy: sandbox?.diplomacy || null },
        };
        const nextCurves = [];
        const regionsById = this.campaignMap?.regionsById || {};

        pairBoxes.forEach((box) => {
            const x0 = Math.max(0, box.minX - 2);
            const y0 = Math.max(0, box.minY - 2);
            const x1 = Math.min(W - 1, box.maxX + 2);
            const y1 = Math.min(H - 1, box.maxY + 2);
            const bw = x1 - x0 + 1;
            const bh = y1 - y0 + 1;
            const total = bw * bh;

            const phi = this._phiScratch.subarray(0, total);
            const valid = this._validScratch.subarray(0, total);
            phi.fill(NaN);
            valid.fill(0);

            const lSlot = box.leftSlot;
            const rSlot = box.rightSlot;
            const fLeft = palette[lSlot] || '';
            const fRight = rSlot === 0 ? NEUTRAL_KEY : (palette[rSlot] || '');
            const isNeutralEdge = rSlot === 0;
            const warEdge = !isNeutralEdge && Boolean(fLeft && fRight && isAtWar(diploState, fLeft, fRight));

            for (let ly = 0; ly < bh; ly += 1) {
                const gy = y0 + ly;
                const gRow = gy * W;
                const lRow = ly * bw;
                for (let lx = 0; lx < bw; lx += 1) {
                    const gx = x0 + lx;
                    const gIdx = gRow + gx;
                    if (regionGrid[gIdx] < 0) continue;
                    const s = ownerGrid[gIdx];
                    if (s === lSlot) {
                        phi[lRow + lx] = -1.0;
                    } else if (s === rSlot) {
                        phi[lRow + lx] = 1.0;
                    }
                }
            }

            // 仅标记真正接触双方的边界附近格为 valid，并做 1 轮 3x3 柔和滤波使等值线天然圆润如手绘曲线！
            const rawPhiCopy = this._rawPhiScratch.subarray(0, total);
            rawPhiCopy.set(phi);
            for (let ly = 0; ly < bh; ly += 1) {
                const lRow = ly * bw;
                for (let lx = 0; lx < bw; lx += 1) {
                    const li = lRow + lx;
                    const v0 = rawPhiCopy[li];
                    if (!Number.isFinite(v0)) continue;
                    let sum = v0 * 2.2;
                    let wSum = 2.2;
                    let hasOpp = false;
                    for (let dy = -1; dy <= 1; dy += 1) {
                        const ny = ly + dy;
                        if (ny < 0 || ny >= bh) continue;
                        for (let dx = -1; dx <= 1; dx += 1) {
                            if (dx === 0 && dy === 0) continue;
                            const nx = lx + dx;
                            if (nx < 0 || nx >= bw) continue;
                            const nv = rawPhiCopy[ny * bw + nx];
                            if (!Number.isFinite(nv)) continue;
                            if ((nv < 0) !== (v0 < 0)) hasOpp = true;
                            const w = (dx === 0 || dy === 0) ? 1.0 : 0.55;
                            sum += nv * w;
                            wSum += w;
                        }
                    }
                    phi[li] = sum / wSum;
                    if (hasOpp) valid[li] = 1;
                }
            }

            const rawSegs = extractZeroSegmentsFromGrid(phi, valid, x0, y0, bw, bh, W, H);
            const stitched = stitchDirectedSegments(rawSegs);
            const leftRgb = slotRgb[lSlot] || [220, 38, 38];
            const rightRgb = isNeutralEdge ? [0, 0, 0] : (slotRgb[rSlot] || [37, 99, 235]);

            for (let c = 0; c < stitched.length; c += 1) {
                const chain = stitched[c];
                if (chain.points.length < 2) continue;
                const smoothed = smoothPolylineChaikin(chain.points, {
                    closed: chain.closed,
                    iterations: chain.points.length < 60 ? 3 : 2,
                });
                if (smoothed.length < 2) continue;

                const nPts = smoothed.length;
                const vertexMeta = new Float32Array(nPts * 4);
                let elevSum = 0;
                let anyActiveCombat = false;

                for (let k = 0; k < nPts; k += 1) {
                    const px = smoothed[k][0];
                    const py = smoothed[k][1];
                    const gx = Math.max(0, Math.min(W - 1, Math.floor(px * W)));
                    const gy = Math.max(0, Math.min(H - 1, Math.floor(py * H)));
                    const gIdx = gy * W + gx;
                    const rIdx = regionGrid[gIdx];
                    const regId = rIdx >= 0 ? raster.regionIds[rIdx] : null;
                    const reg = regId ? regionsById[regId] : null;
                    const sampledElev = typeof this.sampleBorderElevFn === 'function'
                        ? this.sampleBorderElevFn(px, py)
                        : NaN;
                    const elev = Number.isFinite(sampledElev)
                        ? sampledElev
                        : ((regId && this.regionElevById[regId]) ?? (reg ? getTerrainElevation(reg) : 0.65));
                    elevSum += elev;

                    const isHot = activeCombatMask[gIdx] === 1;
                    const m4 = k * 4;
                    if (warEdge) {
                        vertexMeta[m4] = isHot ? 0.35 : 0;
                        vertexMeta[m4 + 1] = isHot ? 0.72 : 0.22;
                        vertexMeta[m4 + 2] = 0.85;
                        vertexMeta[m4 + 3] = isHot ? 1.0 : 0.55;
                        if (isHot) anyActiveCombat = true;
                    } else if (isNeutralEdge) {
                        vertexMeta[m4] = 0;
                        vertexMeta[m4 + 1] = isHot ? 0.45 : 0.10;
                        vertexMeta[m4 + 2] = 1.0;
                        vertexMeta[m4 + 3] = isHot ? 0.65 : 0.20;
                    } else {
                        // 和平邻国/和平分治界线：干净锐利的双色和平国界
                        vertexMeta[m4] = 0;
                        vertexMeta[m4 + 1] = 0.08;
                        vertexMeta[m4 + 2] = 1.0;
                        vertexMeta[m4 + 3] = 0.25;
                    }
                }

                nextCurves.push({
                    curveKey: `sov:${lSlot}:${rSlot}:${c}`,
                    pairKey: `${fLeft}|${fRight}`,
                    pairKind: warEdge ? 'war' : (isNeutralEdge ? 'neutral' : 'peace'),
                    territoryId: `sov:${fLeft}:${fRight}`,
                    curveIndex: c,
                    points: smoothed,
                    closed: chain.closed,
                    elev: elevSum / Math.max(1, nPts),
                    attackerRgb: leftRgb,
                    defenderRgb: rightRgb,
                    momentum: 0,
                    intensity: warEdge ? (anyActiveCombat ? 0.72 : 0.22) : 0.10,
                    cohesion: 1,
                    isActiveCombat: anyActiveCombat,
                    borderModeVal: warEdge ? (anyActiveCombat ? 1.0 : 0.55) : (isNeutralEdge ? 0.20 : 0.25),
                    vertexMeta,
                });
            }
        });

        this.borderCurves = nextCurves;
        this.revision += 1;
        return true;
    }

    getAllFrontlineCurves() {
        return this.borderCurves;
    }

    dispose() {
        this.texture?.dispose();
    }
}
