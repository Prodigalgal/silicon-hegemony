/**
 * @file strategicMapArrowsLayer.js
 * @description 绘制参谋战役图态势箭头与攻击指示动效：平滑展开渐宽突击箭头、内部流动翼波、动态战术准星、机动虚线流光与悬停预览指示。
 */

import {
    computeQuadraticControlPoint,
    planeToScreen,
    sampleQuadraticBezier,
    sampleQuadraticTangent,
} from '@silicon-hegemony/core/strategic/strategicMapProjection.js';
import { hexToRgba } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';

const ACTIVE_STATUSES = new Set(['queued', 'preparing', 'running', 'paused']);

export function renderStrategicArrowsAndOverlays(ctx, vp, {
    campaignMap,
    territories = {},
    factions = {},
    sandbox = {},
    selectedTerritoryId = null,
    selectedFormation = null,
    hoveredTargetPreview = null,
    motionState = null,
    theme,
    elapsedSec = 0,
}) {
    if (!campaignMap?.regionsById) return 0;

    if (selectedFormation && hoveredTargetPreview) {
        renderOrderPreview(ctx, vp, campaignMap, hoveredTargetPreview, theme, elapsedSec);
    }

    renderStrategicCoverageCircles(ctx, vp, campaignMap, sandbox, selectedTerritoryId, theme, elapsedSec);

    const missions = Object.values(sandbox?.missions?.byId || {})
        .filter((m) => m && ACTIVE_STATUSES.has(m.status));

    let renderedArrows = 0;
    const regionsById = campaignMap.regionsById;

    missions.forEach((mission, index) => {
        const srcId = mission.sourceTerritoryIds?.[0];
        const dstId = mission.targetTerritoryId;
        const srcRegion = srcId ? regionsById[srcId] : null;
        const dstRegion = dstId ? regionsById[dstId] : null;
        if (!dstRegion) return;

        const fromPt = srcRegion
            ? planeToScreen(srcRegion.planeX, srcRegion.planeY, vp)
            : planeToScreen(dstRegion.planeX - 0.04, dstRegion.planeY - 0.04, vp);
        const toPt = planeToScreen(dstRegion.planeX, dstRegion.planeY, vp);

        if (Math.hypot(toPt[0] - fromPt[0], toPt[1] - fromPt[1]) < 4) return;

        const bendSide = (index % 2 === 0 ? 1 : -1) * 0.17;
        const mMotion = motionState?.missions?.get(mission.id);
        const deployT = mMotion ? mMotion.deploy : 1;
        const progress = mMotion
            ? mMotion.progress
            : Math.max(0.08, Math.min(1, Number(mission.progress) || 0.15));
        const factionColor = factions[mission.factionId]?.color;

        if (mission.type === 'ASSAULT_TERRITORY') {
            drawTaperedOffensiveArrow(ctx, fromPt, toPt, {
                color: factionColor || theme.assaultArrow,
                highlightColor: theme.assaultHighlight,
                tailWidth: 4.2,
                neckWidth: 13.5,
                headLength: 18,
                headHalfWidth: 14,
                bend: bendSide,
                deployT,
                progress,
                elapsedSec,
                borderColor: theme.key === 'paper_staff' ? '#450a0a' : '#fff1f2',
            });
            drawContestedTargetRing(ctx, toPt, factionColor || theme.assaultArrow, elapsedSec, true);

            const front = motionState?.fronts?.get(dstId);
            const occ = sandbox?.occupation?.byTerritoryId?.[dstId];
            const ratio = front ? front.ratio : (Number(occ?.progressByFactionId?.[mission.factionId]) || 0);
            const cohesion = front ? front.cohesion : (Number.isFinite(occ?.cohesion) ? occ.cohesion : 1);
            if (ratio >= 0.03 && ratio < 1) {
                const pct = Math.round(ratio * 100);
                const cohPct = Math.round(cohesion * 100);
                drawFloatingStatusPill(
                    ctx,
                    vp,
                    toPt[0],
                    toPt[1] + 20,
                    cohesion <= 0.42 ? `侵 ${pct}% · 韧 ${cohPct}%!` : `侵蚀 ${pct}% · 韧性 ${cohPct}%`,
                    cohesion <= 0.42 ? '#f59e0b' : (factionColor || theme.assaultArrow),
                    theme,
                );
            }
            renderedArrows += 1;
        } else if (mission.type === 'MOVE_TO_TERRITORY') {
            drawCurvedVectorArrow(ctx, fromPt, toPt, {
                color: factionColor || theme.moveArrow,
                width: 3.5,
                headSize: 11,
                bend: bendSide,
                dashed: false,
                deployT,
                progress,
                elapsedSec,
            });
            renderedArrows += 1;
        } else if (mission.type === 'SUPPLY_CONVOY') {
            drawCurvedVectorArrow(ctx, fromPt, toPt, {
                color: theme.supplyArrow,
                width: 3.0,
                headSize: 10,
                bend: -bendSide,
                dashed: true,
                deployT,
                progress,
                elapsedSec,
                badgeText: mission.metadata?.cargoManifest?.resourceType?.slice(0, 3)?.toUpperCase() || 'SUP',
            });
            renderedArrows += 1;
        } else if (mission.type === 'RECON') {
            drawCurvedVectorArrow(ctx, fromPt, toPt, {
                color: theme.reconArrow,
                width: 2.3,
                headSize: 9,
                bend: bendSide * 1.15,
                dashed: true,
                deployT,
                progress,
                elapsedSec,
            });
            drawContestedTargetRing(ctx, toPt, theme.reconArrow, elapsedSec, false);
            renderedArrows += 1;
        } else if (mission.type === 'STRATEGIC_STRIKE') {
            drawBallisticStrikeArc(ctx, fromPt, toPt, {
                color: theme.strikeArrow,
                progress,
                elapsedSec,
            });
            renderedArrows += 1;
        }
    });

    // 若战区存在尚在持续的侵蚀突出部（即使进攻方本轮暂歇整补），保留清晰微缩态势标签
    const drawnTargetPills = new Set(missions.map((m) => m.targetTerritoryId).filter(Boolean));
    const occByTerritory = sandbox?.occupation?.byTerritoryId || {};
    Object.entries(occByTerritory).forEach(([tid, occ]) => {
        if (!occ?.contested || drawnTargetPills.has(tid)) return;
        const reg = regionsById[tid];
        if (!reg) return;
        const ownerId = territories?.[tid]?.owner ?? null;
        let bestId = null;
        let bestRatio = 0;
        Object.entries(occ.progressByFactionId || {}).forEach(([fid, val]) => {
            if (fid !== ownerId && (val || 0) > bestRatio) {
                bestRatio = Number(val) || 0;
                bestId = fid;
            }
        });
        if (!bestId || bestRatio < 0.05 || bestRatio >= 0.999) return;
        const pt = planeToScreen(reg.planeX, reg.planeY, vp);
        const front = motionState?.fronts?.get(tid);
        const cohPct = Math.round((front ? front.cohesion : (Number.isFinite(occ.cohesion) ? occ.cohesion : 1)) * 100);
        const pct = Math.round((front ? front.ratio : bestRatio) * 100);
        const accent = cohPct <= 42 ? '#f59e0b' : (factions[bestId]?.color || theme.assaultArrow);
        drawFloatingStatusPill(ctx, vp, pt[0], pt[1] + 20, `突入 ${pct}% · 韧 ${cohPct}%`, accent, theme);
        drawnTargetPills.add(tid);
    });

    renderRecentCombatPulses(ctx, vp, regionsById, motionState, sandbox?.combatEvents?.recent || [], theme, elapsedSec);

    return renderedArrows;
}

