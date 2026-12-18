/**
 * @file techHandler.js
 * @description [v1.5] 处理科技树相关的行动。
 */

import { getFactionDoctrineLevel, resolveDoctrineNextLevelCost } from '../unifiedModifiers.js';
import { TECH_DOCTRINES, normalizeDoctrineId } from '../constants.js';
import { getTechnologyProfile } from '../technologyCatalog.js';
import { selectResearchTechnology } from '../technologySystem.js';

export function handleChooseDoctrine(state, factionId, payload) {
    const doctrine = normalizeDoctrineId(payload?.doctrine ?? payload?.doctrineId ?? payload?.strategy);
    const faction = state.factions[factionId];

    if (faction.doctrine) {
        state.log.unshift({ turn: state.turn.number, factionId, message: `政策选择失败：你已经选择了 ${TECH_DOCTRINES[faction.doctrine].name}。` });
        return;
    }

    if (!TECH_DOCTRINES[doctrine]) {
        state.log.unshift({ turn: state.turn.number, factionId, message: `政策选择失败：无效的路线 ${doctrine}。` });
        return;
    }

    faction.doctrine = doctrine;
    faction.doctrineLevel = 0;
    faction.techLevel = Math.max(0, faction.technology?.completed?.length || 0);
    state.log.unshift({ turn: state.turn.number, factionId, message: `确立了国家战略：${TECH_DOCTRINES[doctrine].name}。` });
}

export function handleResearchDoctrine(state, factionId, _payload) {
    const faction = state.factions[factionId];

    if (!faction.doctrine) {
        state.log.unshift({ turn: state.turn.number, factionId, message: `研发失败：尚未选择战略路线。` });
        return;
    }

    const doctrineConfig = TECH_DOCTRINES[faction.doctrine];
    const currentLevel = getFactionDoctrineLevel(faction);
    const nextLevel = currentLevel + 1;

    if (nextLevel > doctrineConfig.levels.length) {
        state.log.unshift({ turn: state.turn.number, factionId, message: `研发失败：已达到科技树顶峰。` });
        return;
    }

    const cost = resolveDoctrineNextLevelCost(faction);

    if (faction.money < cost) {
        state.log.unshift({ turn: state.turn.number, factionId, message: `研发失败：资金不足 (需要 ${cost})。` });
        return;
    }

    faction.money -= cost;
    faction.doctrineLevel = nextLevel;
    faction.techLevel = Math.max(nextLevel, faction.technology?.completed?.length || 0);

    const levelInfo = doctrineConfig.levels[nextLevel - 1];
    state.log.unshift({ turn: state.turn.number, factionId, message: `科技突破！${levelInfo.name} 已完成。效果：${levelInfo.effect}` });
}

export function handleResearchTechnology(state, factionId, payload = {}) {
    const faction = state.factions[factionId];
    const technologyId = payload.technology_id ?? payload.technologyId;
    const profile = getTechnologyProfile(technologyId);

    if (!faction) {
        return;
    }

    if (!profile) {
        state.log.unshift({ turn: state.turn.number, factionId, message: `科技研究失败：未知科技 ${technologyId || 'unknown'}。` });
        return;
    }

    const result = selectResearchTechnology(faction, profile.id, {
        state,
        nowMs: state.simulationTimeMs ?? 0,
    });

    if (!result.ok) {
        const reason = result.reason === 'completed'
            ? '该科技已完成'
            : result.reason === 'missing_prerequisites'
                ? `缺少前置科技：${result.missingPrerequisites.join(', ')}`
                : '科技不可研究';
        state.log.unshift({ turn: state.turn.number, factionId, message: `科技研究失败：${reason}。` });
        return;
    }

    state.log.unshift({ turn: state.turn.number, factionId, message: `开始研究 ${profile.id}。` });
}
