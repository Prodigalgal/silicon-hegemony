/**
 * @file webglTileBorderLayer.js
 * @description 路线 A 精确矢量微地块边界与动态战线抽取器：
 *              直接沿 `campaignMap.tileBorders` 共享 Voronoi 矢量边实时拼接全图势力国界、
 *              中立推进前沿、战时红蓝对峙线与活跃交火战线丝带，
 *              彻底消除光栅锯齿、三岔口裂缝、跨界串色与停火后残留斜纹。
 */

import { areFactionsAllied, isAtWar } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { LAND_SEAM_BASE_Y, parseHexRgb255 } from './webglSandtableLayout.js';
import { stitchDirectedSegments } from './webglFrontlineContours.js';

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

export class WebglTileBorderEngine {
    constructor(campaignMap, tileElevById = {}, sampleBorderElevFn = null) {
        this.campaignMap = campaignMap;
        this.tileElevById = tileElevById || {};
        this.sampleBorderElevFn = sampleBorderElevFn || null;
        this.width = 1;
        this.height = 1;
        this.regionGrid = null;
        this.regionIds = campaignMap?.tileIds || [];
        this.activeFrontLines = [];
        this.staticHostileLines = [];
        this.revision = 0;
        this._lastSyncSig = '';
    }

    getAllFrontlineCurves() {
        return [...this.staticHostileLines, ...this.activeFrontLines];
    }

