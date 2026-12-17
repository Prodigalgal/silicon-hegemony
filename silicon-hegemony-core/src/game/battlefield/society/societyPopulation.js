import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { RESOURCE_TYPES } from '../../economyResourceCatalog.js';
import { getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';
import { civilianHousingCapacity } from './housing.js';
import { BATTLEFIELD_ROLES, MAX_UNITS_PER_FACTION, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { EMPTY_ARRAY, ensureFactionStats, findNearestSite, KINDS_BIRTH_FALLBACK } from './societySiteJobs.js';

/**
 * 计算势力当前的群众自然增长速率（人/秒）与住房上限，居民楼数量直接倍增该增长率与承载上限。
 */
export function computeFactionCivilianGrowthRate(state, factionId) {
    const byId = state?.worldSites?.byId;
    let cityCount = 0;
    let residentialLevels = 0;
    if (byId && factionId) {
        for (const sid in byId) {
            if (!Object.hasOwn(byId, sid)) continue;
            const s = byId[sid];
            if (!s || s.ownerFactionId !== factionId || s.status === 'constructing' || s.status === 'ruined') continue;
            if (s.kind === WORLD_SITE_KINDS.CITY) {
                cityCount += 1;
            } else if (s.kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK) {
                residentialLevels += Math.max(1, Number(s.level) || 1);
            }
        }
    }
    if (cityCount === 0 && residentialLevels === 0) {
        return { growthRatePerSec: 0, housingCap: 0, cityCount: 0, residentialLevels: 0 };
    }
    const growthRatePerSec = Math.round(((cityCount > 0 ? 0.09 : 0.04) + residentialLevels * 0.16) * 1000) * 0.001;
    const housingCap = civilianHousingCapacity(cityCount, residentialLevels);
    return { growthRatePerSec, housingCap, cityCount, residentialLevels };
}

export function spawnFactionPopulation(sim, roleCountsByFaction, factionMeta, dt, state) {
    for (let fi = 0; fi < sim.factionIds.length; fi += 1) {
        const fid = sim.factionIds[fi];
        const counts = roleCountsByFaction.get(fid);
        if (!counts || counts.total >= MAX_UNITS_PER_FACTION - 4 || sim.activeCount >= sim.capacity - 8) continue;
        const fm = factionMeta.get(fid);
        const cityCount = fm ? fm.cityCount : 0;
        const residentialBlocks = fm ? fm.residentialBlocks : EMPTY_ARRAY;
        const resLevels = fm ? fm.resLevels : 0;
        if (cityCount === 0 && resLevels === 0) continue;

        const housingCap = civilianHousingCapacity(cityCount, resLevels);
        const growthRatePerSec = (cityCount > 0 ? 0.09 : 0.04) + resLevels * 0.16;
        const nextAccum = (sim._civilianBirthAccumByFaction[fid] || 0) + growthRatePerSec * dt;
        if (nextAccum < 1.0) {
            sim._civilianBirthAccumByFaction[fid] = nextAccum;
            continue;
        }
        sim._civilianBirthAccumByFaction[fid] = nextAccum - 1.0;

        const ownSites = fm ? fm.operationalSites : EMPTY_ARRAY;
        const birthAnchor = residentialBlocks.length > 0
            ? residentialBlocks[Math.floor(sim._nextRand() * residentialBlocks.length)]
            : findNearestSite(ownSites, 0.5, 0.5, KINDS_BIRTH_FALLBACK);
        if (!birthAnchor) continue;
        const endpoint = getSettlementCargoEndpoint(state, birthAnchor.regionId);
        if (endpoint && (endpoint.settlement.storage[RESOURCE_TYPES.FOOD] ?? 0) < 1) {
            sim._civilianBirthAccumByFaction[fid] = 1;
            continue;
        }
        // 居民楼与主城仅自然生育普通平民 (CIVILIAN)；工人由平民入职转化、工兵由工人进修转化、民兵由平民应征转化！
        const spawnRole = counts.civilian < housingCap ? BATTLEFIELD_ROLES.CIVILIAN : null;
        if (spawnRole === null) continue;
        const ang = sim._nextRand() * Math.PI * 2;
        const spawnedIdx = sim.spawnUnit({
            factionId: fid,
            role: spawnRole,
            x: birthAnchor.planeX + Math.cos(ang) * 0.013,
            y: birthAnchor.planeY + Math.sin(ang) * 0.013,
            homeX: birthAnchor.planeX,
            homeY: birthAnchor.planeY,
            orderMode: UNIT_ORDER_MODES.LOOSE_PATROL,
            campaignMap: state.campaignMap,
        });
        if (spawnedIdx >= 0 && spawnRole === BATTLEFIELD_ROLES.CIVILIAN) {
            ensureFactionStats(sim, fid).civiliansBorn += 1;
            sim.summaryRevision += 1;
        }
    }
}
