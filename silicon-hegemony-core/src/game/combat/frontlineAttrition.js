import { FORMATION_BRANCHES, isFormationEntity } from '../formations/formationCatalog.js';
import { getFormationStanceModifiers } from '../formations/formationManagement.js';
import { getAdjacentTerritories } from '../mapUtils.js';
import { areFactionsAllied, hasTerritoryControlShare } from '../diplomacySystem.js';
import { COMBAT_EVENT_TYPES, ENTITY_STATES } from '../totalWarSandboxSchema.js';
import { ANNIHILATION_REASONS, COMBAT_PACING_SCALE } from './frontlineResolutionSystem.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { FORMATION_SHATTERED_HP_RATIO } from '../formations/formationApRules.js';
import { recordChronicleFormationLoss } from '../matchChronicleAnalytics.js';

const BRANCH_CASUALTY_EXPOSURE = Object.freeze({
    [FORMATION_BRANCHES.INFANTRY_DIVISION]: 1.0,
    [FORMATION_BRANCHES.GARRISON_BRIGADE]: 1.05,
    [FORMATION_BRANCHES.ARMORED_DIVISION]: 0.68,
    [FORMATION_BRANCHES.ARTILLERY_BRIGADE]: 0.56,
    [FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE]: 0.72,
    [FORMATION_BRANCHES.MISSILE_BRIGADE]: 0.48,
    [FORMATION_BRANCHES.LOGISTICS_CORPS]: 0.65,
    [FORMATION_BRANCHES.RECON_WING]: 0.78,
});

export function appendFrontCombatEvent(sandbox, payload) {
    if (!Array.isArray(sandbox?.combatEvents?.recent)) return null;
    sandbox.combatEvents.nextSequence = (sandbox.combatEvents.nextSequence || 0) + 1;
    const event = {
        id: `combat_${String(sandbox.combatEvents.nextSequence).padStart(5, '0')}`,
        ...payload,
    };
    sandbox.combatEvents.recent.unshift(event);
    if (sandbox.combatEvents.recent.length > 160) {
        sandbox.combatEvents.recent.length = 160;
    }
    return event;
}

function getBranchExposure(entity) {
    const branch = entity?.metadata?.formationBranch;
    return BRANCH_CASUALTY_EXPOSURE[branch] ?? 0.92;
}

export function findFriendlyEscapeTerritory(state, territoryId, factionId) {
    if (!factionId || !territoryId) return null;
    const adjIds = state?.campaignMap?.adjacencyById?.[territoryId] || getAdjacentTerritories(territoryId);
    const ownNeighbors = adjIds
        .map((id) => state?.territories?.[id])
        .filter((t) => t && hasTerritoryControlShare(t, factionId));
    const alliedNeighbors = ownNeighbors.length > 0
        ? []
        : adjIds
            .map((id) => state?.territories?.[id])
            .filter((t) => t && t.owner && t.owner !== factionId && areFactionsAllied(state, factionId, t.owner));
    const neighbors = ownNeighbors.length > 0 ? ownNeighbors : alliedNeighbors;
    if (neighbors.length === 0) return null;
    const occByTerritory = state?.totalWarSandbox?.occupation?.byTerritoryId || {};
    // 优先撤往未交火、补给畅通的后方友区（无己方邻省时可撤入同盟国安全邻省）
    neighbors.sort((a, b) => {
        const aSafe = occByTerritory[a.id]?.contested ? 0 : 1;
        const bSafe = occByTerritory[b.id]?.contested ? 0 : 1;
        if (bSafe !== aSafe) return bSafe - aSafe;
        const aSup = a.has_supply_shortage ? 0 : 1;
        const bSup = b.has_supply_shortage ? 0 : 1;
        if (bSup !== aSup) return bSup - aSup;
        return (b.population || 0) - (a.population || 0);
    });
    return neighbors[0];
}

