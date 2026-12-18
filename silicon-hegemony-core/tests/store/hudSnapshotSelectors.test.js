import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    areEventLogViewModelsEqual,
    areGameShellViewModelsEqual,
    areInfoPanelViewModelsEqual,
    selectAiLiveProgressByFactionId,
    selectDisplayedGameForHud,
    selectEventLogViewModel,
    selectGameShellViewModel,
    selectInfoPanelViewModel,
} from '../../src/store/hudSnapshotSelectors.js';

test('hudSnapshot shell 会忽略地图视觉字段与实时日志噪音', () => {
    const state = buildState();
    const base = selectGameShellViewModel(state);
    const noisy = selectGameShellViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                log: [{ id: 'log_1', message: 'noise' }],
                simulationTimeMs: 60000,
                territories: {
                    ...state.game.game.territories,
                    alpha: {
                        ...state.game.game.territories.alpha,
                        owner: 'faction_2',
                    },
                },
                worldEvents: [{ id: 'event_1', title: 'noise' }],
            },
        },
    });

    assert.equal(noisy.signature, base.signature);
    assert.equal(areGameShellViewModelsEqual(base, noisy), true);
});

test('hudSnapshot shell 会跟随 AI thinking 数和 active operation 数变化', () => {
    const state = buildState();
    const base = selectGameShellViewModel(state);
    const thinking = selectGameShellViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                aiStates: {
                    faction_2: { factionId: 'faction_2', status: 'thinking' },
                },
            },
        },
    });
    const activeOperation = selectGameShellViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                operations: {
                    op_1: {
                        id: 'op_1',
                        status: 'running',
                        type: 'ATTACK',
                    },
                },
            },
        },
    });

    assert.notEqual(thinking.signature, base.signature);
    assert.notEqual(activeOperation.signature, base.signature);
    assert.equal(thinking.thinkingAiCount, 1);
    assert.equal(activeOperation.activeOperationCount, 1);
});

test('hudSnapshot event log 会忽略 simulation 与 AI 噪音，但跟随事件内容变化', () => {
    const state = buildState();
    const base = selectEventLogViewModel(state);
    const noisy = selectEventLogViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                aiStates: {
                    faction_2: { factionId: 'faction_2', status: 'thinking' },
                },
                simulationTimeMs: 80000,
            },
        },
    });
    const changedEvent = selectEventLogViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                worldEvents: [
                    {
                        id: 'event_1',
                        category: 'battle',
                        severity: 'warning',
                        title: 'Battle changed',
                    },
                ],
            },
        },
    });

    assert.equal(noisy.signature, base.signature);
    assert.equal(areEventLogViewModelsEqual(base, noisy), true);
    assert.notEqual(changedEvent.signature, base.signature);
    assert.equal(areEventLogViewModelsEqual(base, changedEvent), false);
});

test('hudSnapshot selectors 会按 history viewingTurn 返回历史 HUD 数据', () => {
    const liveGame = buildGame();
    const snapshotGame = {
        ...buildGame(),
        gameStatus: 'snapshot_status',
        turn: { number: 9, phase: 'snapshot_phase' },
        worldEvents: [
            {
                id: 'snapshot_event',
                category: 'system',
                severity: 'info',
                title: 'Snapshot event',
            },
        ],
    };
    const state = {
        game: {
            game: liveGame,
            mapMode: 'POLITICAL',
            view: { selectedTerritory: null },
        },
        history: {
            snapshots: [snapshotGame],
            viewingTurn: 0,
        },
    };

    assert.equal(selectDisplayedGameForHud(state), snapshotGame);
    assert.equal(selectGameShellViewModel(state).turnNumber, 9);
    assert.equal(selectEventLogViewModel(state).worldEvents[0].id, 'snapshot_event');
});

test('hudSnapshot info panel 会忽略地块变化与同一天 simulation 噪音', () => {
    const state = buildState();
    const base = selectInfoPanelViewModel(state);
    const noisy = selectInfoPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                log: [{ id: 'log_1', message: 'noise' }],
                simulationTimeMs: 30000,
                territories: {
                    ...state.game.game.territories,
                    alpha: {
                        ...state.game.game.territories.alpha,
                        owner: 'faction_2',
                    },
                },
            },
        },
    });
    const nextDay = selectInfoPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                simulationTimeMs: 61000,
            },
        },
    });

    assert.equal(noisy.signature, base.signature);
    assert.equal(areInfoPanelViewModelsEqual(base, noisy), true);
    assert.notEqual(nextDay.signature, base.signature);
});

