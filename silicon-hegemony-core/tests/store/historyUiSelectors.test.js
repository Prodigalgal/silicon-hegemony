import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    areHistoryChartViewModelsEqual,
    areTimelineViewModelsEqual,
    selectHistoryChartViewModel,
    selectLiveTelemetryChartViewModel,
    selectTimelineViewModel,
} from '../../src/store/historyUiSelectors.js';

test('history UI selectors 在快照不足时返回空 view model', () => {
    const state = buildState({ snapshots: [buildSnapshot(1)] });
    const timeline = selectTimelineViewModel(state);
    const chart = selectHistoryChartViewModel(state);

    assert.equal(timeline.hasTimeline, false);
    assert.equal(timeline.signature, 'empty');
    assert.equal(chart.snapshotCount, 0);
    assert.equal(chart.signature, 'empty');
});

test('timeline selector 只暴露 slider 所需 turn 信息并跟随 viewingTurn', () => {
    const state = buildState();
    const base = selectTimelineViewModel(state);
    const changedViewingTurn = selectTimelineViewModel({
        ...state,
        history: {
            ...state.history,
            viewingTurn: 0,
        },
    });

    assert.equal(base.hasTimeline, true);
    assert.deepEqual(base.turnNumbers, [1, 2, 3]);
    assert.equal(base.maxTurnIndex, 2);
    assert.equal(base.sliderValue, 2);
    assert.equal(changedViewingTurn.sliderValue, 0);
    assert.notEqual(changedViewingTurn.signature, base.signature);
});

test('history UI selectors 会忽略旧完整快照中的日志和 AI 噪音', () => {
    const state = buildState();
    const baseTimeline = selectTimelineViewModel(state);
    const baseChart = selectHistoryChartViewModel(state);
    const noisyState = buildState({
        snapshots: [
            buildSnapshot(1, { log: [{ id: 'log_1', message: 'noise' }] }),
            buildSnapshot(2, {
                aiStates: { faction_2: { factionId: 'faction_2', status: 'thinking' } },
                worldEvents: [{ id: 'event_1', title: 'noise' }],
            }),
            buildSnapshot(3, { simulationTimeMs: 180000 }),
        ],
    });
    const noisyTimeline = selectTimelineViewModel(noisyState);
    const noisyChart = selectHistoryChartViewModel(noisyState);

    assert.strictEqual(noisyTimeline, baseTimeline);
    assert.strictEqual(noisyChart, baseChart);
    assert.equal(noisyTimeline.signature, baseTimeline.signature);
    assert.equal(noisyChart.signature, baseChart.signature);
    assert.equal(areTimelineViewModelsEqual(baseTimeline, noisyTimeline), true);
    assert.equal(areHistoryChartViewModelsEqual(baseChart, noisyChart), true);
});

test('history chart selector 会生成各指标的 chart-friendly 数据集', () => {
    const viewModel = selectHistoryChartViewModel(buildState());

    assert.equal(viewModel.snapshotCount, 3);
    assert.deepEqual(viewModel.labels, ['T1', 'T2', 'T3']);
    assert.deepEqual(
        viewModel.datasetsByMetric.totalArmy.find((dataset) => dataset.factionId === 'faction_1').data,
        [1150, 1300, 1450],
    );
    assert.deepEqual(
        viewModel.datasetsByMetric.money.find((dataset) => dataset.factionId === 'faction_2').data,
        [500, 700, 900],
    );
    assert.deepEqual(
        viewModel.datasetsByMetric.territory_count.find((dataset) => dataset.factionId === 'faction_1').data,
        [1, 2, 2],
    );
});

test('history chart selector 会跟随图表展示字段变化', () => {
    const state = buildState();
    const base = selectHistoryChartViewModel(state);
    const changedMoney = selectHistoryChartViewModel(buildState({
        snapshots: [
            buildSnapshot(1),
            buildSnapshot(2, {
                factions: {
                    faction_1: { money: 2200 },
                },
            }),
            buildSnapshot(3),
        ],
    }));
    const changedOwner = selectHistoryChartViewModel(buildState({
        snapshots: [
            buildSnapshot(1),
            buildSnapshot(2),
            buildSnapshot(3, {
                territories: {
                    beta: { owner: 'faction_2' },
                },
            }),
        ],
    }));

    assert.notEqual(changedMoney.signature, base.signature);
    assert.notEqual(changedOwner.signature, base.signature);
});

