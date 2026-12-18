/**
 * @file webglBattlefieldOverlay.js
 * @description 动态像素沙盒（WorldBox 风格）极简 2D 战术叠加层：
 * - 绘制玩家正在拖动的防线预览；
 * - 仅在各军团上方渲染小巧防重叠的「部队识别小牌子」指示部队编号与人数（点击队长或牌子即可在左侧展开详情面板）；
 * - 保留悬停建筑 4 角框选高亮与统帅点击落点准星。
 */

import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { querySovereigntyAtPlane } from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { LAND_SEAM_BASE_Y, SEA_LEVEL_Y, planeXToWorldX, planeYToWorldZ } from './webglSandtableLayout.js';

const _projScratch = { x: 0, y: 0, visible: false, depthScale: 1 };
const _lineStartScratch = { x: 0, y: 0, visible: false, depthScale: 1 };
const _visibleCorpsScratch = [];
const _occupiedRectsScratch = [];
const BADGE_TEXT_WIDTH_CACHE = new Map();
const _hoverProbeCache = { rev: -1, gx: -1, gy: -1, field: null, result: null };
const CORNER_SIGNS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const SANDBOX_TOOL_META = Object.freeze({
    hold_line: { color: '#7dd3fc', zh: '拖画防线，守军自行补位和领弹', en: 'Drag to draw a defensive line' },
    assault: { color: '#ef4444', zh: '点击：推举军团长集结混编突击此坐标', en: 'Click: Rally Captain & Assault Sector' },
    patrol: { color: '#10b981', zh: '点击：派遣巡逻团警戒此区域/山口', en: 'Click: Patrol Sector / Pass' },
    found_city: { color: '#f59e0b', zh: '点击荒野：派工兵开拓建造 ★ 新主城 ($360)', en: 'Click Wilderness: Pioneer Main City ($360)' },
    logistics: { color: '#38bdf8', zh: '点击坐标：派遣三栖弹药补给车队/空运', en: 'Click Coordinate: Dispatch Ammo Supply Convoy' },
    airdrop: { color: '#a855f7', zh: '点击着陆区：士兵机场集结乘机空降突击（中途被击落则全员阵亡！）', en: 'Click Drop Zone: Board Airbase & Paratrooper Drop (Plane crash kills all onboard!)' },
});

function projectPlane(camera, px, py, sampleSurfaceElev, width, height, yBoost = 0.25, out = _projScratch) {
    const rawElev = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(px, py) : LAND_SEAM_BASE_Y;
    const elev = Number.isFinite(rawElev) ? Math.max(SEA_LEVEL_Y, rawElev) : LAND_SEAM_BASE_Y;
    return camera.projectWorldToScreen(planeXToWorldX(px), elev + yBoost, planeYToWorldZ(py), width, height, out);
}

function measureCachedBadgeWidth(ctx, text) {
    let w = BADGE_TEXT_WIDTH_CACHE.get(text);
    if (w !== undefined) return w;
    w = Math.ceil(ctx.measureText(text).width);
    if (BADGE_TEXT_WIDTH_CACHE.size > 256) BADGE_TEXT_WIDTH_CACHE.clear();
    BADGE_TEXT_WIDTH_CACHE.set(text, w);
    return w;
}

