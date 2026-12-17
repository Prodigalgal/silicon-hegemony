/**
 * @file hexGridMath.js
 * @description 纯正尖顶六边形（Pointy-Top Axial Hex）数学与无变形网格核心库：
 *              1. 按三维沙盘实际宽高比在等距度量空间生成严格正六边形，
 *                 确保 3D 沙盘六条边长与 120° 夹角完全一致、零拉伸变形；
 *              2. 提供 O(1) 常数时间轴向坐标 (q, r) <-> 归一化平面坐标 (px, py) 互转与立方舍入；
 *              3. 直接基于 6 个标准方向生成严格共点共享边，零浮点错位、零三岔裂缝，
 *                 同时让 LLM / MCP AI 可直接以整数 (q, r) 与六角格距做精确空间推理。
 */

import { SANDTABLE_WORLD_W, SANDTABLE_WORLD_H } from '../physicalScale.js';

export const HEX_ASPECT = SANDTABLE_WORLD_W / SANDTABLE_WORLD_H;
const SQRT3 = Math.sqrt(3);

/**
 * 尖顶正六边形 6 个顺时针（屏幕 Y 轴向下）标准邻接方向。
 * 方向索引 k 严格对应多边形边 corner[k] -> corner[(k + 1) % 6]。
 */
export const HEX_DIRECTIONS = Object.freeze([
    Object.freeze({ dq: 1, dr: 0, code: 'E' }),
    Object.freeze({ dq: 0, dr: 1, code: 'SE' }),
    Object.freeze({ dq: -1, dr: 1, code: 'SW' }),
    Object.freeze({ dq: -1, dr: 0, code: 'W' }),
    Object.freeze({ dq: 0, dr: -1, code: 'NW' }),
    Object.freeze({ dq: 1, dr: -1, code: 'NE' }),
]);

const HEX_CORNER_COS = [];
const HEX_CORNER_SIN = [];
for (let i = 0; i < 6; i += 1) {
    const rad = (Math.PI / 3) * i - Math.PI / 6;
    HEX_CORNER_COS.push(Math.cos(rad));
    HEX_CORNER_SIN.push(Math.sin(rad));
}

function round5(v) {
    return Number((Number(v) || 0).toFixed(5));
}

export function makeHexKey(q, r) {
    return `${q},${r}`;
}

export function hexDistance(a, b) {
    if (!a || !b) return Infinity;
    const dq = (Number(a.q) || 0) - (Number(b.q) || 0);
    const dr = (Number(a.r) || 0) - (Number(b.r) || 0);
    return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) * 0.5;
}

export function axialToPlane(q, r, layout) {
    const R = layout.radius;
    const aspect = layout.aspect || HEX_ASPECT;
    const mx = R * SQRT3 * (q + r * 0.5);
    const my = R * 1.5 * r;
    return [
        round5((layout.originX ?? 0.5) + mx / aspect),
        round5((layout.originY ?? 0.5) + my),
    ];
}

export function axialRound(qf, rf) {
    const sf = -qf - rf;
    let q = Math.round(qf);
    let r = Math.round(rf);
    const s = Math.round(sf);
    const dq = Math.abs(q - qf);
    const dr = Math.abs(r - rf);
    const ds = Math.abs(s - sf);
    if (dq > dr && dq > ds) {
        q = -r - s;
    } else if (dr > ds) {
        r = -q - s;
    }
    return { q: q === 0 ? 0 : q, r: r === 0 ? 0 : r };
}

export function planeToAxial(px, py, layout) {
    const R = layout?.radius;
    if (!Number.isFinite(R) || R <= 0) return null;
    const aspect = layout.aspect || HEX_ASPECT;
    const mx = (px - (layout.originX ?? 0.5)) * aspect;
    const my = py - (layout.originY ?? 0.5);
    const qf = ((SQRT3 / 3) * mx - (1 / 3) * my) / R;
    const rf = ((2 / 3) * my) / R;
    return axialRound(qf, rf);
}

/**
 * 计算尖顶正六边形在归一化平面中的 6 个精确顶点（共享顶点由网格唯一量化键保证严格共点）。
 */
export function getHexPolygonPlane(q, r, layout) {
    const R = layout.radius;
    const aspect = layout.aspect || HEX_ASPECT;
    const ox = layout.originX ?? 0.5;
    const oy = layout.originY ?? 0.5;
    const mx = R * SQRT3 * (q + r * 0.5);
    const my = R * 1.5 * r;
    const pts = [];
    for (let k = 0; k < 6; k += 1) {
        pts.push([
            round5(ox + (mx + R * HEX_CORNER_COS[k]) / aspect),
            round5(oy + (my + R * HEX_CORNER_SIN[k])),
        ]);
    }
    return pts;
}

export function computeHexPlaneArea(layout) {
    const R = layout.radius;
    const aspect = layout.aspect || HEX_ASPECT;
    return (1.5 * SQRT3 * R * R) / aspect;
}

/**
 * O(1) 常数时间从归一化平面坐标拾取对应六角战术微地块。
 */