export function applyDivisionScaleAttrition(
    state,
    sandbox,
    targetTerritory,
    mission,
    attackers,
    defenders,
    attackerPower,
    defenderPower,
    deltaMs,
    env,
    axisCount,
    now,
) {
    const sec = Math.max(0.15, Math.min(4, (Number(deltaMs) || 400) / 1000));
    const isCampaignFormations = attackers.some((e) => isFormationEntity(e)) || defenders.some((e) => isFormationEntity(e));
    if (!isCampaignFormations) {
        return { bonusDamageDealt: 0, bonusDamageTaken: 0, destroyedIds: [], annihilatedIds: [], routedIds: [] };
    }

    const powerRatio = attackerPower / Math.max(0.28, defenderPower * Math.max(0.45, env.defenderEnvMult));
    const flankPenalty = 1 + Math.max(0, axisCount - 1) * 0.28;
    const isDefenderCutOff = Boolean(targetTerritory?.is_supplied === false);
    const defSupplyPenalty = (isDefenderCutOff ? 1.85 : (targetTerritory?.has_supply_shortage ? 1.42 : 1.0)) * (targetTerritory?.is_blackout ? 1.22 : 1.0);
    // 绝对战力碾压(>=3.5x)或断补绝境下，伤亡清剿不再受 10x 僵持节律拖泥带水
    const overrunLethalityBoost = powerRatio >= 3.5 ? Math.min(2.6, 1.35 + (powerRatio - 3.5) * 0.22) : 1.0;
    const totalDamageToDefenders = Math.round((18 + attackerPower * 23) * COMBAT_PACING_SCALE * sec * env.attackerEnvMult * flankPenalty * defSupplyPenalty * overrunLethalityBoost);
    const amphibiousAtkExposure = mission?.type === 'AMPHIBIOUS_ASSAULT' ? 1.25 : 1.0;
    const totalDamageToAttackers = defenders.length > 0
        ? Math.round((9 + defenderPower * 13) * COMBAT_PACING_SCALE * sec * Math.min(1.85, env.defenderEnvMult) * amphibiousAtkExposure)
        : 0;

    let bonusDamageDealt = 0;
    let bonusDamageTaken = 0;
    const destroyedIds = [];
    const annihilatedIds = [];
    const routedIds = [];

    const defenderFactionId = targetTerritory?.owner ?? null;
    const defenderEscapeTerritory = findFriendlyEscapeTerritory(state, targetTerritory?.id, defenderFactionId);
    const isOverwhelmingOverrun = powerRatio >= 3.5;
    const isDefenderSupplyBroken = Boolean(targetTerritory?.has_supply_shortage || targetTerritory?.is_blackout);

    // 1. 按兵种暴露度向所有参战守军分摊真实减员（不再只打 defenders[0]）
    if (defenders.length > 0 && totalDamageToDefenders > 0) {
        const weights = defenders.map((d, idx) => getBranchExposure(d) * (idx === 0 ? 1.25 : 0.92));
        const weightSum = Math.max(0.01, weights.reduce((s, w) => s + w, 0));

        defenders.forEach((def, idx) => {
            const cur = sandbox.entities.byId?.[def.id] || def;
            if (!cur || cur.state === ENTITY_STATES.DEAD) return;
            const stanceAttrMult = getFormationStanceModifiers(cur).attritionTakenMult;
            const envAttrMult = env?.attritionToDefenderMult ?? 1;
            const share = Math.max(1, Math.round(totalDamageToDefenders * (weights[idx] / weightSum) * stanceAttrMult * envAttrMult));
            const curHp = cur.hp ?? cur.maxHp ?? 600;
            const maxHp = Math.max(1, cur.maxHp ?? curHp);
            const rawNextHp = Math.max(0, curHp - share);
            const nextRatio = rawNextHp / maxHp;

            // 判定：直接归零 / 碾压打穿(<=12%) / 断补绝境(<=8%) / 孤立合围无退路(<=10%) -> 判定是否全歼或溃退
            let dead = rawNextHp <= 0;
            let annihilationReason = null;
            if (dead) {
                annihilationReason = !defenderEscapeTerritory
                    ? ANNIHILATION_REASONS.ENCIRCLED
                    : (isOverwhelmingOverrun ? ANNIHILATION_REASONS.OVERRUN : ANNIHILATION_REASONS.SUPPLY_COLLAPSE);
            } else if (isOverwhelmingOverrun && nextRatio <= 0.12) {
                dead = true;
                annihilationReason = ANNIHILATION_REASONS.OVERRUN;
            } else if (isDefenderSupplyBroken && nextRatio <= 0.08) {
                dead = true;
                annihilationReason = ANNIHILATION_REASONS.SUPPLY_COLLAPSE;
            } else if (!defenderEscapeTerritory && nextRatio <= 0.10) {
                dead = true;
                annihilationReason = ANNIHILATION_REASONS.ENCIRCLED;
            }

            if (dead) {
                bonusDamageDealt += curHp;
                sandbox.entities.byId[cur.id] = {
                    ...cur,
                    hp: 0,
                    state: ENTITY_STATES.DEAD,
                    missionId: null,
                    metadata: {
                        ...(cur.metadata || {}),
                        shattered: true,
                        annihilatedReason: annihilationReason,
                        annihilatedAtMs: now,
                    },
                };
                markPendingRenderEntityDelta(sandbox.render, cur.id);
                destroyedIds.push(cur.id);
                annihilatedIds.push(cur.id);
                recordChronicleFormationLoss(state, {
                    killerFactionId: mission.factionId,
                    victimFactionId: cur.factionId ?? null,
                    entity: cur,
                });
                appendFrontCombatEvent(sandbox, {
                    type: COMBAT_EVENT_TYPES.FORMATION_ANNIHILATED,
                    missionId: mission.id,
                    factionId: mission.factionId,
                    victimFactionId: cur.factionId ?? null,
                    territoryId: targetTerritory.id,
                    targetEntityId: cur.id,
                    reason: annihilationReason,
                    at: Date.now(),
                    occurredAtMs: now,
                    message: `${cur.metadata?.formationName || cur.id} 在 ${targetTerritory.name || targetTerritory.id} 被全歼（${annihilationReason}）！`,
                });
                return;
            }

            // 常规战损：若守军有后方友区且跌破 16% 血量，则提前溃退撤出防线保种（不再死扛到莫名回血）
            if (defenderEscapeTerritory && cur.factionId && nextRatio <= 0.16 && cur.category !== 'building') {
                const pursuitHp = Math.round(rawNextHp * 0.78);
                if (pursuitHp / maxHp <= 0.06) {
                    bonusDamageDealt += curHp;
                    sandbox.entities.byId[cur.id] = {
                        ...cur,
                        hp: 0,
                        state: ENTITY_STATES.DEAD,
                        missionId: null,
                        metadata: { ...(cur.metadata || {}), shattered: true, annihilatedReason: ANNIHILATION_REASONS.PURSUIT_WIPED, annihilatedAtMs: now },
                    };
                    destroyedIds.push(cur.id);
                    annihilatedIds.push(cur.id);
                    recordChronicleFormationLoss(state, {
                        killerFactionId: mission.factionId,
                        victimFactionId: cur.factionId ?? null,
                        entity: cur,
                    });
                    appendFrontCombatEvent(sandbox, {
                        type: COMBAT_EVENT_TYPES.FORMATION_ANNIHILATED,
                        missionId: mission.id,
                        factionId: mission.factionId,
                        victimFactionId: cur.factionId,
                        territoryId: targetTerritory.id,
                        targetEntityId: cur.id,
                        reason: ANNIHILATION_REASONS.PURSUIT_WIPED,
                        at: Date.now(),
                        occurredAtMs: now,
                        message: `${cur.metadata?.formationName || cur.id} 溃退途中遭追击全歼！`,
                    });
                } else {
                    bonusDamageDealt += (curHp - pursuitHp);
                    let nextTileId = cur.tileId ?? null;
                    let nextSpatial = cur.spatial ?? null;
                    if (state.campaignMap?.tilesById && state.tacticalTiles?.ownerByTileId) {
                        const escReg = state.campaignMap.regionsById?.[defenderEscapeTerritory.id];
                        const ownerMap = state.tacticalTiles.ownerByTileId;
                        const escTileId = (escReg?.hubTileId && ownerMap[escReg.hubTileId] === cur.factionId)
                            ? escReg.hubTileId
                            : ((escReg?.tileIds || []).find((tid) => ownerMap[tid] === cur.factionId) || escReg?.hubTileId || escReg?.tileIds?.[0] || null);
                        const escTile = escTileId ? state.campaignMap.tilesById[escTileId] : null;
                        if (escTile) {
                            nextTileId = escTile.id;
                            nextSpatial = {
                                planeX: escTile.planeX,
                                planeY: escTile.planeY,
                                headingX: cur.spatial?.headingX ?? 1,
                                headingY: cur.spatial?.headingY ?? 0,
                            };
                        }
                    }
                    sandbox.entities.byId[cur.id] = {
                        ...cur,
                        territoryId: defenderEscapeTerritory.id,
                        ...(nextTileId ? { tileId: nextTileId } : {}),
                        ...(nextSpatial ? { spatial: nextSpatial } : {}),
                        hp: pursuitHp,
                        state: ENTITY_STATES.IDLE,
                        missionId: null,
                        position: {
                            longitude: defenderEscapeTerritory.longitude ?? 0,
                            latitude: defenderEscapeTerritory.latitude ?? 0,
                            localX: 0.38 + (idx % 3) * 0.14,
                            localY: 0.48,
                            altitude: 0,
                        },
                        metadata: {
                            ...(cur.metadata || {}),
                            ap: 0,
                            shattered: true,
                            routedFromTerritoryId: targetTerritory.id,
                            routedAtMs: now,
                        },
                    };
                    routedIds.push(cur.id);
                    appendFrontCombatEvent(sandbox, {
                        type: COMBAT_EVENT_TYPES.FORMATION_ROUTED,
                        missionId: mission.id,
                        factionId: cur.factionId,
                        territoryId: targetTerritory.id,
                        escapeTerritoryId: defenderEscapeTerritory.id,
                        targetEntityId: cur.id,
                        at: Date.now(),
                        occurredAtMs: now,
                        message: `${cur.metadata?.formationName || cur.id} 伤亡惨重，溃退至 ${defenderEscapeTerritory.name || defenderEscapeTerritory.id} 休整。`,
                    });
                }
                markPendingRenderEntityDelta(sandbox.render, cur.id);
                return;
            }

            bonusDamageDealt += (curHp - rawNextHp);
            sandbox.entities.byId[cur.id] = {
                ...cur,
                hp: rawNextHp,
                metadata: {
                    ...(cur.metadata || {}),
                    shattered: nextRatio < FORMATION_SHATTERED_HP_RATIO,
                },
            };
            markPendingRenderEntityDelta(sandbox.render, cur.id);
        });
    }

    // 2. 按兵种暴露度向所有参战攻方分摊真实减员；残血强攻、以卵击石或血量打穿时当场覆灭全歼！
    if (attackers.length > 0 && totalDamageToAttackers > 0) {
        const atkWeights = attackers.map((a, idx) => getBranchExposure(a) * (idx === 0 ? 1.2 : 0.94));
        const atkWeightSum = Math.max(0.01, atkWeights.reduce((s, w) => s + w, 0));
        const sourceId = mission.sourceTerritoryIds?.[0] || null;
        const sourceStillFriendly = Boolean(sourceId && state?.territories?.[sourceId]?.owner === mission.factionId);
        const suicideDisadvantage = powerRatio < 0.38;

        attackers.forEach((atk, idx) => {
            const cur = sandbox.entities.byId?.[atk.id] || atk;
            if (!cur || cur.state === ENTITY_STATES.DEAD) return;
            const curHp = cur.hp ?? cur.maxHp ?? 800;
            const maxHp = Math.max(1, cur.maxHp ?? curHp);
            const isBatteredAssault = (curHp / maxHp) < 0.24;
            // 残编或极度劣势强攻防线承受猛烈交叉火力反杀（该覆灭就覆灭），兼顾兵团姿态与将领/季节损耗修正
            const stanceAttrMult = getFormationStanceModifiers(cur).attritionTakenMult;
            const envAttrMult = env?.attritionToAttackerMult ?? 1;
            const lethalityMult = (suicideDisadvantage ? 1.35 : 1.0) * (isBatteredAssault ? 1.45 : 1.0) * stanceAttrMult * envAttrMult;
            const share = Math.max(1, Math.round(totalDamageToAttackers * (atkWeights[idx] / atkWeightSum) * lethalityMult));
            const rawNextHp = Math.max(0, curHp - share);
            const nextRatio = rawNextHp / maxHp;

            // 进攻方覆灭全歼条件：HP归零 / 血量打穿<=10% / 残编或以卵击石跌破15% / 退路已失守跌破20%
            const annihilated = rawNextHp <= 0
                || nextRatio <= 0.10
                || ((suicideDisadvantage || isBatteredAssault) && nextRatio <= 0.15)
                || (!sourceStillFriendly && nextRatio <= 0.20);

            if (annihilated) {
                const reason = !sourceStillFriendly
                    ? ANNIHILATION_REASONS.ENCIRCLED
                    : (suicideDisadvantage ? ANNIHILATION_REASONS.SUICIDE_ASSAULT : ANNIHILATION_REASONS.OVERRUN);
                bonusDamageTaken += curHp;
                sandbox.entities.byId[cur.id] = {
                    ...cur,
                    hp: 0,
                    state: ENTITY_STATES.DEAD,
                    missionId: null,
                    metadata: {
                        ...(cur.metadata || {}),
                        shattered: true,
                        annihilatedReason: reason,
                        annihilatedAtMs: now,
                    },
                };
                markPendingRenderEntityDelta(sandbox.render, cur.id);
                destroyedIds.push(cur.id);
                annihilatedIds.push(cur.id);
                recordChronicleFormationLoss(state, {
                    killerFactionId: targetTerritory.owner ?? null,
                    victimFactionId: cur.factionId ?? mission.factionId,
                    entity: cur,
                });
                appendFrontCombatEvent(sandbox, {
                    type: COMBAT_EVENT_TYPES.FORMATION_ANNIHILATED,
                    missionId: mission.id,
                    factionId: targetTerritory.owner ?? null,
                    victimFactionId: cur.factionId ?? mission.factionId,
                    territoryId: targetTerritory.id,
                    targetEntityId: cur.id,
                    reason,
                    at: Date.now(),
                    occurredAtMs: now,
                    message: `${cur.metadata?.formationName || cur.id} 强攻 ${targetTerritory.name || targetTerritory.id} 受挫被全歼！`,
                });
                return;
            }

            bonusDamageTaken += (curHp - rawNextHp);
            sandbox.entities.byId[cur.id] = {
                ...cur,
                hp: rawNextHp,
                metadata: {
                    ...(cur.metadata || {}),
                    shattered: nextRatio < FORMATION_SHATTERED_HP_RATIO,
                },
            };
            markPendingRenderEntityDelta(sandbox.render, cur.id);
        });
    }

    return { bonusDamageDealt, bonusDamageTaken, destroyedIds, annihilatedIds, routedIds };
}

