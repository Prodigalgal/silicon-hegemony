import { extractVectorSharedBorders } from './webglTerrainBuilder.js';
import * as THREE from 'three';
import { buildRaster, getOrComputeAdvanceField } from './webglFrontlineAdvanceField.js';
import { collectActiveRegionFronts } from './frontlines/activeRegionFronts.js';
import { writeContestedFrontCells } from './frontlines/contestedCells.js';
import { drawTheaterFrontlineContours, publishRegionFrontlineCurves } from './frontlines/theaterContours.js';
import { syncStaticHostileBorders } from './webglStaticFrontline.js';

export { sampleSectorProfile } from './frontlines/theaterContours.js';

export { stitchDirectedSegments } from './webglFrontlineContours.js';

export { smoothPolylineChaikin } from './webglFrontlineContours.js';

export const FRONTLINE_GRID_W = 512;

export const FRONTLINE_GRID_H = 320;

export class FrontlineFieldEngine {
    constructor(
        campaignMap,
        regionIds = [],
        regionElevById = {},
        {
            width = FRONTLINE_GRID_W,
            height = FRONTLINE_GRID_H,
            sharedBorderArcs = null,
            sampleBorderElev = null,
        } = {},
    ) {
        this.width = width;
        this.height = height;
        this.campaignMap = campaignMap;
        this.regionIds = regionIds;
        this.regionElevById = regionElevById;
        this.regionIndexById = new Map(regionIds.map((id, idx) => [id, idx]));
        this.sharedBorderArcs = Array.isArray(sharedBorderArcs) && sharedBorderArcs.length > 0
            ? sharedBorderArcs
            : extractVectorSharedBorders(campaignMap).sharedBorderArcs;
        this.sampleBorderElevFn = typeof sampleBorderElev === 'function' ? sampleBorderElev : null;

        this.regionGrid = new Int16Array(width * height);
        this.regionGrid.fill(-1);
        this.noiseGrid = new Float32Array(width * height);
        this.regionBBoxes = new Array(regionIds.length);
        this.regionTerrainCost = new Float32Array(regionIds.length);
        this.regionCellCount = new Int32Array(regionIds.length);

        this.advanceFieldCache = new Map();
        this.staticHostileSignature = '';
        this.staticHostileLines = [];
        this.activeFrontCurves = [];
        this.activeFrontMetaByTerritoryId = new Map();

        // GPU 连续距离场纹理：R = 有符号前线推进值 (0.5 = 0线, <0.5 已占领, >0.5 未占领)
        const totalCells = width * height;
        this.fieldData = new Uint8Array(totalCells * 4);
        this.fieldTexture = new THREE.DataTexture(
            this.fieldData,
            width,
            height,
            THREE.RGBAFormat,
            THREE.UnsignedByteType,
        );
        this.fieldTexture.minFilter = THREE.LinearFilter;
        this.fieldTexture.magFilter = THREE.LinearFilter;
        this.fieldTexture.wrapS = THREE.ClampToEdgeWrapping;
        this.fieldTexture.wrapT = THREE.ClampToEdgeWrapping;
        this.fieldTexture.generateMipmaps = false;
        this.fieldTexture.needsUpdate = true;

        this.revision = 0;
        this.lastContestedSignature = '';
        this.lastTopologySignature = '';
        this.lastRebuildElapsedSec = -Infinity;

        // 预分配复用缓冲区与脏包围盒追踪，避免 60FPS 热路径高频分配 16 万级数组/字符串
        this._rawSignedGrid = new Float32Array(totalCells);
        this._rawSignedGrid.fill(NaN);
        this._contestedEntryIdxGrid = new Int16Array(totalCells);
        this._contestedEntryIdxGrid.fill(-1);
        this._smoothedSignedScratch = new Float32Array(totalCells);
        this._smoothedSignedScratch.fill(NaN);
        this._regionOwnerIdx = new Int16Array(regionIds.length);
        this._allowedRegionMask = new Uint8Array(Math.max(1, regionIds.length));
        this._pairTargetMask = new Uint8Array(Math.max(1, regionIds.length));
        this._pairBridgeOwnerMask = new Uint8Array(Math.max(1, regionIds.length));
        this._contestedEntryMask = new Uint8Array(Math.max(64, regionIds.length * 2));
        this._defenderOwnerMask = new Uint8Array(Math.max(64, regionIds.length * 2 + 16));
        this._entryCountByRIdx = new Int16Array(regionIds.length);
        this._pairEntryByRIdx = new Int16Array(regionIds.length);
        this._pairPhiScratch = new Float32Array(totalCells);
        this._pairValidScratch = new Uint8Array(totalCells);
        this._dirtyBBoxes = [];
        this._lastActiveEntries = [];

        // 预建无向邻接索引表（结合 campaignMap.adjacencyById 与共享矢量边界弧），用于零开销定位中立战线连续桥接邻省
        this._neighborsByRIdx = Array.from({ length: regionIds.length }, () => new Set());
        const adjById = campaignMap?.adjacencyById || null;
        if (adjById) {
            for (let i = 0; i < regionIds.length; i += 1) {
                const nbs = adjById[regionIds[i]];
                if (!Array.isArray(nbs)) continue;
                for (let j = 0; j < nbs.length; j += 1) {
                    const nbIdx = this.regionIndexById.get(nbs[j]);
                    if (Number.isInteger(nbIdx) && nbIdx !== i) {
                        this._neighborsByRIdx[i].add(nbIdx);
                        this._neighborsByRIdx[nbIdx].add(i);
                    }
                }
            }
        }
        if (Array.isArray(this.sharedBorderArcs)) {
            for (let a = 0; a < this.sharedBorderArcs.length; a += 1) {
                const arc = this.sharedBorderArcs[a];
                const rL = this.regionIndexById.get(arc?.leftId);
                const rR = this.regionIndexById.get(arc?.rightId);
                if (Number.isInteger(rL) && Number.isInteger(rR) && rL !== rR) {
                    this._neighborsByRIdx[rL].add(rR);
                    this._neighborsByRIdx[rR].add(rL);
                }
            }
        }

        this.resetFieldData();
        this._buildRaster();
    }

