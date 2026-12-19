/**
 * @file campaignGameInitializer.js
 * @description 基于程序生成随机种子素板地图初始化完整战局（保持经济/补给/防空/外交/AI 内核）。
 */

import { BASE_ACTION_POINTS, REALTIME_RESOURCE_TUNING } from '../constants.js';
import { normalizeAiControlSwitches } from '../../ai/policy/aiControlSwitches.js';
import { setTerritoryCatalog } from '../territoryCatalog.js';
import { createInitialFactionTechnologyState } from '../technologySystem.js';
import {
    allocateCampaignFactionStarts,
    buildCampaignCatalogAdapter,
    DEFAULT_CAMPAIGN_REGION_COUNT,
    generateCampaignMap,
} from './campaignMapGenerator.js';
import { generateRandomSeedCode } from './campaignMapPrng.js';
import { CAMPAIGN_MAP_ARCHETYPES } from './campaignMapFeatures.js';
import { buildCampaignTotalWarSandboxState } from '../formations/campaignSandboxInitializer.js';
import { createInitialTacticalTiles, syncMacroStatesFromTacticalTiles } from '../tactical/tacticalTileState.js';
import { ensureFormationTileAnchors } from '../tactical/tacticalTilePathfinding.js';
import { createInitialSovereigntyField } from '../sovereignty/sovereigntyField.js';
import {
    createInitialWorldSites,
    syncDerivedTerritoriesAndSitesFromSovereignty,
    syncSovereigntyFromWorldSites,
} from '../sovereignty/worldSites.js';
import { enableStrategicCommand } from '../battlefield/autonomy/strategicCommandPolicy.js';
import { createBattlefieldSessionId, ensureBattlefieldSimulation } from '../battlefield/battlefieldRegistry.js';
import { ERA_IDS, isSiteKindUnlockedForEra, normalizeEraId, resolveEraIndex } from '../eraCatalog.js';
import { createInitialFactionEraState } from '../eraProgressionSystem.js';
import { WORLD_SITE_KINDS } from '../sovereignty/worldSiteCatalog.js';
import { countLivingPeople, synchronizeLivingPopulation } from '../sandboxRations.js';

