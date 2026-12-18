import { BATTLEFIELD_ROLES as ROLE } from '../../game/battlefield/battlefieldCatalog.js';
import { offsetInPlane,planeDistanceMetres } from '../../game/battlefield/navigation/planarCourse.js';
import { BUILDABLE_SITE_COST_MAP, BUILDABLE_SITE_MATERIAL_COST_MAP, SANDTABLE_WORLD_W, SANDTABLE_WORLD_H, WORLD_SITE_KINDS as SITE } from '../../game/sovereignty/worldSiteCatalog.js';
import { getFactionEraIndex, isSiteKindUnlockedForEra } from '../../game/eraCatalog.js';
import { formatCivicPrerequisiteError, getCivicConstructionStatus } from '../../game/civicPrerequisites.js';
import { findVehicleProductionSite, getTransportVehicleProfile } from '../../game/battlefield/transportFleet.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint } from '../../game/battlefield/logistics/settlementCargo.js';
import { getAvailableRailMaterials } from '../../game/tactical/orders/tacticalConstructionResources.js';
import { querySovereigntyAtPlane } from '../../game/sovereignty/sovereigntyField.js';
import { findNonOverlappingSiteSpot, isMountainBuildingCell, makeSiteId } from '../../game/sovereignty/sites/sitePlacement.js';
import { getSitePlacementFootprints, siteFootprintDistance, siteFootprintOverlapsCell } from '../../game/sovereignty/worldSiteGeometry.js';
import { isPassablePlanePoint } from '../../game/battlefield/continuousPathfinding.js';
import { getBaseMapRaster, planeToGrid } from '../../game/sovereignty/sovereigntyRaster.js';
import { decodeOwnerGrid, getSlotForFaction } from '../../game/sovereignty/sovereigntyCodec.js';

export const CIVIC_ROAD_TOOL = 'queue_civic_road';

export const CIVIC_PLACEMENT_WAIT_MS = 1800;
export const CIVIC_SPREADS_METRES=Object.freeze([2,8,16]);
export function civicSpread(radius) {return CIVIC_SPREADS_METRES.includes(Number(radius))?Number(radius):8;}
export function civicScatterCandidates(point,count,radius,seed=0) {
    const [x,y]=point, spread=civicSpread(radius);
    const phase=(Math.imul((Math.floor(x*1e6)^Math.floor(y*1e6)^seed)>>>0,2654435761)>>>0)/4294967296*2*Math.PI;
    const points=[[x,y]];
    const checks=Math.min(96,Math.max(count*6,16));
    for(let i=0;i<checks;i++){
        const next=offsetInPlane(point,phase+i*2.39996323,spread*Math.sqrt((i+1)/checks));
        if(points.every(existing=>planeDistanceMetres(existing,next)>=0.65))points.push(next);
    }
    return points;
}
export const CIVIC_UNIT_PRICE = Object.freeze({
    [ROLE.CIVILIAN]: 90, [ROLE.WORKER]: 160, [ROLE.REPAIR_TECHNICIAN]: 240, [ROLE.MEDIC]: 280,
});
export const CIVIC_SITE_TYPES = Object.freeze([SITE.RESIDENTIAL_BLOCK, SITE.GRANARY, SITE.FARMSTEAD,
    SITE.MATERIAL_WAREHOUSE, SITE.HOSPITAL]);

export function civicPlacementAdmission(action, payload, point, state, owner, factionId) {
    const blocked=(reason,error)=>({reason,error});
    const faction=state?.factions?.[owner];
    if (!point || !faction?.isHuman || faction.eliminated || faction.isDefeated || factionId !== owner) {
        return blocked('own_land','计费投放只可在玩家自己的陆地。');
    }
    const ready = faction.sandboxCivilPlacementReadyAtMs ?? 0;
    if ((state.simulationTimeMs ?? 0) < ready) return blocked('cooldown','此次投放仍在冷却中，请稍后再试。');
    const count = Number(payload.count ?? 1);
    if (action === 'place_unit') {
        if (!Object.hasOwn(CIVIC_UNIT_PRICE, payload.unitRole)) return blocked('role','计费投放只支持平民、工人、技师和医护。');
        if (!Number.isInteger(count) || count < 1 || count > 10) return blocked('count','计费投放数量必须是 1 到 10。');
        if ((faction.money ?? 0) < CIVIC_UNIT_PRICE[payload.unitRole] * count) return blocked('money','国库不足，未投放单位。');
        return null;
    }
    if (action === 'place_site' && CIVIC_SITE_TYPES.includes(payload.buildingType ?? payload.entityType)) return null;
    if (action === CIVIC_ROAD_TOOL) return count >= 1 && count <= 5 && Number.isInteger(count) ? null
        : blocked('count','货车订购数量必须是 1 到 5。');
    return blocked('admission','计费投放只允许民生人员、货车与设施；编辑世界请切回创造模式。');
}