    resetFieldData() {
        const d = this.fieldData;
        for (let i = 0; i < d.length; i += 4) {
            d[i] = 255;     // R: +1.0 (完全未占领)
            d[i + 1] = 0;   // G: 0 (非交火)
            d[i + 2] = 0;   // B: 攻方槽位索引 (0..3 -> 0, 85, 170, 255)
            d[i + 3] = 255; // A: 255=战争占领斜纹, 0=和平分治实色
        }
        if (this._rawSignedGrid) this._rawSignedGrid.fill(NaN);
        if (this._contestedEntryIdxGrid) this._contestedEntryIdxGrid.fill(-1);
        if (this._dirtyBBoxes) this._dirtyBBoxes.length = 0;
    }

    _clearDirtyCells() {
        if (this._dirtyBBoxes.length === 0) return;
        const W = this.width;
        const d = this.fieldData;
        const rawSignedGrid = this._rawSignedGrid;
        const contestedEntryIdxGrid = this._contestedEntryIdxGrid;
        for (let b = 0; b < this._dirtyBBoxes.length; b += 1) {
            const { x0, y0, x1, y1 } = this._dirtyBBoxes[b];
            for (let gy = y0; gy <= y1; gy += 1) {
                const gRow = gy * W;
                for (let gx = x0; gx <= x1; gx += 1) {
                    const gIdx = gRow + gx;
                    rawSignedGrid[gIdx] = NaN;
                    contestedEntryIdxGrid[gIdx] = -1;
                    const p4 = gIdx * 4;
                    d[p4] = 255;
                    d[p4 + 1] = 0;
                    d[p4 + 2] = 0;
                    d[p4 + 3] = 255;
                }
            }
        }
        this._dirtyBBoxes.length = 0;
    }

