import { MISSION_STATUSES } from '../game/totalWarSandboxSchema.js';

const playerActionPanelCache = {
    factionsSignature: null,
    factions: null,
    territoriesSignature: null,
    territories: null,
    territoryGroupsSignature: null,
    territoryGroups: null,
    otherFactionsSignature: null,
    otherFactions: null,
    operationCountsSignature: null,
    operationCounts: null,
    feedbackSignature: null,
    feedback: null,
    viewModelSignature: null,
    viewModel: null,
};

export function selectPlayerActionPanelViewModel(state) {
    const game = state.game?.game ?? null;

    if (!game) {
        return {
            activeFaction: null,
            activeFactionId: null,
            enemyTerritories: [],
            factions: {},
            gameAvailable: false,
            otherFactions: [],
            playerActionDraft: state.game?.view?.playerActionDraft ?? null,
            playerOperationFeedback: null,
            playerTerritories: [],
            queuedCount: 0,
            runningCount: 0,
            selectedTerritoryId: state.game?.view?.selectedTerritory ?? null,
            signature: 'empty',
            territories: {},
            turnNumber: 1,
        };
    }

    const factionsSignature = buildFactionInputSignature(game.factions);
    const factions = readCachedFactions(factionsSignature, game.factions);
    const isOnline = Boolean(state.room?.isOnline);
    const onlineFactionId = state.room?.myFactionId ?? null;
    const activeFaction = isOnline
        ? (onlineFactionId && factions[onlineFactionId]?.isHuman ? factions[onlineFactionId] : null)
        : (Object.values(factions).find((faction) => faction.isHuman) ?? null);
    const activeFactionId = activeFaction?.id ?? null;
    const territoriesSignature = buildScopedTerritoryInputSignature(game.territories, game.mapDisplayTerritoryIds);
    const territories = readCachedTerritories(
        territoriesSignature,
        game.territories,
        game.mapDisplayTerritoryIds,
    );
    const territoryGroups = readCachedTerritoryGroups(activeFactionId, territories);
    const { enemyTerritories, playerTerritories } = territoryGroups;
    const otherFactions = readCachedOtherFactions(activeFactionId, factions);
    const operationCounts = readCachedOperationCounts(
        game.operations,
        activeFactionId,
        game.totalWarSandbox?.missions,
    );
    const { runningCount, queuedCount } = operationCounts;
    const selectedTerritoryId = state.game?.view?.selectedTerritory ?? null;
    const playerActionDraft = state.game?.view?.playerActionDraft ?? null;
    const playerOperationFeedback = readCachedPlayerFeedback(game.playerOperationFeedback);
    const turnNumber = game.turn?.number ?? game.turn ?? 1;
    const signature = buildPlayerActionPanelSignature({
        activeFaction,
        enemyTerritories,
        factions,
        otherFactions,
        playerActionDraft,
        playerOperationFeedback,
        playerTerritories,
        queuedCount,
        runningCount,
        selectedTerritoryId,
        territories,
        turnNumber,
    });

    if (playerActionPanelCache.viewModelSignature === signature && playerActionPanelCache.viewModel) {
        return playerActionPanelCache.viewModel;
    }

    const viewModel = {
        activeFaction,
        activeFactionId,
        enemyTerritories,
        factions,
        gameAvailable: true,
        otherFactions,
        playerActionDraft,
        playerOperationFeedback,
        playerTerritories,
        queuedCount,
        runningCount,
        selectedTerritoryId,
        signature,
        territories,
        turnNumber,
    };

    playerActionPanelCache.viewModelSignature = signature;
    playerActionPanelCache.viewModel = viewModel;

    return viewModel;
}

export function arePlayerActionPanelViewModelsEqual(left, right) {
    return left?.signature === right?.signature;
}

