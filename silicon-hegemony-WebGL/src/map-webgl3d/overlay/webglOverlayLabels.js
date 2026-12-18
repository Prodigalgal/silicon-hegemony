import { getTerrainElevation, planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';
import { _projOutScratch } from './webglOverlayBubbles.js';

export function drawFloatingPill(ctx, viewportW, sx, sy, text, accentColor, theme, alpha = 1) {
    const a = Math.max(0, Math.min(1, alpha));
    if (a <= 0.02) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = '700 10px "JetBrains Mono", "Noto Sans SC", sans-serif';
    const textW = ctx.measureText(text).width + 12;
    const clampedX = Math.max(textW * 0.5 + 6, Math.min(viewportW - textW * 0.5 - 6, sx));
    const x0 = clampedX - textW * 0.5;
    const y0 = sy - 9;
    ctx.fillStyle = theme.key === 'paper_staff' ? 'rgba(255, 252, 245, 0.94)' : 'rgba(9, 14, 26, 0.92)';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(x0, y0, textW, 18, 9);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = theme.key === 'paper_staff' ? '#1e293b' : '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, clampedX, sy + 0.5);
    ctx.restore();
}

const sortedRegionsCache = new WeakMap();

function getOrderedRegions(regionsById, territories) {
    if (!regionsById) return [];
    const cached = sortedRegionsCache.get(regionsById);
    if (cached && cached.territoriesRef === territories) {
        return cached.ordered;
    }
    const ordered = Object.values(regionsById).sort((a, b) => {
        const aCap = territories[a.id]?.is_capital ? 1 : 0;
        const bCap = territories[b.id]?.is_capital ? 1 : 0;
        return bCap - aCap || (b.hubTier || 1) - (a.hubTier || 1) || (b.basePopulation || 0) - (a.basePopulation || 0);
    });
    sortedRegionsCache.set(regionsById, { territoriesRef: territories, ordered });
    return ordered;
}

export function drawRegionHubsAndLabels(ctx, {
    width,
    height,
    camera,
    campaignMap,
    regionElevById,
    territories,
    factions = {},
    sandbox = {},
    simulationTimeMs = 0,
    theme,
    language,
    selectedTerritoryId,
}) {
    const ordered = getOrderedRegions(campaignMap?.regionsById, territories);
    if (ordered.length === 0) return;

    const isDenseWorld = ordered.length > 260;
    const detailScale = camera.getDetailScale();
    const fontSize = isDenseWorld
        ? Math.max(9.5, Math.min(12.5, 9.8 * Math.pow(detailScale, 0.3)))
        : Math.max(10, Math.min(13.5, 11 * Math.pow(detailScale, 0.3)));

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `600 ${fontSize.toFixed(1)}px "Inter", "Noto Sans SC", sans-serif`;

    const placedCenters = [];
    const minDistPx = isDenseWorld ? 56 : 42;

    const isHexTileMap = Boolean(campaignMap?.tileShape === 'hex' && campaignMap?.tilesById);
    ordered.forEach((region) => {
        if (isHexTileMap && (!Array.isArray(region.tileIds) || region.tileIds.length === 0)) {
            return;
        }
        const t = territories[region.id] || {};
        // 拓荒模式下未建省的荒野不显示预设城市节点与地名，仅呈现自然地形画卷
        if (t.isWilderness && !t.owner) {
            return;
        }
        const isMajor = Boolean(t.is_capital || (region.hubTier || 1) >= 3);
        const isSelected = region.id === selectedTerritoryId;
        if (isDenseWorld && !isMajor && !isSelected && detailScale < 1.85) return;

        const hubTile = isHexTileMap && region.hubTileId ? campaignMap.tilesById[region.hubTileId] : null;
        const anchorX = hubTile ? hubTile.planeX : region.planeX;
        const anchorY = hubTile ? hubTile.planeY : region.planeY;
        const elev = (regionElevById?.[region.id] ?? getTerrainElevation(region, { isDenseWorld })) + 0.06;
        const wx = planeXToWorldX(anchorX);
        const wz = planeYToWorldZ(anchorY);
        const pt = camera.projectWorldToScreen(wx, elev, wz, width, height, _projOutScratch);
        if (!pt.visible || pt.x < -60 || pt.x > width + 60 || pt.y < -40 || pt.y > height + 40) return;

        const r = (isMajor ? 4.2 : region.hubTier === 2 ? 3.2 : 2.2) * Math.min(1.25, pt.depthScale);
        ctx.fillStyle = theme.hubFill;
        ctx.strokeStyle = theme.hubStroke;
        ctx.lineWidth = isMajor ? 1.5 : 1.0;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (isMajor) {
            ctx.fillStyle = t.is_capital ? '#c81e28' : theme.hubStroke;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 1.8, 0, Math.PI * 2);
            ctx.fill();
        }

        // 战区制空权与海上封锁/制海权精致小徽标（紧贴节点左右，绝不遮挡地名）
        const airCtrl = sandbox?.theaterControl?.airByTerritoryId?.[region.id];
        if (airCtrl && airCtrl.factionId && (!Number.isFinite(airCtrl.expiresAtMs) || simulationTimeMs <= airCtrl.expiresAtMs)) {
            const airTone = factions?.[airCtrl.factionId]?.color || '#38bdf8';
            ctx.save();
            ctx.fillStyle = airTone;
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 0.8;
            const ax = pt.x - r - 6;
            const ay = pt.y - 2;
            ctx.beginPath();
            ctx.moveTo(ax, ay - 3.2);
            ctx.lineTo(ax + 3.6, ay + 2.2);
            ctx.lineTo(ax, ay + 0.8);
            ctx.lineTo(ax - 3.6, ay + 2.2);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
        }
        const seaCtrl = sandbox?.theaterControl?.seaByTerritoryId?.[region.id];
        if (seaCtrl && seaCtrl.factionId && (!Number.isFinite(seaCtrl.expiresAtMs) || simulationTimeMs <= seaCtrl.expiresAtMs)) {
            const isBlockade = seaCtrl.mission === 'blockade';
            ctx.save();
            ctx.fillStyle = isBlockade ? '#6366f1' : (factions?.[seaCtrl.factionId]?.color || '#06b6d4');
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 0.8;
            const sxBadge = pt.x + r + 6;
            const syBadge = pt.y - 1;
            ctx.beginPath();
            ctx.arc(sxBadge, syBadge, 3.0, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
        }

        const allowLabel = isSelected
            || t.is_capital
            || (isDenseWorld ? (region.hubTier >= 3 && detailScale >= 0.88) || detailScale >= 2.1 : (isMajor || region.hubTier >= 2 || detailScale >= 1.32));
        if (!allowLabel) return;

        const label = language === 'en' ? (region.nameEn || region.name) : (region.name || region.id);
        if (!label) return;
        const lx = pt.x;
        const ly = pt.y + r + 3;
        if (!isSelected) {
            const collides = placedCenters.some((p) => Math.abs(p[0] - lx) < minDistPx * 1.15 && Math.abs(p[1] - ly) < 17);
            if (collides) return;
        }
        placedCenters.push([lx, ly]);

        ctx.strokeStyle = theme.labelHalo;
        ctx.lineWidth = 3.2;
        ctx.lineJoin = 'round';
        ctx.strokeText(label, lx, ly);
        ctx.fillStyle = t.is_capital ? theme.capitalLabelColor : theme.labelColor;
        ctx.fillText(label, lx, ly);
    });

    ctx.restore();
}
