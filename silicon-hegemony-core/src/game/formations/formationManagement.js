/**
 * @file formationManagement.js
 * @description 兵团编制运维与战术姿态系统：
 *              1. 取消单一 10K 兵力上限，支持同地兵团无上限合并与拆分（20k/30k+ 合成集团军群）；
 *              2. 军团三大战术姿态：防守 (defend，默认)、反攻 (counterattack)、进攻 (attack)；
 *              3. 战时交战态下的姿态自治交战生成（只针对已交战敌对势力，不越权挑起新战争）。
 */

import {
    FORMATION_STANCES,
    VALID_FORMATION_STANCES,
    buildFormationDisplayLabel,
    getFormationProfile,
    getFormationStance,
    isAirFormation,
    isFormationEntity,
    isNavalFormation,
    normalizeFormationStance,
} from './formationCatalog.js';
import {
    FORMATION_SHATTERED_HP_RATIO,
    evaluateFormationCombatReadiness,
    readFormationApState,
    syncTerritoryArmyFromLiveFormations,
} from './formationApRules.js';
import {
    COMMAND_INTENT_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    MISSION_STATUSES,
    createWorldEntity,
    updateWorldEntityInIndexes,
} from '../totalWarSandboxSchema.js';

const ACTIVE_MISSION_SET = new Set([
    MISSION_STATUSES.QUEUED,
    MISSION_STATUSES.PREPARING,
    MISSION_STATUSES.RUNNING,
    MISSION_STATUSES.PAUSED,
]);
import { summarizeDiplomacy } from '../diplomacySystem.js';
import { getAdjacentTerritories } from '../mapUtils.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';

export {
    FORMATION_STANCES,
    VALID_FORMATION_STANCES,
    normalizeFormationStance,
    getFormationStance,
};

export const FORMATION_STANCE_MODIFIERS = Object.freeze({
    [FORMATION_STANCES.DEFEND]: Object.freeze({
        attackMult: 1.00,
        defenseMult: 1.12,
        attritionTakenMult: 0.85,
        pushSpeedMult: 0.95,
    }),
    [FORMATION_STANCES.COUNTERATTACK]: Object.freeze({
        attackMult: 1.10,
        defenseMult: 1.05,
        attritionTakenMult: 0.95,
        pushSpeedMult: 1.08,
    }),
    [FORMATION_STANCES.ATTACK]: Object.freeze({
        attackMult: 1.22,
        defenseMult: 0.88,
        attritionTakenMult: 1.12,
        pushSpeedMult: 1.20,
    }),
});

const MIN_SPLIT_LIVE_STRENGTH = 2000;
export const MAX_FORMATIONS_PER_FACTION_PER_TERRITORY = 8;

export function getFormationStanceModifiers(entityOrStance) {
    const stance = typeof entityOrStance === 'string'
        ? normalizeFormationStance(entityOrStance)
        : getFormationStance(entityOrStance);
    return FORMATION_STANCE_MODIFIERS[stance] || FORMATION_STANCE_MODIFIERS[FORMATION_STANCES.DEFEND];
}

/**
 * 计算编制人数倍率，支持合并突破 10K 上限后按温和收益曲线提供真实战力加成。
 */
export function getFormationStrengthScale(entity = {}) {
    if (!isFormationEntity(entity)) {
        return 1.0;
    }
    const profile = getFormationProfile(entity?.metadata?.formationBranch || entity?.type);
    const base = Math.max(500, profile.baseStrength || 5000);
    const rep = Math.max(200, Number(entity?.metadata?.representedCount) || base);
    const rawScale = rep / base;
    return rawScale <= 1 ? rawScale : Math.pow(rawScale, 0.88);
}

export function getFormationLiveStrength(entity = {}) {
    if (!entity || entity.state === ENTITY_STATES.DEAD) return 0;
    const profile = getFormationProfile(entity?.metadata?.formationBranch || entity?.type);
    const maxHp = Math.max(1, Number(entity.maxHp ?? profile.hp) || 1);
    const hp = Math.max(0, Number(entity.hp ?? maxHp) || 0);
    const hpRatio = Math.max(0, Math.min(1, hp / maxHp));
    const rep = Number(entity?.metadata?.representedCount) || profile.baseStrength;
    return Math.round(rep * hpRatio);
}

function nextFormationSequence(sandbox, prefix = 'split', factionId = '') {
    const byId = sandbox?.entities?.byId || {};
    let seq = Object.keys(byId).length + 1;
    const makeId = (n) => (factionId ? `formation_${prefix}_${n}_${factionId}` : `formation_${prefix}_${n}`);
    while (byId[makeId(seq)]) {
        seq += 1;
    }
    return seq;
}