export function pickHexTileAtPlane(campaignMap, px, py) {
    const hexGrid = campaignMap?.hexGrid;
    const tilesById = campaignMap?.tilesById;
    if (!hexGrid?.tileIdByHexKey || !tilesById || !Number.isFinite(px) || !Number.isFinite(py)) {
        return null;
    }
    const ax = planeToAxial(px, py, hexGrid);
    if (!ax) return null;
    const tid = hexGrid.tileIdByHexKey[makeHexKey(ax.q, ax.r)];
    return tid ? (tilesById[tid] || null) : null;
}

/**
 * 生成覆盖归一化战役平面的完整规则六边形晶格（供程序地图海陆雕刻与聚省使用）。
 */
export function buildRegularHexLattice({
    targetLandCount = 456,
    fillRatio = 0.64,
    padX = 0.036,
    padY = 0.044,
    aspect = HEX_ASPECT,
} = {}) {
    const usableW = Math.max(0.2, 1 - padX * 2);
    const usableH = Math.max(0.2, 1 - padY * 2);
    const metricArea = usableW * aspect * usableH;
    const desiredTotal = Math.max(48, Math.round(targetLandCount / Math.max(0.35, Math.min(0.92, fillRatio))));
    const radius = Math.max(0.0085, Math.min(0.065, Math.sqrt(metricArea / (desiredTotal * 1.5 * SQRT3))));

    const layout = {
        orientation: 'pointy',
        radius: Number(radius.toFixed(6)),
        originX: 0.5,
        originY: 0.5,
        aspect: Number(aspect.toFixed(6)),
    };

    const maxHalfMetricX = (usableW * 0.5) * aspect - radius * SQRT3 * 0.48;
    const maxHalfMetricY = usableH * 0.5 - radius * 0.96;
    const rLimit = Math.ceil(maxHalfMetricY / (1.5 * radius)) + 1;
    const qSpan = Math.ceil(maxHalfMetricX / (SQRT3 * radius)) + 2;

    const cells = [];
    const indexByHexKey = new Map();
    const hexArea = computeHexPlaneArea(layout);

    for (let r = -rLimit; r <= rLimit; r += 1) {
        const my = 1.5 * radius * r;
        if (Math.abs(my) > maxHalfMetricY) continue;
        const qCenter = -Math.round(r * 0.5);
        for (let q = qCenter - qSpan; q <= qCenter + qSpan; q += 1) {
            const mx = SQRT3 * radius * (q + r * 0.5);
            if (Math.abs(mx) > maxHalfMetricX) continue;
            const px = 0.5 + mx / aspect;
            const py = 0.5 + my;
            if (px < padX || px > 1 - padX || py < padY || py > 1 - padY) continue;
            const index = cells.length;
            const hKey = makeHexKey(q, r);
            indexByHexKey.set(hKey, index);
            cells.push({
                index,
                q: q === 0 ? 0 : q,
                r: r === 0 ? 0 : r,
                hexKey: hKey,
                centroid: [round5(px), round5(py)],
                area: hexArea,
                polygon: getHexPolygonPlane(q, r, layout),
            });
        }
    }

    const neighborsByIndex = new Map(cells.map((c) => [c.index, new Set()]));
    const sharedEdges = [];

    for (let i = 0; i < cells.length; i += 1) {
        const cell = cells[i];
        const poly = cell.polygon;
        for (let dirIdx = 0; dirIdx < 6; dirIdx += 1) {
            const dir = HEX_DIRECTIONS[dirIdx];
            const nbKey = makeHexKey(cell.q + dir.dq, cell.r + dir.dr);
            const nbIdx = indexByHexKey.get(nbKey);
            if (nbIdx === undefined) continue;
            neighborsByIndex.get(cell.index).add(nbIdx);
            if (cell.index < nbIdx) {
                const a = poly[dirIdx];
                const b = poly[(dirIdx + 1) % 6];
                sharedEdges.push({
                    leftIndex: cell.index,
                    rightIndex: nbIdx,
                    a,
                    b,
                    dirCode: dir.code,
                });
            }
        }
    }

    return {
        cells,
        neighborsByIndex,
        sharedEdges,
        hexLayout: layout,
    };
}

/**
 * 返回以 (q0, r0) 为中心、半径为 ringRadius 的六角环全部轴向坐标。
 */
export function getHexRingCoords(q0, r0, ringRadius) {
    if (ringRadius <= 0) return [{ q: q0, r: r0 }];
    const out = [];
    // 从 SW 方向起步沿 6 条环边依次步进
    let q = q0 + HEX_DIRECTIONS[4].dq * ringRadius;
    let r = r0 + HEX_DIRECTIONS[4].dr * ringRadius;
    for (let side = 0; side < 6; side += 1) {
        const stepDir = HEX_DIRECTIONS[side];
        for (let step = 0; step < ringRadius; step += 1) {
            out.push({ q: q === 0 ? 0 : q, r: r === 0 ? 0 : r });
            q += stepDir.dq;
            r += stepDir.dr;
        }
    }
    return out;
}
