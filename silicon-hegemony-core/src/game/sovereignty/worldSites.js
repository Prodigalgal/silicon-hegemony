/**
 * @file worldSites.js
 * @description 自由坐标城池与设施创建、坐标建造升级与上层主权同步：
 * - 城池与设施按真实坐标 (planeX, planeY) 锚定，只要坐标未被覆占就归原控制者；
 * - 同步派生 territories/settlements/occupation 时，严格保留正在进行中的旧式 ASSAULT 战线状态。
 */

import {
    BUILDABLE_SITE_COST_MAP,
    BUILDABLE_SITE_MATERIAL_COST_MAP,
    cloneWorldSitesForMutation,
    hasPhysicalWorldSiteBuilding,
    isWaterfrontSiteKind,
    normalizeSiteKind,
    SITE_BUILD_DELIVERIES_MAP,
    SITE_KIND_LABELS,
    SITE_MAX_HP_MAP,
    WORLD_SITE_KINDS,
} from './worldSiteCatalog.js';
import { deductRailMaterials, getAvailableRailMaterials } from '../tactical/orders/tacticalConstructionResources.js';
import { applyConstructionLabor } from './siteConstructionWork.js';
import { getSiteConstructionPlan } from './siteConstructionProfiles.js';
import { formatCivicPrerequisiteError, getCivicConstructionStatus, hasCivicConstructionRequirements } from '../civicPrerequisites.js';
import { ensureWorldSites } from './sites/siteInitialization.js';
import { querySovereigntyAtPlane } from './sovereigntyField.js';
import {
    clampPlane,
    computeDockWaterfrontMetadata,
    findNearestOwnedWaterfrontSpot,
    findNonOverlappingSiteSpot,
    isSitePlacementValidOnTerrain,
    isMountainBuildingCell,
    makeSiteId,
} from './sites/sitePlacement.js';
import { canSiteProjectTerritory, syncSovereigntyFromWorldSites } from './sites/siteSovereigntyProjection.js';
import { syncDerivedTerritoriesAndSitesFromSovereignty } from './sites/siteTerritorySynchronizer.js';
import { getEraDefinition, getEraSiteLabel, getFactionEraIndex, getSiteUnlockEra, isSiteKindUnlockedForEra } from '../eraCatalog.js';
import { getAirfieldApronFootprint, getAirfieldRunwayFootprint, getSiteFootprint, getSitePlacementFootprints,
    siteFootprintDistance, siteFootprintsOverlap } from './worldSiteGeometry.js';
