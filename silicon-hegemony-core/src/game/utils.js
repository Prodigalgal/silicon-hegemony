/**
 * @file utils.js
 * @description 提供游戏核心的工具函数。
 * [v1.6] 初始化赛博网络和危机状态。
 */
import { BASE_ACTION_POINTS, REALTIME_RESOURCE_TUNING, START_BALANCE } from './constants.js';
import { normalizeAiControlSwitches } from '../ai/policy/aiControlSwitches.js';
import {
    getAllTerritories,
    getAdjacentTerritories,
    getConnectedTerritories,
    getCountryNameForTerritory,
    getCountryViewCenter,
    getTerritoriesByCountry,
    getTerritoryDefinition,
} from './mapUtils.js';
import { buildInitialTotalWarSandboxState } from './totalWarSandboxInitialEntities.js';
import { createInitialFactionTechnologyState } from './technologySystem.js';
import { getTerritoryCatalog, setTerritoryCatalog } from './territoryCatalog.js';
import { buildProceduralCampaignGameState } from './campaignMap/campaignGameInitializer.js';
import { buildGeoCampaignMap } from './campaignMap/campaignMapGeoAdapter.js';
import { buildCampaignCatalogAdapter, DEFAULT_CAMPAIGN_REGION_COUNT } from './campaignMap/campaignMapGenerator.js';
import { buildCampaignTotalWarSandboxState } from './formations/campaignSandboxInitializer.js';
import { FORMATION_BRANCHES, getFormationProfile, isFormationEntity } from './formations/formationCatalog.js';
import { createInitialTacticalTiles, syncMacroStatesFromTacticalTiles } from './tactical/tacticalTileState.js';
import { ensureFormationTileAnchors } from './tactical/tacticalTilePathfinding.js';
import { createInitialSovereigntyField } from './sovereignty/sovereigntyField.js';
import {
    createInitialWorldSites,
    syncDerivedTerritoriesAndSitesFromSovereignty,
    syncSovereigntyFromWorldSites,
} from './sovereignty/worldSites.js';
import { createBattlefieldSessionId, ensureBattlefieldSimulation } from './battlefield/battlefieldRegistry.js';
import { countLivingPeople, synchronizeLivingPopulation } from './sandboxRations.js';
import { ERA_IDS, normalizeEraId } from './eraCatalog.js';
import { createInitialFactionEraState } from './eraProgressionSystem.js';

export const START_LOCATION_MODE = Object.freeze({
    PROCEDURAL_CAMPAIGN: 'PROCEDURAL_CAMPAIGN',
    WORLD_EARTH: 'WORLD_EARTH',
});

export const START_LOCATION_SCOPE = Object.freeze({
    COUNTRY: 'COUNTRY',
    TERRITORY: 'TERRITORY',
});

export const START_LOCATION_SELECTION_MODE = Object.freeze({
    RANDOM: 'RANDOM',
    SPECIFIC: 'SPECIFIC',
});

export const START_MAP_SCOPE = Object.freeze({
    WORLD: 'WORLD',
    COUNTRY: 'COUNTRY',
});

export const DEFAULT_START_LOCATION_CONFIG = Object.freeze({
    startMode: START_LOCATION_MODE.WORLD_EARTH,
    startScope: START_LOCATION_SCOPE.COUNTRY,
    selectionMode: START_LOCATION_SELECTION_MODE.RANDOM,
    mapScope: START_MAP_SCOPE.WORLD,
    mapCountryName: '',
    countryName: '',
    territoryId: '',
    mapSeed: '',
    regionCount: DEFAULT_CAMPAIGN_REGION_COUNT,
    archetype: 'continental',
    useStrategicBoard: false,
    frontierFounding: false,
    startingEra: ERA_IDS.MODERN,
});

