import { createSelector } from '@reduxjs/toolkit';
import { summarizeTerritoryEntities } from '../game/totalWarSandboxSchema.js';
import { selectDisplayedGameForHud } from './hudSnapshotSelectors.js';
import {
    calculateTerritoryEconomyMetrics,
} from '../engine/realtime/realtimeEconomy.js';
import { getCachedFactionEconomyBreakdown } from '../engine/realtime/economy/economyBreakdownCache.js';
import { REBELLION_THRESHOLD } from '../game/constants.js';
import { summarizeDiplomacy } from '../game/diplomacySystem.js';
import { getTechnologyProgressView } from '../game/technologySystem.js';
import {
    getFactionDoctrineLevel,
    resolveDoctrineNextLevelCost,
    resolveRecruitGeneralCost,
} from '../game/unifiedModifiers.js';
import { FORMATION_BRANCHES, getFormationProfile } from '../game/formations/formationCatalog.js';
import { buildFactionResourceLedger } from '../game/sovereignty/resourceLedger.js';
import { getEraStrategicPlanById } from '../game/eras/eraStrategicPlans.js';
import { isComputeEraActive } from '../game/eras/eraIndex.js';
import { getCivicResearchFacilityStatus } from '../game/civicPrerequisites.js';
import { countLivingPeople, readSettledPopulation } from '../game/sandboxRations.js';
import { buildFactionManufacturingOrders, buildFactionProductionOverview } from './factionProductionOverview.js';

const factionDetailsCacheById = new Map();

export function makeSelectFactionDetailsViewModel() {
    return createSelector(
        [
            (state) => selectDisplayedGameForHud(state)?.factions ?? null,
            (state) => selectDisplayedGameForHud(state)?.territories ?? null,
            (state) => selectDisplayedGameForHud(state)?.totalWarSandbox ?? null,
            (state) => selectDisplayedGameForHud(state)?.diplomaticTies ?? null,
            (state) => selectDisplayedGameForHud(state)?.campaignMap ?? null,
            (state) => selectDisplayedGameForHud(state)?.turn ?? null,
            (state) => selectDisplayedGameForHud(state)?.activeCrisis ?? null,
            (state) => selectDisplayedGameForHud(state)?.coalitionTarget ?? null,
            (state) => selectDisplayedGameForHud(state)?.worldSites ?? null,
            (state) => Boolean(selectDisplayedGameForHud(state)?.pixelSandboxEnabled),
            (state, factionId) => selectDisplayedGameForHud(state)?.battlefieldSummary?.factionTotals?.[factionId]?.grainInTransit ?? 0,
            (state, factionId) => state.room?.factionsConfig?.[factionId] ?? null,
            (state) => Boolean(state.room?.isOnline),
            (state) => state.room?.myFactionId ?? null,
            (state) => selectDisplayedGameForHud(state)?.simulationTimeMs ?? 0,
            (state) => selectDisplayedGameForHud(state)?.battlefieldSummary ?? null,
            (state, factionId) => factionId,
        ],
        buildFactionDetailsViewModel,
    );
}

export const selectFactionDetailsViewModel = makeSelectFactionDetailsViewModel();

export function areFactionDetailsViewModelsEqual(left, right) {
    return left?.signature === right?.signature;
}

