import { BATTLEFIELD_ROLES, ROLE_SPEC_BY_CODE, SANDBOX_NEUTRAL_FACTION_ID, ZOMBIE_FACTION_ID } from '../../game/battlefield/battlefieldCatalog.js';
import { queueTransportVehicleBuild } from '../../game/battlefield/transportFleet.js';
import { ensureBattlefieldSimulation } from '../../game/battlefield/battlefieldRegistry.js';
import { clampToPassablePlanePoint, isPassablePlanePoint } from '../../game/battlefield/continuousPathfinding.js';
import { CIVIC_ROAD_TOOL, CIVIC_UNIT_PRICE, CIVIC_PLACEMENT_WAIT_MS, quoteCivicRoadPlacement, civicPlacementAdmission, previewCivicSite } from './civilSandboxPlacement.js';
import { nearbyCivicUnitOccupancy, quoteCivicUnitPlacement } from './civicUnitPlacement.js';
import { getFactionEraIndex, resolveEraIndex } from '../../game/eraCatalog.js';
import { getBaseMapRaster, getOriginalMapRaster, withSandboxTerrainEdits } from '../../game/sovereignty/sovereigntyRaster.js';
import { querySovereigntyAtPlane } from '../../game/sovereignty/sovereigntyField.js';
import { getSiteFootprint, siteFootprintDistance } from '../../game/sovereignty/worldSiteGeometry.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS, hasPhysicalWorldSiteBuilding } from '../../game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint, syncDerivedTerritoriesAndSitesFromSovereignty, syncSovereigntyFromWorldSites } from '../../game/sovereignty/worldSites.js';
import { reconcileWorldSiteMissileLaunchers, syncWorldSiteMissileLauncher } from '../../game/strategicLauncherSites.js';

export const SANDBOX_WORLD_ACTIONS = Object.freeze({
    PLACE_UNIT: 'place_unit',
    RESTORE_UNIT: 'restore_unit',
    REMOVE_UNIT: 'remove_unit',
    MOVE_UNIT: 'move_unit',
    TRANSFER_UNIT: 'transfer_unit',
    PLACE_SITE: 'place_site',
    QUEUE_CIVIC_ROAD: CIVIC_ROAD_TOOL,
    RESTORE_SITE: 'restore_site',
    REMOVE_SITE: 'remove_site',
    TRANSFER_SITE: 'transfer_site',
    TRANSFER_REGION: 'transfer_region',
    RELEASE_REGION: 'release_region',
    PAINT_TERRAIN: 'paint_terrain',
});

const UNIT_ACTIONS = new Set([
    SANDBOX_WORLD_ACTIONS.PLACE_UNIT, SANDBOX_WORLD_ACTIONS.RESTORE_UNIT, SANDBOX_WORLD_ACTIONS.REMOVE_UNIT,
    SANDBOX_WORLD_ACTIONS.MOVE_UNIT, SANDBOX_WORLD_ACTIONS.TRANSFER_UNIT,
]);
const SITE_ACTIONS = new Set([
    SANDBOX_WORLD_ACTIONS.PLACE_SITE, SANDBOX_WORLD_ACTIONS.RESTORE_SITE,
    SANDBOX_WORLD_ACTIONS.REMOVE_SITE, SANDBOX_WORLD_ACTIONS.TRANSFER_SITE,
]);
const TERRAIN_KINDS = new Set(['plains', 'forest', 'mountain', 'water', 'restore']);

function failed(error) {
    return { ok: false, error, summary: error };
}

function resolvePoint(state, payload, regionId) {
    const region = state.campaignMap?.regionsById?.[regionId];
    const x = payload.planeX ?? region?.planeX;
    const y = payload.planeY ?? region?.planeY;
    return Number.isFinite(x) && Number.isFinite(y) && x > 0 && x < 1 && y > 0 && y < 1 ? { x, y } : null;
}

function resolvePlacementFaction(state, factionId) {
    return factionId ?? Object.values(state.factions).find((faction) => faction.isHuman)?.id ?? Object.keys(state.factions)[0];
}

function syncEditedWorld(state, resetFacilityRegionId) {
    syncSovereigntyFromWorldSites(state);
    syncDerivedTerritoriesAndSitesFromSovereignty(state, state.simulationTimeMs ?? 0, {
        preserveTacticalTileOwners: false, resetFacilityRegionId,
    });
    reconcileWorldSiteMissileLaunchers(state);
}

