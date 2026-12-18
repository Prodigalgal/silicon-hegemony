/**
 * @file AIServiceController.js
 * @description 管理AI决策流程的单例控制器：不同AI势力之间并发执行，单个AI势力内部采用严格串行 FIFO 队列与会话隔离，包含详细日志与实时流式进度遥测。
 */
import { getAIActionsWithMeta } from '../endpoint/llmService.js';
import { createTimeoutError } from '../endpoint/llmErrors.js';
import { generatePromptForFaction } from '../context/promptGenerator.js';
import { aiLiveProgressBatchUpdated, markAiFailure, markAiThinking, submitAiDecision } from '../../store/gameSlice.js';
import {
    getModelIdentifier,
    getProviderLabel,
    isMcpTokenMode,
    normalizeAiConfig,
    normalizeAiTimeoutSec,
} from '../endpoint/aiProviders.js';
import { buildFallbackUnavailableReason, createFallbackDecision } from './aiFallbackDecision.js';
import { isLocalFactionPlannerEnabled, isLlmStrategyEnabled } from '../policy/aiControlSwitches.js';
import { buildFactionPlanOptions, issueFactionPlanSelection } from '../strategy/factionPlanOptions.js';
import { buildEndpointReviewKey, isSameAiEndpoint, runAiEndpointRequest, shouldReviewEndpoint } from '../endpoint/aiEndpointRequest.js';
import { getOnlineActionBridge } from '../../services/client/onlineActionBridge.js';
import { findFactionEndpointConfiguration } from './factionEndpointConfiguration.js';
import { normalizeResponseLanguage } from '../policy/responseLanguage.js';

export const DEFAULT_LLM_FALLBACK_FAILURE_THRESHOLD = 3;

export function isFatalLlmUnavailableError(error) {
    const status = Number(error?.status ?? error?.cause?.status);
    if (status === 401 || status === 403 || status === 404) {
        return true;
    }
    const msg = `${error?.message || ''}`;
    return /API Key|Gateway Client Token|模型名称不能为空|接口地址不能为空|invalid_api_key|incorrect api key|insufficient_quota|account.*deactivated|unauthorized|forbidden/i.test(msg);
}

export function isLlmDecisionEnabled(rawAiConfig) {
    return normalizeAiConfig(rawAiConfig).llmEnabled !== false;
}

export function sanitizeAiErrorMessage(message, aiConfig = null) {
    let text = String(message ?? '');
    if (!text) return '';
    const secrets = [
        aiConfig?.apiKey,
        aiConfig?.gatewayClientKey,
        aiConfig?.mcpToken,
        aiConfig?.mcpBridgeSecret,
    ];
    for (const secret of secrets) {
        const clean = typeof secret === 'string' ? secret.trim() : '';
        if (clean.length >= 6) {
            text = text.split(clean).join('[REDACTED]');
        }
    }
    return text
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
        .replace(/([?&](?:token|apiKey|api_key|bridgeSecret)=)[^&\s]+/gi, '$1[REDACTED]')
        .replace(/\b(?:sk|ek|shm|mcps)-[A-Za-z0-9_-]{4,}/g, '[REDACTED]');
}

class AIController {
    store = null;
    aiConfigsWithKeys = {};
    factionQueues = new Map();
    drainingFactionIds = new Map();
    inFlightFactionIds = new Set();
    queuedFactionIds = new Set();
    sessionEpoch = 0;
    consecutiveFailuresByFactionId = new Map();
    endpointReviewsByFactionId = new Map();
    llmFallbackFailureThreshold = DEFAULT_LLM_FALLBACK_FAILURE_THRESHOLD;
    pendingLiveProgressByFactionId = new Map();
    liveProgressFlushTimer = null;
    liveProgressFlushIntervalMs = 1000;
    stateDispatchQueue = Promise.resolve();
    responseLanguage = 'zh';
    maxConcurrentLlmRequests = 10;
    activeLlmRequestCount = 0;
    llmSlotWaitQueue = [];
    activeAbortControllers = new Map();
    activeStartedWallMsByFactionId = new Map();
    hardDecisionWatchdogMs = null;

    constructor({ decisionRunner = getAIActionsWithMeta, getActionBridge = getOnlineActionBridge } = {}) {
        this.defaultDecisionRunner = decisionRunner;
        this.decisionRunner = decisionRunner;
        this.getActionBridge = getActionBridge;
    }

    init({ dispatch, getState }) {
        this.store = { dispatch, getState };
        console.log('[日志][AIServiceController] AI服务控制器已初始化。');
    }

    setDecisionRunner(runner) {
        this.decisionRunner = typeof runner === 'function' ? runner : this.defaultDecisionRunner;
    }

