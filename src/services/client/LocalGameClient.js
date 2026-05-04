/**
 * @file LocalGameClient.js
 * @description GameClient的本地实现, 包含日志以区分其操作。
 */

import { GameClient } from './GameClient';
// [修改] 导入新的 Thunks 和 Actions
import { startGame as startGameThunk, resetGame as resetGameAction, gameLoadedFromSave } from '../../store/gameSlice';
import { AIServiceController } from '../AIServiceController.js';
import { getSaveSlot } from '../saveGameStorage.js';

export class LocalGameClient extends GameClient {

    constructor(dispatch, getState, options = {}) {
        super(dispatch, getState);
        this.onExitToMainMenu = options.onExitToMainMenu ?? null;
        this.onLoadLanguage = options.onLoadLanguage ?? null;
        // 在客户端初始化时，也初始化AI服务控制器
        AIServiceController.init({ dispatch, getState });
        console.log("[日志][LocalClient] 本地游戏客户端已初始化。");
    }

    setAiConfigurations(configs) {
        console.log("[日志][LocalClient] 正在设置AI配置。");
        AIServiceController.setAiConfigurations(configs);
    }

    getAiConfigurations() {
        return AIServiceController.getAiConfigurations();
    }

    startGame(setupConfig) {
        console.log("[日志][LocalClient] 正在派发 startGame Thunk...");
        this.dispatch(startGameThunk(setupConfig));
    }

    resetGame() {
        console.log("[日志][LocalClient] 正在派发 resetGame Action...");
        this.dispatch(resetGameAction());
    }

    loadSavedGame(slotIdOrPayload) {
        const payload = typeof slotIdOrPayload === 'string'
            ? getSaveSlot(slotIdOrPayload)?.payload
            : slotIdOrPayload?.payload ?? slotIdOrPayload;

        if (!payload?.game) {
            throw new Error('存档不存在或已经损坏。');
        }

        console.log("[日志][LocalClient] 正在读取本地存档。");
        AIServiceController.setAiConfigurations(payload.aiConfigurations ?? {});
        if (payload.language) {
            this.onLoadLanguage?.(payload.language);
        }
        this.dispatch(gameLoadedFromSave(payload));
    }

    exitToMainMenu() {
        console.log("[日志][LocalClient] 正在退出到主菜单。");
        this.dispatch(resetGameAction());
        this.onExitToMainMenu?.();
    }

    setSimulationSpeed(speed) {
        console.log(`[日志][LocalClient] 模拟速度已请求设置为 ${speed}。(由GameLoopController的状态变化驱动)`);
    }

    /**
     * @override
     * 对于本地客户端，实时制调度意味着调用AI服务生成 proposal batch。
     */
    processAiDecision(factionId, gameState) {
        const currentFaction = gameState?.factions[factionId];
        if(gameState?.gameStatus === 'realtime_running' && currentFaction) {
            console.log(`[日志][LocalClient] 实时调度 ${currentFaction.name} 进入AI思考。`);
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
