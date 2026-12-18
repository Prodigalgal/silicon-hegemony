import { createSelector } from '@reduxjs/toolkit';
import { summarizeDiplomacy, summarizeGlobalWars } from '../game/diplomacySystem.js';
import { getCachedFactionEconomyBreakdown } from '../engine/realtime/economy/economyBreakdownCache.js';
import { isLocalFactionPlannerEnabled, isLlmStrategyEnabled } from '../ai/policy/aiControlSwitches.js';
import { getAiThinkingCapacity, getActiveCommandCount } from '../engine/realtime/realtimeSelectors.js';
import { ACTIVE_MISSION_STATUSES } from '../engine/realtime/realtimeConstants.js';
import { getCrisisProfile } from '../game/crisisCatalog.js';
import { selectMapBroadcastBubbles } from '../game/broadcastBubbles.js';

export function selectAiLiveProgressByFactionId(state, factionId) {
    return state?.game?.aiLiveProgress?.[factionId] ?? null;
}

export const selectActiveBroadcastBubbles = createSelector(
    [selectDisplayedGameForHud],
    (displayedGame) => selectMapBroadcastBubbles(displayedGame, { maxVisible: 3 }),
);

export function areBroadcastBubblesEqual(left = [], right = []) {
    if (left === right) return true;
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) {
        const a = left[i];
        const b = right[i];
        if (!a || !b || a.id !== b.id || a.text !== b.text || a.territoryId !== b.territoryId || a.priority !== b.priority || a.modelBadge !== b.modelBadge) {
            return false;
        }
    }
    return true;
}

export const selectGameShellViewModel = createSelector(
    [selectDisplayedGameForHud],
    (displayedGame) => {
        if (!displayedGame) {
            return {
                activeCrisis: null,
                activeOperationCount: 0,
                gameStatus: 'setup',
                isReady: false,
                phase: 'realtime',
                queuedAiCount: 0,
                signature: 'empty',
                thinkingAiCount: 0,
                thinkingFactionNames: [],
                turnNumber: 0,
                winner: null,
            };
        }

        const turnNumber = displayedGame.turn?.number || displayedGame.turn || 0;
        const phase = typeof displayedGame.turn === 'object' && displayedGame.turn?.phase
            ? displayedGame.turn.phase
            : 'realtime';
        const aiStateValues = Object.values(displayedGame.aiStates ?? {});
        const thinkingFactions = aiStateValues.filter((aiState) => aiState.status === 'thinking');
        const thinkingAiCount = thinkingFactions.length;
        const thinkingFactionNames = thinkingFactions
            .map((aiState) => displayedGame.factions?.[aiState.factionId]?.name || aiState.factionId)
            .filter(Boolean);
        const queuedAiCount = aiStateValues.filter(
            (aiState) => aiState.status === 'ready' || (aiState.status === 'idle' && Number.isFinite(aiState.queuePosition) && aiState.queuePosition > 0),
        ).length;
        const activeLegacyOpsCount = Object.values(displayedGame.operations ?? {})
            .filter((operation) => operation.status === 'running' || operation.status === 'queued')
            .length;
        const activeSandboxMissionsCount = Object.values(displayedGame.totalWarSandbox?.missions?.byId ?? {})
            .filter((mission) => mission && ACTIVE_MISSION_STATUSES.has(mission.status))
            .length;
        const activeOperationCount = activeLegacyOpsCount + activeSandboxMissionsCount;
        const winner = displayedGame.winner ?? null;
        const rawCrisis = displayedGame.activeCrisis ?? null;
        const crisisProfile = rawCrisis ? getCrisisProfile(rawCrisis) : null;
        const crisisTurnsLeft = rawCrisis
            ? Math.max(0, Number(rawCrisis.turns_left ?? rawCrisis.duration ?? crisisProfile?.duration ?? 0))
            : 0;
        const activeCrisis = rawCrisis
            ? {
                id: rawCrisis.id || rawCrisis.type || crisisProfile?.id || '',
                type: rawCrisis.type || rawCrisis.id || crisisProfile?.id || '',
                name: rawCrisis.name || crisisProfile?.name || rawCrisis.id || rawCrisis.type || '',
                enName: rawCrisis.enName || crisisProfile?.enName || rawCrisis.name || '',
                description: rawCrisis.description || crisisProfile?.description || '',
                enDescription: rawCrisis.enDescription || crisisProfile?.enDescription || rawCrisis.description || '',
                severity: rawCrisis.severity || crisisProfile?.severity || 'error',
                effectsZh: rawCrisis.effectsZh || crisisProfile?.effectsZh || [],
                effectsEn: rawCrisis.effectsEn || crisisProfile?.effectsEn || [],
                turnsLeft: crisisTurnsLeft,
                duration: crisisTurnsLeft,
                totalTurns: rawCrisis.total_turns ?? crisisProfile?.duration ?? crisisTurnsLeft,
                startedAtMs: rawCrisis.startedAtMs ?? null,
            }
            : null;
        const gameStatus = displayedGame.gameStatus ?? 'realtime_running';

        return {
            activeCrisis,
            activeOperationCount,
            gameStatus,
            isReady: true,
            phase,
            queuedAiCount,
            signature: buildGameShellSignature({
                activeCrisis,
                activeOperationCount,
                gameStatus,
                phase,
                queuedAiCount,
                thinkingAiCount,
                thinkingFactionNames,
                turnNumber,
                winner,
            }),
            thinkingAiCount,
            thinkingFactionNames,
            turnNumber,
            winner,
        };
    },
);

