/**
 * @file aiControlSwitches.js
 * @description AI 三层开关的单一真相：世界自演化、本地势力规划、LLM 战略。
 *
 * 设计依据 GDD 第一设计支柱与 FR-002：
 * - 关闭 LLM 不影响仿真、战斗、生产、科技和 UI。
 * - 关闭本地势力规划后，AI 势力不主动发起高层战略，但已存在 Mission 和世界物理/经济仍可推进。
 * - 关闭世界自演化后，自动 Job 不再生成，但玩家直接指令仍可结算。
 *
 * 三个开关彼此独立，默认全开（与既有行为一致）。
 */

export const AI_CONTROL_SWITCH_KEYS = Object.freeze([
    'worldAutonomyEnabled',
    'localFactionPlannerEnabled',
    'llmStrategyEnabled',
]);

export const DEFAULT_AI_CONTROL_SWITCHES = Object.freeze({
    worldAutonomyEnabled: true,
    localFactionPlannerEnabled: true,
    llmStrategyEnabled: true,
});

export const AI_CONTROL_SWITCH_LABEL_KEYS = Object.freeze({
    worldAutonomyEnabled: 'aiControls.worldAutonomy',
    localFactionPlannerEnabled: 'aiControls.localFactionPlanner',
    llmStrategyEnabled: 'aiControls.llmStrategy',
});

export const AI_CONTROL_SWITCH_DESCRIPTION_KEYS = Object.freeze({
    worldAutonomyEnabled: 'aiControls.worldAutonomyHint',
    localFactionPlannerEnabled: 'aiControls.localFactionPlannerHint',
    llmStrategyEnabled: 'aiControls.llmStrategyHint',
});

/**
 * 归一化三层开关。缺失字段回退到默认值，保证旧存档与旧开局配置行为不变。
 */
export function normalizeAiControlSwitches(input = {}) {
    const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};

    return AI_CONTROL_SWITCH_KEYS.reduce((acc, key) => {
        acc[key] = source[key] === undefined
            ? DEFAULT_AI_CONTROL_SWITCHES[key]
            : source[key] !== false;
        return acc;
    }, {});
}

/**
 * 判断世界自演化是否开启。关闭后自动 Job 不再生成，但已提交 Mission 仍会结算。
 */
export function isWorldAutonomyEnabled(state = {}) {
    return readAiControlSwitches(state).worldAutonomyEnabled;
}

/**
 * 判断本地势力规划是否开启。关闭后 AI 势力不再主动产生新的战略决策。
 */
export function isLocalFactionPlannerEnabled(state = {}) {
    return readAiControlSwitches(state).localFactionPlannerEnabled;
}

/**
 * 判断 LLM 战略是否开启。关闭后 AI 决策只走本地规则。
 */
export function isLlmStrategyEnabled(state = {}) {
    return readAiControlSwitches(state).llmStrategyEnabled;
}

/**
 * Presentation of saved settings only. Permission to use a provider is not
 * proof that a provider is configured, running or has made a decision.
 */
export function describeAiControlSettings(state = {}) {
    const controls = readAiControlSwitches(state);
    const mode=controls.llmStrategyEnabled
        ? (controls.localFactionPlannerEnabled ? 'external_and_local' : 'external_allowed')
        : (controls.localFactionPlannerEnabled ? 'local_only' : 'planning_off');
    const labelKey=({
        external_and_local:'aiControls.modeExternalAndLocal',
        external_allowed:'aiControls.modeExternalAllowed',
        local_only:'aiControls.modeLocal',
        planning_off:'aiControls.modePlanningOff',
    })[mode];
    return { controls, mode, labelKey };
}

/**
 * 从游戏状态读取三层开关。状态里没有该字段时按默认值处理，
 * 使旧存档和未升级的调用方保持原有行为。
 */
export function readAiControlSwitches(state = {}) {
    const raw = state?.aiControls
        ?? state?.game?.aiControls
        ?? null;
    return normalizeAiControlSwitches(raw ?? {});
}

/**
 * 判断某个势力是否应由本地规则规划。
 * 人类势力永远不由 planner 驱动；AI 势力在关闭本地规划后也不再被调度。
 */
export function shouldPlanFactionLocally(state = {}, factionId = null) {
    if (!isLocalFactionPlannerEnabled(state)) {
        return false;
    }

    const faction = state?.factions?.[factionId];
    if (!faction || faction.isHuman) {
        return false;
    }

    return true;
}
