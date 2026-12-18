/**
 * @file src/services/GameLoopController.js
 * @description (修复) 控制器现在严格遵守全局 isPaused 状态，实现游戏流的暂停。
 */

import { useEffect, useRef } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { useGameClient } from '../hooks/useGameClient';
import { selectGameData } from '@silicon-hegemony/core/store/selectors.js';
import { advanceSimulation } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectReadyAiFactionIds } from '@silicon-hegemony/core/services/aiScheduler.js';
import { isMapInteractionClockSuspended } from '@silicon-hegemony/core/services/mapInteractionClock.js';
import { installGameLoopTestHooks } from '@silicon-hegemony/core/services/gameLoopTestHooks.js';

const SIMULATION_CLOCK_INTERVAL_MS = 1000;

const GameLoopController = () => {
    const gameData = useSelector(selectGameData);
    const isPaused = useSelector(state => state.game.isPaused); // [新增] 获取暂停状态
    const gameClient = useGameClient();
    const dispatch = useDispatch();
    const store = useStore();
    const lastTickRef = useRef(null);
    const latestGameDataRef = useRef(null);
    const manualAdvanceInFlightRef = useRef(false);
    const hasGame = Boolean(gameData);

    useEffect(() => {
        latestGameDataRef.current = gameData;
    }, [gameData]);

    // Effect 1: 固定真实时间 tick，推进模拟时间。
    useEffect(() => {
        if (!hasGame) return undefined;

        const intervalId = window.setInterval(() => {
            if (isPaused || manualAdvanceInFlightRef.current || isMapInteractionClockSuspended()) {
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
        if (window.__siliconHegemonySuspendAiSchedulerForTest) return;
        if (gameData.gameStatus !== 'realtime_running') return;

        const readyAiFactionIds = selectReadyAiFactionIds(gameData);
        if (readyAiFactionIds.length === 0) return;

        readyAiFactionIds.forEach((factionId) => {
            gameClient.processAiDecision?.(factionId, gameData);
        });
    }, [gameData, gameClient, isPaused]);

    useEffect(() => {
        if (!hasGame) return undefined;
        return installGameLoopTestHooks({
            dispatch,
            store,
            getGameData: () => store.getState().game?.game ?? latestGameDataRef.current,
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