function buildState(overrides = {}) {
    return {
        history: {
            snapshots: overrides.snapshots ?? [
                buildSnapshot(1),
                buildSnapshot(2),
                buildSnapshot(3),
            ],
            viewingTurn: overrides.viewingTurn ?? -1,
        },
    };
}

function buildSnapshot(turnNumber, overrides = {}) {
    const baseFactions = {
        faction_1: {
            color: '#00ff88',
            id: 'faction_1',
            money: 1000 + turnNumber * 100,
            name: 'Faction One',
            totalArmy: {
                militia: 100 + turnNumber * 50,
                regulars: 900 + turnNumber * 100,
            },
        },
        faction_2: {
            color: '#ff3366',
            id: 'faction_2',
            money: 300 + turnNumber * 200,
            name: 'Faction Two',
            totalArmy: {
                militia: 400,
                regulars: 500,
            },
        },
    };
    const baseTerritories = {
        alpha: {
            id: 'alpha',
            owner: 'faction_1',
        },
        beta: {
            id: 'beta',
            owner: turnNumber === 1 ? 'faction_2' : 'faction_1',
        },
    };

    return {
        aiStates: overrides.aiStates ?? {},
        factions: mergeNested(baseFactions, overrides.factions),
        log: overrides.log ?? [],
        simulationTimeMs: overrides.simulationTimeMs ?? 0,
        territories: mergeNested(baseTerritories, overrides.territories),
        turn: {
            number: turnNumber,
            phase: 'realtime_running',
        },
        worldEvents: overrides.worldEvents ?? [],
    };
}

function mergeNested(base, overrides = {}) {
    return Object.fromEntries(
        Object.entries(base).map(([key, value]) => [
            key,
            {
                ...value,
                ...(overrides?.[key] ?? {}),
            },
        ]),
    );
}

test('selectLiveTelemetryChartViewModel 支持 6 维实时指标与少于 2 点时的实时排行', () => {
    const baseState = {
        game: {
            game: buildSnapshot(1, {
                factions: {
                    faction_1: { avgSatisfaction: 78, warExhaustion: 12, technology: { completed: ['t1'] } },
                    faction_2: { avgSatisfaction: 62, warExhaustion: 4, technology: { completed: [] } },
                },
            }),
            view: {},
        },
        history: {
            snapshots: [],
            telemetrySeries: [
                {
                    simTimeMs: 0,
                    simDay: 1,
                    factions: {
                        faction_1: { id: 'faction_1', name: 'One', color: '#00ff88', totalArmy: 1000, territory_count: 1, money: 500, avgSatisfaction: 75, techCompleted: 0, warExhaustion: 0 },
                    },
                },
            ],
            viewingTurn: -1,
        },
    };
    const single = selectLiveTelemetryChartViewModel(baseState);
    assert.equal(single.sampleCount, 1);
    assert.ok(single.leaderboardByMetric.avgSatisfaction.length === 2);
    assert.equal(single.leaderboardByMetric.techCompleted[0].value, 1);

    const multi = selectLiveTelemetryChartViewModel({
        ...baseState,
        history: {
            ...baseState.history,
            telemetrySeries: [
                ...baseState.history.telemetrySeries,
                {
                    simTimeMs: 15000,
                    simDay: 2,
                    factions: {
                        faction_1: { id: 'faction_1', name: 'One', color: '#00ff88', totalArmy: 1250, territory_count: 2, money: 820, avgSatisfaction: 78, techCompleted: 1, warExhaustion: 12 },
                    },
                },
            ],
        },
    });
    assert.equal(multi.sampleCount, 2);
    assert.deepEqual(multi.labels, ['D1', 'D2']);
    assert.deepEqual(multi.datasetsByMetric.warExhaustion[0].data, [0, 12]);
});