function editUnit(state, sim, action, payload, point, factionId) {
    if (!sim) return failed('像素战场尚未加载。');
    if (action === SANDBOX_WORLD_ACTIONS.PLACE_UNIT) {
        const challenge = payload.placementMode === 'challenge';
        if (!challenge && (!point || !isPassablePlanePoint(state.campaignMap, point.x, point.y))) return failed('请点击可通行的陆地。');
        const role = payload.unitRole;
        if (!challenge && (!Number.isInteger(role) || !ROLE_SPEC_BY_CODE[role])) return failed('未知的战场兵种。');
        const owner = role === BATTLEFIELD_ROLES.ZOMBIE ? ZOMBIE_FACTION_ID
            : (payload.targetFactionId === '__NEUTRAL__' ? SANDBOX_NEUTRAL_FACTION_ID : resolvePlacementFaction(state, factionId));
        const factionEra = getFactionEraIndex(state.factions?.[owner]);
        const eraIndex = challenge ? factionEra : resolveEraIndex(payload.eraIndex, factionEra);
        let count = Math.min(40, Math.max(1, Math.floor(Number(payload.count) || 1)));
        let quote = null;
        if (challenge) {
            quote = quoteCivicUnitPlacement(state, owner, point && [point.x,point.y], payload, {
                factionCount:sim.countFactionUnits(owner), total:sim.activeCount, capacity:sim.capacity,
                bodies:nearbyCivicUnitOccupancy(sim,[point?.x,point?.y],payload.spreadMetres),
            });
            if (!quote.ok) return { ...failed(quote.error), reason:quote.reason };
            if (payload.civicQuoteKey != null && quote.quoteKey !== payload.civicQuoteKey) {
                return { ...failed('落点或容量已变化；请重新预览再投放。'), reason:'stale_quote' };
            }
            count = quote.count;
        }
        const spots=quote?.spots;
        const unitUids = [];
        for (let index = 0; index < (spots?.length??count) && unitUids.length<count; index += 1) {
            const angle = index * 2.39996;
            const distance = Math.sqrt(index) * 0.28;
            const [candidateX,candidateY] = spots?.[index]??[point.x+Math.cos(angle)*distance/SANDTABLE_WORLD_W,
                point.y+Math.sin(angle)*distance/SANDTABLE_WORLD_H];
            if (!isPassablePlanePoint(state.campaignMap, candidateX, candidateY)
                || (challenge && querySovereigntyAtPlane(state, candidateX, candidateY).ownerFactionId !== owner)) continue;
            const unit = sim.spawnUnit({ factionId: owner, role, x: candidateX, y: candidateY, eraIndex,
                exactPosition: true, ignoreFactionLimit: !challenge, lockEra: !challenge && Number.isInteger(payload.eraIndex) });
            if (unit < 0) break;
            unitUids.push(sim.unitUid[unit]);
        }
        if (unitUids.length === 0) return failed('战场单位已达容量，或此处没有可用空间。');
        const cost = challenge ? unitUids.length * CIVIC_UNIT_PRICE[role] : 0;
        if (cost) state.factions[owner].money -= cost;
        return { ok: true, count: unitUids.length, unitUids, factionId: owner, cost,
            ...(quote ? { requestedCount:quote.requested, placementPoint:{ x:quote.point[0], y:quote.point[1] } } : {}),
            summary: cost ? `已投放 ${unitUids.length} 个单位，扣除 ${cost} 国库资金。` : `已在地图上投放 ${unitUids.length} 个单位。` };
    }

    const idx = sim.findUnitIdxByUid(Number(payload.unitUid));
    if (!(idx >= 0)) return failed('请点选仍在战场上的单位。');
    const name = sim.unitName[idx];
    if (action === SANDBOX_WORLD_ACTIONS.RESTORE_UNIT) {
        sim.hp[idx] = sim.maxHp[idx];
        sim.ammo[idx] = sim.maxAmmo[idx];
        sim.morale[idx] = 1;
        sim.suppression[idx] = sim.fatigue[idx] = sim.infectionBites[idx] = 0;
        return { ok: true, summary: `已恢复 ${name} 的生命、弹药和士气。` };
    }
    if (action === SANDBOX_WORLD_ACTIONS.REMOVE_UNIT) {
        sim.killUnit(idx);
        return { ok: true, summary: `已移除 ${name}。` };
    }
    if (sim.embarkedFerryId[idx] >= 0) return failed('请选择已离开运输载具的单位。');
    if (action === SANDBOX_WORLD_ACTIONS.MOVE_UNIT) {
        if (!point || !isPassablePlanePoint(state.campaignMap, point.x, point.y)) return failed('请点击可通行的陆地作为目的地。');
        sim.moveUnitForSandbox(idx, point.x, point.y);
        return { ok: true, summary: `已移动 ${name}。` };
    }
    if (sim.role[idx] === BATTLEFIELD_ROLES.ZOMBIE) return failed('丧尸可以移除、移动或恢复生命。');
    const owner = payload.targetFactionId === '__NEUTRAL__' ? SANDBOX_NEUTRAL_FACTION_ID : factionId;
    if (!owner) return failed('请选择要接收该单位的势力。');
    const fIdx = sim.registerFaction(owner);
    if (fIdx < 0) return failed('战场势力已达容量。');
    sim.moveUnitForSandbox(idx, sim.x[idx], sim.y[idx]);
    sim.setUnitFaction(idx, fIdx);
    return { ok: true, factionId: owner, summary: `${name} 已归属 ${state.factions[owner]?.name ?? '中立'}。` };
}

