/**
 * @file utils.js
 * @description 提供游戏核心的工具函数。
 * [v1.6] 初始化赛博网络和危机状态。
 */
import { BASE_ACTION_POINTS } from './constants.js';
import {
    getAllTerritories,
    getConnectedTerritories,
    getTerritoriesByCountry,
    getTerritoryDefinition,
} from './mapUtils.js';

export const START_LOCATION_SCOPE = Object.freeze({
    COUNTRY: 'COUNTRY',
    TERRITORY: 'TERRITORY',
});

export const START_LOCATION_SELECTION_MODE = Object.freeze({
    RANDOM: 'RANDOM',
    SPECIFIC: 'SPECIFIC',
});

export const DEFAULT_START_LOCATION_CONFIG = Object.freeze({
    startScope: START_LOCATION_SCOPE.COUNTRY,
    selectionMode: START_LOCATION_SELECTION_MODE.RANDOM,
    countryName: '',
    territoryId: '',
});

export function normalizeStartLocationConfig(config = {}) {
    const startScope = config.startScope === START_LOCATION_SCOPE.TERRITORY
        ? START_LOCATION_SCOPE.TERRITORY
        : START_LOCATION_SCOPE.COUNTRY;
    const selectionMode = config.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC
        ? START_LOCATION_SELECTION_MODE.SPECIFIC
        : START_LOCATION_SELECTION_MODE.RANDOM;

    return {
        ...DEFAULT_START_LOCATION_CONFIG,
        startScope,
        selectionMode,
        countryName: typeof config.countryName === 'string' ? config.countryName : '',
        territoryId: typeof config.territoryId === 'string' ? config.territoryId : '',
    };
}

export function createInitialGameState(factionsConfig, startLocationConfig = DEFAULT_START_LOCATION_CONFIG) {
    const normalizedStartLocationConfig = normalizeStartLocationConfig(startLocationConfig);
    const allTerritories = getAllTerritories();
    const connectedTerritories = getConnectedTerritories();

    const initialState = {
        gameStatus: 'running',
        turnSeed: Date.now(),
        activeFactionId: 'faction_1',
        factions: {},
        territories: {},
        log: [],
        diplomaticTies: {},
        diplomaticProposals: [],
        coalitionTarget: null,
        thoughtBubble: null,
        animationQueue: [],
        winner: null,
        startLocationConfig: normalizedStartLocationConfig,
        // [v1.6] 当前活动危机
        activeCrisis: null, // { type: 'THE_AWAKENING', duration: 5, data: {} }
        turn: {
            number: 1,
            factionId: 'faction_1',
            phase: 'planning',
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

    const factionColors = ["#e6194b", "#3cb44b", "#ffe119", "#4363d8", "#f58231", "#911eb4", "#46f0f0", "#f032e6"];

    factionsConfig.forEach((config, i) => {
        const factionId = `faction_${i + 1}`;
        initialState.factions[factionId] = {
            id: factionId,
            name: config.name,
            isHuman: config.isHuman,
            money: 1000,
            // [v1.6] 算力资源
            computing_power: 50, // 初始赠送少量
            totalArmy: { regulars: 0, militia: 0 },
            totalPopulation: 0,
            color: factionColors[i % factionColors.length],
            actionPoints: BASE_ACTION_POINTS,
            tax_rate: 'MEDIUM',
            scouted_territories: [],
            longTermGoal: "",
            shortTermObjective: "",
            avgSatisfaction: 75,
            reputation_penalty: { turns: 0, value: 0 },
            attack_bonus: 0.0,
            doctrine: null,
            techLevel: 0,
            generals: [],
        };
        initialState.diplomaticTies[factionId] = {};
    });

    const factionIds = Object.keys(initialState.factions);
    const playerFactionId = getPlayerStartFactionId(initialState.factions);
    const occupiedTerritoryIds = new Set();
    const playerStartingTerritoryIds = resolvePlayerStartingTerritoryIds(
        normalizedStartLocationConfig,
        allTerritories,
        connectedTerritories,
    );
    const playerCapitalId = chooseCapitalTerritoryId(playerStartingTerritoryIds);

    playerStartingTerritoryIds.forEach((territoryId) => {
        claimTerritoryForFaction(initialState.territories[territoryId], playerFactionId, {
            capital: territoryId === playerCapitalId,
        });
        occupiedTerritoryIds.add(territoryId);
    });

    const factionsNeedingRandomCapital = playerStartingTerritoryIds.length > 0
        ? factionIds.filter((factionId) => factionId !== playerFactionId)
        : factionIds;
    const availableConnectedTerritories = connectedTerritories.filter((territoryId) => !occupiedTerritoryIds.has(territoryId));
    const availableAllTerritories = allTerritories.filter((territoryId) => !occupiedTerritoryIds.has(territoryId));

    factionsNeedingRandomCapital.forEach(factionId => {
        const capitalId = takeRandomTerritory(availableConnectedTerritories)
            || takeRandomTerritory(availableAllTerritories);

        if (!capitalId) {
            return;
        }

        claimTerritoryForFaction(initialState.territories[capitalId], factionId, { capital: true });
        occupiedTerritoryIds.add(capitalId);
        removeTerritoryId(availableConnectedTerritories, capitalId);
        removeTerritoryId(availableAllTerritories, capitalId);
    });

    allTerritories
        .filter((territoryId) => !initialState.territories[territoryId]?.owner)
        .forEach(territoryId => {
        const neutralTerritory = initialState.territories[territoryId];
        neutralTerritory.owner = null;
        neutralTerritory.army.militia = Math.max(1200, Math.round(neutralTerritory.population * 0.004));
        neutralTerritory.satisfaction = 50;
    });

    Object.values(initialState.factions).forEach(faction => {
        Object.assign(faction, calculateFactionTotals(faction.id, initialState.territories));
    });

    initialState.log.unshift({ turn: 1, message: `模拟开始！当前季节：春季` });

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

    const baseTerritories = connectedTerritories.length > 0 ? connectedTerritories : allTerritories;
    const randomTerritoryId = pickRandom(baseTerritories) || pickRandom(allTerritories);

    return randomTerritoryId ? [randomTerritoryId] : [];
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
    territory.satisfaction = capital ? 80 : 68;
    territory.supply = capital ? 1000 : Math.max(300, territory.supply);

    if (capital) {
        territory.population = Math.round(territory.population * 1.35);
        territory.army.regulars = 25000;
        territory.factories = territory.server_node_level >= 2 ? 2 : 1;
        territory.civilian_factories = territory.server_node_level >= 1 ? 2 : 1;
        territory.is_capital = true;
        return;
    }

    territory.army.militia = Math.max(1800, Math.round(territory.population * 0.003));
    if (territory.server_node_level >= 2) {
        territory.factories = Math.max(territory.factories, 1);
    }
    if (territory.server_node_level >= 1) {
        territory.civilian_factories = Math.max(territory.civilian_factories, 1);
    }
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

export function calculateFactionTotals(factionId, territories) {
    let totalArmy = { regulars: 0, militia: 0 };
    let totalPopulation = 0;
    for (const territory of Object.values(territories)) {
        if (territory.owner === factionId) {
            totalArmy.regulars += territory.army.regulars;
            totalArmy.militia += territory.army.militia;
            totalPopulation += territory.population;
        }
    }
    return { totalArmy, totalPopulation };
}