export const selectTopCommandTelemetry = createSelector(
    [
        selectDisplayedGameForHud,
        (state) => Boolean(state.room?.isOnline),
        (state) => state.room?.myFactionId ?? null,
    ],
    (displayedGame, isOnline, onlineMyFactionId) => {
        if (!displayedGame) {
            return {
                activeCrisis: null,
                coalitionTarget: null,
                humanFactionSummary: null,
                season: 0,
                signature: 'empty',
                simulationDay: 1,
                simulationSpeed: 1,
            };
        }
        const simulationDay = Math.floor((displayedGame.simulationTimeMs ?? 0) / 60000) + 1;
        const simulationSpeed = Number(displayedGame.simulationSpeed) || 1;
        const season = Number(displayedGame.turn?.season ?? 0);
        const rawCrisis = displayedGame.activeCrisis ?? null;
        const crisisProfile = rawCrisis ? getCrisisProfile(rawCrisis) : null;
        const activeCrisis = rawCrisis
            ? {
                id: rawCrisis.id || rawCrisis.type || crisisProfile?.id || '',
                name: rawCrisis.name || crisisProfile?.name || '',
                enName: rawCrisis.enName || crisisProfile?.enName || rawCrisis.name || '',
                severity: rawCrisis.severity || crisisProfile?.severity || 'error',
                startedAtMs: rawCrisis.startedAtMs ?? null,
                turnsLeft: Math.max(0, Number(rawCrisis.turns_left ?? rawCrisis.duration ?? crisisProfile?.duration ?? 0)),
            }
            : null;
        const coalitionTarget = displayedGame.coalitionTarget ?? null;
        const humanFaction = isOnline
            ? (onlineMyFactionId && displayedGame.factions?.[onlineMyFactionId]?.isHuman ? displayedGame.factions[onlineMyFactionId] : null)
            : (Object.values(displayedGame.factions ?? {}).find((faction) => faction?.isHuman) ?? null);
        const econ = humanFaction ? getCachedFactionEconomyBreakdown(displayedGame, humanFaction.id) : null;
        const signedNetIncome = econ ? (econ.upkeepDeficit > 0 ? -econ.upkeepDeficit : econ.netIncome) : 0;
        const humanEra = humanFaction?.era ? {
            index: Number(humanFaction.era.index ?? 3),
            id: humanFaction.era.id || 'modern',
            progress: Number(humanFaction.era.progress ?? 0),
            nextEraId: humanFaction.era.nextEraId ?? null,
            milestones: humanFaction.era.milestones ?? null,
            plans: humanFaction.era.plans ?? null,
        } : null;
        const humanFactionSummary = humanFaction ? {
            actionPointCap: Number(humanFaction.actionPointCap ?? 100),
            actionPoints: Math.round(Number(humanFaction.actionPoints ?? 0)),
            bankrupt: Boolean(econ?.bankrupt),
            color: humanFaction.color || '#38bdf8',
            computingPower: Math.round(Number(humanFaction.computing_power ?? 0)),
            era: humanEra,
            id: humanFaction.id,
            money: Math.round(Number(humanFaction.money ?? 0)),
            name: humanFaction.name || humanFaction.id,
            netIncome: signedNetIncome,
        } : null;
        const signature = [
            simulationDay,
            simulationSpeed,
            season,
            activeCrisis ? `${activeCrisis.id}:${activeCrisis.turnsLeft}:${activeCrisis.startedAtMs ?? ''}` : '',
            coalitionTarget || '',
            humanFactionSummary?.id || '',
            humanFactionSummary?.money ?? '',
            humanFactionSummary?.netIncome ?? '',
            humanFactionSummary?.bankrupt ? 1 : 0,
            humanFactionSummary?.actionPoints ?? '',
            humanFactionSummary?.computingPower ?? '',
            humanEra ? `${humanEra.index}:${Math.round(humanEra.progress * 100)}:${humanEra.plans?.activePlanId || ''}:${(humanEra.plans?.completedIds || []).length}:${Math.round(humanEra.plans?.progressById?.[humanEra.plans?.activePlanId] ?? humanEra.plans?.activeProgress ?? 0)}` : '',
        ].join('|');
        return { activeCrisis, coalitionTarget, humanFactionSummary, season, signature, simulationDay, simulationSpeed };
    },
);

