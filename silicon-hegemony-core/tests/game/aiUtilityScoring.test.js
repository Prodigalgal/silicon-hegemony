import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { selectLocalRuleCommandIntent } from '../../src/game/localCommandPlanner.js';
import {
    AI_PERSONALITY_PROFILES,
    NEUTRAL_AI_PERSONALITY,
    getAiPersonalityProfile,
    resolveFactionPersonality,
} from '../../src/game/aiPersonalityProfiles.js';
import {
    inverseCurve,
    linearCurve,
    logisticCurve,
    scoreConsiderations,
    selectWithHysteresis,
    stepCurve,
    weightedGeometricMean,
} from '../../src/game/aiUtilityScoring.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createPlannerState() {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]));
    return { engine, state };
}

// ---------- 响应曲线 ----------

test('线性曲线在区间外收敛到 0 / 1，区间内线性插值', () => {
    assert.equal(linearCurve(0, 0, 4), 0);
    assert.equal(linearCurve(4, 0, 4), 1);
    assert.equal(linearCurve(2, 0, 4), 0.5);
    assert.equal(linearCurve(9, 0, 4), 1, '超过上界应钳制为 1');
    // 参数非法时返回 0，避免 NaN 污染后续评分。
    assert.equal(linearCurve(1, 4, 4), 0);
});

test('反比曲线在 0 处为 1，超过阈值后为 0', () => {
    assert.equal(inverseCurve(0, 6), 1);
    assert.equal(inverseCurve(6, 6), 0);
    assert.equal(inverseCurve(99, 6), 0);
    assert.ok(inverseCurve(3, 6) > 0 && inverseCurve(3, 6) < 1);
});

test('逻辑斯蒂曲线是单调递增的 S 形', () => {
    const low = logisticCurve(0.2, 0.9);
    const mid = logisticCurve(0.9, 0.9);
    const high = logisticCurve(1.6, 0.9);
    assert.ok(low < mid && mid < high, `应单调递增，实际 ${low} / ${mid} / ${high}`);
    assert.equal(mid, 0.5, '在 midpoint 处应为 0.5');
});

test('阶跃曲线在阈值附近平滑过渡', () => {
    // 阈值处约 0.5（软边宽度为 softness，浮点精度下不强求严格相等）。
    assert.ok(Math.abs(stepCurve(0.5, 0.5) - 0.5) < 1e-9, `阈值处应接近 0.5`);
    assert.equal(stepCurve(0.9, 0.5), 1);
    assert.equal(stepCurve(0.01, 0.5), 0);
});

// ---------- 组合与选择 ----------

test('加权几何平均会惩罚短板，优于只看均值', () => {
    // 几何平均：两项都还行 > 一项极佳一项归零。
    const balanced = weightedGeometricMean([
        { value: 0.6, weight: 1 },
        { value: 0.6, weight: 1 },
    ]);
    const lopsided = weightedGeometricMean([
        { value: 1, weight: 1 },
        { value: 0, weight: 1 },
    ]);
    assert.ok(balanced > lopsided, `均衡应优于偏科：${balanced} vs ${lopsided}`);
});

test('scoreConsiderations 返回可解释的明细，且性格只改权重不改观测值', () => {
    const considerations = [
        { name: 'need', value: 0.8, weight: 1 },
        { name: 'doctrine', value: 0.5, weight: 1, personalityKey: 'aggression' },
    ];

    const neutral = scoreConsiderations(considerations, NEUTRAL_AI_PERSONALITY);
    const warlike = scoreConsiderations(considerations, { aggression: 2 });

    // 观测值（raw）必须一致 —— 性格改变的是"在意多少"，不是"看到什么"。
    assert.deepEqual(
        neutral.breakdown.map((item) => item.raw),
        warlike.breakdown.map((item) => item.raw),
    );
    // 但好战档下 doctrine 权重更高。
    const neutralDoctrine = neutral.breakdown.find((item) => item.name === 'doctrine');
    const warlikeDoctrine = warlike.breakdown.find((item) => item.name === 'doctrine');
    assert.ok(warlikeDoctrine.weight > neutralDoctrine.weight, '好战档应提高 doctrine 权重');
    // 明细可用于 UI 解释。
    assert.equal(neutral.breakdown[0].name, 'need');
});

test('迟滞选择要求挑战者明显领先才切换，避免来回摇摆', () => {
    const incumbent = { id: 'assault', score: 0.6 };
    const slightLead = [
        { id: 'build', score: 0.62 },
        incumbent,
    ];
    const clearLead = [
        { id: 'build', score: 0.9 },
        incumbent,
    ];

    // 仅领先 0.02（小于默认 0.08 切换阈值）→ 维持承诺。
    assert.equal(selectWithHysteresis(slightLead, 'assault').selected.id, 'assault');
    assert.equal(selectWithHysteresis(slightLead, 'assault').switched, false);

    // 明显领先 → 允许切换。
    assert.equal(selectWithHysteresis(clearLead, 'assault').selected.id, 'build');
    assert.equal(selectWithHysteresis(clearLead, 'assault').switched, true);

    // 无承诺时直接选最高分。
    assert.equal(selectWithHysteresis(slightLead, null).selected.id, 'build');
});

