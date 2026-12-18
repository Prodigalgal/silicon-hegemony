/**
 * @file formationApRules.js
 * @description 师/军团级编制行动点（AP / 机动战备值）与和平期补员规则：
 *              统一简洁规则（友境调动=1点，跨境突击/战略打击=2点），地形/江河/铁路影响行军耗时与战斗修正，
 *              彻底告别“山地3~4 AP 把AI和重炮旅永久锁死”的黑洞；同时内置残编失能（<20%兵力禁攻）与和平补员恢复。
 */

import { FORMATION_BRANCHES, getFormationProfile, getFormationStance, isAirFormation, isFormationEntity, isNavalFormation } from './formationCatalog.js';
import { getFactionDoctrineLevel, getTerritoryGeneral, resolveLogisticsAndAirDefenseModifiers } from '../unifiedModifiers.js';
import { SUPPLY_CONSTANTS, getTerrainProfile, resolveGlobalCrisisModifiers } from '../constants.js';
import { isWinterAffectedTerritory } from '../mapUtils.js';
import { resolveTerritoryFieldSupplyState } from '../supplyLineRules.js';
import { computeTerritoryShortageEffects } from '../resourceShortageEffects.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { ENTITY_STATES, updateWorldEntityInIndexes } from '../totalWarSandboxSchema.js';

/** 低于 20% 编制的部队视为“残编高危”：仍可强行出击，但强攻有守军防线极易覆灭全歼，建议后方补员恢复 */
export const FORMATION_SHATTERED_HP_RATIO = 0.20;
/** 残编恢复到 25% 以上后自动解除高危状态 */
export const FORMATION_RECOVERY_READY_HP_RATIO = 0.25;
/** 统一标准行动点消耗，确保玩家与 AI/LLM 一目了然 */
export const FORMATION_AP_COSTS = Object.freeze({
    MOVE: 1,
    ASSAULT: 2,
    AMPHIBIOUS_ASSAULT: 2,
    AIRBORNE_DROP: 2,
    AIR_SORTIE: 1,
    NAVAL_OPERATION: 1,
    STRIKE: 2,
    RECON: 1,
    SUPPLY: 1,
});

export function buildPairKey(territoryAId, territoryBId) {
    if (!territoryAId || !territoryBId) return '';
    return territoryAId < territoryBId
        ? `${territoryAId}|${territoryBId}`
        : `${territoryBId}|${territoryAId}`;
}

export function readFormationApState(entity = {}) {
    const profile = getFormationProfile(entity?.metadata?.formationBranch || entity?.type);
    const maxAp = Math.max(2, Number(entity?.metadata?.maxAp ?? profile.maxAp) || 3);
    const rawAp = Number(entity?.metadata?.ap);
    const ap = Number.isFinite(rawAp) ? Math.max(0, Math.min(maxAp, rawAp)) : maxAp;
    return { ap, maxAp, profile };
}

export function evaluateFormationCombatReadiness(entity = {}) {
    const { ap, maxAp, profile } = readFormationApState(entity);
    const maxHp = Math.max(1, Number(entity?.maxHp ?? profile.hp) || 1);
    const hp = Math.max(0, Number(entity?.hp ?? maxHp) || 0);
    const hpRatio = Math.max(0, Math.min(1, hp / maxHp));
    const hpPct = Math.round(hpRatio * 100);
    const isDead = entity?.state === ENTITY_STATES.DEAD || hp <= 0;
    const isShattered = !isDead && (
        hpRatio < FORMATION_SHATTERED_HP_RATIO
        || (Boolean(entity?.metadata?.shattered) && hpRatio < FORMATION_RECOVERY_READY_HP_RATIO)
    );
    const isIdle = !isDead && entity?.state === ENTITY_STATES.IDLE && !entity?.missionId;
    const mobilityPct = Math.round((ap / Math.max(1, maxAp)) * 100);
    const canMove = isIdle && ap >= FORMATION_AP_COSTS.MOVE;
    const canAssault = isIdle && ap >= FORMATION_AP_COSTS.ASSAULT;

    let readinessTag = 'ready';
    if (isDead) {
        readinessTag = 'destroyed';
    } else if (!isIdle) {
        readinessTag = 'deployed';
    } else if (isShattered) {
        readinessTag = 'shattered';
    } else if (ap >= FORMATION_AP_COSTS.ASSAULT) {
        readinessTag = 'ready';
    } else if (ap >= FORMATION_AP_COSTS.MOVE) {
        readinessTag = 'move_only';
    } else {
        readinessTag = 'recovering';
    }

    return {
        ap,
        maxAp,
        mobilityPct,
        hp,
        maxHp,
        hpRatio,
        hpPct,
        isDead,
        isShattered,
        isIdle,
        canMove,
        canAssault,
        readinessTag,
        profile,
    };
}

