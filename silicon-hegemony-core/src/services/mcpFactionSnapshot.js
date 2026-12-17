import { buildAiBoardContext } from '../ai/context/aiBoardContext.js';
import { summarizeTerritoryPhysicalUnits } from '../game/formations/pixelFormationRules.js';
import { buildAiDecisionRules } from '../ai/context/aiDecisionRules.js';
import { getBattlefieldFormationContacts, getBattlefieldSiteContacts } from '../game/battlefield/simulation/battlefieldFactionIntel.js';
import { computeFormationCombatPower } from '../game/combat/frontlineSectors.js';
import { describeTerritoryShortageEffects } from '../game/resourceShortageEffects.js';
import { summarizeTerritoryFormations } from '../game/formations/formationApRules.js';
import { isTerritoryPartitioned } from '../game/diplomacySystem.js';
import { buildFactionResourceLedger } from '../game/sovereignty/resourceLedger.js';
import { extractFactionFrontlines } from '../game/tactical/tacticalFrontlines.js';
import { hasTacticalTileMap } from '../game/tactical/tacticalTileState.js';
import { buildMcpCommandStatuses } from './mcpCommandReceipt.js';
import { buildMcpFactionAssets } from './mcpFactionAssets.js';
import { buildFactionPlanOptions, issueFactionPlanSelection } from '../ai/strategy/factionPlanOptions.js';
import { getBattlefieldSimulation } from '../game/battlefield/battlefieldRegistry.js';
import { factionUnitTaskStatus } from '../game/battlefield/autonomy/unitTaskStatus.js';
import { humanCareSnapshot } from '../game/battlefield/simulation/humanCostLedger.js';
import { STRATEGIC_COMMAND_VERSION, usesStrategicCommand } from '../game/battlefield/autonomy/strategicCommandPolicy.js';

/**
 * 按阵营视野构建 MCP 态势、地图实体和命令回执。
 */