function buildFactionDetailsViewModel(
    factions,
    territories,
    totalWarSandbox,
    diplomaticTies,
    campaignMap,
    turn,
    activeCrisis,
    coalitionTarget,
    worldSites,
    pixelSandboxEnabled,
    grainInTransit,
    rawAiConfig,
    isOnline,
    onlineMyFactionId,
    simulationTimeMs,
    battlefieldSummary,
    factionId,
) {
    if (!factionId || !factions?.[factionId]) {
        return null;
    }

    const faction = factions[factionId];
    const season = Number(turn?.season ?? 0);
    const cache = getFactionDetailsCache(factionId);
    const controlledSignature = buildControlledTerritoryInputSignature(territories, totalWarSandbox, factionId, pixelSandboxEnabled);
    const controlledTerritories = cache.controlledSignature === controlledSignature && cache.controlledTerritories
        ? cache.controlledTerritories
        : buildControlledTerritorySnapshots(territories, totalWarSandbox, factionId, pixelSandboxEnabled);
    if (cache.controlledSignature !== controlledSignature) {
        cache.controlledSignature = controlledSignature;
        cache.controlledTerritories = controlledTerritories;
    }

    const stats = buildFactionStats(controlledTerritories);
    const army = pixelSandboxEnabled ? battlefieldSummary?.factionTotals?.[factionId] : faction.totalArmy;
    const regulars = army?.regulars ?? 0;
    const militia = army?.militia ?? 0;
    const totalArmy = regulars + militia;
    const armyBreakdown = {
        militia,
        militiaPercent: totalArmy > 0 ? (militia / totalArmy) * 100 : 0,
        regularPercent: totalArmy > 0 ? (regulars / totalArmy) * 100 : 0,
        regulars,
        total: totalArmy,
    };

    const liveArmy = pixelSandboxEnabled ? armyBreakdown : computeLiveFormationArmyBreakdown(totalWarSandbox, factionId, armyBreakdown);
    const economyBreakdown = getCachedFactionEconomyBreakdown(
        {
            factions, territories, totalWarSandbox, diplomaticTies, campaignMap, turn, activeCrisis, coalitionTarget,
            simulationTimeMs,
            battlefieldSummary,
        },
        factionId,
    );
    const resourceLedger = buildFactionResourceLedger(
        { factions, territories, totalWarSandbox, turn, activeCrisis, worldSites, pixelSandboxEnabled },
        factionId,
    );
    const modernResources = buildModernResourcesSnapshot(totalWarSandbox?.economy?.byFactionId?.[factionId]?.stockpile,
        resourceLedger, pixelSandboxEnabled, grainInTransit);
    const doctrineLevel = getFactionDoctrineLevel(faction);
    const repTurns = Number(faction.reputation_penalty?.turns) || 0;
    const repVal = Number(faction.reputation_penalty?.value) || 0;
    const reputationPenalty = repTurns > 0 && repVal < 0 ? { turns: repTurns, value: repVal } : null;

    const strategy = {
        doctrine: faction.doctrine ?? null,
        doctrineLevel,
        maxDoctrineLevel: 4,
        nextDoctrineCost: faction.doctrine && doctrineLevel < 4 ? resolveDoctrineNextLevelCost(faction) : null,
        recruitGeneralCost: resolveRecruitGeneralCost(faction),
        warExhaustion: Math.round((Number(faction.warExhaustion) || 0) * 10) / 10,
        season: Number.isFinite(season) ? season : 0,
        attackBonus: Number(faction.attack_bonus) || 0,
        taxRate: faction.tax_rate ?? 'MEDIUM',
    };

    const dipSummary = totalWarSandbox?.diplomacy
        ? summarizeDiplomacy({ factions, totalWarSandbox }, factionId)
        : { atWarWith: [] };
    const atWarWith = (dipSummary.atWarWith || []).map((fid) => ({
        factionId: fid,
        factionName: factions[fid]?.name || fid,
    }));
    const activePacts = Object.entries(diplomaticTies?.[factionId] || {})
        .filter(([pid, tie]) => tie?.type && factions[pid])
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([pid, tie]) => ({
            factionId: pid,
            factionName: factions[pid]?.name || pid,
            type: tie.type,
            turnsLeft: Number.isFinite(tie.turns_left) ? tie.turns_left : null,
        }));

    const crisisSnapshot = activeCrisis
        ? {
            id: activeCrisis.id || activeCrisis.type || '',
            name: activeCrisis.name || activeCrisis.id || activeCrisis.type || '',
            turnsLeft: activeCrisis.turns_left ?? activeCrisis.duration ?? 0,
        }
        : null;

    const researchState = { worldSites, territories, pixelSandboxEnabled };
    const techCatalog = getTechnologyProgressView(faction, researchState);
    const researchingItem = techCatalog.find((item) => item.researching) ?? null;
    const technology = {
        completedIds: techCatalog.filter((item) => item.completed).map((item) => item.id),
        availableIds: techCatalog.filter((item) => item.available).map((item) => item.id),
        researching: researchingItem
            ? {
                id: researchingItem.id,
                progress: researchingItem.progress,
                cost: researchingItem.cost,
                progressPercent: researchingItem.progressPercent,
                phase: researchingItem.waitingPrerequisites || researchingItem.missingFacilities?.length
                    ? 'waiting_prerequisites' : 'researching',
            }
            : null,
        modifiers: { ...(faction.technology?.modifiers || {}) },
        unlocked: [...(faction.technology?.unlocked || [])],
        catalog: techCatalog,
    };
    const plans = faction.era?.plans;
    const activePlan = getEraStrategicPlanById(plans?.activePlanId);
    const eraResearch = activePlan ? {
        id: activePlan.id,
        nameZh: activePlan.zh,
        nameEn: activePlan.en,
        progressPercent: Math.max(0, Math.min(100, Math.round(100 * (plans.progressById?.[activePlan.id] ?? 0) / activePlan.cost))),
        phase: plans.activePlanPhase === 'waiting_prerequisites'
            || !getCivicResearchFacilityStatus(researchState, factionId, activePlan.id).ready
            ? 'waiting_prerequisites' : 'researching',
    } : null;

    const aiConfig = rawAiConfig || {
        commanderName: faction.name,
        isHuman: Boolean(faction.isHuman),
    };

    const isHumanFaction = Boolean(faction.isHuman ?? aiConfig.isHuman);
    const canPlayerCommand = isOnline
        ? Boolean(isHumanFaction && onlineMyFactionId && onlineMyFactionId === factionId)
        : isHumanFaction;

    const viewModel = {
        activeCrisis: crisisSnapshot,
        armyBreakdown,
        attackBonus: strategy.attackBonus,
        canPlayerCommand,
        liveArmy,
        avgSatisfaction: faction.avgSatisfaction ?? 0,
        color: faction.color,
        commanderName: isHumanFaction ? null : aiConfig.commanderName,
        computeActive: isComputeEraActive(faction),
        computingPower: faction.computing_power ?? 0,
        controlledTerritories,
        diplomacy: {
            atWarWith,
            activePacts,
        },
        doctrine: faction.doctrine ?? null,
        doctrineLevel,
        economyBreakdown,
        eraResearch,
        factionId,
        generals: buildGeneralSnapshots(faction.generals),
        isCoalitionTarget: coalitionTarget === factionId,
        isHuman: isHumanFaction,
        modernResources,
        resourceLedger,
        productionLines: buildFactionProductionOverview(territories, totalWarSandbox, factionId),
        manufacturingOrders: buildFactionManufacturingOrders({ territories, sandbox: totalWarSandbox, battlefieldSummary, worldSites, factionId }),
        money: faction.money ?? 0,
        name: faction.name ?? factionId,
        reputationPenalty,
        signature: '',
        stats,
        strategy,
        taxRate: strategy.taxRate,
        techLevel: faction.techLevel ?? 0,
        completedEraPlanCount: plans?.completedIds?.length ?? 0,
        technology,
        totalPopulation: pixelSandboxEnabled
            ? countLivingPeople(battlefieldSummary?.factionTotals?.[factionId]) : faction.totalPopulation ?? 0,
        pixelSandboxEnabled,
    };
    const signature = buildFactionDetailsSignature(viewModel);
    if (cache.signature === signature && cache.viewModel) {
        return cache.viewModel;
    }

    const nextViewModel = {
        ...viewModel,
        signature,
    };
    cache.signature = signature;
    cache.viewModel = nextViewModel;
    return nextViewModel;
}