    flushPendingLiveProgress() {
        if (this.liveProgressFlushTimer) {
            clearTimeout(this.liveProgressFlushTimer);
            this.liveProgressFlushTimer = null;
        }
        if (!this.store || this.pendingLiveProgressByFactionId.size === 0) {
            return;
        }
        const batch = Object.fromEntries(this.pendingLiveProgressByFactionId);
        this.pendingLiveProgressByFactionId.clear();
        this.store.dispatch(aiLiveProgressBatchUpdated(batch));
        const onlineBridge = this.getActionBridge();
        if (onlineBridge?.isOnline) {
            onlineBridge.publishAiLiveProgress?.(batch);
        }
    }

    queueLiveProgress(factionId, patch = {}, { immediate = false } = {}) {
        if (!factionId || !patch || typeof patch !== 'object') {
            return;
        }
        const prev = this.pendingLiveProgressByFactionId.get(factionId);
        this.pendingLiveProgressByFactionId.set(factionId, prev ? { ...prev, ...patch } : { ...patch });
        if (immediate) {
            this.flushPendingLiveProgress();
            return;
        }
        if (!this.liveProgressFlushTimer) {
            this.liveProgressFlushTimer = setTimeout(() => {
                this.liveProgressFlushTimer = null;
                this.flushPendingLiveProgress();
            }, this.liveProgressFlushIntervalMs);
        }
    }

    resetSession() {
        this.sessionEpoch += 1;
        if (this.liveProgressFlushTimer) {
            clearTimeout(this.liveProgressFlushTimer);
            this.liveProgressFlushTimer = null;
        }
        this.pendingLiveProgressByFactionId.clear();
        for (const controller of this.activeAbortControllers.values()) {
            try {
                controller?.abort?.(createTimeoutError());
            } catch {
                // ignore abort errors during session reset
            }
        }
        this.activeAbortControllers.clear();
        this.activeStartedWallMsByFactionId.clear();
        while (this.llmSlotWaitQueue.length > 0) {
            const waiter = this.llmSlotWaitQueue.shift();
            waiter?.(false);
        }
        this.activeLlmRequestCount = 0;
        for (const queue of this.factionQueues.values()) {
            while (queue.length > 0) {
                const dropped = queue.shift();
                dropped?.resolve?.({ skipped: true, reason: 'session_reset' });
            }
        }
        this.factionQueues.clear();
        this.queuedFactionIds.clear();
        this.inFlightFactionIds.clear();
        this.drainingFactionIds.clear();
        this.consecutiveFailuresByFactionId.clear();
        this.endpointReviewsByFactionId.clear();
    }

    isFactionBusy(factionId) {
        if (!factionId) return false;
        return (
            this.inFlightFactionIds.has(factionId)
            || this.queuedFactionIds.has(factionId)
            || this.drainingFactionIds.has(factionId)
        );
    }

    _acquireLlmSlot(epoch) {
        if (epoch !== this.sessionEpoch) {
            return Promise.resolve(false);
        }
        const limit = Math.max(1, Number(this.maxConcurrentLlmRequests) || 10);
        if (this.activeLlmRequestCount < limit) {
            this.activeLlmRequestCount += 1;
            return Promise.resolve(true);
        }
        return new Promise((resolve) => {
            this.llmSlotWaitQueue.push((granted) => {
                if (!granted || epoch !== this.sessionEpoch) {
                    if (granted) {
                        this._releaseLlmSlot();
                    }
                    resolve(false);
                    return;
                }
                resolve(true);
            });
        });
    }

    _releaseLlmSlot() {
        while (this.llmSlotWaitQueue.length > 0) {
            const nextWaiter = this.llmSlotWaitQueue.shift();
            if (typeof nextWaiter === 'function') {
                nextWaiter(true);
                return;
            }
        }
        this.activeLlmRequestCount = Math.max(0, this.activeLlmRequestCount - 1);
    }

    async forceResetThinkingFaction(factionId, reason = 'AI 思考超时或挂起，已强制重置并切换本地规则保底决策') {
        if (!this.store || !factionId) {
            return { reset: false, reason: 'unavailable' };
        }
        const activeController = this.activeAbortControllers.get(factionId);
        const epoch = this.sessionEpoch;
        if (activeController) {
            this.activeAbortControllers.delete(factionId);
            try {
                activeController.abort(createTimeoutError(reason));
            } catch {
                // ignore
            }
        }
        this.activeStartedWallMsByFactionId.delete(factionId);
        this.pendingLiveProgressByFactionId.delete(factionId);
        const queue = this.factionQueues.get(factionId);
        if (queue) {
            while (queue.length > 0) {
                const dropped = queue.shift();
                dropped?.resolve?.({ skipped: true, reason: 'forced_reset' });
            }
            this.factionQueues.delete(factionId);
        }
        this.queuedFactionIds.delete(factionId);
        this.inFlightFactionIds.delete(factionId);
        this.drainingFactionIds.delete(factionId);

        const gameState = this.store.getState?.()?.game?.game;
        const faction = gameState?.factions?.[factionId];
        if (!gameState || !faction || faction.isHuman || faction.isDefeated) {
            return { reset: false, reason: 'inactive_faction' };
        }
        const rawAiConfig = this.resolveFactionAiConfig(factionId, gameState);
        const fullAiConfig = rawAiConfig ? normalizeAiConfig(rawAiConfig) : null;
        const plannedModel = fullAiConfig ? getModelIdentifier(fullAiConfig) : null;
        const plannedProviderLabel = fullAiConfig ? getProviderLabel(fullAiConfig) : null;
        const startedWall = Number(gameState?.aiStates?.[factionId]?.activeRequest?.startedAtWallMs || 0);
        const latencyMs = startedWall > 0 ? Math.max(0, Date.now() - startedWall) : 0;

        const safeReason = sanitizeAiErrorMessage(reason, fullAiConfig);
        try {
            await this.submitFallbackDecision(
                factionId,
                gameState,
                safeReason,
                this.responseLanguage,
                {
                    kind: 'requestFailed',
                    aiConfig: fullAiConfig,
                    errorMessage: safeReason,
                    model: plannedModel,
                    providerLabel: plannedProviderLabel,
                    latencyMs,
                    isCurrent: () => epoch === this.sessionEpoch && !this.drainingFactionIds.has(factionId),
                },
            );
            return { reset: true, factionId, source: 'fallback' };
        } catch (fallbackErr) {
            await this.enqueueStateDispatch(() =>
                this.store.dispatch(markAiFailure({
                    factionId,
                    errorMessage: `${safeReason} (${sanitizeAiErrorMessage(fallbackErr?.message || 'fallback failed', fullAiConfig)})`,
                })),
            );
            return { reset: true, factionId, source: 'error' };
        }
    }

