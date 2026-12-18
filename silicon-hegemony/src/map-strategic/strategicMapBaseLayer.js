/**
 * @file strategicMapBaseLayer.js
 * @description 渲染素板地图基底、战区制御色块晕染、前线锯齿防线、水系河流、铁路线与枢纽城市标记。
 */

import { planeToScreen } from '@silicon-hegemony/core/strategic/strategicMapProjection.js';
import { hexToRgba } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';

export function buildStaticMapSignature({ campaignMap, territories, factions, mapMode, selectedTerritoryId, themeKey, language }) {
    const ids = campaignMap?.regionIds || Object.keys(territories || {});
    let hash = 2166136261;
    const mixStr = (s) => {
        for (let i = 0; i < s.length; i += 1) {
            hash ^= s.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
    };
    for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        const t = territories?.[id];
        const modeVal = mapMode === 'SUPPLY' ? Math.round(t?.supply || 0) : 0;
        mixStr(`${id}:${t?.owner || ''}:${t?.fort_level || 0}:${t?.is_capital ? 1 : 0}:${modeVal}|`);
    }
    const factionSig = Object.values(factions || {}).map((f) => `${f.id}:${f.color}`).join(',');
    return `${campaignMap?.seed || ''}::${themeKey}::${mapMode}::${language}::${selectedTerritoryId || ''}::${factionSig}::${hash >>> 0}`;
}

export function renderStrategicMapBase(ctx, vp, {
    campaignMap,
    territories = {},
    factions = {},
    mapMode = 'POLITICAL',
    selectedTerritoryId = null,
    theme,
    language = 'zh',
    isMiniPreview = false,
}) {
    if (!campaignMap?.regionsById) return;

    ctx.fillStyle = theme.seaFill;
    ctx.fillRect(0, 0, vp.width, vp.height);
    drawCartographicGrid(ctx, vp, theme);

    const regions = Object.values(campaignMap.regionsById);
    const isDenseWorld = regions.length > 260;

    // 1. 浅海近岸光晕
    if (!isDenseWorld || vp.zoom >= 1.4) {
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.strokeStyle = theme.seaCoastHalo;
        ctx.lineWidth = isDenseWorld ? Math.max(3, 5 * vp.zoom) : Math.max(8, 12 * vp.zoom);
        regions.forEach((region) => {
            if (!region.isCoast) return;
            traceRegionPath(ctx, region, vp);
            ctx.stroke();
        });
        ctx.restore();
    }

    // 2. 素板地区底色 + 势力软晕染控制区
    regions.forEach((region) => {
        const t = territories[region.id] || {};
        const ownerFaction = t.owner ? factions[t.owner] : null;
        const isSelected = region.id === selectedTerritoryId;

        traceRegionPath(ctx, region, vp);
        ctx.fillStyle = theme.neutralTerrain[region.terrain] || theme.neutralTerrain.PLAINS;
        ctx.fill();

        const fillColor = resolveModeOrFactionFill(t, ownerFaction, mapMode, theme, isSelected);
        if (fillColor) {
            ctx.fillStyle = fillColor;
            ctx.fill();
        }

        // 若有势力占领且带内侧加厚色带感（参考决战图控制区边界效应）
        if (ownerFaction?.color && (!isDenseWorld || vp.zoom >= 1.25 || isSelected)) {
            ctx.save();
            traceRegionPath(ctx, region, vp);
            ctx.clip();
            ctx.strokeStyle = hexToRgba(ownerFaction.color, isSelected ? 0.65 : theme.factionEdgeAlpha * 0.42);
            ctx.lineWidth = isDenseWorld ? Math.max(2.2, 4 * vp.zoom) : Math.max(4, 7 * vp.zoom);
            ctx.stroke();
            ctx.restore();
        }

        // 山地/森林极简素板地貌记号
        if (!isDenseWorld || vp.zoom >= 1.6) {
            drawTerrainMarkings(ctx, region, vp, theme);
        }

        if (isSelected) {
            ctx.save();
            traceRegionPath(ctx, region, vp);
            ctx.strokeStyle = theme.selectedStroke;
            ctx.lineWidth = Math.max(2.2, 2.8 * Math.min(1.6, vp.zoom));
            ctx.stroke();
            ctx.restore();
        }
    });

    // 3. 行政界线与海岸线
    ctx.save();
    if (campaignMap.usePolygonOutlines) {
        ctx.lineJoin = 'round';
        ctx.strokeStyle = isDenseWorld && vp.zoom < 1.5
            ? hexToRgba(theme.key === 'paper_staff' ? '#36322c' : '#94a3b8', 0.36)
            : theme.borderStroke;
        ctx.lineWidth = isDenseWorld
            ? Math.max(0.45, 0.72 * Math.min(1.5, vp.zoom))
            : Math.max(0.85, 1.15 * Math.min(1.5, vp.zoom));
        regions.forEach((region) => {
            traceRegionPath(ctx, region, vp);
            ctx.stroke();
        });
    } else {
        ctx.strokeStyle = theme.borderStroke;
        ctx.lineWidth = Math.max(0.8, 1.05 * Math.min(1.4, vp.zoom));
        (campaignMap.borders || []).forEach((border) => {
            const [ax, ay] = planeToScreen(border.a[0], border.a[1], vp);
            const [bx, by] = planeToScreen(border.b[0], border.b[1], vp);
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
        });

        ctx.strokeStyle = theme.coastStroke;
        ctx.lineWidth = Math.max(1.3, 1.8 * Math.min(1.4, vp.zoom));
        regions.forEach((region) => {
            if (!region.isCoast) return;
            traceRegionPath(ctx, region, vp);
            ctx.stroke();
        });
    }
    ctx.restore();

    // 4. 海峡航线虚线
    drawSeaLanes(ctx, vp, campaignMap, theme);

    // 5. 前线交界与要塞锯齿防线（类似参考图的阻击阵地锯齿符号）
    drawSerratedFrontlines(ctx, vp, campaignMap, territories, factions, theme);

    // 6. 水系河流与铁路干线
    drawRivers(ctx, vp, campaignMap, theme);
    drawRailways(ctx, vp, campaignMap, theme);

    // 7. 枢纽城市节点 (`◎` / `●`) 与地区铭牌
    drawRegionHubsAndLabels(ctx, vp, regions, territories, theme, language, isMiniPreview);
}

