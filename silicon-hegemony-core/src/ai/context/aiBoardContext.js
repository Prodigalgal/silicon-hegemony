import { REALTIME_RESOURCE_TUNING, SEASONS, TECH_DOCTRINES, getCrisisProfile } from '../../game/constants.js';
import { getFocusedTheaterTerritorySet } from '../../game/mapUtils.js';
import { summarizeDiplomacy } from '../../game/diplomacySystem.js';
import { getTechnologyProgressView } from '../../game/technologySystem.js';
import { buildAiBoardTerritories } from './aiBoardTerritories.js';
import { MISSION_STATUSES } from '../../game/totalWarSandboxSchema.js';
import {
    getFactionDoctrineLevel,
    resolveDoctrineNextLevelCost,
    resolveRecruitGeneralCost,
} from '../../game/unifiedModifiers.js';
import { calculateFactionEconomyBreakdown } from '../../engine/realtime/realtimeEconomy.js';
import { computeFactionIntelSuppression } from '../../game/cognitiveWarfare.js';
import { buildAiDiplomaticInbox } from '../../game/diplomaticCables.js';
import { getOperationalAirbaseTileIds } from '../../game/tactical/tacticalRailLogistics.js';
import { isRailEntryBuilt, isRailEntryIntact } from '../../game/tactical/tacticalRailNetwork.js';
import { canFoundProvinceAtTile, getProvinceFoundingQuote } from '../../game/tactical/tacticalProvinceFounding.js';
import { hasTacticalTileMap } from '../../game/tactical/tacticalTileState.js';
import { buildPixelSandboxAiBriefing } from './pixelSandboxBriefing.js';

const ACTIVE_MISSION_STATUSES = new Set([
    MISSION_STATUSES.QUEUED,
    MISSION_STATUSES.PREPARING,
    MISSION_STATUSES.RUNNING,
    MISSION_STATUSES.PAUSED,
]);
const ACTIVE_OPERATION_STATUSES = new Set(['queued', 'running']);

function getActiveOrders(state, factionId) {
    const activeMissions = Object.values(state.totalWarSandbox?.missions?.byId ?? {})
        .filter((mission) => mission.factionId === factionId && ACTIVE_MISSION_STATUSES.has(mission.status))
        .map((mission) => ({
            type: mission.type,
            status: mission.status,
            sourceTerritories: mission.sourceTerritoryIds,
            targetTerritory: mission.targetTerritoryId,
            buildingType: mission.metadata?.buildingType,
            cargo: mission.metadata?.cargoManifest,
            assignedUnits: mission.assignedEntityIds?.length ?? 0,
            progressPercent: Math.round(100 * (mission.progress ?? 0)),
        }));
    const activeOperations = Object.values(state.operations ?? {})
        .filter((operation) => operation.factionId === factionId && ACTIVE_OPERATION_STATUSES.has(operation.status))
        .map((operation) => ({ type: operation.type, status: operation.status, params: operation.action }));
    return { activeMissions, activeOperations };
}

function buildResourceBudget(faction, activeOrderCount) {
    const queueCap = faction.commandQueueCap ?? REALTIME_RESOURCE_TUNING.commandQueueCap;
    return {
        actionPoints: faction.actionPoints ?? 0,
        freeQueueSlots: Math.max(0, queueCap - activeOrderCount),
        availableMoney: Math.max(0, (faction.money ?? 0) - (faction.reservedMoney ?? 0)),
        availableComputingPower: Math.max(0, (faction.computing_power ?? 0) - (faction.reservedComputingPower ?? 0)),
        taxRate: faction.tax_rate,
    };
}

function buildResearchContext(state, faction) {
    const progress = getTechnologyProgressView(faction, state);
    const current = progress.find((technology) => technology.researching);
    return {
        currentResearch: current ? { id: current.id, progressPercent: current.progressPercent,
            ...(current.missingFacilities?.length ? { phase: 'waiting_prerequisites', missingFacilities: current.missingFacilities } : {}) } : null,
        facilityBlocked: progress.filter(technology => technology.missingFacilities?.length)
            .map(technology => ({ id: technology.id, missingFacilities: technology.missingFacilities })),
        availableTechnologyIds: progress.filter((technology) => technology.available).map((technology) => technology.id),
        completedTechnologyIds: progress.filter((technology) => technology.completed).map((technology) => technology.id),
    };
}