function countTerritoryFactionFormations(sandbox, territoryId, factionId) {
    if (!sandbox?.entities?.byId || !territoryId || !factionId) return 0;
    const byTerritory = sandbox.entities.byTerritoryId;
    if (byTerritory && Object.keys(byTerritory).length > 0) {
        const ids = byTerritory[territoryId];
        if (!Array.isArray(ids) || ids.length === 0) return 0;
        let count = 0;
        for (let i = 0; i < ids.length; i += 1) {
            const e = sandbox.entities.byId[ids[i]];
            if (e && e.factionId === factionId && e.state !== ENTITY_STATES.DEAD && isFormationEntity(e)) {
                count += 1;
            }
        }
        return count;
    }
    return Object.values(sandbox.entities.byId).filter(
        (e) => e
            && e.territoryId === territoryId
            && e.factionId === factionId
            && e.state !== ENTITY_STATES.DEAD
            && isFormationEntity(e),
    ).length;
}

export function setFormationStance(state, factionId, { formationIds = [], formationId = null, stance = FORMATION_STANCES.DEFEND } = {}) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox?.entities?.byId) {
        return { ok: false, error: '沙盘实体系统尚未初始化。' };
    }
    const targetStance = normalizeFormationStance(stance);
    const ids = [...new Set([...(Array.isArray(formationIds) ? formationIds : []), formationId].filter(Boolean))];
    if (ids.length === 0) {
        return { ok: false, error: '未指定要调整姿态的兵团。' };
    }

    const updatedIds = [];
    ids.forEach((id) => {
        const entity = sandbox.entities.byId[id];
        if (!entity || entity.factionId !== factionId || !isFormationEntity(entity)) {
            return;
        }
        const nextEntity = {
            ...entity,
            metadata: {
                ...(entity.metadata || {}),
                stance: targetStance,
            },
        };
        sandbox.entities.byId[id] = nextEntity;
        updateWorldEntityInIndexes(sandbox.entities, entity, nextEntity);
        if (sandbox.render) {
            markPendingRenderEntityDelta(sandbox.render, id);
        }
        updatedIds.push(id);
    });

    if (updatedIds.length === 0) {
        return { ok: false, error: '没有可调整姿态的己方存活兵团。' };
    }

    return { ok: true, stance: targetStance, updatedIds };
}

