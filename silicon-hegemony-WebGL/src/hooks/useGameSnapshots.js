/**
 * @file useGameSnapshots.js
 * @description 负责在实时推演期间以极轻量的纯数值方式采集趋势曲线遥测点，不再深克隆完整游戏状态。
 */

import { useEffect, useRef } from 'react';
import { useSelector, useDispatch, useStore } from 'react-redux';
import { addSnapshot, addTelemetrySample } from '@silicon-hegemony/core/store/historySlice.js';
import { isFormationEntity } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { getFormationLiveStrength } from '@silicon-hegemony/core/game/formations/formationManagement.js';

const REALTIME_HISTORY_SNAPSHOTS_ENABLED = true;
const TELEMETRY_SAMPLE_INTERVAL_MS = 15000;
const REPLAY_SNAPSHOT_INTERVAL_MS = 15000;

export function buildLightweightReplaySnapshot(gameData, overrides = {}) {
    if (!gameData || typeof gameData !== 'object') return null;
    const factions = {};
    Object.entries(gameData.factions || {}).forEach(([fid, f]) => {
        if (!f) return;
        factions[fid] = {
            ...f,
            totalArmy: f.totalArmy ? { ...f.totalArmy } : undefined,
            technology: f.technology
                ? {
                    ...f.technology,
                    completed: Array.isArray(f.technology.completed) ? [...f.technology.completed] : [],
                }
                : undefined,
        };
    });

    const territories = {};
    Object.entries(gameData.territories || {}).forEach(([tid, t]) => {
        if (!t) return;
        territories[tid] = {
            ...t,
            army: t.army ? { ...t.army } : undefined,
            facilities: t.facilities ? { ...t.facilities } : undefined,
        };
    });

    const sandbox = gameData.totalWarSandbox;
    let lightweightSandbox = undefined;
    if (sandbox && typeof sandbox === 'object') {
        const entitiesById = {};
        Object.entries(sandbox.entities?.byId || {}).forEach(([eid, entity]) => {
            if (!entity) return;
            entitiesById[eid] = {
                ...entity,
                stats: entity.stats ? { ...entity.stats } : undefined,
            };
        });
        const entitiesByTerritoryId = {};
        Object.entries(sandbox.entities?.byTerritoryId || {}).forEach(([tid, ids]) => {
            entitiesByTerritoryId[tid] = Array.isArray(ids) ? [...ids] : [];
        });
        const entitiesByFactionId = {};
        Object.entries(sandbox.entities?.byFactionId || {}).forEach(([fid, ids]) => {
            entitiesByFactionId[fid] = Array.isArray(ids) ? [...ids] : [];
        });

        const missionsById = {};
        Object.entries(sandbox.missions?.byId || {}).forEach(([mid, mission]) => {
            if (!mission) return;
            missionsById[mid] = {
                ...mission,
                assignedEntityIds: Array.isArray(mission.assignedEntityIds) ? [...mission.assignedEntityIds] : [],
                target: mission.target ? { ...mission.target } : undefined,
                progress: mission.progress ? { ...mission.progress } : undefined,
                meta: mission.meta ? { ...mission.meta } : undefined,
            };
        });

        const occupationByTerritoryId = {};
        Object.entries(sandbox.occupation?.byTerritoryId || {}).forEach(([tid, occ]) => {
            if (!occ) return;
            occupationByTerritoryId[tid] = {
                ...occ,
                contestedBy: Array.isArray(occ.contestedBy) ? [...occ.contestedBy] : occ.contestedBy,
            };
        });

        lightweightSandbox = {
            ...sandbox,
            entities: {
                byId: entitiesById,
                byTerritoryId: entitiesByTerritoryId,
                byFactionId: entitiesByFactionId,
                allIds: Array.isArray(sandbox.entities?.allIds) ? [...sandbox.entities.allIds] : Object.keys(entitiesById),
            },
            missions: {
                byId: missionsById,
                allIds: Array.isArray(sandbox.missions?.allIds) ? [...sandbox.missions.allIds] : Object.keys(missionsById),
            },
            occupation: {
                byTerritoryId: occupationByTerritoryId,
            },
            theaterControl: {
                airByTerritoryId: { ...(sandbox.theaterControl?.airByTerritoryId || {}) },
                seaByTerritoryId: { ...(sandbox.theaterControl?.seaByTerritoryId || {}) },
            },
            combatEvents: { recent: [] },
        };
    }

    const turnNumber = overrides.turnNumber ?? gameData.turn?.number ?? 1;
    const simTimeMs = overrides.simulationTimeMs ?? (Number(gameData.simulationTimeMs) || 0);

    return {
        __lightweightSnapshot: true,
        campaignMap: gameData.campaignMap,
        mapDisplayTerritoryIds: gameData.mapDisplayTerritoryIds,
        playableTerritoryIds: gameData.playableTerritoryIds,
        startView: gameData.startView,
        turnSeed: gameData.turnSeed,
        gameMode: gameData.gameMode,
        playerFactionId: gameData.playerFactionId,
        aiControls: gameData.aiControls,
        turn: {
            ...(gameData.turn || {}),
            number: turnNumber,
        },
        simulationTimeMs: simTimeMs,
        snapshotLabel: `D${turnNumber} · ${Math.floor(simTimeMs / 1000)}s`,
        gameStatus: gameData.gameStatus,
        isPaused: true,
        winner: gameData.winner ? { ...gameData.winner } : null,
        activeCrisis: gameData.activeCrisis ? { ...gameData.activeCrisis } : null,
        factions,
        territories,
        totalWarSandbox: lightweightSandbox,
        diplomacy: gameData.diplomacy,
        matchChronicle: gameData.matchChronicle,
        aiStates: {},
        log: [],
        worldEvents: [],
    };
}