function resolveModeOrFactionFill(territory, ownerFaction, mapMode, theme, isSelected) {
    if (mapMode === 'SUPPLY') {
        const supplyRatio = Math.max(0, Math.min(1, (territory.supply || 0) / 1000));
        if (!territory.owner) return null;
        return territory.has_supply_shortage
            ? 'rgba(220, 38, 38, 0.36)'
            : `rgba(16, 185, 129, ${0.14 + supplyRatio * 0.28})`;
    }
    if (mapMode === 'ECONOMIC') {
        const wealth = Math.max(0, Math.min(1, ((territory.money_yield || 40) + (territory.civilian_factories || 0) * 30) / 200));
        return `rgba(217, 119, 6, ${0.12 + wealth * 0.32})`;
    }
    if (mapMode === 'MILITARY') {
        const power = Math.max(0, Math.min(1, ((territory.army?.regulars || 0) + (territory.army?.militia || 0)) / 35000));
        return `rgba(200, 35, 44, ${0.1 + power * 0.34})`;
    }
    if (!ownerFaction?.color) {
        return isSelected ? 'rgba(217, 119, 6, 0.16)' : null;
    }
    return hexToRgba(ownerFaction.color, isSelected ? theme.selectedFillAlpha : theme.factionFillAlpha);
}

function drawCartographicGrid(ctx, vp, theme) {
    ctx.save();
    ctx.strokeStyle = theme.gridStroke;
    ctx.lineWidth = 1;
    const step = 0.125;
    for (let u = 0; u <= 1.001; u += step) {
        const [x0, y0] = planeToScreen(u, 0, vp);
        const [x1, y1] = planeToScreen(u, 1, vp);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        const [hx0, hy0] = planeToScreen(0, u, vp);
        const [hx1, hy1] = planeToScreen(1, u, vp);
        ctx.beginPath();
        ctx.moveTo(hx0, hy0);
        ctx.lineTo(hx1, hy1);
        ctx.stroke();
    }
    ctx.restore();
}