function buildFactionSnapshots(factions = {}) {
    return Object.fromEntries(
        Object.entries(factions || {}).map(([factionId, faction]) => [
            factionId,
            {
                actionPoints: faction?.actionPoints ?? 0,
                attack_bonus: faction?.attack_bonus ?? 0,
                color: faction?.color,
                commandQueueCap: faction?.commandQueueCap ?? 4,
                computing_power: faction?.computing_power ?? 0,
                doctrine: faction?.doctrine ?? null,
                generals: buildGeneralSnapshots(faction?.generals),
                id: faction?.id || factionId,
                isHuman: Boolean(faction?.isHuman),
                money: faction?.money ?? 0,
                name: faction?.name || factionId,
                reservedComputingPower: faction?.reservedComputingPower ?? 0,
                reservedMoney: faction?.reservedMoney ?? 0,
                technology: buildTechnologySnapshot(faction?.technology),
                techLevel: faction?.techLevel ?? 0,
            },
        ]),
    );
}

function buildTechnologySnapshot(technology = {}) {
    return {
        completed: Array.isArray(technology?.completed) ? [...technology.completed] : [],
        researching: technology?.researching ? { ...technology.researching } : null,
        progressByTechnologyId: { ...(technology?.progressByTechnologyId ?? {}) },
        unlocked: Array.isArray(technology?.unlocked) ? [...technology.unlocked] : [],
        modifiers: { ...(technology?.modifiers ?? {}) },
    };
}

function readCachedFactions(signature, factions = {}) {
    if (playerActionPanelCache.factionsSignature === signature && playerActionPanelCache.factions) {
        return playerActionPanelCache.factions;
    }

    const snapshots = buildFactionSnapshots(factions);
    playerActionPanelCache.factionsSignature = signature;
    playerActionPanelCache.factions = snapshots;
    return snapshots;
}

function buildGeneralSnapshots(generals = []) {
    return (Array.isArray(generals) ? generals : []).map((general) => ({
        id: general.id,
        location: general.location,
        name: general.name,
    }));
}

function buildScopedTerritorySnapshots(territories = {}, mapDisplayTerritoryIds = []) {
    const scopedIds = getScopedTerritoryIds(territories, mapDisplayTerritoryIds);

    return Object.fromEntries(
        scopedIds
            .map((territoryId) => territories?.[territoryId])
            .filter(Boolean)
            .map((territory) => [
                territory.id,
                {
                    airbase_level: territory.airbase_level ?? 0,
                    airbases: territory.airbases ?? 0,
                    air_defense_level: territory.air_defense_level ?? 0,
                    army: {
                        militia: territory.army?.militia ?? 0,
                        regulars: territory.army?.regulars ?? 0,
                    },
                    facilities: territory.facilities ? { ...territory.facilities } : undefined,
                    generalId: territory.generalId ?? null,
                    hasRail: Boolean(territory.hasRail),
                    id: territory.id,
                    isCoast: Boolean(territory.isCoast),
                    is_blackout: Boolean(territory.is_blackout),
                    name: territory.name ?? territory.id,
                    naval_base_level: territory.naval_base_level ?? 0,
                    naval_bases: territory.naval_bases ?? 0,
                    owner: territory.owner ?? null,
                    supply: territory.supply ?? 0,
                },
            ]),
    );
}

function readCachedTerritories(signature, territories = {}, mapDisplayTerritoryIds = []) {
    if (playerActionPanelCache.territoriesSignature === signature && playerActionPanelCache.territories) {
        return playerActionPanelCache.territories;
    }

    const snapshots = buildScopedTerritorySnapshots(territories, mapDisplayTerritoryIds);
    playerActionPanelCache.territoriesSignature = signature;
    playerActionPanelCache.territories = snapshots;
    return snapshots;
}

