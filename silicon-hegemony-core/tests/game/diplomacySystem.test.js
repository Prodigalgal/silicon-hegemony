import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CEASEFIRE_DURATION_MS,
    DIPLOMACY_STATES,
    WAR_GOAL_TYPES,
    adjustTension,
    buildRelationKey,
    canInitiateHostilities,
    createEmptyDiplomacyRoot,
    createWarGoal,
    declareWar,
    evaluateWarGoalProgress,
    getDiplomaticRelation,
    isAtWar,
    normalizeDiplomacyRoot,
    proposeCeasefire,
    summarizeDiplomacy,
    upsertWarGoal,
} from '../../src/game/diplomacySystem.js';

function buildState(overrides = {}) {
    return {
        simulationTimeMs: 1000,
        factions: {
            faction_1: { id: 'faction_1' },
            faction_2: { id: 'faction_2' },
        },
        territories: {
            Alpha: { id: 'Alpha', owner: 'faction_1' },
            Bravo: { id: 'Bravo', owner: 'faction_2' },
            Charlie: { id: 'Charlie', owner: null },
        },
        totalWarSandbox: {
            diplomacy: createEmptyDiplomacyRoot(),
        },
        ...overrides,
    };
}

test('关系键对称：(a,b) 与 (b,a) 指向同一条记录', () => {
    assert.equal(buildRelationKey('faction_1', 'faction_2'), buildRelationKey('faction_2', 'faction_1'));
    // 同势力或缺失 id 不成键。
    assert.equal(buildRelationKey('faction_1', 'faction_1'), null);
    assert.equal(buildRelationKey(null, 'faction_2'), null);
});

test('未建立关系时默认和平，旧存档与新增势力都自然合理', () => {
    const state = buildState();
    const relation = getDiplomaticRelation(state, 'faction_1', 'faction_2');
    assert.equal(relation.state, DIPLOMACY_STATES.PEACE);
    assert.equal(relation.tension, 0);
    assert.equal(isAtWar(state, 'faction_1', 'faction_2'), false);
});

test('宣战把关系切到 war 并产生可读事件', () => {
    const state = buildState();
    const result = declareWar(state, 'faction_1', 'faction_2', { nowMs: 5000 });

    assert.equal(result.ok, true);
    assert.equal(result.relation.state, DIPLOMACY_STATES.WAR);
    assert.equal(result.relation.declaredBy, 'faction_1');
    assert.equal(result.relation.warStartedAtMs, 5000);
    assert.equal(result.event.type, 'war_declared');
    assert.deepEqual(result.event.factionIds.sort(), ['faction_1', 'faction_2']);
});

test('canInitiateHostilities 只有战争状态才放行，但允许沙盒逃生口', () => {
    const state = buildState();

    // 和平 → 不允许。
    assert.equal(canInitiateHostilities(state, 'faction_1', 'faction_2').ok, false);
    assert.equal(canInitiateHostilities(state, 'faction_1', 'faction_2').reason, 'not_at_war');

    // 沙盒模式显式放行，避免锁死玩家自由玩法。
    assert.equal(canInitiateHostilities(state, 'faction_1', 'faction_2', { allowUndeclared: true }).ok, true);

    // 宣战后放行。
    const war = declareWar(state, 'faction_1', 'faction_2', { nowMs: 0 });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;
    assert.equal(canInitiateHostilities(state, 'faction_1', 'faction_2').ok, true);

    // 非法组合拒绝。
    assert.equal(canInitiateHostilities(state, 'faction_1', 'faction_1').reason, 'invalid_factions');
});

test('停火设置窗口，窗口内不能重新宣战', () => {
    const state = buildState();
    const war = declareWar(state, 'faction_1', 'faction_2', { nowMs: 0 });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;

    const ceasefire = proposeCeasefire(state, 'faction_1', 'faction_2', { nowMs: 2000 });
    assert.equal(ceasefire.ok, true);
    assert.equal(ceasefire.relation.state, DIPLOMACY_STATES.CEASEFIRE);
    assert.equal(ceasefire.relation.ceasefireUntilMs, 2000 + CEASEFIRE_DURATION_MS);

    state.totalWarSandbox.diplomacy.relations[ceasefire.relationKey] = ceasefire.relation;
    assert.equal(canInitiateHostilities(state, 'faction_1', 'faction_2').reason, 'ceasefire_active');

    // 非战争状态不能停火。
    const peaceState = buildState();
    assert.equal(proposeCeasefire(peaceState, 'faction_1', 'faction_2').reason, 'not_at_war');
});

test('紧张度累积到阈值会从和平升级为 tension，回落则回到和平', () => {
    const state = buildState();

    const rising = adjustTension(state, 'faction_1', 'faction_2', 50, { nowMs: 100 });
    assert.equal(rising.ok, true);
    assert.equal(rising.relation.tension, 50);
    assert.equal(rising.relation.state, DIPLOMACY_STATES.TENSION);
    assert.deepEqual(rising.escalated, { from: DIPLOMACY_STATES.PEACE, to: DIPLOMACY_STATES.TENSION });

    // 紧张度被钳制在 0-100。
    const clamped = adjustTension(state, 'faction_1', 'faction_2', 999);
    assert.equal(clamped.relation.tension, 100);
});