function buildDecisionFeedback(state, faction) {
    const memory = state.aiMemories?.[faction.id] ?? {};
    const recentFailures = Object.values(state.aiDecisionRecords ?? {})
        .filter((record) => record.factionId === faction.id)
        .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0))
        .slice(0, 3)
        .flatMap((record) => [
            ...(record.rejected ?? []),
            ...(record.deferred ?? []),
            ...(record.outcomes ?? []).filter((outcome) => outcome.status === 'failed'),
        ])
        .filter((result) => result.reason)
        .slice(0, 8)
        .map((result) => ({ type: result.operationType, reason: result.reason }));
    return {
        longTermGoal: memory.longTermGoal ?? faction.longTermGoal,
        shortTermObjective: memory.shortTermObjective ?? faction.shortTermObjective,
        notes: Array.isArray(memory.notes) ? memory.notes.slice(-3) : [],
        recentFailures,
    };
}

function buildTacticalLogisticsSummary(state, faction) {
    if (!hasTacticalTileMap(state) || !faction?.id) return null;
    const tt = state.tacticalTiles;
    const ownerByTileId = tt.ownerByTileId || {};
    const railByTileId = tt.railByTileId || {};
    const activeByMode = { rail: 0, road: 0, air: 0 };
    (tt.railTrains || []).forEach((tr) => {
        if (!tr || tr.factionId !== faction.id) return;
        const m = tr.transportMode || 'rail';
        if (activeByMode[m] !== undefined) activeByMode[m] += 1;
    });
    const operationalAirbases = getOperationalAirbaseTileIds(state, faction.id, [])
        .filter((a) => a.isOwn)
        .slice(0, 8)
        .map((a) => ({ tileId: a.tileId, stateId: a.stateId, level: a.level }));
    const damagedRailTileIds = [];
    for (const tid in railByTileId) {
        if (!Object.hasOwn(railByTileId, tid)) continue;
        if (ownerByTileId[tid] !== faction.id) continue;
        const entry = railByTileId[tid];
        if (isRailEntryBuilt(entry) && !isRailEntryIntact(entry)) {
            damagedRailTileIds.push(tid);
            if (damagedRailTileIds.length >= 8) break;
        }
    }
    const activePioneers = (tt.pioneers || []).filter((p) => p && p.factionId === faction.id).length;
    const wildernessTargets = [];
    const tileIds = state.campaignMap?.tileIds || [];
    for (let i = 0; i < tileIds.length && wildernessTargets.length < 6; i += 1) {
        const tid = tileIds[i];
        if (ownerByTileId[tid] != null) continue;
        if (canFoundProvinceAtTile(state, faction.id, tid).ok) {
            const tile = state.campaignMap.tilesById[tid];
            wildernessTargets.push({ tileId: tid, terrain: tile?.terrain || 'PLAINS' });
        }
    }
    const foundingQuote = wildernessTargets.length > 0
        ? getProvinceFoundingQuote(state, faction.id, wildernessTargets[0].tileId)
        : getProvinceFoundingQuote(state, faction.id, null);
    const armyProdQueue = (state.armyProductionQueue || []).filter((o) => o && o.factionId === faction.id).length;

    return {
        activeTransportsByMode: activeByMode,
        operationalAirbases,
        canAirlift: operationalAirbases.length >= 2,
        damagedRailTileIds,
        activePioneers,
        wildernessFoundTargets: wildernessTargets,
        nextProvinceFoundCost: {
            money: foundingQuote.moneyCost,
            materials: foundingQuote.materialsCost,
            food: foundingQuote.foodCost,
            fuel: foundingQuote.fuelCost,
            population: foundingQuote.populationCost,
            affordable: foundingQuote.affordable,
            ...(foundingQuote.shortfallReason ? { shortfall: foundingQuote.shortfallReason } : {}),
        },
        armyProductionQueueCount: armyProdQueue,
    };
}