    resolveFactionThinkingTimeoutWallMs(factionId, explicitMaxThinkingWallMs = null) {
        if (Number.isFinite(explicitMaxThinkingWallMs) && explicitMaxThinkingWallMs > 0) {
            return explicitMaxThinkingWallMs;
        }
        if (Number.isFinite(this.hardDecisionWatchdogMs) && this.hardDecisionWatchdogMs > 0) {
            return this.hardDecisionWatchdogMs + 10_000;
        }
        const rawCfg = this.resolveFactionAiConfig(factionId);
        const configuredTimeoutSec = normalizeAiTimeoutSec(rawCfg?.timeoutSec);
        return Math.max(35_000, configuredTimeoutSec * 1000 + 30_000);
    }

    reconcileStuckThinkingFactions(gameState, {
        nowWallMs = Date.now(),
        orphanGraceMs = 3500,
        maxThinkingWallMs = null,
        factionFilter = null,
    } = {}) {
        if (!this.store) return [];
        const currentGame = gameState ?? this.store.getState?.()?.game?.game;
        if (!currentGame || currentGame.gameStatus !== 'realtime_running') {
            return [];
        }
        const recoveredFactionIds = [];
        for (const aiState of Object.values(currentGame.aiStates || {})) {
            if (!aiState || aiState.status !== 'thinking') continue;
            const factionId = aiState.factionId;
            if (typeof factionFilter === 'function' && !factionFilter(factionId)) continue;
            if (isMcpTokenMode(this.resolveFactionAiConfig(factionId, currentGame))) continue;
            const faction = currentGame.factions?.[factionId];
            if (!faction || faction.isHuman || faction.isDefeated) continue;

            const startedWall = this.activeStartedWallMsByFactionId.get(factionId)
                ?? Number(aiState.activeRequest?.startedAtWallMs || 0);
            const elapsedWall = startedWall > 0
                ? Math.max(0, nowWallMs - startedWall)
                : Number.POSITIVE_INFINITY;
            const simElapsed = Math.max(
                0,
                (Number(currentGame.simulationTimeMs) || 0) - (Number(aiState.startedThinkingAtMs) || 0),
            );
            const busy = this.isFactionBusy(factionId);
            const effectiveMaxWallMs = this.resolveFactionThinkingTimeoutWallMs(factionId, maxThinkingWallMs);
            const isOrphaned = !busy && (elapsedWall >= orphanGraceMs || simElapsed >= 4000);
            // LLM 耗时属于真实物理墙钟时间，绝不按倍速后的游戏内 simElapsed 提前强杀
            const isTimedOut = elapsedWall >= effectiveMaxWallMs;

            if (isOrphaned || isTimedOut) {
                recoveredFactionIds.push(factionId);
                const reason = isOrphaned
                    ? `${faction.name || factionId} 思考协程在热重载或异常后失联（已持续 ${Math.round(Number.isFinite(elapsedWall) ? elapsedWall / 1000 : simElapsed / 1000)}s），已自动恢复并执行保底决策`
                    : `${faction.name || factionId} LLM 思考超过安全时限（${Math.round(Number.isFinite(elapsedWall) ? elapsedWall / 1000 : effectiveMaxWallMs / 1000)}s），已自动中断并执行保底决策`;
                console.warn(`[自愈][AIServiceController] ${reason}`);
                void this.forceResetThinkingFaction(factionId, reason);
            }
        }
        return recoveredFactionIds;
    }