test('紧张度是关系自然演化入口：解放后回落至和平', () => {
    const state = buildState();
    const rising = adjustTension(state, 'faction_1', 'faction_2', 50, { nowMs: 0 });
    state.totalWarSandbox.diplomacy.relations[rising.relationKey] = rising.relation;

    const falling = adjustTension(state, 'faction_1', 'faction_2', -40, { nowMs: 1000 });
    assert.ok(falling.relation.tension < 30);
    assert.equal(falling.relation.state, DIPLOMACY_STATES.PEACE);
});

test('战争目标进度按攻击方实际控制的目标地块比例计算', () => {
    const state = buildState();
    const goal = createWarGoal({
        id: 'goal_1',
        type: WAR_GOAL_TYPES.BORDER,
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryIds: ['Bravo', 'Charlie'],
    });

    // 一个都没占 → 0%。
    let progress = evaluateWarGoalProgress(state, goal);
    assert.equal(progress.controlledCount, 0);
    assert.equal(progress.progress, 0);
    assert.equal(progress.satisfied, false);

    // 占一个 → 50%。
    state.territories.Charlie.owner = 'faction_1';
    progress = evaluateWarGoalProgress(state, goal);
    assert.equal(progress.controlledCount, 1);
    assert.equal(progress.progress, 0.5);
    assert.equal(progress.satisfied, false);

    // 全占 → 达成。
    state.territories.Bravo.owner = 'faction_1';
    progress = evaluateWarGoalProgress(state, goal);
    assert.equal(progress.satisfied, true);
    assert.equal(progress.progress, 1);
});

test('upsertWarGoal 以不可变方式写入外交根', () => {
    const root = createEmptyDiplomacyRoot();
    const goal = createWarGoal({ id: 'goal_x', targetTerritoryIds: ['Bravo'] });
    const next = upsertWarGoal(root, goal);

    assert.equal(next.warGoals.goal_x.id, 'goal_x');
    // 原对象不被修改。
    assert.deepEqual(root.warGoals, {});
});

test('外交摘要同时供本地规则与 LLM 使用，含交战列表与战争目标', () => {
    const state = buildState();
    const war = declareWar(state, 'faction_1', 'faction_2', { nowMs: 0 });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;
    state.totalWarSandbox.diplomacy = upsertWarGoal(state.totalWarSandbox.diplomacy, createWarGoal({
        id: 'goal_1',
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryIds: ['Bravo'],
    }));

    const summary = summarizeDiplomacy(state, 'faction_1');
    assert.deepEqual(summary.atWarWith, ['faction_2']);
    assert.deepEqual(summary.hostileFactionIds, ['faction_2']);
    assert.equal(summary.warCount, 1);
    assert.equal(summary.activeWarGoals.length, 1);
    assert.equal(summary.activeWarGoals[0].role, 'attacker');
    assert.equal(summary.activeWarGoals[0].progress, 0);
});

test('normalizeDiplomacyRoot 对损坏输入安全回退', () => {
    assert.deepEqual(normalizeDiplomacyRoot(null), createEmptyDiplomacyRoot());
    assert.deepEqual(normalizeDiplomacyRoot({ bad: true }), createEmptyDiplomacyRoot());
    // 合法输入保留内容。
    const root = normalizeDiplomacyRoot({ relations: { a: { state: 'war' } }, warGoals: {}, recentEvents: [] });
    assert.equal(root.relations.a.state, 'war');
});

// ---------- 引擎接入：外交动作与 tick 演化 ----------

test('引擎 applyDiplomaticAction 可宣战并写入 worldEvents', async () => {
    const { RealtimeSimulationEngine } = await import('../../src/engine/RealtimeSimulationEngine.js');
    const { createInitialGameState } = await import('../../src/game/utils.js');
    const { installMockTerritoryCatalog } = await import('../helpers/mockTerritoryCatalog.js');
    installMockTerritoryCatalog();

    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'F1', isHuman: true },
        { name: 'F2', isHuman: false },
    ]));

    const result = engine.applyDiplomaticAction(state, 'faction_1', {
        type: 'DECLARE_WAR',
        targetFactionId: 'faction_2',
    });

    assert.equal(result.ok, true);
    assert.equal(result.relation.state, DIPLOMACY_STATES.WAR);
    assert.equal(isAtWar(state, 'faction_1', 'faction_2'), true);

    // 宣战必须出现在 worldEvents，供 UI 时间线呈现。
    const warEvent = (state.worldEvents ?? []).find((event) => event.details?.diplomacyEventType === 'war_declared');
    assert.ok(warEvent, '宣战未写入 worldEvents');
    assert.equal(warEvent.category, 'diplomacy');
});

