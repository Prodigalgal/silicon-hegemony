import { areFactionsAllied, isAtWar, isTerritoryPartitioned } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { smoothPolylineChaikin, stitchDirectedSegments } from './webglFrontlineContours.js';
import { LAND_SEAM_BASE_Y, parseHexRgb255 } from './webglSandtableLayout.js';
import { extractVectorSharedBorders } from './webglTerrainBuilder.js';

function resolveDiplomacyWarSignature(diplomacy, diplomaticTies = null, coalitionTarget = null) {
    const rels = diplomacy?.relations;
    const parts = [];
    if (rels && typeof rels === 'object') {
        const keys = Object.keys(rels).sort();
        for (let i = 0; i < keys.length; i += 1) {
            const k = keys[i];
            const st = String(rels[k]?.state || rels[k]?.status || rels[k] || '').toLowerCase();
            if (st === 'war') parts.push(`w:${k}`);
        }
    }
    if (diplomaticTies && typeof diplomaticTies === 'object') {
        const fids = Object.keys(diplomaticTies).sort();
        for (let i = 0; i < fids.length; i += 1) {
            const fid = fids[i];
            const row = diplomaticTies[fid];
            if (!row || typeof row !== 'object') continue;
            const peers = Object.keys(row).sort();
            for (let j = 0; j < peers.length; j += 1) {
                const pid = peers[j];
                if (fid < pid && row[pid]?.type === 'MILITARY_ALLIANCE') {
                    parts.push(`a:${fid}:${pid}`);
                }
            }
        }
    }
    if (coalitionTarget) parts.push(`c:${coalitionTarget}`);
    return parts.join(',');
}

/**
     * 提取全图跨省势力边界与外缘国界（交战对峙 / 同盟友邻 / 和平国界 / 中立前沿），
     * 自动拼接为连续顺滑的双轨矢量边界线，避免光栅阶梯锯齿与交战中心重叠画线。
     */
