/**
 * @file strategicMapProjection.js
 * @description 战役素板视口正射投影、相机缩放变换、多边形命中测试与贝塞尔曲线几何工具。
 */

export function createViewportMetrics(width, height, camera = {}) {
    const safeWidth = Math.max(200, Number(width) || 1280);
    const safeHeight = Math.max(200, Number(height) || 800);
    const zoom = Math.max(0.65, Math.min(4.5, Number(camera.zoom) || 1));
    const panX = Number(camera.panX) || 0;
    const panY = Number(camera.panY) || 0;
    const aspectScale = Math.min(safeWidth * 0.92 / 1.6, safeHeight * 0.88);
    const baseWidth = aspectScale * 1.6 * zoom;
    const baseHeight = aspectScale * zoom;
    const originX = safeWidth * 0.5 - baseWidth * 0.5 + panX;
    const originY = safeHeight * 0.5 - baseHeight * 0.5 + panY;

    return {
        width: safeWidth,
        height: safeHeight,
        zoom,
        panX,
        panY,
        baseSize: aspectScale * zoom,
        baseWidth,
        baseHeight,
        originX,
        originY,
    };
}

export function planeToScreen(px, py, vp) {
    return [
        vp.originX + px * (vp.baseWidth ?? vp.baseSize),
        vp.originY + py * (vp.baseHeight ?? vp.baseSize),
    ];
}

export function screenToPlane(sx, sy, vp) {
    const w = vp?.baseWidth ?? vp?.baseSize ?? 0;
    const h = vp?.baseHeight ?? vp?.baseSize ?? 0;
    if (!vp || w <= 0 || h <= 0) return [0.5, 0.5];
    return [
        (sx - vp.originX) / w,
        (sy - vp.originY) / h,
    ];
}

export function pointInPolygon(px, py, polygon = []) {
    if (!Array.isArray(polygon) || polygon.length < 3) return false;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
        const xi = polygon[i][0];
        const yi = polygon[i][1];
        const xj = polygon[j][0];
        const yj = polygon[j][1];
        const intersect = ((yi > py) !== (yj > py))
            && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

export function pickCampaignRegionAtPlane(campaignMap, px, py) {
    if (!campaignMap?.regionsById) return null;
    if (px < 0 || px > 1 || py < 0 || py > 1) return null;

    const regions = Object.values(campaignMap.regionsById);
    for (let i = 0; i < regions.length; i += 1) {
        const region = regions[i];
        const bbox = region.bbox;
        if (bbox && (px < bbox[0] || px > bbox[2] || py < bbox[1] || py > bbox[3])) {
            continue;
        }
        const rings = Array.isArray(region.polygons) && region.polygons.length > 0
            ? region.polygons
            : (region.polygon ? [region.polygon] : []);
        for (let r = 0; r < rings.length; r += 1) {
            if (pointInPolygon(px, py, rings[r])) {
                return region.id;
            }
        }
    }
    return null;
}

export function computeQuadraticControlPoint(ax, ay, bx, by, bendRatio = 0.16) {
    const mx = (ax + bx) * 0.5;
    const my = (ay + by) * 0.5;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    return [mx + nx * len * bendRatio, my + ny * len * bendRatio];
}

export function sampleQuadraticBezier(a, ctrl, b, t) {
    const mt = 1 - t;
    return [
        mt * mt * a[0] + 2 * mt * t * ctrl[0] + t * t * b[0],
        mt * mt * a[1] + 2 * mt * t * ctrl[1] + t * t * b[1],
    ];
}

export function sampleQuadraticTangent(a, ctrl, b, t) {
    const mt = 1 - t;
    const tx = 2 * mt * (ctrl[0] - a[0]) + 2 * t * (b[0] - ctrl[0]);
    const ty = 2 * mt * (ctrl[1] - a[1]) + 2 * t * (b[1] - ctrl[1]);
    const len = Math.hypot(tx, ty) || 1;
    return [tx / len, ty / len];
}

export function zoomToPercent(zoom) {
    return Math.round(((Math.max(0.65, Math.min(4.5, zoom)) - 0.65) / (4.5 - 0.65)) * 100);
}

export function percentToZoom(percent) {
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    return 0.65 + (clamped / 100) * (4.5 - 0.65);
}
