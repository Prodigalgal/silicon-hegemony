import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import {
    AUTO_REBELLION_GRACE_MS,
    REBELLION_TYPES,
    processRebellionSchismTick,
    suppressDefeatedRebels,
    triggerFactionRebellion,
} from '../../src/game/battlefield/rebellionSchismSystem.js';
import { damageWorldSite } from '../../src/game/sovereignty/worldSites.js';
import { isAtWar } from '../../src/game/diplomacySystem.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { AIServiceController } from '../../src/services/AIServiceController.js';
import { buildAiBoardContext } from '../../src/game/aiBoardContext.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { checkForEliminatedFactions } from '../../src/engine/realtime/realtimeState.js';

function createRebellionTestState(seed = 'REBELLION-TEST-01') {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { id: 'faction_1', name: '赤星联邦', color: '#dc2626', isHuman: true },
            { id: 'faction_2', name: '青原共和', color: '#16a34a', isHuman: false },
            { id: 'faction_3', name: '蓝盾联盟', color: '#2563eb', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: seed,
            archetype: 'continental',
            regionCount: 44,
            pixelSandbox: true,
        },
    );
    const state = engine.initializeState(raw);
    const sim = ensureBattlefieldSimulation(state);
    return { engine, state, sim };
}

test('叛变与分裂：军团哗变、外城独立与民众起义均划出有机领土、转移兵民并立即爆发内战且不被误判覆灭', () => {
    const { state, sim } = createRebellionTestState('REBELLION-CORE-01');
    const f2CountBefore = sim.countFactionUnits('faction_2');
    assert.ok(f2CountBefore >= 40);

    // 1. 触发前线军团哗变（先让 faction_2 集结一支军团）
    const f2City = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_2' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(f2City);
    sim.issueAssaultOrder(state, 'faction_2', Math.min(0.92, f2City.planeX + 0.06), f2City.planeY, { forceRatio: 0.4 });

    const mutiny = triggerFactionRebellion(state, sim, 'faction_2', {
        rebellionType: REBELLION_TYPES.MILITARY_MUTINY,
        cause: '前线断补厌战哗变',
        nowMs: 60_000,
    });
    assert.equal(mutiny.ok, true);
    const rebelId = mutiny.rebelFactionId;
    const rebelFaction = state.factions[rebelId];
    assert.ok(rebelFaction, 'rebel faction must be registered in state.factions');
    assert.equal(rebelFaction.isHuman, false);
    assert.equal(rebelFaction.isRebelFaction, true);
    assert.equal(rebelFaction.parentFactionId, 'faction_2');
    assert.equal(rebelFaction.rootOriginFactionId, 'faction_2');
    assert.equal(rebelFaction.inheritedAiEndpointFrom, 'faction_2');
    assert.notEqual(rebelFaction.color.toLowerCase(), state.factions.faction_2.color.toLowerCase());

    // 2. 验证叛军飞地拥有首都司令部，以及可为工人提供建材的仓库或补给站
    assert.ok(mutiny.paintedCells > 0, 'rebellion should carve sovereignty cells for rebel enclave');
    assert.ok(state.sovereigntyField.palette.includes(rebelId));
    const hqProbe = querySovereigntyAtPlane(state, mutiny.epicenter[0], mutiny.epicenter[1]);
    assert.equal(hqProbe.ownerFactionId, rebelId);

    const rebelSites = Object.values(state.worldSites.byId).filter((s) => s.ownerFactionId === rebelId);
    assert.ok(rebelSites.some((s) => s.kind === WORLD_SITE_KINDS.CITY && s.isCapital), 'rebel must own capital HQ city');
    const hasMaterialSource = rebelSites.some((site) => (
        site.status === 'operational'
        && (site.kind === WORLD_SITE_KINDS.MATERIAL_WAREHOUSE || site.kind === WORLD_SITE_KINDS.SUPPLY_DEPOT)
    ));
    assert.ok(hasMaterialSource, 'rebel must own an operational material warehouse or supply depot');

    // 3. 验证倒戈部队已切换至新叛军阵营，且母国与叛军立即进入全面内战状态
    assert.ok(sim.countFactionUnits(rebelId) >= 12, `expected defected rebel units, got ${sim.countFactionUnits(rebelId)}`);
    assert.equal(isAtWar(state, rebelId, 'faction_2'), true, 'rebel and parent must immediately be at war');

    // 4. 验证 checkForEliminatedFactions 不会将刚分裂出的叛军误判覆灭
    checkForEliminatedFactions(state);
    assert.equal(state.factions[rebelId].isDefeated, false);

    // 5. 验证 AI 战略简报明确向大模型暴露叛军谱系与继承端点来源
    const board = buildAiBoardContext(state, rebelFaction);
    assert.equal(board.faction.isRebelFaction, true);
    assert.equal(board.faction.parentFactionId, 'faction_2');
    assert.equal(board.faction.inheritedAiEndpointFrom, 'faction_2');
    assert.equal(board.pixelSandbox?.rebellionStatus?.isRebelFaction, true);
});