export function syncStaticHostileBorders(runtime, territories, factions, activePairsSet, diplomacy = null, diplomaticTies = null, coalitionTarget = null) {
    const ownerByIdx = new Array(runtime.regionIds.length);
    const partitionedByIdx = new Uint8Array(runtime.regionIds.length);
    const sigParts = [];
    for (let i = 0; i < runtime.regionIds.length; i += 1) {
        const t = territories[runtime.regionIds[i]];
        const owner = t?.owner || '';
        ownerByIdx[i] = owner;
        if (isTerritoryPartitioned(t)) {
            partitionedByIdx[i] = 1;
            const partKey = Object.entries(t.partitionByFactionId || {})
                .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
                .map(([fid, sh]) => `${fid}=${Math.round((Number(sh) || 0) * 100)}`)
                .join(',');
            sigParts.push(`${i}:P(${partKey})`);
        } else if (owner) {
            sigParts.push(`${i}:${owner}`);
        }
    }
    const activeKey = [...activePairsSet].sort().join(',');
    const warSig = resolveDiplomacyWarSignature(diplomacy, diplomaticTies, coalitionTarget);
    const sig = `${sigParts.join(';')}|${activeKey}|${warSig}`;
    if (sig === runtime.staticHostileSignature) return;
    runtime.staticHostileSignature = sig;

    // 优先使用矢量共享边界（兼容 GeoJSON sharedBorderArcs 与 Voronoi campaignMap.borders 抽取结果）
    let sharedArcs = Array.isArray(runtime.sharedBorderArcs) && runtime.sharedBorderArcs.length > 0
        ? runtime.sharedBorderArcs
        : runtime.campaignMap?.sharedBorderArcs;
    if (!Array.isArray(sharedArcs) || sharedArcs.length === 0) {
        if (!runtime._cachedExtractedBorders && runtime.campaignMap) {
            runtime._cachedExtractedBorders = extractVectorSharedBorders(runtime.campaignMap).sharedBorderArcs;
        }
        sharedArcs = runtime._cachedExtractedBorders;
    }

    if (Array.isArray(sharedArcs) && sharedArcs.length > 0) {
        const vectorSegmentsByBucket = new Map();
        const diploState = {
            factions,
            diplomaticTies: diplomaticTies || {},
            coalitionTarget: coalitionTarget || null,
            totalWarSandbox: { diplomacy: diplomacy || null },
        };

        const pushBucketSegment = (fL, fR, ax, ay, bx, by, elevAvg) => {
            if ((!fL && !fR) || fL === fR) return;
            let borderStyle;
            let borderModeVal;
            let intensity;
            let fLeft;
            let fRight;
            let swap = false;

            if (fL && fR) {
                const war = diplomacy ? isAtWar(diploState, fL, fR) : true;
                const allied = !war && areFactionsAllied(diploState, fL, fR);
                borderStyle = war ? 'war_standoff' : (allied ? 'allied_national' : 'peace_national');
                borderModeVal = war ? 0.5 : 0.25;
                intensity = war ? 0.25 : (allied ? 0.06 : 0.12);
                swap = fL > fR;
                fLeft = swap ? fR : fL;
                fRight = swap ? fL : fR;
            } else {
                // 有一方为中立空白领土：始终将实控方固定在左侧 (v < 0)，中立侧固定在右侧 (v > 0)
                borderStyle = 'neutral_national';
                borderModeVal = 0.15;
                intensity = 0.08;
                swap = !fL && !!fR;
                fLeft = fL || fR;
                fRight = '';
            }

            const key = `${fLeft}|${fRight}|${borderStyle}`;
            let bucket = vectorSegmentsByBucket.get(key);
            if (!bucket) {
                bucket = {
                    fLeft,
                    fRight,
                    borderStyle,
                    borderModeVal,
                    intensity,
                    elevSum: 0,
                    elevCnt: 0,
                    segs: [],
                };
                vectorSegmentsByBucket.set(key, bucket);
            }
            bucket.elevSum += elevAvg;
            bucket.elevCnt += 1;
            if (!swap) {
                bucket.segs.push({ ax, ay, bx, by });
            } else {
                bucket.segs.push({ ax: bx, ay: by, bx: ax, by: ay });
            }
        };

        for (let a = 0; a < sharedArcs.length; a += 1) {
            const arc = sharedArcs[a];
            const pts = arc?.points;
            if (!Array.isArray(pts) || pts.length < 2) continue;
            const rL = runtime.regionIndexById.get(arc.leftId);
            const rR = runtime.regionIndexById.get(arc.rightId);
            if (!Number.isInteger(rL) || !Number.isInteger(rR)) continue;

            const pairKey = `${Math.min(rL, rR)}:${Math.max(rL, rR)}`;
            if (activePairsSet.has(pairKey)) continue;

            const eL = runtime.regionElevById[arc.leftId] ?? LAND_SEAM_BASE_Y;
            const eR = runtime.regionElevById[arc.rightId] ?? LAND_SEAM_BASE_Y;
            const elevAvg = (eL + eR) * 0.5;
            const leftPartitioned = partitionedByIdx[rL] === 1;
            const rightPartitioned = partitionedByIdx[rR] === 1;

            if (!leftPartitioned && !rightPartitioned) {
                const fL = ownerByIdx[rL];
                const fR = ownerByIdx[rR];
                if ((!fL && !fR) || fL === fR) continue;
                for (let i = 0; i < pts.length - 1; i += 1) {
                    pushBucketSegment(fL, fR, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], elevAvg);
                }
            } else {
                // 分治省外缘按逐段真实实控像素归属判定：蓝方分治区与蓝方本土无缝融合（不画假国界），绿方区与绿方本土无缝融合！
                for (let i = 0; i < pts.length - 1; i += 1) {
                    const ax = pts[i][0];
                    const ay = pts[i][1];
                    const bx = pts[i + 1][0];
                    const by = pts[i + 1][1];
                    const mx = (ax + bx) * 0.5;
                    const my = (ay + by) * 0.5;
                    const dx = bx - ax;
                    const dy = by - ay;
                    const segLen = Math.hypot(dx, dy) || 1;
                    // 左法线 (-dy, +dx) 指向 arc.leftId 内部，右法线 (+dy, -dx) 指向 arc.rightId 内部
                    const inset = 0.0045;
                    const effL = leftPartitioned && typeof runtime.getEffectiveOwnerAtPlane === 'function'
                        ? runtime.getEffectiveOwnerAtPlane(mx - (dy / segLen) * inset, my + (dx / segLen) * inset, rL, ownerByIdx[rL])
                        : ownerByIdx[rL];
                    const effR = rightPartitioned && typeof runtime.getEffectiveOwnerAtPlane === 'function'
                        ? runtime.getEffectiveOwnerAtPlane(mx + (dy / segLen) * inset, my - (dx / segLen) * inset, rR, ownerByIdx[rR])
                        : ownerByIdx[rR];
                    pushBucketSegment(effL, effR, ax, ay, bx, by, elevAvg);
                }
            }
        }

        const lines = [];
        const neutralRgb = [0, 0, 0];
        vectorSegmentsByBucket.forEach((bucket) => {
            const stitched = stitchDirectedSegments(bucket.segs);
            const leftRgb = parseHexRgb255(factions[bucket.fLeft]?.color || '#dc2626');
            const rightRgb = bucket.fRight
                ? parseHexRgb255(factions[bucket.fRight]?.color || '#2563eb')
                : neutralRgb;
            const avgElev = bucket.elevCnt > 0 ? bucket.elevSum / bucket.elevCnt : LAND_SEAM_BASE_Y;
            for (let i = 0; i < stitched.length; i += 1) {
                const chain = stitched[i];
                if (chain.points.length < 2) continue;
                lines.push({
                    curveKey: `sta:${bucket.fLeft}|${bucket.fRight}|${bucket.borderStyle}:${i}`,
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
            }
        });
        runtime.staticHostileLines = lines;
        return;
    }

    const W = runtime.width;
    const H = runtime.height;
    const grid = runtime.regionGrid;
    const segmentsByFactionPair = new Map();

    const pushEdge = (rA, rB, ax, ay, bx, by) => {
        const fA = ownerByIdx[rA];
        const fB = ownerByIdx[rB];
        if (!fA || !fB || fA === fB) return;
        const pairKey = `${Math.min(rA, rB)}:${Math.max(rA, rB)}`;
        if (activePairsSet.has(pairKey)) return;

        // 规范化势力对顺序（fLow 在左，fHigh 在右），使跨多省边线段可自动拼接成一条连续大阵线
        const swap = fA > fB;
        const fLeft = swap ? fB : fA;
        const fRight = swap ? fA : fB;
        const key = `${fLeft}|${fRight}`;
        let bucket = segmentsByFactionPair.get(key);
        if (!bucket) {
            bucket = { fLeft, fRight, elevSum: 0, elevCnt: 0, segs: [] };
            segmentsByFactionPair.set(key, bucket);
        }
        const eA = runtime.regionElevById[runtime.regionIds[rA]] ?? 0.65;
        const eB = runtime.regionElevById[runtime.regionIds[rB]] ?? 0.65;
        bucket.elevSum += Math.max(eA, eB);
        bucket.elevCnt += 1;

        if (swap) {
            bucket.segs.push({ ax: bx, ay: by, bx: ax, by: ay });
        } else {
            bucket.segs.push({ ax, ay, bx, by });
        }
    };

    for (let y = 0; y < H; y += 1) {
        const row = y * W;
        for (let x = 0; x < W; x += 1) {
            const r0 = grid[row + x];
            if (r0 < 0 || !ownerByIdx[r0]) continue;

            // 右邻边：左 r0，右 rRight；自上而下 (x+1, y) -> (x+1, y+1) 的右侧法线 (+dy, -dx) 指向 +x (rRight)
            if (x + 1 < W) {
                const rRight = grid[row + x + 1];
                if (rRight >= 0 && rRight !== r0) {
                    pushEdge(r0, rRight, (x + 1) / W, y / H, (x + 1) / W, (y + 1) / H);
                }
            }
            // 下邻边：上 r0，下 rDown；自右而左 (x+1, y+1) -> (x, y+1) 的右侧法线 (+dy, -dx) 指向 +y (rDown)
            if (y + 1 < H) {
                const rDown = grid[row + W + x];
                if (rDown >= 0 && rDown !== r0) {
                    pushEdge(r0, rDown, (x + 1) / W, (y + 1) / H, x / W, (y + 1) / H);
                }
            }
        }
    }

    const lines = [];
    segmentsByFactionPair.forEach((bucket) => {
        const stitched = stitchDirectedSegments(bucket.segs);
        const leftRgb = parseHexRgb255(factions[bucket.fLeft]?.color || '#dc2626');
        const rightRgb = parseHexRgb255(factions[bucket.fRight]?.color || '#2563eb');
        const avgElev = bucket.elevCnt > 0 ? bucket.elevSum / bucket.elevCnt : 0.72;

        for (let i = 0; i < stitched.length; i += 1) {
            const chain = stitched[i];
            if (chain.points.length < 3) continue;
            const smoothed = smoothPolylineChaikin(chain.points, { closed: chain.closed, iterations: 2 });
            lines.push({
                points: smoothed,
                closed: chain.closed,
                elev: avgElev,
                attackerRgb: leftRgb,
                defenderRgb: rightRgb,
                momentum: 0,
                intensity: 0.15,
                cohesion: 1,
                isActiveCombat: false,
            });
        }
    });
    runtime.staticHostileLines = lines;
}