    getQueueSnapshot() {
        const inFlightFactionIds = [...this.inFlightFactionIds];
        const queueLengthsByFactionId = Object.fromEntries(
            [...this.factionQueues.entries()].map(([id, queue]) => [id, queue.length]),
        );
        return {
            activeFactionId: inFlightFactionIds[0] ?? null,
            activeFactionIds: inFlightFactionIds,
            queuedFactionIds: [...this.queuedFactionIds],
            inFlightFactionIds,
            queueLengthsByFactionId,
        };
    }

    setAiConfigurations(configs) {
        this.aiConfigsWithKeys = configs ? { ...configs } : {};
        this.syncInheritedFactionConfigurations();
        this.abortSupersededEndpointRequests();
        console.log('[日志][AIServiceController] 已接收并设置AI配置。');
    }

    getAiConfigurations() {
        this.syncInheritedFactionConfigurations();
        return this.aiConfigsWithKeys;
    }

    /**
     * 解析势力（含多代叛变/分裂子势力）应使用的 AI 指挥端点配置：
     * 1. 若自身已有显式配置（非自动继承快照），直接使用；
     * 2. 若属于叛变/分裂产生的新阵营，沿 inheritedAiEndpointFrom -> parentFactionId -> rootOriginFactionId
     *    自动继承原阵营的完整 AI 指挥端点（Base URL、Provider、Model、API Key、推理强度、超时等）并同步缓存！
     */
    resolveFactionAiConfig(factionId, gameState = null) {
        const direct = this.aiConfigsWithKeys?.[factionId];
        const liveState = gameState ?? this.store?.getState?.()?.game?.game ?? null;
        const config = findFactionEndpointConfiguration(this.aiConfigsWithKeys, liveState?.factions, factionId);
        if (config && config !== direct) {
            this.aiConfigsWithKeys[factionId] = config;
        }
        return config;
    }

    /**
     * 显式令分裂出的新阵营继承原阵营的 AI 指挥端点配置。
     */
    inheritFactionConfiguration(rebelFactionId, sourceFactionId, overrides = {}) {
        if (!rebelFactionId || !sourceFactionId) return null;
        const sourceCfg = this.resolveFactionAiConfig(sourceFactionId);
        if (!sourceCfg) return null;
        const rootSource = sourceCfg._inheritedFrom || sourceFactionId;
        const inherited = {
            ...sourceCfg,
            ...(overrides && typeof overrides === 'object' ? overrides : {}),
            _inheritedFrom: rootSource,
        };
        this.aiConfigsWithKeys = {
            ...(this.aiConfigsWithKeys || {}),
            [rebelFactionId]: inherited,
        };
        return inherited;
    }

    /**
     * 扫描当前战局中的所有叛变/分裂阵营，自动补齐或刷新它们从原阵营继承的 AI 指挥端点。
     */
    syncInheritedFactionConfigurations(gameState = null) {
        const liveState = gameState ?? this.store?.getState?.()?.game?.game ?? null;
        const factions = liveState?.factions;
        if (!factions || typeof factions !== 'object') return 0;
        let synced = 0;
        for (const fid of Object.keys(factions)) {
            const f = factions[fid];
            if (!f || f.isHuman || (!f.isRebelFaction && !f.inheritedAiEndpointFrom && !f.parentFactionId)) continue;
            const resolved = this.resolveFactionAiConfig(fid, liveState);
            if (resolved) synced += 1;
        }
        return synced;
    }

    updateFactionConfiguration(factionId, patch = {}) {
        if (!factionId || !patch || typeof patch !== 'object') {
            return this.aiConfigsWithKeys;
        }
        const prev = this.aiConfigsWithKeys?.[factionId] || {};
        this.aiConfigsWithKeys = {
            ...(this.aiConfigsWithKeys || {}),
            [factionId]: normalizeAiConfig({ ...prev, ...patch }),
        };
        this.abortSupersededEndpointRequests();
        return this.aiConfigsWithKeys;
    }

    abortSupersededEndpointRequests() {
        const state = this.store?.getState?.()?.game?.game;
        if (!state?.pixelSandboxEnabled) return;
        for (const [factionId, controller] of this.activeAbortControllers) {
            const requested = this.endpointReviewsByFactionId.get(factionId)?.config;
            if (!requested) continue;
            const latest = this.resolveFactionAiConfig(factionId, state);
            if (!latest || !isSameAiEndpoint(normalizeAiConfig(latest), requested)) controller.abort(new Error('endpoint_changed'));
        }
    }

    updateGlobalRuntimeOptions(patch = {}) {
        const next = {};
        Object.entries(this.aiConfigsWithKeys || {}).forEach(([id, cfg]) => {
            next[id] = normalizeAiConfig({ ...cfg, ...patch });
        });
        this.aiConfigsWithKeys = next;
        console.log('[日志][AIServiceController] 已实时更新全部 AI 运行时思考强度/超时参数。', patch);
        return this.aiConfigsWithKeys;
    }

    setResponseLanguage(language) {
        this.responseLanguage = normalizeResponseLanguage(language);
        console.log(`[日志][AIServiceController] AI 自然语言输出偏好已切换为 ${this.responseLanguage}。`);
    }