function computeLiveFormationArmyBreakdown(totalWarSandbox, factionId, fallbackBreakdown) {
    const entityIds = totalWarSandbox?.entities?.byFactionId?.[factionId];
    const entitiesById = totalWarSandbox?.entities?.byId;
    if (!Array.isArray(entityIds) || !entitiesById) {
        return fallbackBreakdown;
    }
    let hasFormation = false;
    let regulars = 0;
    let militia = 0;
    entityIds.forEach((id) => {
        const e = entitiesById[id];
        if (!e || e.state === 'dead' || !e.metadata?.isFormation) return;
        hasFormation = true;
        const profile = getFormationProfile(e.metadata?.formationBranch || e.type);
        const maxHp = Math.max(1, Number(e.maxHp ?? profile.hp) || 1);
        const ratio = Math.max(0, Math.min(1, Number(e.hp ?? maxHp) / maxHp));
        const count = Number(e.metadata?.representedCount) || profile.baseStrength;
        const live = Math.round(count * ratio);
        if (e.metadata?.formationBranch === FORMATION_BRANCHES.GARRISON_BRIGADE) {
            militia += live;
        } else {
            regulars += live;
        }
    });
    if (!hasFormation) {
        return fallbackBreakdown;
    }
    const total = regulars + militia;
    return {
        militia,
        militiaPercent: total > 0 ? (militia / total) * 100 : 0,
        regularPercent: total > 0 ? (regulars / total) * 100 : 0,
        regulars,
        total,
    };
}

