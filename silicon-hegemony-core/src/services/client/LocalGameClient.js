/**
 * @file LocalGameClient.js
 * @description GameClient的本地实现, 包含日志以区分其操作。
 */

import { GameClient } from './GameClient';
import { startGame as startGameThunk, resetGame as resetGameAction, gameLoadedFromSave } from '../../store/gameSlice';
import { AIServiceController } from '../../ai/runtime/AIServiceController.js';
import { getSaveSlot } from '../saveGameStorage.js';

export class LocalGameClient extends GameClient {
    constructor(dispatch, getState, options = {}) {
        super(dispatch, getState);
        this.onExitToMainMenu = options.onExitToMainMenu ?? null;
        this.onLoadLanguage = options.onLoadLanguage ?? null;
        AIServiceController.init({ dispatch, getState });
        console.log('[日志][LocalClient] 本地游戏客户端已初始化。');
    }

    setAiConfigurations(configs) {
        console.log('[日志][LocalClient] 正在设置AI配置。');
        AIServiceController.setAiConfigurations(configs);
    }

    getAiConfigurations() {
        return AIServiceController.getAiConfigurations();
    }

    updateGlobalAiRuntimeOptions(patch) {
        return AIServiceController.updateGlobalRuntimeOptions(patch);
    }

    startGame(setupConfig) {
        AIServiceController.resetSession();
        console.log('[日志][LocalClient] 正在派发 startGame Thunk...');
        this.dispatch(startGameThunk(setupConfig));
    }

    resetGame() {
        AIServiceController.resetSession();
        console.log('[日志][LocalClient] 正在派发 resetGame Action...');
        this.dispatch(resetGameAction());
    }

    async loadSavedGame(slotIdOrPayload) {
        const payload = typeof slotIdOrPayload === 'string'
            ? (await getSaveSlot(slotIdOrPayload))?.payload
            : slotIdOrPayload?.payload ?? slotIdOrPayload;

        if (!payload?.game) {
            throw new Error('存档不存在或已经损坏。');
        }

        console.log('[日志][LocalClient] 正在读取本地存档。');
        this.dispatch(gameLoadedFromSave(payload));
        AIServiceController.resetSession();
        AIServiceController.setAiConfigurations(payload.aiConfigurations ?? {});
        if (payload.language) {
            this.onLoadLanguage?.(payload.language);
        }
    }

    exitToMainMenu() {
        AIServiceController.resetSession();
        console.log('[日志][LocalClient] 正在退出到主菜单。');
        this.dispatch(resetGameAction());
        this.onExitToMainMenu?.();
    }

    setSimulationSpeed(speed) {
        console.log(`[日志][LocalClient] 模拟速度已请求设置为 ${speed}。(由GameLoopController的状态变化驱动)`);
    }

    /**
     * @override
     * 对于本地客户端，实时制调度意味着不同 AI 势力之间并发执行、单势力内部严格串行排队生成决策。
     */
    processAiDecision(factionId, gameState) {
        const currentFaction = gameState?.factions[factionId];
        if (gameState?.gameStatus === 'realtime_running' && currentFaction) {
            console.log(`[日志][LocalClient] 实时调度 ${currentFaction.name} 进入势力串行/跨势力并发AI决策通道。`);
            AIServiceController.generateRealtimeDecision(factionId, gameState);
        }
    }

    processNextTurn(factionId, gameState) {
        this.processAiDecision(factionId, gameState);
    }

    /**
     * @override
     * 旧回合完成入口已停用；玩家操作现在通过实时 proposal/admission 链路提交。
     */
    completeTurn(factionId) {
        console.warn(`[警告][LocalClient] completeTurn(${factionId}) 已停用：当前为实时制模拟。`);
    }
}
