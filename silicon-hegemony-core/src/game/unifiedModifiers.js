/**
 * @file unifiedModifiers.js
 * @description 统一数值平衡引擎：将国家战略(Doctrine)、现代科技树(Technology)、前线将领特质(Generals)、
 *              战争厌倦(War Exhaustion)与季节环境(Season)统一汇入实时战斗、经济、后勤、科研与谍报赛博系统。
 */

import { COSTS, SEASONS, TECH_DOCTRINES } from './constants.js';
import { resolveGlobalCrisisModifiers } from './crisisCatalog.js';
import { getAdjacentTerritories } from './mapUtils.js';

function safeGetAdjacentTerritories(territoryId) {
    try {
        return getAdjacentTerritories(territoryId) || [];
    } catch {
        return [];
    }
}

export function getFactionDoctrineLevel(faction = {}) {
    if (!faction?.doctrine || !TECH_DOCTRINES[faction.doctrine]) {
        return 0;
    }
    const explicit = faction.doctrineLevel;
    if (Number.isFinite(explicit)) {
        return Math.max(0, Math.min(4, Math.floor(explicit)));
    }
    return Math.max(0, Math.min(4, Math.floor(Number(faction.techLevel) || 0)));
}

export function getTerritoryGeneral(state, factionId, territoryId) {
    const faction = state?.factions?.[factionId];
    const territory = state?.territories?.[territoryId];
    if (!faction || !territory || !territory.generalId) {
        return null;
    }
    return (faction.generals || []).find((g) => g && g.id === territory.generalId) || null;
}