function readCachedTerritoryGroups(activeFactionId, territories = {}) {
    const signature = `${activeFactionId || ''}||${buildTerritorySignature(territories)}`;
    if (
        playerActionPanelCache.territoryGroupsSignature === signature
        && playerActionPanelCache.territoryGroups
    ) {
        return playerActionPanelCache.territoryGroups;
    }

    const territoryList = Object.values(territories);
    const territoryGroups = {
        playerTerritories: activeFactionId
            ? territoryList.filter((territory) => territory.owner === activeFactionId)
            : [],
        enemyTerritories: activeFactionId
            ? territoryList.filter((territory) => territory.owner && territory.owner !== activeFactionId)
            : [],
    };

    playerActionPanelCache.territoryGroupsSignature = signature;
    playerActionPanelCache.territoryGroups = territoryGroups;
    return territoryGroups;
}

function readCachedOtherFactions(activeFactionId, factions = {}) {
    const signature = `${activeFactionId || ''}||${buildFactionOptionSignature(factions)}`;
    if (
        playerActionPanelCache.otherFactionsSignature === signature
        && playerActionPanelCache.otherFactions
    ) {
        return playerActionPanelCache.otherFactions;
    }

    const otherFactions = Object.values(factions).filter((faction) => faction.id !== activeFactionId);
    playerActionPanelCache.otherFactionsSignature = signature;
    playerActionPanelCache.otherFactions = otherFactions;
    return otherFactions;
}

function readCachedOperationCounts(operations = {}, activeFactionId, missions = {}) {
    const signature = `${buildOperationCountsInputSignature(operations, activeFactionId)}||${buildMissionCountsInputSignature(missions, activeFactionId)}`;
    if (
        playerActionPanelCache.operationCountsSignature === signature
        && playerActionPanelCache.operationCounts
    ) {
        return playerActionPanelCache.operationCounts;
    }

    const operationCounts = countFactionOperations(operations, activeFactionId);
    const missionCounts = countFactionMissions(missions, activeFactionId);
    const combinedCounts = {
        queuedCount: operationCounts.queuedCount + missionCounts.queuedCount,
        runningCount: operationCounts.runningCount + missionCounts.runningCount,
    };
    playerActionPanelCache.operationCountsSignature = signature;
    playerActionPanelCache.operationCounts = combinedCounts;
    return combinedCounts;
}

function countFactionOperations(operations = {}, factionId) {
    if (!factionId) {
        return { queuedCount: 0, runningCount: 0 };
    }

    return Object.values(operations || {}).reduce((counts, operation) => {
        if (operation?.factionId !== factionId) {
            return counts;
        }
        if (operation.status === 'running') {
            counts.runningCount += 1;
        } else if (operation.status === 'queued') {
            counts.queuedCount += 1;
        }
        return counts;
    }, { queuedCount: 0, runningCount: 0 });
}

function countFactionMissions(missions = {}, factionId) {
    if (!factionId) {
        return { queuedCount: 0, runningCount: 0 };
    }

    return Object.values(missions?.byId ?? missions ?? {}).reduce((counts, mission) => {
        if (mission?.factionId !== factionId) {
            return counts;
        }
        if (mission.status === MISSION_STATUSES.RUNNING || mission.status === MISSION_STATUSES.PREPARING) {
            counts.runningCount += 1;
        } else if (mission.status === MISSION_STATUSES.QUEUED || mission.status === MISSION_STATUSES.PAUSED) {
            counts.queuedCount += 1;
        }
        return counts;
    }, { queuedCount: 0, runningCount: 0 });
}

function buildPlayerFeedbackSnapshot(feedback) {
    if (!feedback) {
        return null;
    }

    return {
        accepted: feedback.accepted ?? 0,
        deferred: feedback.deferred ?? 0,
        deferredReasons: Array.isArray(feedback.deferredReasons) ? feedback.deferredReasons.slice(0, 4) : [],
        rejected: feedback.rejected ?? 0,
        rejectedReasons: Array.isArray(feedback.rejectedReasons) ? feedback.rejectedReasons.slice(0, 4) : [],
    };
}

