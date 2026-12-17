// src/game/actionHandlers/politicalHandler.js

import { COSTS, PROPAGANDA_EFFECT, RECRUITMENT_POLICIES, BATTLE_CONSTANTS, RESEARCH_ATTACK_INCREMENT, INTRIGUE_CONSTANTS } from '../constants.js';
import { hasSupplyLine } from '../mapUtils.js';
import { resolveAttackResearchCost } from '../unifiedModifiers.js';
import {
    FORMATION_BRANCHES,
    FORMATION_STANCES,
    buildFormationDisplayLabel,
    getFormationProfile,
    isFormationEntity,
} from '../formations/formationCatalog.js';
import {
    FORMATION_SHATTERED_HP_RATIO,
    syncTerritoryArmyFromLiveFormations,
} from '../formations/formationApRules.js';
import {
    MAX_FORMATIONS_PER_FACTION_PER_TERRITORY,
    getFormationLiveStrength,
} from '../formations/formationManagement.js';
import { ENTITY_STATES, createWorldEntity, updateWorldEntityInIndexes } from '../totalWarSandboxSchema.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';

const MIN_CAMPAIGN_RESERVE_POPULATION = 10000;
const CAMPAIGN_RECRUIT_POLICY_TUNING = Object.freeze({
    PATRIOTIC: Object.freeze({ yieldPercent: 0.010, maxRecruits: 10000, initialAp: 3, warExhaustionDelta: 0 }),
    WILLING: Object.freeze({ yieldPercent: 0.015, maxRecruits: 15000, initialAp: 2, warExhaustionDelta: 0.5 }),
    STANDARD: Object.freeze({ yieldPercent: 0.020, maxRecruits: 20000, initialAp: 2, warExhaustionDelta: 1.0 }),
    FORCED: Object.freeze({ yieldPercent: 0.025, maxRecruits: 25000, initialAp: 1, warExhaustionDelta: 2.5 }),
});

function syncSettlementPopulation(sandbox, territoryId, nextPopulation) {
    const raw = sandbox?.settlements?.byTerritoryId?.[territoryId];
    const settlementIds = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    if (settlementIds.length === 0 || !sandbox?.settlements?.byId) return;
    settlementIds.forEach((sid) => {
        const settlement = sandbox.settlements.byId[sid];
        if (!settlement) return;
        const clampedPop = Math.max(MIN_CAMPAIGN_RESERVE_POPULATION, Math.round(nextPopulation));
        if (!Object.isFrozen(settlement)) {
            settlement.population = clampedPop;
        } else {
            sandbox.settlements.byId[sid] = {
                ...settlement,
                population: clampedPop,
            };
        }
    });
}

