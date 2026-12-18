import {
    hashEntityRenderState,
    hashMissionRenderState,
    hashSettlementEconomyState,
    hashTerritoryRenderState,
} from '../game/renderSignatureHash.js';
import { activeMapSmoke, mapSmokeVisualKey, projectMapSmokeMarks } from '../game/mapSmokeItem.js';
import { projectVisibleMapRegions } from '../game/mapRegionVisibility.js';
import { createSelector } from '@reduxjs/toolkit';

const cachedTerritoryHashByMode = new Map();
const cachedSettlementHash = new WeakMap();

const displayedMapViewCache = {
    factions: null,
    territories: null,
    operations: null,
    totalWarSandbox: null,
    mapDisplayTerritoryIds: null,
    playableTerritoryIds: null,
    startView: null,
    turnSeed: null,
    campaignSeed: null,
    battlefieldSessionId: null,
    sovereigntyField: null,
    tacticalTiles: null,
    worldSites: null,
    battlefieldSummary: null,
    simulationTimeMs: null,
    mapMode: null,
    selectedTerritoryId: null,
    fogOfWarEnabled: false,
    smokeViewerId: null,
    hasLiveSmoke: false,
    result: null,
};

/**
 * 地图签名要对全部地块与实体做 sort/join，代价随规模线性增长。
 * 该 selector 会在每次 dispatch 时被调用，因此按地图实际读取的子字段引用记忆化：
 * AI 思考流式进度更新、HUD 开关等未改动地图输入时，直接返回缓存结果而不重算签名。
 */
export const selectDisplayedGameMapViewModel = createSelector(
    [
        (state) => state.game?.game ?? null,
        (state) => state.history?.snapshots,
        (state) => state.history?.viewingTurn,
        (state) => state.game?.mapMode ?? 'POLITICAL',
        (state) => state.game?.view?.selectedTerritory ?? null,
        (state) => Boolean(state.ui?.fogOfWarEnabled),
        (state) => state.room?.isOnline ? state.room.myFactionId ?? null : null,
    ],
    (liveGame, snapshots, viewingTurn, mapMode, selectedTerritoryId, fogOfWarEnabled, smokeViewerId) => {
        const normalizedSnapshots = Array.isArray(snapshots) ? snapshots : [];
        const normalizedViewingTurn = Number.isInteger(viewingTurn) ? viewingTurn : -1;
        const displayedGame = normalizedViewingTurn === -1 || normalizedViewingTurn >= normalizedSnapshots.length
            ? liveGame
            : normalizedSnapshots[normalizedViewingTurn];

        if (
            displayedGame
            && displayedMapViewCache.result
            && displayedMapViewCache.factions === displayedGame.factions
            && displayedMapViewCache.territories === displayedGame.territories
            && displayedMapViewCache.operations === displayedGame.operations
            && displayedMapViewCache.totalWarSandbox === displayedGame.totalWarSandbox
            && displayedMapViewCache.mapDisplayTerritoryIds === displayedGame.mapDisplayTerritoryIds
            && displayedMapViewCache.playableTerritoryIds === displayedGame.playableTerritoryIds
            && displayedMapViewCache.startView === displayedGame.startView
            && displayedMapViewCache.turnSeed === displayedGame.turnSeed
            && displayedMapViewCache.campaignSeed === (displayedGame.campaignMap?.seed ?? null)
            && displayedMapViewCache.battlefieldSessionId === (displayedGame.battlefieldSessionId ?? null)
            && displayedMapViewCache.sovereigntyField === (displayedGame.sovereigntyField ?? null)
            && displayedMapViewCache.tacticalTiles === (displayedGame.tacticalTiles ?? null)
            && displayedMapViewCache.worldSites === (displayedGame.worldSites ?? null)
            && displayedMapViewCache.battlefieldSummary === (displayedGame.battlefieldSummary ?? null)
            && displayedMapViewCache.simulationTimeMs === displayedGame.simulationTimeMs
            && displayedMapViewCache.mapMode === mapMode
            && displayedMapViewCache.selectedTerritoryId === selectedTerritoryId
            && displayedMapViewCache.fogOfWarEnabled === fogOfWarEnabled
            && displayedMapViewCache.smokeViewerId === smokeViewerId
            && hasStableSmokeInputs(displayedGame, displayedMapViewCache)
        ) {
            return displayedMapViewCache.result;
        }

        const result = {
            data: displayedGame,
            signature: buildGameMapViewSignature(displayedGame, mapMode, selectedTerritoryId, { fogOfWarEnabled, smokeViewerId }),
        };
        if (displayedGame) {
            displayedMapViewCache.factions = displayedGame.factions;
            displayedMapViewCache.territories = displayedGame.territories;
            displayedMapViewCache.operations = displayedGame.operations;
            displayedMapViewCache.totalWarSandbox = displayedGame.totalWarSandbox;
            displayedMapViewCache.mapDisplayTerritoryIds = displayedGame.mapDisplayTerritoryIds;
            displayedMapViewCache.playableTerritoryIds = displayedGame.playableTerritoryIds;
            displayedMapViewCache.startView = displayedGame.startView;
            displayedMapViewCache.turnSeed = displayedGame.turnSeed;
            displayedMapViewCache.campaignSeed = displayedGame.campaignMap?.seed ?? null;
            displayedMapViewCache.battlefieldSessionId = displayedGame.battlefieldSessionId ?? null;
            displayedMapViewCache.sovereigntyField = displayedGame.sovereigntyField ?? null;
            displayedMapViewCache.tacticalTiles = displayedGame.tacticalTiles ?? null;
            displayedMapViewCache.worldSites = displayedGame.worldSites ?? null;
            displayedMapViewCache.battlefieldSummary = displayedGame.battlefieldSummary ?? null;
            displayedMapViewCache.simulationTimeMs = displayedGame.simulationTimeMs;
            displayedMapViewCache.mapMode = mapMode;
            displayedMapViewCache.selectedTerritoryId = selectedTerritoryId;
            displayedMapViewCache.fogOfWarEnabled = fogOfWarEnabled;
            displayedMapViewCache.smokeViewerId = smokeViewerId;
            displayedMapViewCache.hasLiveSmoke = Object.values(displayedGame.factions ?? {})
                .some(faction => activeMapSmoke(faction, displayedGame.simulationTimeMs));
            displayedMapViewCache.result = result;
        }
        return result;
    },
);