export function splitFormation(state, factionId, { formationId, ratio = 0.5 } = {}) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox?.entities?.byId || !formationId) {
        return { ok: false, error: '未指定待拆分的兵团。' };
    }
    const source = sandbox.entities.byId[formationId];
    if (!source || source.factionId !== factionId || !isFormationEntity(source)) {
        return { ok: false, error: '目标兵团不存在或非己方控制。' };
    }
    if (source.state !== ENTITY_STATES.IDLE || source.missionId) {
        return { ok: false, error: '执行任务中的兵团无法就地拆分，请先待命。' };
    }
    const liveStrength = getFormationLiveStrength(source);
    if (liveStrength < MIN_SPLIT_LIVE_STRENGTH) {
        return { ok: false, error: `兵团当前兵力不足 ${MIN_SPLIT_LIVE_STRENGTH}，无法继续拆分。` };
    }

    const territoryFormationsCount = countTerritoryFactionFormations(sandbox, source.territoryId, factionId);
    if (territoryFormationsCount >= MAX_FORMATIONS_PER_FACTION_PER_TERRITORY) {
        return {
            ok: false,
            error: `同一地块驻扎兵团数量已达上限 (${MAX_FORMATIONS_PER_FACTION_PER_TERRITORY})，请先合并后再拆分。`,
        };
    }

    const clampedRatio = Math.max(0.25, Math.min(0.75, Number(ratio) || 0.5));
    const profile = getFormationProfile(source.metadata?.formationBranch || source.type);
    const oldRep = Math.max(2, Math.round(Number(source.metadata?.representedCount) || profile.baseStrength));
    const oldMaxHp = Math.max(2, Math.round(Number(source.maxHp) || profile.hp));
    const oldHp = Math.max(0, Math.min(oldMaxHp, Math.round(Number(source.hp ?? oldMaxHp))));
    if (oldHp < 2) {
        return { ok: false, error: '兵团当前剩余完整度过低，无法继续拆分。' };
    }

    // 严格按比例分配编制、上限与当前生命值，避免固定底数造成兵力虚增
    let childRep = Math.round(oldRep * clampedRatio);
    childRep = Math.max(1, Math.min(oldRep - 1, childRep));
    const remainRep = oldRep - childRep;

    let childMaxHp = Math.round(oldMaxHp * clampedRatio);
    childMaxHp = Math.max(1, Math.min(oldMaxHp - 1, childMaxHp));
    const remainMaxHp = oldMaxHp - childMaxHp;

    let childHp = Math.round(oldHp * (childRep / oldRep));
    childHp = Math.max(1, Math.min(childMaxHp, Math.min(oldHp - 1, childHp)));
    let remainHp = oldHp - childHp;
    if (remainHp > remainMaxHp) {
        const overflow = remainHp - remainMaxHp;
        remainHp = remainMaxHp;
        childHp = Math.min(childMaxHp, childHp + overflow);
    }

    const childShattered = (childHp / childMaxHp) < FORMATION_SHATTERED_HP_RATIO;
    const remainShattered = (remainHp / remainMaxHp) < FORMATION_SHATTERED_HP_RATIO;

    const apState = readFormationApState(source);
    const stance = getFormationStance(source);
    const seq = nextFormationSequence(sandbox, 'split', factionId);
    const childId = `formation_split_${seq}_${factionId}`;
    const territory = state.territories?.[source.territoryId];

    const updatedSource = {
        ...source,
        hp: remainHp,
        maxHp: remainMaxHp,
        metadata: {
            ...(source.metadata || {}),
            representedCount: remainRep,
            stance,
            shattered: remainShattered,
        },
    };

    const childEntity = createWorldEntity({
        id: childId,
        type: source.type,
        category: source.category,
        factionId,
        territoryId: source.territoryId,
        ...(source.tileId ? { tileId: source.tileId } : {}),
        ...(source.spatial ? { spatial: { ...source.spatial } } : {}),
        position: {
            longitude: source.position?.longitude ?? territory?.longitude ?? 0,
            latitude: source.position?.latitude ?? territory?.latitude ?? 0,
            localX: Math.min(0.84, Math.max(0.18, (source.position?.localX ?? 0.5) + 0.08)),
            localY: Math.min(0.84, Math.max(0.18, (source.position?.localY ?? 0.5) + 0.06)),
            altitude: 0,
        },
        state: ENTITY_STATES.IDLE,
        hp: childHp,
        maxHp: childMaxHp,
        createdAtMs: state.simulationTimeMs ?? 0,
        metadata: {
            ...(source.metadata || {}),
            isFormation: true,
            formationBranch: profile.id,
            formationName: buildFormationDisplayLabel(seq, profile, 'zh'),
            formationEnName: buildFormationDisplayLabel(seq, profile, 'en'),
            formationCode: `${seq}${profile.codePrefix}`,
            ap: apState.ap,
            maxAp: apState.maxAp,
            representedCount: childRep,
            role: profile.role,
            stance,
            shattered: childShattered,
            mergedCount: 1,
            splitFromId: source.id,
        },
    });

    updateWorldEntityInIndexes(sandbox.entities, source, updatedSource);
    updateWorldEntityInIndexes(sandbox.entities, null, childEntity);
    if (sandbox.render) {
        markPendingRenderEntityDelta(sandbox.render, source.id);
        markPendingRenderEntityDelta(sandbox.render, childId);
    }
    if (source.territoryId && !Object.isFrozen(state.territories?.[source.territoryId])) {
        syncTerritoryArmyFromLiveFormations(state, source.territoryId);
    }

    return {
        ok: true,
        primaryFormation: updatedSource,
        splitFormation: childEntity,
    };
}