function renderOrderPreview(ctx, vp, campaignMap, preview, theme, elapsedSec = 0) {
    const srcRegion = campaignMap.regionsById[preview.fromTerritoryId];
    const dstRegion = preview.toTerritoryId ? campaignMap.regionsById[preview.toTerritoryId] : null;
    if (!srcRegion) return;

    const breathe = 0.5 + 0.5 * Math.sin(elapsedSec * 4.5);

    (preview.reachableTargets || []).forEach((item) => {
        const reg = campaignMap.regionsById[item.territoryId];
        const rings = Array.isArray(reg?.polygons) && reg.polygons.length > 0
            ? reg.polygons
            : (reg?.polygon ? [reg.polygon] : []);
        if (rings.length === 0) return;

        const isActive = item.territoryId === preview.toTerritoryId;
        ctx.save();
        ctx.beginPath();
        rings.forEach((poly) => {
            poly.forEach((pt, idx) => {
                const [sx, sy] = planeToScreen(pt[0], pt[1], vp);
                if (idx === 0) ctx.moveTo(sx, sy);
                else ctx.lineTo(sx, sy);
            });
            ctx.closePath();
        });
        ctx.globalAlpha = isActive ? (0.85 + breathe * 0.15) : (0.55 + breathe * 0.2);
        ctx.fillStyle = item.isHostile ? theme.previewAttackFill : theme.previewValidFill;
        ctx.fill();
        ctx.strokeStyle = item.isHostile ? theme.assaultArrow : theme.moveArrow;
        ctx.lineWidth = isActive ? 2.2 : 1.4;
        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = -elapsedSec * 22;
        ctx.stroke();
        ctx.restore();
    });

    if (!dstRegion || !preview.activeTarget) return;
    const fromPt = planeToScreen(srcRegion.planeX, srcRegion.planeY, vp);
    const toPt = planeToScreen(dstRegion.planeX, dstRegion.planeY, vp);
    const isAttack = preview.activeTarget.isHostile;

    if (isAttack) {
        drawTaperedOffensiveArrow(ctx, fromPt, toPt, {
            color: theme.assaultArrow,
            highlightColor: theme.assaultHighlight,
            tailWidth: 3.6,
            neckWidth: 11.5,
            headLength: 16,
            headHalfWidth: 12,
            bend: 0.12,
            deployT: 1,
            progress: 1,
            elapsedSec,
            alpha: 0.72 + breathe * 0.14,
            borderColor: '#ffffff',
        });
        drawContestedTargetRing(ctx, toPt, theme.assaultArrow, elapsedSec, true);
    } else {
        drawCurvedVectorArrow(ctx, fromPt, toPt, {
            color: theme.moveArrow,
            width: 3.3,
            headSize: 10.5,
            bend: 0.12,
            dashed: true,
            deployT: 1,
            progress: 1,
            elapsedSec,
            alpha: 0.78 + breathe * 0.14,
        });
    }

    const mid = sampleQuadraticBezier(fromPt, computeQuadraticControlPoint(fromPt[0], fromPt[1], toPt[0], toPt[1], 0.12), toPt, 0.54);
    const label = preview.activeTarget.label;
    ctx.save();
    ctx.font = '700 11px "JetBrains Mono", monospace';
    const textW = ctx.measureText(label).width + 14;
    const floatY = mid[1] - 11 - breathe * 2;
    ctx.fillStyle = isAttack ? theme.assaultArrow : theme.moveArrow;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, mid[0] - textW / 2, floatY, textW, 20, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, mid[0], floatY + 10);
    ctx.restore();
}