export function areGameShellViewModelsEqual(left, right) {
    return left?.signature === right?.signature;
}

export const selectEventLogViewModel = createSelector(
    [selectDisplayedGameForHud],
    (displayedGame) => {
        if (!displayedGame) {
            return {
                factions: {},
                log: [],
                signature: 'empty',
                turnNumber: 0,
                worldEvents: [],
            };
        }

        const factions = buildEventFactionSnapshot(displayedGame.factions);
        const log = Array.isArray(displayedGame.log) ? displayedGame.log : [];
        const worldEvents = Array.isArray(displayedGame.worldEvents) ? displayedGame.worldEvents : [];
        const turnNumber = displayedGame.turn?.number || displayedGame.turn || 0;

        return {
            factions,
            log,
            signature: buildEventLogSignature({ factions, log, turnNumber, worldEvents }),
            turnNumber,
            worldEvents,
        };
    },
);

export function areEventLogViewModelsEqual(left, right) {
    return left?.signature === right?.signature;
}

export const selectInfoPanelViewModel = createSelector(
    [
        selectDisplayedGameForHud,
        (state) => selectDisplayedGameForHud(state)?.totalWarSandbox?.diplomacy?.recentEvents ?? null,
        (state) => selectDisplayedGameForHud(state)?.totalWarSandbox?.missions?.allIds?.length ?? 0,
        (state) => selectDisplayedGameForHud(state)?.worldEvents ?? null,
        (state) => Boolean(state.room?.isOnline),
        (state) => state.room?.myFactionId ?? null,
    ],
    (displayedGame, _recentDip, _missionCount, _worldEv, isOnline, onlineMyFactionId) => {
        if (!displayedGame) {
            return {
                aiStateList: [],
                factions: {},
                gameStatus: 'setup',
                hasHumanPlayer: false,
                hotspots: [],
                latestDecisionRecords: [],
                recentBattleReports: [],
                operationList: [],
                diplomacy: { relations: [], activeWarGoals: [], atWarWith: [] },
                signature: 'empty',
                simulationDay: 1,
                worldEvents: [],
            };
        }

        const factions = buildInfoFactionSnapshot(displayedGame.factions);
        const hasHumanPlayer = isOnline
            ? Boolean(onlineMyFactionId && factions[onlineMyFactionId]?.isHuman)
            : Object.values(factions).some((faction) => faction.isHuman);
        const gameStatus = displayedGame.gameStatus ?? 'realtime_running';
        const simulationDay = Math.floor((displayedGame.simulationTimeMs ?? 0) / 60000) + 1;
        const operationList = buildInfoOperationList(displayedGame.operations, factions);
        const aiStateList = buildInfoAiStateList(displayedGame, factions);
        const latestDecisionRecords = buildInfoDecisionRecords(displayedGame.aiDecisionRecords, factions);
        const hotspots = buildInfoHotspots(displayedGame.hotspots);
        const diplomacy = buildInfoDiplomacy(displayedGame, isOnline ? onlineMyFactionId : null);
        const worldEvents = buildInfoWorldEvents(displayedGame.worldEvents);
        const recentBattleReports = buildRecentBattleReports(displayedGame.worldEvents);

        return {
            aiStateList,
            factions,
            gameStatus,
            hasHumanPlayer,
            hotspots,
            latestDecisionRecords,
            operationList,
            recentBattleReports,
            diplomacy,
            signature: buildInfoPanelSignature({
                aiStateList,
                factions,
                gameStatus,
                hasHumanPlayer,
                hotspots,
                latestDecisionRecords,
                operationList,
                recentBattleReports,
                simulationDay,
                worldEvents,
                diplomacy,
            }),
            simulationDay,
            worldEvents,
        };
    },
);

/**
 * 外交视图模型：把外交状态整理成 UI 可直接渲染的形状。
 *
 * 只读派生，不做判断——战争目标进度由 diplomacySystem 计算，
 * 这里只负责把名称与数字对齐好，避免 UI 里再拼逻辑。
 */