function buildModernResourcesSnapshot(stockpile, ledger, pixel, grainInTransit) {
    // Physical deliveries can change the settlement ledger between economy ticks.
    const resources = {};
    for (const row of ledger.items) {
        const quantity = ledger.settlementCount ? row.stockpile : stockpile?.[row.resourceType];
        resources[row.resourceType] = Math.round(Number(quantity) || 0);
    }
    if (pixel) resources.grainInTransit = grainInTransit;
    return resources;
}

function getFactionDetailsCache(factionId) {
    if (!factionDetailsCacheById.has(factionId)) {
        factionDetailsCacheById.set(factionId, {
            controlledSignature: null,
            controlledTerritories: null,
            signature: null,
            viewModel: null,
        });
    }

    return factionDetailsCacheById.get(factionId);
}

function buildFactionStats(controlledTerritories = []) {
    return controlledTerritories.reduce((stats, territory) => {
        stats.territoryCount += 1;
        stats.totalFactories += territory.factories;
        stats.totalSupply += territory.supply;
        return stats;
    }, {
        territoryCount: 0,
        totalFactories: 0,
        totalSupply: 0,
    });
}

function buildGeneralSnapshots(generals = []) {
    return (Array.isArray(generals) ? generals : []).map((general) => ({
        id: general.id,
        location: general.location,
        name: general.name,
        trait: general.trait,
    }));
}

function buildControlledTerritorySnapshots(territories = {}, totalWarSandbox, factionId, pixelSandboxEnabled) {
    return Object.values(territories || {})
        .filter((territory) => territory?.owner === factionId)
        .sort((left, right) => Number(Boolean(right.is_capital)) - Number(Boolean(left.is_capital)))
        .map((territory) => {
            const entitySummary = summarizeTerritoryEntities(totalWarSandbox, territory.id);
            const metrics = calculateTerritoryEconomyMetrics({ territories, totalWarSandbox }, territory);
            return {
                army: {
                    militia: territory.army?.militia ?? 0,
                    regulars: territory.army?.regulars ?? 0,
                },
                civilianFactories: territory.civilian_factories ?? 0,
                entitySummary,
                facilityUpkeep: metrics.facilityUpkeep,
                factories: territory.factories ?? 0,
                fortLevel: territory.fort_level ?? 0,
                generalId: territory.generalId ?? null,
                hasRail: Boolean(territory.hasRail || (territory.rail_level ?? 0) > 0),
                hasSupplyShortage: Boolean(territory.has_supply_shortage),
                id: territory.id,
                isBlackout: Boolean(territory.is_blackout),
                isCapital: Boolean(territory.is_capital),
                isSupplied: territory.is_supplied !== undefined ? Boolean(territory.is_supplied) : true,
                isSuppressed: Boolean(territory.is_suppressed),
                name: territory.name ?? territory.id,
                population: pixelSandboxEnabled ? readSettledPopulation(totalWarSandbox, territory.id, factionId) : territory.population ?? 0,
                propagandaTowers: territory.propaganda_towers ?? 0,
                rebellionRisk: (territory.satisfaction ?? 70) < REBELLION_THRESHOLD + 5,
                sabotagedTurns: territory.sabotaged_turns ?? 0,
                satisfaction: territory.satisfaction ?? 0,
                serverNodeLevel: territory.server_node_level ?? 0,
                supply: territory.supply ?? 0,
                supplyCapacity: territory.supply_capacity ?? null,
                supplyDemand: territory.supply_demand ?? null,
                supplyDepots: territory.supply_depots ?? 0,
                supplyLineConnected: territory.supply_line_connected ?? Boolean(territory.is_supplied),
                fieldSupply: Number.isFinite(Number(territory.field_supply)) ? Math.round(Number(territory.field_supply)) : null,
                supplySource: territory.supply_source ?? null,
                supplyLoadRatio: territory.supply_load_ratio ?? null,
            };
        });
}