export function areGameMapViewModelsEqual(left, right) {
    return left?.signature === right?.signature;
}

export function buildGameMapViewSignature(game, mapMode = 'POLITICAL', selectedTerritoryId = null,
    { fogOfWarEnabled = false, smokeViewerId = null } = {}) {
    if (!game) {
        return 'empty';
    }

    return [
        mapMode,
        selectedTerritoryId || '',
        game.turnSeed || '',
        game.campaignMap?.seed || '',
        // Entity revision counters start over on load; never reuse a view across sessions.
        game.battlefieldSessionId ?? '',
        `sov:${game.sovereigntyField?.revision ?? 0}:${game.sovereigntyField?.activeFrontCells?.length ?? 0}`,
        `bf:${game.battlefieldSummary?.revision ?? 0}:${game.battlefieldSummary?.totalAlive ?? 0}:${game.battlefieldSummary?.corps?.length ?? 0}:${game.battlefieldSummary?.activeProjectiles ?? 0}:${game.battlefieldSummary?.activeConvoys ?? 0}`,
        `tiles:${game.tacticalTiles?.revision ?? 0}:${Object.keys(game.tacticalTiles?.combatByTileId || {}).length}`,
        `sites:${game.worldSites?.revision ?? 0}`,
        buildFactionVisualSignature(game.factions),
        buildMapSmokeSignature(game, fogOfWarEnabled, smokeViewerId),
        buildTerritoryVisualSignature(game.territories, mapMode),
        buildIdListSignature(game.mapDisplayTerritoryIds),
        buildIdListSignature(game.playableTerritoryIds),
        buildStartViewSignature(game.startView),
        buildSelectedTerritoryOperationSignature(game.operations, selectedTerritoryId),
        buildTotalWarMapSignature(game.totalWarSandbox),
        buildCombatActionPulseSignature(game.totalWarSandbox?.combatEvents?.recent, game.simulationTimeMs),
        buildVisualEntityPulseSignature(game.totalWarSandbox, game.simulationTimeMs),
    ].join('||');
}