export function drawPixelSandboxOverlay(ctx, {
    width,
    height,
    camera,
    campaignMap,
    sovereigntyField,
    worldSites = null,
    factions = {},
    battlefieldSim = null,
    sampleSurfaceElev = null,
    selectedCorpsId = null,
    sandboxOrderTool = null,
    frontlineDraft = null,
    hoveredPlanePos = null,
    hoveredSiteId = null,
    theme,
    language = 'zh',
    elapsedSec = 0,
    hitBoxes = [],
}) {
    if (!ctx || !camera) return;
    const isDark = theme?.key === 'dark_ops';
    const isEn = language === 'en';
    const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 4.2);
    const alpha = Math.max(0, Math.min(1, (battlefieldSim?.accumulatorSec || 0) / BATTLEFIELD_STEP_DT));
    const zoomPct = typeof camera.getZoomPercent === 'function' ? camera.getZoomPercent() : 100;
    const occupiedRects = _occupiedRectsScratch;
    occupiedRects.length = 0;

    if (sandboxOrderTool === 'hold_line' && frontlineDraft?.fromPlane && frontlineDraft.toPlane) {
        const { fromPlane, toPlane } = frontlineDraft;
        const start = projectPlane(camera, ...fromPlane, sampleSurfaceElev, width, height, 0.22, _lineStartScratch);
        const end = projectPlane(camera, ...toPlane, sampleSurfaceElev, width, height, 0.22);
        if (start.visible && end.visible) {
            ctx.save();
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(start.x, start.y);
            ctx.lineTo(end.x, end.y);
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 5;
            ctx.stroke();
            ctx.strokeStyle = SANDBOX_TOOL_META.hold_line.color;
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
        }
    }

    // 1. 鼠标悬停建筑 4 角 RTS 战术框选高亮（零圆形光环，零虚线路线！）
    if (hoveredSiteId && worldSites?.byId?.[hoveredSiteId]) {
        const hs = worldSites.byId[hoveredSiteId];
        const hpt = projectPlane(camera, hs.planeX, hs.planeY, sampleSurfaceElev, width, height, 0.12);
        if (hpt.visible) {
            const zoomScale = Math.max(0.65, Math.min(2.2, zoomPct / 140));
            const baseR = (hs.kind === 'city' ? (hs.isCapital ? 17 : 14) : 9.5) * zoomScale;
            const accentCol = hs.status === 'ruined'
                ? '#f59e0b'
                : ((hs.ownerFactionId && factions?.[hs.ownerFactionId]?.color) || '#facc15');
            const rx = baseR * 1.18 + pulse * 2.0;
            const ry = baseR * 0.74 + pulse * 1.3;
            const armX = rx * 0.36;
            const armY = ry * 0.40;
            ctx.save();
            ctx.globalAlpha = 0.78 + 0.20 * pulse;
            ctx.lineCap = 'square';
            ctx.strokeStyle = '#fde68a';
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            for (let c = 0; c < 4; c += 1) {
                const sx = CORNER_SIGNS[c][0];
                const sy = CORNER_SIGNS[c][1];
                const cx = hpt.x + sx * rx;
                const cy = hpt.y + sy * ry;
                ctx.moveTo(cx - sx * armX, cy);
                ctx.lineTo(cx, cy);
                ctx.lineTo(cx, cy - sy * armY);
            }
            ctx.stroke();
            ctx.strokeStyle = accentCol;
            ctx.lineWidth = 1.3;
            const ix = rx * 0.84;
            const iy = ry * 0.82;
            const iArm = 4.5;
            ctx.beginPath();
            for (let c = 0; c < 4; c += 1) {
                const sx = CORNER_SIGNS[c][0];
                const sy = CORNER_SIGNS[c][1];
                const cx = hpt.x + sx * ix;
                const cy = hpt.y + sy * iy;
                ctx.moveTo(cx - sx * iArm, cy);
                ctx.lineTo(cx, cy);
                ctx.lineTo(cx, cy - sy * iArm * 0.72);
            }
            ctx.stroke();
            ctx.restore();
        }
    }

    // 2. 极简部队小牌子（全场仅保留小巧防重叠的部队识别牌，单次 save/restore + 文本宽度缓存！）
    if (battlefieldSim?.corpsById && battlefieldSim.corpsById.size > 0) {
        const visibleCorps = _visibleCorpsScratch;
        visibleCorps.length = 0;
        const hasPrev = Boolean(battlefieldSim.prevX && battlefieldSim.prevY);
        const simX = battlefieldSim.x;
        const simY = battlefieldSim.y;
        const simPrevX = battlefieldSim.prevX;
        const simPrevY = battlefieldSim.prevY;
        const simAlive = battlefieldSim.alive;
        battlefieldSim.corpsById.forEach((corps) => {
            if (!corps || corps.captainIdx < 0 || !simAlive[corps.captainIdx]) return;
            const isSel = selectedCorpsId === corps.id;
            if (!isSel && (corps.unitCount || 0) <= 2) return;
            const ci = corps.captainIdx;
            const capX = hasPrev ? simPrevX[ci] + (simX[ci] - simPrevX[ci]) * alpha : simX[ci];
            const capY = hasPrev ? simPrevY[ci] + (simY[ci] - simPrevY[ci]) * alpha : simY[ci];
            const pt = projectPlane(camera, capX, capY, sampleSurfaceElev, width, height, 0.80);
            if (!pt.visible || pt.x < 16 || pt.x > width - 16 || pt.y < 18 || pt.y > height - 18) return;
            const isHuman = Boolean(factions?.[corps.factionId]?.isHuman);
            const prio = (isSel ? 100000 : 0)
                + (isHuman ? 2500 : 0)
                + (corps.state === 'engaging' ? 1200 : (corps.state === 'ferrying' ? 900 : 0))
                + (corps.unitCount || 0) * 20;
            visibleCorps.push({ corps, px: pt.x, py: pt.y, isSel, prio });
        });
        if (visibleCorps.length > 0) {
            if (visibleCorps.length > 1) {
                visibleCorps.sort((a, b) => b.prio - a.prio);
            }
            const maxCorpsBadges = zoomPct >= 165 ? 14 : 10;
            let drawnCorps = 0;
            const bgFill = isDark ? 'rgba(15, 23, 42, 0.78)' : 'rgba(255, 252, 245, 0.82)';
            const textFill = isDark ? '#f1f5f9' : '#1e293b';

            ctx.save();
            ctx.font = '600 9.5px "Noto Sans SC", "Inter", sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';

            for (let ci = 0; ci < visibleCorps.length && drawnCorps < maxCorpsBadges; ci += 1) {
                const { corps, px, py, isSel } = visibleCorps[ci];
                const factionColor = factions?.[corps.factionId]?.color || '#dc2626';
                const ammoPct = Math.round((corps.ammoRatio ?? 1) * 100);
                const shortName = formatShortCorpsName(corps, isEn);
                const badgeText = `${shortName} · ${corps.unitCount || 0}`;

                const tw = measureCachedBadgeWidth(ctx, badgeText);
                const chipW = Math.max(46, Math.min(104, tw + 15));
                const chipH = 17;
                const rawCx = Math.max(8, Math.min(width - chipW - 8, Math.round(px - chipW * 0.5)));
                const rawCy = Math.max(8, Math.min(height - chipH - 8, Math.round(py - chipH - 4)));
                const placedChip = isSel
                    ? { x: rawCx, y: rawCy, w: chipW, h: chipH }
                    : tryReserveScreenRect(occupiedRects, rawCx, rawCy, chipW, chipH, width, height, 4, true);
                if (!placedChip) continue;
                if (isSel) occupiedRects.push(placedChip);
                const { x: bx, y: by } = placedChip;

                ctx.fillStyle = bgFill;
                ctx.strokeStyle = isSel
                    ? '#facc15'
                    : (corps.state === 'engaging' ? '#ef4444' : factionColor);
                ctx.lineWidth = isSel ? 1.8 : 1.05;
                ctx.beginPath();
                ctx.roundRect(bx, by, chipW, chipH, 4);
                ctx.fill();
                ctx.stroke();

                // 左侧势力识别细色条
                ctx.fillStyle = factionColor;
                ctx.beginPath();
                ctx.roundRect(bx + 1, by + 1, 3.5, chipH - 2, [3, 0, 0, 3]);
                ctx.fill();

                ctx.fillStyle = textFill;
                ctx.fillText(badgeText, bx + 7.5, by + chipH * 0.45);

                // 底边 1.8px 极细弹药指示线
                const barW = chipW - 10;
                ctx.fillStyle = ammoPct < 25 ? '#ef4444' : (ammoPct < 55 ? '#f59e0b' : '#22c55e');
                ctx.fillRect(bx + 7, by + chipH - 2.6, Math.max(2, Math.round(barW * (ammoPct / 100))), 1.8);

                hitBoxes.push({ kind: 'corps', corpsId: corps.id, factionId: corps.factionId, x: bx, y: by, w: chipW, h: chipH });
                drawnCorps += 1;
            }
            ctx.restore();
        }
    }

    // 3. 悬停提示：山脉障碍警示 + 统帅快捷指令落点准星（按栅格缓存主权探针，免 60Hz 重复查表！）
    if (hoveredPlanePos && campaignMap && sovereigntyField) {
        const hx = hoveredPlanePos[0];
        const hy = hoveredPlanePos[1];
        const qx = Math.floor(hx * 240);
        const qy = Math.floor(hy * 150);
        const sRev = sovereigntyField.revision ?? 0;
        let probe = _hoverProbeCache.result;
        if (
            !probe
            || _hoverProbeCache.field !== sovereigntyField
            || _hoverProbeCache.rev !== sRev
            || _hoverProbeCache.gx !== qx
            || _hoverProbeCache.gy !== qy
        ) {
            probe = querySovereigntyAtPlane({ campaignMap, sovereigntyField }, hx, hy);
            _hoverProbeCache.field = sovereigntyField;
            _hoverProbeCache.rev = sRev;
            _hoverProbeCache.gx = qx;
            _hoverProbeCache.gy = qy;
            _hoverProbeCache.result = probe;
        }
        if (probe.isMountain || (probe.isLand && sandboxOrderTool)) {
            const pt = projectPlane(camera, hx, hy, sampleSurfaceElev, width, height, 0.22);
            if (pt.visible) {
                if (probe.isMountain) {
                    drawTinyPill(
                        ctx,
                        width,
                        pt.x,
                        pt.y - 16,
                        isEn ? 'Mountain Ridge · Impassable (Auto-Detour)' : '山脉障碍 · 不可占领/建筑，陆军自动绕山',
                        '#ef4444',
                        isDark,
                    );
                } else if (probe.isLand && sandboxOrderTool) {
                    const toolMeta = SANDBOX_TOOL_META[sandboxOrderTool];
                    if (toolMeta) {
                        ctx.save();
                        ctx.strokeStyle = toolMeta.color;
                        ctx.lineWidth = 2;
                        const cr = 11 + pulse * 2.6;
                        const ca = 5;
                        ctx.beginPath();
                        for (let k = 0; k < 4; k += 1) {
                            const sx = CORNER_SIGNS[k][0];
                            const sy = CORNER_SIGNS[k][1];
                            ctx.moveTo(pt.x + sx * cr - sx * ca, pt.y + sy * cr * 0.72);
                            ctx.lineTo(pt.x + sx * cr, pt.y + sy * cr * 0.72);
                            ctx.lineTo(pt.x + sx * cr, pt.y + sy * cr * 0.72 - sy * ca * 0.72);
                        }
                        ctx.moveTo(pt.x - 4, pt.y);
                        ctx.lineTo(pt.x + 4, pt.y);
                        ctx.moveTo(pt.x, pt.y - 3);
                        ctx.lineTo(pt.x, pt.y + 3);
                        ctx.stroke();
                        ctx.restore();
                        drawTinyPill(ctx, width, pt.x, pt.y - 22, isEn ? toolMeta.en : toolMeta.zh, toolMeta.color, isDark);
                    }
                }
            }
        }
    }
}

