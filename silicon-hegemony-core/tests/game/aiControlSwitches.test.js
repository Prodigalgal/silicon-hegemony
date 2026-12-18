import test from 'node:test';
import assert from 'node:assert/strict';
import {
    AI_CONTROL_SWITCH_KEYS,
    DEFAULT_AI_CONTROL_SWITCHES,
    isLlmStrategyEnabled,
    isLocalFactionPlannerEnabled,
    isWorldAutonomyEnabled,
    normalizeAiControlSwitches,
    readAiControlSwitches,
    shouldPlanFactionLocally,
} from '../../src/game/aiControlSwitches.js';
import { selectReadyAiFactionIds } from '../../src/services/aiScheduler.js';

test('三层开关默认全开，且缺失字段回退默认值', () => {
    assert.deepEqual(normalizeAiControlSwitches({}), { ...DEFAULT_AI_CONTROL_SWITCHES });
    assert.deepEqual(readAiControlSwitches({}), { ...DEFAULT_AI_CONTROL_SWITCHES });

    // 旧存档没有该字段时，三个判定器都应返回"开启"，保证行为不变。
    assert.equal(isWorldAutonomyEnabled({}), true);
    assert.equal(isLocalFactionPlannerEnabled({}), true);
    assert.equal(isLlmStrategyEnabled({}), true);
});

test('三层开关可从游戏状态根或 state.game 读取', () => {
    const controls = {
        worldAutonomyEnabled: false,
        localFactionPlannerEnabled: true,
        llmStrategyEnabled: false,
    };

    // 引擎内传的是游戏对象本身。
    assert.equal(isWorldAutonomyEnabled({ aiControls: controls }), false);
    assert.equal(isLlmStrategyEnabled({ aiControls: controls }), false);
    // UI 侧可能拿到顶层 state，此时走 state.game.aiControls。
    assert.equal(isWorldAutonomyEnabled({ game: { aiControls: controls } }), false);
    assert.equal(isLocalFactionPlannerEnabled({ game: { aiControls: controls } }), true);
});

test('三层开关彼此独立，关闭一层不影响其它层', () => {
    const onlyWorldOff = normalizeAiControlSwitches({ worldAutonomyEnabled: false });
    assert.equal(onlyWorldOff.worldAutonomyEnabled, false);
    assert.equal(onlyWorldOff.localFactionPlannerEnabled, true);
    assert.equal(onlyWorldOff.llmStrategyEnabled, true);

    const onlyLlmOff = normalizeAiControlSwitches({ llmStrategyEnabled: false });
    assert.equal(onlyLlmOff.llmStrategyEnabled, false);
    assert.equal(onlyLlmOff.worldAutonomyEnabled, true);
    assert.equal(onlyLlmOff.localFactionPlannerEnabled, true);
});

test('AI_CONTROL_SWITCH_KEYS 覆盖全部三个开关且无多余项', () => {
    assert.deepEqual(
        [...AI_CONTROL_SWITCH_KEYS].sort(),
        Object.keys(DEFAULT_AI_CONTROL_SWITCHES).sort(),
    );
});

test('关闭本地势力规划后调度器不再返回任何 AI 势力', () => {
    const buildGameData = (aiControls) => ({
        aiControls,
        aiStates: {
            faction_2: { factionId: 'faction_2', status: 'ready' },
            faction_3: { factionId: 'faction_3', status: 'ready' },
        },
        factions: {
            faction_1: { id: 'faction_1', isHuman: true },
            faction_2: { id: 'faction_2', isHuman: false },
            faction_3: { id: 'faction_3', isHuman: false },
        },
    });

    // 默认（开启）：两个 AI 势力都被调度。
    assert.deepEqual(
        selectReadyAiFactionIds(buildGameData(DEFAULT_AI_CONTROL_SWITCHES)).sort(),
        ['faction_2', 'faction_3'],
    );

    // 关闭本地规划：AI 势力按兵不动，人类势力本来就不在调度范围。
    assert.deepEqual(
        selectReadyAiFactionIds(buildGameData({ localFactionPlannerEnabled: false })),
        [],
    );

    // 只关 LLM 不应影响本地规划：AI 势力仍会被调度（改由本地规则决策）。
    assert.deepEqual(
        selectReadyAiFactionIds(buildGameData({ llmStrategyEnabled: false })).sort(),
        ['faction_2', 'faction_3'],
    );
});

test('shouldPlanFactionLocally 只对非人类势力且本地规划开启时返回 true', () => {
    const state = {
        aiControls: { localFactionPlannerEnabled: true },
        factions: {
            human: { id: 'human', isHuman: true },
            ai: { id: 'ai', isHuman: false },
        },
    };

    assert.equal(shouldPlanFactionLocally(state, 'ai'), true);
    assert.equal(shouldPlanFactionLocally(state, 'human'), false);
    assert.equal(shouldPlanFactionLocally(state, 'missing'), false);
    assert.equal(
        shouldPlanFactionLocally({ ...state, aiControls: { localFactionPlannerEnabled: false } }, 'ai'),
        false,
    );
});