function buildLightweightTelemetrySample(gameData) {
    const factionsObj = gameData?.factions ?? {};
    const territories = Object.values(gameData?.territories ?? {});
    const sandbox = gameData?.totalWarSandbox;
    const isCampaign = Boolean(gameData?.campaignMap && sandbox?.entities?.byId);

    const territoryCountByFaction = {};
    territories.forEach((t) => {
        if (t?.owner) {
            territoryCountByFaction[t.owner] = (territoryCountByFaction[t.owner] ?? 0) + 1;
        }
    });

    const liveArmyByFaction = {};
    if (isCampaign) {
        Object.values(sandbox.entities.byId).forEach((e) => {
            if (!isFormationEntity(e) || !e.factionId) return;
            liveArmyByFaction[e.factionId] = (liveArmyByFaction[e.factionId] ?? 0) + getFormationLiveStrength(e);
        });
    }

    const factions = {};
    Object.values(factionsObj).forEach((faction) => {
        if (!faction?.id) return;
        const legacyArmy = (faction.totalArmy?.regulars ?? 0) + (faction.totalArmy?.militia ?? 0);
        factions[faction.id] = {
            id: faction.id,
            name: faction.name ?? faction.id,
            color: faction.color ?? '#94a3b8',
            money: Math.round(faction.money ?? 0),
            totalArmy: isCampaign ? (liveArmyByFaction[faction.id] ?? 0) : legacyArmy,
            territory_count: territoryCountByFaction[faction.id] ?? 0,
            avgSatisfaction: Math.round(faction.avgSatisfaction ?? 70),
            techCompleted: Array.isArray(faction.technology?.completed) ? faction.technology.completed.length : 0,
            warExhaustion: Math.round((faction.warExhaustion ?? 0) * 10) / 10,
        };
    });

    return {
        simTimeMs: Math.round(gameData.simulationTimeMs ?? 0),
        simDay: gameData.turn?.number ?? 1,
        factions,
    };
}

export function useGameSnapshots() {
    const dispatch = useDispatch();
    const store = useStore();
    const hasGame = useSelector((state) => Boolean(state.game?.game));
    const gameStatus = useSelector((state) => state.game?.game?.gameStatus ?? null);
    const turnNumber = useSelector((state) => state.game?.game?.turn?.number ?? 0);
    const telemetryBucket = useSelector((state) => {
        const game = state.game?.game;
        return game ? Math.floor((Number(game.simulationTimeMs) || 0) / TELEMETRY_SAMPLE_INTERVAL_MS) : -1;
    });
    const lastSnapshotTurnRef = useRef(-1);
    const lastSnapshotMsRef = useRef(-1);
    const lastTelemetryMsRef = useRef(-1);

    useEffect(() => {
        const state = store.getState();
        const gameData = hasGame ? state?.game?.game : null;
        if (!gameData) {
            lastSnapshotTurnRef.current = -1;
            lastSnapshotMsRef.current = -1;
            lastTelemetryMsRef.current = -1;
            return;
        }

        const { gameStatus: currentStatus, turn } = gameData;
        const currentTurnNumber = turn?.number ?? 1;
        const simTimeMs = Number(gameData.simulationTimeMs) || 0;
        const isRealtimeGame = currentStatus === 'realtime_running' || turn?.phase === 'realtime';
        const isActiveGame = currentStatus !== 'setup';
        const debugSnapshotsEnabled = Boolean(gameData.debug?.enableRealtimeHistorySnapshots);

        if (isActiveGame && (
            lastTelemetryMsRef.current < 0
            || simTimeMs < lastTelemetryMsRef.current
            || (simTimeMs - lastTelemetryMsRef.current >= TELEMETRY_SAMPLE_INTERVAL_MS)
        )) {
            dispatch(addTelemetrySample(buildLightweightTelemetrySample(gameData)));
            lastTelemetryMsRef.current = simTimeMs;
        }

        if (isRealtimeGame && !REALTIME_HISTORY_SNAPSHOTS_ENABLED && !debugSnapshotsEnabled) {
            return;
        }

        const existingSnapshotsCount = state?.history?.snapshots?.length ?? 0;
        const shouldCaptureSnapshot = isActiveGame && (
            existingSnapshotsCount === 0
            || lastSnapshotMsRef.current < 0
            || simTimeMs < lastSnapshotMsRef.current
            || (simTimeMs - lastSnapshotMsRef.current >= REPLAY_SNAPSHOT_INTERVAL_MS)
            || currentTurnNumber > lastSnapshotTurnRef.current
        );

        if (shouldCaptureSnapshot) {
            if (existingSnapshotsCount === 0 && simTimeMs >= REPLAY_SNAPSHOT_INTERVAL_MS) {
                const baselineTurn = Math.max(1, currentTurnNumber - 1);
                const baselineMs = Math.max(0, simTimeMs - REPLAY_SNAPSHOT_INTERVAL_MS);
                const baselineSnap = buildLightweightReplaySnapshot(gameData, {
                    turnNumber: baselineTurn,
                    simulationTimeMs: baselineMs,
                });
                if (baselineSnap) {
                    dispatch(addSnapshot(baselineSnap));
                }
            }
            const replaySnap = buildLightweightReplaySnapshot(gameData);
            if (replaySnap) {
                dispatch(addSnapshot(replaySnap));
                lastSnapshotTurnRef.current = currentTurnNumber;
                lastSnapshotMsRef.current = simTimeMs;
            }
        }
    }, [hasGame, gameStatus, turnNumber, telemetryBucket, dispatch, store]);
}