    enqueueStateDispatch(dispatchTask) {
        const queuedTask = this.stateDispatchQueue.then(dispatchTask, dispatchTask);
        this.stateDispatchQueue = queuedTask.catch(() => {});
        return queuedTask;
    }

    canApplyFactionDecision(root, factionId, gameState = root?.game?.game) {
        const faction = gameState?.factions?.[factionId];
        const authorized = !root?.room?.isOnline
            || (this.getActionBridge()?.isMyAiResponsibility?.(factionId) ?? root.room.isHost);
        return Boolean(gameState?.gameStatus === 'realtime_running' && faction && !faction.isHuman
            && !faction.isDefeated && !faction.eliminated && authorized);
    }

    async submitFallbackDecision(factionId, gameState, reason, responseLanguage, fallbackMeta = {}) {
        const aiMeta = {
            source: ['disabled', 'review_interval'].includes(fallbackMeta.kind) ? 'local_rule' : 'fallback',
            fallbackKind: fallbackMeta.kind || 'config',
            fallbackError: fallbackMeta.errorMessage || null,
            model: fallbackMeta.model || null,
            providerLabel: fallbackMeta.providerLabel || null,
            reasoningEffort: null,
            thinkingTrace: '',
            latencyMs: Number.isFinite(fallbackMeta.latencyMs) ? fallbackMeta.latencyMs : 0,
        };
        await this.enqueueStateDispatch(() => {
            if (fallbackMeta.isCurrent && !fallbackMeta.isCurrent()) return;
            const root = this.store.getState?.();
            const liveState = root?.game?.game ?? gameState;
            if (!this.canApplyFactionDecision(root, factionId, liveState)
                || isMcpTokenMode(this.resolveFactionAiConfig(factionId, liveState))) return;
            if (liveState.pixelSandboxEnabled && !isLocalFactionPlannerEnabled(liveState)) {
                return this.store.dispatch(markAiFailure({ factionId, errorMessage: reason }));
            }
            const decision = createFallbackDecision(factionId, liveState, reason, responseLanguage, {
                aiConfig: fallbackMeta.aiConfig ?? null,
            });
            return this.store.dispatch(submitAiDecision({ factionId, decision, aiMeta: {
                ...aiMeta, recordLocalCivicReview: Boolean(root && !root.room?.isOnline && aiMeta.source === 'local_rule'),
            } }));
        });
    }

    /**
     * 按需为AI生成实时决策：不同 AI 势力之间并发执行，同一 AI 势力内部严格串行排队。
     * 同势力默认已在执行或已排队时直接去重跳过；若显式传入 `{ queueIfBusy: true }`，则在当前请求完成后串行衔接执行（默认仍受 cooldown 状态约束，除非显式传 `ignoreCooldown: true`）。
     */
    generateRealtimeDecision(factionId, gameState, options = {}) {
        if (!this.store) {
            console.error('[错误][AIServiceController] 尚未初始化，无法为AI生成回合。');
            return Promise.resolve({ skipped: true, reason: 'uninitialized' });
        }

        if (isMcpTokenMode(this.resolveFactionAiConfig(factionId, gameState))) {
            return Promise.resolve({ skipped: true, reason: 'mcp_controlled' });
        }

        if (this.queuedFactionIds.has(factionId)) {
            return Promise.resolve({ skipped: true, reason: 'already_queued_or_inflight' });
        }

        if (this.inFlightFactionIds.has(factionId) && !options?.queueIfBusy) {
            return Promise.resolve({ skipped: true, reason: 'already_queued_or_inflight' });
        }

        const epoch = this.sessionEpoch;
        return new Promise((resolve) => {
            let queue = this.factionQueues.get(factionId);
            if (!queue) {
                queue = [];
                this.factionQueues.set(factionId, queue);
            }
            queue.push({
                factionId,
                fallbackGameState: gameState,
                epoch,
                ignoreCooldown: Boolean(options?.ignoreCooldown),
                resolve,
            });
            this.queuedFactionIds.add(factionId);
            this._drainFactionQueue(factionId, epoch);
        });
    }

    async _drainFactionQueue(factionId, workerEpoch) {
        if (this.drainingFactionIds.has(factionId)) {
            return;
        }
        const drain = Symbol();
        this.drainingFactionIds.set(factionId, drain);
        const isCurrent = () => workerEpoch === this.sessionEpoch && this.drainingFactionIds.get(factionId) === drain;
        try {
            while (isCurrent()) {
                const queue = this.factionQueues.get(factionId);
                if (!queue || queue.length === 0) {
                    break;
                }
                const item = queue.shift();
                if (queue.length === 0) {
                    this.queuedFactionIds.delete(factionId);
                    this.factionQueues.delete(factionId);
                }
                if (!item) {
                    continue;
                }
                await this._executeFactionDecision(item, isCurrent);
            }
        } finally {
            if (isCurrent()) {
                this.drainingFactionIds.delete(factionId);
                if ((this.factionQueues.get(factionId)?.length ?? 0) > 0) {
                    this._drainFactionQueue(factionId, workerEpoch);
                }
            }
        }
    }