export function mergeFormations(state, factionId, { formationIds = [] } = {}) {
    const sandbox = state?.totalWarSandbox;
    const uniqueIds = [...new Set((Array.isArray(formationIds) ? formationIds : []).filter(Boolean))];
    if (!sandbox?.entities?.byId || uniqueIds.length < 2) {
        return { ok: false, error: '至少选择 2 支同地块待命兵团才能合并。' };
    }

    const units = uniqueIds
        .map((id) => sandbox.entities.byId[id])
        .filter((e) => e && e.factionId === factionId && e.state !== ENTITY_STATES.DEAD && isFormationEntity(e));
    if (units.length < 2) {
        return { ok: false, error: '可用己方存活兵团不足 2 支。' };
    }

    const territoryId = units[0].territoryId;
    if (!territoryId || units.some((u) => u.territoryId !== territoryId)) {
        return { ok: false, error: '只有驻扎在同一领土内的兵团才能合并。' };
    }
    if (units.some((u) => u.state !== ENTITY_STATES.IDLE || u.missionId || getFormationLiveStrength(u) <= 0)) {
        return { ok: false, error: '执行任务中或已失能零兵力的兵团无法直接合并，请先等待待命。' };
    }
    const resolveDomain = (u) => (isAirFormation(u) ? 'air' : (isNavalFormation(u) ? 'naval' : 'ground'));
    const baseDomain = resolveDomain(units[0]);
    if (units.some((u) => resolveDomain(u) !== baseDomain)) {
        return { ok: false, error: '陆军、空军与海军编组属于不同作战域，不能跨军种合并。' };
    }

    // 选兵力/装甲权重最高的主力作为合并母体
    const sorted = [...units].sort((a, b) => getFormationLiveStrength(b) - getFormationLiveStrength(a));
    const primary = sorted[0];
    const secondaries = sorted.slice(1);
    const primaryProfile = getFormationProfile(primary.metadata?.formationBranch || primary.type);

    let totalRep = 0;
    let totalMaxHp = 0;
    let totalLive = 0;
    let minAp = Number.POSITIVE_INFINITY;

    sorted.forEach((u) => {
        const p = getFormationProfile(u.metadata?.formationBranch || u.type);
        const rep = Math.max(1, Math.round(Number(u.metadata?.representedCount) || p.baseStrength));
        const maxHp = Math.max(1, Math.round(Number(u.maxHp) || p.hp));
        const hp = Math.max(0, Math.min(maxHp, Math.round(Number(u.hp ?? maxHp))));
        totalRep += rep;
        totalMaxHp += maxHp;
        totalLive += rep * (hp / maxHp);
        minAp = Math.min(minAp, readFormationApState(u).ap);
    });

    // 由合并前实际存活兵力总和反推合并后 HP，保证混合不同血量/兵种编制的合并严格守恒
    const mergedHpRatio = totalRep > 0 ? Math.max(0, Math.min(1, totalLive / totalRep)) : 0;
    const mergedHp = Math.max(1, Math.min(totalMaxHp, Math.round(totalMaxHp * mergedHpRatio)));
    const mergedShattered = (mergedHp / totalMaxHp) < FORMATION_SHATTERED_HP_RATIO;

    const primaryAp = readFormationApState(primary);
    const stance = getFormationStance(primary);
    const mergedEntity = {
        ...primary,
        hp: mergedHp,
        maxHp: totalMaxHp,
        metadata: {
            ...(primary.metadata || {}),
            isFormation: true,
            formationBranch: primaryProfile.id,
            representedCount: totalRep, // 彻底放开 10K 上限！
            ap: Number.isFinite(minAp) ? minAp : primaryAp.ap,
            maxAp: primaryAp.maxAp,
            stance,
            shattered: mergedShattered,
            mergedCount: (Number(primary.metadata?.mergedCount) || 1) + secondaries.length,
        },
    };

    updateWorldEntityInIndexes(sandbox.entities, primary, mergedEntity);
    secondaries.forEach((sec) => {
        updateWorldEntityInIndexes(sandbox.entities, sec, null);
        if (sandbox.render) {
            markPendingRenderEntityDelta(sandbox.render, sec.id);
        }
    });
    if (sandbox.render) {
        markPendingRenderEntityDelta(sandbox.render, primary.id);
    }

    if (!Object.isFrozen(state.territories?.[territoryId])) {
        syncTerritoryArmyFromLiveFormations(state, territoryId);
    }

    return {
        ok: true,
        mergedFormation: mergedEntity,
        removedIds: secondaries.map((s) => s.id),
        totalRepresentedCount: totalRep,
    };
}

/**
 * 为开启“反攻 / 进攻”姿态的待命军团生成实时自动接敌指令（只针对已在交战中的敌对势力，绝不擅自宣战）。
 */