function editSite(state, action, payload, point, factionId, regionId) {
    if (action === SANDBOX_WORLD_ACTIONS.PLACE_SITE) {
        if (!point) return failed('请选择地图上的建造位置。');
        const owner = payload.targetFactionId === '__NEUTRAL__' ? null : resolvePlacementFaction(state, factionId);
        const challenge = payload.placementMode === 'challenge';
        const quote = challenge ? previewCivicSite(state, payload, owner, [point.x, point.y]) : null;
        if (quote && payload.civicQuoteKey != null && (!quote.ok || payload.civicQuoteKey !== quote.quoteKey)) {
            return { ...failed('落地报价已变更，请重新查看合法占地和费用。'), reason: 'stale_quote',
                ...(quote.reason ? { previewReason: quote.reason } : {}) };
        }
        if (quote && !quote.ok) return { ...failed(quote.error), reason: quote.reason };
        const moneyBefore = Number(state.factions?.[owner]?.money) || 0;
        const result = constructWorldSiteAtPoint(state, {
            factionId: owner,
            kind: payload.buildingType ?? payload.entityType,
            planeX: quote?.point[0] ?? point.x,
            planeY: quote?.point[1] ?? point.y,
            chargeCost: challenge,
            immediateOperational: !challenge,
            ignoreEraLock: !challenge,
            ignoreOwnership: !challenge,
            nowMs: state.simulationTimeMs ?? 0,
            ...(challenge ? { placement: { regionId, onlyNew: true, allowOccupyFarmland: false, requiredAnchor: quote.point } } : {}),
        });
        if (!result.ok) return { ...failed(result.error), ...(result.code ? { reason: result.code } : {}) };
        const site = result.site;
        if (owner && site.kind === WORLD_SITE_KINDS.CITY && !Object.values(state.worldSites.byId).some((entry) => (
            entry.ownerFactionId === owner && entry.isCapital && entry.status === 'operational'
        ))) site.isCapital = true;
        if (owner && site.kind === WORLD_SITE_KINDS.MISSILE_SILO) {
            syncWorldSiteMissileLauncher(state, site, site.regionId, { fullySupplied: true });
        }
        return { ok: true, count: 1, cost: challenge ? moneyBefore - (Number(state.factions?.[owner]?.money) || 0) : 0,
            territoryId: site.regionId, siteId: site.id, factionId: owner, constructionStatus: site.status,
            ...(challenge ? { anchor: [site.planeX, site.planeY] } : {}),
            summary: challenge ? `${site.name} 已开工，等待工人与建材。` : `${site.name} 已${result.upgraded ? '扩建' : '建成'}。` };
    }

    const site = state.worldSites?.byId?.[payload.siteId];
    if (!site || !hasPhysicalWorldSiteBuilding(site)) return failed('请点选地图上的设施或废墟。');
    if (action === SANDBOX_WORLD_ACTIONS.REMOVE_SITE) {
        delete state.worldSites.byId[site.id];
    } else if (action === SANDBOX_WORLD_ACTIONS.RESTORE_SITE) {
        if (site.status === 'ruined') site.ownerFactionId ??= site.formerOwnerFactionId ?? factionId;
        site.status = 'operational';
        site.hp = site.maxHp;
        site.buildProgress = 1;
        site.materialsDelivered = site.materialsRequired ?? 0;
        site.wasOperational = true;
        delete site.capturingFactionId;
        syncWorldSiteMissileLauncher(state, site);
    } else {
        site.ownerFactionId = factionId;
        site.isCapital = false;
        if (site.status === 'ruined') site.formerOwnerFactionId = factionId;
        syncWorldSiteMissileLauncher(state, site);
    }
    state.worldSites.revision += 1;
    const verbs = { remove_site: '移除', restore_site: '恢复', transfer_site: '调整归属' };
    return { ok: true, siteId: site.id, territoryId: site.regionId ?? regionId, summary: `${site.name} 已${verbs[action]}。` };
}