export function civicPlacementError(...args) {
    return civicPlacementAdmission(...args)?.error ?? null;
}

export function quoteCivicRoadPlacement(state, factionId, siteId, count = 1, challenge = true) {
    const faction = state?.factions?.[factionId];
    if (!faction?.isHuman) return { ok:false, reason:'own_land', error:'只可在己方的车辆工厂订购民用货车。' };
    const quantity = Number(count);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5) return { ok:false, reason:'count', error:'货车订购数量必须是 1 到 5。' };
    const eraIndex = getFactionEraIndex(faction, 3);
    const site = siteId && findVehicleProductionSite(state, factionId, 'road', { siteId, eraIndex });
    if (!site) return { ok:false, reason:'road_factory', error:'请选择己方已完工、已解锁且可生产货车的车辆工厂。' };
    const profile = getTransportVehicleProfile('road', eraIndex);
    const cost = challenge ? profile.cost * quantity : 0;
    if (cost > (faction.money ?? 0)) return { ok:false, reason:'money', error:'国库不足，无法订购民用货车。' };
    const cargo = Object.fromEntries(Object.entries(profile.materials).map(([resource,n])=>[resource,n * quantity]));
    if (!canSpendSettlementCargo(getSettlementCargoEndpoint(state, site.regionId), cargo)) {
        return { ok:false, reason:'materials', error:'车辆工厂所在聚落的建造材料不足。' };
    }
    return { ok:true, cost, site, quantity };
}

const SITE_PREVIEW_ERRORS = Object.freeze({
    admission: '计费投放只允许民生设施。',
    own_land: '计费设施只能占用本方控制的陆地。',
    cooldown: '此次投放仍在冷却中，请稍后再试。',
    terrain: '这里不是避开水域和山脚的施工陆地。',
    research: '该民生设施尚未达到时代或科研要求。',
    money: '国库资金不足，未开工。',
    materials: '可用施工材料不足，未开工。',
    construction_pending: '此处已有同类民生设施施工；没有重复下单。',
    site_exists: '此处已有同类民生设施。地图投放只新建，不会代为扩建。',
    no_space: '附近没有避开水域、山脚和既有占地的本方施工空地。',
});

function ownBuildingFootprint(ownerGrid, field, slot, shape) {
    if (!shape || !ownerGrid || slot <= 0) return false;
    const { width, height } = field;
    const [x0, y0] = planeToGrid(shape.x - shape.radius / SANDTABLE_WORLD_W,
        shape.y - shape.radius / SANDTABLE_WORLD_H, width, height);
    const [x1, y1] = planeToGrid(shape.x + shape.radius / SANDTABLE_WORLD_W,
        shape.y + shape.radius / SANDTABLE_WORLD_H, width, height);
    const halfWidth = SANDTABLE_WORLD_W / (2 * width), halfDepth = SANDTABLE_WORLD_H / (2 * height);
    for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
            if (ownerGrid[y * width + x] !== slot && siteFootprintOverlapsCell(shape,
                (x + 0.5) / width, (y + 0.5) / height, halfWidth, halfDepth)) return false;
        }
    }
    return true;
}

function civicFootprintOutline(shape) {
    return shape.shape.corners.map(({ x, z }) => [
        shape.x + (shape.cos * x + shape.sin * z) * shape.scale / SANDTABLE_WORLD_W,
        shape.y + (-shape.sin * x + shape.cos * z) * shape.scale / SANDTABLE_WORLD_H,
    ]);
}

