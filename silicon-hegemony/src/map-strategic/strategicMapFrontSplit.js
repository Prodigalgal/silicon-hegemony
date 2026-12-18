/**
 * @file strategicMapFrontSplit.js
 * @description 将被部分侵蚀/争夺中的战区多边形按进攻方位与实际侵蚀占比精准切片，
 *              在素板地图上以 60 FPS 平滑动画渲染侵入突出部、流动交火斜纹、发光推进锯齿与崩塌冲击波。
 */

import { planeToScreen } from '@silicon-hegemony/core/strategic/strategicMapProjection.js';
import { hexToRgba } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';

export {
    resolveBestContestedOccupation,
    computeAdvanceDirection,
} from '@silicon-hegemony/core/strategic/strategicMapFrontMath.js';
import { computeAdvanceDirection } from '@silicon-hegemony/core/strategic/strategicMapFrontMath.js';

function polygonSignedArea(poly = []) {
    let area = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
        area += (poly[j][0] * poly[i][1]) - (poly[i][0] * poly[j][1]);
    }
    return Math.abs(area) * 0.5;
}

function clipSinglePolygonHalfPlane(poly, dx, dy, cutU, keepLessEqual = true) {
    if (!Array.isArray(poly) || poly.length < 3) return [];
    const output = [];
    const sign = keepLessEqual ? 1 : -1;

    const isInside = (pt) => (pt[0] * dx + pt[1] * dy) * sign <= cutU * sign + 1e-9;
    const intersect = (a, b) => {
        const ua = a[0] * dx + a[1] * dy;
        const ub = b[0] * dx + b[1] * dy;
        const denom = ub - ua;
        if (Math.abs(denom) < 1e-10) return a;
        const t = Math.max(0, Math.min(1, (cutU - ua) / denom));
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    };

    for (let i = 0; i < poly.length; i += 1) {
        const current = poly[i];
        const prev = poly[(i + poly.length - 1) % poly.length];
        const currIn = isInside(current);
        const prevIn = isInside(prev);

        if (currIn) {
            if (!prevIn) output.push(intersect(prev, current));
            output.push(current);
        } else if (prevIn) {
            output.push(intersect(prev, current));
        }
    }
    return output.length >= 3 ? output : [];
}

