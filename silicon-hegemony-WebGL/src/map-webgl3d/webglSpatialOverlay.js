/**
 * @file webglSpatialOverlay.js
 * @description 自由坐标实时战术预览叠加层：
 * - 当玩家选中地面军团并在陆地移动鼠标时，绘制起点到光标真实坐标 (planeX, planeY) 的动态战术指向线与坐标胶囊；
 * - 当玩家武装了坐标建设工具（军工厂/补给站/要塞等）时，绘制己方领土合法（绿）/越界（红）坐标落点环。
 */

import { querySovereigntyAtPlane } from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { getAlliedFactionIds } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { isAirFormation, isFormationEntity, isNavalFormation } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { SITE_KIND_LABELS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { getTerrainElevation, planeToWorld } from './webglSandtableLayout.js';

function drawCursorPill(ctx, viewportW, sx, sy, text, accentColor, isPaper) {
    ctx.save();
    ctx.font = '700 10px "JetBrains Mono", "Noto Sans SC", sans-serif';
    const textW = ctx.measureText(text).width + 14;
    const cx = Math.max(textW * 0.5 + 8, Math.min(viewportW - textW * 0.5 - 8, sx));
    const y0 = sy - 24;
    ctx.fillStyle = isPaper ? 'rgba(255, 252, 245, 0.94)' : 'rgba(9, 14, 26, 0.92)';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(cx - textW * 0.5, y0, textW, 18, 9);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isPaper ? '#0f172a' : '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, y0 + 9.5);
    ctx.restore();
}

export function drawSpatialCoordinatePreviews(ctx, {
    width,
    height,
    camera,
    campaignMap,
    sovereigntyField,
    regionElevById = {},
    factions = {},
    territories = {},
    sandbox = {},
    diplomaticTies = {},
    coalitionTarget = null,
    selectedFormationIds = [],
    hoveredPlanePos = null,
    armedBuildSiteKind = null,
    humanFactionId = null,
    theme,
    language = 'zh',
    elapsedSec = 0,
}) {
    if (!sovereigntyField || !hoveredPlanePos || !campaignMap?.regionsById) return;
    const [tx, ty] = hoveredPlanePos;
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return;

    const simLite = {
        campaignMap,
        sovereigntyField,
        factions,
        territories,
        diplomaticTies,
        coalitionTarget,
        totalWarSandbox: sandbox,
    };
    const probe = querySovereigntyAtPlane(simLite, tx, ty);
    if (!probe.isLand) return;

    const isPaper = theme?.key === 'paper_staff';
    const isEn = language === 'en';
    const reg = probe.regionId ? campaignMap.regionsById[probe.regionId] : null;
    const elev = (probe.regionId && regionElevById[probe.regionId]) ?? (reg ? getTerrainElevation(reg) : 0.65);
    const [twx, twy, twz] = planeToWorld(tx, ty, elev + 0.22);
    const targetPt = camera.projectWorldToScreen(twx, twy, twz, width, height);
    if (!targetPt.visible) return;

    const coordTag = `(${Math.round(tx * 1000)}, ${Math.round(ty * 1000)})`;

    // 模式 A：自由坐标建设落点预览（4 角 RTS 战术准星，零平面圆圈！）
    if (armedBuildSiteKind && humanFactionId) {
        const isFoundCity = armedBuildSiteKind === 'found_province';
        const canBuildHere = isFoundCity
            ? (!probe.isMountain && (!probe.ownerFactionId || probe.ownerFactionId === humanFactionId))
            : (!probe.isMountain && probe.ownerFactionId === humanFactionId);
        const accent = canBuildHere ? (isFoundCity ? '#f59e0b' : '#10b981') : '#ef4444';
        const labelObj = SITE_KIND_LABELS[armedBuildSiteKind];
        const kindLabel = isFoundCity
            ? (isEn ? 'New Main City' : '拓建新主城')
            : (isEn ? (labelObj?.en || armedBuildSiteKind) : (labelObj?.zh || armedBuildSiteKind));
        const pulse = 1 + 0.12 * Math.sin(elapsedSec * 5.2);
        const cr = 11 * pulse;
        const ca = 5;
        const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

        ctx.save();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        for (let k = 0; k < 4; k += 1) {
            const sx = cs[k][0];
            const sy = cs[k][1];
            ctx.moveTo(targetPt.x + sx * cr - sx * ca, targetPt.y + sy * cr * 0.72);
            ctx.lineTo(targetPt.x + sx * cr, targetPt.y + sy * cr * 0.72);
            ctx.lineTo(targetPt.x + sx * cr, targetPt.y + sy * cr * 0.72 - sy * ca * 0.72);
        }
        ctx.moveTo(targetPt.x - 4, targetPt.y);
        ctx.lineTo(targetPt.x + 4, targetPt.y);
        ctx.moveTo(targetPt.x, targetPt.y - 3);
        ctx.lineTo(targetPt.x, targetPt.y + 3);
        ctx.stroke();
        ctx.restore();

        const msg = canBuildHere
            ? (isFoundCity
                ? (isEn ? `Dispatch Pioneer: ${kindLabel} ${coordTag}` : `派工兵前往 ${coordTag} 建造 ★ 新主城`)
                : (isEn ? `Build ${kindLabel} ${coordTag}` : `在此建${kindLabel} ${coordTag}`))
            : (isFoundCity
                ? (isEn ? 'Select passable neutral wilderness' : '请选择无山脉障碍的无主荒野坐标')
                : (isEn ? 'Must build on own territory' : '仅可在己方实控坐标建设'));
        drawCursorPill(ctx, width, targetPt.x, targetPt.y - 8, msg, accent, isPaper);
        return;
    }

    // 模式 B：选中地面编队后的落点准星（彻底移除虚线路线绘制与战线概念！）
    if (!Array.isArray(selectedFormationIds) || selectedFormationIds.length === 0) return;
    const entitiesById = sandbox?.entities?.byId || {};
    const groundUnits = selectedFormationIds
        .map((id) => entitiesById[id])
        .filter((e) => e && e.state !== 'dead' && isFormationEntity(e) && !isAirFormation(e) && !isNavalFormation(e));
    if (groundUnits.length === 0) return;

    const lead = groundUnits[0];
    const allies = getAlliedFactionIds(simLite, lead.factionId);
    const targetOwner = probe.ownerFactionId;
    const isFriendly = targetOwner === lead.factionId || (targetOwner && allies.includes(targetOwner));
    const accent = isFriendly ? (theme?.moveArrow || '#0ea5e9') : (theme?.assaultArrow || '#ef4444');

    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.8;
    const cr = 8 + Math.sin(elapsedSec * 5.0) * 1.4;
    const ca = 4;
    const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    ctx.beginPath();
    for (let k = 0; k < 4; k += 1) {
        const sx = cs[k][0];
        const sy = cs[k][1];
        ctx.moveTo(targetPt.x + sx * cr - sx * ca, targetPt.y + sy * cr);
        ctx.lineTo(targetPt.x + sx * cr, targetPt.y + sy * cr);
        ctx.lineTo(targetPt.x + sx * cr, targetPt.y + sy * cr - sy * ca);
    }
    ctx.stroke();
    ctx.restore();

    const ownerName = targetOwner ? (factions?.[targetOwner]?.name || targetOwner) : (isEn ? 'Neutral' : '中立荒野');
    const actionLabel = isFriendly
        ? (isEn ? `March ${coordTag}` : `自由行军 ${coordTag}`)
        : (isEn ? `Attack -> ${ownerName} ${coordTag}` : `进攻目标 · ${ownerName} ${coordTag}`);
    drawCursorPill(ctx, width, targetPt.x, targetPt.y - 6, actionLabel, accent, isPaper);
}