function formatShortCorpsName(corps, isEn) {
    const raw = String(corps?.name || '').trim();
    if (isEn) {
        if (corps?.orderType === 'garrison') return `Guard #${corps.id}`;
        return `Corps #${corps.id}`;
    }
    if (corps?.orderType === 'garrison' || raw.includes('守备')) {
        const m = raw.match(/第(\d+)/);
        return m ? `第${m[1]}守备` : `第${corps.id}守备`;
    }
    if (raw.includes('截击')) return `截击#${corps.id}`;
    const m = raw.match(/第(\d+)/);
    if (m) return `第${m[1]}团`;
    return raw.length > 5 ? raw.slice(0, 5) : (raw || `第${corps.id}团`);
}

function rectsOverlap(a, x, y, w, h, pad = 4) {
    return !(
        x + w + pad <= a.x
        || a.x + a.w + pad <= x
        || y + h + pad <= a.y
        || a.y + a.h + pad <= y
    );
}

function tryReserveScreenRect(occupied, rawX, rawY, w, h, maxW, maxH, pad = 4, allowNudge = false) {
    if (!Array.isArray(occupied)) {
        return { x: rawX, y: rawY, w, h };
    }
    const candidates = allowNudge
        ? [
            [rawX, rawY],
            [rawX, rawY - (h + pad + 2)],
            [rawX, rawY + (h + pad + 2)],
        ]
        : [[rawX, rawY]];
    const hBound = Number.isFinite(maxH) && maxH > 0 ? maxH : 1080;
    for (let c = 0; c < candidates.length; c += 1) {
        const x = Math.max(8, Math.min(maxW - w - 8, Math.round(candidates[c][0])));
        const y = Math.max(8, Math.min(hBound - h - 8, Math.round(candidates[c][1])));
        let hit = false;
        for (let i = 0; i < occupied.length; i += 1) {
            if (rectsOverlap(occupied[i], x, y, w, h, pad)) {
                hit = true;
                break;
            }
        }
        if (!hit) {
            const rect = { x, y, w, h };
            occupied.push(rect);
            return rect;
        }
    }
    return null;
}

function drawTinyPill(ctx, maxW, cx, cy, text, accent, isDark, occupiedRects = null, maxH = 1080) {
    ctx.save();
    ctx.font = '600 9.5px "Noto Sans SC", "Inter", sans-serif';
    const tw = Math.ceil(ctx.measureText(text).width);
    const pw = tw + 12;
    const ph = 17;
    const rawX = Math.max(8, Math.min(maxW - pw - 8, Math.round(cx - pw * 0.5)));
    const rawY = Math.max(8, Math.min(maxH - ph - 8, Math.round(cy - ph * 0.5)));
    const placed = occupiedRects
        ? tryReserveScreenRect(occupiedRects, rawX, rawY, pw, ph, maxW, maxH, 4, false)
        : { x: rawX, y: rawY, w: pw, h: ph };
    if (!placed) {
        ctx.restore();
        return false;
    }
    const { x, y } = placed;
    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.78)' : 'rgba(255, 252, 246, 0.84)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(x, y, pw, ph, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isDark ? '#f8fafc' : '#1e293b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + pw * 0.5, y + ph * 0.52);
    ctx.restore();
    return true;
}