function readCachedPlayerFeedback(feedback) {
    const signature = buildPlayerFeedbackInputSignature(feedback);
    if (
        playerActionPanelCache.feedbackSignature === signature
        && playerActionPanelCache.feedback
    ) {
        return playerActionPanelCache.feedback;
    }

    const feedbackSnapshot = buildPlayerFeedbackSnapshot(feedback);
    playerActionPanelCache.feedbackSignature = signature;
    playerActionPanelCache.feedback = feedbackSnapshot;
    return feedbackSnapshot;
}

function buildPlayerActionPanelSignature({
    activeFaction,
    enemyTerritories,
    factions,
    otherFactions,
    playerActionDraft,
    playerOperationFeedback,
    playerTerritories,
    queuedCount,
    runningCount,
    selectedTerritoryId,
    territories,
    turnNumber,
}) {
    return [
        turnNumber,
        selectedTerritoryId || '',
        runningCount,
        queuedCount,
        buildActiveFactionSignature(activeFaction),
        buildFactionOptionSignature(factions),
        buildTerritorySignature(territories),
        buildTerritoryIdSignature(playerTerritories),
        buildTerritoryIdSignature(enemyTerritories),
        buildFactionIdSignature(otherFactions),
        buildPlayerActionDraftSignature(playerActionDraft),
        buildPlayerFeedbackSignature(playerOperationFeedback),
    ].join('||');
}

function buildActiveFactionSignature(faction) {
    if (!faction) {
        return '';
    }

    return [
        faction.id,
        faction.name,
        faction.isHuman ? 1 : 0,
        faction.actionPoints,
        faction.money,
        faction.computing_power,
        faction.reservedMoney,
        faction.reservedComputingPower,
        faction.commandQueueCap,
        faction.doctrine || '',
        faction.techLevel,
        faction.attack_bonus,
        buildTechnologySignature(faction.technology),
        buildGeneralSignature(faction.generals),
    ].join(':');
}

function buildTechnologySignature(technology = {}) {
    const completed = Array.isArray(technology?.completed) ? technology.completed.join(',') : '';
    const unlocked = Array.isArray(technology?.unlocked) ? technology.unlocked.join(',') : '';
    const researching = technology?.researching
        ? [
            technology.researching.technologyId,
            technology.researching.progress,
            technology.researching.cost,
            technology.researching.output,
        ].join(',')
        : '';
    return `${completed}~${researching}~${unlocked}`;
}

function buildGeneralSignature(generals = []) {
    return generals.map((general) => [
        general.id || '',
        general.name || '',
        general.location || '',
    ].join(',')).join('|');
}

function buildFactionInputSignature(factions = {}) {
    return Object.keys(factions || {}).map((factionId) => {
        const faction = factions[factionId] || {};
        return [
            factionId,
            faction.id || '',
            faction.name || '',
            faction.color || '',
            faction.isHuman ? 1 : 0,
            faction.actionPoints ?? 0,
            faction.attack_bonus ?? 0,
            faction.commandQueueCap ?? 4,
            faction.computing_power ?? 0,
            faction.doctrine ?? '',
            faction.money ?? 0,
            faction.reservedComputingPower ?? 0,
            faction.reservedMoney ?? 0,
            faction.techLevel ?? 0,
            buildTechnologySignature(faction.technology),
            buildRawGeneralSignature(faction.generals),
        ].join(':');
    }).join('|');
}

function buildRawGeneralSignature(generals = []) {
    return (Array.isArray(generals) ? generals : []).map((general) => [
        general?.id || '',
        general?.name || '',
        general?.location || '',
    ].join(',')).join('|');
}