export function isFormationCombatIneffective(entity = {}) {
    return evaluateFormationCombatReadiness(entity).isShattered;
}

export function resolveEdgeTraversalApCost({
    fromTerritory = null,
    toTerritory = null,
    formation = null,
    campaignMap = null,
    hasMountainKing = false,
} = {}) {
    const targetTerrain = String(toTerritory?.terrain || 'PLAINS').toUpperCase();
    // 统一友境机动仅耗 1 AP；地形与江河改为平滑影响行军耗时（durationMultiplier）与战斗修正，不再用 3~4 AP 把单位锁死
    const cost = FORMATION_AP_COSTS.MOVE;
    let durationMultiplier = 1.0;
    let crossesRiver = false;
    let usesRail = false;

    if (targetTerrain === 'MOUNTAINS' || targetTerrain === 'MOUNTAIN') {
        durationMultiplier = hasMountainKing ? 1.0 : 1.38;
    } else if (targetTerrain === 'FOREST' || targetTerrain === 'SWAMP') {
        durationMultiplier = 1.18;
    } else if (targetTerrain === 'DESERT') {
        durationMultiplier = 1.12;
    }

    const fromId = fromTerritory?.id;
    const toId = toTerritory?.id;
    const pairKey = buildPairKey(fromId, toId);

    if (pairKey && campaignMap) {
        const hasRiverSet = Array.isArray(campaignMap.riverEdgeKeys)
            ? campaignMap.riverEdgeKeys.includes(pairKey)
            : false;
        const hasRailSet = Array.isArray(campaignMap.railPairKeys)
            ? campaignMap.railPairKeys.includes(pairKey)
            : false;
        const hasBuiltTileRail = Boolean(fromTerritory?.hasRail && toTerritory?.hasRail);

        if ((hasBuiltTileRail || hasRailSet) && fromTerritory?.owner && fromTerritory.owner === toTerritory?.owner) {
            usesRail = true;
            durationMultiplier = Math.max(0.42, durationMultiplier * (hasBuiltTileRail ? 0.46 : 0.62));
        }
        if (hasRiverSet) {
            crossesRiver = true;
            if (!usesRail) {
                durationMultiplier *= 1.22;
            }
        }
    } else if (fromTerritory?.hasRail && toTerritory?.hasRail && fromTerritory?.owner && fromTerritory.owner === toTerritory?.owner) {
        usesRail = true;
        durationMultiplier = Math.max(0.42, durationMultiplier * 0.46);
    }

    const branch = formation?.metadata?.formationBranch;
    if (branch === FORMATION_BRANCHES.ARMORED_DIVISION && targetTerrain === 'PLAINS' && !crossesRiver) {
        durationMultiplier *= 0.85;
    }
    if (hasMountainKing && (targetTerrain === 'MOUNTAINS' || targetTerrain === 'MOUNTAIN')) {
        durationMultiplier *= 0.75;
    }

    return {
        cost,
        railApCost: usesRail ? 0.5 : cost,
        durationMultiplier: Number(durationMultiplier.toFixed(2)),
        crossesRiver,
        usesRail,
        targetTerrain,
    };
}