    /**
     * 查询和平分治领土内任意平面坐标的真实归属势力（供静态矢量国界无缝拼接使用）。
     */
    getEffectiveOwnerAtPlane(px, py, regionIdx, fallbackOwner = '') {
        if (!Number.isInteger(regionIdx) || !this._lastActiveEntries?.length) {
            return fallbackOwner;
        }
        const W = this.width;
        const H = this.height;
        const gx = Math.max(0, Math.min(W - 1, Math.floor(px * W)));
        const gy = Math.max(0, Math.min(H - 1, Math.floor(py * H)));
        const grid = this.regionGrid;
        const cGrid = this._contestedEntryIdxGrid;
        const sGrid = this._rawSignedGrid;
        const entries = this._lastActiveEntries;

        const probe = (nx, ny) => {
            if (nx < 0 || nx >= W || ny < 0 || ny >= H) return null;
            const idx = ny * W + nx;
            if (grid[idx] !== regionIdx) return null;
            const cIdx = cGrid[idx];
            if (cIdx >= 0 && entries[cIdx] && (entries[cIdx].isPartitioned || sGrid[idx] < 0)) {
                return entries[cIdx].invaderId || fallbackOwner;
            }
            return null;
        };

        const direct = probe(gx, gy);
        if (direct !== null) return direct;
        for (let r = 1; r <= 3; r += 1) {
            for (let dy = -r; dy <= r; dy += 1) {
                for (let dx = -r; dx <= r; dx += 1) {
                    if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                    const hit = probe(gx + dx, gy + dy);
                    if (hit !== null) return hit;
                }
            }
        }
        return fallbackOwner;
    }

    _buildRaster() {
        return buildRaster(this);
    }

    getOrComputeAdvanceField(...args) {
        return getOrComputeAdvanceField(this, ...args);
    }