test('hudSnapshot info panel 会跟随展示用 operation、AI 决策和 human 标记变化', () => {
    const state = buildState();
    const base = selectInfoPanelViewModel(state);
    const withOperation = selectInfoPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                operations: {
                    op_1: {
                        factionId: 'faction_1',
                        id: 'op_1',
                        objective: 'Build industry',
                        status: 'running',
                        type: 'BUILD_CIVILIAN_FACTORY',
                    },
                },
            },
        },
    });
    const withDecision = selectInfoPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                aiDecisionRecords: {
                    decision_1: {
                        accepted: [{ proposalId: 'p1' }],
                        createdAtMs: 2000,
                        factionId: 'faction_2',
                        id: 'decision_1',
                        reasoningSummary: 'Expand carefully',
                        status: 'accepted',
                    },
                },
            },
        },
    });
    const aiOnly = selectInfoPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                factions: {
                    ...state.game.game.factions,
                    faction_1: {
                        ...state.game.game.factions.faction_1,
                        isHuman: false,
                    },
                },
            },
        },
    });

    assert.notEqual(withOperation.signature, base.signature);
    assert.notEqual(withDecision.signature, base.signature);
    assert.notEqual(aiOnly.signature, base.signature);
    assert.equal(withOperation.operationList[0].factionName, 'Faction One');
    assert.equal(withDecision.latestDecisionRecords[0].acceptedCount, 1);
    assert.equal(aiOnly.hasHumanPlayer, false);
});

test('hudSnapshot info panel 会派生最近实体战报并跟随战报数值变化', () => {
    const state = buildState();
    const withBattle = selectInfoPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                worldEvents: [
                    {
                        id: 'combat_1',
                        category: 'combat',
                        title: '实体交战',
                        summary: 'faction_1 contested Bravo.',
                        details: {
                            battleReport: {
                                captured: false,
                                contested: true,
                                damageDealt: 40,
                                damageTaken: 24,
                                destroyedEntityIds: ['militia_bravo'],
                                hits: 2,
                                missionId: 'mission_1',
                                misses: 1,
                                outOfRangeShots: 0,
                                retreated: false,
                                shotsFired: 3,
                                targetTerritoryId: 'Bravo',
                            },
                        },
                    },
                ],
            },
        },
    });
    const changedBattle = selectInfoPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                worldEvents: [
                    {
                        id: 'combat_1',
                        category: 'combat',
                        title: '实体交战',
                        summary: 'faction_1 contested Bravo.',
                        details: {
                            battleReport: {
                                captured: false,
                                contested: true,
                                damageDealt: 80,
                                damageTaken: 24,
                                destroyedEntityIds: ['militia_bravo'],
                                hits: 3,
                                missionId: 'mission_1',
                                misses: 1,
                                outOfRangeShots: 0,
                                retreated: false,
                                shotsFired: 4,
                                targetTerritoryId: 'Bravo',
                            },
                        },
                    },
                ],
            },
        },
    });

    assert.equal(withBattle.recentBattleReports.length, 1);
    assert.equal(withBattle.recentBattleReports[0].shotsFired, 3);
    assert.equal(withBattle.recentBattleReports[0].damageDealt, 40);
    assert.equal(withBattle.recentBattleReports[0].destroyedCount, 1);
    assert.notEqual(changedBattle.signature, withBattle.signature);
});

