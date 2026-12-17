/**
 * @file strategicMapFlagsRenderer.js
 * @description 跨 2D 素板与 3D WebGL 沙盘顶层共用的高清势力旗帜/师级兵团徽章卡牌绘制器（含碰撞避让与投影适配）。
 */

import { ACTIVE_MISSION_STATUSES, MOBILE_FLAG_MISSION_TYPES, resolveFormationAnchorPlane } from './flags/formationAnchorPlane.js';
import { isFormationEntity } from '../game/formations/formationCatalog.js';
import { planeToScreen } from './strategicMapProjection.js';
import { drawSingleFormationFlagCard, roundRect } from './flags/strategicFormationFlagCard.js';
import { hexToRgba } from './strategicMapThemes.js';

export { estimateRegionPlaneRadius, resolveFormationAnchorPlane } from './flags/formationAnchorPlane.js';
export { drawSingleFormationFlagCard } from './flags/strategicFormationFlagCard.js';

const formationTerritoryCache = new WeakMap();

const activeMissionEntityCache = new WeakMap();

function getCachedActiveMissionByEntityId(missionsById) {
    if (!missionsById || typeof missionsById !== 'object') return new Map();
    const cached = activeMissionEntityCache.get(missionsById);
    if (cached) return cached;
    const map = new Map();
    for (const mId in missionsById) {
        if (!Object.hasOwn(missionsById, mId)) continue;
        const m = missionsById[mId];
        if (!m || !ACTIVE_MISSION_STATUSES.has(m.status) || !MOBILE_FLAG_MISSION_TYPES.has(m.type)) continue;
        const assigned = m.assignedEntityIds;
        if (!Array.isArray(assigned)) continue;
        for (let i = 0; i < assigned.length; i += 1) {
            const eid = assigned[i];
            if (eid && !map.has(eid)) {
                map.set(eid, m);
            }
        }
    }
    activeMissionEntityCache.set(missionsById, map);
    return map;
}

function getCachedFormationsByTerritory(entitiesById, entitiesByTerritory) {
    if (!entitiesById || !entitiesByTerritory) return [];
    const cached = formationTerritoryCache.get(entitiesById);
    if (cached && cached.entitiesByTerritory === entitiesByTerritory) {
        return cached.entries;
    }
    const entries = [];
    for (const territoryId in entitiesByTerritory) {
        if (!Object.hasOwn(entitiesByTerritory, territoryId)) continue;
        const entityIds = entitiesByTerritory[territoryId];
        if (!Array.isArray(entityIds) || entityIds.length === 0) continue;
        const formations = [];
        for (let i = 0; i < entityIds.length; i += 1) {
            const entity = entitiesById[entityIds[i]];
            if (isFormationEntity(entity)) {
                formations.push(entity);
            }
        }
        if (formations.length > 0) {
            entries.push([territoryId, formations]);
        }
    }
    formationTerritoryCache.set(entitiesById, { entitiesByTerritory, entries });
    return entries;
}