// ---------- 性格档 ----------

test('四种指挥官原型都有量化性格，且自定义原型回退中性档', () => {
    assert.equal(getAiPersonalityProfile('Custom'), NEUTRAL_AI_PERSONALITY);
    assert.equal(getAiPersonalityProfile('未知原型'), NEUTRAL_AI_PERSONALITY);
    assert.equal(getAiPersonalityProfile(undefined), NEUTRAL_AI_PERSONALITY);

    // 好战势力侵略性显著高于经济势力。
    const warlord = AI_PERSONALITY_PROFILES['Aggressive Warlord'];
    const industrialist = AI_PERSONALITY_PROFILES['Economic Industrialist'];
    assert.ok(warlord.aggression > industrialist.aggression, '好战势力侵略性应更高');
    assert.ok(industrialist.industry > warlord.industry, '经济势力工业倾向应更高');

    // 每个原型都覆盖全部性格维度，避免评分时出现 undefined 权重。
    Object.entries(AI_PERSONALITY_PROFILES).forEach(([name, profile]) => {
        assert.ok(profile.aggression > 0, `${name} 缺少 aggression`);
        assert.ok(profile.fortification > 0, `${name} 缺少 fortification`);
    });
});

test('resolveFactionPersonality 从 commanderName 解析，与 promptGenerator 同源', () => {
    assert.equal(
        resolveFactionPersonality({ commanderName: 'Aggressive Warlord' }).aggression,
        AI_PERSONALITY_PROFILES['Aggressive Warlord'].aggression,
    );
    assert.deepEqual(resolveFactionPersonality({}), NEUTRAL_AI_PERSONALITY);
});

// ---------- 端到端：性格产生可观测的行为差异 ----------

test('本地规则输出的 intent 带可解释的效用明细', () => {
    const { state } = createPlannerState();

    const intent = selectLocalRuleCommandIntent('faction_2', state, { responseLanguage: 'zh' });
    assert.ok(intent, '本地规则应产出可执行意图');
    assert.ok(Number.isFinite(intent.utilityScore), `缺少 utilityScore：${JSON.stringify(intent)}`);
    assert.ok(intent.utilityScore > 0 && intent.utilityScore <= 1, `效用分应在 (0,1]：${intent.utilityScore}`);
    assert.ok(Array.isArray(intent.utilityBreakdown) && intent.utilityBreakdown.length > 0, '应带效用明细');
    intent.utilityBreakdown.forEach((item) => {
        assert.ok(typeof item.name === 'string' && item.name.length > 0, '明细项需要 name');
        assert.ok(Number.isFinite(item.raw), '明细项需要 raw 观测值');
        assert.ok(Number.isFinite(item.weight), '明细项需要 weight');
    });
});

test('不同性格在同一局势下会倾向不同事务（本地 AI 有"性格"）', () => {
    // 构造一个"既缺弹药、又有可建设地块"的两难局势：
    // 后勤/经济型应更看重补给与建设，好战型应更看重军力。
    const buildState = () => {
        const { state } = createPlannerState();
        const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
        const settlement = state.totalWarSandbox.settlements.byId[settlementId];
        settlement.storage[RESOURCE_TYPES_AMMUNITION] = 0;
        settlement.resourceShortages = {
            ...(settlement.resourceShortages || {}),
            [RESOURCE_TYPES_AMMUNITION]: { severity: 0.6, amount: 6 },
        };
        return state;
    };

    const warlord = selectLocalRuleCommandIntent('faction_2', buildState(), {
        responseLanguage: 'zh',
        aiConfig: { commanderName: 'Aggressive Warlord' },
    });
    const industrialist = selectLocalRuleCommandIntent('faction_2', buildState(), {
        responseLanguage: 'zh',
        aiConfig: { commanderName: 'Economic Industrialist' },
    });

    assert.ok(warlord && industrialist, '两种性格都应产出意图');

    // 关键断言：两者的效用明细（权重分布）必须不同 —— 证明性格真的生效。
    const warlordWeights = Object.fromEntries(warlord.utilityBreakdown.map((i) => [i.name, i.weight]));
    const industrialistWeights = Object.fromEntries(industrialist.utilityBreakdown.map((i) => [i.name, i.weight]));
    assert.notDeepEqual(warlordWeights, industrialistWeights, '不同性格的权重分布必须不同，否则本地 AI 没有性格');
});

const RESOURCE_TYPES_AMMUNITION = 'ammunition';