export function buildAiBoardContext(state, faction) {
    const theater = getFocusedTheaterTerritorySet(state);
    const orders = getActiveOrders(state, faction.id);
    const diplomacySummary = summarizeDiplomacy(state, faction.id, { verbose: true });
    const { atWarWith, alliedWith, relations, activeWarGoals } = diplomacySummary;
    const doctrineLevel = getFactionDoctrineLevel(faction);
    const seasonIndex = state.turn?.season ?? 0;
    const tacticalLogistics = buildTacticalLogisticsSummary(state, faction);
    const pixelSandbox = buildPixelSandboxAiBriefing(state, faction.id);
    return {
        faction: {
            id: faction.id,
            name: faction.name,
            ...(faction.isRebelFaction
                ? {
                    isRebelFaction: true,
                    parentFactionId: faction.parentFactionId ?? null,
                    rootOriginFactionId: faction.rootOriginFactionId ?? null,
                    inheritedAiEndpointFrom: faction.inheritedAiEndpointFrom ?? null,
                    rebellionType: faction.rebellionType ?? null,
                }
                : {}),
        },
        simulationTimeMs: state.simulationTimeMs ?? 0,
        map: {
            mode: state.pixelSandboxEnabled ? 'dynamic_pixel_sandbox' : (state.campaignMap ? 'campaign' : 'world'),
            scope: state.startView?.scope ?? 'WORLD',
            country: state.startView?.countryName ?? null,
        },
        ...(pixelSandbox ? { pixelSandbox } : {}),
        resources: buildResourceBudget(faction, orders.activeMissions.length + orders.activeOperations.length),
        economy: calculateFactionEconomyBreakdown(state, faction.id),
        ...(tacticalLogistics ? { logistics: tacticalLogistics } : {}),
        strategy: {
            doctrine: faction.doctrine ?? null,
            doctrineLevel,
            maxDoctrineLevel: 4,
            availableDoctrines: faction.doctrine ? [] : Object.keys(TECH_DOCTRINES),
            nextDoctrineCost: doctrineLevel < 4 && faction.doctrine ? resolveDoctrineNextLevelCost(faction) : null,
            recruitGeneralCost: resolveRecruitGeneralCost(faction),
            attackBonus: Number(faction.attack_bonus) || 0,
            warExhaustion: Math.round((Number(faction.warExhaustion) || 0) * 10) / 10,
            stability: Math.round((Number(faction.stability ?? 82)) * 10) / 10,
            unrest: Math.round((Number(faction.unrest ?? 0)) * 10) / 10,
            reputationPenalty: (Number(faction.reputation_penalty?.turns) || 0) > 0 ? faction.reputation_penalty : null,
            activeCrisis: state.activeCrisis ? {
                id: state.activeCrisis.id || state.activeCrisis.type,
                name: state.activeCrisis.name || getCrisisProfile(state.activeCrisis)?.name || state.activeCrisis.id || state.activeCrisis.type,
                turnsLeft: state.activeCrisis.turns_left ?? state.activeCrisis.duration ?? 0,
                effects: state.activeCrisis.effectsZh ?? getCrisisProfile(state.activeCrisis)?.effectsZh ?? [],
            } : null,
            coalitionTarget: state.coalitionTarget ?? null,
            season: SEASONS[seasonIndex]?.name ?? 'Spring',
        },
        generals: (faction.generals || []).map((g) => ({
            id: g.id,
            name: g.name,
            trait: g.trait,
            location: g.location,
        })),
        ...buildAiBoardTerritories(state, faction, theater),
        intelStatus: computeFactionIntelSuppression(state, faction.id),
        ...orders,
        diplomacy: {
            atWarWith,
            alliedWith: alliedWith ?? [],
            relations,
            activeWarGoals: activeWarGoals ?? [],
            pacts: state.diplomaticTies?.[faction.id] ?? {},
            incomingOffers: (state.diplomaticProposals ?? [])
                .filter((offer) => offer.to === faction.id)
                .map((offer) => ({ from_faction_id: offer.from, proposal_type: offer.type })),
            inboxCables: buildAiDiplomaticInbox(state, faction.id),
        },
        research: buildResearchContext(state, faction),
        previousDecisions: buildDecisionFeedback(state, faction),
    };
}