export function resolveFormationMissionApCost({
    missionType,
    fromTerritory = null,
    toTerritory = null,
    formation = null,
    campaignMap = null,
    hasMountainKing = false,
} = {}) {
    if (missionType === 'MOVE_TO_TERRITORY') {
        const edge = resolveEdgeTraversalApCost({ fromTerritory, toTerritory, formation, campaignMap, hasMountainKing });
        return {
            apCost: edge.usesRail ? 0.5 : FORMATION_AP_COSTS.MOVE,
            durationMultiplier: edge.durationMultiplier,
            usesRail: edge.usesRail,
            reasonTags: [
                ...(edge.crossesRiver ? ['river'] : []),
                ...(edge.usesRail ? ['rail'] : []),
                edge.targetTerrain.toLowerCase(),
            ],
        };
    }
    if (missionType === 'ASSAULT_TERRITORY' || missionType === 'AMPHIBIOUS_ASSAULT') {
        const isAmphibious = missionType === 'AMPHIBIOUS_ASSAULT';
        const edge = isAmphibious
            ? { durationMultiplier: 1.75, crossesRiver: false, targetTerrain: String(toTerritory?.terrain || 'COAST').toUpperCase() }
            : resolveEdgeTraversalApCost({ fromTerritory, toTerritory, formation, campaignMap, hasMountainKing });
        const maxAp = readFormationApState(formation).maxAp;
        return {
            apCost: Math.min(maxAp, isAmphibious ? FORMATION_AP_COSTS.AMPHIBIOUS_ASSAULT : FORMATION_AP_COSTS.ASSAULT),
            durationMultiplier: edge.durationMultiplier,
            reasonTags: [
                isAmphibious ? 'amphibious' : 'assault',
                ...(edge.crossesRiver ? ['river'] : []),
                ...(edge.targetTerrain === 'MOUNTAINS' || edge.targetTerrain === 'MOUNTAIN' ? ['mountains'] : []),
            ],
        };
    }
    if (missionType === 'AIRBORNE_DROP') {
        const maxAp = readFormationApState(formation).maxAp;
        return { apCost: Math.min(maxAp, FORMATION_AP_COSTS.AIRBORNE_DROP), durationMultiplier: 0.9, reasonTags: ['airborne'] };
    }
    if (missionType === 'AIR_SORTIE') {
        const maxAp = readFormationApState(formation).maxAp;
        return { apCost: Math.min(maxAp, FORMATION_AP_COSTS.AIR_SORTIE), durationMultiplier: 0.72, reasonTags: ['air_sortie'] };
    }
    if (missionType === 'NAVAL_OPERATION') {
        const maxAp = readFormationApState(formation).maxAp;
        return { apCost: Math.min(maxAp, FORMATION_AP_COSTS.NAVAL_OPERATION), durationMultiplier: 0.95, reasonTags: ['naval_op'] };
    }
    if (missionType === 'STRATEGIC_STRIKE') {
        const maxAp = readFormationApState(formation).maxAp;
        return { apCost: Math.min(maxAp, FORMATION_AP_COSTS.STRIKE), durationMultiplier: 1.0, reasonTags: ['strike'] };
    }
    if (missionType === 'RECON' || missionType === 'SUPPLY_CONVOY') {
        return { apCost: FORMATION_AP_COSTS.RECON, durationMultiplier: 1.0, reasonTags: [missionType.toLowerCase()] };
    }
    return { apCost: 0, durationMultiplier: 1.0, reasonTags: [] };
}

export function canFormationAffordAp(formation, requiredAp = 0) {
    if (requiredAp <= 0) return true;
    const { ap } = readFormationApState(formation);
    return ap >= requiredAp;
}

export function consumeFormationAp(formation, amount = 0) {
    if (!formation || amount <= 0) return false;
    const { ap, maxAp } = readFormationApState(formation);
    const nextAp = Math.max(0, Number((ap - amount).toFixed(2)));
    formation.metadata = {
        ...(formation.metadata || {}),
        ap: nextAp,
        maxAp,
        lastApSpentAtMs: Date.now(),
    };
    return ap >= amount;
}