test('仅在极端复合危机下自动触发分裂，普通玩家不能强制触发', () => {
    const { engine, state, sim } = createRebellionTestState('REBELLION-AUTO-02');
    state.simulationTimeMs = AUTO_REBELLION_GRACE_MS + 5_000;

    // 1. 普通局部压力（中等厌战、高税、普通低钱、未达极端崩盘）绝不应动不动触发叛变！
    state.factions.faction_2.warExhaustion = 45;
    state.factions.faction_2.tax_rate = 'HIGH';
    state.factions.faction_2.money = 120;
    state.factions.faction_2.avgSatisfaction = 44;
    state.factions.faction_2.unrest = 68;
    state.factions.faction_2.stability = 34;

    // 2. 极端多重崩盘（极高厌战 + 破产 + 民怨沸腾 + 极高动荡与极低稳定度）才自动触发叛变！
    state.factions.faction_3.warExhaustion = 92;
    state.factions.faction_3.tax_rate = 'HIGH';
    state.factions.faction_3.money = 10;
    state.factions.faction_3.avgSatisfaction = 14;
    state.factions.faction_3.unrest = 93;
    state.factions.faction_3.stability = 14;

    const spawned = processRebellionSchismTick(state, sim, 3_000);
    assert.equal(spawned.length, 1, 'only extreme multi-crisis collapse past grace period must auto-trigger schism');
    assert.equal(spawned[0].parentFactionId, 'faction_3');
    assert.equal(spawned[0].inheritedAiEndpointFrom, 'faction_3');
    const moderateRebels = Object.values(state.factions).filter((f) => f.parentFactionId === 'faction_2');
    assert.equal(moderateRebels.length, 0, 'moderate pressure faction must NOT prematurely rebel');

    // 玩家不能通过旧指令触发其他势力分裂。
    const afterAction = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.SANDBOX_TRIGGER_REBELLION,
        target_faction_id: 'faction_2',
        rebellion_type: REBELLION_TYPES.CIVIL_UPRISING,
        cause: '沙盒测试起义',
    }]);
    assert.equal(afterAction.playerOperationFeedback?.accepted, 0);
    assert.ok(!Object.values(afterAction.factions).some(f => f.parentFactionId === 'faction_2'));
    assert.ok(triggerFactionRebellion(afterAction, sim, 'faction_2', {
        rebellionType: REBELLION_TYPES.CIVIL_UPRISING, cause: '沙盒测试起义', nowMs: state.simulationTimeMs,
    }).ok);
    const f2Rebels = Object.values(afterAction.factions).filter((f) => f.parentFactionId === 'faction_2');
    assert.equal(f2Rebels.length, 1);
    assert.equal(f2Rebels[0].rebellionType, REBELLION_TYPES.CIVIL_UPRISING);
});