function extractCutSegmentsOnPolygons(rings, dx, dy, cutU) {
    const segs = [];
    rings.forEach((poly) => {
        if (!Array.isArray(poly) || poly.length < 3) return;
        const hits = [];
        for (let i = 0; i < poly.length; i += 1) {
            const a = poly[i];
            const b = poly[(i + 1) % poly.length];
            const ua = a[0] * dx + a[1] * dy - cutU;
            const ub = b[0] * dx + b[1] * dy - cutU;
            if ((ua <= 0 && ub > 0) || (ua > 0 && ub <= 0)) {
                const t = Math.max(0, Math.min(1, Math.abs(ua) / (Math.abs(ua - ub) || 1e-10)));
                hits.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
        if (hits.length >= 2) {
            const tx = -dy;
            const ty = dx;
            hits.sort((p, q) => (p[0] * tx + p[1] * ty) - (q[0] * tx + q[1] * ty));
            for (let k = 0; k + 1 < hits.length; k += 2) {
                segs.push([hits[k], hits[k + 1]]);
            }
        }
    });
    return segs;
}

export function splitRegionPolygonsByRatio(region, ratio, advanceDir) {
    const rings = Array.isArray(region?.polygons) && region.polygons.length > 0
        ? region.polygons
        : (region?.polygon ? [region.polygon] : []);
    if (rings.length === 0) return null;

    const [dx, dy] = advanceDir || [1, 0];
    let uMin = Infinity;
    let uMax = -Infinity;
    let totalArea = 0;

    rings.forEach((poly) => {
        totalArea += polygonSignedArea(poly);
        for (let i = 0; i < poly.length; i += 1) {
            const u = poly[i][0] * dx + poly[i][1] * dy;
            if (u < uMin) uMin = u;
            if (u > uMax) uMax = u;
        }
    });

    if (totalArea <= 1e-9 || uMax - uMin <= 1e-6) return null;

    let lo = uMin;
    let hi = uMax;
    const targetArea = totalArea * Math.max(0.015, Math.min(0.99, ratio));

    for (let iter = 0; iter < 9; iter += 1) {
        const mid = (lo + hi) * 0.5;
        let leftArea = 0;
        for (let r = 0; r < rings.length; r += 1) {
            const clipped = clipSinglePolygonHalfPlane(rings[r], dx, dy, mid, true);
            if (clipped.length >= 3) leftArea += polygonSignedArea(clipped);
        }
        if (leftArea < targetArea) lo = mid;
        else hi = mid;
    }

    const cutU = (lo + hi) * 0.5;
    const invaderPolys = rings
        .map((r) => clipSinglePolygonHalfPlane(r, dx, dy, cutU, true))
        .filter((r) => r.length >= 3);
    const cutSegments = extractCutSegmentsOnPolygons(rings, dx, dy, cutU);

    return { invaderPolys, cutSegments, cutU };
}

function tracePolyListPath(ctx, polyList, vp) {
    ctx.beginPath();
    polyList.forEach((poly) => {
        if (!Array.isArray(poly) || poly.length < 3) return;
        for (let i = 0; i < poly.length; i += 1) {
            const [sx, sy] = planeToScreen(poly[i][0], poly[i][1], vp);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
    });
}

export function renderDynamicContestedFrontlines(ctx, vp, {
    campaignMap,
    territories = {},
    factions = {},
    motionState = null,
    theme,
    elapsedSec = 0,
    isDenseWorld = false,
}) {
    if (!campaignMap?.regionsById || !motionState) return;
    if (isDenseWorld && vp.zoom < 1.15) return;

    motionState.fronts.forEach((front, tid) => {
        const region = campaignMap.regionsById[tid];
        if (!region || front.ratio < 0.02) return;
        const fromRegion = front.sourceTerritoryId ? campaignMap.regionsById[front.sourceTerritoryId] : null;
        drawContestedSalientOverlay(ctx, vp, {
            region,
            fromRegion,
            ratio: front.ratio,
            cohesion: front.cohesion,
            invaderColor: factions[front.invaderId]?.color || front.invaderColor || theme.assaultArrow,
            theme,
            elapsedSec,
        });
    });

    motionState.breakthroughs.forEach((flash, tid) => {
        const region = campaignMap.regionsById[tid];
        if (!region) return;
        const progress = Math.max(0, Math.min(1, (elapsedSec - flash.startedAtSec) / 1.55));
        drawBreakthroughShockwave(ctx, vp, {
            region,
            progress,
            color: flash.color || territories[tid]?.color || theme.assaultArrow,
            collapsed: flash.collapsed,
            theme,
        });
    });
}

export function drawContestedSalientOverlay(ctx, vp, {
    region,
    fromRegion = null,
    ratio,
    cohesion = 1,
    invaderColor = '#c8232c',
    theme,
    elapsedSec = 0,
}) {
    const dir = computeAdvanceDirection(fromRegion, region);
    const split = splitRegionPolygonsByRatio(region, ratio, dir);
    if (!split || split.invaderPolys.length === 0) return;

    const isCritical = cohesion <= 0.42;
    const pulseWave = 0.5 + 0.5 * Math.sin(elapsedSec * (isCritical ? 6.5 : 3.8));
    const frontAccent = isCritical ? '#f59e0b' : invaderColor;

    // 1. 侵蚀突出部动态填充 + 缓缓前推的作战斜纹
    ctx.save();
    tracePolyListPath(ctx, split.invaderPolys, vp);
    ctx.fillStyle = hexToRgba(invaderColor, (theme.key === 'paper_staff' ? 0.30 : 0.34) + pulseWave * 0.06);
    ctx.fill();

    ctx.clip();
    ctx.strokeStyle = hexToRgba(invaderColor, theme.key === 'paper_staff' ? 0.34 : 0.42);
    ctx.lineWidth = 1.15;
    const bbox = region.bbox || [region.planeX - 0.12, region.planeY - 0.12, region.planeX + 0.12, region.planeY + 0.12];
    const [x0, y0] = planeToScreen(bbox[0], bbox[1], vp);
    const [x1, y1] = planeToScreen(bbox[2], bbox[3], vp);
    const spanH = Math.max(40, y1 - y0);
    const drift = (elapsedSec * 14) % 8;
    ctx.beginPath();
    for (let x = x0 - spanH - 8 + drift; x <= x1 + spanH + 8; x += 8) {
        ctx.moveTo(x, y0 - 4);
        ctx.lineTo(x + spanH, y1 + 4);
    }
    ctx.stroke();
    ctx.restore();

    // 2. 柔顺前弧战线光晕 + 动态推进箭头齿牙 + 交火火花微光
    if (split.cutSegments.length > 0) {
        const [adx, ady] = dir;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        split.cutSegments.forEach(([a, b], segIdx) => {
            const [ax, ay] = planeToScreen(a[0], a[1], vp);
            const [bx, by] = planeToScreen(b[0], b[1], vp);
            const len = Math.hypot(bx - ax, by - ay);
            if (len < 5) return;

            const midX = (ax + bx) * 0.5;
            const midY = (ay + by) * 0.5;
            // 沿进攻方向略微向前鼓起的矛头弧线，比生硬直线更具战役包抄感
            const bow = Math.min(7, len * 0.12) * (0.88 + pulseWave * 0.24);
            const ctrlX = midX + adx * bow;
            const ctrlY = midY + ady * bow;

            // 外发光缓冲帯
            ctx.strokeStyle = hexToRgba(frontAccent, isCritical ? 0.38 : 0.24);
            ctx.lineWidth = isCritical ? 7.5 : 5.5;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.quadraticCurveTo(ctrlX, ctrlY, bx, by);
            ctx.stroke();

            // 锐利前沿主战线
            ctx.strokeStyle = hexToRgba(frontAccent, 0.94);
            ctx.lineWidth = isCritical ? 2.5 : 2.0;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.quadraticCurveTo(ctrlX, ctrlY, bx, by);
            ctx.stroke();

            // 沿曲线分布的动态前突锯齿与交火闪烁火星
            const chevronCount = Math.max(2, Math.min(7, Math.floor(len / 14)));
            const marchOffset = ((elapsedSec * 0.55) % 1) / chevronCount;
            const tx = (bx - ax) / len;
            const ty = (by - ay) / len;

            for (let c = 0; c < chevronCount; c += 1) {
                const u = Math.min(0.92, Math.max(0.08, (c + 0.5) / chevronCount + (marchOffset - 0.5 / chevronCount) * 0.35));
                const omt = 1 - u;
                const px = omt * omt * ax + 2 * omt * u * ctrlX + u * u * bx;
                const py = omt * omt * ay + 2 * omt * u * ctrlY + u * u * by;

                const tipLen = 3.8 + pulseWave * 1.4;
                ctx.strokeStyle = isCritical ? '#fef08a' : '#ffffff';
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.moveTo(px - tx * 2.8, py - ty * 2.8);
                ctx.lineTo(px + adx * tipLen, py + ady * tipLen);
                ctx.lineTo(px + tx * 2.8, py + ty * 2.8);
                ctx.stroke();

                // 微小交火曳光闪点
                const sparkPhase = Math.max(0, Math.sin(elapsedSec * 9.5 + segIdx * 2.3 + c * 1.7));
                if (sparkPhase > 0.35) {
                    ctx.fillStyle = hexToRgba(isCritical ? '#fde047' : '#fff7ed', sparkPhase * 0.9);
                    ctx.beginPath();
                    ctx.arc(px + adx * (tipLen + 1.5), py + ady * (tipLen + 1.5), 1.6 + sparkPhase * 1.1, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        });
        ctx.restore();
    }
}

function drawBreakthroughShockwave(ctx, vp, { region, progress, color, collapsed, theme }) {
    const fade = Math.pow(1 - progress, 1.8);
    if (fade <= 0.01) return;

    const rings = Array.isArray(region?.polygons) && region.polygons.length > 0
        ? region.polygons
        : (region?.polygon ? [region.polygon] : []);
    if (rings.length === 0) return;

    const [cx, cy] = planeToScreen(region.planeX, region.planeY, vp);
    const waveColor = collapsed ? '#f59e0b' : color;

    ctx.save();
    tracePolyListPath(ctx, rings, vp);
    ctx.fillStyle = hexToRgba(waveColor, fade * (theme.key === 'paper_staff' ? 0.32 : 0.38));
    ctx.fill();

    ctx.strokeStyle = hexToRgba(waveColor, fade * 0.85);
    ctx.lineWidth = 2.4 * fade + 0.6;
    const radius = 10 + progress * 44;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    if (collapsed) {
        ctx.strokeStyle = hexToRgba('#fef08a', fade * 0.78);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(cx, cy, radius * 1.38, 0, Math.PI * 2);
        ctx.stroke();
    }
    ctx.restore();
}
