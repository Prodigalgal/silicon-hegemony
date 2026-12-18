import { getFactionEraIndex, isSiteKindUnlockedForEra } from '../../eraCatalog.js';
import { getCivicConstructionStatus, hasCivicConstructionRequirements, listMissingCivicSupportProjects } from '../../civicPrerequisites.js';
import { TECHNOLOGY_IDS } from '../../technologyCatalog.js';
import { selectResearchTechnology } from '../../technologySystem.js';
import { reconcileWorldSiteMissileLaunchers } from '../../strategicLauncherSites.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import { BUILDABLE_SITE_COST_MAP as COST, BUILDABLE_SITE_MATERIAL_COST_MAP as MATERIAL_COST, WORLD_SITE_KINDS as SITE,
    WAREHOUSE_SITE_KINDS, isWaterfrontSiteKind } from '../../sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint, findNonOverlappingSiteSpot, syncSovereigntyFromWorldSites } from '../../sovereignty/worldSites.js';
import { getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';
import { getSiteConstructionPlan } from '../../sovereignty/siteConstructionProfiles.js';
import { AUTONOMY_GOAL_KINDS as GOAL, isActiveAutonomyGoal, recordAutonomyAttempt } from './autonomyGoalPolicy.js';

import { isCivicWorksite, isCivicConstructionGoal } from './civicWorkPolicy.js';

export const STRATEGIC_BUILDING_KINDS = Object.freeze(Object.keys(COST).filter(kind => kind !== SITE.LANDMINE));
export const FORTIFICATION_KINDS = Object.freeze([
    SITE.TIMBER_BARRICADE, SITE.SANDBAG_WALL, SITE.SANDBAG_EMPLACEMENT, SITE.CITY_WALL, SITE.CONCRETE_BUNKER, SITE.FORTIFICATION,
]);

export function ownsRegionPoint(state, factionId, regionId, x, y) {
    if (x <= 0 || x >= 1 || y <= 0 || y >= 1) return false;
    const cell = querySovereigntyAtPlane(state, x, y);
    return cell.isPassable && cell.ownerFactionId === factionId && cell.regionId === regionId;
}

export function getRegionAnchors(state, factionId, regionId, sites = Object.values(state.worldSites?.byId ?? {})) {
    const region = state.campaignMap?.regionsById?.[regionId];
    const anchors = sites.filter(site => site.regionId === regionId && site.ownerFactionId === factionId
        && site.status === 'operational' && !site.decommission)
        .sort((a, b) => Number(b.kind === SITE.CITY) - Number(a.kind === SITE.CITY));
    return region ? [...anchors, region] : anchors;
}

export function selectFortificationKind(era) {
    if (era >= 2) return SITE.SANDBAG_EMPLACEMENT;
    return era >= 1 ? SITE.SANDBAG_WALL : SITE.TIMBER_BARRICADE;
}

export function openObjectiveWorksite(sim, state, goal, siteKind, regionIds, { prerequisite = false } = {}) {
    const faction = state.factions[goal.factionId];
    const era = getFactionEraIndex(faction, 3);
    if (!isSiteKindUnlockedForEra(siteKind, era)) return 'waiting_building_era';
    if (!hasCivicConstructionRequirements(siteKind)
        && !getCivicConstructionStatus(state, goal.factionId, siteKind, era).ready) return 'waiting_building_research';
    const cost = COST[siteKind];
    const remainingPrimary = prerequisite ? Math.max(0, goal.count - goal.siteIds.length) : 0;
    const nested = prerequisite && goal.siteKind === SITE.RAIL_WORKS
        ? listMissingCivicSupportProjects(state, goal.factionId, goal.siteKind, era, regionIds[0])
            .filter(kind => kind !== siteKind)
        : [];
    const retained = (COST[goal.siteKind] ?? 0) * remainingPrimary
        + nested.reduce((sum, kind) => sum + (COST[kind] ?? 0), 0);
    if (goal.moneyBudget - goal.moneyUsed - retained < cost) return 'construction_budget_exhausted';
    const materialCostOf = kind => {
        const plan = getSiteConstructionPlan(kind, era);
        return (MATERIAL_COST[kind] ?? 0)
            + plan.materialsRequired * Object.values(plan.constructionRecipe).reduce((sum, amount) => sum + amount, 0);
    };
    const reservedCargo = (remainingPrimary ? remainingPrimary * materialCostOf(goal.siteKind) : 0)
        + nested.reduce((sum, kind) => sum + materialCostOf(kind), 0);
    const cargoAvailable = goal.cargoBudget - goal.cargoUsed - reservedCargo;
    if (cargoAvailable <= 0 && prerequisite) return 'cargo_budget_exhausted';
    if ((faction.money ?? 0) - (faction.reservedMoney ?? 0) < cost) return 'waiting_construction_funds';
    const sites = Object.values(state.worldSites?.byId ?? {});
    const regionSet = regionIds.filter(id => state.territories[id]?.owner === goal.factionId);
    const coast = isWaterfrontSiteKind(siteKind);
    let failure = 'no_construction_site';
    for (const regionId of regionSet) {
        if (!getCivicConstructionStatus(state, goal.factionId, siteKind, era, regionId).ready) {
            failure = 'waiting_building_prerequisites';
            continue;
        }
        const anchors = getRegionAnchors(state, goal.factionId, regionId, sites).slice(0, 8);
        for (const { planeX, planeY } of anchors) {
            const point = findNonOverlappingSiteSpot(state, {
                factionId: goal.factionId, kind: siteKind, existingSites: sites,
                desiredX: planeX, desiredY: planeY, allowOccupyFarmland: false, maxRingWorld: coast ? 13 : 11,
                acceptSpot: (x, y) => ownsRegionPoint(state, goal.factionId, regionId, x, y),
            });
            if (!point) continue;
            const result = constructWorldSiteAtPoint(state, {
                factionId: goal.factionId, kind: siteKind, planeX: point[0], planeY: point[1],
                nowMs: state.simulationTimeMs,
                placement: {
                    regionId, onlyNew: true, allowOccupyFarmland: false, maxRingWorld: 0,
                    materialBudget: cargoAvailable,
                },
            });
            if (result.ok) {
                if (isCivicConstructionGoal(goal) && isCivicWorksite(result.site)) {
                    result.site.civilPlan = { goalId: goal.id, factionId: goal.factionId,
                        expansion: result.site.modelExpansion ?? 0, builtAtMs: result.site.builtAtMs };
                }
                (prerequisite ? (goal.prerequisiteSiteIds ??= []) : goal.siteIds).push(result.site.id);
                goal.moneyUsed += result.cost;
                goal.cargoUsed += result.plannedMaterials + result.materialCost;
                recordAutonomyAttempt(sim, goal, prerequisite ? 'open_prerequisite_worksite' : 'open_worksite', 'planned', result.site.id);
                return null;
            }
            failure = result.code ?? 'no_construction_site';
            recordAutonomyAttempt(sim, goal, 'plan_site', result.error);
        }
    }
    return failure;
}

function setCount(sim, goal, completed, pending) {
    if (completed !== goal.completedCount || pending !== goal.pendingCount) sim.summaryRevision++;
    goal.completedCount = completed;
    goal.pendingCount = pending;
}

function setMissingPrerequisites(sim, goal, missing) {
    if (JSON.stringify(goal.missingPrerequisites ?? []) === JSON.stringify(missing)) return;
    goal.missingPrerequisites = missing;
    sim.summaryRevision++;
}

function planCivicPrerequisites(sim, state, goal, regionIds) {
    const faction = state.factions[goal.factionId], era = getFactionEraIndex(faction, 3);
    const checks = regionIds.filter(id => state.territories[id]?.owner === goal.factionId)
        .map(id => getCivicConstructionStatus(state, goal.factionId, goal.siteKind, era, id))
        .sort((a, b) => a.missing.length - b.missing.length || a.regionId.localeCompare(b.regionId));
    if (!checks.length) return 'no_construction_site';
    // A goal's own paid worksite is real state. Wait for it instead of charging another district.
    const committed = new Set((goal.prerequisiteSiteIds ?? []).map(id => state.worldSites?.byId?.[id])
        .filter(site => site?.ownerFactionId === goal.factionId && site.status === 'constructing')
        .map(site => site.regionId));
    const pinned = checks.find(check => committed.has(check.regionId));

    // Inspect nested requirements without spending, overriding a shutdown or selecting research.
    const passiveFacility = row => row.type === 'facility'
        && ['disabled', 'damaged', 'inactive', 'ruined'].includes(row.status);
    function nextStep(check) {
        const waiting = [...check.missing], visited = new Set([goal.siteKind]);
        let missing = check.missing;
        while (missing.length) {
            const facility = missing.find(row => row.type === 'facility');
            if (!facility) return { waiting, research: missing };
            if (facility.status !== 'missing' || visited.has(facility.id)) {
                return { waiting, passive: passiveFacility(facility) };
            }
            visited.add(facility.id);
            const license = getCivicConstructionStatus(state, goal.factionId, facility.id, era, check.regionId);
            if (license.ready) return { waiting, siteKind: facility.id };
            waiting.push(...license.missing);
            missing = license.missing;
        }
        return { waiting };
    }
    const first = pinned ?? checks[0], primary = nextStep(first);
    function open(check, step) {
        return openObjectiveWorksite(sim, state, goal, step.siteKind, [check.regionId], { prerequisite: true });
    }
    if (!pinned && primary.passive) {
        // Only a real, permitted start can displace the default waiting district.
        // A failed quote or siting attempt does not reserve cash or authorize more regions.
        let firstFailure;
        for (const check of checks.slice(1)) {
            const step = nextStep(check);
            if (!step.siteKind || step.waiting.some(passiveFacility)) continue;
            const failure = open(check, step);
            if (!failure) {
                setMissingPrerequisites(sim, goal, step.waiting);
                return 'waiting_building_prerequisites';
            }
            firstFailure ??= { step, failure };
        }
        if (firstFailure) {
            setMissingPrerequisites(sim, goal, firstFailure.step.waiting);
            return firstFailure.failure;
        }
    }
    let reason = primary.waiting.length ? 'waiting_building_prerequisites' : null;
    if (primary.siteKind) reason = open(first, primary) ?? reason;
    else if (primary.research) {
        const id = TECHNOLOGY_IDS.CIVIC_MATERIALS_STANDARDS;
        if (!faction.technology?.researching && primary.research.some(row => row.ids?.includes(id))
            && selectResearchTechnology(faction, id, { state, nowMs: state.simulationTimeMs }).ok) {
            recordAutonomyAttempt(sim, goal, 'start_prerequisite_research', 'researching', id);
        }
        reason = 'waiting_building_research';
    }
    setMissingPrerequisites(sim, goal, primary.waiting);
    return reason;
}

export function stepConstructionObjective(sim, state, goal) {
    const sites = state.worldSites?.byId ?? {};
    goal.siteIds = goal.siteIds.filter(id => {
        const site = sites[id];
        return site?.ownerFactionId === goal.factionId && site.status !== 'ruined';
    });
    const projects = goal.siteIds.map(id => sites[id]);
    const unfinished = projects.filter(site => site.status === 'constructing');
    setCount(sim, goal, projects.length - unfinished.length, unfinished.length);
    if (goal.completedCount >= goal.count) {
        setMissingPrerequisites(sim, goal, []);
        return ['completed', 'building_count_reached'];
    }
    if (hasCivicConstructionRequirements(goal.siteKind)) {
        const regions = unfinished.length ? [...new Set(unfinished.map(site => site.regionId))] : goal.regionIds;
        const reason = planCivicPrerequisites(sim, state, goal, regions);
        if (reason) return ['blocked', reason];
    }
    if (projects.length >= goal.count || unfinished.length >= 2) {
        if (unfinished.some(site => (site.materialsDelivered ?? 0) < (site.materialsRequired ?? 0))) {
            return ['blocked', 'waiting_construction_materials'];
        }
        return unfinished.some(site => sim.simTimeSec - (site.constructionLastWorkSec ?? -Infinity) < 6)
            ? ['active', 'building_underway'] : ['blocked', 'waiting_workers'];
    }
    const failure = openObjectiveWorksite(sim, state, goal, goal.siteKind, goal.regionIds);
    if (failure) return ['blocked', failure];
    setCount(sim, goal, goal.completedCount, goal.pendingCount + 1);
    return ['active', 'building_underway'];
}

function isOccupiedOrCommitted(sim, state, site) {
    const id = site.id;
    const parties = [
        sim.groundEquipmentOrders ?? [], sim.airSorties ?? [], sim.convoys ?? [],
        sim.groundRepairByVehicle?.values() ?? [], sim.medicalWoundsByUnit?.values() ?? [],
        sim.workMaterialOrdersByUnit?.values() ?? [], sim.medicalResponders?.values() ?? [],
        sim.residentialVisits?.values() ?? [], state.totalWarSandbox?.productionQueue ?? [],
        sim.transportFleetByFaction?.get(site.ownerFactionId)?.buildQueue ?? [],
    ];
    if (parties.some(rows => Array.from(rows).some(entry => entry.siteId === id || entry.airbaseSiteId === id
        || entry.warehouseId === id || entry.originSiteId === id || entry.targetSiteId === id
        || entry.hospitalId === id || entry.hospitalSiteId === id
        || entry.resupplySiteId === id || entry.factorySiteId === id
        || entry.shipment?.destinationSiteId === id || entry.shipment?.arrivalSiteId === id))) return true;
    const entities = state.totalWarSandbox?.entities;
    return (entities?.byTerritoryId?.[site.regionId] ?? []).some(entityId => {
        const entity = entities.byId[entityId];
        return entity?.state !== 'dead' && (entity?.metadata?.parkedAirbaseSiteId === id
            || entity?.metadata?.stationSiteId === id || entity?.metadata?.airbaseSiteId === id);
    });
}

function canTransferWarehouseService(state, site) {
    if (!WAREHOUSE_SITE_KINDS.has(site.kind)) return true;
    const endpoint = getSettlementCargoEndpoint(state, site.regionId);
    if (!endpoint || !Object.values(endpoint.settlement.storage).some(amount => amount > 0)) return true;
    return Object.values(state.worldSites.byId).some(other => other.id !== site.id && other.regionId === site.regionId
        && other.ownerFactionId === site.ownerFactionId && other.status === 'operational' && !other.decommission
        && (other.kind === site.kind || other.kind === SITE.CITY));
}

function canDecommission(sim, state, site) {
    return canTransferWarehouseService(state, site) && !isOccupiedOrCommitted(sim, state, site);
}

export function stepDemolitionObjective(sim, state, goal) {
    const sites = state.worldSites?.byId ?? {};
    const active = Object.values(sites).find(site => site.decommission?.goalId === goal.id);
    if (active) {
        if (!canDecommission(sim, state, active)) return ['blocked', 'dismantle_in_use'];
        if (active.decommission.draining) {
            active.decommission = { ...active.decommission, draining: false };
            state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
            state.worldSites.revision++;
        }
        if (active.decommission.workDone < active.decommission.workRequired) return ['active', 'dismantling'];
        delete sites[active.id];
        state.worldSites.revision++;
        state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
        syncSovereigntyFromWorldSites(state);
        if (active.kind === SITE.MISSILE_SILO) reconcileWorldSiteMissileLaunchers(state);
        goal.siteIds.push(active.id);
        setCount(sim, goal, goal.siteIds.length, 0);
        recordAutonomyAttempt(sim, goal, 'retire_building', 'dismantled', active.id);
    }
    if (goal.completedCount >= goal.count) return ['completed', 'demolition_count_reached'];
    const candidates = Object.values(sites).filter(site => site.kind === goal.siteKind && site.ownerFactionId === goal.factionId
        && goal.regionIds.includes(site.regionId) && site.status === 'operational' && !site.decommission)
        .sort((a, b) => a.level - b.level || a.hp / a.maxHp - b.hp / b.maxHp || a.id.localeCompare(b.id));
    const available = candidates.find(site => canDecommission(sim, state, site));
    const selected = available ?? candidates.find(site => canTransferWarehouseService(state, site));
    if (!selected) return ['blocked', candidates.length ? 'dismantle_in_use' : 'no_demolition_candidates'];
    selected.decommission = {
        goalId: goal.id, factionId: goal.factionId, workDone: 0,
        workRequired: Math.max(3, Math.ceil((selected.constructionLaborSeconds ?? 30) / 5)),
        draining: !available,
    };
    state.worldSites.revision++;
    state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
    setCount(sim, goal, goal.completedCount, 1);
    return available ? ['active', 'dismantling'] : ['blocked', 'dismantle_in_use'];
}

export function reconcileDecommissionPlans(sim, state) {
    for (const site of Object.values(state.worldSites?.byId ?? {})) {
        if (!site.decommission) continue;
        const goal = sim.autonomyGoals.get(site.decommission.goalId);
        if (isActiveAutonomyGoal(goal) && goal.factionId === site.ownerFactionId && site.status === 'operational') continue;
        delete site.decommission;
        state.worldSites.revision++;
        state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
    }
}

export function applyDemolitionLabor(sim, state, mutation) {
    const site = state.worldSites?.byId?.[mutation.siteId];
    const work = site?.decommission;
    const goal = sim.autonomyGoals.get(work?.goalId);
    if (!isActiveAutonomyGoal(goal) || goal.kind !== GOAL.DEMOLISH_STRUCTURES || work.draining
        || site.ownerFactionId !== mutation.factionId || !canDecommission(sim, state, site)
        || sim.unitUid[mutation.unitIndex] !== mutation.unitUid || !sim.alive[mutation.unitIndex]) return;
    site.decommission = { ...work, workDone: Math.min(work.workRequired, work.workDone + 1) };
    state.worldSites.revision++;
}