export function resolveCombatModifiers(state, {
    attackerFactionId = null,
    defenderFactionId = null,
    sourceTerritoryId = null,
    targetTerritoryId = null,
    terrain = null,
    attackerMilitiaShare = null,
    defenderMilitiaShare = null,
} = {}) {
    const atkFaction = attackerFactionId ? state?.factions?.[attackerFactionId] : null;
    const defFaction = defenderFactionId ? state?.factions?.[defenderFactionId] : null;
    const sourceTerritory = sourceTerritoryId ? state?.territories?.[sourceTerritoryId] : null;
    const targetTerritory = targetTerritoryId ? state?.territories?.[targetTerritoryId] : null;
    const terrainUpper = String(terrain || targetTerritory?.terrain || 'PLAINS').toUpperCase();

    const atkTechMods = atkFaction?.technology?.modifiers || {};
    const defTechMods = defFaction?.technology?.modifiers || {};
    const atkDoc = atkFaction?.doctrine || null;
    const atkDocLv = getFactionDoctrineLevel(atkFaction);
    const defDoc = defFaction?.doctrine || null;
    const defDocLv = getFactionDoctrineLevel(defFaction);

    let attackerMult = 1.0;
    let defenderMult = 1.0;
    let fortBypassRatio = 0;
    let attritionToAttackerMult = 1.0;
    let attritionToDefenderMult = 1.0;
    const activeTags = [];

    const hasAtkMilitiaShare = Number.isFinite(attackerMilitiaShare);
    const clampedAtkMilitiaShare = hasAtkMilitiaShare ? Math.max(0, Math.min(1, Number(attackerMilitiaShare))) : 0;
    const atkRegularShare = 1 - clampedAtkMilitiaShare;
    const hasDefMilitiaShare = Number.isFinite(defenderMilitiaShare);
    const clampedDefMilitiaShare = hasDefMilitiaShare ? Math.max(0, Math.min(1, Number(defenderMilitiaShare))) : 0;

    // 1. 攻方通用攻击升级 + 科技加成 (attackBonus, reconPower)
    const baseAtkBonus = Math.min(0.45, Math.max(0, Number(atkFaction?.attack_bonus) || 0));
    const techReconBonus = Math.min(0.16, (Number(atkTechMods.reconPower) || 0) * 0.5);
    attackerMult *= 1 + baseAtkBonus + techReconBonus;

    // 2. 守方科技防护 (cyberDefense, airDefenseCoverage)
    const defTechBonus = Math.min(
        0.28,
        (Number(defTechMods.cyberDefense) || 0) * 0.55 + (Number(defTechMods.airDefenseCoverage) || 0) * 0.45,
    );
    defenderMult *= 1 + defTechBonus;

    // 3. 国家战略 (Doctrine) 战斗修正（含正规军/民兵兵种分化）
    if (atkDoc === 'INDUSTRIAL_WARFARE') {
        if (atkDocLv >= 2) {
            attackerMult *= 1 + 0.15 * atkRegularShare;
            activeTags.push('doctrine:industrial_l2');
        }
        if (atkDocLv >= 4) {
            attackerMult *= (1 + 0.15 * atkRegularShare) * (1 - 0.20 * clampedAtkMilitiaShare);
            activeTags.push('doctrine:industrial_l4');
        }
    } else if (atkDoc === 'TECHNOCRACY' && atkDocLv >= 4) {
        attackerMult *= 1.10;
        activeTags.push('doctrine:technocracy_l4');
    }
    if (atkDoc === 'TECHNOCRACY' && atkDocLv >= 3) {
        attritionToAttackerMult *= 0.65;
        activeTags.push('doctrine:exoskeleton_attrition');
    }

    if (defDoc === 'INDUSTRIAL_WARFARE' && defDocLv >= 4 && clampedDefMilitiaShare > 0) {
        defenderMult *= (1 - 0.20 * clampedDefMilitiaShare);
        activeTags.push('doctrine:industrial_l4_militia_debuff');
    } else if (defDoc === 'CYBER_INSURGENCY') {
        if (defDocLv >= 2) {
            defenderMult *= hasDefMilitiaShare ? (1 + 0.25 * clampedDefMilitiaShare) : 1.12;
            activeTags.push('doctrine:cyber_l2');
        }
        if (defDocLv >= 4) {
            attackerMult *= 0.80; // 系统过载：敌方在本国领土作战攻击 -20%
            activeTags.push('doctrine:cyber_l4_overload');
        }
    } else if (defDoc === 'TECHNOCRACY') {
        if (defDocLv >= 2) {
            defenderMult *= 1.15;
            activeTags.push('doctrine:technocracy_l2');
        }
        if (defDocLv >= 3) {
            attritionToDefenderMult *= 0.65;
        }
        if (defDocLv >= 4) {
            defenderMult *= 1.10;
        }
    }

    // 4. 将领特质 (Generals) — 攻方读取出发地将领，守方读取目标守地将领
    const atkGeneral = getTerritoryGeneral(state, attackerFactionId, sourceTerritoryId);
    const defGeneral = getTerritoryGeneral(state, defenderFactionId, targetTerritoryId);
    if (atkGeneral) {
        activeTags.push(`atk_gen:${atkGeneral.trait}`);
        if (atkGeneral.trait === 'OFFENSIVE_EXPERT') attackerMult *= 1.20;
        if (atkGeneral.trait === 'SIEGE_ENGINEER') fortBypassRatio = 0.85;
        if (atkGeneral.trait === 'DESERT_FOX' && terrainUpper === 'DESERT') {
            attackerMult *= 1.30;
            attritionToAttackerMult *= 0.55;
        }
        if (atkGeneral.trait === 'MOUNTAIN_KING' && (terrainUpper === 'MOUNTAIN' || terrainUpper === 'MOUNTAINS')) {
            attackerMult *= 1.30;
        }
        if (atkGeneral.trait === 'LOGISTICS_GENIUS') {
            attritionToAttackerMult *= 0.70;
        }
    }
    if (defGeneral) {
        activeTags.push(`def_gen:${defGeneral.trait}`);
        if (defGeneral.trait === 'DEFENSIVE_MASTER') defenderMult *= 1.25;
        if (defGeneral.trait === 'DESERT_FOX' && terrainUpper === 'DESERT') {
            defenderMult *= 1.30;
            attritionToDefenderMult *= 0.55;
        }
        if (defGeneral.trait === 'MOUNTAIN_KING' && (terrainUpper === 'MOUNTAIN' || terrainUpper === 'MOUNTAINS')) {
            defenderMult *= 1.30;
        }
        if (defGeneral.trait === 'LOGISTICS_GENIUS') {
            attritionToDefenderMult *= 0.70;
        }
    }

    // 5. 财政破产士气惩罚、战争厌倦与季节气候对交战烈度与损耗的双向制衡
    const attackerBankrupt = Boolean(atkFaction && (atkFaction.money ?? 0) <= 0 && (atkFaction.lastUpkeepDeficit ?? 0) > 0);
    const defenderBankrupt = Boolean(defFaction && (defFaction.money ?? 0) <= 0 && (defFaction.lastUpkeepDeficit ?? 0) > 0);
    if (attackerBankrupt) {
        attackerMult *= 0.88;
        activeTags.push('econ:attacker_bankrupt');
    }
    if (defenderBankrupt) {
        defenderMult *= 0.88;
        activeTags.push('econ:defender_bankrupt');
    }

    const atkExhaustion = Math.max(0, Math.min(100, Number(atkFaction?.warExhaustion) || 0));
    const defExhaustion = Math.max(0, Math.min(100, Number(defFaction?.warExhaustion) || 0));
    if (atkExhaustion > 35) {
        attackerMult *= Math.max(0.80, 1 - ((atkExhaustion - 35) / 65) * 0.20);
    }
    if (defExhaustion > 35) {
        defenderMult *= Math.max(0.82, 1 - ((defExhaustion - 35) / 65) * 0.18);
    }
    const crisisMods = resolveGlobalCrisisModifiers(state);
    if (crisisMods.attackerCombatMult !== 1.0) {
        attackerMult *= crisisMods.attackerCombatMult;
        activeTags.push(`crisis:${String(state?.activeCrisis?.type || state?.activeCrisis?.id || 'event').toLowerCase()}`);
    }
    if (crisisMods.combatAttritionMult !== 1.0) {
        attritionToAttackerMult *= crisisMods.combatAttritionMult;
        attritionToDefenderMult *= crisisMods.combatAttritionMult;
    }

    const seasonInfo = SEASONS[state?.turn?.season ?? 0] ?? SEASONS[0];
    if (seasonInfo?.attrition_base > 0) {
        const envStrain = 1 + seasonInfo.attrition_base * 3;
        attritionToAttackerMult *= envStrain;
        attritionToDefenderMult *= envStrain;
    }

    return {
        attackerMult,
        defenderMult,
        fortBypassRatio,
        attritionToAttackerMult,
        attritionToDefenderMult,
        attackerBankrupt,
        defenderBankrupt,
        hasSupplyBoostSource: Boolean(sourceTerritory && !sourceTerritory.has_supply_shortage),
        activeTags,
    };
}

