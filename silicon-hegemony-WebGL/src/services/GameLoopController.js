/**
 * @file src/services/GameLoopController.js
 * @description 实时模拟与 AI 调度控制器：
 * - 本地模式：完整推进模拟时钟并调度全部 AI 势力。
 * - 联机纯转发模式：
 *   1. 仅房主推进模拟时钟，并在每帧变更后通过 publishDeltaFromState 仅发送微小状态增量；
 *   2. 每位玩家在各自浏览器自行发起自己负责/托管的 AI 势力推理请求（API Key 仅保留在本机）。
 */

import { useEffect, useRef } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { useGameClient } from '../hooks/useGameClient';
import { advanceSimulation } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import { AIServiceController, selectReadyAiFactionIds } from '@silicon-hegemony/core/ai/runtime';
import { McpHostBridgeController } from '@silicon-hegemony/core/services/mcpFactionBridge.js';
import { isMapInteractionClockSuspended } from '@silicon-hegemony/core/services/mapInteractionClock.js';
import { installGameLoopTestHooks } from '@silicon-hegemony/core/services/gameLoopTestHooks.js';
import { getLocalSimulationController } from '@silicon-hegemony/core/services/localSimulationBridge.js';
import { LocalSimulationController } from './localSimulationController.js';

const SIMULATION_CLOCK_INTERVAL_MS = 1000;
const ONLINE_TELEMETRY_SYNC_INTERVAL_MS = 15_000;

const GameLoopController = () => {
    const hasGame = useSelector((state) => Boolean(state.game?.game));
    const readyAiKey = useSelector((state) => {
        const game = state.game?.game;
        if (!game || game.gameStatus !== 'realtime_running') return '';
        return selectReadyAiFactionIds(game).join(',');
    });
    const isPaused = useSelector((state) => state.game.isPaused);
    const room = useSelector(selectRoom);
    const isOnline = Boolean(room?.isOnline);
    const isHost = Boolean(room?.isHost);
    const gameClient = useGameClient();
    const dispatch = useDispatch();
    const store = useStore();
    const lastTickRef = useRef(null);
    const lastTelemetryPushMsRef = useRef(0);
    const lastTelemetryCountRef = useRef(0);
    const manualAdvanceInFlightRef = useRef(false);

    useEffect(() => new LocalSimulationController(store).connect(), [store]);

    // Effect 1: 固定真实时间 tick（本地模式或联机房主推进推演 + 发送增量；所有玩家各自巡检本机托管的 AI）
    useEffect(() => {
        if (!hasGame) return undefined;
        const shouldAdvanceSimulation = !isOnline || isHost;

        const intervalId = window.setInterval(() => {
            if (isPaused || manualAdvanceInFlightRef.current || isMapInteractionClockSuspended()) {
                lastTickRef.current = null;
                return;
            }

            if (shouldAdvanceSimulation && !gameClient?.awaitingHostSync) {
                const now = performance.now();
                const previous = lastTickRef.current ?? now;
                lastTickRef.current = now;
                const key = store.getState().game?.game?.battlefieldSessionId;
                if (isOnline || !getLocalSimulationController(key)) dispatch(advanceSimulation(now - previous));

                if (isOnline && isHost) {
                    const latestState = store.getState();
                    const latestGame = latestState?.game?.game;
                    if (latestGame) {
                        gameClient?.publishDeltaFromState?.(latestGame);
                    }
                    const telemetrySeries = latestState?.history?.telemetrySeries;
                    const wallNow = Date.now();
                    if (
                        Array.isArray(telemetrySeries)
                        && telemetrySeries.length > 0
                        && telemetrySeries.length !== lastTelemetryCountRef.current
                        && wallNow - lastTelemetryPushMsRef.current >= ONLINE_TELEMETRY_SYNC_INTERVAL_MS
                    ) {
                        lastTelemetryPushMsRef.current = wallNow;
                        lastTelemetryCountRef.current = telemetrySeries.length;
                        gameClient?.publishTelemetry?.(telemetrySeries);
                    }
                }
            }

            if (!window.__siliconHegemonySuspendAiSchedulerForTest) {
                const latestGame = store.getState()?.game?.game;
                if (latestGame && latestGame.gameStatus === 'realtime_running') {
                    AIServiceController.syncInheritedFactionConfigurations(latestGame);
                    const factionFilter = isOnline
                        ? (fid) => Boolean(gameClient?.isMyAiResponsibility?.(fid))
                        : null;
                    AIServiceController.reconcileStuckThinkingFactions(latestGame, { factionFilter });
                    const postReconcileGame = store.getState()?.game?.game ?? latestGame;
                    selectReadyAiFactionIds(postReconcileGame).forEach((factionId) => {
                        if (factionFilter && !factionFilter(factionId)) return;
                        if (!AIServiceController.isFactionBusy(factionId)) {
                            gameClient?.processAiDecision?.(factionId, postReconcileGame);
                        }
                    });
                }
            }
        }, SIMULATION_CLOCK_INTERVAL_MS);

        return () => window.clearInterval(intervalId);
    }, [dispatch, gameClient, hasGame, isHost, isOnline, isPaused, store]);

    // Effect 2: 响应式触发就绪的 AI 势力（联机模式下每位玩家仅触发自己托管/负责的 AI 势力）
    useEffect(() => {
        if (!readyAiKey || !gameClient || isPaused) return;
        if (window.__siliconHegemonySuspendAiSchedulerForTest) return;
        const currentGame = store.getState()?.game?.game;
        if (!currentGame || currentGame.gameStatus !== 'realtime_running') return;

        readyAiKey.split(',').filter(Boolean).forEach((factionId) => {
            if (isOnline && !gameClient.isMyAiResponsibility?.(factionId)) {
                return;
            }
            if (!AIServiceController.isFactionBusy(factionId)) {
                gameClient.processAiDecision?.(factionId, currentGame);
            }
        });
    }, [readyAiKey, gameClient, isOnline, isPaused, store]);

    // Effect 3: 外部 MCP Token 托管桥接（单机与联机通用；若对局中存在 MCP 模式 AI 势力则自动按迷雾同步快照与回执）
    useEffect(() => {
        if (!hasGame || !gameClient) {
            McpHostBridgeController.stop();
            return undefined;
        }
        McpHostBridgeController.start({
            dispatch,
            getState: () => store.getState(),
            gameClient,
        });
        return () => McpHostBridgeController.stop();
    }, [dispatch, gameClient, hasGame, store]);

    useEffect(() => {
        if (!hasGame) return undefined;
        return installGameLoopTestHooks({
            dispatch,
            store,
            getGameData: () => store.getState().game?.game ?? null,
            onManualAdvanceStart: () => { manualAdvanceInFlightRef.current = true; },
            onManualAdvanceEnd: () => {
                manualAdvanceInFlightRef.current = false;
                lastTickRef.current = performance.now();
            },
        });
    }, [dispatch, hasGame, store]);

    return null;
};

export default GameLoopController;
