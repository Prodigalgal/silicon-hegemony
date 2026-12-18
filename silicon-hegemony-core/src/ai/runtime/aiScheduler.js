import { isLocalFactionPlannerEnabled } from '../policy/aiControlSwitches.js';

/**
 * 选出本轮应由 AI 调度器处理、且已就绪的 AI 势力。
 *
 * 本地势力规划开关关闭时直接返回空数组：AI 势力不再主动产生新的战略决策，
 * 但已提交的 Mission、世界经济与物理仍由引擎 tick 继续推进。
 */
export function selectReadyAiFactionIds(gameData) {
    if (!gameData) {
        return [];
    }

    if (!isLocalFactionPlannerEnabled(gameData)) {
        return [];
    }

    return Object.values(gameData.aiStates ?? {})
        .filter((aiState) =>
            aiState.status === 'ready'
            && !gameData.factions?.[aiState.factionId]?.isHuman,
        )
        .map((aiState) => aiState.factionId);
}
