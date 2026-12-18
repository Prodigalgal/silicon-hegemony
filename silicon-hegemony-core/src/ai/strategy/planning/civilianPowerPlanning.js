import { getRegionAnchors, ownsRegionPoint } from '../../../game/battlefield/autonomy/strategicWorksites.js';
import { findNonOverlappingSiteSpot } from '../../../game/sovereignty/worldSites.js';
import { availableCivicPlanningCash } from './civilianPriorityCoordination.js';
import { forecastCivilianGridImports } from '../../../game/civilianPowerGrid.js';
import { getFactionEraIndex, getSiteUnlockEra } from '../../../game/eraCatalog.js';
import { BUILDABLE_SITE_COST_MAP, WORLD_SITE_KINDS as SITE } from '../../../game/sovereignty/worldSiteCatalog.js';
import { PRODUCTION_LINE_TYPES as LINE, getProductionLineProfile } from '../../../game/productionLineCatalog.js';
import { AUTONOMY_GOAL_KINDS as GOAL, isActiveAutonomyGoal } from '../../../game/battlefield/autonomy/autonomyGoalPolicy.js';

const PLANT = SITE.POWER_PLANT;
const PLANT_PROFILE = getProductionLineProfile(LINE.CIVIC_POWER_PLANT);
const plantEra = getSiteUnlockEra(PLANT);

function workableSlots(stock = {}) {
    const byFuel = Math.min((stock.fuel ?? 0)/PLANT_PROFILE.inputPerSlot.fuel,
        (stock.industrial_materials ?? 0)/PLANT_PROFILE.inputPerSlot.industrial_materials);
    return Math.max(byFuel,(stock.coal ?? 0)/0.85*.8);
}

function canSiteCivicPlant(state,factionId,territoryId,sites) {
    // Mirror existing worksite authority's read-only spot search. The eventual
    // command still repeats all ownership, cost and construction checks.
    return getRegionAnchors(state,factionId,territoryId,sites).slice(0,8).some(({planeX,planeY})=>
        findNonOverlappingSiteSpot(state,{factionId, kind:PLANT,existingSites:sites,desiredX:planeX,desiredY:planeY,
            allowOccupyFarmland:false,maxRingWorld:11,acceptSpot:(x,y)=>ownsRegionPoint(state,factionId,territoryId,x,y)}));
}

export function planCivilianPowerFallback(state, factionId, goals = []) {
    const faction = state.factions?.[factionId];
    const towns = state.totalWarSandbox?.settlements;
    if (!state.pixelSandboxEnabled || !faction || !towns || getFactionEraIndex(faction) < plantEra) return null;
    const rows = state.totalWarSandbox.economy?.bySettlementId ?? {};
    const deficits = [];
    for (const id of towns.byFactionId?.[factionId] ?? []) {
        const settlement = towns.byId[id];
        const territoryId = settlement?.territoryId;
        const row = rows[id];
        if (state.territories?.[territoryId]?.owner !== factionId || row?.factionId !== factionId
            || (row.shortages?.power?.severity ?? 0) < .18 || (row.shortages?.power?.amount ?? 0) < 2) continue;
        // Require a measured shortage. Warehouses and adequate predicted imports
        // can cover it without committing a domestic project.
        const residual = Math.min(row.shortages.power.amount,
            Math.max(0,(row.demand?.power ?? 0)-(row.production?.power ?? 0)-(settlement.storage?.power ?? 0)));
        if (residual >= 2) deficits.push({id,territoryId,row,settlement,residual});
    }
    if (!deficits.length) return null;
    const imports = forecastCivilianGridImports(state,factionId);
    const sites = Object.values(state.worldSites?.byId ?? {});
    const ownSites = sites.filter(s=>s.ownerFactionId===factionId && !s.decommission);
    const active = goals.filter(g=>g.factionId===factionId && isActiveAutonomyGoal(g));
    const cash = availableCivicPlanningCash(state,factionId,active);
    const needs=deficits.map(row=>({...row,unmet:row.residual-(imports.get(row.id)??0)}));
    for (const {territoryId,row,settlement,unmet} of needs.sort((a,b)=>b.unmet-a.unmet||a.territoryId.localeCompare(b.territoryId))) {
        if (unmet < 2) continue;
        const local = ownSites.filter(s=>s.regionId===territoryId);
        if (!local.some(s=>s.kind===SITE.CITY && s.status==='operational' && s.hp>0)) continue;
        if (active.some(g=>(g.regionIds ?? [g.territoryId]).includes(territoryId)
            && ((g.kind===GOAL.BUILD_STRUCTURES && g.siteKind===PLANT)
                || (g.kind===GOAL.PRODUCTION_TARGET && g.resourceType==='power')))) continue;
        const plants = local.filter(s=>s.kind===PLANT && (s.status==='constructing' || (s.status==='operational' && s.hp>0)));
        const fuelSlots = workableSlots(settlement.storage);
        if (!plants.length && cash>=BUILDABLE_SITE_COST_MAP[PLANT] && fuelSlots>=0.5
            && canSiteCivicPlant(state,factionId,territoryId,sites)) return {
            kind:GOAL.BUILD_STRUCTURES, territoryId, siteKind:PLANT, count:1, priority:3,
            reason:'区域电网无法补足缺口，使用现有燃料储备建设一座民用发电站',
        };
        // Only propose a production target when some existing, authorized
        // capacity could actually generate more. Never override paused sites.
        const ready = plants.filter(s=>s.status==='operational' && s.civilDispatch?.mode!=='paused');
        const line = row.productionLines?.lines?.find(l=>l.type===LINE.CIVIC_POWER_PLANT);
        const spare = Math.min(fuelSlots, Math.max(0,(line?.baseSlots ?? 0)-(line?.civilUtilizedSlots ?? 0)));
        if (ready.length && !plants.some(s=>s.status==='constructing') && spare>=0.5 && line
            && !line.bottlenecks?.some(b=>['coal','fuel','industrial_materials'].includes(b.resourceType))) {
            const increase = Math.min(unmet,spare*PLANT_PROFILE.outputPerSlot.power*.8);
            return {kind:GOAL.PRODUCTION_TARGET,territoryId,resourceType:'power',
                targetOutput:Math.ceil((row.production?.power ?? 0)+increase),allowNewCapacity:false,priority:3,
                reason:'区域电网仍有缺口，优先提高现有民用发电站出力'};
        }
    }
    return null;
}
