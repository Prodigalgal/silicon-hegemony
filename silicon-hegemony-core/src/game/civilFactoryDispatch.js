import { RESOURCE_TYPES as R } from './economyResourceCatalog.js';
import { PRODUCTION_LINE_TYPES as L } from './productionLineCatalog.js';
import { getFactionEraIndex, getSiteUnlockEra } from './eraCatalog.js';
import { civicFacilityAvailability } from './civicFacilityAvailability.js';

export const CIVIC_FACTORY_LINES = Object.freeze({
    sawmill: L.SAWMILL, smelter: L.METAL_SMELTING, masonry_kiln: L.MASONRY,
    machine_works: L.MACHINE_PARTS, civilian_factory: L.MATERIALS_PLANT, refinery: L.FUEL_REFINING,
    server_node: L.DATA_CENTER, power_plant: L.CIVIC_POWER_PLANT,
});
export const FACTORY_OUTPUTS = Object.freeze({
    [L.SAWMILL]:R.WOOD,[L.METAL_SMELTING]:R.METAL,[L.MASONRY]:R.MASONRY,
    [L.MACHINE_PARTS]:R.MACHINE_PARTS,[L.MATERIALS_PLANT]:R.INDUSTRIAL_MATERIALS,[L.FUEL_REFINING]:R.FUEL,
    [L.DATA_CENTER]:R.COMPUTE,[L.CIVIC_POWER_PLANT]:R.POWER,
});
export const CIVIC_FACTORY_MODES = Object.freeze(['normal','priority','paused']);
const round3 = n => Math.round(1000*n)/1000;

export function civicFactoryDispatchRestriction(state, factionId, site) {
    if (!state?.pixelSandboxEnabled || !site || !Object.hasOwn(CIVIC_FACTORY_LINES, site.kind)) return 'unsupported';
    if (!state.factions?.[factionId]?.isHuman || site.ownerFactionId !== factionId
        || state.territories?.[site.regionId]?.owner !== factionId) return 'ownership';
    if (civicFacilityAvailability(site) !== 'operational') return 'operational';
    if (site.kind === 'server_node' && (getFactionEraIndex(state.factions[factionId]) < 3
        || (site.eraTier ?? getSiteUnlockEra(site.kind)) < getSiteUnlockEra(site.kind))) {
        return 'serverEra';
    }
    if (site.kind === 'power_plant' && (getFactionEraIndex(state.factions[factionId]) < getSiteUnlockEra(site.kind)
        || (site.eraTier ?? getSiteUnlockEra(site.kind)) < getSiteUnlockEra(site.kind))) {
        return 'powerEra';
    }
    return null;
}

export function applyCivilFactoryDispatch(state,factionId,{siteId,mode,expectedRevision}) {
    const site=state.worldSites?.byId?.[siteId];
    const restriction = civicFactoryDispatchRestriction(state, factionId, site);
    if (restriction) return { ok: false, error: ({
        serverEra: '算力中心尚未达到运行时代。', powerEra: '发电站尚未达到运行时代。',
    })[restriction] ?? '只能调度己方正常运行的民用工厂。' };
    const current=site.civilDispatch ?? {mode:'normal',revision:0};
    if (!CIVIC_FACTORY_MODES.includes(mode) || expectedRevision!==current.revision) {
        return {ok:false,error:'派工选项或版本无效，请刷新工厂状态。'};
    }
    if (current.mode===mode) return {ok:true,siteId,mode,revision:current.revision};
    const next={mode,revision:current.revision+1};
    state.worldSites={...state.worldSites,revision:(state.worldSites.revision??0)+1,
        byId:{...state.worldSites.byId,[siteId]:{...site,civilDispatch:next}}};
    return {ok:true,siteId,...next};
}

export function factoryProductionAssignments(sitesByLine,lines) {
    if (!sitesByLine) return undefined;
    const records=Object.create(null);
    for (const line of lines) {
        const workshops=sitesByLine[line.type];
        if (!workshops?.length) continue;
        const order=[...workshops].sort((a,b)=>Number(b.mode==='priority')-Number(a.mode==='priority')||a.id.localeCompare(b.id));
        const scale=order.reduce((n,site)=>n+(site.mode==='paused'?0:site.level),0);
        const resource=FACTORY_OUTPUTS[line.type];
        const output=line.output[resource]??0;
        const served=line.civilUtilizedSlots??0;
        let remaining=served, allocated=0;
        for (const site of order) {
            const capacity=scale && site.mode!=='paused' ? site.level / scale * line.slots : 0;
            const utilized=Math.max(0,Math.min(capacity,remaining));
            remaining=Math.max(0,remaining-utilized);
            const quantity=served>0?Math.max(0,Math.min(round3(utilized/served * output),round3(output-allocated))):0;
            allocated+=quantity;
            records[site.id]={mode:site.mode,resource,output:quantity,utilization:round3(capacity?utilized/capacity:0)};
        }
        // Keep the per-plant attribution equal to the resource ledger despite rounding.
        const last=order.findLast(site=>records[site.id].utilization>0);
        if(last) records[last.id].output=round3(records[last.id].output + output-allocated);
    }
    return records;
}
