import { RESOURCE_TYPES as R } from './economyResourceCatalog.js';
import { INDUSTRY_SITE_KINDS as K, INDUSTRY_SITE_PROFILES } from './industryCatalog.js';
import { CIVIC_FACTORY_LINES } from './civilFactoryDispatch.js';
import { civicFacilityAvailability, isCivicProductionSite } from './civicFacilityAvailability.js';
import { getSiteUnlockEra } from './eraCatalog.js';
import { WORK_WAREHOUSE_KINDS, resolveWorkTerritory } from './battlefield/logistics/workSupplyArea.js';

export function indexOperationalProductionSites(state) {
    const levels = new Map();
    const sites = Object.values(state?.worldSites?.byId ?? {});
    let warehouses;
    for (const site of sites) {
        if (site?.status !== 'operational' || site.decommission || !site.regionId || (site.hp ?? 1) <= 0 || !site.ownerFactionId) continue;
        if (state.pixelSandboxEnabled && isCivicProductionSite(site) && civicFacilityAvailability(site) !== 'operational') continue;
        let regionId = site.regionId;
        if (site.ownerFactionId !== state.territories?.[regionId]?.owner) {
            if (site.kind === 'power_plant') continue;
            if (!INDUSTRY_SITE_PROFILES[site.kind] && site.kind !== 'civilian_factory') continue;
            warehouses ??= sites.filter(s => WORK_WAREHOUSE_KINDS.has(s?.kind));
            regionId = resolveWorkTerritory(state, site, site.ownerFactionId, warehouses);
            if (!regionId) continue;
        }
        const row = levels.get(regionId) ?? {};
        const level=Math.max(1,site.level??1);
        const tier = Number.isFinite(site.eraTier) ? site.eraTier : getSiteUnlockEra(site.kind);
        const isDigitalNode = site.kind === 'server_node';
        const eligibleDigitalNode = isDigitalNode && tier >= getSiteUnlockEra(site.kind);
        if (state.pixelSandboxEnabled && ((isDigitalNode && !eligibleDigitalNode)
            || (site.kind === 'power_plant' && tier < getSiteUnlockEra(site.kind)))) continue;
        const civilLine=state.pixelSandboxEnabled && Object.hasOwn(CIVIC_FACTORY_LINES,site.kind) && CIVIC_FACTORY_LINES[site.kind];
        if(civilLine) {
            row.civicFactories ??= Object.create(null);
            const factories=row.civicFactories[civilLine]??= [];
            factories.push({id:site.id,level,mode:site.civilDispatch?.mode??'normal'});
            if(site.civilDispatch?.mode==='paused') {levels.set(regionId,row);continue;}
        }
        row[site.kind] = (row[site.kind] ?? 0) + level;
        // 记录各产线建筑自身的时代等级：旧存档缺失时回退到该建筑类型的解锁时代。
        row.eraTierByKind ??= {};
        row.eraTierByKind[site.kind] = Math.max(row.eraTierByKind[site.kind] ?? 0, tier);
        levels.set(regionId, row);
    }
    return levels;
}

export function primaryMaterialOutput(territory, population, levels) {
    const terrain = String(territory.terrain || '').toUpperCase();
    const forest = ['FOREST', 'JUNGLE', 'TAIGA'].includes(terrain);
    const mineralQuality = Math.min(2.1, 0.75 + Math.max(0, Number(territory.resources?.minerals) || 0) * 0.035);
    const oilQuality = Math.min(2.2, 0.70 + Math.max(0, Number(territory.resources?.fuel) || 0) * 0.045);
    return {
        [R.FOOD]: 1.2 + population * 0.92 + (levels.farmstead ?? 0) * 1.9 + (levels.farmland ?? 0) * 0.80,
        [R.LOGS]: (levels[K.FORESTRY_CAMP] ?? 0) * (forest ? 7.5 : (terrain === 'DESERT' ? 2.1 : 4.5)),
        [R.ORE]: (levels[K.ORE_MINE] ?? 0) * 5.3 * mineralQuality,
        [R.STONE]: ((levels[K.ORE_MINE] ?? 0) * 1.4 + (levels[K.QUARRY] ?? 0) * 5.5) * mineralQuality,
        [R.CRUDE_OIL]: (levels[K.OIL_WELL] ?? 0) * 6 * oilQuality,
        [R.COAL]: (levels[K.COAL_MINE] ?? 0) * 5.6 * mineralQuality,
    };
}