export function handleRecruit(state, factionId, payload) {
    const { territory_id, policy } = payload;
    const territory = state.territories[territory_id];
    const faction = state.factions[factionId];
    const selectedPolicy = RECRUITMENT_POLICIES[policy];

    if (!selectedPolicy || !territory || territory.owner !== factionId) return;

    let reason = "";
    if (faction.money < selectedPolicy.cost) reason = "资金不足";
    else if (territory.satisfaction < selectedPolicy.threshold) reason = "民众支持度不足";

    if (reason) {
        state.log.unshift({ turn: state.turn, factionId, message: `在 ${territory_id} 执行 ${policy} 征兵失败：${reason}。` });
        return;
    }

    const isCampaignMode = Boolean(state.campaignMap && state.totalWarSandbox?.entities?.byId);
    const campaignTuning = isCampaignMode
        ? (CAMPAIGN_RECRUIT_POLICY_TUNING[policy] || CAMPAIGN_RECRUIT_POLICY_TUNING.STANDARD)
        : null;

    let potentialRecruits = isCampaignMode
        ? Math.floor(territory.population * campaignTuning.yieldPercent)
        : Math.floor(territory.population * selectedPolicy.yield_percent);

    const capital = Object.values(state.territories).find(t => t.owner === factionId && t.is_capital);
    const isSuppliedNow = capital ? hasSupplyLine(territory_id, capital.id, factionId, state.territories) : false;

    if (!isSuppliedNow) {
        potentialRecruits = Math.floor(potentialRecruits * (1 - BATTLE_CONSTANTS.UNSUPPLIED_RECRUIT_PENALTY));
        state.log.unshift({ turn: state.turn, factionId, message: `警告：${territory_id} 的补给线已断，征兵效率大幅降低！` });
    }

    if (isCampaignMode) {
        potentialRecruits = Math.min(potentialRecruits, campaignTuning.maxRecruits);
    }

    const minReservePop = isCampaignMode ? MIN_CAMPAIGN_RESERVE_POPULATION : 1;
    const availablePop = Math.max(0, territory.population - minReservePop);
    const actualRecruits = Math.min(potentialRecruits, availablePop);

    if (actualRecruits <= 0) {
        state.log.unshift({ turn: state.turn, factionId, message: `在 ${territory_id} 的征兵行动未能招募到任何士兵。` });
        return;
    }

    faction.money -= selectedPolicy.cost;
    territory.population -= actualRecruits;
    territory.satisfaction = Math.max(0, territory.satisfaction + selectedPolicy.penalty);
    if (isCampaignMode) {
        syncSettlementPopulation(state.totalWarSandbox, territory_id, territory.population);
        if (campaignTuning.warExhaustionDelta > 0) {
            faction.warExhaustion = Math.min(100, Number(((faction.warExhaustion ?? 0) + campaignTuning.warExhaustionDelta).toFixed(2)));
        }

        const sandbox = state.totalWarSandbox;
        const profile = getFormationProfile(FORMATION_BRANCHES.INFANTRY_DIVISION);
        const scaledHp = Math.max(180, Math.round(profile.hp * (actualRecruits / Math.max(500, profile.baseStrength))));

        const territoryEntityIds = Array.isArray(sandbox.entities.byTerritoryId?.[territory_id])
            ? sandbox.entities.byTerritoryId[territory_id]
            : Object.keys(sandbox.entities.byId);
        const localFormations = territoryEntityIds
            .map((id) => sandbox.entities.byId[id])
            .filter((e) => e
                && e.territoryId === territory_id
                && e.factionId === factionId
                && e.state !== ENTITY_STATES.DEAD
                && isFormationEntity(e));

        if (localFormations.length >= MAX_FORMATIONS_PER_FACTION_PER_TERRITORY) {
            const idleCandidates = localFormations
                .filter((e) => e.state === ENTITY_STATES.IDLE && !e.missionId)
                .sort((a, b) => {
                    const aInf = (a.metadata?.formationBranch || a.type) === FORMATION_BRANCHES.INFANTRY_DIVISION ? 0 : 1;
                    const bInf = (b.metadata?.formationBranch || b.type) === FORMATION_BRANCHES.INFANTRY_DIVISION ? 0 : 1;
                    if (aInf !== bInf) return aInf - bInf;
                    return getFormationLiveStrength(a) - getFormationLiveStrength(b);
                });
            const targetFormation = idleCandidates[0]
                || [...localFormations].sort((a, b) => getFormationLiveStrength(a) - getFormationLiveStrength(b))[0];
            if (targetFormation) {
                const targetProfile = getFormationProfile(targetFormation.metadata?.formationBranch || targetFormation.type);
                const oldRep = Math.max(1, Math.round(Number(targetFormation.metadata?.representedCount) || targetProfile.baseStrength));
                const oldMaxHp = Math.max(1, Math.round(Number(targetFormation.maxHp) || targetProfile.hp));
                const oldHp = Math.max(0, Math.min(oldMaxHp, Math.round(Number(targetFormation.hp ?? oldMaxHp))));
                const oldLive = oldRep * (oldHp / oldMaxHp);
                const newRep = oldRep + actualRecruits;
                const newMaxHp = oldMaxHp + scaledHp;
                const mergedRatio = newRep > 0 ? Math.max(0, Math.min(1, (oldLive + actualRecruits) / newRep)) : 0;
                const newHp = Math.max(1, Math.min(newMaxHp, Math.round(newMaxHp * mergedRatio)));
                const reinforced = {
                    ...targetFormation,
                    hp: newHp,
                    maxHp: newMaxHp,
                    metadata: {
                        ...(targetFormation.metadata || {}),
                        representedCount: newRep,
                        shattered: (newHp / newMaxHp) < FORMATION_SHATTERED_HP_RATIO,
                    },
                };
                updateWorldEntityInIndexes(sandbox.entities, targetFormation, reinforced);
                if (sandbox.render) {
                    markPendingRenderEntityDelta(sandbox.render, reinforced.id);
                }
                syncTerritoryArmyFromLiveFormations(state, territory_id);
                state.log.unshift({
                    turn: state.turn,
                    factionId,
                    message: `在 ${territory_id} 耗费 ${selectedPolicy.cost} 金钱征召 ${actualRecruits} 名士兵并整补入 ${reinforced.metadata?.formationName || reinforced.id}。`,
                });
                return;
            }
        }

        let ord = Object.keys(sandbox.entities.byId).length + 1;
        const stamp = Math.round(state.simulationTimeMs ?? 0);
        let entityId = `recruit:${factionId}:${territory_id}:${stamp}:${ord}`;
        while (sandbox.entities.byId[entityId]) {
            ord += 1;
            entityId = `recruit:${factionId}:${territory_id}:${stamp}:${ord}`;
        }
        const startAp = Math.min(profile.maxAp, campaignTuning.initialAp);
        const entity = createWorldEntity({
            id: entityId,
            type: profile.entityType,
            factionId,
            territoryId: territory_id,
            hp: scaledHp,
            maxHp: scaledHp,
            position: {
                longitude: territory.longitude ?? 0,
                latitude: territory.latitude ?? 0,
                localX: 0.52,
                localY: 0.48,
            },
            createdAtMs: state.simulationTimeMs ?? 0,
            metadata: {
                source: 'recruit',
                isFormation: true,
                formationBranch: profile.id,
                formationName: buildFormationDisplayLabel(ord, profile, 'zh'),
                formationEnName: buildFormationDisplayLabel(ord, profile, 'en'),
                formationCode: `${ord}${profile.codePrefix}`,
                ap: startAp,
                maxAp: profile.maxAp,
                representedCount: actualRecruits,
                role: profile.role,
                stance: FORMATION_STANCES.DEFEND,
            },
        });
        updateWorldEntityInIndexes(sandbox.entities, null, entity);
        if (sandbox.render) {
            markPendingRenderEntityDelta(sandbox.render, entity.id);
        }
        syncTerritoryArmyFromLiveFormations(state, territory_id);
    } else {
        territory.army.regulars += actualRecruits;
    }
    state.log.unshift({ turn: state.turn, factionId, message: `在 ${territory_id} 耗费 ${selectedPolicy.cost} 金钱招募了 ${actualRecruits} 正规军。` });
}

