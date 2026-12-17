/**
 * @file aiPersonalityProfiles.js
 * @description 指挥官性格的量化档。
 *
 * 背景：`COMMANDER_ARCHETYPES` 只给了自然语言描述，LLM 路径能读懂，
 * 但本地规则完全用不上——这导致本地 AI 在所有原型下行为一致，显得"没有灵魂"。
 *
 * 这里把四种原型的语义转成数值权重，让本地规则与 LLM 共享同一套性格定义：
 * - 每项权重范围 0.35 - 2.0，1.0 表示中性。
 * - 权重只放大/缩小对应考虑因素，不改变合法性判断。
 *
 * 设计参考：The Sims 的"需求 × 性格"模型、Dave Mark 的 Utility 理论。
 * 关键点是性格不硬编码行为，而是调整同一套效用函数的参数，
 * 因此同一个势力在不同局势下仍会做出不同选择。
 */

export const AI_PERSONALITY_KEYS = Object.freeze([
    'aggression',
    'expansion',
    'industry',
    'welfare',
    'fortification',
    'logistics',
    'riskTolerance',
    'research',
]);

const NEUTRAL_PERSONALITY = Object.freeze({
    aggression: 1,
    expansion: 1.35,
    industry: 1,
    welfare: 1,
    fortification: 1,
    logistics: 1,
    riskTolerance: 1,
    research: 1,
});

/**
 * 四种原型的量化性格档。
 * - aggression：进攻倾向（影响 assault 效用与宣战积极度）
 * - expansion：开疆拓城倾向（影响向无主荒野派遣工兵建城、扩展省城上限与抢占战略走廊）
 * - industry：工业/经济扩张倾向（影响 build 经济类建筑与新城工业化）
 * - welfare：民生倾向（影响民生类建设、人口增长与满意度相关权重）
 * - fortification：筑垒倾向（影响防御工事与防空网权重）
 * - logistics：后勤倾向（影响补给意图优先级与补给紧迫阈值）
 * - riskTolerance：风险耐受（影响进攻时对兵力劣势的容忍度）
 * - research：科研倾向（影响研发意图倾向）
 */
export const AI_PERSONALITY_PROFILES = Object.freeze({
    'Aggressive Warlord': Object.freeze({
        ...NEUTRAL_PERSONALITY,
        aggression: 1.9,
        expansion: 1.85,
        industry: 0.85,
        welfare: 0.65,
        fortification: 0.75,
        logistics: 0.95,
        riskTolerance: 1.75,
        research: 0.8,
    }),
    'Economic Industrialist': Object.freeze({
        ...NEUTRAL_PERSONALITY,
        aggression: 0.95,
        expansion: 1.70,
        industry: 1.85,
        welfare: 1.15,
        fortification: 0.95,
        logistics: 1.45,
        riskTolerance: 0.95,
        research: 1.35,
    }),
    'Populist Leader': Object.freeze({
        ...NEUTRAL_PERSONALITY,
        aggression: 0.88,
        expansion: 1.58,
        industry: 1.05,
        welfare: 1.9,
        fortification: 1.1,
        logistics: 1.35,
        riskTolerance: 0.85,
        research: 1.05,
    }),
    'Defensive Schemer': Object.freeze({
        ...NEUTRAL_PERSONALITY,
        aggression: 0.95,
        expansion: 1.40,
        industry: 1.0,
        welfare: 1.05,
        fortification: 1.9,
        logistics: 1.25,
        riskTolerance: 0.80,
        research: 1.45,
    }),
});

/**
 * 自定义指挥官（"Custom" 或未识别名称）使用中性档，行为等同当前实现，
 * 保证未显式设定性格时不会引入行为突变。
 */
export function getAiPersonalityProfile(commanderName) {
    return AI_PERSONALITY_PROFILES[commanderName] ?? NEUTRAL_PERSONALITY;
}

export { NEUTRAL_PERSONALITY as NEUTRAL_AI_PERSONALITY };

/**
 * 从势力 AI 配置解析性格档。`commanderName` 是唯一性格来源，
 * 与 `promptGenerator` 读取的是同一个字段，保证本地规则与 LLM 语义一致。
 */
export function resolveFactionPersonality(factionAiConfig = {}) {
    return getAiPersonalityProfile(factionAiConfig?.commanderName);
}