    /**
     * 每帧同步所有活跃交战战线与静态敌对边界，更新 GPU 距离场纹理与 3D 双轨丝带曲线。
     */
    sync({ territories = {}, factions = {}, sandbox = {}, diplomaticTies = null, coalitionTarget = null, motionState = null, elapsedSec = 0 }) {
        const { activeEntries, activePairsSet, entryCountByRIdx } = collectActiveRegionFronts({ frontline: this, sandbox, motionState, territories, factions });

        // 1.5 将同一阵营对 (fLeft|fRight) 交战团簇内部的连接省界，以及同一势力对相邻中立省的己方桥接省界（如凤浦|朔屯）加入 activePairsSet，
        // 防止静态边在连续战线下方重复画线
        const contestedByFactionPair = new Map();
        for (let idx = 0; idx < activeEntries.length; idx += 1) {
            const e = activeEntries[idx];
            if (e.isPartitioned) continue;
            if (!e.ownerId && e.invaderId) {
                const nbs = this._neighborsByRIdx[e.rIdx];
                if (nbs) {
                    nbs.forEach((nbIdx) => {
                        const nbT = territories[this.regionIds[nbIdx]];
                        if (nbT && (nbT.owner === e.invaderId || Number(nbT.partitionByFactionId?.[e.invaderId]) > 0.01)) {
                            const a = Math.min(e.rIdx, nbIdx);
                            const b = Math.max(e.rIdx, nbIdx);
                            activePairsSet.add(`${a}:${b}`);
                        }
                    });
                }
                continue;
            }
            if (!e.invaderId || !e.ownerId || e.invaderId === e.ownerId) continue;
            const fL = e.invaderId < e.ownerId ? e.invaderId : e.ownerId;
            const fR = e.invaderId < e.ownerId ? e.ownerId : e.invaderId;
            const pk = `${fL}|${fR}`;
            let grp = contestedByFactionPair.get(pk);
            if (!grp) {
                grp = new Set();
                contestedByFactionPair.set(pk, grp);
            }
            grp.add(e.rIdx);
            e.sourceIndices.forEach((sIdx) => grp.add(sIdx));
        }
        contestedByFactionPair.forEach((regSet) => {
            if (regSet.size <= 2) return;
            const arr = [...regSet];
            for (let i = 0; i < arr.length; i += 1) {
                for (let j = i + 1; j < arr.length; j += 1) {
                    const a = Math.min(arr[i], arr[j]);
                    const b = Math.max(arr[i], arr[j]);
                    activePairsSet.add(`${a}:${b}`);
                }
            }
        });

        const diploState = {
            factions,
            diplomaticTies: diplomaticTies || {},
            coalitionTarget: coalitionTarget || null,
            totalWarSandbox: { diplomacy: sandbox?.diplomacy || null },
        };

        // 2. 签名变更检查（含外交交战状态与和平分治标志）
        let topologySig = '';
        let sig = '';
        for (let i = 0; i < activeEntries.length; i += 1) {
            const e = activeEntries[i];
            const srcKey = e.sourceIndices.join('.');
            const topoPart = `${e.rIdx}:${e.invaderRank}:${e.invaderId}:${e.ownerId || ''}:${e.isPartitioned ? 'P' : 'C'}:${e.isActiveCombat ? 1 : 0}:${srcKey}`;
            topologySig = i === 0 ? topoPart : `${topologySig}|${topoPart}`;
            let secKey = '';
            if (e.sectorRatios) {
                for (let s = 0; s < e.sectorRatios.length; s += 1) {
                    const q = Math.round(e.sectorRatios[s] * 50);
                    secKey = s === 0 ? `${q}` : `${secKey},${q}`;
                }
            }
            const fullPart = `${e.rIdx}:${e.invaderRank}:${e.isPartitioned ? 'P' : 'C'}:${e.isActiveCombat ? 1 : 0}:${Math.round(e.ratio * 50)}:${secKey}:${srcKey}:${Math.round(e.momentum * 10)}:${Math.round(e.cohesion * 10)}`;
            sig = i === 0 ? fullPart : `${sig}|${fullPart}`;
        }
        const prevStaticSig = this.staticHostileSignature;
        if (sig === this.lastContestedSignature) {
            this._syncStaticHostileBorders(territories, factions, activePairsSet, sandbox?.diplomacy || null, diplomaticTies, coalitionTarget);
            if (this.staticHostileSignature !== prevStaticSig) {
                this.revision += 1;
            }
            return;
        }
        const isContinuousAnim = Number.isFinite(elapsedSec) && elapsedSec > 0 && this.lastTopologySignature !== '';
        if (
            isContinuousAnim
            && topologySig === this.lastTopologySignature
            && (elapsedSec - this.lastRebuildElapsedSec) < 0.095
        ) {
            this._syncStaticHostileBorders(territories, factions, activePairsSet, sandbox?.diplomacy || null, diplomaticTies, coalitionTarget);
            if (this.staticHostileSignature !== prevStaticSig) {
                this.revision += 1;
            }
            return;
        }
        this.lastContestedSignature = sig;
        this.lastTopologySignature = topologySig;
        if (Number.isFinite(elapsedSec) && elapsedSec > 0) {
            this.lastRebuildElapsedSec = elapsedSec;
        }
        this.revision += 1;

        this._clearDirtyCells();
        this.activeFrontCurves = [];
        this.activeFrontMetaByTerritoryId.clear();
        this._lastActiveEntries = activeEntries;

        const W = this.width;
        const H = this.height;
        const d = this.fieldData;
        const grid = this.regionGrid;

        const { rawSignedGrid, contestedEntryIdxGrid, entryAdvFields } = writeContestedFrontCells({ frontline: this, activeEntries, W, H, d, grid });

        // 在像素实控场写入完成后再同步静态势力边界，使分治省外缘能够逐段精确查询真实归属像素并无缝融合本土！
        this._syncStaticHostileBorders(territories, factions, activePairsSet, sandbox?.diplomacy || null, diplomaticTies, coalitionTarget);

        const subCurvesByEntryIdx = drawTheaterFrontlineContours({ frontline: this, territories, activeEntries, W, H, diploState, entryAdvFields, grid, contestedEntryIdxGrid, rawSignedGrid, entryCountByRIdx, factions });

        publishRegionFrontlineCurves({ frontline: this, activeEntries, entryAdvFields, subCurvesByEntryIdx });

        this.fieldTexture.needsUpdate = true;
    }

    _syncStaticHostileBorders(...args) {
        return syncStaticHostileBorders(this, ...args);
    }

    getAllFrontlineCurves() {
        return [...this.staticHostileLines, ...this.activeFrontCurves];
    }

    dispose() {
        this.fieldTexture?.dispose();
        this.advanceFieldCache.clear();
    }
}