/** Same read-only prospective foundation for the map hint and authoritative click. */
export function previewCivicSite(state, tool, factionId, point) {
    const building = tool?.buildingType ?? tool?.entityType;
    const challenge = tool?.placementMode === 'challenge';
    const faction = state?.factions?.[factionId];
    const field = state?.sovereigntyField;
    const eraIndex = getFactionEraIndex(faction, 3);
    const deny = (reason) => ({ ok: false, reason, error: SITE_PREVIEW_ERRORS[reason], point });
    if (!state?.pixelSandboxEnabled || !field || !CIVIC_SITE_TYPES.includes(building)) return deny('admission');
    if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)
        || !isPassablePlanePoint(state.campaignMap, ...point)) return deny('terrain');
    const region = querySovereigntyAtPlane(state, ...point);
    const raster = getBaseMapRaster(state.campaignMap);
    if (raster) {
        const [x, y] = planeToGrid(...point, raster.width, raster.height);
        if (isMountainBuildingCell(raster, y * raster.width + x)) return deny('terrain');
    }
    const cost = challenge ? (BUILDABLE_SITE_COST_MAP[building] ?? 300) : 0;
    if (challenge) {
        if (!faction?.isHuman || region.ownerFactionId !== factionId) return deny('own_land');
        if ((state.simulationTimeMs ?? 0) < (faction.sandboxCivilPlacementReadyAtMs ?? 0)) return deny('cooldown');
        if (!isSiteKindUnlockedForEra(building, eraIndex)) return deny('research');
        const prerequisites = getCivicConstructionStatus(state, factionId, building, eraIndex, region.regionId);
        if (!prerequisites.ready) return { ...deny('research'), missing: prerequisites.missing,
            error: formatCivicPrerequisiteError(prerequisites.missing) };
        if ((faction.money ?? 0) < cost) return deny('money');
        if (getAvailableRailMaterials(state, factionId) < (BUILDABLE_SITE_MATERIAL_COST_MAP[building] ?? 0)) return deny('materials');
    }
    const allSites = Object.values(state.worldSites?.byId ?? {});
    const options = { campaignMap: state.campaignMap, eraIndex };
    const exact = allSites.find(site => site.kind === building && site.ownerFactionId === factionId
        && ((Math.abs(site.planeX - point[0]) <= .000005 && Math.abs(site.planeY - point[1]) <= .000005)
            || getSitePlacementFootprints(site, options).some(shape => siteFootprintDistance(shape, ...point) <= 1e-6)));
    if (exact?.status === 'constructing') return deny('construction_pending');
    if (exact) return challenge ? deny('site_exists') : { ok: true, point: [exact.planeX, exact.planeY], cost, existing: true };

    const seq = state.worldSites?.nextSiteSeq ?? 1;
    const siteId = makeSiteId(building, seq);
    const makeFootprints = (planeX, planeY) => getSitePlacementFootprints({
        id: siteId, kind: building, level: 1, ownerFactionId: factionId, planeX, planeY,
    }, options);
    const slots = challenge ? decodeOwnerGrid(field) : null;
    const slot = challenge ? getSlotForFaction(field, factionId) : -1;
    const acceptSpot = challenge ? (x, y) => {
        if (region.regionId && querySovereigntyAtPlane(state, x, y).regionId !== region.regionId) return false;
        const shapes = makeFootprints(x, y);
        return shapes.length > 0 && shapes.every(shape => ownBuildingFootprint(slots, field, slot, shape));
    } : null;
    const landing = findNonOverlappingSiteSpot(state, {
        factionId, kind: building, desiredX: point[0], desiredY: point[1], existingSites: allSites,
        requireOwnership: challenge, allowExactDesired: true, allowOccupyFarmland: !challenge,
        startRingWorld: 1.4, maxRingWorld: 10.5, ringStepWorld: .8,
        siteId, angleSeed: seq + allSites.length, acceptSpot,
    });
    if (!landing) return deny('no_space');
    const footprints = makeFootprints(...landing).map(civicFootprintOutline);
    const quoteKey = challenge ? JSON.stringify(['civil-site-v1', factionId, building, point, landing, cost, siteId, eraIndex]) : null;
    return { ok: true, cost, point: landing, footprints, quoteKey, siteId };
}