function clampNumber(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function calculateCompressedPopulationForces(population, tuning) {
    const safePopulation = Math.max(0, Number(population) || 0);
    return clampNumber(
        Math.round(Math.sqrt(safePopulation) * tuning.multiplier),
        tuning.min,
        tuning.max,
    );
}

export function getStartMilitiaForPopulation(population, role = 'neutral') {
    const tuning = role === 'occupied'
        ? START_BALANCE.OCCUPIED_MILITIA
        : START_BALANCE.NEUTRAL_MILITIA;
    return calculateCompressedPopulationForces(population, tuning);
}

export function getStartRegularsForCapital(population, adjacentThreat = 0) {
    const baseRegulars = calculateCompressedPopulationForces(population, START_BALANCE.CAPITAL_REGULARS);
    const threatRegulars = Math.min(
        START_BALANCE.CAPITAL_REGULARS.threatCap,
        Math.round(Math.max(0, adjacentThreat) * START_BALANCE.CAPITAL_REGULARS.threatRatio),
    );
    return Math.max(baseRegulars, threatRegulars);
}

export function normalizeStartLocationConfig(config = {}) {
    const isProcedural = config.startMode === START_LOCATION_MODE.PROCEDURAL_CAMPAIGN
        || (config.startMode !== START_LOCATION_MODE.WORLD_EARTH && Boolean(config.mapSeed));
    const useStrategicBoard = isProcedural || Boolean(config.useStrategicBoard);
    const startScope = config.startScope === START_LOCATION_SCOPE.TERRITORY
        ? START_LOCATION_SCOPE.TERRITORY
        : START_LOCATION_SCOPE.COUNTRY;
    const selectionMode = config.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC
        ? START_LOCATION_SELECTION_MODE.SPECIFIC
        : START_LOCATION_SELECTION_MODE.RANDOM;
    const requestedMapScope = config.mapScope === START_MAP_SCOPE.COUNTRY
        ? START_MAP_SCOPE.COUNTRY
        : START_MAP_SCOPE.WORLD;
    const mapScope = startScope === START_LOCATION_SCOPE.COUNTRY
        ? START_MAP_SCOPE.WORLD
        : requestedMapScope;

    return {
        ...DEFAULT_START_LOCATION_CONFIG,
        startMode: isProcedural ? START_LOCATION_MODE.PROCEDURAL_CAMPAIGN : START_LOCATION_MODE.WORLD_EARTH,
        useStrategicBoard,
        startScope,
        selectionMode,
        mapScope,
        mapCountryName: mapScope === START_MAP_SCOPE.COUNTRY && typeof config.mapCountryName === 'string'
            ? config.mapCountryName
            : '',
        countryName: typeof config.countryName === 'string' ? config.countryName : '',
        territoryId: typeof config.territoryId === 'string' ? config.territoryId : '',
        mapSeed: typeof config.mapSeed === 'string' ? config.mapSeed : '',
        regionCount: Number(config.regionCount) || DEFAULT_CAMPAIGN_REGION_COUNT,
        archetype: typeof config.archetype === 'string' && config.archetype ? config.archetype : 'continental',
        frontierFounding: Boolean(config.frontierFounding),
        pixelSandbox: config.pixelSandbox !== false,
        startingEra: normalizeEraId(config.startingEra, ERA_IDS.MODERN),
    };
}

export function createInitialGameState(factionsConfig, startLocationConfig = DEFAULT_START_LOCATION_CONFIG, config = {}) {
    const normalizedStartLocationConfig = normalizeStartLocationConfig(startLocationConfig);
    if (normalizedStartLocationConfig.startMode === START_LOCATION_MODE.PROCEDURAL_CAMPAIGN) {
        return buildProceduralCampaignGameState(
            factionsConfig,
            normalizedStartLocationConfig,
            config,
            { claimTerritoryForFaction, calculateFactionTotals },
        );
    }
    const catalogAllTerritories = getAllTerritories();
    const catalogConnectedTerritories = getConnectedTerritories();
    let playerStartingTerritoryIds = resolvePlayerStartingTerritoryIds(
        normalizedStartLocationConfig,
        catalogAllTerritories,
        catalogConnectedTerritories,
    );
    let playerCapitalId = chooseCapitalTerritoryId(playerStartingTerritoryIds);
    const startView = resolveStartView(
        normalizedStartLocationConfig,
        playerStartingTerritoryIds,
        playerCapitalId,
    );
    const allTerritories = catalogAllTerritories;
    const mapDisplayTerritoryIds = resolveMapDisplayTerritoryIds(startView, catalogAllTerritories);
    const preferredCapitalTerritoryIds = resolvePreferredCapitalTerritoryIds(
        startView,
        mapDisplayTerritoryIds,
        allTerritories,
    );
    const allTerritorySet = new Set(allTerritories);
    const connectedTerritories = catalogConnectedTerritories.filter((territoryId) => allTerritorySet.has(territoryId));

    const initialState = {
        gameStatus: 'realtime_running',
        turnSeed: Date.now(),
        activeFactionId: null,
        simulationTimeMs: 0,
        simulationSpeed: 1,
        isPaused: false,
        // AI 三层开关：世界自演化 / 本地势力规划 / LLM 战略。缺省全开，保持既有行为。
        aiControls: normalizeAiControlSwitches(config?.aiControls),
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
        mapDisplayTerritoryIds,
        startLocationConfig: normalizedStartLocationConfig,
        startView,
        // [v1.6] 当前活动危机
        activeCrisis: null, // { type: 'THE_AWAKENING', duration: 5, data: {} }
        turn: {
            number: 1,
            factionId: null,
            phase: 'realtime',
            season: 0,
        },
    };

    initialState.territories = allTerritories.reduce((acc, id) => {
        const definition = getTerritoryDefinition(id);
        const terrainType = definition?.terrain || 'PLAINS';
        const nodeLevel = definition?.serverNodeLevel || 0;
        const basePopulation = definition?.basePopulation || 500000;
        const baseMoneyYield = definition?.moneyYield || 50;

        acc[id] = {
            id,
            name: definition?.name || id,
            owner: null,
            terrain: terrainType,
            latitude: definition?.latitude || 0,
            longitude: definition?.longitude || 0,
            server_node_level: nodeLevel,
            economicTier: definition?.economicTier ?? 1,
            population: basePopulation,
            army: { regulars: 0, militia: 0 },
            satisfaction: 70,
            money_yield: baseMoneyYield,
            factories: 0,
            civilian_factories: 0,
            fort_level: 0,
            propaganda_towers: 0,
            lobbying_fatigue: 0,
            is_capital: false,
            is_supplied: false,
            supply_line_connected: false,
            field_supply: 100,
            supply_source: 'none',
            sabotaged_turns: 0,
            lost_militia: 0,
            supply: 0,
            has_supply_shortage: false,
            supply_depots: 0,
            generalId: null,
            // [v1.6] 停电状态 (本回合有效)
            is_blackout: false,
        };
        return acc;
    }, {});

    const factionColors = ["#e11d48", "#2563eb", "#10b981", "#d97706", "#8b5cf6", "#06b6d4", "#ea580c", "#ec4899"];

    factionsConfig.forEach((config, i) => {
        const factionId = `faction_${i + 1}`;
        initialState.factions[factionId] = {
            id: factionId,
            name: config.name,
            isHuman: config.isHuman,
            money: REALTIME_RESOURCE_TUNING.initialMoney,
            // [v1.6] 算力资源
            computing_power: 50, // 初始赠送少量
            totalArmy: { regulars: 0, militia: 0 },
            totalPopulation: 0,
            color: factionColors[i % factionColors.length],
            actionPoints: BASE_ACTION_POINTS,
            actionPointCap: REALTIME_RESOURCE_TUNING.actionPointCap,
            operationSlots: REALTIME_RESOURCE_TUNING.initialOperationSlots,
            commandQueueCap: REALTIME_RESOURCE_TUNING.commandQueueCap,
            reservedMoney: 0,
            reservedComputingPower: 0,
            tax_rate: 'MEDIUM',
            scouted_territories: [],
            longTermGoal: "",
            shortTermObjective: "",
            avgSatisfaction: 75,
            reputation_penalty: { turns: 0, value: 0 },
            attack_bonus: 0.0,
            doctrine: null,
            doctrineLevel: 0,
            warExhaustion: 0,
            techLevel: 0,
            technology: createInitialFactionTechnologyState(),
            era: createInitialFactionEraState(normalizedStartLocationConfig.startingEra, 0),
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
    const playerFactionId = getPlayerStartFactionId(initialState.factions);
    const occupiedTerritoryIds = new Set();

    playerStartingTerritoryIds.forEach((territoryId) => {
        claimTerritoryForFaction(initialState.territories[territoryId], playerFactionId, {
            capital: territoryId === playerCapitalId,
        });
        occupiedTerritoryIds.add(territoryId);
    });

    const factionsNeedingRandomCapital = playerStartingTerritoryIds.length > 0
        ? factionIds.filter((factionId) => factionId !== playerFactionId)
        : factionIds;
    const preferredCapitalTerritorySet = new Set(preferredCapitalTerritoryIds);
    const availablePreferredConnectedTerritories = connectedTerritories
        .filter((territoryId) => preferredCapitalTerritorySet.has(territoryId) && !occupiedTerritoryIds.has(territoryId));
    const availablePreferredTerritories = allTerritories
        .filter((territoryId) => preferredCapitalTerritorySet.has(territoryId) && !occupiedTerritoryIds.has(territoryId));
    const availableConnectedTerritories = connectedTerritories.filter((territoryId) => !occupiedTerritoryIds.has(territoryId));
    const availableAllTerritories = allTerritories.filter((territoryId) => !occupiedTerritoryIds.has(territoryId));
    const shouldAssignAiFullCountries = normalizedStartLocationConfig.startScope === START_LOCATION_SCOPE.COUNTRY;

    factionsNeedingRandomCapital.forEach(factionId => {
        const seedTerritoryId = takeAiSeedTerritory(
            [
                availablePreferredConnectedTerritories,
                availablePreferredTerritories,
                availableConnectedTerritories,
                availableAllTerritories,
            ],
            allTerritories,
            occupiedTerritoryIds,
            shouldAssignAiFullCountries,
        );

        if (!seedTerritoryId) {
            return;
        }

        const startingTerritoryIds = resolveAiStartingTerritoryIds(
            seedTerritoryId,
            allTerritories,
            occupiedTerritoryIds,
            shouldAssignAiFullCountries,
        );
        const capitalId = chooseCapitalTerritoryId(startingTerritoryIds) || seedTerritoryId;

        startingTerritoryIds.forEach((territoryId) => {
            claimTerritoryForFaction(initialState.territories[territoryId], factionId, {
                capital: territoryId === capitalId,
            });
            occupiedTerritoryIds.add(territoryId);
            removeTerritoryId(availablePreferredConnectedTerritories, territoryId);
            removeTerritoryId(availablePreferredTerritories, territoryId);
            removeTerritoryId(availableConnectedTerritories, territoryId);
            removeTerritoryId(availableAllTerritories, territoryId);
        });
    });

    allTerritories
        .filter((territoryId) => !initialState.territories[territoryId]?.owner)
        .forEach(territoryId => {
        const neutralTerritory = initialState.territories[territoryId];
        neutralTerritory.owner = null;
        neutralTerritory.army.militia = getStartMilitiaForPopulation(neutralTerritory.population, 'neutral');
        neutralTerritory.satisfaction = 50;
    });

    reinforceCapitalRegularsByAdjacentThreat(initialState.territories);

    Object.values(initialState.factions).forEach(faction => {
        Object.assign(faction, calculateFactionTotals(faction.id, initialState.territories));
    });

    if (normalizedStartLocationConfig.useStrategicBoard) {
        const geoCampaignMap = buildGeoCampaignMap(getTerritoryCatalog(), {
            mapScope: startView.scope,
            territoryIds: startView.scope === START_MAP_SCOPE.COUNTRY ? mapDisplayTerritoryIds : null,
            countryName: startView.countryName || '',
        });
        if (geoCampaignMap) {
            initialState.campaignMap = geoCampaignMap;
            Object.values(geoCampaignMap.regionsById || {}).forEach((region) => {
                const t = initialState.territories[region.id];
                if (!t) return;
                if (region.name) t.name = region.name;
                if (region.enName) t.enName = region.enName;
                t.hubTier = region.hubTier ?? t.hubTier ?? 1;
                t.isCoast = Boolean(region.isCoast);
                t.hasRail = Boolean(region.hasRail);
                t.economicTier = region.economicTier ?? t.economicTier ?? 1;
            });
            const isCountryTheater = startView.scope === START_MAP_SCOPE.COUNTRY && mapDisplayTerritoryIds.length >= 4;
            if (isCountryTheater) {
                initialState.playableTerritoryIds = mapDisplayTerritoryIds;
            }
            setTerritoryCatalog(buildCampaignCatalogAdapter(geoCampaignMap));
            const pixelSandboxEnabled = normalizedStartLocationConfig.pixelSandbox !== false;
            initialState.totalWarSandbox = buildCampaignTotalWarSandboxState(
                initialState.territories,
                initialState.factions,
                {
                    territoryIds: isCountryTheater ? mapDisplayTerritoryIds : allTerritories,
                    adjacencyById: geoCampaignMap.adjacencyById,
                    pixelSandbox: pixelSandboxEnabled,
                },
            );
            if (geoCampaignMap.tilesById && Array.isArray(geoCampaignMap.tileIds) && geoCampaignMap.tileIds.length > 0) {
                initialState.tacticalTiles = createInitialTacticalTiles(geoCampaignMap, initialState.territories);
                ensureFormationTileAnchors(initialState);
                syncMacroStatesFromTacticalTiles(initialState, 0);
            }
            initialState.pixelSandboxEnabled = pixelSandboxEnabled;
            if (pixelSandboxEnabled) {
                initialState.sovereigntyField = createInitialSovereigntyField(
                    geoCampaignMap,
                    initialState.territories,
                    initialState.factions,
                    { organicStartDisks: false },
                );
                initialState.worldSites = createInitialWorldSites(
                    geoCampaignMap,
                    initialState.territories,
                    initialState.sovereigntyField,
                    { factions: initialState.factions, withAprons: true },
                );
                syncSovereigntyFromWorldSites(initialState);
                syncDerivedTerritoriesAndSitesFromSovereignty(initialState, 0);
                initialState.battlefieldSessionId = createBattlefieldSessionId(geoCampaignMap.seed || startView.countryName || 'earth');
                const bfSim = ensureBattlefieldSimulation(initialState);
                initialState.battlefieldSummary = bfSim ? bfSim.buildSummarySnapshot() : null;
                synchronizeLivingPopulation(initialState, bfSim);
            }
            Object.values(initialState.factions).forEach((faction) => {
                Object.assign(faction, calculateFactionTotals(faction.id, initialState.territories));
                if (pixelSandboxEnabled) faction.totalPopulation = countLivingPeople(initialState.battlefieldSummary?.factionTotals?.[faction.id]);
            });
        } else {
            initialState.totalWarSandbox = buildInitialTotalWarSandboxState(initialState.territories, initialState.factions);
        }
    } else {
        initialState.totalWarSandbox = buildInitialTotalWarSandboxState(initialState.territories, initialState.factions);
    }

    initialState.worldEvents.unshift({
        id: 'event_initial',
        timeMs: 0,
        day: 1,
        category: 'system',
        severity: 'info',
        factionIds: [],
        territoryIds: [],
        title: '模拟开始',
        summary: 'AI 看海实时沙盘已初始化。',
    });
    initialState.log.unshift({ turn: 1, message: `实时制模拟开始！当前阶段：AI 看海沙盘` });

    return initialState;
}

function getPlayerStartFactionId(factions) {
    const humanFaction = Object.values(factions).find((faction) => faction.isHuman);
    return humanFaction?.id || Object.keys(factions)[0];
}

function resolvePlayerStartingTerritoryIds(startLocationConfig, allTerritories, connectedTerritories) {
    if (startLocationConfig.startScope === START_LOCATION_SCOPE.TERRITORY) {
        return resolveTerritoryStart(startLocationConfig, allTerritories, connectedTerritories);
    }

    return resolveCountryStart(startLocationConfig, allTerritories, connectedTerritories);
}

function resolveStartView(startLocationConfig, playerStartingTerritoryIds, playerCapitalId) {
    if (startLocationConfig.mapScope !== START_MAP_SCOPE.COUNTRY) {
        return {
            scope: START_MAP_SCOPE.WORLD,
        };
    }

    const countryName = startLocationConfig.mapCountryName
        || getDominantCountryName(playerStartingTerritoryIds)
        || getCountryNameForTerritory(playerCapitalId);
    const countryCenter = getCountryViewCenter(countryName);

    if (!countryCenter) {
        return {
            scope: START_MAP_SCOPE.WORLD,
        };
    }

    return {
        scope: START_MAP_SCOPE.COUNTRY,
        countryName: countryCenter.countryName,
        latitude: countryCenter.latitude,
        longitude: countryCenter.longitude,
        territoryIds: countryCenter.territoryIds,
    };
}

function resolveMapDisplayTerritoryIds(startView, allTerritories) {
    if (startView?.scope === START_MAP_SCOPE.COUNTRY && Array.isArray(startView.territoryIds) && startView.territoryIds.length > 0) {
        const allTerritorySet = new Set(allTerritories);
        return startView.territoryIds.filter((territoryId) => allTerritorySet.has(territoryId));
    }

    return allTerritories;
}

function resolvePreferredCapitalTerritoryIds(startView, mapDisplayTerritoryIds, allTerritories) {
    if (startView?.scope !== START_MAP_SCOPE.COUNTRY) {
        return [];
    }

    if (!Array.isArray(mapDisplayTerritoryIds) || mapDisplayTerritoryIds.length === 0) {
        return [];
    }

    if (mapDisplayTerritoryIds.length >= allTerritories.length) {
        return [];
    }

    const allTerritorySet = new Set(allTerritories);
    return mapDisplayTerritoryIds.filter((territoryId) => allTerritorySet.has(territoryId));
}

function getDominantCountryName(territoryIds = []) {
    const countryCounts = new Map();

    territoryIds.forEach((territoryId) => {
        const countryName = getCountryNameForTerritory(territoryId);
        if (!countryName) {
            return;
        }

        countryCounts.set(countryName, (countryCounts.get(countryName) || 0) + 1);
    });

    return [...countryCounts.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0]?.[0] || '';
}

function resolveCountryStart(startLocationConfig, allTerritories, connectedTerritories) {
    if (
        startLocationConfig.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC
        && startLocationConfig.countryName
    ) {
        const specifiedTerritories = getTerritoriesByCountry(startLocationConfig.countryName);
        if (specifiedTerritories.length > 0) {
            return specifiedTerritories;
        }
    }

    const mapScopedTerritories = getMapScopedRandomStartTerritories(startLocationConfig, allTerritories);
    if (mapScopedTerritories.length > 0) {
        return mapScopedTerritories;
    }

    const baseTerritories = connectedTerritories.length > 0 ? connectedTerritories : allTerritories;
    const candidateCountries = [...new Set(
        baseTerritories
            .map((territoryId) => getTerritoryDefinition(territoryId)?.countryName)
            .filter(Boolean),
    )];
    const countryName = pickRandom(candidateCountries);

    if (!countryName) {
        return resolveTerritoryStart({
            ...startLocationConfig,
            startScope: START_LOCATION_SCOPE.TERRITORY,
            selectionMode: START_LOCATION_SELECTION_MODE.RANDOM,
        }, allTerritories, connectedTerritories);
    }

    return getTerritoriesByCountry(countryName);
}

function resolveTerritoryStart(startLocationConfig, allTerritories, connectedTerritories) {
    if (
        startLocationConfig.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC
        && allTerritories.includes(startLocationConfig.territoryId)
    ) {
        return [startLocationConfig.territoryId];
    }

    const mapScopedTerritories = getMapScopedRandomStartTerritories(startLocationConfig, allTerritories);
    if (mapScopedTerritories.length > 0) {
        const mapScopedTerritorySet = new Set(mapScopedTerritories);
        const mapScopedConnectedTerritories = connectedTerritories
            .filter((territoryId) => mapScopedTerritorySet.has(territoryId));
        const randomTerritoryId = pickRandom(mapScopedConnectedTerritories) || pickRandom(mapScopedTerritories);

        return randomTerritoryId ? [randomTerritoryId] : [];
    }

    const baseTerritories = connectedTerritories.length > 0 ? connectedTerritories : allTerritories;
    const randomTerritoryId = pickRandom(baseTerritories) || pickRandom(allTerritories);

    return randomTerritoryId ? [randomTerritoryId] : [];
}

function resolveAiStartingTerritoryIds(seedTerritoryId, allTerritories, occupiedTerritoryIds, shouldAssignFullCountry) {
    if (!seedTerritoryId || !shouldAssignFullCountry) {
        return seedTerritoryId ? [seedTerritoryId] : [];
    }

    const countryName = getCountryNameForTerritory(seedTerritoryId);
    if (!countryName) {
        return [seedTerritoryId];
    }

    const allTerritorySet = new Set(allTerritories);
    const availableCountryTerritories = getTerritoriesByCountry(countryName)
        .filter((territoryId) => allTerritorySet.has(territoryId) && !occupiedTerritoryIds.has(territoryId));

    return availableCountryTerritories.length > 0 ? availableCountryTerritories : [seedTerritoryId];
}

function takeAiSeedTerritory(territoryPools, allTerritories, occupiedTerritoryIds, shouldAssignFullCountry) {
    if (!shouldAssignFullCountry) {
        for (const territoryPool of territoryPools) {
            const territoryId = takeRandomTerritory(territoryPool);
            if (territoryId) {
                return territoryId;
            }
        }
        return null;
    }

    for (const territoryPool of territoryPools) {
        const capitalTerritoryId = takeRandomCountryCapitalTerritory(
            territoryPool,
            allTerritories,
            occupiedTerritoryIds,
        );
        if (capitalTerritoryId) {
            return capitalTerritoryId;
        }
    }

    return null;
}

function takeRandomCountryCapitalTerritory(territoryPool, allTerritories, occupiedTerritoryIds) {
    if (!Array.isArray(territoryPool) || territoryPool.length === 0) {
        return null;
    }

    const allTerritorySet = new Set(allTerritories);
    const candidateCountryNames = [...new Set(
        territoryPool
            .filter((territoryId) => allTerritorySet.has(territoryId) && !occupiedTerritoryIds.has(territoryId))
            .map((territoryId) => getCountryNameForTerritory(territoryId))
            .filter(Boolean),
    )];
    const countryCapitalTerritoryIds = candidateCountryNames
        .map((countryName) => chooseCapitalTerritoryId(
            getTerritoriesByCountry(countryName)
                .filter((territoryId) => allTerritorySet.has(territoryId) && !occupiedTerritoryIds.has(territoryId)),
        ))
        .filter(Boolean);

    return pickRandom(countryCapitalTerritoryIds);
}

function getMapScopedRandomStartTerritories(startLocationConfig, allTerritories) {
    if (
        startLocationConfig.mapScope !== START_MAP_SCOPE.COUNTRY
        || !startLocationConfig.mapCountryName
    ) {
        return [];
    }

    const allTerritorySet = new Set(allTerritories);
    return getTerritoriesByCountry(startLocationConfig.mapCountryName)
        .filter((territoryId) => allTerritorySet.has(territoryId));
}

function chooseCapitalTerritoryId(territoryIds) {
    return territoryIds
        .map((territoryId) => ({
            territoryId,
            score: getTerritoryStartScore(territoryId),
        }))
        .sort((left, right) => (
            right.score - left.score
            || left.territoryId.localeCompare(right.territoryId)
        ))[0]?.territoryId;
}

function getTerritoryStartScore(territoryId) {
    const definition = getTerritoryDefinition(territoryId) || {};
    return (
        (definition.serverNodeLevel || 0) * 100000000
        + (definition.moneyYield || 0) * 100000
        + (definition.basePopulation || 0)
    );
}

function claimTerritoryForFaction(territory, factionId, { capital = false } = {}) {
    if (!territory || !factionId) {
        return;
    }

    territory.owner = factionId;
    territory.is_supplied = true;
    territory.supply_line_connected = true;
    territory.field_supply = 100;
    territory.supply_source = 'land';
    territory.satisfaction = capital ? 80 : 68;
    territory.supply = capital ? 1000 : Math.max(300, territory.supply);

    if (capital) {
        territory.population = Math.round(territory.population * 1.35);
        territory.army.regulars = getStartRegularsForCapital(territory.population);
        territory.factories = territory.server_node_level >= 2 ? 2 : 1;
        territory.civilian_factories = territory.server_node_level >= 1 ? 2 : 1;
        territory.is_capital = true;
        return;
    }

    territory.army.militia = getStartMilitiaForPopulation(territory.population, 'occupied');
    if (territory.server_node_level >= 2) {
        territory.factories = Math.max(territory.factories, 1);
    }
    if (territory.server_node_level >= 1) {
        territory.civilian_factories = Math.max(territory.civilian_factories, 1);
    }
}

function reinforceCapitalRegularsByAdjacentThreat(territories) {
    Object.values(territories)
        .filter((territory) => territory?.is_capital && territory.owner)
        .forEach((capital) => {
            const maxAdjacentNeutralMilitia = getAdjacentTerritories(capital.id)
                .map((territoryId) => territories[territoryId])
                .filter((territory) => territory && !territory.owner)
                .reduce((maxMilitia, territory) => Math.max(maxMilitia, territory.army?.militia || 0), 0);
            capital.army.regulars = Math.max(
                capital.army.regulars || 0,
                getStartRegularsForCapital(capital.population, maxAdjacentNeutralMilitia),
            );
        });
}

function takeRandomTerritory(territoryIds) {
    if (territoryIds.length === 0) {
        return null;
    }

    const randomIndex = Math.floor(Math.random() * territoryIds.length);
    const [territoryId] = territoryIds.splice(randomIndex, 1);
    return territoryId;
}

function removeTerritoryId(territoryIds, territoryId) {
    const index = territoryIds.indexOf(territoryId);
    if (index >= 0) {
        territoryIds.splice(index, 1);
    }
}

function pickRandom(items) {
    if (!items || items.length === 0) {
        return null;
    }

    return items[Math.floor(Math.random() * items.length)];
}

export function calculateFactionTotals(factionId, territories, totalWarSandbox = null) {
    let totalArmy = { regulars: 0, militia: 0 };
    let totalPopulation = 0;
    let controlledTerritoryCount = 0;
    let weightedSatisfaction = 0;
    let satisfactionCount = 0;
    for (const territory of Object.values(territories || {})) {
        if (territory.owner === factionId) {
            controlledTerritoryCount += 1;
            const pop = Number(territory.population) || 0;
            const sat = Number.isFinite(Number(territory.satisfaction)) ? Number(territory.satisfaction) : 70;
            weightedSatisfaction += sat * Math.max(1, pop);
            satisfactionCount += Math.max(1, pop);
            totalArmy.regulars += territory.army?.regulars || 0;
            totalArmy.militia += territory.army?.militia || 0;
            totalPopulation += pop;
        }
    }
    if (totalWarSandbox?.entities?.byFactionId?.[factionId] && totalWarSandbox?.entities?.byId) {
        let liveRegulars = 0;
        let liveMilitia = 0;
        let hasFormations = false;
        for (const entityId of totalWarSandbox.entities.byFactionId[factionId]) {
            const entity = totalWarSandbox.entities.byId[entityId];
            if (!isFormationEntity(entity)) continue;
            hasFormations = true;
            const profile = getFormationProfile(entity.metadata?.formationBranch || entity.type);
            const ratio = entity.maxHp > 0 ? Math.max(0, Math.min(1, (entity.hp ?? entity.maxHp) / entity.maxHp)) : 1;
            const baseCount = Number(entity.metadata?.representedCount) || profile.baseStrength;
            const liveStrength = Math.round(baseCount * ratio);
            if (entity.metadata?.formationBranch === FORMATION_BRANCHES.GARRISON_BRIGADE) {
                liveMilitia += liveStrength;
            } else {
                liveRegulars += liveStrength;
            }
        }
        if (hasFormations) {
            totalArmy = { regulars: liveRegulars, militia: liveMilitia };
        }
    }
    const avgSatisfaction = controlledTerritoryCount > 0 && satisfactionCount > 0
        ? Math.round(weightedSatisfaction / satisfactionCount)
        : 70;
    return { totalArmy, totalPopulation, controlledTerritoryCount, avgSatisfaction };
}

/**
 * 单遍聚合全部势力的领土人口/满意度/军力总计（O(T + E) 替代 O(F * T)）。
 */
export function calculateAllFactionTotals(factionIds, territories, totalWarSandbox = null) {
    const accById = {};
    for (let i = 0; i < factionIds.length; i += 1) {
        accById[factionIds[i]] = {
            reg: 0,
            mil: 0,
            pop: 0,
            cnt: 0,
            wSat: 0,
            satW: 0,
        };
    }
    if (territories) {
        for (const tid in territories) {
            if (!Object.hasOwn(territories, tid)) continue;
            const t = territories[tid];
            if (!t || !t.owner) continue;
            const bag = accById[t.owner];
            if (!bag) continue;
            bag.cnt += 1;
            const pop = Number(t.population) || 0;
            const sat = Number.isFinite(Number(t.satisfaction)) ? Number(t.satisfaction) : 70;
            const w = pop > 1 ? pop : 1;
            bag.wSat += sat * w;
            bag.satW += w;
            bag.reg += t.army?.regulars || 0;
            bag.mil += t.army?.militia || 0;
            bag.pop += pop;
        }
    }
    const entByFac = totalWarSandbox?.entities?.byFactionId;
    const entById = totalWarSandbox?.entities?.byId;
    const out = {};
    for (let i = 0; i < factionIds.length; i += 1) {
        const fid = factionIds[i];
        const bag = accById[fid];
        let totalArmy = { regulars: bag.reg, militia: bag.mil };
        const fEnts = entByFac && entById ? entByFac[fid] : null;
        if (fEnts && fEnts.length > 0) {
            let liveRegulars = 0;
            let liveMilitia = 0;
            let hasFormations = false;
            for (let ei = 0; ei < fEnts.length; ei += 1) {
                const entity = entById[fEnts[ei]];
                if (!isFormationEntity(entity)) continue;
                hasFormations = true;
                const profile = getFormationProfile(entity.metadata?.formationBranch || entity.type);
                const ratio = entity.maxHp > 0 ? Math.max(0, Math.min(1, (entity.hp ?? entity.maxHp) / entity.maxHp)) : 1;
                const baseCount = Number(entity.metadata?.representedCount) || profile.baseStrength;
                const liveStrength = Math.round(baseCount * ratio);
                if (entity.metadata?.formationBranch === FORMATION_BRANCHES.GARRISON_BRIGADE) {
                    liveMilitia += liveStrength;
                } else {
                    liveRegulars += liveStrength;
                }
            }
            if (hasFormations) {
                totalArmy = { regulars: liveRegulars, militia: liveMilitia };
            }
        }
        const avgSatisfaction = bag.cnt > 0 && bag.satW > 0
            ? Math.round(bag.wSat / bag.satW)
            : 70;
        out[fid] = {
            totalArmy,
            totalPopulation: bag.pop,
            controlledTerritoryCount: bag.cnt,
            avgSatisfaction,
        };
    }
    return out;
}