export function handlePropaganda(state, factionId, payload) {
    const { territory_id } = payload;
    const faction = state.factions[factionId];
    const territory = state.territories[territory_id];
    const turnNum = state.turn?.number ?? state.turn ?? 1;

    if (!territory) { state.log.unshift({ turn: turnNum, factionId, message: `宣传失败：无效的领土ID。` }); return; }
    if (territory.owner !== factionId) { state.log.unshift({ turn: turnNum, factionId, message: `宣传失败：不能在不属于你的领土上宣传。` }); return; }
    if (faction.money < COSTS.PROPAGANDA) { state.log.unshift({ turn: turnNum, factionId, message: `宣传失败：资金不足，需要 ${COSTS.PROPAGANDA}。` }); return; }

    faction.money -= COSTS.PROPAGANDA;
    territory.satisfaction = Math.max(0, Math.min(100, (territory.satisfaction ?? 50) + PROPAGANDA_EFFECT));
    state.log.unshift({ turn: turnNum, factionId, message: `在 ${territory_id} 进行了宣传。` });
}

export function handleLobbying(state, factionId, payload) {
    const { territory_id } = payload;
    const faction = state.factions[factionId];
    const territory = state.territories[territory_id];
    const turnNum = state.turn?.number ?? state.turn ?? 1;

    if (!territory) { state.log.unshift({ turn: turnNum, factionId, message: `游说失败：无效的领土ID。` }); return; }
    if (territory.owner !== factionId) { state.log.unshift({ turn: turnNum, factionId, message: `游说失败：不能在不属于你的领土上游说。` }); return; }
    if (faction.money < COSTS.LOBBYING) { state.log.unshift({ turn: turnNum, factionId, message: `游说失败：资金不足，需要 ${COSTS.LOBBYING}。` }); return; }

    faction.money -= COSTS.LOBBYING;
    const effect = INTRIGUE_CONSTANTS.LOBBYING_BASE_EFFECT * (1 - (territory.lobbying_fatigue ?? 0));
    territory.satisfaction = Math.max(0, Math.min(100, (territory.satisfaction ?? 50) + Math.round(effect)));
    territory.lobbying_fatigue = Math.min(1, (territory.lobbying_fatigue ?? 0) + INTRIGUE_CONSTANTS.LOBBYING_FATIGUE_GAIN);
    state.log.unshift({ turn: turnNum, factionId, message: `在 ${territory_id} 进行了游说, 满意度提升了 ${Math.round(effect)}。` });
}

export function handleSetTaxRate(state, factionId, payload) {
    const { rate } = payload;
    const faction = state.factions[factionId];
    const turnNum = state.turn?.number ?? state.turn ?? 1;
    if (!['LOW', 'MEDIUM', 'HIGH'].includes(rate)) {
        state.log.unshift({ turn: turnNum, factionId, message: `设置税率失败：无效的税率'${rate}'。`});
        return;
    }
    faction.tax_rate = rate;
    state.log.unshift({ turn: turnNum, factionId, message: `税率已调整为 ${rate}。` });
}

export function handleResearchAttack(state, factionId, _payload) {
    const faction = state.factions[factionId];
    const turnNum = state.turn?.number ?? state.turn ?? 1;
    const researchCost = resolveAttackResearchCost(faction);
    if (faction.money < researchCost) {
        state.log.unshift({ turn: turnNum, factionId, message: `研发失败：资金不足，需要 ${researchCost}。` });
        return;
    }
    faction.money -= researchCost;
    faction.attack_bonus = Number(((faction.attack_bonus ?? 0) + RESEARCH_ATTACK_INCREMENT).toFixed(4));
    state.log.unshift({ turn: turnNum, factionId, message: `军事科技取得突破！全军永久攻击力提升至 +${(faction.attack_bonus * 100).toFixed(0)}%。` });
}