function editRegion(state, action, territory, factionId) {
    if (!territory) return failed('请选择要编辑的行省。');
    const next = { ...state.sandboxRegionOwners };
    if (action === SANDBOX_WORLD_ACTIONS.RELEASE_REGION) {
        delete next[territory.id];
        state.sandboxRegionOwners = Object.keys(next).length ? next : null;
        return { ok: true, territoryId: territory.id, summary: `${territory.name} 已恢复按设施投影计算归属。` };
    }
    next[territory.id] = factionId;
    state.sandboxRegionOwners = next;
    for (const site of Object.values(state.worldSites.byId)) {
        if (site.regionId !== territory.id || !hasPhysicalWorldSiteBuilding(site) || site.status === 'ruined') continue;
        site.ownerFactionId = factionId;
        site.isCapital = false;
        syncWorldSiteMissileLauncher(state, site);
    }
    state.worldSites.revision += 1;
    if (factionId && state.factions[factionId]) state.factions[factionId].isDefeated = false;
    return { ok: true, territoryId: territory.id, factionId, summary: `${territory.name} 已划归 ${state.factions[factionId]?.name ?? '中立'}。` };
}

function paintTerrain(state, sim, payload, point) {
    const kind = payload.terrainKind;
    if (!point || !TERRAIN_KINDS.has(kind)) return failed('请选择地图上的地形编辑位置。');
    const map = state.campaignMap;
    const raster = getBaseMapRaster(map);
    const radius = Math.min(8, Math.max(1.2, Number(payload.radius) || 3));
    const dx = radius / SANDTABLE_WORLD_W;
    const dy = radius / SANDTABLE_WORLD_H;
    const { width, height, regionGrid, regionIds } = raster;
    let nearestRegionId = null;
    let nearestDistance = Infinity;
    for (const id of regionIds) {
        const region = map.regionsById[id];
        const distance = (region.planeX - point.x) ** 2 + (region.planeY - point.y) ** 2;
        if (distance < nearestDistance) {
            nearestDistance = distance;
            nearestRegionId = id;
        }
    }
    const edits = { ...map.sandboxTerrainByCell };
    const original = kind === 'restore' ? getOriginalMapRaster(map) : null;
    const footprints = kind === 'water' || kind === 'mountain' || kind === 'restore'
        ? Object.values(state.worldSites.byId).filter(hasPhysicalWorldSiteBuilding).map((site) => getSiteFootprint(site, {
            campaignMap: map, eraIndex: getFactionEraIndex(state.factions[site.ownerFactionId]),
        })).filter(Boolean) : [];
    let changed = 0;
    for (let gy = Math.max(0, Math.floor((point.y - dy) * height)); gy < Math.min(height, Math.ceil((point.y + dy) * height)); gy += 1) {
        const y = (gy + 0.5) / height;
        for (let gx = Math.max(0, Math.floor((point.x - dx) * width)); gx < Math.min(width, Math.ceil((point.x + dx) * width)); gx += 1) {
            const x = (gx + 0.5) / width;
            if (((x - point.x) / dx) ** 2 + ((y - point.y) / dy) ** 2 > 1) continue;
            const idx = gy * width + gx;
            const impassable = !original || original.regionGrid[idx] < 0 || original.mountainMask[idx];
            if (impassable && footprints.some((footprint) => siteFootprintDistance(footprint, x, y) < 0.48)) continue;
            if (kind === 'restore') {
                if (!Object.hasOwn(edits, idx)) continue;
                delete edits[idx];
            } else {
                const regionId = regionIds[regionGrid[idx]] ?? nearestRegionId;
                if (!regionId || (edits[idx]?.kind === kind && edits[idx]?.regionId === regionId)) continue;
                edits[idx] = { kind, regionId };
            }
            changed += 1;
        }
    }
    if (changed === 0) return failed('此处地形已一致，或笔刷落在设施占地内。');
    state.campaignMap = withSandboxTerrainEdits(map, edits);
    if (sim) {
        for (let i = 0; i < sim.capacity; i += 1) {
            if (!sim.alive[i] || sim.embarkedFerryId[i] >= 0 || isPassablePlanePoint(state.campaignMap, sim.x[i], sim.y[i])) continue;
            const [x, y] = clampToPassablePlanePoint(state.campaignMap, sim.x[i], sim.y[i], 32);
            if (isPassablePlanePoint(state.campaignMap, x, y)) sim.moveUnitForSandbox(i, x, y);
        }
    }
    return { ok: true, count: changed, summary: `已修改 ${changed} 格地形。` };
}

