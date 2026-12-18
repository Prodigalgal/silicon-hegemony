/**
 * @file src/services/GameLoopController.js
 * @description (修复) 控制器现在严格遵守全局 isPaused 状态，实现游戏流的暂停。
 */

import { useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useGameClient } from '../hooks/useGameClient';
import { selectGameData } from '../store/selectors';
import { advanceSimulation } from '../store/gameSlice';

const SIMULATION_CLOCK_INTERVAL_MS = 1000;

const GameLoopController = () => {
    const gameData = useSelector(selectGameData);
    const isPaused = useSelector(state => state.game.isPaused); // [新增] 获取暂停状态
    const gameClient = useGameClient();
    const dispatch = useDispatch();
    const lastTickRef = useRef(null);
    const latestGameDataRef = useRef(null);
    const hasGame = Boolean(gameData);

    useEffect(() => {
        latestGameDataRef.current = gameData;
    }, [gameData]);

    // Effect 1: 固定真实时间 tick，推进模拟时间。
    useEffect(() => {
        if (!hasGame) return undefined;

        const intervalId = window.setInterval(() => {
            if (isPaused) {
                lastTickRef.current = null;
                return;
            }
            const now = performance.now();
            const previous = lastTickRef.current ?? now;
            lastTickRef.current = now;
            dispatch(advanceSimulation(now - previous));
        }, SIMULATION_CLOCK_INTERVAL_MS);

        return () => window.clearInterval(intervalId);
    }, [dispatch, hasGame, isPaused]);

    // Effect 2: AI scheduler 将 ready faction 交给 AIServiceController。
    useEffect(() => {
        if (!gameData || !gameClient || isPaused) return;
        if (gameData.gameStatus !== 'realtime_running') return;

        const readyAiState = Object.values(gameData.aiStates ?? {}).find((aiState) =>
            aiState.status === 'ready' && !gameData.factions?.[aiState.factionId]?.isHuman,
        );
        if (!readyAiState) return;

        gameClient.processAiDecision?.(readyAiState.factionId, gameData);
    }, [gameData, gameClient, isPaused]);

    // Effect 3: 暴露轻量测试钩子，便于 Playwright 与开发时检查实时状态。
    useEffect(() => {
        if (!hasGame) return undefined;
        window.render_game_to_text = () => JSON.stringify({
            gameStatus: latestGameDataRef.current?.gameStatus,
            simulationTimeMs: latestGameDataRef.current?.simulationTimeMs,
            simulationSpeed: latestGameDataRef.current?.simulationSpeed,
            isPaused: latestGameDataRef.current?.isPaused,
            playableTerritoryCount: latestGameDataRef.current?.playableTerritoryIds?.length,
            mapDisplayTerritoryCount: latestGameDataRef.current?.mapDisplayTerritoryIds?.length,
            winner: latestGameDataRef.current?.winner?.id ?? null,
            startLocationConfig: latestGameDataRef.current?.startLocationConfig,
            startView: latestGameDataRef.current?.startView,
            territoryCount: Object.keys(latestGameDataRef.current?.territories ?? {}).length,
            aiStates: latestGameDataRef.current?.aiStates,
            operationCounts: {
                running: Object.values(latestGameDataRef.current?.operations ?? {}).filter((operation) => operation.status === 'running').length,
                queued: Object.values(latestGameDataRef.current?.operations ?? {}).filter((operation) => operation.status === 'queued').length,
                completed: Object.values(latestGameDataRef.current?.operations ?? {}).filter((operation) => operation.status === 'completed').length,
            },
            playerOperationFeedback: latestGameDataRef.current?.playerOperationFeedback ?? null,
            latestEvents: (latestGameDataRef.current?.worldEvents ?? []).slice(0, 5),
        }, null, 2);
        window.advanceTime = (ms) => dispatch(advanceSimulation(ms));
        return () => {
            delete window.render_game_to_text;
            delete window.advanceTime;
        }
    }, [dispatch, hasGame]);

    return null;
};

export default GameLoopController;
