/**
 * @file cyberHandler.js
 * @description [v1.6] 处理赛博网络攻击。
 */

import { COSTS, ACTION_TYPES } from '../constants.js';
import { createDeterministicRandom } from './battleUtils.js';
import { resolveDiplomacyAndCyberModifiers } from '../unifiedModifiers.js';
import { evacuateForeignUnitsAfterCapture } from '../combat/frontlineEvacuation.js';
import { applyCappedDiplomaticTension } from '../diplomacySystem.js';
import { queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';
import { applyComputeSuppressionDebuff, deployCognitiveDecoy } from '../cognitiveWarfare.js';

export function handleCyberAttack(state, factionId, payload) {
    const { type, target_territory_id, target_faction_id } = payload;
    const faction = state.factions[factionId];
    const actorMods = resolveDiplomacyAndCyberModifiers(state, factionId);
    const turnNum = state.turn?.number ?? state.turn ?? 1;
    const nowMs = state.simulationTimeMs ?? 0;

    if (type === ACTION_TYPES.COGNITIVE_DECOY) {
        const res = deployCognitiveDecoy(state, {
            attackerFactionId: factionId,
            targetFactionId: payload.target_faction_id ?? payload.targetFactionId ?? null,
            territoryId: payload.target_territory_id ?? payload.territory_id ?? payload.territoryId,
            fakeDefenders: payload.fake_defenders ?? payload.fakeDefenders ?? 3,
            fakeBranch: payload.fake_branch ?? payload.fakeBranch ?? 'armored_division',
            nowMs,
        });
        if (!res.ok) {
            state.log.unshift({ turn: turnNum, factionId, message: `认知战假情报失败：${res.error}` });
        } else {
            state.log.unshift({ turn: turnNum, factionId, message: `认知战假情报注入成功（消耗 ${res.cpCost} CP）！` });
        }
        return;
    }

    // 1. 成本计算（赛博游击战略 L1 -20%，旧网苏醒危机 -25%）
    let baseCost = 0;
    if (type === ACTION_TYPES.CYBER_ATTACK_BLACKOUT) baseCost = COSTS.CYBER_BLACKOUT;
    if (type === ACTION_TYPES.CYBER_ATTACK_HEIST) baseCost = COSTS.CYBER_HEIST;
    if (type === ACTION_TYPES.CYBER_ATTACK_DEEPFAKE) baseCost = COSTS.CYBER_DEEPFAKE;
    const cpCost = Math.round(baseCost * actorMods.cyberCostMult);

    if ((faction?.computing_power ?? 0) < cpCost) {
        state.log.unshift({ turn: turnNum, factionId, message: `赛博攻击失败：算力不足 (需要 ${cpCost} CP)。` });
        return;
    }

    // 2. 先校验目标有效性再扣算力，防止目标失效却白耗资源
    if (type === ACTION_TYPES.CYBER_ATTACK_BLACKOUT) {
        const territory = state.territories[target_territory_id];
        if (!territory) {
            state.log.unshift({ turn: turnNum, factionId, message: `攻击无效：目标领土不存在。` });
            return;
        }
        faction.computing_power -= cpCost;
        // 停电：设置有效期（45s 模拟时长后自动修复）
        territory.is_blackout = true;
        territory.blackoutUntilMs = nowMs + 45000;
        if (territory.owner && territory.owner !== factionId) {
            applyComputeSuppressionDebuff(state, territory.owner, {
                severity: territory.is_capital ? 2 : 1,
                reason: 'cyber_blackout',
                nowMs,
            });
            applyCappedDiplomaticTension(state, factionId, territory.owner, 18, {
                maxTension: 92,
                nowMs,
                reason: 'cyber_blackout',
            });
            queueWorldEvent(state, {
                category: 'combat',
                severity: 'warning',
                factionIds: [factionId, territory.owner],
                territoryIds: [territory.id],
                dedupeKey: `cyber_blackout:${territory.id}:${factionId}:${nowMs}`,
                watchPriority: 74,
                title: `${territory.name ?? territory.id} 遭遇电网黑客瘫痪`,
                summary: `${faction.name ?? factionId} 对 ${territory.name ?? territory.id} 发动电网断电攻击，国防与经济效率骤降！`,
                occurredAtMs: nowMs,
            });
        }
        state.log.unshift({ turn: turnNum, factionId, message: `黑客攻击成功！${target_territory_id} 发生大规模停电，防御系统瘫痪。` });
    }
    else if (type === ACTION_TYPES.CYBER_ATTACK_HEIST) {
        const targetFaction = state.factions[target_faction_id];
        if (!targetFaction) {
            state.log.unshift({ turn: turnNum, factionId, message: `攻击无效：目标势力不存在。` });
            return;
        }
        faction.computing_power -= cpCost;

        const targetMods = resolveDiplomacyAndCyberModifiers(state, target_faction_id);
        const stealChance = Math.max(0.20, 0.60 - targetMods.cyberDefense * 0.35);
        const seed = `${turnNum}-${factionId}-${target_faction_id}`;
        const rng = createDeterministicRandom(seed);

        applyCappedDiplomaticTension(state, factionId, target_faction_id, 14, {
            maxTension: 90,
            nowMs,
            reason: 'cyber_heist',
        });

        if (rng() < stealChance) {
            const stolen = Math.floor(targetFaction.money * 0.2);
            targetFaction.money -= stolen;
            faction.money += stolen;
            queueWorldEvent(state, {
                category: 'economy',
                severity: 'notice',
                factionIds: [factionId, target_faction_id],
                dedupeKey: `cyber_heist:${factionId}:${target_faction_id}:${nowMs}`,
                watchPriority: 66,
                title: `金融系统遭赛博劫掠`,
                summary: `${faction.name ?? factionId} 从 ${targetFaction.name ?? target_faction_id} 窃取了 ${stolen} 财政资金。`,
                occurredAtMs: nowMs,
            });
            state.log.unshift({ turn: turnNum, factionId, message: `数字劫掠成功！从 ${targetFaction.name} 窃取了 ${stolen} 金钱。` });
        } else {
            state.log.unshift({ turn: turnNum, factionId, message: `数字劫掠失败！攻击被 ${targetFaction.name} 的防火墙拦截。` });
        }
    }
    else if (type === ACTION_TYPES.CYBER_ATTACK_DEEPFAKE) {
        const territory = state.territories[target_territory_id];
        if (!territory || !territory.owner || territory.owner === factionId) {
            state.log.unshift({ turn: turnNum, factionId, message: `攻击无效：目标领土不合法。` });
            return;
        }
        faction.computing_power -= cpCost;

        const oldOwner = territory.owner;
        const targetMods = resolveDiplomacyAndCyberModifiers(state, oldOwner);
        const baseChance = 0.3;
        const satisfactionMod = (100 - territory.satisfaction) / 200; // 50 sat -> +0.25 chance
        const finalChance = Math.max(0.08, baseChance + satisfactionMod - targetMods.cyberDefense * 0.35);

        const seed = `${turnNum}-${factionId}-${target_territory_id}-deepfake`;
        const rng = createDeterministicRandom(seed);

        applyCappedDiplomaticTension(state, factionId, oldOwner, 16, {
            maxTension: 92,
            nowMs,
            reason: 'cyber_deepfake',
        });

        if (rng() < finalChance) {
            territory.owner = null;
            territory.satisfaction = 20; // 暴乱后满意度极低
            territory.unrest_ticks = 0;
            territory.army.regulars = 0; // 驻军瓦解或撤离
            const sid = state.totalWarSandbox?.settlements?.byTerritoryId?.[territory.id];
            const settlement = sid ? state.totalWarSandbox?.settlements?.byId?.[sid] : null;
            if (settlement && !Object.isFrozen(settlement)) {
                settlement.factionId = null;
            }
            if (state.totalWarSandbox?.entities?.byId) {
                evacuateForeignUnitsAfterCapture(state, territory.id, null, null, nowMs);
            }
            queueWorldEvent(state, {
                category: 'combat',
                severity: 'important',
                factionIds: [factionId, oldOwner],
                territoryIds: [territory.id],
                dedupeKey: `cyber_deepfake:${territory.id}:${nowMs}`,
                watchPriority: 82,
                title: `${territory.name ?? territory.id} 深伪煽动暴乱`,
                summary: `认知战与深伪攻势引爆政局动荡，${territory.name ?? territory.id} 已脱离 ${state.factions[oldOwner]?.name ?? oldOwner} 控制！`,
                occurredAtMs: nowMs,
            });
            state.log.unshift({ turn: turnNum, factionId, message: `深伪攻击引发了 ${target_territory_id} 的全面暴动！领土已脱离 ${state.factions[oldOwner].name} 的控制。` });
        } else {
            state.log.unshift({ turn: turnNum, factionId, message: `针对 ${target_territory_id} 的深伪攻击未能引发足够的不满。` });
        }
    }
}