export function applyPixelSandboxWorldEdit(state, action, payload, territory, factionId) {
    if (!state.pixelSandboxEnabled || !state.worldSites?.byId) return failed('此编辑工具需要动态像素沙盘。');
    const point = resolvePoint(state, payload, territory?.id);
    const sim = ensureBattlefieldSimulation(state);
    const roadSite = action === CIVIC_ROAD_TOOL ? state.worldSites.byId[payload.siteId] : null;
    const ownerAtPoint = roadSite ? state.territories?.[roadSite.regionId]?.owner
        : (point ? querySovereigntyAtPlane(state, point.x, point.y).ownerFactionId : null);
    const chosenFaction = factionId ?? (payload.targetFactionId === '__TERRITORY_OWNER__' ? ownerAtPoint : null);
    const challenge = payload.placementMode === 'challenge';
    if (challenge && action !== SANDBOX_WORLD_ACTIONS.PLACE_UNIT) {
        const denial = civicPlacementAdmission(action, payload, roadSite ?? point, state, ownerAtPoint, chosenFaction);
        if (denial) return { action, ...failed(denial.error), reason:denial.reason };
    }
    let result;
    if (action === CIVIC_ROAD_TOOL) {
        const owner = chosenFaction || (payload.targetFactionId === '__TERRITORY_OWNER__' ? ownerAtPoint : null);
        const quote = quoteCivicRoadPlacement(state, owner, payload.siteId, payload.count, challenge);
        if (!quote.ok) return { action, ...failed(quote.error), reason: quote.reason };
        const build = queueTransportVehicleBuild(sim, state, owner, 'road', {
            siteId: quote.site.id, count: quote.quantity, chargeCost: challenge, immediate: false,
        });
        if (!build.ok) return { action, ...failed(build.error) };
        result = { ok:true, count:quote.quantity, cost:quote.cost, factionId:owner, siteId:quote.site.id,
            territoryId:quote.site.regionId, constructionStatus:'queued', summary:`已排入 ${quote.quantity} 辆民用货车；仍须等候生产。` };
    } else if (UNIT_ACTIONS.has(action)) {
        result = editUnit(state, sim, action, payload, point, chosenFaction);
    } else if (SITE_ACTIONS.has(action)) {
        result = editSite(state, action, payload, point, chosenFaction, territory?.id);
    } else if (action === SANDBOX_WORLD_ACTIONS.PAINT_TERRAIN) {
        result = paintTerrain(state, sim, payload, point);
    } else if (action === SANDBOX_WORLD_ACTIONS.TRANSFER_REGION || action === SANDBOX_WORLD_ACTIONS.RELEASE_REGION) {
        result = editRegion(state, action, territory, factionId);
    } else {
        return failed('未知沙盒编辑指令。');
    }
    if (result.ok) {
        if (challenge) state.factions[chosenFaction].sandboxCivilPlacementReadyAtMs = (state.simulationTimeMs ?? 0) + CIVIC_PLACEMENT_WAIT_MS;
        if (!UNIT_ACTIONS.has(action) && action !== CIVIC_ROAD_TOOL) {
            syncEditedWorld(state, action === SANDBOX_WORLD_ACTIONS.REMOVE_SITE ? result.territoryId : undefined);
        }
        sim?.refreshAfterSandboxEdit(state);
    }
    return { action, ...result };
}