test('叛变分裂阵营（含多代连续分裂）自动继承原阵营 AI 指挥端点并在实时决策中调用同一端点与模型', async () => {
    const { state, sim } = createRebellionTestState('REBELLION-ENDPOINT-03');
    const origConfigs = AIServiceController.getAiConfigurations();
    const origRunner = AIServiceController.decisionRunner;
    const origStore = AIServiceController.store;

    try {
        // 1. 为母国 faction_2 配置专属 AI 指挥端点
        const parentEndpoint = {
            providerId: 'openai_compatible',
            aiExecutionMode: 'llm',
            llmEnabled: true,
            baseUrl: 'https://command-hq.example.ai/v1',
            model: 'deepseek-strategist-v3',
            apiKey: 'sk-faction2-inherited-key-888',
            reasoningEffort: 'high',
            timeoutSec: 95,
            commanderName: '铁腕元帅',
            supplementalStrategy: '优先稳固防线并集结装甲矛头反推。',
        };

        let liveState = state;
        const dispatched = [];
        AIServiceController.resetSession();
        AIServiceController.init({
            dispatch: (action) => {
                dispatched.push(action);
                return action;
            },
            getState: () => ({ game: { game: liveState } }),
        });
        AIServiceController.setAiConfigurations({
            faction_2: parentEndpoint,
            faction_3: {
                providerId: 'gemini',
                baseUrl: 'https://other.example.ai/v1',
                model: 'other-model',
                apiKey: 'sk-other-key',
            },
        });

        // 2. 第一代叛变：faction_2 -> rebel1
        const gen1 = triggerFactionRebellion(liveState, sim, 'faction_2', {
            rebellionType: REBELLION_TYPES.MILITARY_MUTINY,
            nowMs: 50_000,
        });
        assert.equal(gen1.ok, true);
        const rebel1Id = gen1.rebelFactionId;

        const cfg1 = AIServiceController.resolveFactionAiConfig(rebel1Id, liveState);
        assert.ok(cfg1, 'gen-1 rebel must inherit AI config');
        assert.equal(cfg1.baseUrl, parentEndpoint.baseUrl);
        assert.equal(cfg1.providerId, parentEndpoint.providerId);
        assert.equal(cfg1.model, parentEndpoint.model);
        assert.equal(cfg1.apiKey, parentEndpoint.apiKey);
        assert.equal(cfg1.reasoningEffort, parentEndpoint.reasoningEffort);
        assert.equal(cfg1.timeoutSec, parentEndpoint.timeoutSec);
        assert.equal(cfg1._inheritedFrom, 'faction_2');

        // 3. 第二代连续分裂：rebel1 -> rebel2（依然严格追溯并继承原 faction_2 的 AI 指挥端点！）
        const gen2 = triggerFactionRebellion(liveState, sim, rebel1Id, {
            rebellionType: REBELLION_TYPES.CIVIL_UPRISING,
            nowMs: 130_000,
        });
        assert.equal(gen2.ok, true);
        const rebel2Id = gen2.rebelFactionId;
        assert.equal(liveState.factions[rebel2Id].inheritedAiEndpointFrom, 'faction_2');

        const cfg2 = AIServiceController.resolveFactionAiConfig(rebel2Id, liveState);
        assert.ok(cfg2, 'gen-2 splinter must transitively inherit original parent AI endpoint');
        assert.equal(cfg2.baseUrl, parentEndpoint.baseUrl);
        assert.equal(cfg2.model, parentEndpoint.model);
        assert.equal(cfg2.apiKey, parentEndpoint.apiKey);
        assert.equal(cfg2._inheritedFrom, 'faction_2');

        // 4. 真实走一遍 AIServiceController.generateRealtimeDecision，验证传给底层 LLM runner 的端点完全一致！
        let capturedConfig = null;
        let capturedPrompt = null;
        AIServiceController.setDecisionRunner(async (fullAiConfig, prompt) => {
            capturedConfig = fullAiConfig;
            capturedPrompt = JSON.parse(prompt);
            return {
                decision: {
                    reasoningSummary: '叛军已使用继承的指挥端点完成作战部署',
                    optionId: 'continue',
                },
                meta: {
                    source: 'llm',
                    model: fullAiConfig.model,
                    providerLabel: 'OpenAI Compatible',
                    latencyMs: 12,
                },
            };
        });

        const runRes = await AIServiceController.generateRealtimeDecision(rebel1Id, liveState, { ignoreCooldown: true });
        assert.equal(runRes.ok, true);
        assert.equal(runRes.source, 'llm');
        assert.ok(capturedConfig, 'decisionRunner should receive inherited fullAiConfig');
        assert.equal(capturedConfig.baseUrl, parentEndpoint.baseUrl);
        assert.equal(capturedConfig.model, parentEndpoint.model);
        assert.equal(capturedConfig.apiKey, parentEndpoint.apiKey);
        assert.equal(capturedPrompt?.Board?.faction?.id, rebel1Id);
        assert.equal(capturedPrompt?.Board?.faction?.isRebelFaction, true);
        assert.equal(capturedPrompt?.Board?.faction?.inheritedAiEndpointFrom, 'faction_2');

        // 5. 若中途更新母国 AI 指挥端点模型，已分裂阵营同步继承最新端点
        AIServiceController.updateFactionConfiguration('faction_2', { model: 'deepseek-strategist-v4' });
        const refreshed = AIServiceController.resolveFactionAiConfig(rebel1Id, liveState);
        assert.equal(refreshed.model, 'deepseek-strategist-v4');
    } finally {
        AIServiceController.resetSession();
        AIServiceController.setDecisionRunner(origRunner);
        AIServiceController.setAiConfigurations(origConfigs || {});
        AIServiceController.store = origStore;
    }
});