export function drawTaperedOffensiveArrow(ctx, fromPt, toPt, {
    color = '#c81e28',
    highlightColor = '#fca5a5',
    borderColor = '#450a0a',
    tailWidth = 4,
    neckWidth = 13,
    headLength = 18,
    headHalfWidth = 14,
    bend = 0.16,
    deployT = 1,
    progress = 1,
    elapsedSec = 0,
    alpha = 0.94,
} = {}) {
    const ctrl = computeQuadraticControlPoint(fromPt[0], fromPt[1], toPt[0], toPt[1], bend);
    const totalLen = Math.hypot(toPt[0] - fromPt[0], toPt[1] - fromPt[1]);
    const fullStopT = Math.max(0.25, Math.min(0.88, 1 - (headLength / Math.max(40, totalLen)) * 1.15));
    const currentStopT = Math.max(0.14, fullStopT * Math.max(0.18, Math.min(1, deployT)));
    const headThrust = 1 + 0.08 * Math.sin(elapsedSec * 5.2);
    const activeHeadLen = headLength * (0.65 + 0.35 * deployT) * headThrust;
    const activeHeadHalfW = headHalfWidth * (0.72 + 0.28 * deployT);
    const steps = 18;

    const leftSide = [];
    const rightSide = [];

    for (let i = 0; i <= steps; i += 1) {
        const frac = i / steps;
        const u = frac * currentStopT;
        const pt = sampleQuadraticBezier(fromPt, ctrl, toPt, u);
        const [tx, ty] = sampleQuadraticTangent(fromPt, ctrl, toPt, u);
        const nx = -ty;
        const ny = tx;
        const curNeckW = tailWidth + (neckWidth - tailWidth) * Math.max(0.45, deployT);
        const halfW = (tailWidth + (curNeckW - tailWidth) * frac) * 0.5;
        leftSide.push([pt[0] + nx * halfW, pt[1] + ny * halfW]);
        rightSide.unshift([pt[0] - nx * halfW, pt[1] - ny * halfW]);
    }

    const neckPt = sampleQuadraticBezier(fromPt, ctrl, toPt, currentStopT);
    const [htx, hty] = sampleQuadraticTangent(fromPt, ctrl, toPt, currentStopT);
    const hnx = -hty;
    const hny = htx;
    const tip = [neckPt[0] + htx * activeHeadLen, neckPt[1] + hty * activeHeadLen];
    const barbBack = [neckPt[0] - htx * 4.5, neckPt[1] - hty * 4.5];
    const wingLeft = [barbBack[0] + hnx * activeHeadHalfW, barbBack[1] + hny * activeHeadHalfW];
    const wingRight = [barbBack[0] - hnx * activeHeadHalfW, barbBack[1] - hny * activeHeadHalfW];

    const traceArrowHull = () => {
        ctx.beginPath();
        ctx.moveTo(leftSide[0][0], leftSide[0][1]);
        for (let i = 1; i < leftSide.length; i += 1) ctx.lineTo(leftSide[i][0], leftSide[i][1]);
        ctx.lineTo(wingLeft[0], wingLeft[1]);
        ctx.lineTo(tip[0], tip[1]);
        ctx.lineTo(wingRight[0], wingRight[1]);
        for (let i = 0; i < rightSide.length; i += 1) ctx.lineTo(rightSide[i][0], rightSide[i][1]);
        ctx.closePath();
    };

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = hexToRgba(color, 0.38);
    ctx.shadowBlur = 9;

    traceArrowHull();
    const grad = ctx.createLinearGradient(fromPt[0], fromPt[1], tip[0], tip[1]);
    grad.addColorStop(0, hexToRgba(color, 0.34));
    grad.addColorStop(Math.min(0.92, Math.max(0.22, progress)), hexToRgba(color, 0.94));
    grad.addColorStop(1, color);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.shadowColor = 'transparent';

    // 箭头内部流畅波纹翼片 (>> >> >>)
    if (elapsedSec > 0 && currentStopT > 0.2) {
        ctx.save();
        traceArrowHull();
        ctx.clip();
        const waveCount = 4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let k = 0; k < waveCount; k += 1) {
            const phase = ((elapsedSec * 0.65) + k / waveCount) % 1;
            const u = phase * currentStopT;
            const center = sampleQuadraticBezier(fromPt, ctrl, toPt, u);
            const [tx, ty] = sampleQuadraticTangent(fromPt, ctrl, toPt, u);
            const nx = -ty;
            const ny = tx;
            const fadeEdge = Math.sin(phase * Math.PI);
            const wingSpan = 4 + phase * 6;
            ctx.strokeStyle = hexToRgba(highlightColor, 0.72 * fadeEdge);
            ctx.lineWidth = 2.1;
            ctx.beginPath();
            ctx.moveTo(center[0] + nx * wingSpan - tx * 4, center[1] + ny * wingSpan - ty * 4);
            ctx.lineTo(center[0] + tx * 4.5, center[1] + ty * 4.5);
            ctx.lineTo(center[0] - nx * wingSpan - tx * 4, center[1] - ny * wingSpan - ty * 4);
            ctx.stroke();
        }
        ctx.restore();
    }

    traceArrowHull();
    ctx.strokeStyle = hexToRgba(borderColor, 0.78);
    ctx.lineWidth = 1.35;
    ctx.stroke();

    // 锋尖高光亮边
    ctx.strokeStyle = hexToRgba(highlightColor, 0.65);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(wingLeft[0], wingLeft[1]);
    ctx.lineTo(tip[0], tip[1]);
    ctx.lineTo(wingRight[0], wingRight[1]);
    ctx.stroke();

    ctx.restore();
}