function hasStableSmokeInputs(game, cache) {
    // Other inputs (time, factions, territory ownership, fog, viewer) were checked by the ordinary cache.
    // A diplomacy-only update need not invalidate the normal fast path when there is nothing to project.
    if (!cache.hasLiveSmoke) return true;
    const prev = cache.result.data;
    return game.pixelSandboxEnabled === prev.pixelSandboxEnabled
        && game.campaignMap?.regionsById === prev.campaignMap?.regionsById
        && (!cache.fogOfWarEnabled || (game.diplomaticTies === prev.diplomaticTies
            && game.coalitionTarget === prev.coalitionTarget));
}

function buildMapSmokeSignature(game, fogOfWarEnabled, viewerId) {
    if (!game.pixelSandboxEnabled) return '';
    const factions = game.factions;
    const marks = projectMapSmokeMarks(factions, game.simulationTimeMs, game.campaignMap?.regionsById);
    if (!fogOfWarEnabled || !marks.length) return mapSmokeVisualKey(marks);
    // Same focus as the map bridge/renderer. Do not perform a second visibility walk without an active mark.
    const viewer = factions?.[viewerId]?.isHuman ? factions[viewerId] : Object.values(factions ?? {}).find(f => f?.isHuman);
    if (!viewer) return mapSmokeVisualKey(marks);
    if (marks.every(({ territoryId }) => {
        const territory = game.territories?.[territoryId];
        return territory?.id === territoryId && territory.owner === viewer.id;
    })) return mapSmokeVisualKey(marks);
    const { visibleTerritoryIds } = projectVisibleMapRegions(game, viewer);
    return mapSmokeVisualKey(marks.filter(mark => visibleTerritoryIds.has(mark.territoryId)));
}

function buildFactionVisualSignature(factions = {}) {
    return Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return [
            factionId,
            faction.name || '',
            faction.color || '',
            faction.isHuman ? 1 : 0,
        ].join(':');
    }).join('|');
}

function buildTerritoryVisualSignature(territories = {}, mapMode = 'POLITICAL') {
    if (!territories || typeof territories !== 'object') {
        return '';
    }
    const modeCache = cachedTerritoryHashByMode.get(mapMode);
    if (modeCache && modeCache.ref === territories) {
        return modeCache.hash;
    }
    const hash = hashTerritoryRenderState(territories, mapMode, null);
    cachedTerritoryHashByMode.set(mapMode, { ref: territories, hash });
    return hash;
}

function buildIdListSignature(ids) {
    return Array.isArray(ids) ? ids.join('|') : '';
}

function buildStartViewSignature(startView) {
    if (!startView) {
        return '';
    }

    return [
        startView.scope || '',
        startView.countryName || '',
        Number.isFinite(startView.longitude) ? startView.longitude.toFixed(4) : '',
        Number.isFinite(startView.latitude) ? startView.latitude.toFixed(4) : '',
    ].join('|');
}

function buildSelectedTerritoryOperationSignature(operations = {}, selectedTerritoryId) {
    if (!selectedTerritoryId) {
        return '';
    }

    return Object.values(operations || {})
        .filter((operation) => (
            operation?.sourceTerritoryId === selectedTerritoryId
            || operation?.targetTerritoryId === selectedTerritoryId
            || operation?.fromTerritoryId === selectedTerritoryId
            || operation?.toTerritoryId === selectedTerritoryId
            || operation?.territoryId === selectedTerritoryId
        ))
        .sort((left, right) => String(left.id).localeCompare(String(right.id)))
        .map((operation) => [
            operation.id || '',
            operation.type || '',
            operation.status || '',
            operation.factionId || '',
            operation.updatedAt || '',
        ].join(':'))
        .join('|');
}