export function replenishFormationsApTick(state) {
    const sandbox = state?.totalWarSandbox;
    const entitiesById = sandbox?.entities?.byId;
    if (!entitiesById) return 0;

    let updatedCount = 0;

    const encircledTileSet = Array.isArray(state?.tacticalTiles?.encircledTileIds) && state.tacticalTiles.encircledTileIds.length > 0
        ? new Set(state.tacticalTiles.encircledTileIds)
        : null;

    Object.values(entitiesById).forEach((entity) => {
        if (!isFormationEntity(entity) || !entity.factionId) return;
        const { ap, maxAp, profile } = readFormationApState(entity);
        if (ap >= maxAp) return;

        const territory = state.territories?.[entity.territoryId] || {};
        const shortageEffects = computeTerritoryShortageEffects(state, territory, entity);
        const isTileEncircled = Boolean(encircledTileSet && entity.tileId && encircledTileSet.has(entity.tileId));

        let regen = (profile.apRegenPerCycle || 1.5)
            + (resolveLogisticsAndAirDefenseModifiers(state, entity.factionId, entity.territoryId).apRegenBonus || 0);
        if (territory.supply_depots > 0 || territory.facilities?.supplyDepot > 0) {
            regen += 0.5;
        }
        const ownerFaction = state.factions?.[entity.factionId];
        if (ownerFaction && (Number(ownerFaction.money) || 0) <= 0 && (Number(ownerFaction.lastUpkeepDeficit) || 0) > 0) {
            regen *= 0.65;
        }
        if (territory.is_blackout) {
            regen *= 0.55;
        }
        const evaluatedSupply = Boolean(territory.has_supply_shortage || Number.isFinite(Number(territory.supply_capacity)));
        const fieldState = resolveTerritoryFieldSupplyState(territory);
        const isUnsupplied = isTileEncircled || (evaluatedSupply && fieldState.isCutOff);
        const shortageSeverity = Math.max(
            0,
            Math.min(1, Number(territory.supply_shortage_severity) || (territory.has_supply_shortage ? 0.5 : 0)),
        );
        if (isUnsupplied) {
            regen *= 0.15;
        } else if (fieldState.isLowFieldSupply) {
            regen *= 0.60;
        } else if (fieldState.runningOnFieldSupply) {
            regen *= 0.85;
        } else if (shortageEffects.isOverloaded || (territory.has_supply_shortage && shortageEffects.causesStarvationAttrition)) {
            regen *= Math.max(0.20, 1 - shortageSeverity * 0.78);
        }
        // 差异化物资影响：燃料短缺重创装甲/机械化/空海军 AP 恢复，纯步兵几乎不受影响；电力短缺影响整体指挥调度
        regen *= shortageEffects.fuelApRegenMult * shortageEffects.powerApRegenMult;

        const nextAp = Math.min(maxAp, Number((ap + regen).toFixed(2)));
        if (nextAp > ap) {
            const nextEntity = {
                ...entity,
                metadata: {
                    ...(entity.metadata || {}),
                    ap: nextAp,
                    maxAp,
                },
            };
            entitiesById[entity.id] = nextEntity;
            updateWorldEntityInIndexes(sandbox.entities, entity, nextEntity);
            if (sandbox?.render) {
                markPendingRenderEntityDelta(sandbox.render, entity.id);
            }
            updatedCount += 1;
        }
    });

    return updatedCount;
}

/**
 * 同步某地块下所有存活编制的兵力总计到 territory.army，保证 HUD / 图表与地图兵牌一致。
 */