export function buildMcpFactionSnapshot(state, factionId, { language = 'zh' } = {}) {
    const faction = state?.factions?.[factionId];
    if (!state || !faction) return null;

    const board = buildAiBoardContext(state, faction);
    const sandbox = state.totalWarSandbox || {};
    const occByTid = sandbox.occupation?.byTerritoryId || {};
    const observedFormationsByTerritory = new Map();
    if (state.pixelSandboxEnabled) {
        for (const contact of getBattlefieldFormationContacts(state.battlefieldSummary, factionId)) {
            if (contact.observationStatus !== 'observed' || !contact.territoryId) continue;
            const entries = observedFormationsByTerritory.get(contact.territoryId) ?? [];
            entries.push(contact);
            observedFormationsByTerritory.set(contact.territoryId, entries);
        }
    }

    // 从 board 已经过战争迷雾与认知战过滤后的领土列表建立合法可见领土索引
    const visibleTerritoriesById = {};
    const boardBuckets = [
        ...(board.ownTerritories || []),
        ...(board.myTerritories || []),
        ...(board.visibleEnemyTerritories || []),
        ...(board.neutralNeighbors || []),
        ...(board.alliedTerritories || []),
        ...(board.adjacentTerritories || []),
    ];
    boardBuckets.forEach((entry) => {
        const tid = entry?.id || entry?.territoryId;
        if (!tid || visibleTerritoriesById[tid]) return;
        const rawT = state.territories?.[tid];
        if (!rawT) return;
        const isOwned = rawT.owner === factionId || Number(rawT.partitionByFactionId?.[factionId]) > 0.01;
        const occ = occByTid[tid] || null;
        const formations = state.pixelSandboxEnabled ? [] : summarizeTerritoryFormations(sandbox, tid)
            .filter((f) => isOwned || f.factionId === factionId || entry.visibility !== 'fog')
            .map((f) => {
                const rawEntity = sandbox.entities?.byId?.[f.id];
                const pwr = rawEntity ? computeFormationCombatPower(rawEntity, { territory: rawT, state }) : null;
                return {
                    id: f.id,
                    factionId: f.factionId,
                    name: f.formationName,
                    branch: f.branch,
                    stance: f.stance,
                    hpPct: f.hpPct,
                    strength: f.strength,
                    ap: f.ap,
                    maxAp: f.maxAp,
                    canAssault: f.canAssault,
                    attackPowerIndex: pwr?.attackIndex ?? null,
                    defensePowerIndex: pwr?.defenseIndex ?? null,
                    spatial: rawEntity?.spatial ? {
                        planeX: rawEntity.spatial.planeX,
                        planeY: rawEntity.spatial.planeY,
                    } : null,
                    tileId: rawEntity?.tileId ?? null,
                    hex: (() => {
                        const tile = rawEntity?.tileId ? state.campaignMap?.tilesById?.[rawEntity.tileId] : null;
                        return tile && Number.isInteger(tile.q) && Number.isInteger(tile.r) ? [tile.q, tile.r] : null;
                    })(),
                };
            });

        visibleTerritoriesById[tid] = {
            ...entry,
            id: tid,
            name: rawT.name || tid,
            owner: rawT.owner ?? null,
            partitioned: isTerritoryPartitioned(rawT),
            partitionSharesByFactionId: rawT.partitionByFactionId || null,
            terrain: rawT.terrain || 'PLAINS',
            fortLevel: Number(rawT.fort_level) || 0,
            isSupplied: rawT.is_supplied !== false,
            supplyLoadRatio: Number.isFinite(Number(rawT.supply_load_ratio)) ? Number(rawT.supply_load_ratio) : null,
            shortageEffects: isOwned ? describeTerritoryShortageEffects(state, rawT) : [],
            occupation: occ ? {
                status: occ.status,
                contested: Boolean(occ.contested),
                cohesion: occ.cohesion,
                frontTrend: occ.frontTrend,
                progressByFactionId: occ.progressByFactionId || {},
                battleBreakdown: occ.battleBreakdown || null,
            } : null,
            formations,
            ...(state.pixelSandboxEnabled ? { physicalUnits: [
                ...summarizeTerritoryPhysicalUnits(sandbox, tid).filter((unit) => unit.factionId === factionId)
                    .map((unit) => ({ ...unit, crew: state.battlefieldSummary?.strategicCrews?.[unit.id] ?? null })),
                ...(observedFormationsByTerritory.get(tid) ?? []),
            ] } : {}),
        };
    });

    const eventHistory = state.worldEvents ?? state.realtime?.worldEvents?.recent ?? [];
    const recentEvents = eventHistory
        .filter((ev) => {
            if (!ev) return false;
            const fIds = Array.isArray(ev.factionIds) ? ev.factionIds : [];
            const tIds = Array.isArray(ev.territoryIds) ? ev.territoryIds : [];
            return fIds.length === 0
                || fIds.includes(factionId)
                || tIds.some((tid) => Boolean(visibleTerritoriesById[tid]));
        })
        .map((ev) => ({
            id: ev.id,
            category: ev.category,
            severity: ev.severity,
            title: ev.title,
            summary: ev.summary,
            occurredAtMs: ev.occurredAtMs,
        }));

    const ledger = buildFactionResourceLedger(state, factionId);
    const resourceLedgerSummary = ledger
        ? ledger.items.map((item) => ({
            resource: item.resourceType,
            stockpile: item.stockpile,
            capacity: item.storageCap,
            production: item.production,
            demand: item.demand,
            netRate: item.netRate,
            ticksToEmpty: item.ticksToEmpty,
            shortageSeverity: item.maxShortageSeverity,
        }))
        : [];
    const sites = Object.values(state.worldSites?.byId ?? {}).filter((site) => site && (
        site.ownerFactionId === factionId || (!state.pixelSandboxEnabled && visibleTerritoriesById[site.regionId])
    ));
    if (state.pixelSandboxEnabled) {
        const ownSiteIds = new Set(sites.map((site) => site.id));
        sites.push(...getBattlefieldSiteContacts(state.battlefieldSummary, factionId).filter((site) => !ownSiteIds.has(site.id)));
    }
    const visibleSites = sites
        .slice(0, 120)
        .map((s) => ({
            id: s.id,
            kind: s.kind,
            name: s.name,
            planeX: s.planeX,
            planeY: s.planeY,
            regionId: s.regionId,
            ownerFactionId: s.ownerFactionId,
            level: s.level,
            isCapital: Boolean(s.isCapital),
            ...(s.observationStatus ? { observationStatus: s.observationStatus, observedAtSec: s.observedAtSec } : {}),
        }));

    const mapTilesById = state.campaignMap?.tilesById || {};
    const toTileHex = (tid) => {
        const tile = mapTilesById[tid];
        return tile && Number.isInteger(tile.q) && Number.isInteger(tile.r) ? [tile.q, tile.r] : null;
    };
    const tacticalFrontlines = hasTacticalTileMap(state)
        ? extractFactionFrontlines(state, factionId, { includeNeutral: true })
            .slice(0, 12)
            .map((fl) => ({
                id: fl.id,
                ownTileIds: fl.ownTileIds.slice(0, 16),
                ownHexes: fl.ownTileIds.slice(0, 16).map(toTileHex).filter(Boolean),
                enemyTileIds: fl.enemyTileIds.slice(0, 16),
                enemyHexes: fl.enemyTileIds.slice(0, 16).map(toTileHex).filter(Boolean),
                enemyFactionIds: fl.enemyFactionIds,
                segmentCount: fl.segments.length,
            }))
        : [];
    const tacticalSummary = hasTacticalTileMap(state)
        ? {
            tileShape: state.campaignMap?.tileShape || 'polygon',
            hexMeta: state.campaignMap?.hexGrid ? {
                orientation: state.campaignMap.hexGrid.orientation || 'pointy',
                directions: ['E(+1,0)', 'SE(0,+1)', 'SW(-1,+1)', 'W(-1,0)', 'NW(0,-1)', 'NE(+1,-1)'],
                distanceFormula: '(|dq| + |dq + dr| + |dr|) / 2',
            } : null,
            totalTiles: state.campaignMap?.tileCount ?? 0,
            ownedTiles: Object.values(state.tacticalTiles.ownerByTileId || {}).filter((o) => o === factionId).length,
            encircledTileIds: (state.tacticalTiles.encircledTileIds || []).filter((tid) => state.tacticalTiles.ownerByTileId?.[tid] === factionId),
            activeBattleTiles: Object.entries(state.tacticalTiles.combatByTileId || {})
                .filter(([, c]) => c && (c.attackerFactionId === factionId || c.defenderFactionId === factionId))
                .slice(0, 12)
                .map(([tileId, c]) => ({
                    tileId,
                    hex: toTileHex(tileId),
                    stateId: mapTilesById[tileId]?.stateId ?? null,
                    attackerFactionId: c.attackerFactionId,
                    defenderFactionId: c.defenderFactionId,
                    progress: c.progress,
                    flankDirections: c.flankDirections ?? 1,
                })),
        }
        : null;

    const actionOptions = buildFactionPlanOptions(state, factionId).filter((option) => option.type !== 'CONTINUE');
    const battlefield = state.pixelSandboxEnabled && state.battlefieldSessionId ? getBattlefieldSimulation(state.battlefieldSessionId) : null;
    return {
        factionId,
        factionName: faction.name || factionId,
        isDefeated: Boolean(faction.isDefeated),
        gameStatus: state.gameStatus || 'realtime_running',
        simulationTimeMs: state.simulationTimeMs ?? 0,
        day: state.turn?.number ?? 1,
        theaterStaff: state.theaterStaffByFactionId?.[factionId] || { enabled: false, posture: 'DEFENSIVE_HOLD' },
        board,
        ...(usesStrategicCommand(state) ? { strategicCommandVersion: STRATEGIC_COMMAND_VERSION } : {}),
        ...(state.pixelSandboxEnabled ? {
            operationalUnits: factionUnitTaskStatus(battlefield, state, factionId),
            medicalAftermath: humanCareSnapshot(battlefield, state, factionId),
        } : {}),
        resourceLedger: resourceLedgerSummary,
        tacticalSummary,
        tacticalFrontlines,
        worldSites: visibleSites,
        visibleTerritoriesById,
        recentEvents: recentEvents.slice(0, 25),
        eventHistory: recentEvents,
        eventStream: {
            id: state.battlefieldSessionId ?? state.matchId ?? null,
            oldest: Math.max(1, (state.realtime?.nextEventId ?? 1) - eventHistory.length),
            latest: Math.max(0, (state.realtime?.nextEventId ?? 1) - 1),
        },
        assetCatalog: buildMcpFactionAssets(state, factionId, board),
        actionOptions: actionOptions.map((option) => ({
            ...option,
            selection: issueFactionPlanSelection(state, factionId, [option], { optionId: option.id }),
        })),
        commandStatuses: buildMcpCommandStatuses(state, factionId),
        rulesGuide: buildAiDecisionRules(language, { pixelSandbox: state.pixelSandboxEnabled, strategicCommand: usesStrategicCommand(state), faction }),
    };
}