test('叛军被压制后，剩余全部叛军军队自动转成压制方友军', () => {
    const { state, sim } = createRebellionTestState('REBELLION-SUPPRESS-04');
    const mutiny = triggerFactionRebellion(state, sim, 'faction_2', {
        rebellionType: REBELLION_TYPES.MILITARY_MUTINY,
        cause: '前线哗变',
        nowMs: 60_000,
    });
    assert.equal(mutiny.ok, true);
    const rebelId = mutiny.rebelFactionId;
    const rebelCountBefore = sim.countFactionUnits(rebelId);
    const f2CountBefore = sim.countFactionUnits('faction_2');
    assert.ok(rebelCountBefore >= 12);

    // 摧毁叛军全部永久建筑（压制叛军所有根据地），同时保留叛军活体兵群
    const rebelSites = Object.values(state.worldSites.byId).filter(
        (s) => s && s.ownerFactionId === rebelId && s.kind !== WORLD_SITE_KINDS.FARMLAND,
    );
    assert.ok(rebelSites.length >= 2);
    rebelSites.forEach((s) => {
        const res = damageWorldSite(state, s.id, (s.maxHp || 600) + 500, { attackerFactionId: 'faction_2' });
        assert.equal(res.ok, true);
        assert.equal(res.destroyed, true);
    });

    // 触发叛军压制结算：叛军标记平息，全部剩余叛军军队自动归顺转为 faction_2 友军！
    const suppressed = suppressDefeatedRebels(state, sim, 70_000);
    assert.equal(suppressed.length, 1);
    assert.equal(suppressed[0].rebelFactionId, rebelId);
    assert.equal(suppressed[0].suppressorFactionId, 'faction_2');
    assert.equal(suppressed[0].convertedUnits, rebelCountBefore);
    assert.equal(state.factions[rebelId].isDefeated, true);
    assert.equal(sim.countFactionUnits(rebelId), 0, 'expected zero units remaining under defeated rebel faction');
    assert.equal(
        sim.countFactionUnits('faction_2'),
        f2CountBefore + rebelCountBefore,
        'expected ALL surviving rebel units to automatically convert into friendly faction_2 units',
    );
});