function traceRegionPath(ctx, regionOrPolygon, vp) {
    const rings = Array.isArray(regionOrPolygon?.polygons) && regionOrPolygon.polygons.length > 0
        ? regionOrPolygon.polygons
        : (Array.isArray(regionOrPolygon?.polygon) ? [regionOrPolygon.polygon] : [regionOrPolygon]);

    ctx.beginPath();
    rings.forEach((polygon) => {
        if (!Array.isArray(polygon) || polygon.length < 3) return;
        for (let i = 0; i < polygon.length; i += 1) {
            const [sx, sy] = planeToScreen(polygon[i][0], polygon[i][1], vp);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
    });
}

function drawTerrainMarkings(ctx, region, vp, theme) {
    const [cx, cy] = planeToScreen(region.planeX, region.planeY, vp);
    const scale = Math.min(1.5, vp.zoom);
    ctx.save();
    ctx.strokeStyle = theme.borderStroke;
    ctx.lineWidth = 1;
    if (region.terrain === 'MOUNTAINS') {
        const w = 7 * scale;
        const h = 4 * scale;
        const yOff = 12 * scale;
        ctx.beginPath();
        ctx.moveTo(cx - w, cy - yOff + h);
        ctx.lineTo(cx - w * 0.45, cy - yOff);
        ctx.lineTo(cx, cy - yOff + h);
        ctx.lineTo(cx + w * 0.45, cy - yOff - h * 0.3);
        ctx.lineTo(cx + w, cy - yOff + h);
        ctx.stroke();
    } else if (region.terrain === 'FOREST' && vp.zoom >= 0.85) {
        ctx.fillStyle = theme.key === 'paper_staff' ? 'rgba(65, 102, 54, 0.25)' : 'rgba(52, 211, 153, 0.16)';
        const r = 2.1 * scale;
        const yOff = -11 * scale;
        [-5 * scale, 0, 5 * scale].forEach((dx) => {
            ctx.beginPath();
            ctx.arc(cx + dx, cy + yOff, r, 0, Math.PI * 2);
            ctx.fill();
        });
    }
    ctx.restore();
}

function drawSerratedFrontlines(ctx, vp, campaignMap, territories, factions, theme) {
    ctx.save();
    (campaignMap.borders || []).forEach((border) => {
        const leftT = territories[border.leftId];
        const rightT = territories[border.rightId];
        if (!leftT?.owner && !rightT?.owner) return;
        if (leftT?.owner === rightT?.owner) return;

        const hasFort = (leftT?.fort_level || 0) > 0 || (rightT?.fort_level || 0) > 0;
        const bothOwned = Boolean(leftT?.owner && rightT?.owner);
        if (!hasFort && !bothOwned) return;

        const [ax, ay] = planeToScreen(border.a[0], border.a[1], vp);
        const [bx, by] = planeToScreen(border.b[0], border.b[1], vp);
        const edgeLen = Math.hypot(bx - ax, by - ay);
        if (edgeLen < 12) return;

        const lineOwner = leftT?.owner && (leftT.fort_level || !rightT?.owner) ? leftT.owner : rightT.owner;
        const color = factions[lineOwner]?.color || theme.defenseLineColor;

        ctx.strokeStyle = hexToRgba(color, bothOwned ? 0.86 : 0.62);
        ctx.lineWidth = bothOwned ? 2 : 1.4;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();

        // 筑垒边界锯齿齿牙符号（沿边外指）
        if (hasFort) {
            const dx = (bx - ax) / edgeLen;
            const dy = (by - ay) / edgeLen;
            const nx = -dy;
            const ny = dx;
            const step = 9;
            ctx.beginPath();
            for (let d = 5; d < edgeLen - 4; d += step) {
                const px = ax + dx * d;
                const py = ay + dy * d;
                ctx.moveTo(px - dx * 2.5, py - dy * 2.5);
                ctx.lineTo(px + nx * 4.5, py + ny * 4.5);
                ctx.lineTo(px + dx * 2.5, py + dy * 2.5);
            }
            ctx.stroke();
        }
    });
    ctx.restore();
}

function drawRivers(ctx, vp, campaignMap, theme) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    (campaignMap.rivers || []).forEach((river) => {
        if (!river.points || river.points.length < 2) return;
        ctx.beginPath();
        river.points.forEach((pt, idx) => {
            const [sx, sy] = planeToScreen(pt[0], pt[1], vp);
            if (idx === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
        });
        ctx.strokeStyle = theme.riverHighlight;
        ctx.lineWidth = Math.max(4.5, 5.5 * Math.min(1.5, vp.zoom));
        ctx.stroke();

        ctx.strokeStyle = theme.riverStroke;
        ctx.lineWidth = Math.max(2.0, 2.8 * Math.min(1.5, vp.zoom));
        ctx.stroke();
    });
    ctx.restore();
}

function drawRailways(ctx, vp, campaignMap, theme) {
    ctx.save();
    ctx.lineCap = 'butt';
    (campaignMap.rails || []).forEach((link) => {
        const from = campaignMap.regionsById[link.fromId];
        const to = campaignMap.regionsById[link.toId];
        if (!from || !to) return;
        const [x0, y0] = planeToScreen(from.planeX, from.planeY, vp);
        const [x1, y1] = planeToScreen(to.planeX, to.planeY, vp);

        ctx.strokeStyle = theme.railBase;
        ctx.lineWidth = 2.4;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        ctx.strokeStyle = theme.railTie;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.restore();
}

function drawSeaLanes(ctx, vp, campaignMap, theme) {
    ctx.save();
    ctx.strokeStyle = theme.seaLaneStroke;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 5]);
    (campaignMap.seaLanes || []).forEach((lane) => {
        const from = campaignMap.regionsById[lane.fromId];
        const to = campaignMap.regionsById[lane.toId];
        if (!from || !to) return;
        const [x0, y0] = planeToScreen(from.planeX, from.planeY, vp);
        const [x1, y1] = planeToScreen(to.planeX, to.planeY, vp);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.restore();
}

function drawRegionHubsAndLabels(ctx, vp, regions, territories, theme, language, isMiniPreview = false) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const isDenseWorld = regions.length > 260;
    const fontSize = isDenseWorld
        ? Math.max(9, Math.min(12, 9.5 * Math.pow(vp.zoom, 0.35)))
        : Math.max(9.5, Math.min(13, 10.5 * Math.pow(vp.zoom, 0.35)));
    ctx.font = `600 ${fontSize}px "Inter", "Noto Sans SC", sans-serif`;

    const placedCenters = [];
    const minDistPx = isDenseWorld ? 56 : 38;
    const ordered = [...regions].sort((a, b) => {
        const aCap = territories[a.id]?.is_capital ? 1 : 0;
        const bCap = territories[b.id]?.is_capital ? 1 : 0;
        return bCap - aCap || (b.hubTier || 1) - (a.hubTier || 1) || (b.basePopulation || 0) - (a.basePopulation || 0);
    });

    ordered.forEach((region) => {
        const t = territories[region.id] || {};
        const [cx, cy] = planeToScreen(region.planeX, region.planeY, vp);
        const isMajor = t.is_capital || region.hubTier >= 3;

        if (isDenseWorld && !isMajor && vp.zoom < 1.95) {
            return;
        }
        const r = isMiniPreview
            ? (isMajor ? 2.6 : 1.4)
            : (isMajor ? 4.4 : region.hubTier === 2 ? 3.3 : 2.3);

        ctx.fillStyle = theme.hubFill;
        ctx.strokeStyle = theme.hubStroke;
        ctx.lineWidth = isMajor ? 1.5 : 1.0;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (isMajor && !isMiniPreview) {
            ctx.fillStyle = t.is_capital ? '#c81e28' : theme.hubStroke;
            ctx.beginPath();
            ctx.arc(cx, cy, 1.8, 0, Math.PI * 2);
            ctx.fill();
        }

        const allowLabel = !isMiniPreview && (
            t.is_capital
            || (isDenseWorld ? (region.hubTier >= 3 && vp.zoom >= 0.9) || vp.zoom >= 2.2 : (isMajor || region.hubTier >= 2 || vp.zoom >= 1.38))
        );
        if (!allowLabel) return;

        const collides = placedCenters.some(([px, py]) => Math.abs(px - cx) < minDistPx && Math.abs(py - cy) < 18);
        if (collides && !t.is_capital) return;
        placedCenters.push([cx, cy]);

        const label = language === 'en' ? (region.enName || region.name) : region.name;
        const textY = cy + r + 3;
        ctx.strokeStyle = theme.labelHalo;
        ctx.lineWidth = 3.2;
        ctx.strokeText(label, cx, textY);
        ctx.fillStyle = isMajor ? theme.labelColor : hexToRgba(theme.labelColor, 0.78);
        ctx.fillText(label, cx, textY);
    });
    ctx.restore();
}