function buildInfoDiplomacy(game, preferredFactionId = null) {
    const factionIds = Object.keys(game?.factions ?? {});
    const defaultFactionId = (preferredFactionId && game?.factions?.[preferredFactionId] ? preferredFactionId : null)
        ?? Object.values(game?.factions ?? {}).find((faction) => faction?.isHuman)?.id
        ?? factionIds[0]
        ?? null;
    if (!defaultFactionId) {
        return { relations: [], activeWarGoals: [], atWarWith: [], globalWars: [], byFactionId: {} };
    }

    const factionNameById = Object.fromEntries(
        Object.values(game?.factions ?? {}).map((faction) => [faction.id, faction.name ?? faction.id]),
    );
    const territoryNameById = (territoryId) => game?.territories?.[territoryId]?.name ?? territoryId;

    const mapFactionSummary = (fid) => {
        const summary = summarizeDiplomacy(game, fid, { verbose: true });
        return {
            atWarWith: summary.atWarWith ?? [],
            factionId: fid,
            relations: (summary.relations ?? []).map((relation) => ({
                factionId: relation.factionId,
                factionName: factionNameById[relation.factionId] ?? relation.factionId,
                state: relation.state,
                tension: relation.tension ?? 0,
                atWar: Boolean(relation.atWar),
            })),
            activeWarGoals: (summary.activeWarGoals ?? []).map((goal) => ({
                id: goal.id,
                type: goal.type,
                role: goal.role,
                progress: Math.round((goal.progress ?? 0) * 100),
                satisfied: Boolean(goal.satisfied),
                controlledCount: goal.controlledCount ?? 0,
                targetCount: (goal.targetTerritoryIds ?? []).length,
                targetNames: (goal.targetTerritoryIds ?? []).map(territoryNameById),
                opponentFactionId: goal.role === 'attacker' ? goal.defenderFactionId : goal.attackerFactionId,
                opponentName: factionNameById[
                    goal.role === 'attacker' ? goal.defenderFactionId : goal.attackerFactionId
                ] ?? null,
            })),
        };
    };

    const byFactionId = Object.fromEntries(factionIds.map((fid) => [fid, mapFactionSummary(fid)]));
    const primary = byFactionId[defaultFactionId];
    const globalWars = summarizeGlobalWars(game).map((war) => ({
        ...war,
        goals: (war.goals || []).map((g) => ({
            id: g.id,
            type: g.type,
            attackerFactionId: g.attackerFactionId,
            attackerName: factionNameById[g.attackerFactionId] ?? g.attackerFactionId,
            defenderFactionId: g.defenderFactionId,
            defenderName: factionNameById[g.defenderFactionId] ?? g.defenderFactionId,
            progress: Math.round((g.progress ?? 0) * 100),
            satisfied: Boolean(g.satisfied),
            controlledCount: g.controlledCount ?? 0,
            targetCount: (g.targetTerritoryIds ?? []).length,
            targetNames: (g.targetTerritoryIds ?? []).map(territoryNameById),
        })),
    }));

    return {
        ...primary,
        globalWars,
        byFactionId,
    };
}

export function areInfoPanelViewModelsEqual(left, right) {
    return left?.signature === right?.signature;
}

export function selectDisplayedGameForHud(state) {
    const history = state.history ?? {};
    const snapshots = Array.isArray(history.snapshots) ? history.snapshots : [];
    const viewingTurn = Number.isInteger(history.viewingTurn) ? history.viewingTurn : -1;
    const liveGame = state.game?.game ?? null;

    return viewingTurn === -1 || viewingTurn >= snapshots.length
        ? liveGame
        : snapshots[viewingTurn];
}

function buildGameShellSignature({
    activeCrisis,
    activeOperationCount,
    gameStatus,
    phase,
    queuedAiCount,
    thinkingAiCount,
    thinkingFactionNames,
    turnNumber,
    winner,
}) {
    return [
        turnNumber,
        phase,
        gameStatus,
        thinkingAiCount,
        (thinkingFactionNames || []).join(','),
        queuedAiCount ?? 0,
        activeOperationCount,
        winner?.id || winner?.name || '',
        activeCrisis?.id || activeCrisis?.name || '',
        activeCrisis?.turnsLeft ?? '',
        activeCrisis?.startedAtMs ?? '',
    ].join('|');
}

function buildEventFactionSnapshot(factions = {}) {
    return Object.fromEntries(
        Object.entries(factions || {}).map(([factionId, faction]) => [
            factionId,
            {
                color: faction?.color,
                id: faction?.id || factionId,
                name: faction?.name,
            },
        ]),
    );
}