function buildControlledTerritoryInputSignature(territories = {}, totalWarSandbox, factionId, pixelSandboxEnabled) {
    return `${Number(pixelSandboxEnabled)}|` + Object.values(territories || {})
        .filter((territory) => territory?.owner === factionId)
        .sort((left, right) => Number(Boolean(right.is_capital)) - Number(Boolean(left.is_capital)))
        .map((territory) => {
            const entitySummary = summarizeTerritoryEntities(totalWarSandbox, territory.id);
            return [
                territory.id,
                territory.name ?? '',
                territory.is_capital ? 1 : 0,
                territory.generalId || '',
                pixelSandboxEnabled ? readSettledPopulation(totalWarSandbox, territory.id, factionId) : territory.population ?? 0,
                territory.army?.regulars ?? 0,
                territory.army?.militia ?? 0,
                territory.satisfaction ?? 0,
                territory.supply ?? 0,
                territory.supply_load_ratio ?? '',
                territory.supply_capacity ?? '',
                territory.is_supplied ? 1 : 0,
                territory.supply_line_connected ? 1 : 0,
                territory.field_supply ?? '',
                territory.supply_source ?? '',
                territory.is_suppressed ? 1 : 0,
                territory.server_node_level ?? 0,
                territory.factories ?? 0,
                territory.civilian_factories ?? 0,
                territory.supply_depots ?? 0,
                territory.propaganda_towers ?? 0,
                territory.hasRail ? 1 : 0,
                territory.rail_level ?? 0,
                territory.fort_level ?? 0,
                territory.has_supply_shortage ? 1 : 0,
                territory.sabotaged_turns ?? 0,
                territory.is_blackout ? 1 : 0,
                buildEntitySummarySignature(entitySummary),
            ].join(':');
        })
        .join('|');
}

