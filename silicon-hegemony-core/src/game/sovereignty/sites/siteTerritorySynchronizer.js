import { createOccupationState, MISSION_STATUSES, MISSION_TYPES, OCCUPATION_STATUSES } from '../../totalWarSandboxSchema.js';
import { ensureWorldSites } from './siteInitialization.js';
import { computeSovereigntyRegionStats } from '../sovereigntyField.js';
import { getBaseMapRaster, SOVEREIGNTY_MOUNTAIN_SLOT, SOVEREIGNTY_SEA_SLOT } from '../sovereigntyRaster.js';
import { decodeOwnerGrid } from '../sovereigntyCodec.js';
import { addSiteToFacilityBag, createEmptyFacilityBag, WORLD_SITE_KINDS } from '../worldSiteCatalog.js';
import { syncWorldSiteMissileLauncher } from '../../strategicLauncherSites.js';
import { queueWorldEvent } from '../../../engine/realtime/realtimeWorldEvents.js';
import { syncSettlementIndustryFromFacilities } from '../../formations/territoryFacilities.js';
import { readSettledPopulation } from '../../sandboxRations.js';

function collectLegacyContestedTerritoryIds(state) {
    const protectedIds = new Set();
    const missionsById = state?.totalWarSandbox?.missions?.byId || {};
    for (const id in missionsById) {
        if (!Object.hasOwn(missionsById, id)) continue;
        const m = missionsById[id];
        if (!m || !m.targetTerritoryId) continue;
        if (m.status !== MISSION_STATUSES.RUNNING && m.status !== MISSION_STATUSES.PREPARING) continue;
        if (m.type === MISSION_TYPES.ASSAULT_TERRITORY || m.type === MISSION_TYPES.AMPHIBIOUS_ASSAULT) {
            protectedIds.add(m.targetTerritoryId);
        }
    }
    return protectedIds;
}

const derivedSyncCache = new WeakMap();