function buildTotalWarMapSignature(totalWarSandbox) {
    if (!totalWarSandbox) {
        return '';
    }

    return [
        buildTotalWarEntityRenderSignature(totalWarSandbox.entities?.byId, totalWarSandbox.render),
        buildTotalWarMissionRenderSignature(totalWarSandbox.missions?.byId, totalWarSandbox.render),
        buildTotalWarOccupationSignature(totalWarSandbox.occupation?.byTerritoryId),
        buildTotalWarCombatEventRenderSignature(totalWarSandbox.combatEvents?.recent),
        buildTotalWarSettlementEconomySignature(totalWarSandbox.settlements?.byId, totalWarSandbox.economy?.bySettlementId),
    ].join('##');
}

function buildTotalWarOccupationSignature(occupationByTerritory = {}) {
    if (!occupationByTerritory || typeof occupationByTerritory !== 'object') {
        return '';
    }
    const entries = Object.entries(occupationByTerritory).filter(
        ([, occ]) => occ && (occ.contested || occ.collapsedAtMs || (occ.cohesion ?? 1) < 0.99),
    );
    if (entries.length === 0) return '';
    return entries
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([territoryId, occ]) => {
            const progStr = Object.entries(occ.progressByFactionId || {})
                .sort(([fa], [fb]) => fa.localeCompare(fb))
                .map(([fid, p]) => `${fid}=${Math.round((Number(p) || 0) * 40)}`)
                .join(',');
            return `${territoryId}:${occ.controllerFactionId || ''}:${occ.contested ? 1 : 0}:${Math.round((occ.cohesion ?? 1) * 20)}:${occ.collapsedAtMs || 0}:${progStr}`;
        })
        .join('|');
}

function buildTotalWarEntityRenderSignature(entitiesById = {}, renderRoot = null) {
    // 优先使用引擎维护的渲染修订号（O(1)）：引擎在每 tick 已知道实体是否变化，
    // 因此无需对 1.8 万实体做哈希扫描。修订号缺失时（如旧存档）回退到数值哈希。
    const entityRevision = Number(renderRoot?.entityRevision);
    if (Number.isFinite(entityRevision)) {
        return `rev:${entityRevision}`;
    }

    return hashEntityRenderState(entitiesById);
}
function buildTotalWarMissionRenderSignature(missionsById = {}, renderRoot = null) {
    const missionRevision = Number(renderRoot?.missionRevision);
    if (Number.isFinite(missionRevision)) {
        return `rev:${missionRevision}`;
    }

    return hashMissionRenderState(missionsById);
}
function buildTotalWarCombatEventRenderSignature(events = []) {
    return (Array.isArray(events) ? events : [])
        .slice(0, 24)
        .map((event) => [
            event?.id || '',
            event?.type || '',
            event?.territoryId || '',
            event?.targetEntityId || '',
            Number.isFinite(event?.occurredAtMs) ? Math.round(event.occurredAtMs) : '',
        ].join(':'))
        .join('|');
}

function buildCombatActionPulseSignature(events = [], simulationTimeMs = null) {
    const nowMs = Number.isFinite(simulationTimeMs) ? simulationTimeMs : null;
    if (nowMs === null || !Array.isArray(events) || events.length === 0) {
        return '';
    }

    return events
        .slice(0, 24)
        .filter((event) => event?.id && isCombatActionPulseEvent(event.type))
        .map((event) => {
            const occurredAtMs = Number.isFinite(event.occurredAtMs) ? event.occurredAtMs : null;
            if (occurredAtMs === null) {
                return '';
            }
            const ageMs = Math.max(0, nowMs - occurredAtMs);
            const pulseBucket = ageMs <= 1400 ? 'active' : 'expired';
            return [
                event.id,
                event.type || '',
                pulseBucket,
                (event.sourceEntityIds || []).join(','),
            ].join(':');
        })
        .filter(Boolean)
        .join('|');
}