function buildEventLogSignature({ factions, log, turnNumber, worldEvents }) {
    return [
        turnNumber,
        buildEventFactionSignature(factions),
        buildWorldEventSignature(worldEvents),
        worldEvents.length === 0 ? buildLegacyLogSignature(log) : '',
    ].join('||');
}

function buildEventFactionSignature(factions = {}) {
    return Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.name || ''}:${faction.color || ''}`;
    }).join('|');
}

function buildWorldEventSignature(worldEvents = []) {
    return worldEvents.slice(0, 60).map((event) => [
        event.id || '',
        event.day ?? '',
        event.category || '',
        event.severity || '',
        event.title || '',
        event.summary || '',
        event.repeatCount ?? '',
        event.updatedAtMs ?? '',
        event.details?.battleReport ? 'battle' : '',
        event.details?.operation?.id || event.operationId || '',
    ].join(':')).join('|');
}

function buildLegacyLogSignature(log = []) {
    return log.slice(0, 80).map((entry, index) => [
        entry.id || index,
        entry.turn?.number || entry.turn || '',
        entry.factionId || '',
        entry.type || '',
        typeof entry.message === 'string' ? entry.message : JSON.stringify(entry.message ?? ''),
    ].join(':')).join('|');
}

function buildInfoFactionSnapshot(factions = {}) {
    return Object.fromEntries(
        Object.entries(factions || {}).map(([factionId, faction]) => [
            factionId,
            {
                color: faction?.color,
                commanderName: faction?.commanderName || '',
                id: faction?.id || factionId,
                isHuman: Boolean(faction?.isHuman),
                name: faction?.name || factionId,
            },
        ]),
    );
}

function buildInfoOperationList(operations = {}, factions = {}) {
    return Object.values(operations || {})
        .filter((operation) => operation.status === 'running' || operation.status === 'queued')
        .slice(0, 8)
        .map((operation) => ({
            factionId: operation.factionId,
            factionName: factions[operation.factionId]?.name || operation.factionId,
            id: operation.id,
            objective: operation.objective,
            riskSummary: operation.riskSummary,
            status: operation.status,
            type: operation.type,
        }));
}

function buildInfoAiStateList(game = {}, factions = {}) {
    const aiStates = game?.aiStates || {};
    const rawFactions = game?.factions || {};
    const aiMemories = game?.aiMemories || {};
    const simulationTimeMs = game?.simulationTimeMs ?? 0;
    const localPlannerEnabled = isLocalFactionPlannerEnabled(game);
    const llmStrategyEnabled = isLlmStrategyEnabled(game);
    const thinkingCapacity = getAiThinkingCapacity(game);
    const thinkingOrReadyCount = Object.values(aiStates)
        .filter((item) => item?.status === 'thinking' || item?.status === 'ready')
        .length;

    const activeMissionsByFaction = new Map();
    Object.values(game?.totalWarSandbox?.missions?.byId || {}).forEach((mission) => {
        if (mission?.factionId && ACTIVE_MISSION_STATUSES.has(mission.status)) {
            activeMissionsByFaction.set(mission.factionId, (activeMissionsByFaction.get(mission.factionId) ?? 0) + 1);
        }
    });

    return Object.values(aiStates)
        .filter((aiState) => !factions[aiState.factionId]?.isHuman)
        .slice(0, 12)
        .map((aiState) => {
            const rawFaction = rawFactions[aiState.factionId];
            const memory = aiMemories[aiState.factionId];
            const researching = rawFaction?.technology?.researching;
            const compute = aiState.aiComputeReadiness;
            const actionPoints = Number.isFinite(rawFaction?.actionPoints) ? Math.floor(rawFaction.actionPoints) : null;
            const commandQueueCap = rawFaction?.commandQueueCap ?? 4;
            const queuedOperationCount = aiState.queuedOperationIds?.length ?? 0;
            const activeMissionCount = activeMissionsByFaction.get(aiState.factionId) ?? 0;
            const totalCommandCount = Math.max(
                getActiveCommandCount(game, aiState.factionId),
                queuedOperationCount + (aiState.activeOperationIds?.length ?? 0),
            );
            const cooldownRemainingMs = aiState.status === 'cooldown'
                ? Math.max(0, (aiState.cooldownUntilMs ?? 0) - simulationTimeMs)
                : 0;

            let idleReason = null;
            if (aiState.status === 'idle') {
                if (!localPlannerEnabled) {
                    idleReason = 'planner_paused';
                } else if (actionPoints !== null && actionPoints < 1) {
                    idleReason = 'waiting_ap';
                } else if (totalCommandCount >= commandQueueCap) {
                    idleReason = 'queue_full';
                } else if ((compute?.effectiveEligibleAtMs ?? 0) > simulationTimeMs) {
                    idleReason = 'compute_throttled';
                } else if (thinkingOrReadyCount >= thinkingCapacity) {
                    idleReason = 'slot_queued';
                } else {
                    idleReason = 'ready_soon';
                }
            }

            return {
                factionId: aiState.factionId,
                factionName: factions[aiState.factionId]?.name || aiState.factionId,
                color: factions[aiState.factionId]?.color || '#38bdf8',
                commanderName: rawFaction?.commanderName || '',
                status: aiState.status,
                queuePosition: Number.isFinite(aiState.queuePosition) ? aiState.queuePosition : null,
                isDefeated: Boolean(rawFaction?.isDefeated),
                llmStrategyEnabled,
                actionPoints,
                commandQueueCap,
                idleReason,
                simulationTimeMs,
                cooldownRemainingMs,
                startedThinkingAtMs: aiState.startedThinkingAtMs ?? null,
                lastThinkAtMs: aiState.lastThinkAtMs ?? null,
                cooldownUntilMs: aiState.cooldownUntilMs ?? null,
                lastError: aiState.lastError || null,
                activeRequest: aiState.activeRequest ? {
                    source: aiState.activeRequest.source || 'llm',
                    model: aiState.activeRequest.model || null,
                    providerLabel: aiState.activeRequest.providerLabel || null,
                    reasoningEffort: aiState.activeRequest.reasoningEffort || null,
                    startedAtWallMs: aiState.activeRequest.startedAtWallMs ?? null,
                    stage: aiState.activeRequest.stage || (aiState.activeRequest.source === 'llm' ? 'building_prompt' : 'local_rule'),
                    attempt: aiState.activeRequest.attempt ?? 1,
                    maxAttempts: aiState.activeRequest.maxAttempts ?? 5,
                    reasoningChars: aiState.activeRequest.reasoningChars ?? 0,
                    contentChars: aiState.activeRequest.contentChars ?? 0,
                    livePreview: aiState.activeRequest.livePreview || '',
                    retryReason: aiState.activeRequest.retryReason || null,
                } : null,
                lastDecisionSource: aiState.lastDecisionSource || null,
                lastModel: aiState.lastModel || null,
                lastProviderLabel: aiState.lastProviderLabel || null,
                lastReasoningEffort: aiState.lastReasoningEffort || null,
                lastLatencyMs: aiState.lastLatencyMs ?? null,
                lastDecisionSummary: aiState.lastDecisionSummary || '',
                lastThinkingTrace: aiState.lastThinkingTrace || '',
                lastFallbackKind: aiState.lastFallbackKind || null,
                lastAdmissionSummary: aiState.lastAdmissionSummary ? {
                    accepted: aiState.lastAdmissionSummary.accepted ?? 0,
                    deferred: aiState.lastAdmissionSummary.deferred ?? 0,
                    rejected: aiState.lastAdmissionSummary.rejected ?? 0,
                } : null,
                activeOperationCount: (aiState.activeOperationIds?.length ?? 0) + activeMissionCount,
                activeMissionCount,
                queuedOperationCount,
                computeReadiness: compute ? {
                    delayMs: compute.delayMs ?? 0,
                    dataCenterShortage: Boolean(compute.dataCenterShortage),
                    powerShortageCount: compute.powerShortageCount ?? 0,
                    effectiveEligibleAtMs: compute.effectiveEligibleAtMs ?? null,
                } : null,
                memory: memory ? {
                    longTermGoal: memory.longTermGoal || '',
                    shortTermObjective: memory.shortTermObjective || '',
                    notes: Array.isArray(memory.notes) ? memory.notes.slice(-3) : [],
                } : null,
                research: researching?.technologyId ? {
                    technologyId: researching.technologyId,
                    progressPercent: Math.round(((researching.progress ?? 0) / Math.max(1, researching.cost ?? 1)) * 100),
                } : null,
            };
        });
}

function normalizeMemoryPatchSummary(memoryPatch) {
    if (!memoryPatch) return null;
    if (typeof memoryPatch === 'string') {
        const trimmed = memoryPatch.trim();
        return trimmed ? { longTermGoal: '', shortTermObjective: '', notes: [trimmed] } : null;
    }
    if (typeof memoryPatch === 'object' && !Array.isArray(memoryPatch)) {
        const longTermGoal = typeof memoryPatch.longTermGoal === 'string' ? memoryPatch.longTermGoal : '';
        const shortTermObjective = typeof memoryPatch.shortTermObjective === 'string' ? memoryPatch.shortTermObjective : '';
        const notes = Array.isArray(memoryPatch.notes) ? memoryPatch.notes.slice(-3) : [];
        if (!longTermGoal && !shortTermObjective && notes.length === 0) return null;
        return { longTermGoal, shortTermObjective, notes };
    }
    return null;
}

function buildInfoDecisionRecords(aiDecisionRecords = {}, factions = {}) {
    return Object.values(aiDecisionRecords || {})
        .sort((left, right) => (right.createdAtMs ?? 0) - (left.createdAtMs ?? 0))
        .slice(0, 12)
        .map((record) => ({
            acceptedCount: record.accepted?.length ?? 0,
            acceptedItems: (record.accepted || []).slice(0, 6).map((item) => ({
                type: item.missionType || item.operationType || '',
                objective: item.objective || '',
                reason: item.reason || '',
                status: item.status || '',
            })),
            commandIntents: (record.commandIntents || []).slice(0, 6).map((intent) => ({
                type: intent.type || '',
                status: intent.status || '',
                reason: intent.reason || '',
                priority: intent.priority ?? 0,
            })),
            createdAtMs: record.createdAtMs ?? 0,
            day: record.day ?? 1,
            deferredCount: record.deferred?.length ?? 0,
            deferredItems: (record.deferred || []).slice(0, 4).map((item) => ({
                type: item.operationType || '',
                reason: item.reason || '',
            })),
            error: record.error || record.fallbackError || null,
            factionColor: factions[record.factionId]?.color || '#38bdf8',
            factionId: record.factionId,
            factionName: factions[record.factionId]?.name || record.factionName || record.factionId,
            fallbackKind: record.fallbackKind || null,
            id: record.id,
            latencyMs: record.latencyMs ?? null,
            memoryPatch: normalizeMemoryPatchSummary(record.memoryPatch),
            model: record.model || null,
            providerLabel: record.providerLabel || null,
            reasoningEffort: record.reasoningEffort || null,
            reasoningSummary: record.reasoningSummary || '',
            rejectedCount: record.rejected?.length ?? 0,
            rejectedItems: (record.rejected || []).slice(0, 4).map((item) => ({
                type: item.operationType || '',
                reason: item.reason || '',
            })),
            researchSelection: record.researchSelection || null,
            source: record.source || (record.sourceSystem === 'player' ? 'player' : 'local_rule'),
            sourceSystem: record.sourceSystem || (factions[record.factionId]?.isHuman ? 'player' : 'ai'),
            status: record.status,
            thinkingTrace: record.thinkingTrace || '',
        }));
}

function buildInfoHotspots(hotspots = []) {
    return (Array.isArray(hotspots) ? hotspots : []).slice(0, 6).map((hotspot) => ({
        category: hotspot.category,
        id: hotspot.id,
        score: hotspot.score,
        summary: hotspot.summary,
        territoryId: hotspot.territoryId ?? null,
        tileId: hotspot.tileId ?? null,
        title: hotspot.title,
    }));
}

function buildInfoWorldEvents(worldEvents = []) {
    return (Array.isArray(worldEvents) ? worldEvents : []).slice(0, 6).map((event) => ({
        id: event.id,
        summary: event.summary,
        title: event.title,
        ...(typeof event.category === 'string' ? { category: event.category } : {}),
        ...(typeof event.severity === 'string' ? { severity: event.severity } : {}),
        ...(Number.isFinite(event.occurredAtMs) ? { occurredAtMs: event.occurredAtMs } : {}),
    }));
}

function buildRecentBattleReports(worldEvents = []) {
    const seenMissionIds = new Set();
    const reports = [];
    for (const event of (Array.isArray(worldEvents) ? worldEvents : [])) {
        const report = event?.details?.battleReport;
        if (!report || typeof report !== 'object') continue;
        const dedupeKey = report.missionId || event.id;
        if (dedupeKey && seenMissionIds.has(dedupeKey)) continue;
        if (dedupeKey) seenMissionIds.add(dedupeKey);

        reports.push({
            captured: Boolean(report.captured),
            contested: Boolean(report.contested),
            damageDealt: report.damageDealt ?? 0,
            damageTaken: report.damageTaken ?? 0,
            destroyedCount: report.destroyedEntityIds?.length ?? 0,
            eventId: event.id,
            hits: report.hits ?? 0,
            missionId: report.missionId,
            misses: report.misses ?? 0,
            outOfRangeShots: report.outOfRangeShots ?? 0,
            retreated: Boolean(report.retreated),
            shotsFired: report.shotsFired ?? 0,
            summary: report.summary || event.summary || '',
            targetTerritoryId: report.targetTerritoryId || event.territoryIds?.[0] || null,
            title: event.title || 'Battle report',
        });
        if (reports.length >= 4) break;
    }
    return reports;
}

function buildInfoPanelSignature({
    aiStateList,
    diplomacy,
    factions,
    gameStatus,
    hasHumanPlayer,
    hotspots,
    latestDecisionRecords,
    operationList,
    recentBattleReports,
    simulationDay,
    worldEvents,
}) {
    const diplomacySig = [
        buildInfoArraySignature(diplomacy?.relations || [], ['factionId', 'state', 'tension']),
        buildInfoArraySignature(diplomacy?.activeWarGoals || [], ['id', 'progress', 'controlledCount', 'targetCount']),
        buildInfoArraySignature(diplomacy?.globalWars || [], ['relationKey', 'tension', 'warStartedAtMs']),
    ].join(';');
    return [
        gameStatus,
        simulationDay,
        hasHumanPlayer ? 'human' : 'ai-only',
        buildInfoFactionSignature(factions),
        buildInfoAiStateSignature(aiStateList),
        buildInfoDecisionRecordSignature(latestDecisionRecords),
        buildInfoArraySignature(operationList, ['id', 'factionId', 'factionName', 'type', 'status', 'objective', 'riskSummary']),
        buildInfoArraySignature(recentBattleReports, [
            'eventId',
            'missionId',
            'title',
            'summary',
            'shotsFired',
            'hits',
            'misses',
            'outOfRangeShots',
            'damageDealt',
            'damageTaken',
            'destroyedCount',
            'captured',
            'contested',
            'retreated',
        ]),
        buildInfoArraySignature(hotspots, ['id', 'title', 'summary', 'category', 'score']),
        buildInfoArraySignature(worldEvents, ['id', 'title', 'summary', 'category', 'severity', 'occurredAtMs']),
        diplomacySig,
    ].join('||');
}

function buildInfoFactionSignature(factions = {}) {
    return Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.name || ''}:${faction.color || ''}:${faction.isHuman ? '1' : '0'}`;
    }).join('|');
}