function buildFactionOptionSignature(factions = {}) {
    return Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.name || ''}:${faction.isHuman ? 1 : 0}`;
    }).join('|');
}

function buildTerritorySignature(territories = {}) {
    return Object.keys(territories || {}).sort().map((territoryId) => {
        const territory = territories[territoryId] || {};
        return [
            territoryId,
            territory.name || '',
            territory.owner || '',
            territory.army?.regulars ?? 0,
            territory.army?.militia ?? 0,
            territory.supply ?? 0,
            territory.generalId || '',
            territory.is_blackout ? 1 : 0,
            territory.airbase_level ?? territory.facilities?.airbase ?? 0,
            territory.naval_base_level ?? territory.facilities?.navalBase ?? 0,
            territory.air_defense_level ?? territory.facilities?.airDefense ?? 0,
            territory.isCoast ? 1 : 0,
        ].join(':');
    }).join('|');
}

function buildScopedTerritoryInputSignature(territories = {}, mapDisplayTerritoryIds = []) {
    return getScopedTerritoryIds(territories, mapDisplayTerritoryIds)
        .map((territoryId) => {
            const territory = territories?.[territoryId];
            if (!territory) {
                return `${territoryId}:missing`;
            }

            return [
                territoryId,
                territory.id || territoryId,
                territory.name || '',
                territory.owner || '',
                territory.army?.regulars ?? 0,
                territory.army?.militia ?? 0,
                territory.supply ?? 0,
                territory.generalId || '',
                territory.is_blackout ? 1 : 0,
                territory.airbase_level ?? territory.facilities?.airbase ?? 0,
                territory.naval_base_level ?? territory.facilities?.navalBase ?? 0,
                territory.air_defense_level ?? territory.facilities?.airDefense ?? 0,
                territory.isCoast ? 1 : 0,
            ].join(':');
        }).join('|');
}

function getScopedTerritoryIds(territories = {}, mapDisplayTerritoryIds = []) {
    const allTerritoryIds = Object.keys(territories || {});
    return Array.isArray(mapDisplayTerritoryIds)
        && mapDisplayTerritoryIds.length > 0
        && mapDisplayTerritoryIds.length < allTerritoryIds.length
        ? mapDisplayTerritoryIds
        : allTerritoryIds;
}

function buildTerritoryIdSignature(territories = []) {
    return territories.map((territory) => territory.id).join('|');
}

function buildFactionIdSignature(factions = []) {
    return factions.map((faction) => faction.id).join('|');
}

function buildPlayerActionDraftSignature(draft) {
    if (!draft) {
        return '';
    }

    return JSON.stringify({
        params: draft.params ?? {},
        type: draft.type ?? '',
    });
}

function buildPlayerFeedbackSignature(feedback) {
    if (!feedback) {
        return '';
    }

    return [
        feedback.accepted ?? 0,
        feedback.deferred ?? 0,
        feedback.rejected ?? 0,
        (feedback.deferredReasons ?? []).join(';'),
        (feedback.rejectedReasons ?? []).join(';'),
    ].join(':');
}

function buildOperationCountsInputSignature(operations = {}, factionId) {
    if (!factionId) {
        return '';
    }

    return Object.keys(operations || {}).sort().map((operationId) => {
        const operation = operations?.[operationId];
        if (operation?.factionId !== factionId) {
            return '';
        }

        return `${operationId}:${operation.status || ''}`;
    }).filter(Boolean).join('|');
}

function buildMissionCountsInputSignature(missions = {}, factionId) {
    if (!factionId) {
        return '';
    }

    return Object.keys(missions?.byId ?? missions ?? {}).sort().map((missionId) => {
        const mission = (missions?.byId ?? missions ?? {})[missionId];
        if (mission?.factionId !== factionId) {
            return '';
        }

        return `${missionId}:${mission.status || ''}`;
    }).filter(Boolean).join('|');
}

function buildPlayerFeedbackInputSignature(feedback) {
    if (!feedback) {
        return '';
    }

    return [
        feedback.accepted ?? 0,
        feedback.deferred ?? 0,
        feedback.rejected ?? 0,
        (Array.isArray(feedback.deferredReasons) ? feedback.deferredReasons.slice(0, 4) : []).join(';'),
        (Array.isArray(feedback.rejectedReasons) ? feedback.rejectedReasons.slice(0, 4) : []).join(';'),
    ].join(':');
}