export function resolveEconomyModifiers(state, factionId, territoryId = null) {
    const faction = factionId ? state?.factions?.[factionId] : null;
    const territory = territoryId ? state?.territories?.[territoryId] : null;
    const doc = faction?.doctrine || null;
    const docLv = getFactionDoctrineLevel(faction);

    const crisisMods = resolveGlobalCrisisModifiers(state);
    const buildCostMult = (doc === 'INDUSTRIAL_WARFARE' && docLv >= 1 ? 0.90 : 1.0) * crisisMods.buildCostMult;
    const supplyProdMult = doc === 'INDUSTRIAL_WARFARE' && docLv >= 3 ? 1.20 : 1.0;
    const researchSpeedMult = (doc === 'TECHNOCRACY' && docLv >= 1 ? 1.15 : 1.0) * crisisMods.researchSpeedMult;
    const generalCostMult = doc === 'TECHNOCRACY' && docLv >= 1 ? 0.85 : 1.0;
    const cyberCostMult = doc === 'CYBER_INSURGENCY' && docLv >= 1 ? 0.80 : 1.0;

    let satisfactionBonus = 0;
    if (territory) {
        // 宣传塔民心光环：己方宣传塔提振 +1.5，敌对邻省宣传塔渗透 -1.0
        const ownTowers = Number(territory.propaganda_towers) || 0;
        if (ownTowers > 0) {
            satisfactionBonus += Math.min(3.5, ownTowers * 1.5);
        }
        const adjEnemyTowers = safeGetAdjacentTerritories(territory.id)
            .map((tid) => state?.territories?.[tid])
            .filter((adj) => adj && adj.owner && adj.owner !== factionId)
            .reduce((sum, adj) => sum + (Number(adj.propaganda_towers) || 0), 0);
        if (adjEnemyTowers > 0) {
            satisfactionBonus -= Math.min(2.5, adjEnemyTowers * 1.0);
        }
        // 将领：魅力领袖 +2 民心
        const gen = getTerritoryGeneral(state, factionId, territory.id);
        if (gen?.trait === 'CHARISMATIC_LEADER') {
            satisfactionBonus += 2.0;
        }
    }

    const warExhaustion = Math.max(0, Math.min(100, Number(faction?.warExhaustion) || 0));
    const warExhaustionTaxMult = warExhaustion > 40
        ? Math.max(0.78, 1 - ((warExhaustion - 40) / 60) * 0.22)
        : 1.0;
    const sabotagedIncomeMult = (Number(territory?.sabotaged_turns) || 0) > 0 ? 0.75 : 1.0;
    const unlocked = Array.isArray(faction?.technology?.unlocked) ? faction.technology.unlocked : [];
    const hasDeescalation = unlocked.includes('war_goal_deescalation');

    return {
        buildCostMult,
        supplyProdMult,
        researchSpeedMult,
        generalCostMult,
        cyberCostMult,
        satisfactionBonus,
        warExhaustionTaxMult,
        sabotagedIncomeMult,
        warExhaustionAccumMult: (hasDeescalation ? 0.80 : 1.0) * crisisMods.warExhaustionAccumMult,
        warExhaustionRecoverMult: (hasDeescalation ? 1.35 : 1.0) * crisisMods.warExhaustionRecoverMult,
    };
}