test('hudSnapshot info panel 会保留完整 AI 状态、思维链与记忆元数据', () => {
    const baseState = buildState();
    const state = {
        ...baseState,
        game: {
            ...baseState.game,
            game: {
                ...baseState.game.game,
                factions: {
                    ...baseState.game.game.factions,
                    faction_2: {
                        ...baseState.game.game.factions.faction_2,
                        commanderName: 'Aggressive Warlord',
                        technology: {
                            researching: {
                                technologyId: 'smart_grid',
                                progress: 45,
                                cost: 100,
                            },
                        },
                    },
                },
                aiMemories: {
                    faction_2: {
                        longTermGoal: 'Control central strait',
                        shortTermObjective: 'Reinforce border bastion',
                        notes: ['Ammo supply tight'],
                    },
                },
                aiStates: {
                    faction_2: {
                        factionId: 'faction_2',
                        status: 'thinking',
                        lastDecisionSource: 'llm',
                        lastModel: 'gpt-5.4-mini',
                        lastReasoningEffort: 'xhigh',
                        lastLatencyMs: 1450,
                        lastDecisionSummary: 'Holding center line',
                        lastError: null,
                        activeRequest: {
                            source: 'llm',
                            model: 'gpt-5.4-mini',
                            reasoningEffort: 'xhigh',
                            startedAtWallMs: 12345,
                        },
                        aiComputeReadiness: {
                            delayMs: 2000,
                            dataCenterShortage: true,
                            powerShortageCount: 1,
                        },
                        activeOperationIds: ['op_1'],
                        queuedOperationIds: [],
                    },
                },
                aiDecisionRecords: {
                    decision_1: {
                        id: 'decision_1',
                        factionId: 'faction_2',
                        day: 3,
                        createdAtMs: 5000,
                        status: 'accepted',
                        source: 'llm',
                        model: 'gpt-5.4-mini',
                        reasoningEffort: 'xhigh',
                        latencyMs: 1450,
                        reasoningSummary: 'Focus defense before counterattack',
                        thinkingTrace: 'Analyzed terrain modifiers and enemy corps readiness.',
                        researchSelection: 'smart_grid',
                        accepted: [{ proposalId: 'p1', operationType: 'MISSION', missionType: 'ASSAULT_TERRITORY', reason: 'Press weak flank' }],
                        deferred: [],
                        rejected: [{ proposalId: 'p2', operationType: 'BUILD_FACTORY', reason: 'Insufficient funds' }],
                        commandIntents: [{ intentId: 'i1', type: 'ASSAULT_TERRITORY', status: 'accepted', priority: 9, reason: 'Press weak flank' }],
                    },
                },
            },
        },
    };

    const vm = selectInfoPanelViewModel(state);
    assert.equal(vm.aiStateList.length, 1);
    assert.equal(vm.aiStateList[0].lastModel, 'gpt-5.4-mini');
    assert.equal(vm.aiStateList[0].lastLatencyMs, 1450);
    assert.equal(vm.aiStateList[0].memory.longTermGoal, 'Control central strait');
    assert.equal(vm.aiStateList[0].research.technologyId, 'smart_grid');
    assert.equal(vm.aiStateList[0].research.progressPercent, 45);
    assert.equal(vm.aiStateList[0].computeReadiness.dataCenterShortage, true);
    assert.equal(vm.latestDecisionRecords.length, 1);
    assert.equal(vm.latestDecisionRecords[0].thinkingTrace, 'Analyzed terrain modifiers and enemy corps readiness.');
    assert.equal(vm.latestDecisionRecords[0].acceptedItems.length, 1);
    assert.equal(vm.latestDecisionRecords[0].rejectedItems.length, 1);
    assert.equal(vm.latestDecisionRecords[0].commandIntents.length, 1);
});

test('selectInfoPanelViewModel 细分暴露流式推理阶段、冷却倒计时与空闲等待原因', () => {
    const state = {
        history: { snapshots: [], viewingTurn: -1 },
        game: {
            game: {
                ...buildGame(),
                simulationTimeMs: 10000,
                aiControls: { llmStrategy: true, localFactionPlanner: true },
                factions: {
                    faction_llm: { id: 'faction_llm', isHuman: false, name: 'LLM Thinker', actionPoints: 3, commandQueueCap: 4 },
                    faction_ap: { id: 'faction_ap', isHuman: false, name: 'No AP AI', actionPoints: 0, commandQueueCap: 4 },
                    faction_queue: { id: 'faction_queue', isHuman: false, name: 'Queue Full AI', actionPoints: 3, commandQueueCap: 2 },
                    faction_cd: { id: 'faction_cd', isHuman: false, name: 'Cooldown AI', actionPoints: 3, commandQueueCap: 4 },
                },
                aiStates: {
                    faction_llm: {
                        factionId: 'faction_llm',
                        status: 'thinking',
                        activeRequest: {
                            source: 'llm',
                            model: 'gpt-5.4-mini',
                            reasoningEffort: 'high',
                            startedAtWallMs: 9000,
                            stage: 'reasoning',
                            attempt: 2,
                            maxAttempts: 5,
                            reasoningChars: 640,
                            contentChars: 120,
                            livePreview: 'Preparing flank order',
                        },
                        queuedOperationIds: [],
                        activeOperationIds: [],
                    },
                    faction_ap: { factionId: 'faction_ap', status: 'idle', queuedOperationIds: [], activeOperationIds: [] },
                    faction_queue: { factionId: 'faction_queue', status: 'idle', queuedOperationIds: ['op1', 'op2'], activeOperationIds: [] },
                    faction_cd: { factionId: 'faction_cd', status: 'cooldown', cooldownUntilMs: 15500, queuedOperationIds: [], activeOperationIds: [] },
                },
            },
        },
    };

    const vm = selectInfoPanelViewModel(state);
    const byId = Object.fromEntries(vm.aiStateList.map((item) => [item.factionId, item]));
    assert.equal(byId.faction_llm.activeRequest.stage, 'reasoning');
    assert.equal(byId.faction_llm.activeRequest.attempt, 2);
    assert.equal(byId.faction_llm.activeRequest.reasoningChars, 640);
    assert.equal(byId.faction_llm.activeRequest.contentChars, 120);
    assert.equal(byId.faction_ap.idleReason, 'waiting_ap');
    assert.equal(byId.faction_queue.idleReason, 'queue_full');
    assert.equal(byId.faction_cd.cooldownRemainingMs, 5500);
});

