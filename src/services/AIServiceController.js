/**
 * @file AIServiceController.js
 * @description 管理AI决策流程的单例控制器，包含详细的日志记录。
 */
import { getAIActions } from './llmService.js';
import { generatePromptForFaction } from '../game/promptGenerator.js';
import { markAiFailure, markAiThinking, submitAiDecision } from '../store/gameSlice.js';
import { showSnackbar } from '../store/uiSlice.js';
import { getModelIdentifier, getProviderLabel, normalizeAiConfig } from './aiProviders.js';
import { buildFallbackUnavailableReason, createFallbackDecision } from './aiFallbackDecision.js';

function normalizeResponseLanguage(language) {
    return language === 'en' ? 'en' : 'zh';
}

class AIController {
    store = null;
    aiConfigsWithKeys = {};
    inFlightFactionIds = new Set();
    responseLanguage = 'zh';

    init({dispatch, getState}) {
        if (this.store) return; // 避免重复初始化
        this.store = { dispatch, getState };
        console.log("[日志][AIServiceController] AI服务控制器已初始化。");
    }

    setAiConfigurations(configs) {
        this.aiConfigsWithKeys = configs;
        console.log("[日志][AIServiceController] 已接收并设置AI配置。");
    }

    getAiConfigurations() {
        return this.aiConfigsWithKeys;
    }

    setResponseLanguage(language) {
        this.responseLanguage = normalizeResponseLanguage(language);
        console.log(`[日志][AIServiceController] AI 自然语言输出偏好已切换为 ${this.responseLanguage}。`);
    }

    /**
     * 按需为AI生成回合决策。
     * 此方法由 GameClient 在GameLoopController检测到AI回合时调用。
     * @param {string} factionId - 需要决策的AI势力ID。
     * @param {object} gameState - 当前的游戏状态。
     */
    async generateRealtimeDecision(factionId, gameState) {
        if (!this.store) {
            console.error("[错误][AIServiceController] 尚未初始化，无法为AI生成回合。");
            return;
        }

        if (this.inFlightFactionIds.has(factionId)) {
            return;
        }

        this.inFlightFactionIds.add(factionId);
        await this.store.dispatch(markAiThinking(factionId));

        try {
            const currentFaction = gameState.factions[factionId];
            const rawAiConfig = this.aiConfigsWithKeys[factionId];
            const responseLanguage = this.responseLanguage;
            const factionName = currentFaction?.name ?? factionId;

            if (!rawAiConfig) {
                const fallbackDecision = createFallbackDecision(
                    factionId,
                    gameState,
                    buildFallbackUnavailableReason('config', factionName, responseLanguage),
                    responseLanguage,
                );
                await this.store.dispatch(submitAiDecision({ factionId, decision: fallbackDecision }));
                return;
            }

            const fullAiConfig = normalizeAiConfig(rawAiConfig);
            if (!fullAiConfig.apiKey) {
                const fallbackDecision = createFallbackDecision(
                    factionId,
                    gameState,
                    buildFallbackUnavailableReason('apiKey', factionName, responseLanguage),
                    responseLanguage,
                );
                await this.store.dispatch(submitAiDecision({ factionId, decision: fallbackDecision }));
                return;
            }

            const modelIdentifier = getModelIdentifier(fullAiConfig);
            const providerLabel = getProviderLabel(fullAiConfig);
            console.log(`[日志][AIServiceController] 正在为 ${currentFaction.name} 使用 ${providerLabel} / [${modelIdentifier}] 生成决策...`);

            const prompt = generatePromptForFaction(currentFaction, fullAiConfig, gameState, { responseLanguage });
            const aiPlan = await getAIActions(fullAiConfig, prompt);

            console.log(`[日志][AIServiceController] 成功从LLM获取到 ${currentFaction.name} 的实时 proposal batch。正在派发准入控制...`, aiPlan);
            await this.store.dispatch(submitAiDecision({ factionId, decision: aiPlan }));

        } catch (error) {
            const errorMessage = `为势力 ${factionId} 的AI决策生成失败: ${error.message}`;
            console.error(`[错误][AIServiceController] ${errorMessage}`);

            // 向用户显示一个非阻塞的错误通知
            this.store.dispatch(showSnackbar({ message: errorMessage, severity: 'error' }));

            await this.store.dispatch(markAiFailure({ factionId, errorMessage }));
        } finally {
            this.inFlightFactionIds.delete(factionId);
        }
    }

    async generateTurn(factionId, gameState) {
        return this.generateRealtimeDecision(factionId, gameState);
    }
}

// 导出单例
export const AIServiceController = new AIController();
