import {
    cloneWorldSitesForMutation,
    createEmptyWorldSitesRoot,
    getMinSiteSpacingWorld,
    isWaterfrontSiteKind,
    SITE_KIND_LABELS,
    SITE_MAX_HP_MAP,
    WORLD_SITE_KINDS,
} from '../worldSiteCatalog.js';
import { clampPlane, computeDockWaterfrontMetadata, findNonOverlappingSiteSpot } from './sitePlacement.js';
import { querySovereigntyAtPlane } from '../sovereigntyField.js';
import { getEraSiteLabel, getFactionEraIndex, getInitialCapitalFacilitiesForEra, isSiteKindUnlockedForEra } from '../../eraCatalog.js';
import { getBaseMapRaster } from '../sovereigntyRaster.js';
import { AIRFIELD_LAYOUT_VERSION, planWorldSiteRunways } from './airfieldPlacement.js';

export function createInitialWorldSites(campaignMap, territories = {}, sovereigntyField = null, { factions = null, withAprons = false } = {}) {
    const root = createEmptyWorldSitesRoot();
    if (!campaignMap?.regionsById) {
        return root;
    }

    const regionIds = Array.isArray(campaignMap.regionIds) && campaignMap.regionIds.length > 0
        ? campaignMap.regionIds
        : Object.keys(campaignMap.regionsById);
    const stateLite = { campaignMap, factions, sovereigntyField: sovereigntyField || null, worldSites: root };
    const hasSovField = Boolean(sovereigntyField);
    const regionEntries = [];

    // Pass 1：先将全图所有城池全部落位，确保 Pass 2 布放周边设施时能感知所有邻近城池、彻底杜绝跨区建筑堆叠！
    regionIds.forEach((tid) => {
        const reg = campaignMap.regionsById[tid];
        const t = territories?.[tid];
        if (!reg || !t) return;

        const cityPx = clampPlane(reg.planeX);
        const cityPy = clampPlane(reg.planeY);
        // 开拓模式下首都控制圈可能覆盖相邻地名。地名仍可供拓城复用，但没有城池和配套设施。
        const wilderness = t.isWilderness === true && !t.owner && t.founded !== true;
        const cityOwner = wilderness ? null : hasSovField
            ? querySovereigntyAtPlane(stateLite, cityPx, cityPy).ownerFactionId
            : (t.owner ?? null);

        root.byId[`site:city:${tid}`] = {
            id: `site:city:${tid}`,
            kind: WORLD_SITE_KINDS.CITY,
            name: t.name || reg.name || tid,
            enName: t.enName || reg.enName || tid,
            planeX: cityPx,
            planeY: cityPy,
            regionId: tid,
            ownerFactionId: cityOwner,
            level: Math.max(1, Number(t.hubTier ?? reg.hubTier) || 1),
            isCapital: Boolean(t.is_capital),
            population: wilderness ? 0 : Math.max(50000, Number(t.population ?? reg.basePopulation) || 500000),
            moneyYield: wilderness ? 0 : Number(t.money_yield ?? reg.moneyYield) || 50,
            status: 'operational',
            buildProgress: 1,
            materialsDelivered: 0,
            materialsRequired: 0,
            hp: SITE_MAX_HP_MAP[WORLD_SITE_KINDS.CITY] ?? 600,
            maxHp: SITE_MAX_HP_MAP[WORLD_SITE_KINDS.CITY] ?? 600,
            builtAtMs: 0,
        };
        if (!wilderness) regionEntries.push({ tid, reg, t, cityPx, cityPy, cityOwner });
    });

    // Pass 2：基于全图既有城池与已布放设施列表，以 168×105 严格防堆叠间距分散布放所有初始设施！
    const allPlacedSites = Object.values(root.byId);
    regionEntries.forEach(({ tid, reg, t, cityPx, cityPy, cityOwner }) => {
        const ownerEraIndex = cityOwner && factions?.[cityOwner]
            ? getFactionEraIndex(factions[cityOwner], 3)
            : 3;
        const rawInitialFacilities = [
            { kind: WORLD_SITE_KINDS.MILITARY_FACTORY, level: Number(t.factories ?? t.facilities?.militaryFactory) || 0 },
            { kind: WORLD_SITE_KINDS.CIVILIAN_FACTORY, level: Number(t.civilian_factories ?? t.facilities?.civilianFactory) || 0 },
            { kind: WORLD_SITE_KINDS.SUPPLY_DEPOT, level: Number(t.supply_depots ?? t.facilities?.supplyDepot) || 0 },
            { kind: WORLD_SITE_KINDS.FORTIFICATION, level: Number(t.fort_level ?? t.facilities?.fortification) || 0 },
            { kind: WORLD_SITE_KINDS.SERVER_NODE, level: Number(t.server_node_level ?? t.facilities?.serverNode) || 0 },
            { kind: WORLD_SITE_KINDS.PROPAGANDA_TOWER, level: Number(t.propaganda_towers ?? t.facilities?.propagandaTower) || 0 },
            { kind: WORLD_SITE_KINDS.AIRBASE, level: Number(t.airbases ?? t.facilities?.airbase) || 0 },
            { kind: WORLD_SITE_KINDS.NAVAL_BASE, level: Number(t.naval_bases ?? t.facilities?.navalBase) || 0 },
            { kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE, level: Number(t.facilities?.airDefense) || 0 },
            { kind: WORLD_SITE_KINDS.MISSILE_SILO, level: isSiteKindUnlockedForEra(WORLD_SITE_KINDS.MISSILE_SILO, ownerEraIndex) ? Number(t.facilities?.missileSilo) || 0 : 0 },
        ];
        // 严格过滤掉高于该阵营当前起始时代的现代设施；Era 0 原始部落开局也不预设成品码头（须由玩家/AI 亲手在沿海修建后方开通轮渡！）
        const initialFacilities = ownerEraIndex < 3
            ? rawInitialFacilities.filter(
                (f) => f.level > 0
                    && isSiteKindUnlockedForEra(f.kind, ownerEraIndex)
                    && !(ownerEraIndex === 0 && f.kind === WORLD_SITE_KINDS.NAVAL_BASE),
            )
            : rawInitialFacilities;
        // 每个有主首都按当前起始时代配备合法起始设施（Era 0 仅草棚/木石堆场/粮仓/原始农棚；Era 1+ 增配兵营）
        if (cityOwner && t.is_capital) {
            const capExtras = getInitialCapitalFacilitiesForEra(ownerEraIndex);
            for (let ei = 0; ei < capExtras.length; ei += 1) {
                initialFacilities.push(capExtras[ei]);
            }
        }

        let ringSlot = 0;
        initialFacilities.forEach(({ kind, level }) => {
            if (level <= 0) return;
            ringSlot += 1;
            const siteId = `site:${kind}:${String(root.nextSiteSeq).padStart(4, '0')}`;
            const minCityClear = getMinSiteSpacingWorld(kind, WORLD_SITE_KINDS.CITY);
            const foundSpot = findNonOverlappingSiteSpot(stateLite, {
                factionId: cityOwner,
                kind,
                desiredX: cityPx,
                desiredY: cityPy,
                existingSites: allPlacedSites,
                level,
                requireOwnership: hasSovField,
                allowExactDesired: false,
                startRingWorld: Math.max(minCityClear, 3.3),
                maxRingWorld: 10.5,
                ringStepWorld: 0.85,
                angleSeed: ringSlot,
                siteId,
            });
            // 若严格己方领土外圈仍挤满，退一步允许在周边合法无山干燥陆地按不重叠原则布放（绝不堆在主城中心或水域！）
            const finalSpot = foundSpot || findNonOverlappingSiteSpot(stateLite, {
                factionId: cityOwner,
                kind,
                desiredX: cityPx,
                desiredY: cityPy,
                existingSites: allPlacedSites,
                level,
                requireOwnership: false,
                allowExactDesired: false,
                startRingWorld: Math.max(minCityClear, 3.3),
                maxRingWorld: 12.0,
                ringStepWorld: 0.9,
                angleSeed: ringSlot + 7,
                siteId,
            });
            if (!finalSpot) return;
            const [fx, fy] = finalSpot;
            root.nextSiteSeq += 1;
            const label = getEraSiteLabel(kind, ownerEraIndex, 'zh', SITE_KIND_LABELS[kind]);
            const labelEn = getEraSiteLabel(kind, ownerEraIndex, 'en', SITE_KIND_LABELS[kind]);
            const maxHp = SITE_MAX_HP_MAP[kind] ?? 260;
            const initRaster = getBaseMapRaster(campaignMap);
            const initWaterfront = isWaterfrontSiteKind(kind)
                ? computeDockWaterfrontMetadata(initRaster, fx, fy)
                : null;
            const createdSite = {
                id: siteId,
                kind,
                name: `${t.name || reg.name || tid}·${label}`,
                enName: `${t.enName || reg.enName || tid} ${labelEn}`,
                planeX: fx,
                planeY: fy,
                ...(initWaterfront ? {
                    waterX: initWaterfront.waterX,
                    waterY: initWaterfront.waterY,
                    waterYaw: initWaterfront.waterYaw,
                } : {}),
                regionId: tid,
                ownerFactionId: cityOwner,
                level,
                isCapital: false,
                status: 'operational',
                buildProgress: 1,
                materialsDelivered: 0,
                materialsRequired: 0,
                hp: maxHp,
                maxHp,
                builtAtMs: 0,
            };
            root.byId[createdSite.id] = createdSite;
            allPlacedSites.push(createdSite);
        });
    });

    return sovereigntyField ? planWorldSiteRunways(root, campaignMap, factions, { withAprons }) : root;
}

export function ensureWorldSites(state) {
    if (!state?.campaignMap) return null;
    if (state.worldSites?.byId && Object.keys(state.worldSites.byId).length > 0) {
        if (state.pixelSandboxEnabled && (state.worldSites.airfieldLayoutVersion ?? 0) < AIRFIELD_LAYOUT_VERSION && !Object.isFrozen(state)) {
            const sites = cloneWorldSitesForMutation(state.worldSites);
            planWorldSiteRunways(sites, state.campaignMap, state.factions, { withAprons: true });
            sites.structureRevision += 1;
            sites.revision += 1;
            state.worldSites = sites;
        }
        return state.worldSites;
    }
    const created = createInitialWorldSites(state.campaignMap, state.territories, state.sovereigntyField, {
        factions: state.factions || null,
        withAprons: state.pixelSandboxEnabled,
    });
    if (!Object.isFrozen(state)) {
        state.worldSites = created;
    }
    return created;
}