    sync({
        tacticalTiles = null,
        factions = {},
        sandbox = {},
        diplomaticTies = null,
        coalitionTarget = null,
    } = {}) {
        const ownerByTileId = tacticalTiles?.ownerByTileId;
        const tileBorders = this.campaignMap?.tileBorders;
        const tilesById = this.campaignMap?.tilesById;
        if (!ownerByTileId || !Array.isArray(tileBorders) || !tilesById) {
            this.activeFrontLines = [];
            this.staticHostileLines = [];
            return;
        }

        const combatByTileId = tacticalTiles.combatByTileId || {};
        const combatEdgeSig = Object.keys(combatByTileId)
            .sort()
            .map((tid) => {
                const c = combatByTileId[tid];
                const srcs = Array.isArray(c?.sourceTileIds) ? c.sourceTileIds.join(',') : '';
                return `${tid}:${c?.attackerFactionId || ''}:${srcs}:${Math.round((Number(c?.momentum) || 0) * 4)}`;
            })
            .join(';');
        const warSig = resolveWarSignature(sandbox?.diplomacy, diplomaticTies, coalitionTarget);
        const colorSig = Object.keys(factions || {}).sort().map((id) => `${id}:${factions[id]?.color || ''}`).join(',');
        const ownerRev = tacticalTiles.ownerRevision ?? tacticalTiles.revision ?? 0;
        const sig = `${ownerRev}|${combatEdgeSig}|${warSig}|${colorSig}`;
        if (sig === this._lastSyncSig) return;
        this._lastSyncSig = sig;

        const diploState = {
            factions,
            diplomaticTies: diplomaticTies || {},
            coalitionTarget: coalitionTarget || null,
            totalWarSandbox: { diplomacy: sandbox?.diplomacy || null },
        };

        const activeBuckets = new Map();
        const staticBuckets = new Map();

        for (let i = 0; i < tileBorders.length; i += 1) {
            const b = tileBorders[i];
            const fL = ownerByTileId[b.leftId] ?? null;
            const fR = ownerByTileId[b.rightId] ?? null;
            if ((!fL && !fR) || fL === fR) continue;

            const tL = tilesById[b.leftId];
            const tR = tilesById[b.rightId];
            if (!tL || !tR) continue;

            // 确保方向向量 (a -> b) 左侧恒指向 leftId，右侧恒指向 rightId
            let ax = b.a[0];
            let ay = b.a[1];
            let bx = b.b[0];
            let by = b.b[1];
            const crossRight = (tR.planeX - tL.planeX) * (by - ay) - (tR.planeY - tL.planeY) * (bx - ax);
            if (crossRight < 0) {
                const tx = ax;
                const ty = ay;
                ax = bx;
                ay = by;
                bx = tx;
                by = ty;
            }

            const cL = combatByTileId[b.leftId] || null;
            const cR = combatByTileId[b.rightId] || null;
            const leftAttackingRight = Boolean(
                cR && fL && cR.attackerFactionId === fL
                && (!Array.isArray(cR.sourceTileIds) || cR.sourceTileIds.length === 0 || cR.sourceTileIds.includes(b.leftId)),
            );
            const rightAttackingLeft = Boolean(
                cL && fR && cL.attackerFactionId === fR
                && (!Array.isArray(cL.sourceTileIds) || cL.sourceTileIds.length === 0 || cL.sourceTileIds.includes(b.rightId)),
            );
            const isActiveCombat = leftAttackingRight || rightAttackingLeft;

            const eL = this.tileElevById[b.leftId] ?? LAND_SEAM_BASE_Y;
            const eR = this.tileElevById[b.rightId] ?? LAND_SEAM_BASE_Y;
            const elevAvg = (eL + eR) * 0.5;

            if (isActiveCombat) {
                const swap = rightAttackingLeft && !leftAttackingRight;
                const atkId = swap ? fR : fL;
                const defId = swap ? (fL || '') : (fR || '');
                const combat = swap ? cL : cR;
                const key = `act:${atkId}|${defId}`;
                let bucket = activeBuckets.get(key);
                if (!bucket) {
                    bucket = {
                        fLeft: atkId,
                        fRight: defId,
                        momentumSum: 0,
                        elevSum: 0,
                        cnt: 0,
                        segs: [],
                    };
                    activeBuckets.set(key, bucket);
                }
                bucket.momentumSum += Number(combat?.momentum ?? 0.3);
                bucket.elevSum += elevAvg;
                bucket.cnt += 1;
                bucket.segs.push(swap ? { ax: bx, ay: by, bx: ax, by: ay } : { ax, ay, bx, by });
                continue;
            }

            let borderStyle;
            let borderModeVal;
            let intensity;
            let fLeft;
            let fRight;
            let swap = false;

            if (fL && fR) {
                const war = isAtWar(diploState, fL, fR);
                const allied = !war && areFactionsAllied(diploState, fL, fR);
                borderStyle = war ? 'war_standoff' : (allied ? 'allied_national' : 'peace_national');
                borderModeVal = war ? 0.5 : 0.25;
                intensity = war ? 0.28 : (allied ? 0.06 : 0.14);
                swap = fL > fR;
                fLeft = swap ? fR : fL;
                fRight = swap ? fL : fR;
            } else {
                borderStyle = 'neutral_national';
                borderModeVal = 0.15;
                intensity = 0.08;
                swap = !fL && Boolean(fR);
                fLeft = fL || fR;
                fRight = '';
            }

            const key = `sta:${fLeft}|${fRight}|${borderStyle}`;
            let bucket = staticBuckets.get(key);
            if (!bucket) {
                bucket = {
                    fLeft,
                    fRight,
                    borderStyle,
                    borderModeVal,
                    intensity,
                    elevSum: 0,
                    cnt: 0,
                    segs: [],
                };
                staticBuckets.set(key, bucket);
            }
            bucket.elevSum += elevAvg;
            bucket.cnt += 1;
            bucket.segs.push(swap ? { ax: bx, ay: by, bx: ax, by: ay } : { ax, ay, bx, by });
        }

        const neutralRgb = [0, 0, 0];
        const nextActive = [];
        activeBuckets.forEach((bucket) => {
            const chains = stitchDirectedSegments(bucket.segs);
            const atkRgb = parseHexRgb255(factions[bucket.fLeft]?.color || '#dc2626');
            const defRgb = bucket.fRight ? parseHexRgb255(factions[bucket.fRight]?.color || '#2563eb') : neutralRgb;
            const avgElev = bucket.cnt > 0 ? bucket.elevSum / bucket.cnt : LAND_SEAM_BASE_Y;
            const avgMom = bucket.cnt > 0 ? bucket.momentumSum / bucket.cnt : 0.3;
            chains.forEach((chain, idx) => {
                if (chain.points.length < 2) return;
                nextActive.push({
                    curveKey: `tile_act:${bucket.fLeft}|${bucket.fRight}:${idx}`,
                    pairKey: `${bucket.fLeft}|${bucket.fRight}|active`,
                    points: chain.points,
                    closed: chain.closed,
                    elev: avgElev,
                    attackerRgb: atkRgb,
                    defenderRgb: defRgb,
                    momentum: Math.max(-1, Math.min(1, avgMom)),
                    intensity: 0.85,
                    cohesion: 0.72,
                    isActiveCombat: true,
                    borderStyle: 'active_combat',
                    borderModeVal: 1.0,
                });
            });
        });

        const nextStatic = [];
        staticBuckets.forEach((bucket) => {
            const chains = stitchDirectedSegments(bucket.segs);
            const leftRgb = parseHexRgb255(factions[bucket.fLeft]?.color || '#dc2626');
            const rightRgb = bucket.fRight ? parseHexRgb255(factions[bucket.fRight]?.color || '#2563eb') : neutralRgb;
            const avgElev = bucket.cnt > 0 ? bucket.elevSum / bucket.cnt : LAND_SEAM_BASE_Y;
            chains.forEach((chain, idx) => {
                if (chain.points.length < 2) return;
                nextStatic.push({
                    curveKey: `tile_sta:${bucket.fLeft}|${bucket.fRight}|${bucket.borderStyle}:${idx}`,
                    pairKey: `${bucket.fLeft}|${bucket.fRight}|${bucket.borderStyle}`,
                    points: chain.points,
                    closed: chain.closed,
                    elev: avgElev,
                    attackerRgb: leftRgb,
                    defenderRgb: rightRgb,
                    momentum: 0,
                    intensity: bucket.intensity,
                    cohesion: 1,
                    isActiveCombat: false,
                    borderStyle: bucket.borderStyle,
                    borderModeVal: bucket.borderModeVal,
                });
            });
        });

        this.activeFrontLines = nextActive;
        this.staticHostileLines = nextStatic;
        this.revision += 1;
    }

    dispose() {
        this.activeFrontLines = [];
        this.staticHostileLines = [];
        this.revision += 1;
    }
}