    async _executeFactionDecision({ factionId, fallbackGameState, epoch, ignoreCooldown = false, resolve }, isCurrent) {
        const resolveCancelled = () => resolve({ skipped: true, reason: epoch === this.sessionEpoch ? 'forced_reset' : 'session_reset' });
        if (!isCurrent()) {
            resolveCancelled();
            return;
        }

        const root = this.store.getState?.();
        const gameState = root?.game?.game ?? fallbackGameState;
        const currentFaction = gameState?.factions?.[factionId];
        if (!this.canApplyFactionDecision(root, factionId, gameState)) {
            resolve({ skipped: true, reason: 'inactive_faction' });
            return;
        }

        const currentAiState = gameState.aiStates?.[factionId];
        if (currentAiState && (currentAiState.status === 'defeated' || (!ignoreCooldown && currentAiState.status === 'cooldown'))) {
            resolve({ skipped: true, reason: currentAiState.status });
            return;
        }

        const startedAt = performance.now();
        const rawAiConfig = this.resolveFactionAiConfig(factionId, gameState);
        if (isMcpTokenMode(rawAiConfig)) {
            resolve({ skipped: true, reason: 'mcp_controlled' });
            return;
        }
        const useEndpointPlans = Boolean(gameState.pixelSandboxEnabled);
        const responseLanguage = this.responseLanguage;
        const factionName = currentFaction?.name ?? factionId;
        const fullAiConfig = rawAiConfig ? normalizeAiConfig(rawAiConfig) : null;
        const willUseLlm = Boolean(
            rawAiConfig
            && isLlmStrategyEnabled(gameState)
            && isLlmDecisionEnabled(fullAiConfig)
            && fullAiConfig.apiKey,
        );
        const plannedModel = fullAiConfig ? getModelIdentifier(fullAiConfig) : null;
        const plannedProviderLabel = fullAiConfig ? getProviderLabel(fullAiConfig) : null;
        const thinkingMeta = willUseLlm
            ? {
                source: 'llm',
                model: plannedModel,
                providerLabel: plannedProviderLabel,
                reasoningEffort: fullAiConfig.reasoningEffort,
                startedAtWallMs: Date.now(),
                stage: 'building_prompt',
                attempt: 1,
                maxAttempts: 5,
            }
            : {
                source: 'local_rule',
                model: null,
                providerLabel: null,
                reasoningEffort: null,
                startedAtWallMs: Date.now(),
                stage: 'local_rule',
                attempt: 1,
                maxAttempts: 1,
            };

        this.inFlightFactionIds.add(factionId);
        this.activeStartedWallMsByFactionId.set(factionId, thinkingMeta.startedAtWallMs);
        const markResult = await this.enqueueStateDispatch(() => isCurrent()
            && this.store.dispatch(markAiThinking({ factionId, meta: thinkingMeta })));
        if (markResult?.type?.endsWith('/rejected')) {
            console.error('[错误][AIServiceController] markAiThinking 派发被拒绝:', markResult.payload || markResult.error);
        }

        let lastStage = thinkingMeta.stage;
        const emitProgress = (patch = {}) => {
            if (!isCurrent() || abortController?.signal.aborted) {
                return;
            }
            const stageChanged = Boolean(patch.stage && patch.stage !== lastStage);
            if (patch.stage) {
                lastStage = patch.stage;
            }
            this.queueLiveProgress(factionId, patch, { immediate: stageChanged });
        };

        let llmSlotAcquired = false;
        let abortController = null;

        try {
            if (willUseLlm && this.inFlightFactionIds.size > 1) {
                await new Promise((yieldResolve) => setTimeout(yieldResolve, 0));
                if (!isCurrent()) {
                    resolveCancelled();
                    return;
                }
            }
            // Check the deliberate local-only switch before treating a missing provider as a failure.
            if (!isLlmStrategyEnabled(gameState) || (rawAiConfig && !isLlmDecisionEnabled(fullAiConfig))) {
                if (isCurrent()) {
                    await this.submitFallbackDecision(
                        factionId,
                        this.store.getState?.()?.game?.game ?? gameState,
                        buildFallbackUnavailableReason('disabled', factionName, responseLanguage),
                        responseLanguage,
                        {
                            kind: 'disabled',
                            isCurrent,
                            aiConfig: fullAiConfig,
                            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
                        },
                    );
                }
                resolve({ ok: true, source: 'local_rule' });
                return;
            }

            if (!rawAiConfig) {
                if (isCurrent()) {
                    await this.submitFallbackDecision(
                        factionId,
                        this.store.getState?.()?.game?.game ?? gameState,
                        buildFallbackUnavailableReason('config', factionName, responseLanguage),
                        responseLanguage,
                        {
                            kind: 'config',
                            isCurrent,
                            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
                        },
                    );
                }
                resolve({ ok: true, source: 'fallback' });
                return;
            }

            if (!fullAiConfig.apiKey) {
                if (isCurrent()) {
                    await this.submitFallbackDecision(
                        factionId,
                        this.store.getState?.()?.game?.game ?? gameState,
                        buildFallbackUnavailableReason('apiKey', factionName, responseLanguage),
                        responseLanguage,
                        {
                            kind: 'apiKey',
                            isCurrent,
                            aiConfig: fullAiConfig,
                            model: plannedModel,
                            providerLabel: plannedProviderLabel,
                            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
                        },
                    );
                }
                resolve({ ok: true, source: 'fallback' });
                return;
            }

            llmSlotAcquired = await this._acquireLlmSlot(epoch);
            if (!llmSlotAcquired || !isCurrent()) {
                resolveCancelled();
                return;
            }

            const activeStartedWallMs = Date.now();
            this.activeStartedWallMsByFactionId.set(factionId, activeStartedWallMs);
            abortController = new AbortController();
            this.activeAbortControllers.set(factionId, abortController);
            emitProgress({ stage: 'connecting', startedAtWallMs: activeStartedWallMs });

            console.log(`[日志][AIServiceController] 正在为 ${currentFaction.name} 使用 ${plannedProviderLabel} / [${plannedModel}] 生成决策...`);

            const latestRootForPrompt = this.store.getState?.();
            const latestGameStateForPrompt = latestRootForPrompt?.game?.game ?? gameState;
            if (!this.canApplyFactionDecision(latestRootForPrompt, factionId, latestGameStateForPrompt)) {
                resolve({ skipped: true, reason: 'authority_changed' });
                return;
            }
            const configForPrompt = this.resolveFactionAiConfig(factionId, latestGameStateForPrompt);
            if (!configForPrompt || !isLlmStrategyEnabled(latestGameStateForPrompt)
                || !isSameAiEndpoint(normalizeAiConfig(configForPrompt), fullAiConfig)) throw new Error('endpoint_changed');
            const latestFactionForPrompt = latestGameStateForPrompt?.factions?.[factionId] ?? currentFaction;
            const planOptions = useEndpointPlans ? buildFactionPlanOptions(latestGameStateForPrompt, factionId) : null;
            if (planOptions) {
                const reviewKey = buildEndpointReviewKey(latestGameStateForPrompt, factionId, planOptions);
                if (!ignoreCooldown && !shouldReviewEndpoint(this.endpointReviewsByFactionId.get(factionId), fullAiConfig, reviewKey, activeStartedWallMs)) {
                    const reason = responseLanguage === 'en' ? 'Local staff continues current planning.' : '本地参谋继续推进当前部署。';
                    await this.submitFallbackDecision(factionId, latestGameStateForPrompt, reason, responseLanguage, {
                        kind: 'review_interval', aiConfig: fullAiConfig, isCurrent,
                    });
                    resolve({ ok: true, source: 'local_rule' });
                    return;
                }
                this.endpointReviewsByFactionId.set(factionId, { config: fullAiConfig, reviewKey, requestedAtMs: activeStartedWallMs });
            }
            const prompt = generatePromptForFaction(latestFactionForPrompt, fullAiConfig, latestGameStateForPrompt, { responseLanguage, planOptions });

            const configuredTimeoutSec = normalizeAiTimeoutSec(fullAiConfig?.timeoutSec);
            const hardWatchdogMs = Number.isFinite(this.hardDecisionWatchdogMs) && this.hardDecisionWatchdogMs > 0
                ? this.hardDecisionWatchdogMs
                : useEndpointPlans ? configuredTimeoutSec * 1000 : Math.max(25_000, configuredTimeoutSec * 1000 + 20_000);

            const { decision: aiPlan, meta } = await runAiEndpointRequest(this.decisionRunner, fullAiConfig, prompt, {
                abortController,
                timeoutMs: hardWatchdogMs,
                onProgress: emitProgress,
            });
            if (!isCurrent()) {
                resolveCancelled();
                return;
            }
            const selection = planOptions ? issueFactionPlanSelection(latestGameStateForPrompt, factionId, planOptions, aiPlan) : null;
            if (planOptions && !selection) throw new Error('invalid_plan_option');
            emitProgress({ stage: 'parsing_admitting' });
            this.pendingLiveProgressByFactionId.delete(factionId);

            const result = await this.enqueueStateDispatch(() => {
                if (!isCurrent()) return null;
                const liveRoot = this.store.getState?.();
                const liveState = liveRoot?.game?.game;
                if (!this.canApplyFactionDecision(liveRoot, factionId)) return null;
                const currentConfig = this.resolveFactionAiConfig(factionId, liveState);
                if (isMcpTokenMode(currentConfig)) return null;
                if (!currentConfig || !isLlmStrategyEnabled(liveState)
                    || !isSameAiEndpoint(normalizeAiConfig(currentConfig), fullAiConfig)) throw new Error('endpoint_changed');
                return this.store.dispatch(submitAiDecision({
                    factionId,
                    decision: selection ? {} : aiPlan,
                    aiMeta: selection ? { ...meta, endpointPlan: selection } : meta,
                }));
            });
            if (!isCurrent()) {
                resolveCancelled();
                return;
            }
            if (!result) {
                resolve({ skipped: true, reason: 'authority_changed' });
                return;
            }
            if (result.type?.endsWith('/rejected')) throw new Error(result.payload ?? 'decision_submission_failed');
            const planError = result.payload?.aiStates?.[factionId]?.lastError;
            if (selection && ['unauthorized_plan', 'expired_plan', 'stale_plan'].includes(planError)) throw new Error(planError);
            this.consecutiveFailuresByFactionId.delete(factionId);
            resolve({ ok: true, source: 'llm' });
        } catch (error) {
            if (!isCurrent()) {
                resolveCancelled();
                return;
            }
            this.pendingLiveProgressByFactionId.delete(factionId);
            const failures = (this.consecutiveFailuresByFactionId.get(factionId) || 0) + 1;
            this.consecutiveFailuresByFactionId.set(factionId, failures);
            const fatalUnavailable = isFatalLlmUnavailableError(error);
            const threshold = Math.max(1, Number(this.llmFallbackFailureThreshold) || DEFAULT_LLM_FALLBACK_FAILURE_THRESHOLD);
            const shouldFallback = useEndpointPlans || fatalUnavailable || failures >= threshold;
            const safeRawError = sanitizeAiErrorMessage(error?.message || error, fullAiConfig);
            const errorMessage = `为势力 ${factionId} 的AI决策生成失败（第 ${failures} 次，将自动循环重试）: ${safeRawError}`;
            console.warn(`[警告][AIServiceController] ${errorMessage}`);

            if (!shouldFallback) {
                try {
                    const retryMessage = `${factionName} LLM 暂未返回（第 ${failures}/${threshold} 次重试，冷却后继续使用 LLM）: ${safeRawError}`;
                    await this.enqueueStateDispatch(() => isCurrent()
                        && this.store.dispatch(markAiFailure({ factionId, errorMessage: retryMessage })));
                } catch (markErr) {
                    console.warn(`[警告][AIServiceController] markAiFailure 派发失败: ${sanitizeAiErrorMessage(markErr?.message || markErr, fullAiConfig)}`);
                }
                resolve({ ok: false, source: 'error', retryPending: true, consecutiveFailures: failures });
                return;
            }

            try {
                // 仅在鉴权/模型彻底不可用，或连续失败达到阈值后，才降级走本地规则 command intent 保底，后续仍会自动重试 LLM。
                const latestState = this.store.getState?.()?.game?.game ?? gameState;
                await this.submitFallbackDecision(
                    factionId,
                    latestState,
                    buildFallbackUnavailableReason('requestFailed', factionName, responseLanguage),
                    responseLanguage,
                    {
                        kind: 'requestFailed',
                        isCurrent,
                        aiConfig: fullAiConfig,
                        errorMessage: safeRawError,
                        model: plannedModel,
                        providerLabel: plannedProviderLabel,
                        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
                    },
                );
            } catch (fallbackError) {
                const fallbackErrorMessage = `${errorMessage}; 本地规则 fallback 也失败: ${sanitizeAiErrorMessage(fallbackError?.message || fallbackError, fullAiConfig)}`;
                console.warn(`[警告][AIServiceController] ${fallbackErrorMessage}`);
                if (isCurrent()) {
                    await this.enqueueStateDispatch(() =>
                        this.store.dispatch(markAiFailure({ factionId, errorMessage: fallbackErrorMessage })),
                    );
                }
            }
            resolve({ ok: false, source: 'error', consecutiveFailures: failures });
        } finally {
            if (llmSlotAcquired && epoch === this.sessionEpoch) {
                this._releaseLlmSlot();
            }
            if (abortController && this.activeAbortControllers.get(factionId) === abortController) {
                this.activeAbortControllers.delete(factionId);
            }
            if (isCurrent()) {
                this.activeStartedWallMsByFactionId.delete(factionId);
                this.pendingLiveProgressByFactionId.delete(factionId);
                this.inFlightFactionIds.delete(factionId);
                const hasMoreQueued = (this.factionQueues.get(factionId)?.length ?? 0) > 0;
                const postAiState = this.store?.getState?.()?.game?.game?.aiStates?.[factionId];
                if (!hasMoreQueued && postAiState?.status === 'thinking') {
                    void this.enqueueStateDispatch(() => epoch === this.sessionEpoch && !this.inFlightFactionIds.has(factionId)
                        && this.canApplyFactionDecision(this.store.getState?.(), factionId)
                        && this.store.dispatch(markAiFailure({
                            factionId,
                            errorMessage: 'AI 思考状态异常退出，已自动复位进入冷却重试',
                        })),
                    );
                }
            }
        }
    }

    async generateTurn(factionId, gameState, options) {
        return this.generateRealtimeDecision(factionId, gameState, options);
    }
}

// 导出单例
export function createAiServiceController(options) {
    return new AIController(options);
}

export const AIServiceController = createAiServiceController();