function buildVisualEntityPulseSignature(totalWarSandbox = {}, simulationTimeMs = null) {
    return [
        buildCivilianVisualPulseSignature(totalWarSandbox?.civilianJobs?.byId),
        buildSupplyLogisticsVisualPulseSignature(totalWarSandbox?.supplyLogistics?.recent, simulationTimeMs),
        buildDeathVisualPulseSignature(totalWarSandbox?.combatEvents?.recent, simulationTimeMs),
    ].join('##');
}

function buildCivilianVisualPulseSignature(civilianJobsById = {}) {
    return Object.values(civilianJobsById || {})
        .filter((job) => job?.id && job.status === 'running')
        .sort((left, right) => String(left.id).localeCompare(String(right.id)))
        .map((job) => [
            job.id,
            job.type || '',
            job.status || '',
            job.factionId || '',
            job.territoryId || '',
            job.settlementId || '',
            (job.assignedAgentIds || []).join(','),
            Number.isFinite(job.startedAtMs) ? Math.round(job.startedAtMs) : '',
            Number.isFinite(job.createdAtMs) ? Math.round(job.createdAtMs) : '',
        ].join(':'))
        .join('|');
}

function buildSupplyLogisticsVisualPulseSignature(events = [], simulationTimeMs = null) {
    const nowMs = Number.isFinite(simulationTimeMs) ? simulationTimeMs : null;
    if (nowMs === null || !Array.isArray(events) || events.length === 0) {
        return '';
    }

    return events
        .slice(0, 24)
        .filter((event) => event?.id && event.truckId && event.type?.startsWith?.('supply_truck_'))
        .map((event) => {
            const occurredAtMs = Number.isFinite(event.occurredAtMs) ? event.occurredAtMs : null;
            if (occurredAtMs === null) {
                return '';
            }
            const pulseBucket = nowMs <= occurredAtMs + 1800 ? 'active' : 'expired';
            return [
                event.id,
                event.type,
                event.factionId || '',
                event.territoryId || '',
                event.settlementId || '',
                event.truckId || '',
                event.ammunitionAmount ?? '',
                Math.round(occurredAtMs),
                pulseBucket,
            ].join(':');
        })
        .filter(Boolean)
        .join('|');
}

function buildDeathVisualPulseSignature(events = [], simulationTimeMs = null) {
    const nowMs = Number.isFinite(simulationTimeMs) ? simulationTimeMs : null;
    if (nowMs === null || !Array.isArray(events) || events.length === 0) {
        return '';
    }

    return events
        .slice(0, 24)
        .filter((event) => event?.id && event.type === 'entity_destroyed')
        .map((event) => {
            const occurredAtMs = Number.isFinite(event.occurredAtMs) ? event.occurredAtMs : null;
            if (occurredAtMs === null) {
                return '';
            }
            const pulseBucket = nowMs <= occurredAtMs + 1800 ? 'active' : 'expired';
            return [
                event.id,
                event.type,
                event.territoryId || '',
                event.factionId || '',
                event.targetEntityId || '',
                (event.destroyedEntityIds || []).join(','),
                Math.round(occurredAtMs),
                pulseBucket,
            ].join(':');
        })
        .filter(Boolean)
        .join('|');
}

function isCombatActionPulseEvent(eventType) {
    return [
        'shot_fired',
        'hit',
        'miss',
        'out_of_range',
        'building_damaged',
        'missile_launched',
        'missile_intercepted',
        'strategic_impact',
    ].includes(eventType);
}

function buildTotalWarSettlementEconomySignature(settlementsById = {}, economyBySettlementId = {}) {
    if (!settlementsById || typeof settlementsById !== 'object') {
        return '';
    }
    const cached = cachedSettlementHash.get(settlementsById);
    if (cached && cached.economyRef === economyBySettlementId) {
        return cached.hash;
    }
    const hash = hashSettlementEconomyState(settlementsById, economyBySettlementId);
    cachedSettlementHash.set(settlementsById, { economyRef: economyBySettlementId, hash });
    return hash;
}