export function resolveLogisticsAndAirDefenseModifiers(state, factionId, territoryId = null) {
    const faction = factionId ? state?.factions?.[factionId] : null;
    const techMods = faction?.technology?.modifiers || {};
    const missionLogisticsBonus = Math.min(0.35, Math.max(0, Number(techMods.missionLogistics) || 0));
    const airDefenseBonus = Math.min(0.45, Math.max(0, Number(techMods.airDefenseCoverage) || 0));
    const interceptCoordBonus = Math.min(0.45, Math.max(0, Number(techMods.interceptCoordination) || 0));
    const gen = territoryId ? getTerritoryGeneral(state, factionId, territoryId) : null;
    const crisisMods = resolveGlobalCrisisModifiers(state);

    return {
        missionDurationMult: Math.max(0.65, 1 - missionLogisticsBonus) * (gen?.trait === 'MOUNTAIN_KING' ? 0.72 : 1.0),
        apRegenBonus: gen?.trait === 'LOGISTICS_GENIUS' ? 0.40 : 0,
        airDefenseInterceptBonus: airDefenseBonus + interceptCoordBonus,
        airDefenseMult: crisisMods.airDefenseMult,
        reconStrikeDurationMult: crisisMods.reconStrikeDurationMult,
        vehicleDurationMult: crisisMods.vehicleDurationMult,
    };
}

export function resolveDiplomacyAndCyberModifiers(state, factionId) {
    const faction = factionId ? state?.factions?.[factionId] : null;
    const techMods = faction?.technology?.modifiers || {};
    const doc = faction?.doctrine || null;
    const docLv = getFactionDoctrineLevel(faction);
    const crisisCyberDiscount = resolveGlobalCrisisModifiers(state).cyberCostMult;

    return {
        escalationControl: Math.max(0, Number(techMods.escalationControl) || 0),
        diplomacyBuffer: Math.max(0, Number(techMods.diplomacyBuffer) || 0),
        cyberDefense: Math.max(0, Number(techMods.cyberDefense) || 0),
        espionageSuccessBonus: doc === 'CYBER_INSURGENCY' && docLv >= 3 ? 0.15 : 0,
        cyberCostMult: Number(((doc === 'CYBER_INSURGENCY' && docLv >= 1 ? 0.80 : 1.0) * crisisCyberDiscount).toFixed(3)),
    };
}

export function resolveDoctrineNextLevelCost(faction = {}) {
    const nextLevel = getFactionDoctrineLevel(faction) + 1;
    let cost = COSTS.DOCTRINE_LEVEL_BASE * nextLevel;
    if (faction?.doctrine === 'TECHNOCRACY' && getFactionDoctrineLevel(faction) >= 1) {
        cost = Math.floor(cost * 0.85);
    }
    return cost;
}

export function resolveRecruitGeneralCost(faction = {}) {
    let cost = COSTS.RECRUIT_GENERAL;
    if (faction?.doctrine === 'TECHNOCRACY' && getFactionDoctrineLevel(faction) >= 1) {
        cost = Math.floor(cost * 0.85);
    }
    return cost;
}

export function resolveAttackResearchCost(faction = {}) {
    let cost = Math.floor((COSTS.RESEARCH_ATTACK_BASE ?? 700) * (1 + Math.max(0, Number(faction?.attack_bonus) || 0) * 10));
    if (faction?.doctrine === 'TECHNOCRACY' && getFactionDoctrineLevel(faction) >= 1) {
        cost = Math.floor(cost * 0.85);
    }
    return cost;
}

export function resolveBuildingCost(faction = {}, baseCost = 0, state = null) {
    const docMult = faction?.doctrine === 'INDUSTRIAL_WARFARE' && getFactionDoctrineLevel(faction) >= 1 ? 0.90 : 1.0;
    const crisisMult = resolveGlobalCrisisModifiers(state).buildCostMult;
    return Math.round(Math.max(0, Number(baseCost) || 0) * docMult * crisisMult);
}