export function syncTerritoryArmyFromLiveFormations(state, territoryId) {
    if (state?.pixelSandboxEnabled) return;
    const territory = state?.territories?.[territoryId];
    const sandbox = state?.totalWarSandbox;
    if (!territory || !sandbox) return;
    const ids = sandbox.entities?.byTerritoryId?.[territoryId] || [];
    let regulars = 0;
    let militia = 0;
    ids.forEach((id) => {
        const e = sandbox.entities?.byId?.[id];
        if (!isFormationEntity(e) || isAirFormation(e) || isNavalFormation(e)) return;
        const profile = getFormationProfile(e.metadata?.formationBranch || e.type);
        const ratio = e.maxHp > 0 ? Math.max(0, Math.min(1, (e.hp ?? e.maxHp) / e.maxHp)) : 1;
        const baseCount = Number(e.metadata?.representedCount) || profile.baseStrength;
        const liveStrength = Math.round(baseCount * ratio);
        if (e.metadata?.formationBranch === FORMATION_BRANCHES.GARRISON_BRIGADE) {
            militia += liveStrength;
        } else {
            regulars += liveStrength;
        }
    });
    territory.army = { regulars, militia };
}

/**
 * 和平期/后方整补机制：处于己方非交火省份且有补给的待命编制，每周期自动补员恢复战损；
 * 残编（<20%）恢复至 25% 以上后自动解除失能状态，重新恢复进攻能力。
 */