test('引擎 applyDiplomaticAction 拒绝未知目标与非支持动作', async () => {
    const { RealtimeSimulationEngine } = await import('../../src/engine/RealtimeSimulationEngine.js');
    const { createInitialGameState } = await import('../../src/game/utils.js');
    const { installMockTerritoryCatalog } = await import('../helpers/mockTerritoryCatalog.js');
    installMockTerritoryCatalog();

    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'F1', isHuman: true },
        { name: 'F2', isHuman: false },
    ]));

    assert.equal(
        engine.applyDiplomaticAction(state, 'faction_1', { type: 'DECLARE_WAR', targetFactionId: 'nope' }).reason,
        'unknown_target_faction',
    );
    assert.equal(
        engine.applyDiplomaticAction(state, 'faction_1', { type: 'SIGN_ALLIANCE', targetFactionId: 'faction_2' }).reason,
        'unsupported_diplomatic_action',
    );
    // 停火需要先处于战争状态。
    assert.equal(
        engine.applyDiplomaticAction(state, 'faction_1', { type: 'PROPOSE_CEASEFIRE', targetFactionId: 'faction_2' }).reason,
        'not_at_war',
    );
});

test('引擎外交 tick 会让紧张度随时间回落并让停火到期', async () => {
    const { RealtimeSimulationEngine } = await import('../../src/engine/RealtimeSimulationEngine.js');
    const { createInitialGameState } = await import('../../src/game/utils.js');
    const { installMockTerritoryCatalog } = await import('../helpers/mockTerritoryCatalog.js');
    installMockTerritoryCatalog();

    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(createInitialGameState([
        { name: 'F1', isHuman: true },
        { name: 'F2', isHuman: false },
    ]));

    // 宣战 → 停火（含窗口）
    engine.applyDiplomaticAction(state, 'faction_1', { type: 'DECLARE_WAR', targetFactionId: 'faction_2' });
    const ceasefire = engine.applyDiplomaticAction(state, 'faction_1', {
        type: 'PROPOSE_CEASEFIRE',
        targetFactionId: 'faction_2',
    });
    assert.equal(ceasefire.ok, true);

    // 推进超过停火窗口：tick 应把关系恢复为和平。
    // 注意 advanceSimulation 返回新状态（克隆语义），必须接住返回值。
    const ceasefireUntilMs = ceasefire.relation.ceasefireUntilMs;
    state = engine.advanceSimulation({ ...state, simulationTimeMs: ceasefireUntilMs + 60000 }, 1000);

    const relation = getDiplomaticRelation(state, 'faction_1', 'faction_2');
    assert.equal(relation.state, DIPLOMACY_STATES.PEACE, `停火到期后应回到和平，实际 ${relation.state}`);
    const expiredEvent = (state.totalWarSandbox.diplomacy.recentEvents ?? [])
        .find((event) => event.type === 'ceasefire_expired');
    assert.ok(expiredEvent, '停火到期应记录事件');
});

test('发起跨境敌对突击任务自动升级为正式战争状态、生成战争目标并出现在全局战争列表中', async () => {
    const { RealtimeSimulationEngine } = await import('../../src/engine/RealtimeSimulationEngine.js');
    const { createInitialGameState, START_LOCATION_MODE } = await import('../../src/game/utils.js');
    const { createMissionFromCommandIntent } = await import('../../src/game/totalWarSandboxMissionSystem.js');
    const { getAdjacentTerritories } = await import('../../src/game/mapUtils.js');
    const { summarizeGlobalWars } = await import('../../src/game/diplomacySystem.js');
    const { selectInfoPanelViewModel } = await import('../../src/store/hudSnapshotSelectors.js');

    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Red Union', isHuman: false },
        { name: 'Blue Coalition', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: 'SH-AUTO-WAR-01',
        regionCount: 36,
        archetype: 'continental',
    }));

    const owned = Object.values(state.territories).find((t) => t.owner === 'faction_1');
    const targetId = getAdjacentTerritories(owned.id).find((id) => state.territories[id]?.owner !== 'faction_1');
    state.territories[targetId].owner = 'faction_2';

    const beforeVm = selectInfoPanelViewModel({ game: { game: state }, history: { snapshots: [], viewingTurn: -1 } });
    assert.equal(isAtWar(state, 'faction_1', 'faction_2'), false);
    assert.equal(beforeVm.diplomacy.globalWars.length, 0);

    const res = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: targetId,
    }, { nowMs: 1000 });
    assert.equal(res.ok, true);
    assert.equal(isAtWar(state, 'faction_1', 'faction_2'), true);

    const globalWars = summarizeGlobalWars(state);
    assert.equal(globalWars.length, 1);
    assert.ok(globalWars[0].goals.length >= 1);

    const afterVm = selectInfoPanelViewModel({ game: { game: state }, history: { snapshots: [], viewingTurn: -1 } });
    assert.equal(afterVm.diplomacy.globalWars.length, 1);
    assert.notEqual(afterVm.signature, beforeVm.signature, 'diplomacy change must invalidate InfoPanel signature');
});