test('selectInfoPanelViewModel 与 selectGameShellViewModel 在仅更新 aiLiveProgress 时命中缓存返回同一引用', () => {
    const baseState = {
        ...buildState(),
        game: {
            ...buildState().game,
            aiLiveProgress: {},
            game: {
                ...buildGame(),
                aiStates: {
                    faction_2: {
                        factionId: 'faction_2',
                        status: 'thinking',
                        activeRequest: {
                            source: 'llm',
                            model: 'mock-model',
                            stage: 'connecting',
                            startedAtWallMs: 5000,
                        },
                        queuedOperationIds: [],
                        activeOperationIds: [],
                    },
                },
            },
        },
    };

    const shellBefore = selectGameShellViewModel(baseState);
    const infoBefore = selectInfoPanelViewModel(baseState);

    const nextState = {
        ...baseState,
        game: {
            ...baseState.game,
            aiLiveProgress: {
                faction_2: {
                    stage: 'reasoning',
                    reasoningChars: 999,
                    contentChars: 0,
                    livePreview: 'flank route analysis',
                },
            },
        },
    };

    assert.equal(selectGameShellViewModel(nextState), shellBefore);
    assert.equal(selectInfoPanelViewModel(nextState), infoBefore);
    assert.equal(selectAiLiveProgressByFactionId(nextState, 'faction_2').reasoningChars, 999);
});

function buildState() {
    return {
        game: {
            game: buildGame(),
            mapMode: 'POLITICAL',
            view: { selectedTerritory: null },
        },
        history: {
            snapshots: [],
            viewingTurn: -1,
        },
    };
}

function buildGame() {
    return {
        activeCrisis: null,
        aiStates: {},
        factions: {
            faction_1: {
                color: '#00ff88',
                id: 'faction_1',
                isHuman: true,
                name: 'Faction One',
            },
            faction_2: {
                color: '#ff3366',
                id: 'faction_2',
                isHuman: false,
                name: 'Faction Two',
            },
        },
        gameStatus: 'realtime_running',
        log: [],
        operations: {},
        simulationTimeMs: 0,
        territories: {
            alpha: {
                id: 'alpha',
                name: 'Alpha',
                owner: 'faction_1',
            },
        },
        turn: {
            number: 1,
            phase: 'realtime_running',
        },
        winner: null,
        worldEvents: [
            {
                id: 'event_1',
                category: 'system',
                severity: 'info',
                title: 'Initial event',
            },
        ],
    };
}

test('command chronicle metadata remains scoped to the same six visible summaries', () => {
    const initial=buildState();
    const events=Array.from({length:8},(_,i)=>({id:'civic_'+i,title:'Delivery '+i,summary:'Local receipt '+i,
        category:'economy',severity:'info',occurredAtMs:i*1000,privateDetail:'not included'}));
    const update=worldEvents=>({...initial,game:{...initial.game,game:{...initial.game.game,worldEvents}}});
    const view=selectInfoPanelViewModel(update(events));
    assert.equal(view.worldEvents.length,6);
    assert.deepEqual(view.worldEvents[0],{id:'civic_0',title:'Delivery 0',summary:'Local receipt 0',
        category:'economy',severity:'info',occurredAtMs:0});
    const changed=selectInfoPanelViewModel(update([{...events[0],category:'technology'},...events.slice(1)]));
    assert.notEqual(changed.signature,view.signature);
    assert.equal(areInfoPanelViewModelsEqual(view,changed),false);
});