export function replenishFormationsManpowerTick(state) {
    const sandbox = state?.totalWarSandbox;
    const entitiesById = sandbox?.entities?.byId;
    if (!entitiesById || !state?.campaignMap) return 0;

    let updatedCount = 0;
    const touchedTerritories = new Set();
    const crisisMods = resolveGlobalCrisisModifiers(state);
    const encircledTileSet = Array.isArray(state?.tacticalTiles?.encircledTileIds) && state.tacticalTiles.encircledTileIds.length > 0
        ? new Set(state.tacticalTiles.encircledTileIds)
        : null;

    Object.values(entitiesById).forEach((entity) => {
        if (!isFormationEntity(entity) || !entity.factionId) return;
        if (entity.state !== ENTITY_STATES.IDLE || entity.missionId) return;
        const maxHp = Math.max(1, Number(entity.maxHp) || 1);
        const curHp = Math.max(0, Number(entity.hp) || 0);
        if (curHp <= 0) return;

        const territory = state.territories?.[entity.territoryId];
        if (!territory) return;
        const isTileEncircled = Boolean(encircledTileSet && entity.tileId && encircledTileSet.has(entity.tileId));
        if (territory.owner !== entity.factionId && !isTileEncircled) return;

        const shortageEffects = computeTerritoryShortageEffects(state, territory, entity);

        // 差异化物资减员原则：仅当彻底断线孤立（含微地块合围）、严重补给超载或粮食短缺（饥荒）时，才会触发和平期非战斗人员减员；
        // 单纯缺燃料/弹药/电力/工业建材/芯片/算力绝不会让和平驻军无故掉人！
        if (shortageEffects.causesStarvationAttrition || isTileEncircled) {
            const minFloorHp = Math.max(1, Math.round(maxHp * 0.05));
            if (curHp > minFloorHp) {
                const severity = Math.max(
                    0.25,
                    Math.min(1, shortageEffects.starvationSeverity || Number(territory.supply_shortage_severity) || (territory.is_supplied === false ? 1.0 : 0.5)),
                );
                let attritionFrac = territory.is_supplied === false
                    ? (0.06 + severity * 0.06)
                    : (0.03 + severity * 0.07);
                const terrainUpper = String(territory.terrain || 'PLAINS').toUpperCase();
                const terrainAttrMod = getTerrainProfile(terrainUpper).attrition_mod ?? 1.0;
                const stationedGen = getTerritoryGeneral(state, entity.factionId, territory.id);
                const effectiveTerrainMult = (stationedGen?.trait === 'DESERT_FOX' && terrainUpper === 'DESERT')
                    ? 1.0
                    : Math.max(1.0, terrainAttrMod * 0.85);
                attritionFrac *= effectiveTerrainMult;

                const seasonIdx = Number(state.turn?.season ?? 0);
                if (isWinterAffectedTerritory(territory, seasonIdx)) {
                    attritionFrac += 0.01;
                }

                const depotCount = Math.max(Number(territory.supply_depots) || 0, Number(territory.facilities?.supplyDepot) || 0);
                if (depotCount > 0) {
                    attritionFrac *= Math.max(0.55, 1 - depotCount * (SUPPLY_CONSTANTS.DEPOT_ATTRITION_REDUCTION ?? 0.03) * 3);
                }

                const faction = state.factions?.[entity.factionId];
                if ((resolveLogisticsAndAirDefenseModifiers(state, entity.factionId, entity.territoryId).apRegenBonus || 0) > 0) {
                    attritionFrac *= 0.65;
                }
                if (faction?.doctrine === 'TECHNOCRACY' && getFactionDoctrineLevel(faction) >= 3) {
                    attritionFrac *= 0.65;
                }
                attritionFrac *= (crisisMods.nonCombatAttritionMult ?? 1.0);
                const damage = Math.max(1, Math.round(maxHp * attritionFrac));
                const nextHp = Math.max(minFloorHp, curHp - damage);
                if (nextHp < curHp) {
                    const nextEntity = {
                        ...entity,
                        hp: nextHp,
                        metadata: {
                            ...(entity.metadata || {}),
                            shattered: (nextHp / maxHp) < FORMATION_SHATTERED_HP_RATIO,
                        },
                    };
                    entitiesById[entity.id] = nextEntity;
                    updateWorldEntityInIndexes(sandbox.entities, entity, nextEntity);
                    if (sandbox?.render) {
                        markPendingRenderEntityDelta(sandbox.render, entity.id);
                    }
                    touchedTerritories.add(territory.id);
                    updatedCount += 1;
                }
            }
            return;
        }

        // 医疗严重短缺（>=65%）时：满血/轻伤健康部队不掉人，但重伤未愈（HP < 80%）编队因缺乏野战医疗出现伤情恶化
        if (shortageEffects.woundedDecayFrac > 0 && curHp < maxHp * 0.80) {
            const minFloorHp = Math.max(1, Math.round(maxHp * 0.12));
            if (curHp > minFloorHp) {
                const woundLoss = Math.max(1, Math.round(maxHp * shortageEffects.woundedDecayFrac));
                const nextHp = Math.max(minFloorHp, curHp - woundLoss);
                if (nextHp < curHp) {
                    const nextEntity = {
                        ...entity,
                        hp: nextHp,
                        metadata: {
                            ...(entity.metadata || {}),
                            shattered: (nextHp / maxHp) < FORMATION_SHATTERED_HP_RATIO,
                        },
                    };
                    entitiesById[entity.id] = nextEntity;
                    updateWorldEntityInIndexes(sandbox.entities, entity, nextEntity);
                    if (sandbox?.render) {
                        markPendingRenderEntityDelta(sandbox.render, entity.id);
                    }
                    touchedTerritories.add(territory.id);
                    updatedCount += 1;
                }
            }
            return;
        }

        if (curHp >= maxHp) return;

        // 正在交战的争议区或断线靠随军补给维持的飞地/滩头无法从本土补充新兵员
        const occ = sandbox.occupation?.byTerritoryId?.[territory.id];
        if (occ?.contested) return;
        if (territory.supply_line_connected === false) return;

        let healFrac = 0.06; // 基础每 10s 补员 6%
        if ((territory.supply_depots || 0) > 0 || (territory.facilities?.supplyDepot || 0) > 0) {
            healFrac += 0.04;
        }
        if (territory.is_capital || (territory.hubTier || 1) >= 3) {
            healFrac += 0.03;
        }
        if (territory.is_blackout) {
            healFrac *= 0.5;
        }
        // 医疗短缺大幅拖慢伤兵恢复，工业建材短缺大幅拖慢装甲/炮兵/空海军重装备补损（步兵几乎不受建材拖累）
        healFrac *= shortageEffects.manpowerHealMult * shortageEffects.equipmentHealMult;
        healFrac *= (crisisMods.manpowerRecoveryMult ?? 1.0);

        const faction = state.factions?.[entity.factionId];
        const healAmount = Math.max(8, Math.round(maxHp * healFrac));
        const actualHeal = Math.min(maxHp - curHp, healAmount);
        if (actualHeal <= 0) return;

        // 适度扣减军费（按实际编制人数比例缩放），财政紧张时依然保留最低基干补员避免死锁
        const profile = getFormationProfile(entity.metadata?.formationBranch || entity.type);
        const baseStr = Math.max(500, profile?.baseStrength || 5000);
        const strengthFactor = Math.max(1, (Number(entity.metadata?.representedCount) || baseStr) / baseStr);
        const moneyCost = Math.max(2, Math.round((actualHeal / maxHp) * 45 * strengthFactor));
        let appliedHeal = actualHeal;
        if (faction && Number.isFinite(faction.money)) {
            if (faction.money >= moneyCost) {
                faction.money -= moneyCost;
            } else {
                appliedHeal = Math.max(4, Math.round(actualHeal * 0.45));
            }
        }

        const nextHp = Math.min(maxHp, curHp + appliedHeal);
        const nextRatio = nextHp / maxHp;
        const stillShattered = nextRatio < FORMATION_RECOVERY_READY_HP_RATIO && (
            Boolean(entity.metadata?.shattered) || nextRatio < FORMATION_SHATTERED_HP_RATIO
        );

        const nextEntity = {
            ...entity,
            hp: nextHp,
            metadata: {
                ...(entity.metadata || {}),
                shattered: stillShattered,
            },
        };
        entitiesById[entity.id] = nextEntity;
        updateWorldEntityInIndexes(sandbox.entities, entity, nextEntity);
        if (sandbox?.render) {
            markPendingRenderEntityDelta(sandbox.render, entity.id);
        }
        touchedTerritories.add(territory.id);
        updatedCount += 1;
    });

    touchedTerritories.forEach((tid) => {
        if (!Object.isFrozen(state.territories?.[tid])) {
            syncTerritoryArmyFromLiveFormations(state, tid);
        }
    });

    return updatedCount;
}