function buildInfoAiStateSignature(aiStateList = []) {
    return aiStateList.map((item) => [
        item.factionId || '',
        item.factionName || '',
        item.color || '',
        item.commanderName || '',
        item.status || '',
        item.queuePosition ?? '',
        item.isDefeated ? '1' : '0',
        item.lastThinkAtMs ?? '',
        item.lastError || '',
        item.activeRequest?.source || '',
        item.activeRequest?.model || '',
        item.activeRequest?.reasoningEffort || '',
        item.activeRequest?.stage || '',
        item.activeRequest?.attempt ?? '',
        item.activeRequest?.reasoningChars ?? '',
        item.activeRequest?.contentChars ?? '',
        item.idleReason || '',
        item.actionPoints ?? '',
        Math.ceil((item.cooldownRemainingMs ?? 0) / 1000),
        item.lastDecisionSource || '',
        item.lastModel || '',
        item.lastReasoningEffort || '',
        item.lastLatencyMs ?? '',
        item.lastDecisionSummary || '',
        item.lastThinkingTrace?.length ?? 0,
        item.lastFallbackKind || '',
        item.activeOperationCount ?? 0,
        item.queuedOperationCount ?? 0,
        item.computeReadiness?.delayMs ?? '',
        item.computeReadiness?.dataCenterShortage ? '1' : '0',
        item.memory?.shortTermObjective || '',
        item.memory?.longTermGoal || '',
        item.research?.technologyId || '',
        item.research?.progressPercent ?? '',
    ].join(':')).join('|');
}

function buildInfoDecisionRecordSignature(records = []) {
    return records.map((item) => [
        item.id || '',
        item.factionId || '',
        item.factionName || '',
        item.status || '',
        item.source || '',
        item.model || '',
        item.reasoningEffort || '',
        item.latencyMs ?? '',
        item.reasoningSummary || '',
        item.thinkingTrace?.length ?? 0,
        item.acceptedCount ?? 0,
        item.deferredCount ?? 0,
        item.rejectedCount ?? 0,
        item.commandIntents?.length ?? 0,
        item.researchSelection || '',
        item.error || '',
    ].join(':')).join('|');
}

function buildInfoArraySignature(items = [], keys = []) {
    return items.map((item) => keys.map((key) => item?.[key] ?? '').join(':')).join('|');
}