export function routSurvivingDefendersOnCollapse(state, targetTerritory, mission, defenders = [], now, { powerRatio = 1 } = {}) {
    const sandbox = state.totalWarSandbox;
    const defenderFactionId = targetTerritory?.owner ?? null;
    const escapeTerritory = findFriendlyEscapeTerritory(state, targetTerritory?.id, defenderFactionId);
    const escapeTerritoryId = escapeTerritory?.id || null;
    const isBlitzOverrun = powerRatio >= 3.6;
    const routedIds = [];
    const shatteredIds = [];

    defenders.forEach((def, idx) => {
        const cur = sandbox.entities.byId?.[def.id] || def;
        if (!cur || cur.state === ENTITY_STATES.DEAD) return;
        const maxHp = Math.max(1, cur.maxHp || 600);
        const curHp = Math.max(0, cur.hp || 0);
        // 只有在存在友方邻接退路、非闪电合围碾压、且撤退追击后尚存 >8% 基干时才允许溃退保种；
        // 孤立无援（被合围）/中立地方武装失守/残兵追击归零 -> 一律全歼！
        const canEscape = Boolean(escapeTerritory && cur.category !== 'building' && !isBlitzOverrun);
        const pursuitSurvivingHp = Math.round(curHp * 0.72);
        const survivesPursuit = canEscape && (pursuitSurvivingHp / maxHp) > 0.08;

        if (survivesPursuit) {
            sandbox.entities.byId[cur.id] = {
                ...cur,
                territoryId: escapeTerritory.id,
                hp: pursuitSurvivingHp,
                state: ENTITY_STATES.IDLE,
                missionId: null,
                position: {
                    longitude: escapeTerritory.longitude ?? 0,
                    latitude: escapeTerritory.latitude ?? 0,
                    localX: 0.38 + (idx % 3) * 0.14,
                    localY: 0.48,
                    altitude: 0,
                },
                metadata: {
                    ...(cur.metadata || {}),
                    ap: 0,
                    shattered: (pursuitSurvivingHp / maxHp) < FORMATION_SHATTERED_HP_RATIO,
                    routedFromTerritoryId: targetTerritory.id,
                    routedAtMs: now,
                },
            };
            markPendingRenderEntityDelta(sandbox.render, cur.id);
            routedIds.push(cur.id);
        } else {
            const reason = !escapeTerritory
                ? ANNIHILATION_REASONS.ENCIRCLED
                : (isBlitzOverrun ? ANNIHILATION_REASONS.OVERRUN : ANNIHILATION_REASONS.PURSUIT_WIPED);
            sandbox.entities.byId[cur.id] = {
                ...cur,
                hp: 0,
                state: ENTITY_STATES.DEAD,
                missionId: null,
                metadata: {
                    ...(cur.metadata || {}),
                    shattered: true,
                    annihilatedReason: reason,
                    annihilatedAtMs: now,
                },
            };
            markPendingRenderEntityDelta(sandbox.render, cur.id);
            shatteredIds.push(cur.id);
            recordChronicleFormationLoss(state, {
                killerFactionId: mission.factionId,
                victimFactionId: cur.factionId ?? null,
                entity: cur,
            });
            appendFrontCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.FORMATION_ANNIHILATED,
                missionId: mission.id,
                factionId: mission.factionId,
                victimFactionId: cur.factionId ?? null,
                territoryId: targetTerritory.id,
                targetEntityId: cur.id,
                reason,
                at: Date.now(),
                occurredAtMs: now,
                message: !escapeTerritory
                    ? `${cur.metadata?.formationName || cur.id} 在 ${targetTerritory.name || targetTerritory.id} 被合围全歼！`
                    : `${cur.metadata?.formationName || cur.id} 在防线崩盘溃逃中被全歼！`,
            });
        }
    });

    return { escapeTerritoryId, routedIds, shatteredIds };
}