export function syncDerivedTerritoriesAndSitesFromSovereignty(state, nowMs = 0, {
    preserveLegacyContested = true,
    preserveOccupation = false,
    preserveTacticalTileOwners = Boolean(state?.campaignMap?.tilesById && state?.tacticalTiles?.ownerByTileId),
    resetFacilityRegionId = null,
} = {}) {
    if (!state?.sovereigntyField || !state?.campaignMap) {
        return { capturedSites: [], changedRegions: 0 };
    }
    const field = state.sovereigntyField;
    const sites = ensureWorldSites(state);
    const occByTerritoryRef = state.totalWarSandbox?.occupation?.byTerritoryId || null;
    const missionsByIdRef = state.totalWarSandbox?.missions?.byId || null;
    const prevDerived = derivedSyncCache.get(state);
    if (
        !resetFacilityRegionId && prevDerived
        && prevDerived.fieldRef === field
        && prevDerived.fieldChunks === field.chunks
        && prevDerived.fieldRev === (field.revision ?? 0)
        && prevDerived.sitesByIdRef === (sites?.byId || null)
        && prevDerived.sitesRev === (sites?.structureRevision ?? sites?.revision ?? 0)
        && prevDerived.territoriesRef === state.territories
        && prevDerived.occRef === occByTerritoryRef
        && prevDerived.missionsRef === missionsByIdRef
        && prevDerived.preserveLegacyContested === preserveLegacyContested
        && prevDerived.preserveOccupation === preserveOccupation
        && prevDerived.preserveTacticalTileOwners === preserveTacticalTileOwners
        && prevDerived.isPixelSandbox === Boolean(state.pixelSandboxEnabled)
    ) {
        return { capturedSites: [], changedRegions: 0 };
    }

    const stats = computeSovereigntyRegionStats(state);
    if (!stats) return { capturedSites: [], changedRegions: 0 };

    const capturedSites = [];
    const regionFacilityTotalsByTid = {};

    if (sites?.byId) {
        const isPixelSandbox = Boolean(state.pixelSandboxEnabled);
        const field = state.sovereigntyField;
        const raster = getBaseMapRaster(state.campaignMap);
        const grid = field ? decodeOwnerGrid(field) : null;
        const FW = field?.width || 0;
        const FH = field?.height || 0;
        const rGrid = raster?.regionGrid || null;
        const mMask = raster?.mountainMask || null;
        const rIds = raster?.regionIds || null;
        const palette = field?.palette || null;

        for (const id in sites.byId) {
            if (!Object.hasOwn(sites.byId, id)) continue;
            const site = sites.byId[id];
            if (!site) continue;
            const canSyncOwnerFromGround = site.status !== 'ruined'
                && site.status !== 'constructing'
                && (!isPixelSandbox || site.kind === WORLD_SITE_KINDS.FARMLAND);

            let rid = site.regionId || null;
            if ((canSyncOwnerFromGround || !rid) && grid && rGrid) {
                let gx = Math.floor(site.planeX * FW);
                let gy = Math.floor(site.planeY * FH);
                if (gx < 0) gx = 0; else if (gx >= FW) gx = FW - 1;
                if (gy < 0) gy = 0; else if (gy >= FH) gy = FH - 1;
                const cIdx = gy * FW + gx;
                const rIdx = rGrid[cIdx];
                if (!rid && rIdx >= 0) rid = rIds[rIdx];
                if (canSyncOwnerFromGround && rIdx >= 0 && !mMask?.[cIdx]) {
                    const slot = grid[cIdx];
                    if (slot !== SOVEREIGNTY_SEA_SLOT && slot !== SOVEREIGNTY_MOUNTAIN_SLOT) {
                        const nextOwner = (slot > 0 && palette) ? (palette[slot] || null) : null;
                        if (nextOwner !== site.ownerFactionId && !Object.isFrozen(site)) {
                            const prevOwner = site.ownerFactionId;
                            site.ownerFactionId = nextOwner;
                            site.capturedAtMs = nowMs;
                            if (site.isCapital && prevOwner && nextOwner !== prevOwner) {
                                site.isCapital = false;
                            }
                            capturedSites.push({ site, prevOwner, nextOwner });
                            sites.revision = (sites.revision ?? 0) + 1;
                            sites.structureRevision = (sites.structureRevision ?? sites.revision ?? 0) + 1;
                        }
                    }
                }
            }
            if (site.kind === WORLD_SITE_KINDS.MISSILE_SILO) syncWorldSiteMissileLauncher(state, site, rid);
            if (rid && site.status !== 'ruined') {
                if (!regionFacilityTotalsByTid[rid]) {
                    regionFacilityTotalsByTid[rid] = createEmptyFacilityBag();
                }
                addSiteToFacilityBag(regionFacilityTotalsByTid[rid], site);
            }
        }
    }

    if (capturedSites.length > 0 && sites?.byId) {
        const lostCapitalFactions = new Set();
        capturedSites.forEach(({ site, prevOwner, nextOwner }) => {
            if (site.kind === WORLD_SITE_KINDS.CITY && prevOwner && prevOwner !== nextOwner) {
                const hasCapital = Object.values(sites.byId).some(
                    (s) => s && s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === prevOwner && s.isCapital,
                );
                if (!hasCapital) lostCapitalFactions.add(prevOwner);
            }
            if (state.realtime && nextOwner && (site.kind === WORLD_SITE_KINDS.CITY || site.kind === WORLD_SITE_KINDS.MILITARY_FACTORY)) {
                const fName = state.factions?.[nextOwner]?.name || nextOwner;
                queueWorldEvent(state, {
                    category: 'combat',
                    severity: site.kind === WORLD_SITE_KINDS.CITY ? 'important' : 'notice',
                    factionIds: [nextOwner, prevOwner].filter(Boolean),
                    territoryIds: [site.regionId].filter(Boolean),
                    dedupeKey: `site_capture:${site.id}:${nextOwner}`,
                    watchPriority: site.kind === WORLD_SITE_KINDS.CITY ? 76 : 62,
                    title: site.kind === WORLD_SITE_KINDS.CITY ? `城池易主：${site.name}` : `设施夺占：${site.name}`,
                    summary: `${fName} 实控战线推进并接管了 ${site.name}。`,
                });
            }
        });
        lostCapitalFactions.forEach((fid) => {
            const population = (site) => state.pixelSandboxEnabled
                ? readSettledPopulation(state.totalWarSandbox, site.regionId, fid) ?? 0 : state.territories?.[site.regionId]?.population ?? 0;
            const candidate = Object.values(sites.byId)
                .filter((s) => s && s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === fid)
                .sort((a, b) => population(b) - population(a) || (b.moneyYield ?? 0) - (a.moneyYield ?? 0))[0];
            if (candidate) candidate.isCapital = true;
        });
    }

    const sandbox = state.totalWarSandbox;
    const occByTerritory = sandbox?.occupation?.byTerritoryId || null;
    const legacyProtectedIds = preserveLegacyContested ? collectLegacyContestedTerritoryIds(state) : new Set();
    let changedRegions = 0;

    const byTid = stats.byTerritoryId;
    const territoriesMap = state.territories;
    const sitesByIdMap = sites?.byId || null;
    for (const tid in byTid) {
        if (!Object.hasOwn(byTid, tid)) continue;
        const territory = territoriesMap?.[tid];
        if (!territory || Object.isFrozen(territory)) continue;
        const rStat = byTid[tid];

        const prevOcc = occByTerritory?.[tid];
        const isLegacyFrontlineActive = preserveTacticalTileOwners
            || (preserveLegacyContested
                && (legacyProtectedIds.has(tid) || Boolean(prevOcc?.contested && Array.isArray(prevOcc?.sectors))));

        // 零 Object.entries/filter/sort 分配快速统计主要持有者
        const shares = rStat.shares;
        let topFid = null;
        let topSh = 0;
        let activeCount = 0;
        for (const fid in shares) {
            if (!Object.hasOwn(shares, fid)) continue;
            const sh = shares[fid];
            if (sh >= 0.02) {
                activeCount += 1;
                if (sh > topSh) {
                    topSh = sh;
                    topFid = fid;
                }
            }
        }

        const nextOwner = rStat.hubControllerId || topFid;
        const isMultiControlled = activeCount >= 2;
        let nextPartition = null;
        if (isMultiControlled) {
            nextPartition = {};
            for (const fid in shares) {
                if (Object.hasOwn(shares, fid) && shares[fid] >= 0.02) {
                    nextPartition[fid] = shares[fid];
                }
            }
        }
        const citySite = sitesByIdMap ? sitesByIdMap[`site:city:${tid}`] : null;
        const nextIsCapital = Boolean(citySite?.isCapital && citySite.ownerFactionId === nextOwner);

        if (!isLegacyFrontlineActive) {
            if (territory.owner !== nextOwner) {
                territory.owner = nextOwner;
                changedRegions += 1;
            }
            territory.partitionByFactionId = nextPartition;
            territory.is_capital = nextIsCapital;
        }
        territory.hubControllerId = rStat.hubControllerId;
        territory.controlSharesByFactionId = shares;

        const facBag = regionFacilityTotalsByTid[tid] ?? (tid === resetFacilityRegionId ? createEmptyFacilityBag() : null);
        if (facBag) {
            territory.factories = facBag.militaryFactory;
            territory.civilian_factories = facBag.civilianFactory;
            territory.supply_depots = facBag.supplyDepot;
            territory.fort_level = facBag.fortification;
            territory.server_node_level = facBag.serverNode;
            territory.propaganda_towers = facBag.propagandaTower;
            territory.airbases = facBag.airbase;
            territory.naval_bases = facBag.navalBase;
            territory.facilities = {
                ...(territory.facilities || {}),
                ...facBag,
            };
        }

        const sid = sandbox?.settlements?.byTerritoryId?.[tid];
        const settlement = sid ? sandbox?.settlements?.byId?.[sid] : null;
        if (settlement && !Object.isFrozen(settlement)) {
            if (!isLegacyFrontlineActive && settlement.factionId !== nextOwner) {
                settlement.factionId = nextOwner;
            }
            if (facBag) {
                syncSettlementIndustryFromFacilities(settlement, facBag);
            }
        }

        if (!preserveOccupation && occByTerritory && !Object.isFrozen(occByTerritory) && !isLegacyFrontlineActive) {
            const status = !nextOwner
                ? OCCUPATION_STATUSES.NEUTRAL
                : (isMultiControlled ? OCCUPATION_STATUSES.PARTITIONED : OCCUPATION_STATUSES.CONTROLLED);
            const normalizedProgress = (!isMultiControlled && nextOwner && rStat.neutralShare < 0.08)
                ? { [nextOwner]: 1 }
                : (nextPartition || (topFid ? { [topFid]: topSh } : {}));
            occByTerritory[tid] = createOccupationState({
                ...(prevOcc || {}),
                territoryId: tid,
                controllerFactionId: nextOwner,
                status,
                contested: false,
                progressByFactionId: normalizedProgress,
                partitionSharesByFactionId: nextPartition,
                cohesion: prevOcc?.cohesion ?? 1,
                resistanceIntensity: 0,
                frontMomentum: 0,
                frontTrend: null,
                updatedAtMs: nowMs,
            });
        }
    }

    derivedSyncCache.set(state, {
        fieldRef: field,
        fieldChunks: field.chunks,
        fieldRev: field.revision ?? 0,
        sitesByIdRef: sites?.byId || null,
        sitesRev: sites?.structureRevision ?? sites?.revision ?? 0,
        territoriesRef: state.territories,
        occRef: occByTerritoryRef,
        missionsRef: missionsByIdRef,
        preserveLegacyContested,
        preserveOccupation,
        preserveTacticalTileOwners,
        isPixelSandbox: Boolean(state.pixelSandboxEnabled),
    });

    return { capturedSites, changedRegions };
}