function buildFactionDetailsSignature(viewModel) {
    const res = viewModel.modernResources || {};
    const econ = viewModel.economyBreakdown || {};
    const strat = viewModel.strategy || {};
    const tech = viewModel.technology || {};
    const dip = viewModel.diplomacy || {};
    return [
        viewModel.factionId,
        viewModel.name,
        viewModel.color || '',
        viewModel.isHuman ? 'human' : 'ai',
        viewModel.canPlayerCommand ? 'cmd' : 'ro',
        viewModel.commanderName || '',
        viewModel.computeActive ? 1 : 0,
        viewModel.money,
        viewModel.computingPower,
        viewModel.totalPopulation,
        viewModel.pixelSandboxEnabled ? 1 : 0,
        viewModel.avgSatisfaction,
        viewModel.doctrine || '',
        viewModel.techLevel,
        strat.doctrineLevel ?? 0,
        strat.warExhaustion ?? 0,
        strat.season ?? 0,
        strat.attackBonus ?? 0,
        strat.taxRate || 'MEDIUM',
        viewModel.isCoalitionTarget ? 1 : 0,
        viewModel.reputationPenalty ? `${viewModel.reputationPenalty.turns}:${viewModel.reputationPenalty.value}` : '',
        viewModel.activeCrisis ? `${viewModel.activeCrisis.id}:${viewModel.activeCrisis.turnsLeft}` : '',
        econ.taxIncome ?? 0,
        econ.grossIncome ?? 0,
        econ.tradeBonus ?? 0,
        econ.netIncome ?? 0,
        econ.upkeepDeficit ?? 0,
        econ.militaryUpkeep ?? 0,
        econ.supplyOverloadUpkeep ?? 0,
        econ.facilityUpkeep ?? 0,
        econ.bankrupt ? 1 : 0,
        econ.consecutiveDeficitTicks ?? 0,
        (dip.atWarWith || []).map((w) => w.factionId).join(','),
        (dip.activePacts || []).map((p) => `${p.factionId}:${p.type}:${p.turnsLeft ?? ''}`).join(','),
        viewModel.armyBreakdown.regulars,
        viewModel.armyBreakdown.militia,
        viewModel.liveArmy?.total ?? 0,
        viewModel.stats.totalSupply,
        viewModel.stats.territoryCount,
        viewModel.stats.totalFactories,
        (tech.completedIds || []).join(','),
        viewModel.completedEraPlanCount,
        tech.researching?.id || '',
        tech.researching?.progressPercent ?? 0,
        tech.researching?.phase ?? '',
        viewModel.eraResearch?.id ?? '',
        viewModel.eraResearch?.progressPercent ?? 0,
        viewModel.eraResearch?.phase ?? '',
        (tech.availableIds ?? []).join(','),
        (tech.catalog ?? []).flatMap(item => item.missingFacilities ?? [])
            .map(row => [row.id, row.regionId, row.siteId, row.status].join(':')).join(','),
        Object.values(res).join(','),
        (viewModel.resourceLedger?.items || []).map((r) => `${r.stockpile}:${r.production}:${r.demand}:${r.shortageSettlementCount}`).join(';'),
        JSON.stringify(viewModel.productionLines),
        JSON.stringify(viewModel.manufacturingOrders),
        buildGeneralSignature(viewModel.generals),
        buildControlledTerritorySignature(viewModel.controlledTerritories),
    ].join('||');
}

function buildGeneralSignature(generals = []) {
    return generals.map((general) => [
        general.id || '',
        general.name || '',
        general.location || '',
        general.trait || '',
    ].join(':')).join('|');
}

function buildControlledTerritorySignature(territories = []) {
    return territories.map((territory) => [
        territory.id,
        territory.name || '',
        territory.isCapital ? 1 : 0,
        territory.generalId || '',
        territory.population,
        territory.army.regulars,
        territory.army.militia,
        territory.satisfaction,
        territory.supply,
        territory.supplyLoadRatio ?? '',
        territory.supplyCapacity ?? '',
        territory.facilityUpkeep ?? 0,
        territory.isSupplied ? 1 : 0,
        territory.isSuppressed ? 1 : 0,
        territory.rebellionRisk ? 1 : 0,
        territory.serverNodeLevel,
        territory.factories,
        territory.civilianFactories ?? 0,
        territory.supplyDepots ?? 0,
        territory.propagandaTowers ?? 0,
        territory.hasRail ? 1 : 0,
        territory.fortLevel,
        territory.hasSupplyShortage ? 1 : 0,
        territory.sabotagedTurns,
        territory.isBlackout ? 1 : 0,
        buildEntitySummarySignature(territory.entitySummary),
    ].join(':')).join('|');
}

function buildEntitySummarySignature(summary = {}) {
    const byType = summary.byType || {};

    return [
        summary.total ?? 0,
        summary.units ?? 0,
        summary.vehicles ?? 0,
        summary.buildings ?? 0,
        summary.activeMissions ?? 0,
        Object.keys(byType).sort().map((type) => `${type}:${byType[type] ?? 0}`).join(','),
    ].join('/');
}