export function renderStrategicFormationFlags(ctx, vp, {
    campaignMap,
    territories = {},
    factions = {},
    sandbox = {},
    tacticalTiles = null,
    selectedFormationId = null,
    selectedFormationIds = [],
    selectedTerritoryId = null,
    motionState = null,
    frontlineAnchors = null,
    cardSmoothingMap = null,
    dt = 0.016,
    elapsedSec = 0,
    theme,
    language = 'zh',
    projectRegionScreen = null,
    projectPlanePoint = null,
    resolveSmoothedPlane = null,
    renderedFormationIds = null,
    detailScale = 1,
}) {
    if (!campaignMap?.regionsById) return [];

    const selectedSet = new Set(
        Array.isArray(selectedFormationIds) && selectedFormationIds.length > 0
            ? selectedFormationIds
            : (selectedFormationId ? [selectedFormationId] : []),
    );
    const encircledTileSet = Array.isArray(tacticalTiles?.encircledTileIds) && tacticalTiles.encircledTileIds.length > 0
        ? new Set(tacticalTiles.encircledTileIds)
        : null;

    const hitBoxes = [];
    const placedFrontCards = [];
    const entitiesByTerritory = sandbox?.entities?.byTerritoryId || {};
    const entitiesById = sandbox?.entities?.byId || {};
    const missionsById = sandbox?.missions?.byId || {};
    const isDenseWorld = Object.keys(campaignMap.regionsById).length > 260;

    const projectAnchor = projectPlanePoint || ((anchor, region) => {
        if (projectRegionScreen) {
            return projectRegionScreen({ ...region, id: anchor.anchorRegionId, planeX: anchor.planeX, planeY: anchor.planeY });
        }
        const pt = planeToScreen(anchor.planeX, anchor.planeY, vp);
        return pt ? { x: pt[0], y: pt[1], scale: 1 } : null;
    });

    const anchorGroups = new Map();
    if (renderedFormationIds) {
        for (const entityId of renderedFormationIds) {
            const entity = entitiesById[entityId];
            const region = campaignMap.regionsById[entity?.territoryId];
            const pose = resolveSmoothedPlane?.(entityId);
            if (!region || !pose || factions?.[entity.factionId]?.isDefeated) continue;
            const anchor = {
                planeX: pose.planeX,
                planeY: pose.planeY,
                modelElevation: pose.wy,
                anchorRegionId: region.id,
                territoryId: entity.territoryId,
                tileId: entity.tileId,
                isMoving: pose.isMoving,
            };
            anchorGroups.set(entityId, { anchor, region, formations: [entity] });
        }
    }
    const activeMissionByEntityId = renderedFormationIds ? null : getCachedActiveMissionByEntityId(missionsById);
    const territoryFormations = renderedFormationIds ? [] : getCachedFormationsByTerritory(entitiesById, entitiesByTerritory);
    for (let tIdx = 0; tIdx < territoryFormations.length; tIdx += 1) {
        const [territoryId, formations] = territoryFormations[tIdx];
        const region = campaignMap.regionsById[territoryId];
        if (!region) continue;
        for (let fIdx = 0; fIdx < formations.length; fIdx += 1) {
            const entity = formations[fIdx];
            if (!entity || entity.state === 'dead' || (Number(entity.hp) || 0) <= 0) continue;
            if (entity.factionId && factions?.[entity.factionId]?.isDefeated) continue;
            const anchor = resolveFormationAnchorPlane(entity, {
                campaignMap,
                territories,
                sandbox,
                tacticalTiles,
                motionState,
                frontlineAnchors,
                elapsedSec,
                activeMissionByEntityId,
            });
            if (!anchor) continue;
            let grp = anchorGroups.get(anchor.groupKey);
            if (!grp) {
                grp = { anchor, region, formations: [] };
                anchorGroups.set(anchor.groupKey, grp);
            }
            grp.formations.push(entity);
        }
    }

    const activeGroupKeys = cardSmoothingMap ? new Set() : null;
    const safeDt = Math.max(0.001, Math.min(0.1, dt || 0.016));
    const smoothRateMarch = 1 - Math.exp(-safeDt * 13.5);
    const smoothRateFront = 1 - Math.exp(-safeDt * 24.0);
    const fadeInStep = Math.min(1, safeDt / 0.22);

    anchorGroups.forEach(({ anchor, region, formations }) => {
        if (formations.length === 0) return;

        const hasFactionOwned = formations.some((f) => Boolean(f.factionId));
        if (isDenseWorld && !hasFactionOwned && !anchor.isFrontline && anchor.territoryId !== selectedTerritoryId && detailScale < 1.65) {
            return;
        }

        // 优先锁定 3D 部队层连续 60 FPS 平滑物理坐标，彻底消灭 2D 兵牌瞬移与卡顿；2D 模式下也采用限速平滑滑行，永不瞬移
        let renderAnchor = anchor;
        let cardAlpha = 1;
        let leadEntityId = null;
        if (hasFactionOwned) {
            leadEntityId = formations[0]?.id || null;
            for (let fi = 1; fi < formations.length; fi += 1) {
                if (formations[fi].id < leadEntityId) {
                    leadEntityId = formations[fi].id;
                }
            }
        }
        const smooth3d = (typeof resolveSmoothedPlane === 'function' && leadEntityId)
            ? resolveSmoothedPlane(leadEntityId)
            : null;
        const targetPlaneX = (smooth3d && Number.isFinite(smooth3d.planeX)) ? smooth3d.planeX : anchor.planeX;
        const targetPlaneY = (smooth3d && Number.isFinite(smooth3d.planeY)) ? smooth3d.planeY : anchor.planeY;

        if (cardSmoothingMap) {
            const trackKey = hasFactionOwned
                ? `e:${leadEntityId}`
                : `n:${anchor.territoryId}`;
            activeGroupKeys.add(trackKey);
            let prev = cardSmoothingMap.get(trackKey);
            if (!prev) {
                prev = { px: targetPlaneX, py: targetPlaneY, alpha: 0.20, lastSeenSec: elapsedSec };
                cardSmoothingMap.set(trackKey, prev);
            } else {
                const dx = targetPlaneX - prev.px;
                const dy = targetPlaneY - prev.py;
                const jumpDist = Math.hypot(dx, dy);
                if (smooth3d) {
                    // 已由 3D 物理引擎限速巡航平滑：高响应跟紧 3D 模型（零脱节、零瞬移）
                    const followRate = 1 - Math.exp(-safeDt * 28.0);
                    prev.px += dx * followRate;
                    prev.py += dy * followRate;
                } else if (jumpDist > 1e-5) {
                    // 纯 2D 模式同样严格限速连续移动，永不瞬间闪现
                    const maxPlaneStep = Math.max(0.002, 0.24 * safeDt);
                    const rate = anchor.isFrontline && jumpDist < 0.035 ? smoothRateFront : smoothRateMarch;
                    const step = Math.min(jumpDist, Math.min(maxPlaneStep, jumpDist * rate));
                    prev.px += (dx / jumpDist) * step;
                    prev.py += (dy / jumpDist) * step;
                }
                prev.alpha = Math.min(1, prev.alpha + fadeInStep);
                prev.lastSeenSec = elapsedSec;
            }
            cardAlpha = prev.alpha;
            renderAnchor = { ...anchor, planeX: prev.px, planeY: prev.py };
        } else if (smooth3d) {
            renderAnchor = { ...anchor, planeX: targetPlaneX, planeY: targetPlaneY };
        }

        const projected = projectAnchor(renderAnchor, region);
        if (!projected || !Number.isFinite(projected.x) || !Number.isFinite(projected.y)) return;
        const rawCx = projected.x;
        const rawCy = projected.y;
        const depthScale = projected.scale ?? 1;
        if (rawCx < -110 || rawCx > (vp?.width || 1600) + 110 || rawCy < -80 || rawCy > (vp?.height || 1000) + 80) {
            return;
        }

        const effectiveZoom = (projectPlanePoint || projectRegionScreen) ? detailScale : (vp?.zoom ?? 1);
        const baseW = effectiveZoom < 0.85 ? 50 : 62;
        const baseH = effectiveZoom < 0.85 ? 21 : 25;
        const cardScale = Math.max(0.82, Math.min(1.12, depthScale));
        const cardW = Math.round(baseW * cardScale);
        const cardH = Math.round(baseH * cardScale);

        // 战线兵牌采用屏幕空间恒定法线偏移（~22px 紧贴战线丝带外缘），无论 100% 还是 500% 缩放都严密贴在线上不漂移
        let cx = rawCx;
        let cy = rawCy;
        let hasTether = false;
        if (renderAnchor.frontSide && Array.isArray(renderAnchor.frontNormalPlane)) {
            const probeAnchor = {
                ...renderAnchor,
                planeX: renderAnchor.planeX + renderAnchor.frontNormalPlane[0] * 0.004,
                planeY: renderAnchor.planeY + renderAnchor.frontNormalPlane[1] * 0.004,
            };
            const probeProj = projectAnchor(probeAnchor, region);
            let snx = 0;
            let sny = -1;
            if (probeProj && Number.isFinite(probeProj.x) && Number.isFinite(probeProj.y)) {
                const dx = probeProj.x - rawCx;
                const dy = probeProj.y - rawCy;
                const dLen = Math.hypot(dx, dy);
                if (dLen > 0.05) {
                    snx = dx / dLen;
                    sny = dy / dLen;
                }
            }
            const standoffPx = (hasFactionOwned ? (cardH * 0.68 + 7) : 16);
            cx = rawCx + snx * renderAnchor.frontSide * standoffPx;
            cy = rawCy + sny * renderAnchor.frontSide * standoffPx;

            // 紧凑屏幕空间防叠压：同一弯曲战线上相邻战段兵牌若投影过近，沿切向/外法向轻推避让，确保每张兵牌清晰可读
            if (hasFactionOwned) {
                const stx = -sny;
                const sty = snx;
                const padW = cardW * 0.5 + 4;
                const padH = cardH * 0.5 + 4;
                const overlaps = (tx, ty) => placedFrontCards.some(
                    (r) => Math.abs(tx - r.cx) < (padW + r.hw) && Math.abs(ty - r.cy) < (padH + r.hh),
                );
                if (overlaps(cx, cy)) {
                    const stepW = cardW + 8;
                    const stepH = cardH + 7;
                    const candidates = [
                        [cx + stx * stepW * 0.72, cy + sty * stepW * 0.72],
                        [cx - stx * stepW * 0.72, cy - sty * stepW * 0.72],
                        [cx + snx * renderAnchor.frontSide * stepH, cy + sny * renderAnchor.frontSide * stepH],
                        [cx + stx * stepW * 1.15 + snx * renderAnchor.frontSide * stepH * 0.45, cy + sty * stepW * 1.15 + sny * renderAnchor.frontSide * stepH * 0.45],
                        [cx - stx * stepW * 1.15 + snx * renderAnchor.frontSide * stepH * 0.45, cy - sty * stepW * 1.15 + sny * renderAnchor.frontSide * stepH * 0.45],
                    ];
                    const clear = candidates.find(([tx, ty]) => !overlaps(tx, ty));
                    if (clear) {
                        cx = clear[0];
                        cy = clear[1];
                    }
                }
                placedFrontCards.push({ cx, cy, hw: padW, hh: padH });
            }
            hasTether = true;
        }

        formations.sort((a, b) => {
            const selA = selectedSet.has(a.id) ? 1 : 0;
            const selB = selectedSet.has(b.id) ? 1 : 0;
            if (selA !== selB) return selB - selA;
            const humanA = factions[a.factionId]?.isHuman ? 1 : 0;
            const humanB = factions[b.factionId]?.isHuman ? 1 : 0;
            return humanB - humanA || (b.hp || 0) - (a.hp || 0);
        });

        // 中立地方守备采用简洁微型盾标，聚合全部中立守军真实兵力与强弱等级（从 2k 边防到 22k 重镇）
        if (!hasFactionOwned) {
            const neutralForm = formations[0];
            const isSelected = formations.some((f) => selectedSet.has(f.id));
            let totalNeutralStrength = 0;
            let totalNeutralMax = 0;
            let hasHeavyUnit = false;
            formations.forEach((nf) => {
                const baseCnt = Number(nf.metadata?.representedCount) || 5500;
                const hpFrac = nf.maxHp > 0 ? Math.max(0, Math.min(1, (nf.hp ?? nf.maxHp) / nf.maxHp)) : 1;
                totalNeutralStrength += Math.round(baseCnt * hpFrac);
                totalNeutralMax += baseCnt;
                if (nf.metadata?.formationBranch === 'armored_division' || nf.metadata?.formationBranch === 'artillery_brigade') {
                    hasHeavyUnit = true;
                }
            });
            const neutralHpRatio = totalNeutralMax > 0 ? Math.max(0.05, Math.min(1, totalNeutralStrength / totalNeutralMax)) : 1;
            const strengthLabel = totalNeutralStrength >= 10000
                ? `${Math.round(totalNeutralStrength / 1000)}k`
                : (totalNeutralStrength >= 1000 ? `${(totalNeutralStrength / 1000).toFixed(1)}k` : `${totalNeutralStrength}`);
            const garrisonPrefix = language === 'en' ? 'Gar' : '守';
            const badgeText = hasHeavyUnit ? `${garrisonPrefix} ${strengthLabel}★` : `${garrisonPrefix} ${strengthLabel}`;
            const isHeavyHub = totalNeutralStrength >= 12000;
            const badgeW = language === 'en'
                ? (hasHeavyUnit ? 50 : (totalNeutralStrength >= 10000 ? 44 : 42))
                : (hasHeavyUnit ? 42 : (totalNeutralStrength >= 10000 ? 36 : 34));
            const badgeH = 15;
            const bx = Math.round(cx - badgeW * 0.5);
            const by = Math.round(hasTether ? (cy - badgeH * 0.5) : (cy - badgeH - 5));
            ctx.save();
            ctx.globalAlpha = cardAlpha;
            if (hasTether) {
                ctx.strokeStyle = 'rgba(71, 85, 105, 0.72)';
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.moveTo(rawCx, rawCy);
                ctx.lineTo(cx, cy);
                ctx.stroke();
            }
            ctx.fillStyle = theme.key === 'paper_staff'
                ? (isHeavyHub ? 'rgba(254, 243, 199, 0.94)' : 'rgba(255, 252, 244, 0.88)')
                : (isHeavyHub ? 'rgba(30, 41, 59, 0.94)' : 'rgba(15, 23, 42, 0.86)');
            ctx.strokeStyle = isSelected
                ? theme.selectedStroke
                : (isHeavyHub ? '#d97706' : theme.borderStroke);
            ctx.lineWidth = isSelected ? 1.6 : (isHeavyHub ? 1.15 : 0.85);
            roundRect(ctx, bx, by, badgeW, badgeH, 3);
            ctx.fill();
            ctx.stroke();
            if (neutralHpRatio < 0.99) {
                ctx.fillStyle = neutralHpRatio > 0.45 ? 'rgba(100, 116, 139, 0.55)' : 'rgba(239, 68, 68, 0.72)';
                ctx.fillRect(bx + 2, by + badgeH - 2.5, Math.max(2, (badgeW - 4) * neutralHpRatio), 1.6);
            }
            ctx.fillStyle = isHeavyHub && theme.key === 'paper_staff' ? '#92400e' : theme.flagCardSubText;
            ctx.font = '700 8px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(badgeText, cx, by + badgeH * 0.47 + 0.5);
            ctx.restore();
            hitBoxes.push({
                id: neutralForm.id,
                territoryId: neutralForm.territoryId || region.id,
                tileId: neutralForm.tileId || renderAnchor.tileId || null,
                factionId: null,
                isFrontline: Boolean(renderAnchor.isFrontline),
                isMoving: Boolean(renderAnchor.isMoving),
                x: bx,
                y: by,
                w: badgeW,
                h: badgeH,
            });
            return;
        }

        const visibleLimit = effectiveZoom >= 1.35 || renderAnchor.territoryId === selectedTerritoryId || renderAnchor.isFrontline ? 3 : 2;
        const visibleFormations = formations.slice(0, visibleLimit);
        const extraCount = Math.max(0, formations.length - visibleLimit);
        const startY = (renderAnchor.isMoving || renderAnchor.isFrontline)
            ? (cy - cardH * 0.78 - 6)
            : (cy - cardH - 14);
        const cardSpreadStep = renderAnchor.tileId
            ? Math.max(24, Math.round(cardW * 0.72 + 3))
            : (cardW + 6);

        ctx.save();
        ctx.globalAlpha = cardAlpha;
        if (hasTether) {
            const leadFaction = visibleFormations[0]?.factionId ? factions[visibleFormations[0].factionId] : null;
            const tetherColor = leadFaction?.color || theme.borderStroke;
            ctx.save();
            ctx.strokeStyle = hexToRgba(tetherColor, 0.88);
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(rawCx, rawCy);
            ctx.lineTo(cx, cy);
            ctx.stroke();
            ctx.fillStyle = tetherColor;
            ctx.beginPath();
            ctx.arc(rawCx, rawCy, 2.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        visibleFormations.forEach((formation, idx) => {
            const colOffset = visibleFormations.length === 1
                ? 0
                : (idx - (visibleFormations.length - 1) * 0.5) * cardSpreadStep;
            const x = Math.round(cx - cardW * 0.5 + colOffset);
            const y = Math.round(startY - (idx > 1 ? 4 : 0));

            const ownerFaction = formation.factionId ? factions[formation.factionId] : null;
            const ownerTerritory = territories?.[formation.territoryId || region.id] || null;
            const isSelected = selectedSet.has(formation.id);
            const isTileEncircled = Boolean(encircledTileSet && formation.tileId && encircledTileSet.has(formation.tileId));

            drawSingleFormationFlagCard(ctx, {
                x,
                y,
                w: cardW,
                h: cardH,
                formation,
                faction: ownerFaction,
                territory: ownerTerritory,
                isTileEncircled,
                isSelected,
                theme,
                elapsedSec,
                language,
            });

            hitBoxes.push({
                id: formation.id,
                territoryId: formation.territoryId || region.id,
                tileId: formation.tileId || renderAnchor.tileId || null,
                factionId: formation.factionId,
                isFrontline: Boolean(renderAnchor.isFrontline),
                isMoving: Boolean(renderAnchor.isMoving),
                x,
                y,
                w: cardW,
                h: cardH,
            });
        });

        if (extraCount > 0) {
            const badgeX = cx + ((visibleFormations.length - 1) * 0.5) * cardSpreadStep + cardW * 0.5 + 10;
            const badgeY = startY + cardH * 0.5;
            ctx.save();
            ctx.fillStyle = theme.flagCardBg;
            ctx.strokeStyle = theme.flagCardBorder;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(badgeX, badgeY, 9, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = theme.flagCardText;
            ctx.font = '700 9px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`+${extraCount}`, badgeX, badgeY);
            ctx.restore();
        }
        ctx.restore();
    });

    if (cardSmoothingMap && activeGroupKeys) {
        for (const [k, entry] of cardSmoothingMap.entries()) {
            if (!activeGroupKeys.has(k) && (elapsedSec - (entry.lastSeenSec || 0)) > 1.2) {
                cardSmoothingMap.delete(k);
            }
        }
    }

    return hitBoxes;
}