function drawCurvedVectorArrow(ctx, fromPt, toPt, {
    color = '#1e5aa8',
    width = 3,
    headSize = 10,
    bend = 0.14,
    dashed = false,
    deployT = 1,
    progress = 1,
    elapsedSec = 0,
    alpha = 0.9,
    badgeText = '',
}) {
    const ctrl = computeQuadraticControlPoint(fromPt[0], fromPt[1], toPt[0], toPt[1], bend);
    const totalLen = Math.hypot(toPt[0] - fromPt[0], toPt[1] - fromPt[1]);
    const fullStopT = Math.max(0.3, Math.min(0.9, 1 - (headSize / Math.max(30, totalLen)) * 0.9));
    const stopT = Math.max(0.16, fullStopT * Math.max(0.2, Math.min(1, deployT)));
    const midCtrl = computeQuadraticControlPoint(fromPt[0], fromPt[1], ...sampleQuadraticBezier(fromPt, ctrl, toPt, stopT), bend * 0.85 * stopT);
    const endPt = sampleQuadraticBezier(fromPt, ctrl, toPt, stopT);
    const [htx, hty] = sampleQuadraticTangent(fromPt, ctrl, toPt, stopT);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = hexToRgba(color, 0.22);
    ctx.lineWidth = width + 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(fromPt[0], fromPt[1]);
    ctx.quadraticCurveTo(midCtrl[0], midCtrl[1], endPt[0], endPt[1]);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dashed) {
        ctx.setLineDash([7, 5]);
        ctx.lineDashOffset = -elapsedSec * 30;
    }
    ctx.beginPath();
    ctx.moveTo(fromPt[0], fromPt[1]);
    ctx.quadraticCurveTo(midCtrl[0], midCtrl[1], endPt[0], endPt[1]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 行进脉冲光点
    if (elapsedSec > 0) {
        for (let k = 0; k < 2; k += 1) {
            const u = (((elapsedSec * 0.52) + k * 0.5) % 1) * stopT;
            const p = sampleQuadraticBezier(fromPt, ctrl, toPt, u);
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(p[0], p[1], 2.2, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    const tip = [endPt[0] + htx * headSize, endPt[1] + hty * headSize];
    const hnx = -hty;
    const hny = htx;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(tip[0], tip[1]);
    ctx.lineTo(endPt[0] + hnx * headSize * 0.55 - htx * 2, endPt[1] + hny * headSize * 0.55 - hty * 2);
    ctx.lineTo(endPt[0] - hnx * headSize * 0.55 - htx * 2, endPt[1] - hny * headSize * 0.55 - hty * 2);
    ctx.closePath();
    ctx.fill();

    if (badgeText) {
        const badgePt = sampleQuadraticBezier(fromPt, ctrl, toPt, Math.min(0.6, Math.max(0.35, progress)));
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeText(badgeText, badgePt[0], badgePt[1] - 7);
        ctx.fillText(badgeText, badgePt[0], badgePt[1] - 7);
    }
    ctx.restore();
}

function drawBallisticStrikeArc(ctx, fromPt, toPt, { color, progress, elapsedSec }) {
    const mx = (fromPt[0] + toPt[0]) * 0.5;
    const dist = Math.hypot(toPt[0] - fromPt[0], toPt[1] - fromPt[1]);
    const my = Math.min(fromPt[1], toPt[1]) - Math.max(36, dist * 0.42);
    const ctrl = [mx, my];

    ctx.save();
    ctx.strokeStyle = hexToRgba(color, 0.85);
    ctx.lineWidth = 2.6;
    ctx.setLineDash([6, 4]);
    ctx.lineDashOffset = -elapsedSec * 28;
    ctx.beginPath();
    ctx.moveTo(fromPt[0], fromPt[1]);
    ctx.quadraticCurveTo(ctrl[0], ctrl[1], toPt[0], toPt[1]);
    ctx.stroke();
    ctx.setLineDash([]);

    const missilePos = sampleQuadraticBezier(fromPt, ctrl, toPt, Math.max(0.05, Math.min(0.98, progress)));
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(missilePos[0], missilePos[1], 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';

    drawContestedTargetRing(ctx, toPt, color, elapsedSec, true);
    ctx.restore();
}

function drawContestedTargetRing(ctx, pt, color, elapsedSec, crosshairs = true) {
    const rot = elapsedSec * 1.45;
    const ripple = (elapsedSec * 0.85) % 1;
    const innerR = 9 + Math.sin(elapsedSec * 4.5) * 1.3;

    ctx.save();
    ctx.strokeStyle = hexToRgba(color, (1 - ripple) * 0.6);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(pt[0], pt[1], 9 + ripple * 16, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(color, 0.88);
    ctx.lineWidth = 1.8;
    const arcSpan = Math.PI * 0.34;
    for (let q = 0; q < 4; q += 1) {
        const a0 = rot + q * (Math.PI * 0.5);
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], innerR + (crosshairs ? 3 : 0), a0, a0 + arcSpan);
        ctx.stroke();
    }

    if (crosshairs) {
        const tickR = innerR + 6;
        ctx.strokeStyle = hexToRgba(color, 0.65);
        ctx.lineWidth = 1.4;
        for (let q = 0; q < 4; q += 1) {
            const ang = -rot * 0.7 + q * (Math.PI * 0.5);
            ctx.beginPath();
            ctx.moveTo(pt[0] + Math.cos(ang) * (tickR - 3), pt[1] + Math.sin(ang) * (tickR - 3));
            ctx.lineTo(pt[0] + Math.cos(ang) * (tickR + 3), pt[1] + Math.sin(ang) * (tickR + 3));
            ctx.stroke();
        }
    }
    ctx.restore();
}

function renderStrategicCoverageCircles(ctx, vp, campaignMap, sandbox, selectedTerritoryId, theme, elapsedSec = 0) {
    if (!selectedTerritoryId || !sandbox?.entities?.byTerritoryId) return;
    const ids = sandbox.entities.byTerritoryId[selectedTerritoryId] || [];
    const hasDefenseOrMissile = ids.some((id) => {
        const e = sandbox.entities.byId?.[id];
        return e && (e.type === 'air_defense_site' || e.type === 'missile_silo' || e.type === 'mobile_missile_launcher');
    });
    if (!hasDefenseOrMissile) return;
    const reg = campaignMap.regionsById[selectedTerritoryId];
    if (!reg) return;
    const [cx, cy] = planeToScreen(reg.planeX, reg.planeY, vp);

    ctx.save();
    ctx.strokeStyle = hexToRgba(theme.defenseLineColor, 0.42);
    ctx.lineWidth = 1.3;
    ctx.setLineDash([5, 5]);
    ctx.lineDashOffset = -elapsedSec * 14;
    ctx.beginPath();
    ctx.arc(cx, cy, vp.baseSize * 0.13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
}

function renderRecentCombatPulses(ctx, vp, regionsById, motionState, events, theme, elapsedSec) {
    if (motionState?.sparks?.size > 0) {
        motionState.sparks.forEach((spark, tid) => {
            const reg = regionsById[tid];
            if (!reg) return;
            const pt = planeToScreen(reg.planeX, reg.planeY, vp);
            const duration = spark.collapsed ? 1.85 : 1.15;
            const p = Math.max(0, Math.min(1, (elapsedSec - spark.startedAtSec) / duration));
            const fade = Math.pow(1 - p, 1.5);
            const color = spark.type === 'missile_intercepted'
                ? theme.defenseLineColor
                : (spark.collapsed ? '#f59e0b' : theme.assaultArrow);

            ctx.save();
            ctx.strokeStyle = hexToRgba(color, fade * 0.92);
            ctx.lineWidth = 2.4 * fade + 0.8;
            ctx.beginPath();
            ctx.arc(pt[0], pt[1], 8 + p * (spark.collapsed ? 34 : 22), 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();

            if (spark.collapsed && p < 0.95) {
                drawFloatingStatusPill(ctx, vp, pt[0], pt[1] + 18, '防线崩塌!', '#f59e0b', theme);
            }
        });
        return;
    }

    const recent = (Array.isArray(events) ? events : []).slice(0, 10);
    const seen = new Set();
    recent.forEach((ev) => {
        if (!ev?.territoryId || !regionsById[ev.territoryId] || seen.has(ev.territoryId)) return;
        seen.add(ev.territoryId);
        const reg = regionsById[ev.territoryId];
        const pt = planeToScreen(reg.planeX, reg.planeY, vp);
        const color = ev.collapsed ? '#f59e0b' : theme.assaultArrow;
        drawContestedTargetRing(ctx, pt, color, elapsedSec, Boolean(ev.collapsed));
        if (ev.collapsed) {
            drawFloatingStatusPill(ctx, vp, pt[0], pt[1] + 18, '防线崩塌!', '#f59e0b', theme);
        }
    });
}

function drawFloatingStatusPill(ctx, vp, cx, cy, text, accentColor, theme) {
    ctx.save();
    ctx.font = '700 9.5px "JetBrains Mono", "Noto Sans SC", sans-serif';
    const w = Math.max(54, ctx.measureText(text).width + 12);
    const h = 16;
    const clampedCx = Math.max(w * 0.5 + 8, Math.min((vp?.width || 1200) - w * 0.5 - 8, cx));
    const clampedCy = Math.max(58, Math.min((vp?.height || 800) - 52, cy));
    const x = Math.round(clampedCx - w * 0.5);
    const y = Math.round(clampedCy - h * 0.5);
    ctx.fillStyle = theme.key === 'paper_staff' ? 'rgba(255, 250, 240, 0.94)' : 'rgba(8, 13, 24, 0.92)';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.1;
    roundRectPath(ctx, x, y, w, h, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.key === 'paper_staff' ? '#1f2937' : '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, clampedCx, clampedCy + 0.5);
    ctx.restore();
}

function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}