export function summarizeTerritoryFormations(sandbox = {}, territoryId = null) {
    if (!territoryId) return [];
    const entityIds = sandbox?.entities?.byTerritoryId?.[territoryId] || [];
    return entityIds
        .map((id) => sandbox?.entities?.byId?.[id])
        .filter((entity) => isFormationEntity(entity))
        .map((entity) => {
            const readiness = evaluateFormationCombatReadiness(entity);
            const { ap, maxAp, profile } = readiness;
            const baseCount = Number(entity.metadata?.representedCount) || profile.baseStrength;
            return {
                id: entity.id,
                factionId: entity.factionId,
                territoryId: entity.territoryId,
                type: entity.type,
                branch: entity.metadata?.formationBranch || profile.id,
                symbolKey: profile.symbolKey,
                codePrefix: profile.codePrefix,
                formationName: entity.metadata?.formationName || profile.zhTitle,
                formationEnName: entity.metadata?.formationEnName || profile.enTitle,
                state: entity.state,
                missionId: entity.missionId,
                ap,
                maxAp,
                mobilityPct: readiness.mobilityPct,
                hp: Math.round(entity.hp),
                maxHp: Math.round(entity.maxHp),
                hpPct: readiness.hpPct,
                isShattered: readiness.isShattered,
                canMove: readiness.canMove,
                canAssault: readiness.canAssault,
                readinessTag: readiness.readinessTag,
                strength: Math.round(baseCount * readiness.hpRatio),
                maxStrength: Math.round(baseCount),
                stance: getFormationStance(entity),
                entrenched: Boolean(entity.metadata?.entrenched),
            };
        });
}