const FACTION_COLORS = ['#c8232c', '#1f5fa8', '#15803d', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4f46e5'];

export function buildProceduralCampaignGameState(
    factionsConfig = [],
    startLocationConfig = {},
    config = {},
    helpers = {},
) {
    const seed = startLocationConfig.mapSeed || generateRandomSeedCode();
    const regionCount = Number(startLocationConfig.regionCount) || DEFAULT_CAMPAIGN_REGION_COUNT;
    const archetype = startLocationConfig.archetype || CAMPAIGN_MAP_ARCHETYPES.CONTINENTAL;
    const campaignMap = generateCampaignMap({ seed, regionCount, archetype });
    const catalog = buildCampaignCatalogAdapter(campaignMap);
    setTerritoryCatalog(catalog);

    const allTerritories = catalog.allTerritoryIds;
    const initialState = {
        gameStatus: 'realtime_running',
        turnSeed: Date.now(),
        activeFactionId: null,
        simulationTimeMs: 0,
        simulationSpeed: 1,
        isPaused: false,
        aiControls: normalizeAiControlSwitches(config?.aiControls),
        campaignMap,
        factions: {},
        territories: {},
        log: [],
        diplomaticTies: {},
        diplomaticProposals: [],
        coalitionTarget: null,
        thoughtBubble: null,
        animationQueue: [],
        worldEvents: [],
        operations: {},
        totalWarSandbox: null,
        jobs: {},
        aiStates: {},
        aiMemories: {},
        deferredCandidates: {},
        rejectedProposals: {},
        realtime: {
            lastActionPointTickMs: 0,
            lastEconomyTickMs: 0,
            lastResearchTickMs: 0,
            lastSupplyTickMs: 0,
            lastFormationApTickMs: 0,
            nextOperationId: 1,
            nextJobId: 1,
            nextEventId: 1,
            maxConcurrentAiThinking: null,
        },
        winner: null,
        playableTerritoryIds: allTerritories,
        mapDisplayTerritoryIds: allTerritories,
        startLocationConfig: {
            ...startLocationConfig,
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: campaignMap.seed,
            regionCount: campaignMap.regionCount,
            archetype: campaignMap.archetype,
        },
        startView: {
            scope: 'CAMPAIGN',
            seed: campaignMap.seed,
            archetype: campaignMap.archetype,
        },
        activeCrisis: null,
        turn: {
            number: 1,
            factionId: null,
            phase: 'realtime',
            season: 0,
        },
    };

    allTerritories.forEach((id) => {
        const region = campaignMap.regionsById[id];
        initialState.territories[id] = {
            id,
            name: region.name,
            enName: region.enName,
            sectorCode: region.sectorCode,
            owner: null,
            terrain: region.terrain,
            latitude: region.latitude,
            longitude: region.longitude,
            planeX: region.planeX,
            planeY: region.planeY,
            hubTier: region.hubTier,
            isCoast: region.isCoast,
            hasRail: region.hasRail,
            server_node_level: region.serverNodeLevel,
            population: region.basePopulation,
            army: { regulars: 0, militia: 0 },
            satisfaction: 72,
            money_yield: region.moneyYield,
            factories: 0,
            civilian_factories: 0,
            fort_level: 0,
            propaganda_towers: 0,
            lobbying_fatigue: 0,
            is_capital: false,
            is_supplied: false,
            sabotaged_turns: 0,
            lost_militia: 0,
            supply: 0,
            has_supply_shortage: false,
            supply_depots: 0,
            generalId: null,
            is_blackout: false,
        };
    });

    const startingEra = normalizeEraId(startLocationConfig.startingEra, ERA_IDS.MODERN);
    const startingEraIndex = resolveEraIndex(startingEra, 3);
    factionsConfig.forEach((cfg, i) => {
        const factionId = `faction_${i + 1}`;
        initialState.factions[factionId] = {
            id: factionId,
            name: cfg.name,
            isHuman: cfg.isHuman,
            money: REALTIME_RESOURCE_TUNING.initialMoney,
            computing_power: startingEraIndex >= 3 ? 50 : (startingEraIndex >= 2 ? 15 : 0),
            totalArmy: { regulars: 0, militia: 0 },
            totalPopulation: 0,
            color: FACTION_COLORS[i % FACTION_COLORS.length],
            actionPoints: BASE_ACTION_POINTS,
            actionPointCap: REALTIME_RESOURCE_TUNING.actionPointCap,
            operationSlots: REALTIME_RESOURCE_TUNING.initialOperationSlots,
            commandQueueCap: REALTIME_RESOURCE_TUNING.commandQueueCap,
            reservedMoney: 0,
            reservedComputingPower: 0,
            tax_rate: 'MEDIUM',
            scouted_territories: [],
            longTermGoal: '',
            shortTermObjective: '',
            avgSatisfaction: 75,
            reputation_penalty: { turns: 0, value: 0 },
            attack_bonus: 0.0,
            doctrine: null,
            techLevel: 0,
            technology: createInitialFactionTechnologyState(),
            era: createInitialFactionEraState(startingEra, 0),
            generals: [],
        };
        initialState.aiStates[factionId] = {
            factionId,
            status: 'idle',
            cooldownUntilMs: 1500 + i * 1200,
            activeOperationIds: [],
            queuedOperationIds: [],
            lastThinkAtMs: null,
            startedThinkingAtMs: null,
            lastDecisionSummary: '',
            lastError: null,
        };
        initialState.aiMemories[factionId] = {
            longTermGoal: '',
            shortTermObjective: '',
            notes: [],
            updatedAtMs: 0,
        };
        initialState.deferredCandidates[factionId] = [];
        initialState.rejectedProposals[factionId] = [];
        initialState.diplomaticTies[factionId] = {};
    });

    const factionIds = Object.keys(initialState.factions);
    const frontierFounding = Boolean(startLocationConfig.frontierFounding);
    const regionsPerFaction = frontierFounding
        ? 1
        : Math.max(2, Math.min(5, Math.floor((campaignMap.regionCount * 0.45) / Math.max(1, factionIds.length))));
    const starts = allocateCampaignFactionStarts(campaignMap, factionIds, { regionsPerFaction });

    factionIds.forEach((factionId) => {
        const plan = starts[factionId];
        if (!plan) return;
        plan.territoryIds.forEach((territoryId) => {
            const territory = initialState.territories[territoryId];
            if (!territory) return;
            const isCapital = territoryId === plan.capitalId;
            if (typeof helpers.claimTerritoryForFaction === 'function') {
                helpers.claimTerritoryForFaction(territory, factionId, { capital: isCapital });
            } else {
                territory.owner = factionId;
                territory.is_capital = isCapital;
                territory.supply = isCapital ? 1000 : 400;
            }
            territory.founded = true;
            territory.isWilderness = false;
            if (isCapital) {
                if (isSiteKindUnlockedForEra(WORLD_SITE_KINDS.SUPPLY_DEPOT, startingEraIndex)) {
                    territory.supply_depots = Math.max(1, territory.supply_depots || 0);
                } else {
                    territory.supply_depots = 0;
                    territory.factories = 0;
                    territory.civilian_factories = 0;
                    territory.server_node_level = 0;
                    territory.airbases = 0;
                }
                territory.fort_level = Math.max(1, territory.fort_level || 0);
            }
        });
    });

    // 文明开拓模式：开局仅存在各势力的 1 座核心首都行省，其余广袤陆地均为纯天然荒野微地块，待工兵开拓队建立新行省并自动抓取周边微地块
    if (frontierFounding) {
        Object.values(initialState.territories).forEach((territory) => {
            if (!territory || territory.owner) return;
            territory.isWilderness = true;
            territory.founded = false;
            territory.population = 0;
            territory.money_yield = 0;
            territory.factories = 0;
            territory.civilian_factories = 0;
            territory.fort_level = 0;
            territory.supply_depots = 0;
            territory.server_node_level = 0;
        });
    }

    Object.values(initialState.factions).forEach((faction) => {
        if (typeof helpers.calculateFactionTotals === 'function') {
            Object.assign(faction, helpers.calculateFactionTotals(faction.id, initialState.territories));
        }
    });

    const pixelSandboxEnabled = startLocationConfig.pixelSandbox !== false;
    initialState.totalWarSandbox = buildCampaignTotalWarSandboxState(initialState.territories, initialState.factions, {
        pixelSandbox: pixelSandboxEnabled,
    });
    initialState.tacticalTiles = createInitialTacticalTiles(
        initialState.campaignMap,
        initialState.territories,
    );
    ensureFormationTileAnchors(initialState);
    syncMacroStatesFromTacticalTiles(initialState, 0);

    // 动态像素沙盒（WorldBox 风格连续自然地貌 + 构造山脉障碍 + 20 Hz 自由像素军团 + 有机动态战线）默认作为主模式启用
    initialState.pixelSandboxEnabled = pixelSandboxEnabled;
    enableStrategicCommand(initialState);
    if (pixelSandboxEnabled) {
        initialState.sovereigntyField = createInitialSovereigntyField(
            initialState.campaignMap,
            initialState.territories,
            initialState.factions,
            { organicStartDisks: true },
        );
        initialState.worldSites = createInitialWorldSites(
            initialState.campaignMap,
            initialState.territories,
            initialState.sovereigntyField,
            { factions: initialState.factions, withAprons: true },
        );
        // 像素沙盒模式下：领土完全由所有已完工永久建筑有机投影生成（开局即与建筑半径严格一致，并同步区块归属）
        syncSovereigntyFromWorldSites(initialState);
        syncDerivedTerritoriesAndSitesFromSovereignty(initialState, 0);
        initialState.battlefieldSessionId = createBattlefieldSessionId(campaignMap.seed);
        const bfSim = ensureBattlefieldSimulation(initialState);
        initialState.battlefieldSummary = bfSim ? bfSim.buildSummarySnapshot() : null;
        synchronizeLivingPopulation(initialState, bfSim);
    }

    Object.values(initialState.factions).forEach((faction) => {
        if (typeof helpers.calculateFactionTotals === 'function') {
            Object.assign(faction, helpers.calculateFactionTotals(faction.id, initialState.territories));
        }
        if (pixelSandboxEnabled) faction.totalPopulation = countLivingPeople(initialState.battlefieldSummary?.factionTotals?.[faction.id]);
    });

    initialState.worldEvents.unshift({
        id: 'event_initial',
        timeMs: 0,
        day: 1,
        category: 'system',
        severity: 'info',
        factionIds: [],
        territoryIds: [],
        title: '战区推演开幕',
        summary: `随机战役素板地图（种子 ${campaignMap.seed} · ${campaignMap.regionCount} 战区）已部署就绪。`,
    });
    initialState.log.unshift({ turn: 1, message: `战役沙盘初始化完成 [种子 ${campaignMap.seed} / ${campaignMap.regionCount} 战区]` });

    return initialState;
}