import { findAirfieldRunway } from './sites/airfieldPlacement.js';
import { getSiteExpansionSteps } from './siteDimensions.js';
import { getBaseMapRaster, planeToGrid } from './sovereigntyRaster.js';
import { syncWorldSiteMissileLauncher } from '../strategicLauncherSites.js';
import { queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';

export { isSitePlacementValidOnTerrain, findNonOverlappingSiteSpot } from './sites/sitePlacement.js';
export { createInitialWorldSites, ensureWorldSites } from './sites/siteInitialization.js';
export { SITE_DAMAGED_NO_TERRITORY_HP_RATIO, canSiteProjectTerritory, syncSovereigntyFromWorldSites } from './sites/siteSovereigntyProjection.js';
export { syncDerivedTerritoriesAndSitesFromSovereignty } from './sites/siteTerritorySynchronizer.js';

export {
    WORLD_SITE_KINDS,
    WAREHOUSE_SITE_KINDS,
    BUILDABLE_SITE_COST_MAP,
    BUILDABLE_SITE_MATERIAL_COST_MAP,
    SITE_MAX_HP_MAP,
    SITE_BUILD_DELIVERIES_MAP,
    SITE_KIND_LABELS,
    SITE_KIND_INFO,
    SANDTABLE_WORLD_W,
    SANDTABLE_WORLD_H,
    getSiteWorldRadius,
    getSiteSolidWorldRadius,
    getSiteTerritoryRadiusCells,
    hasPhysicalWorldSiteBuilding,
    isWaterfrontSiteKind,
    findHoveredWorldSite,
    computeWorldDistBetweenPlane,
    getMinSiteSpacingWorld,
    normalizeSiteKind,
    createEmptyWorldSitesRoot,
    cloneWorldSitesForMutation,
    summarizeFactionOwnedSites,
} from './worldSiteCatalog.js';

/**
 * 为通过传统面板/任务/神模式建造的区域建筑在动态像素沙盒中补建实体 worldSites 模型并立刻投影扩大领土，
 * 彻底杜绝「扣钱建了建筑却没有 3D 建模、领土范围也没扩大」的问题！
 */
export function ensureWorldSiteForTerritoryBuilding(state, {
    territoryId,
    factionId = null,
    kind,
    nowMs = 0,
    immediateOperational = true,
} = {}) {
    if (!state?.pixelSandboxEnabled || !state?.campaignMap || !state?.sovereigntyField) {
        return { ok: false, skipped: true };
    }
    const normalizedKind = normalizeSiteKind(kind);
    if (!normalizedKind || normalizedKind === WORLD_SITE_KINDS.CITY) {
        return { ok: false, skipped: true };
    }
    const territory = state.territories?.[territoryId];
    const reg = state.campaignMap.regionsById?.[territoryId];
    const resolvedFactionId = factionId || territory?.owner || null;
    if (!resolvedFactionId || !reg) {
        return { ok: false, skipped: true };
    }

    let sites = ensureWorldSites(state);
    if (!sites) return { ok: false };
    if (Object.isFrozen(sites) || Object.isFrozen(sites.byId)) {
        if (Object.isFrozen(state)) return { ok: false };
        sites = cloneWorldSitesForMutation(sites);
        state.worldSites = sites;
    }

    const existingArr = Object.values(sites.byId);
    const desiredX = Number.isFinite(reg.planeX) ? reg.planeX : 0.5;
    const desiredY = Number.isFinite(reg.planeY) ? reg.planeY : 0.5;
    const centerProbe = querySovereigntyAtPlane(state, desiredX, desiredY);
    const preferCenterNeutralOrOwn = Boolean(
        centerProbe.isLand
        && !centerProbe.isMountain
        && (!centerProbe.ownerFactionId || centerProbe.ownerFactionId === resolvedFactionId),
    );
    // 优先在目标地块中心附近合法干燥空地落位（不拉回远处老主城圈内，确保在边疆地块建造时立即显示3D模型并扩张新领土！）
    let spot = preferCenterNeutralOrOwn
        ? findNonOverlappingSiteSpot(state, {
            factionId: resolvedFactionId,
            kind: normalizedKind,
            desiredX,
            desiredY,
            existingSites: existingArr,
            requireOwnership: false,
            allowExactDesired: true,
            allowOccupyFarmland: true,
            startRingWorld: 1.5,
            maxRingWorld: 6.5,
            ringStepWorld: 0.85,
            angleSeed: (sites.nextSiteSeq ?? 1) + existingArr.length,
        })
        : null;
    if (spot) {
        const spProbe = querySovereigntyAtPlane(state, spot[0], spot[1]);
        if (spProbe.ownerFactionId && spProbe.ownerFactionId !== resolvedFactionId) {
            spot = null;
        }
    }
    if (!spot) {
        spot = findNonOverlappingSiteSpot(state, {
            factionId: resolvedFactionId,
            kind: normalizedKind,
            desiredX,
            desiredY,
            existingSites: existingArr,
            requireOwnership: true,
            allowExactDesired: true,
            allowOccupyFarmland: true,
            startRingWorld: 1.8,
            maxRingWorld: 11.5,
            ringStepWorld: 0.85,
            angleSeed: (sites.nextSiteSeq ?? 1) + existingArr.length + 5,
        });
    }
    if (!spot) return { ok: false };
    const [px, py] = spot;
    const probe = querySovereigntyAtPlane(state, px, py);
    const seq = sites.nextSiteSeq ?? 1;
    const regionName = territory?.name || reg.name || territoryId || '前线坐标';
    const label = SITE_KIND_LABELS[normalizedKind]?.zh || normalizedKind;
    const maxHp = SITE_MAX_HP_MAP[normalizedKind] ?? 260;
    const needsWorker = !immediateOperational;
    const siteRecord = {
        id: `site:${normalizedKind}:${String(seq).padStart(4, '0')}`,
        kind: normalizedKind,
        name: `${regionName}·${label}`,
        enName: `${territory?.enName || reg.enName || territoryId} ${SITE_KIND_LABELS[normalizedKind]?.en || normalizedKind}`,
        planeX: px,
        planeY: py,
        regionId: probe.regionId || territoryId,
        ownerFactionId: resolvedFactionId,
        level: 1,
        isCapital: false,
        status: needsWorker ? 'constructing' : 'operational',
        wasOperational: !needsWorker,
        buildProgress: needsWorker ? 0.08 : 1,
        materialsDelivered: 0,
        materialsRequired: 0,
        hp: needsWorker ? Math.round(maxHp * 0.35) : maxHp,
        maxHp,
        builtAtMs: nowMs,
    };
    if (normalizedKind === WORLD_SITE_KINDS.AIRBASE) {
        siteRecord.runway = findAirfieldRunway(siteRecord, state.campaignMap, sites.byId, state.factions);
        if (!siteRecord.runway) return { ok: false, error: '机场附近没有足够的连续陆地布置跑道。' };
    }
    if (needsWorker) Object.assign(siteRecord, getSiteConstructionPlan(
        normalizedKind, getFactionEraIndex(state.factions?.[resolvedFactionId], 3), { runway: siteRecord.runway },
    ));
    sites.nextSiteSeq = seq + 1;
    sites.byId[siteRecord.id] = siteRecord;
    sites.revision = (sites.revision ?? 0) + 1;
    sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;

    if (!needsWorker) {
        syncSovereigntyFromWorldSites(state);
    }
    syncDerivedTerritoriesAndSitesFromSovereignty(state, nowMs);
    return { ok: true, site: siteRecord };
}

export function constructWorldSiteAtPoint(state, {
    factionId,
    kind,
    planeX,
    planeY,
    nowMs = 0,
    chargeCost = true,
    immediateOperational = false,
    ignoreEraLock = false,
    ignoreOwnership = false,
    placement = null,
} = {}) {
    const isNeutralEdit = factionId === null && ignoreOwnership && !chargeCost && immediateOperational;
    if (!state?.sovereigntyField || (!factionId && !isNeutralEdit) || !kind) {
        return { ok: false, error: '当前战局未启用坐标主权场或参数缺失。' };
    }
    const normalizedKind = normalizeSiteKind(kind);
    if (!normalizedKind || (normalizedKind === WORLD_SITE_KINDS.CITY && !ignoreOwnership)) {
        return { ok: false, error: `不支持的坐标建筑类型：${kind}` };
    }

    const faction = state.factions?.[factionId];
    if (!faction && !isNeutralEdit) {
        return { ok: false, error: '势力不存在。' };
    }
    const factionEraIndex = getFactionEraIndex(faction, 3);
    const footprintOptions = { campaignMap: state.campaignMap, eraIndex: factionEraIndex };
    const modelYaw = Number.isFinite(placement?.modelYaw) ? placement.modelYaw : undefined;
    const allowOccupyFarmland = placement?.allowOccupyFarmland ?? normalizedKind !== WORLD_SITE_KINDS.FARMLAND;
    let existingNear = null;
    if (normalizedKind !== WORLD_SITE_KINDS.LANDMINE && Number.isFinite(planeX) && Number.isFinite(planeY)) {
        const sitesById = state.worldSites?.byId;
        for (const id in sitesById) {
            if (!Object.hasOwn(sitesById, id)) continue;
            const site = sitesById[id];
            if (!site || site.ownerFactionId !== factionId || site.kind !== normalizedKind) continue;
            // 点选真实模型可以传回站点锚点，码头的栈桥则允许直接提交水上命中点。
            const matchesAnchor = Math.abs(site.planeX - planeX) <= 0.000005 && Math.abs(site.planeY - planeY) <= 0.000005;
            if (matchesAnchor || getSitePlacementFootprints(site, footprintOptions)
                .some((footprint) => siteFootprintDistance(footprint, planeX, planeY) <= 1e-6)) {
                existingNear = site;
                break;
            }
        }
    }
    if (existingNear && placement?.onlyNew) {
        return { ok: false, error: '目标坐标已有同类设施。' };
    }
    if (existingNear?.status === 'constructing') {
        return { ok: false, error: '该设施仍在施工，完工后可以继续扩建。' };
    }

    const isNaval = isWaterfrontSiteKind(normalizedKind);
    const raster = getBaseMapRaster(state.campaignMap);
    let targetX = existingNear?.planeX ?? planeX;
    let targetY = existingNear?.planeY ?? planeY;
    let probe = querySovereigntyAtPlane(state, targetX, targetY);

    if (isNaval) {
        // 军港/码头：无论点击近岸浅水还是近岸陆地（8 格内），一律精准吸附至紧贴海面的水际线格（seaDist === 1）确保栈桥真实伸向蓝海！
        const curSeaDist = (probe.isLand && raster?.hasSea && raster.seaDist)
            ? (() => {
                const [gx, gy] = planeToGrid(targetX, targetY, raster.width, raster.height);
                return raster.seaDist[gy * raster.width + gx];
            })()
            : 99;
        if (!existingNear && (!probe.isLand || (raster?.hasSea && curSeaDist > 1))) {
            const snapped = findNearestOwnedWaterfrontSpot(state, factionId, targetX, targetY, 8, !ignoreOwnership);
            if (!snapped) {
                return { ok: false, error: '码头必须修建在己方控制的沿海海岸线上，无法在内陆腹地建造。' };
            }
            [targetX, targetY] = snapped;
            probe = querySovereigntyAtPlane(state, targetX, targetY);
        }
        if (probe.isMountain) {
            return { ok: false, error: '目标坐标位于不可通行的山脉障碍上，无法建造码头。' };
        }
        if (!ignoreOwnership && probe.ownerFactionId !== factionId) {
            return { ok: false, error: '只能在本国实际控制的沿海领土上建设码头。' };
        }
        if (raster?.hasSea && raster.seaDist) {
            const [gx, gy] = planeToGrid(targetX, targetY, raster.width, raster.height);
            if (raster.seaDist[gy * raster.width + gx] > 2) {
                return { ok: false, error: '码头必须修建在临水海岸线附近，无法在内陆腹地建造。' };
            }
        }
    } else {
        if (!probe.isLand) {
            return { ok: false, error: '水域严禁建造除军港/码头外的地面建筑，请在干燥陆地内侧选址。' };
        }
        if (probe.isMountain) {
            return { ok: false, error: '目标坐标位于不可通行的山脉障碍上，无法建造设施。' };
        }
        if (!ignoreOwnership && probe.ownerFactionId !== factionId) {
            return { ok: false, error: '只能在本国实际控制的坐标领土范围内建设设施。' };
        }
    }

    if (!ignoreEraLock && !isSiteKindUnlockedForEra(normalizedKind, factionEraIndex)) {
        const reqEra = getEraDefinition(getSiteUnlockEra(normalizedKind));
        const kindZh = SITE_KIND_LABELS[normalizedKind]?.zh || normalizedKind;
        return {
            ok: false,
            error: `${kindZh}需自然演进至【${reqEra.zh}时代】方可建造。`,
        };
    }
    const checkPrerequisites = regionId => {
        if (ignoreEraLock || (immediateOperational && ignoreOwnership && !chargeCost)) return null;
        if (state.pixelSandboxEnabled && hasCivicConstructionRequirements(normalizedKind) && !regionId) {
            return { ok: false, code: 'waiting_building_prerequisites', error: '施工必须位于满足前置条件的己方区域。' };
        }
        const dependencies = getCivicConstructionStatus(state, factionId, normalizedKind, factionEraIndex, regionId);
        if (dependencies.ready) return null;
        return { ok: false, code: 'waiting_building_prerequisites', missing: dependencies.missing,
            error: formatCivicPrerequisiteError(dependencies.missing) };
    };
    const prerequisiteFailure = checkPrerequisites(existingNear?.regionId ?? probe.regionId);
    if (prerequisiteFailure) return prerequisiteFailure;
    if (raster) {
        const [gx, gy] = planeToGrid(targetX, targetY, raster.width, raster.height);
        if (isMountainBuildingCell(raster, gy * raster.width + gx)) {
            return { ok: false, error: '山脚缓冲区内禁止建造或扩建，请把建筑占地移到远离山体的平地。' };
        }
    }
    const cost = BUILDABLE_SITE_COST_MAP[normalizedKind] ?? 300;
    const materialCost = BUILDABLE_SITE_MATERIAL_COST_MAP[normalizedKind] ?? 0;
    if (chargeCost && (Number(faction.money) || 0) < cost) {
        return { ok: false, error: `资金不足，建设需要 ${cost}。` };
    }
    if (chargeCost && materialCost > 0) {
        const availMaterials = getAvailableRailMaterials(state, factionId);
        if (availMaterials < materialCost) {
            const kindZh = SITE_KIND_LABELS[normalizedKind]?.zh || normalizedKind;
            return { ok: false, error: `物资不足，修建${kindZh}需要 ${materialCost} 物资（当前可用 ${availMaterials}）。` };
        }
    }

    let sites = ensureWorldSites(state);
    if (Object.isFrozen(sites) || Object.isFrozen(sites?.byId)) {
        sites = cloneWorldSitesForMutation(sites);
        state.worldSites = sites;
    }
    let px = clampPlane(targetX);
    let py = clampPlane(targetY);

    const newSiteId = makeSiteId(normalizedKind, sites.nextSiteSeq ?? 1);
    let waterfrontMeta = null;
    let runway = existingNear?.runway;
    const needsWorkerBuild = Boolean(state.pixelSandboxEnabled) && !immediateOperational;
    let constructionPlan = null;
    let plannedMaterials = 0;
    const displacedFarmlandIds = [];
    let modelExpansion = 0;
    if (existingNear) {
        px = existingNear.planeX;
        py = existingNear.planeY;
        const oldExpansion = getSiteExpansionSteps({ ...existingNear, status: 'operational' });
        modelExpansion = Math.min(3, oldExpansion + 1);
        const expanded = getSiteFootprint({ ...existingNear, modelExpansion, status: 'operational' }, {
            ...footprintOptions, reserveAirfieldLand: true,
        });
        if (expanded && (modelExpansion > oldExpansion || existingNear.status === 'ruined')) {
            if (!isSitePlacementValidOnTerrain(state, px, py, normalizedKind, { allowRelaxedCoast: true, footprint: expanded })) {
                return { ok: false, error: '扩建后的占地过于靠近山脚或水域。' };
            }
            const airport = { ...existingNear, status: 'operational' };
            const airfieldSurfaces = [getAirfieldRunwayFootprint(airport), getAirfieldApronFootprint(airport)];
            if (airfieldSurfaces.some((surface) => surface && siteFootprintsOverlap(expanded, surface, 0.14))) {
                return { ok: false, error: '扩建范围会占用机场跑道或停机坪。' };
            }
            for (const other of Object.values(sites.byId)) {
                if (other?.id === existingNear.id || !hasPhysicalWorldSiteBuilding(other)
                    || other.kind === WORLD_SITE_KINDS.FARMLAND || other.kind === WORLD_SITE_KINDS.LANDMINE) continue;
                const occupied = getSitePlacementFootprints(other, {
                    ...footprintOptions,
                    eraIndex: getFactionEraIndex(state.factions?.[other.ownerFactionId], 3),
                });
                if (occupied.some((shape) => siteFootprintsOverlap(expanded, shape))) {
                    return { ok: false, error: '相邻设施占地，无法在原址扩建。' };
                }
            }
            for (const other of Object.values(sites.byId)) {
                if (other?.kind !== WORLD_SITE_KINDS.FARMLAND || other.ownerFactionId !== factionId) continue;
                const field = getSiteFootprint(other, footprintOptions);
                if (field && siteFootprintsOverlap(expanded, field)) displacedFarmlandIds.push(other.id);
            }
        }
    } else {
        const allSites = Object.values(sites.byId);
        const cleanSpot = findNonOverlappingSiteSpot(state, {
            factionId,
            kind: normalizedKind,
            desiredX: px,
            desiredY: py,
            existingSites: allSites,
            requireOwnership: !ignoreOwnership,
            allowExactDesired: true,
            allowOccupyFarmland,
            modelYaw,
            startRingWorld: 1.4,
            maxRingWorld: placement?.maxRingWorld ?? (isNaval ? 5.0 : 10.5),
            ringStepWorld: 0.8,
            angleSeed: (sites.nextSiteSeq ?? 1) + allSites.length,
            acceptSpot: placement?.regionId
                ? (x, y) => querySovereigntyAtPlane(state, x, y).regionId === placement.regionId : null,
        });
        if (!cleanSpot) {
            return {
                ok: false,
                error: isNaval
                    ? '周边海岸线空间不足，无法容纳新的军港/码头。'
                    : '附近没有避开水域、山脚和既有建筑的施工空地。',
            };
        }
        // The paid civic map tool already displayed a specific legal foundation.
        // Never substitute a different spot when validating that exact placement.
        if (placement?.requiredAnchor && (cleanSpot[0] !== placement.requiredAnchor[0] || cleanSpot[1] !== placement.requiredAnchor[1])) {
            return { ok: false, code: 'stale_quote', error: '落地报价已变更，请重新查看合法占地和费用。' };
        }
        [px, py] = cleanSpot;
        probe = querySovereigntyAtPlane(state, px, py);
        const finalPrerequisiteFailure = checkPrerequisites(probe.regionId);
        if (finalPrerequisiteFailure) return finalPrerequisiteFailure;
        waterfrontMeta = isNaval ? computeDockWaterfrontMetadata(raster, px, py) : null;
        const candidate = { id: newSiteId, kind: normalizedKind, ownerFactionId: factionId, planeX: px, planeY: py, modelYaw, ...waterfrontMeta };
        if (state.pixelSandboxEnabled && normalizedKind === WORLD_SITE_KINDS.AIRBASE) {
            runway = findAirfieldRunway(candidate, state.campaignMap, sites.byId, state.factions);
            if (!runway) return { ok: false, error: '机场附近没有足够的连续陆地布置跑道。' };
            candidate.runway = runway;
        }

        if (needsWorkerBuild) {
            constructionPlan = getSiteConstructionPlan(normalizedKind, factionEraIndex, { runway });
            plannedMaterials = Object.values(constructionPlan.constructionRecipe).reduce((a, b) => a + b, 0)
                * constructionPlan.materialsRequired;
            if (plannedMaterials + materialCost > (placement?.materialBudget ?? Infinity)) {
                return { ok: false, code: 'cargo_budget_exhausted', error: '剩余建材额度不足。' };
            }
        }

        // 若新建筑落位占用了群众自然开垦的耕地，自动移除被占用的耕地（耕地可被建筑占用）
        if (allowOccupyFarmland) {
            const placed = getSitePlacementFootprints(candidate, footprintOptions);
            for (const fid in sites.byId) {
                if (!Object.hasOwn(sites.byId, fid)) continue;
                const fs = sites.byId[fid];
                if (!fs || fs.kind !== WORLD_SITE_KINDS.FARMLAND) continue;
                const field = getSiteFootprint(fs, footprintOptions);
                if (field && placed.some((shape) => siteFootprintsOverlap(shape, field, 0.21))) {
                    delete sites.byId[fid];
                    displacedFarmlandIds.push(fid);
                }
            }
        }
    }

    if (chargeCost) {
        faction.money = Math.max(0, Math.round((Number(faction.money) || 0) - cost));
        if (materialCost > 0) {
            deductRailMaterials(state, factionId, materialCost, probe.regionId, nowMs);
        }
    }

    const regionName = state.territories?.[probe.regionId]?.name || probe.regionId || '前线坐标';
    const label = getEraSiteLabel(normalizedKind, factionEraIndex, 'zh', SITE_KIND_LABELS[normalizedKind]);
    const labelEn = getEraSiteLabel(normalizedKind, factionEraIndex, 'en', SITE_KIND_LABELS[normalizedKind]);
    const maxHp = SITE_MAX_HP_MAP[normalizedKind] ?? 260;
    // 动态像素沙盒模式下：默认以真实工地形态启动等待工人搬料完工；若指定 immediateOperational（如任务/宏指令落成）则立即落成并扩张领土！
    let siteRecord;

    if (existingNear) {
        const wasAlreadyOperational = existingNear.status === 'operational' || (Number(existingNear.level) || 1) >= 1 && existingNear.status !== 'constructing' && existingNear.status !== 'ruined';
        siteRecord = {
            ...existingNear,
            level: (Number(existingNear.level) || 1) + 1,
            // 再次付费扩建可以顺带翻新到当前文明时代；单纯晋升时代不会改到这里。
            eraTier: Math.max(Number.isFinite(existingNear.eraTier) ? existingNear.eraTier : 0, factionEraIndex),
            modelExpansion,
            maxHp: Math.round(maxHp * (1 + Math.min(3, Number(existingNear.level) || 1) * 0.25)),
            ...(needsWorkerBuild
                ? {
                    status: 'constructing',
                    wasOperational: wasAlreadyOperational,
                    buildProgress: wasAlreadyOperational ? 0.35 : 0.08,
                    materialsDelivered: 0,
                    constructionLastWorkSec: null,
                    constructionLaborBudget: 0,
                    ...getSiteConstructionPlan(normalizedKind, factionEraIndex, {
                        upgrading: wasAlreadyOperational, modelExpansion, runway,
                    }),
                }
                : { status: 'operational', wasOperational: true, buildProgress: 1, hp: Math.round(maxHp * (1 + Math.min(3, Number(existingNear.level) || 1) * 0.25)) }),
            updatedAtMs: nowMs,
        };
        sites.byId[siteRecord.id] = siteRecord;
        for (const id of displacedFarmlandIds) delete sites.byId[id];
    } else {
        const seq = sites.nextSiteSeq ?? 1;
        sites.nextSiteSeq = seq + 1;
        const isCity = normalizedKind === WORLD_SITE_KINDS.CITY;
        const provincialCityId = `site:city:${probe.regionId}`;
        const activatesProvincialCity = isCity && probe.regionId && !hasPhysicalWorldSiteBuilding(sites.byId[provincialCityId]);
        siteRecord = {
            id: activatesProvincialCity ? provincialCityId : newSiteId,
            kind: normalizedKind,
            name: `${regionName}·${label}`,
            enName: `${state.territories?.[probe.regionId]?.enName || probe.regionId || 'Sector'} ${labelEn}`,
            planeX: px,
            planeY: py,
            ...(modelYaw === undefined ? {} : { modelYaw }),
            ...(runway ? { runway } : {}),
            ...(waterfrontMeta || {}),
            regionId: probe.regionId,
            ownerFactionId: factionId,
            level: 1,
            // 建筑时代等级固定为建造时文明水平；势力晋升时代后仍需单独付费升级。
            eraTier: factionEraIndex,
            isCapital: false,
            ...(isCity ? { isMainCity: true, population: 50000, moneyYield: 50 } : {}),
            status: needsWorkerBuild ? 'constructing' : 'operational',
            buildProgress: needsWorkerBuild ? 0.08 : 1,
            materialsDelivered: 0,
            materialsRequired: 0,
            ...constructionPlan,
            hp: needsWorkerBuild ? Math.round(maxHp * 0.28) : maxHp,
            maxHp,
            builtAtMs: nowMs,
        };
        sites.byId[siteRecord.id] = siteRecord;
    }
    sites.revision = (sites.revision ?? 0) + 1;
    sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;
    syncWorldSiteMissileLauncher(state, siteRecord);

    if (state.pixelSandboxEnabled && (!needsWorkerBuild || existingNear)) {
        syncSovereigntyFromWorldSites(state);
    }
    syncDerivedTerritoriesAndSitesFromSovereignty(state, nowMs);

    return {
        ok: true,
        site: siteRecord,
        upgraded: Boolean(existingNear),
        constructing: needsWorkerBuild,
        displacedFarmlandIds,
        cost: chargeCost ? cost : 0,
        materialCost: chargeCost ? materialCost : 0,
        plannedMaterials,
    };
}

/**
 * 普通群众在己方开阔平原自然开垦一块可耕作农田（严格避让所有既有建筑、山脉与其他耕地；后续可被新建建筑占用替换）。
 */
export function reclaimFarmlandAtPoint(state, {
    factionId,
    planeX,
    planeY,
    exactPosition = false,
    nowMs = 0,
} = {}) {
    if (!state?.sovereigntyField || !factionId) return { ok: false };
    let sites = ensureWorldSites(state);
    if (!sites) return { ok: false };
    if (Object.isFrozen(sites) || Object.isFrozen(sites.byId)) {
        if (Object.isFrozen(state)) return { ok: false };
        sites = cloneWorldSitesForMutation(sites);
        state.worldSites = sites;
    }
    const existingArr = Object.values(sites.byId);
    const ownFarms = existingArr.filter((s) => s && s.ownerFactionId === factionId && s.kind === WORLD_SITE_KINDS.FARMLAND);
    if (ownFarms.length >= 12) return { ok: false };

    const spot = findNonOverlappingSiteSpot(state, {
        factionId,
        kind: WORLD_SITE_KINDS.FARMLAND,
        desiredX: planeX,
        desiredY: planeY,
        existingSites: existingArr,
        requireOwnership: true,
        allowExactDesired: true,
        allowOccupyFarmland: false,
        startRingWorld: 1.4,
        maxRingWorld: 7.5,
        ringStepWorld: 0.85,
        angleSeed: (sites.nextSiteSeq ?? 1) + ownFarms.length * 3,
    });
    if (!spot) return { ok: false };
    const [fx, fy] = spot;
    if (exactPosition && (Math.abs(planeX - fx) > 1e-7 || Math.abs(planeY - fy) > 1e-7)) return { ok: false };
    const probe = querySovereigntyAtPlane(state, fx, fy);
    const seq = sites.nextSiteSeq ?? 1;
    sites.nextSiteSeq = seq + 1;
    const regionName = state.territories?.[probe.regionId]?.name || '乡野';
    const farmSite = {
        id: `site:${WORLD_SITE_KINDS.FARMLAND}:${String(seq).padStart(4, '0')}`,
        kind: WORLD_SITE_KINDS.FARMLAND,
        name: `${regionName}·自垦耕地`,
        enName: `${state.territories?.[probe.regionId]?.enName || 'Plains'} Farmland`,
        planeX: fx,
        planeY: fy,
        regionId: probe.regionId || null,
        ownerFactionId: factionId,
        level: 1,
        eraTier: 0,
        isCapital: false,
        isReclaimedFarmland: true,
        status: 'operational',
        buildProgress: 1,
        materialsDelivered: 0,
        materialsRequired: 0,
        hp: SITE_MAX_HP_MAP[WORLD_SITE_KINDS.FARMLAND] ?? 100,
        maxHp: SITE_MAX_HP_MAP[WORLD_SITE_KINDS.FARMLAND] ?? 100,
        builtAtMs: nowMs,
    };
    sites.byId[farmSite.id] = farmSite;
    sites.revision = (sites.revision ?? 0) + 1;
    sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;
    return { ok: true, site: farmSite };
}

/**
 * 工人向施工工地交付 1 批建材并推进修建、抢修受损建筑，或修复占领被摧毁的无主废墟（严格兼容 Redux 冻结态）。
 */
export function applyWorkerProgressToSite(state, siteId, { mode = 'build', power = 1, workerFactionId = null, nowSec } = {}) {
    if (!state?.worldSites?.byId?.[siteId]) return { ok: false };
    let sites = state.worldSites;
    let site = sites.byId[siteId];
    if (Object.isFrozen(sites) || Object.isFrozen(sites.byId) || Object.isFrozen(site)) {
        if (Object.isFrozen(state)) return { ok: false };
        sites = cloneWorldSitesForMutation(sites);
        state.worldSites = sites;
        site = sites.byId[siteId];
    }
    if (!site) return { ok: false };
    const maxHp = Math.max(40, Number(site.maxHp) || SITE_MAX_HP_MAP[site.kind] || 260);
    site.maxHp = maxHp;

    // 1. 废墟修复占领：任何势力的工人搬运建材修好废墟后，建筑归属该工人势力并立即投影扩大领土！
    if (site.status === 'ruined' && workerFactionId && mode !== 'build_labor') {
        const req = Math.max(2, Number(site.materialsRequired) || Math.ceil((SITE_BUILD_DELIVERIES_MAP[site.kind] || 3) * 0.75));
        site.materialsRequired = req;
        // 若换了一方工人前来抢修，重置对方的半途修复进度
        if (site.capturingFactionId && site.capturingFactionId !== workerFactionId) {
            site.materialsDelivered = 0;
        }
        site.capturingFactionId = workerFactionId;
        site.materialsDelivered = Math.min(req, (Number(site.materialsDelivered) || 0) + power);
        const ratio = Math.min(1, site.materialsDelivered / req);
        site.buildProgress = Number(ratio.toFixed(3));
        site.hp = Math.min(maxHp, Math.round(maxHp * (0.20 + ratio * 0.80)));
        let captured = false;
        if (site.materialsDelivered >= req) {
            const prevOwner = site.formerOwnerFactionId ?? null;
            site.status = 'operational';
            site.ownerFactionId = workerFactionId;
            site.buildProgress = 1;
            site.hp = maxHp;
            site.capturedAtMs = state.simulationTimeMs ?? 0;
            delete site.capturingFactionId;
            delete site.ruinedByFactionId;
            captured = true;
            syncWorldSiteMissileLauncher(state, site);
            if (state.pixelSandboxEnabled) {
                syncSovereigntyFromWorldSites(state);
            }
            syncDerivedTerritoriesAndSitesFromSovereignty(state, state.simulationTimeMs ?? 0);
            if (state.realtime && prevOwner !== workerFactionId) {
                const fName = state.factions?.[workerFactionId]?.name || workerFactionId;
                queueWorldEvent(state, {
                    category: 'combat',
                    severity: site.kind === WORLD_SITE_KINDS.CITY ? 'important' : 'notice',
                    factionIds: [workerFactionId, prevOwner].filter(Boolean),
                    dedupeKey: `ruin_captured:${site.id}:${workerFactionId}`,
                    watchPriority: 74,
                    title: `废墟修复占领：${site.name}`,
                    summary: `${fName} 的工人完成废墟抢修并接管了 ${site.name}，周边领土随之扩张归属 ${fName}！`,
                });
            }
        }
        sites.revision = (sites.revision ?? 0) + 1;
        sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;
        return { ok: true, completed: captured, captured, site };
    }

    // 2. 新建工地施工推进：完工后立即触发建筑领土投影扩张！
    if (site.status === 'constructing' && (mode === 'build' || mode === 'build_labor')) {
        if (workerFactionId && site.ownerFactionId !== workerFactionId) return { ok: false };
        if (state.pixelSandboxEnabled && hasCivicConstructionRequirements(site.kind)) {
            const owner = site.ownerFactionId;
            const requirements = getCivicConstructionStatus(state, owner, site.kind,
                getFactionEraIndex(state.factions?.[owner], 3), site.regionId);
            if (!requirements.ready) return { ok: false, code: 'waiting_building_prerequisites', missing: requirements.missing };
        }
        const req = Math.max(1, Number(site.materialsRequired) || SITE_BUILD_DELIVERIES_MAP[site.kind] || 3);
        site.materialsRequired = req;
        if (mode === 'build') {
            const received = Number(site.materialsDelivered) || 0;
            if (received >= req) return { ok: false };
            site.materialsDelivered = Math.min(req, received + Math.max(0, power));
            sites.revision = (sites.revision ?? 0) + 1;
            return { ok: true, completed: false, site };
        }
        if (applyConstructionLabor(site, power, nowSec) <= 0) return { ok: false };
        const priorHp = Number(site.hp) || 0;
        site.hp = Math.max(priorHp, Math.min(maxHp, Math.round(maxHp * (0.28 + site.buildProgress * 0.72))));
        let completed = false;
        if (site.buildProgress >= 1 - 1e-6) {
            if (site.kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK && !site.wasOperational
                && site.housingOpenedAtMs == null) {
                site.housingOpenedAtMs = Math.max(state.simulationTimeMs ?? 0, Number.isFinite(nowSec) ? nowSec * 1000 : 0);
            }
            site.status = 'operational';
            site.wasOperational = true;
            site.buildProgress = 1;
            site.hp = maxHp;
            delete site.constructionLastWorkSec;
            delete site.constructionLaborBudget;
            completed = true;
            syncWorldSiteMissileLauncher(state, site);
            if (state.pixelSandboxEnabled) {
                syncSovereigntyFromWorldSites(state);
            }
            syncDerivedTerritoriesAndSitesFromSovereignty(state, state.simulationTimeMs ?? 0);
        }
        sites.revision = (sites.revision ?? 0) + 1;
        if (completed) sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;
        return { ok: true, completed, site };
    }

    // 3. 受损建筑抢修回血（若从严重损坏状态修复至 >= 50% 恢复运转，立即恢复其领土投影！）
    const curHp = Number.isFinite(site.hp) ? site.hp : maxHp;
    if (mode !== 'build_labor' && curHp < maxHp) {
        const couldProjectBefore = canSiteProjectTerritory(site);
        const repairAmt = Math.max(45, Math.round(maxHp * 0.28 * power));
        site.hp = Math.min(maxHp, curHp + repairAmt);
        const repairedFull = site.hp >= maxHp;
        const projectionChanged = !couldProjectBefore && canSiteProjectTerritory(site);
        syncWorldSiteMissileLauncher(state, site);
        sites.revision = (sites.revision ?? 0) + 1;
        sites.hpRevision = (sites.hpRevision ?? 0) + 1;
        if (repairedFull || projectionChanged) {
            sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;
        }
        if (projectionChanged && (state.pixelSandboxEnabled || state.sovereigntyField?.chunks)) {
            syncSovereigntyFromWorldSites(state);
            syncDerivedTerritoriesAndSitesFromSovereignty(state, state.simulationTimeMs ?? 0);
        }
        return { ok: true, repairedFull, site };
    }
    return { ok: false };
}

/**
 * 炮火/战斗对敌方坐标建筑造成真实结构损毁：
 * - 耐久度归零时建筑被摧毁为「无主废墟（status: 'ruined'）」并撤回其领土投影，等待攻守双方工人修复占领！
 */
export function damageWorldSite(state, siteId, damageAmount = 0, { attackerFactionId = null } = {}) {
    if (!state?.worldSites?.byId?.[siteId] || damageAmount <= 0) return { ok: false };
    let sites = state.worldSites;
    let site = sites.byId[siteId];
    if (Object.isFrozen(sites) || Object.isFrozen(sites.byId) || Object.isFrozen(site)) {
        if (Object.isFrozen(state)) return { ok: false };
        sites = cloneWorldSitesForMutation(sites);
        state.worldSites = sites;
        site = sites.byId[siteId];
    }
    if (!site || site.status === 'ruined' || site.kind === WORLD_SITE_KINDS.FARMLAND) return { ok: false };
    const maxHp = Math.max(100, Number(site.maxHp) || SITE_MAX_HP_MAP[site.kind] || 260);
    site.maxHp = maxHp;
    const curHp = Number.isFinite(site.hp) ? site.hp : maxHp;
    const nextHp = Math.max(0, Math.round(curHp - damageAmount));
    if (nextHp !== curHp) {
        const couldProjectBefore = canSiteProjectTerritory(site);
        site.hp = nextHp;
        let destroyed = false;
        if (nextHp <= 0) {
            const prevOwner = site.ownerFactionId ?? null;
            const wasCapital = Boolean(site.isCapital);
            site.formerOwnerFactionId = prevOwner;
            site.ownerFactionId = null;
            site.status = 'ruined';
            if (site.kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK) {
                site.housingLostAtMs = state.simulationTimeMs ?? 0;
            }
            site.wasOperational = false;
            site.isCapital = false;
            site.ruinedByFactionId = attackerFactionId;
            site.buildProgress = 0;
            site.materialsDelivered = 0;
            site.materialsRequired = Math.max(2, Math.ceil((SITE_BUILD_DELIVERIES_MAP[site.kind] || 3) * 0.75));
            syncWorldSiteMissileLauncher(state, site);
            destroyed = true;
            if (wasCapital && prevOwner) {
                const fallbackCap = Object.values(sites.byId)
                    .filter((s) => s && s.id !== site.id && s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === prevOwner && s.status !== 'ruined')
                    .sort((a, b) => (b.population || 0) - (a.population || 0))[0];
                if (fallbackCap) {
                    fallbackCap.isCapital = true;
                }
            }
            sites.revision = (sites.revision ?? 0) + 1;
            sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;
            sites.hpRevision = (sites.hpRevision ?? 0) + 1;
            if (state.pixelSandboxEnabled || state.sovereigntyField?.chunks) {
                // 建筑被打爆化为废墟后，立即重新投影全图主权栅格并同步省域归属，使对应势力范围即刻收缩回去！
                syncSovereigntyFromWorldSites(state);
                syncDerivedTerritoriesAndSitesFromSovereignty(state, state.simulationTimeMs ?? 0);
            }
            if (state.realtime && prevOwner) {
                queueWorldEvent(state, {
                    category: 'combat',
                    severity: site.kind === WORLD_SITE_KINDS.CITY ? 'important' : 'notice',
                    factionIds: [attackerFactionId, prevOwner].filter(Boolean),
                    dedupeKey: `site_ruined:${site.id}:${state.simulationTimeMs ?? 0}`,
                    watchPriority: 72,
                    title: `建筑被毁化为废墟：${site.name}`,
                    summary: `${site.name} 在炮火中被摧毁为无主废墟，对应势力范围随之收缩回退，双方工人均可前往修复占领！`,
                });
            }
            return { ok: true, hp: nextHp, maxHp, damaged: nextHp < maxHp, destroyed, site };
        }
        syncWorldSiteMissileLauncher(state, site);
        const projectionChanged = couldProjectBefore && !canSiteProjectTerritory(site);
        const crossedRepairStart = curHp >= maxHp - 2 && nextHp < maxHp - 2;
        sites.revision = (sites.revision ?? 0) + 1;
        sites.hpRevision = (sites.hpRevision ?? 0) + 1;
        if (projectionChanged || crossedRepairStart) {
            sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;
        }
        // 若建筑遭到严重损毁（HP 跌破 50% 失效阈值），即刻撤回该建筑的领土投影！
        if (projectionChanged && (state.pixelSandboxEnabled || state.sovereigntyField?.chunks)) {
            syncSovereigntyFromWorldSites(state);
            syncDerivedTerritoriesAndSitesFromSovereignty(state, state.simulationTimeMs ?? 0);
        }
        return { ok: true, hp: nextHp, maxHp, damaged: nextHp < maxHp, destroyed, site };
    }
    return { ok: false };
}

/**
 * 原子移除已引爆消耗的地雷阵站点（严格兼容 Redux 冻结态）。
 */
export function consumeLandmineSite(state, siteId) {
    if (!state?.worldSites?.byId?.[siteId]) return { ok: false };
    let sites = state.worldSites;
    if (Object.isFrozen(sites) || Object.isFrozen(sites.byId)) {
        if (Object.isFrozen(state)) return { ok: false };
        sites = cloneWorldSitesForMutation(sites);
        state.worldSites = sites;
    }
    const site = sites.byId[siteId];
    if (!site || site.kind !== WORLD_SITE_KINDS.LANDMINE) return { ok: false };
    delete sites.byId[siteId];
    sites.revision = (sites.revision ?? 0) + 1;
    sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;
    return { ok: true, site };
}