export function collectFormationStanceIntents(state, factionId) {
    if (state?.pixelSandboxEnabled) return [];
    const sandbox = state?.totalWarSandbox;
    const faction = state?.factions?.[factionId];
    if (!sandbox?.entities?.byId || !faction || faction.isDefeated) {
        return [];
    }
    if ((faction.actionPoints ?? 0) < 1) {
        return [];
    }

    const diplomacy = summarizeDiplomacy(state, factionId);
    const atWarSet = new Set(diplomacy?.atWarWith ?? []);
    if (atWarSet.size === 0) {
        return [];
    }

    const activeMissionList = Object.values(sandbox.missions?.byId || {}).filter(
        (m) => m && m.factionId === factionId && ACTIVE_MISSION_SET.has(m.status),
    );
    const activeOpsCount = Object.values(state.operations || {}).filter(
        (op) => op && op.factionId === factionId && (op.status === 'running' || op.status === 'queued'),
    ).length;
    const freeSlots = Math.max(0, (faction.commandQueueCap ?? 4) - activeMissionList.length - activeOpsCount);
    if (freeSlots <= 0) {
        return [];
    }

    const alreadyAssaultingTargets = new Set(
        activeMissionList.filter((m) => m.type === 'ASSAULT_TERRITORY').map((m) => m.targetTerritoryId),
    );
    const occByTerritory = sandbox.occupation?.byTerritoryId || {};
    const factionEntities = (sandbox.entities.byFactionId?.[factionId] || [])
        .map((id) => sandbox.entities.byId?.[id])
        .filter((e) => e && isFormationEntity(e));

    const intents = [];
    for (const entity of factionEntities) {
        if (intents.length >= freeSlots || intents.length >= (faction.actionPoints ?? 0)) {
            break;
        }
        if (isAirFormation(entity) || isNavalFormation(entity)) {
            continue;
        }
        const stance = getFormationStance(entity);
        if (stance === FORMATION_STANCES.DEFEND) {
            continue;
        }
        const readiness = evaluateFormationCombatReadiness(entity);
        if (!readiness.canAssault) {
            continue;
        }
        const minHpRatio = stance === FORMATION_STANCES.ATTACK ? 0.35 : 0.45;
        if (readiness.hpRatio < minHpRatio) {
            continue;
        }

        const homeTerritory = state.territories?.[entity.territoryId];
        if (!homeTerritory || homeTerritory.owner !== factionId) {
            continue;
        }

        const myStrength = getFormationLiveStrength(entity);
        const adjacentWarEnemies = getAdjacentTerritories(homeTerritory.id)
            .map((tid) => state.territories?.[tid])
            .filter((t) => t && t.owner && atWarSet.has(t.owner) && !alreadyAssaultingTargets.has(t.id))
            .map((target) => {
                const enemyStrength = (sandbox.entities.byTerritoryId?.[target.id] || [])
                    .map((id) => sandbox.entities.byId?.[id])
                    .filter((e) => (
                        e
                        && e.factionId !== factionId
                        && e.state !== ENTITY_STATES.DEAD
                        && !isAirFormation(e)
                        && !isNavalFormation(e)
                        && (e.category === ENTITY_CATEGORIES.UNIT || e.category === ENTITY_CATEGORIES.VEHICLE)
                    ))
                    .reduce((sum, e) => sum + getFormationLiveStrength(e), 0);
                return { target, enemyStrength };
            })
            .sort((a, b) => a.enemyStrength - b.enemyStrength || a.target.id.localeCompare(b.target.id));

        if (adjacentWarEnemies.length === 0) {
            continue;
        }

        const best = adjacentWarEnemies[0];
        if (stance === FORMATION_STANCES.COUNTERATTACK) {
            const homeOcc = occByTerritory[homeTerritory.id];
            const homePressuredByWarEnemy = Boolean(
                homeOcc?.contested
                && Object.entries(homeOcc.progressByFactionId || {}).some(([fid, prog]) => atWarSet.has(fid) && prog >= 0.05),
            );
            const enemyWeakEnough = best.enemyStrength < myStrength * 0.65;
            if (!homePressuredByWarEnemy && !enemyWeakEnough) {
                continue;
            }
        }

        alreadyAssaultingTargets.add(best.target.id);
        intents.push({
            type: COMMAND_INTENT_TYPES.ASSAULT,
            factionId,
            createdBy: `stance_${stance}`,
            sourceTerritories: [homeTerritory.id],
            targetTerritory: best.target.id,
            entityPolicy: { count: 1, assignment: 'explicit', entityIds: [entity.id] },
            priority: stance === FORMATION_STANCES.ATTACK ? 76 : 72,
            reason: stance === FORMATION_STANCES.ATTACK
                ? `${entity.metadata?.formationName || entity.id} 处于主动进攻姿态，自动突击 ${best.target.name || best.target.id}。`
                : `${entity.metadata?.formationName || entity.id} 执行反攻姿态，反击 ${best.target.name || best.target.id}。`,
        });
    }

    return intents;
}
