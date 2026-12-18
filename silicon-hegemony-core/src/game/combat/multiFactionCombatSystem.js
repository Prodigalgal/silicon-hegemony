/**
 * @file multiFactionCombatSystem.js
 * @description 多方同地协同/混战结算与滞留敌对兵力自动接敌/撤离系统：
 *              1. 同地块内存在 3+ 敌对势力（或 >=2 股敌对势力同地驻留）时，所有交战方在同一 tick 同步互相交火与减员，
 *                 彻底打破“一对一排队单挑”限制；
 *              2. 领土内若因占领/机动意外出现非交战外国滞留兵团，自动就近撤回友邻；若处于交战态则立即就地交火；
 *              3. 守军清零且仅剩单一胜出方时自动完成占领与全员战后撤离。
 */

import {
    areFactionsHostileInTerritory,
    buildAlliedLookup,
    buildAtWarLookup,
    buildTerritoryCombatBuckets,
    isAlliedPair,
    isAuthorizedStationedInTerritory,
    isBucketMultiFactionOrStranded,
    isLiveCombatant,
    NEUTRAL_FACTION_KEY,
} from './territoryCombat/territoryCombatBuckets.js';
import { appendFrontCombatEvent, findFriendlyEscapeTerritory } from './frontlineAttrition.js';
import {
    COMBAT_EVENT_TYPES,
    createOccupationState,
    ENTITY_STATES,
    indexMissions,
    indexWorldEntities,
    MISSION_STATUSES,
    OCCUPATION_STATUSES,
} from '../totalWarSandboxSchema.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { FORMATION_SHATTERED_HP_RATIO, syncTerritoryArmyFromLiveFormations } from '../formations/formationApRules.js';
import { moveAssignedEntitiesToTarget, releaseMissionEntities } from '../missions/missionMovement.js';
import { buildMissionBattleReport, mergeMissionBattleReport } from '../missions/missionBattleReport.js';
import {
    applyCappedDiplomaticTension,
    escalateHostilitiesToWar,
    hasTerritoryControlShare,
    isTerritoryPartitioned,
} from '../diplomacySystem.js';
import { commitCaptureBreakthrough, commitPeacefulNeutralPartition } from './frontlineTerritoryControl.js';
import { CAPTURE_MODES, COMBAT_PACING_SCALE } from './frontlineResolutionSystem.js';
import { reassignCapitalIfLost } from './frontlineEvacuation.js';
import {
    analyzeSiegeGeometry,
    buildBattleBreakdown,
    FRONTLINE_SECTOR_COUNT,
    getAttackerSpearheadWeight,
    getDefenderBranchWeight,
    resolveEnvironmentalModifiers,
    resolveInitialSectorProgress,
} from './frontlineSectors.js';
import { resolveCombatModifiers } from '../unifiedModifiers.js';
import { queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';
import { getFormationStanceModifiers } from '../formations/formationManagement.js';

export { hasCoLocatedHostileEntities, collectMultiFactionMutableIds } from './territoryCombat/territoryCombatBuckets.js';

/**
 * 若某块无敌对任务的异国待命兵团误留在他人领地：
 * - 若双方未宣战 -> 立刻安全护送撤回所属国最近领土；
 * - 若双方处于交战且对面无守军 -> 若是战争敌国则直接顺势收复/占领；若有守军则自动纳入同地交火！
 */
function evacuateNonHostileStrandedForces(state, tid, bucket, atWarMap, alliedMap, now) {
    const sandbox = state.totalWarSandbox;
    const ownerKey = bucket.ownerKey;
    const ownerAtWarSet = ownerKey !== NEUTRAL_FACTION_KEY ? (atWarMap.get(ownerKey) ?? new Set()) : new Set();
    const movedOrHandled = [];

    bucket.stationedForeignFactions.forEach((fKey) => {
        if (fKey === NEUTRAL_FACTION_KEY || fKey === ownerKey) return;
        // 分治共管势力与军事同盟远征部队拥有合法驻防权，绝不遣返！
        if (isAuthorizedStationedInTerritory(bucket.territory, ownerKey, fKey, alliedMap)) return;
        const fAtWarSet = atWarMap.get(fKey) ?? new Set();
        const isAtWarWithOwner = ownerKey === NEUTRAL_FACTION_KEY
            ? bucket.activeAssaultFactions.has(fKey)
            : (fAtWarSet.has(ownerKey) || ownerAtWarSet.has(fKey));
        if (isAtWarWithOwner || bucket.activeAssaultFactions.has(fKey)) {
            return; // 正在交战或进攻：走实时混战逻辑
        }

        const entry = bucket.byFaction.get(fKey);
        if (!entry) return;
        const escape = findFriendlyEscapeTerritory(state, tid, fKey);
        entry.entities.forEach((entity, idx) => {
            if (entity.territoryId !== tid) return;
            const cur = sandbox.entities.byId?.[entity.id];
            if (!cur || cur.state === ENTITY_STATES.DEAD) return;
            if (escape) {
                sandbox.entities.byId[cur.id] = {
                    ...cur,
                    territoryId: escape.id,
                    state: ENTITY_STATES.IDLE,
                    missionId: null,
                    position: {
                        longitude: escape.longitude ?? 0,
                        latitude: escape.latitude ?? 0,
                        localX: 0.36 + (idx % 3) * 0.14,
                        localY: 0.48,
                        altitude: 0,
                    },
                };
                movedOrHandled.push(escape.id);
            } else {
                sandbox.entities.byId[cur.id] = {
                    ...cur,
                    hp: 0,
                    state: ENTITY_STATES.DEAD,
                    missionId: null,
                    metadata: { ...(cur.metadata || {}), shattered: true, annihilatedReason: 'encircled', annihilatedAtMs: now },
                };
            }
            markPendingRenderEntityDelta(sandbox.render, cur.id);
        });
        bucket.byFaction.delete(fKey);
        bucket.stationedForeignFactions.delete(fKey);
    });

    if (movedOrHandled.length > 0) {
        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
        [tid, ...movedOrHandled].forEach((syncTid) => {
            if (!Object.isFrozen(state.territories?.[syncTid])) {
                syncTerritoryArmyFromLiveFormations(state, syncTid);
            }
        });
    }
}

function completeWinnerMissionsOnCapture(state, tid, territory, winnerFactionId, missions = [], captureRes = {}, now = 0) {
    const sandbox = state.totalWarSandbox;
    if (!sandbox || !Array.isArray(missions) || missions.length === 0) return;

    missions.forEach((m) => {
        moveAssignedEntitiesToTarget(sandbox, state.territories, m);
        const updated = {
            ...m,
            status: MISSION_STATUSES.COMPLETED,
            progress: 1,
        };
        mergeMissionBattleReport(updated, {
            captured: true,
            contested: false,
            collapsed: Boolean(captureRes.collapsed),
            occupationProgress: 1,
            controllerFactionId: winnerFactionId,
        }, now);
        updated.metadata.battleReport = buildMissionBattleReport(updated, now);
        sandbox.missions.byId[m.id] = updated;
        releaseMissionEntities(sandbox, updated);
        if (!Object.isFrozen(territory)) {
            syncTerritoryArmyFromLiveFormations(state, tid);
        }
        (m.sourceTerritoryIds || []).forEach((sid) => {
            if (!Object.isFrozen(state.territories?.[sid])) {
                syncTerritoryArmyFromLiveFormations(state, sid);
            }
        });
    });
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    sandbox.missions = indexMissions(Object.values(sandbox.missions.byId || {}));
}

export function resolveMultiFactionContestedTerritories(state, deltaMs = 1000, now = 0) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox?.entities?.byId) return { resolvedCount: 0 };

    const atWarMap = buildAtWarLookup(state);
    const alliedMap = buildAlliedLookup(state);
    const buckets = buildTerritoryCombatBuckets(state);
    const sec = Math.max(0.2, Math.min(3.5, (Number(deltaMs) || 1000) / 1000));
    let resolvedCount = 0;

    buckets.forEach((bucket, tid) => {
        if (!bucket.territory) return;

        // 1. 先清理非交战且非同盟的滞留异国部队（同盟协防军合法留驻）
        if (bucket.stationedForeignFactions.size > 0) {
            evacuateNonHostileStrandedForces(state, tid, bucket, atWarMap, alliedMap, now);
        }

        // 检查：如果只剩一个外部交战敌国直接驻扎在本领地内，且领主+盟友协防军均为 0，立即触发收复/占领
        const ownerKey = bucket.territory.owner || NEUTRAL_FACTION_KEY;
        const isDefenderSideKey = (fk) => (
            fk === ownerKey
            || (ownerKey !== NEUTRAL_FACTION_KEY && isAlliedPair(alliedMap, fk, ownerKey))
            || (isTerritoryPartitioned(bucket.territory) && hasTerritoryControlShare(bucket.territory, fk) && !bucket.activeAssaultFactions.has(fk))
        );
        const ownerEntities = [...bucket.byFaction.entries()]
            .filter(([fk]) => isDefenderSideKey(fk))
            .flatMap(([, entry]) => (entry?.entities || []).filter(isLiveCombatant));
        const remainingKeys = [...bucket.byFaction.keys()].filter(
            (k) => (bucket.byFaction.get(k)?.entities || []).some(isLiveCombatant),
        );
        const remainingWinner = remainingKeys[0];
        const remainingIsHostileWinner = Boolean(
            remainingKeys.length === 1
            && !isDefenderSideKey(remainingWinner)
            && remainingWinner !== NEUTRAL_FACTION_KEY
            && (
                bucket.activeAssaultFactions.has(remainingWinner)
                || (ownerKey === NEUTRAL_FACTION_KEY ? Boolean(state.campaignMap) : Boolean(atWarMap.get(remainingWinner)?.has(ownerKey) || atWarMap.get(ownerKey)?.has(remainingWinner)))
            ),
        );
        if (remainingIsHostileWinner && ownerEntities.length === 0) {
            const winnerFactionId = remainingWinner;
            const prevOwner = bucket.territory.owner ?? null;
            const winEntry = bucket.byFaction.get(winnerFactionId);
            const primaryMission = winEntry?.missions?.[0] || {
                id: `melee_cap_${tid}_${now}`,
                factionId: winnerFactionId,
                targetTerritoryId: tid,
                sourceTerritoryIds: [],
                metadata: {},
            };
            const prevOcc = sandbox.occupation?.byTerritoryId?.[tid] || createOccupationState({ territoryId: tid });
            if (!Object.isFrozen(bucket.territory)) {
                const captureRes = commitCaptureBreakthrough(state, bucket.territory, primaryMission, prevOcc, {
                    env: { sourceId: primaryMission.sourceTerritoryIds?.[0] || null },
                    collapsed: false,
                    captureMode: CAPTURE_MODES.DEFENDERS_WIPED,
                    collapseReason: '守军已清空，交战控制权移交',
                    defenders: [],
                    now,
                });
                if (prevOwner && prevOwner !== winnerFactionId) {
                    reassignCapitalIfLost(state, prevOwner);
                }
                completeWinnerMissionsOnCapture(
                    state,
                    tid,
                    bucket.territory,
                    winnerFactionId,
                    winEntry?.missions || [],
                    captureRes,
                    now,
                );
            }
            resolvedCount += 1;
            return;
        }

        if (!isBucketMultiFactionOrStranded(bucket, atWarMap, alliedMap)) {
            return;
        }

        // 2. 构建多方围殴 / 同盟协防 / 联军联合进攻态势：每个敌对组合同步结算输出与伤亡，同盟间互不开火且享联军协同加成！
        const siegeGeo = analyzeSiegeGeometry(state, sandbox, tid, null, null);
        const attackerKeysInBucket = remainingKeys.filter((fk) => !isDefenderSideKey(fk));
        const alliedDefendersCount = remainingKeys
            .filter((fk) => fk !== ownerKey && isDefenderSideKey(fk))
            .reduce((sum, fk) => sum + (bucket.byFaction.get(fk)?.entities || []).filter(isLiveCombatant).length, 0);

        const participants = remainingKeys.map((fKey) => {
            const entry = bucket.byFaction.get(fKey);
            const liveUnits = entry.entities.filter(isLiveCombatant);
            const isOwner = fKey === ownerKey;
            const isDefenderSide = isDefenderSideKey(fKey);
            const sourceIds = [...new Set((entry.missions || []).flatMap((m) => m.sourceTerritoryIds || []).filter(Boolean))];
            const sourceId = sourceIds[0] || null;
            const primaryMission = entry.missions?.[0] || null;
            const totalUnitsWeight = liveUnits.reduce((sum, u) => sum + Math.max(1, Number(u.hp ?? u.maxHp ?? 100)), 0);
            const militiaUnitsWeight = liveUnits.reduce((sum, u) => (
                sum + (u?.metadata?.formationBranch === 'garrison_brigade' || u?.type === 'militia' ? Math.max(1, Number(u.hp ?? u.maxHp ?? 100)) : 0)
            ), 0);
            const militiaShare = totalUnitsWeight > 0 ? militiaUnitsWeight / totalUnitsWeight : 0;
            const mod = resolveCombatModifiers(state, {
                attackerFactionId: isDefenderSide ? null : fKey,
                defenderFactionId: isDefenderSide ? fKey : null,
                sourceTerritoryId: sourceId,
                targetTerritoryId: tid,
                terrain: bucket.territory.terrain,
                attackerMilitiaShare: isDefenderSide ? 0 : militiaShare,
                defenderMilitiaShare: isDefenderSide ? militiaShare : 0,
            });
            const envMult = isDefenderSide ? mod.defenderMult : mod.attackerMult;
            // 同盟协同增幅：同盟协防军与领主并肩获 +12%；同盟联军联合围攻获 +16%；多向四面围攻共享包抄加成
            const hasAlliedJointPartner = !isDefenderSide && attackerKeysInBucket.some(
                (otherKey) => otherKey !== fKey && isAlliedPair(alliedMap, fKey, otherKey),
            );
            const alliedMult = isDefenderSide
                ? (alliedDefendersCount > 0 ? 1.12 : 1.0)
                : (hasAlliedJointPartner ? 1.16 : 1.0);
            const siegeEnvelopBonus = isDefenderSide
                ? 1.0
                : Math.min(2.2, 1 + Math.max(0, siegeGeo.totalSiegeAxes - 1) * 0.24 + (siegeGeo.isEncircled ? 0.28 : 0));

            const power = liveUnits.reduce((sum, u) => (
                sum + (isDefenderSide ? getDefenderBranchWeight(u) : getAttackerSpearheadWeight(u))
            ), 0) * envMult * alliedMult * siegeEnvelopBonus * (isDefenderSide ? 1.05 : 1.0);

            return {
                fKey,
                isOwner,
                isDefenderSide,
                hasAlliedJointPartner,
                sourceIds,
                units: liveUnits,
                missions: entry.missions,
                primaryMission,
                mod,
                power: Math.max(0.25, power),
            };
        }).filter((p) => p.units.length > 0);

        if (participants.length < 2) return;

        // 对每两个彼此敌对的在场方建图；先全量计算本 tick 各方承受总伤害（快照隔离），避免遍历顺序偏差！
        const incomingDamageByFaction = new Map(participants.map((p) => [p.fKey, 0]));
        const attackersByVictim = new Map(participants.map((p) => [p.fKey, []]));

        participants.forEach((shooter) => {
            const hostileTargets = participants.filter((other) => (
                other.fKey !== shooter.fKey
                && areFactionsHostileInTerritory(shooter.fKey, other.fKey, ownerKey, atWarMap, bucket.activeAssaultFactions, alliedMap)
            ));
            if (hostileTargets.length === 0) return;

            const totalTargetPower = hostileTargets.reduce((s, t) => s + t.power, 0);
            const rawOutgoing = (13 + shooter.power * 16) * COMBAT_PACING_SCALE * sec;
            hostileTargets.forEach((target) => {
                // 按敌对各方的战线接敌权重比例同时分摊火力（真正同时交火）；实力悬殊 (>=2.5x) 时产生歼灭压制倍增
                const shareFrac = hostileTargets.length === 1
                    ? 1
                    : Math.max(0.2, target.power / Math.max(0.1, totalTargetPower));
                const localDominance = shooter.power / Math.max(0.25, target.power);
                const overrunDmgMult = localDominance >= 2.5
                    ? Math.min(3.0, 1 + (localDominance - 2.0) * 0.50)
                    : 1.0;
                const dmg = rawOutgoing * shareFrac * overrunDmgMult;
                incomingDamageByFaction.set(target.fKey, (incomingDamageByFaction.get(target.fKey) || 0) + dmg);
                attackersByVictim.get(target.fKey).push(shooter.fKey);

                // 仅对主动攻击方与领主（或已敌对阵营）确保建立正式战争状态，同盟之间绝不触发宣战！
                if (
                    shooter.fKey !== NEUTRAL_FACTION_KEY
                    && target.fKey !== NEUTRAL_FACTION_KEY
                    && !isAlliedPair(alliedMap, shooter.fKey, target.fKey)
                    && state.factions?.[shooter.fKey]
                    && state.factions?.[target.fKey]
                ) {
                    const warRes = escalateHostilitiesToWar(state, shooter.fKey, target.fKey, {
                        nowMs: now,
                        targetTerritoryId: tid,
                        reason: 'multi_faction_melee',
                    });
                    if (warRes?.escalated) {
                        if (!atWarMap.has(shooter.fKey)) atWarMap.set(shooter.fKey, new Set());
                        if (!atWarMap.has(target.fKey)) atWarMap.set(target.fKey, new Set());
                        atWarMap.get(shooter.fKey).add(target.fKey);
                        atWarMap.get(target.fKey).add(shooter.fKey);
                    }
                }
            });
        });

        // 若多个非敌对势力同时竞速争夺同一中立地块，互相不开火、仅累计温和边境摩擦并记录态势
        if (ownerKey === NEUTRAL_FACTION_KEY) {
            const externalContenders = participants.filter((p) => p.fKey !== NEUTRAL_FACTION_KEY);
            for (let i = 0; i < externalContenders.length; i += 1) {
                for (let j = i + 1; j < externalContenders.length; j += 1) {
                    const fA = externalContenders[i].fKey;
                    const fB = externalContenders[j].fKey;
                    if (atWarMap.get(fA)?.has(fB) || atWarMap.get(fB)?.has(fA)) continue;
                    applyCappedDiplomaticTension(state, fA, fB, Math.max(1, Math.round(2.5 * sec)), {
                        maxTension: 75,
                        nowMs: now,
                        reason: 'neutral_border_scramble',
                    });
                    if (state?.realtime) {
                        const pairKey = fA < fB ? `${fA}:${fB}` : `${fB}:${fA}`;
                        const nameA = state.factions?.[fA]?.name ?? fA;
                        const nameB = state.factions?.[fB]?.name ?? fB;
                        const tName = bucket.territory?.name ?? tid;
                        queueWorldEvent(state, {
                            category: 'diplomacy',
                            severity: 'info',
                            factionIds: [fA, fB],
                            territoryIds: [tid],
                            dedupeKey: `neutral_scramble:${tid}:${pairKey}`,
                            watchPriority: 38,
                            title: `${tName} 非敌对竞速分治`,
                            summary: `${nameA} 与 ${nameB} 正同时向中立地块 ${tName} 推进（双方未宣战，推进会师后将按实控占比和平分治）。`,
                        });
                    }
                }
            }
        }

        // 3. 同步结算各方全部参战编制的真实减员、溃退与全歼
        const destroyedIds = [];
        const routedIds = [];
        const touchedTerritories = new Set([tid]);

        participants.forEach((side) => {
            const totalIncoming = incomingDamageByFaction.get(side.fKey) || 0;
            if (totalIncoming <= 0) return;

            const unitWeights = side.units.map((u) => {
                const stMod = getFormationStanceModifiers(u);
                const modAttr = side.isDefenderSide ? side.mod.attritionToDefenderMult : side.mod.attritionToAttackerMult;
                return Math.max(0.35, stMod.attritionTakenMult * modAttr);
            });
            const weightSum = Math.max(0.1, unitWeights.reduce((s, w) => s + w, 0));
            const escape = side.fKey !== NEUTRAL_FACTION_KEY ? findFriendlyEscapeTerritory(state, tid, side.fKey) : null;

            side.units.forEach((u, idx) => {
                const cur = sandbox.entities.byId?.[u.id];
                if (!cur || cur.state === ENTITY_STATES.DEAD) return;
                const dmg = Math.max(1, Math.round(totalIncoming * (unitWeights[idx] / weightSum)));
                const maxHp = Math.max(1, Number(cur.maxHp) || 600);
                const curHp = Math.max(0, Number(cur.hp ?? maxHp));
                const nextHp = Math.max(0, curHp - dmg);
                const nextRatio = nextHp / maxHp;

                if (nextHp <= 0 || (!escape && nextRatio <= 0.10)) {
                    sandbox.entities.byId[cur.id] = {
                        ...cur,
                        hp: 0,
                        state: ENTITY_STATES.DEAD,
                        missionId: null,
                        metadata: {
                            ...(cur.metadata || {}),
                            shattered: true,
                            annihilatedReason: escape ? 'overrun' : 'encircled',
                            annihilatedAtMs: now,
                        },
                    };
                    destroyedIds.push(cur.id);
                    appendFrontCombatEvent(sandbox, {
                        type: COMBAT_EVENT_TYPES.FORMATION_ANNIHILATED,
                        missionId: side.primaryMission?.id ?? null,
                        factionId: attackersByVictim.get(side.fKey)?.[0] ?? null,
                        victimFactionId: cur.factionId ?? null,
                        territoryId: tid,
                        targetEntityId: cur.id,
                        reason: escape ? 'overrun' : 'encircled',
                        at: Date.now(),
                        occurredAtMs: now,
                        message: `${cur.metadata?.formationName || cur.id} 在 ${bucket.territory.name || tid} 多方混战中覆灭！`,
                    });
                } else if (escape && nextRatio <= 0.16) {
                    const pursuitHp = Math.round(nextHp * 0.78);
                    sandbox.entities.byId[cur.id] = {
                        ...cur,
                        territoryId: escape.id,
                        hp: pursuitHp,
                        state: ENTITY_STATES.IDLE,
                        missionId: null,
                        position: {
                            longitude: escape.longitude ?? 0,
                            latitude: escape.latitude ?? 0,
                            localX: 0.36 + (idx % 3) * 0.14,
                            localY: 0.48,
                            altitude: 0,
                        },
                        metadata: {
                            ...(cur.metadata || {}),
                            ap: 0,
                            shattered: (pursuitHp / maxHp) < FORMATION_SHATTERED_HP_RATIO,
                            routedFromTerritoryId: tid,
                            routedAtMs: now,
                        },
                    };
                    routedIds.push(cur.id);
                    touchedTerritories.add(escape.id);
                    appendFrontCombatEvent(sandbox, {
                        type: COMBAT_EVENT_TYPES.FORMATION_ROUTED,
                        missionId: side.primaryMission?.id ?? null,
                        factionId: cur.factionId,
                        territoryId: tid,
                        escapeTerritoryId: escape.id,
                        targetEntityId: cur.id,
                        at: Date.now(),
                        occurredAtMs: now,
                        message: `${cur.metadata?.formationName || cur.id} 在 ${bucket.territory.name || tid} 混战中溃退至 ${escape.name || escape.id}。`,
                    });
                } else {
                    sandbox.entities.byId[cur.id] = {
                        ...cur,
                        hp: nextHp,
                        metadata: {
                            ...(cur.metadata || {}),
                            shattered: nextRatio < FORMATION_SHATTERED_HP_RATIO,
                        },
                    };
                }
                markPendingRenderEntityDelta(sandbox.render, cur.id);
            });
        });

        // 4. 更新多方围殴 / 同盟联合进攻占领进度、面积守恒与有机 5 扇区战线；
        //    若该领土已是和平分治态且在场各方均未互相宣战、也无外部主动进攻，严格冻结现状不继续扩张也不改为 contested！
        const anyActiveHostilePairInBucket = participants.some((a, i) => (
            participants.slice(i + 1).some((b) => areFactionsHostileInTerritory(a.fKey, b.fKey, ownerKey, atWarMap, bucket.activeAssaultFactions, alliedMap))
        ));
        if (isTerritoryPartitioned(bucket.territory) && !anyActiveHostilePairInBucket && bucket.activeAssaultFactions.size === 0) {
            return;
        }
        //    守方集团（领主 + 盟友协防军）被清空后：单一胜出方或同联盟联军立即胜利夺占；不同敌对阵营则继续省内火并瓜分！
        const prevOcc = sandbox.occupation?.byTerritoryId?.[tid] || createOccupationState({
            territoryId: tid,
            controllerFactionId: bucket.territory.owner ?? null,
            status: bucket.territory.owner ? OCCUPATION_STATUSES.CONTESTED : OCCUPATION_STATUSES.NEUTRAL,
            contested: true,
            progressByFactionId: bucket.territory.owner ? { [bucket.territory.owner]: 1 } : {},
        });
        const defenderTeamAliveAfter = participants
            .filter((p) => p.isDefenderSide)
            .some((p) => p.units.some((u) => {
                const cur = sandbox.entities.byId?.[u.id];
                return cur && cur.state !== ENTITY_STATES.DEAD;
            }));

        const nextProgressMap = { ...(prevOcc.progressByFactionId || {}) };
        const nextFrontSectorsMap = { ...(prevOcc.frontSectorsByFactionId || {}) };
        const survivingContenders = [];

        participants.forEach((p) => {
            const aliveAfter = p.units.some((u) => {
                const cur = sandbox.entities.byId?.[u.id];
                return Boolean(cur && cur.state !== ENTITY_STATES.DEAD && (cur.territoryId === tid || p.missions.length > 0));
            });
            if (!aliveAfter) {
                if (!p.isDefenderSide) {
                    delete nextProgressMap[p.fKey];
                    delete nextFrontSectorsMap[p.fKey];
                }
                return;
            }
            if (!p.isDefenderSide) {
                survivingContenders.push(p);
                const hostileSum = participants
                    .filter((other) => (
                        other.fKey !== p.fKey
                        && areFactionsHostileInTerritory(p.fKey, other.fKey, ownerKey, atWarMap, bucket.activeAssaultFactions, alliedMap)
                        && other.units.some((u) => {
                            const cur = sandbox.entities.byId?.[u.id];
                            return cur && cur.state !== ENTITY_STATES.DEAD;
                        })
                    ))
                    .reduce((s, o) => s + o.power, 0);
                const hasHostileEnemy = defenderTeamAliveAfter || hostileSum > 0;
                const scorchSlow = Number(bucket.territory.scorchedUntilMs) > now ? 0.70 : 1.0;
                const ratioVsHostiles = hasHostileEnemy ? (p.power / Math.max(0.35, hostileSum)) : 99;
                const overwhelmingMult = ratioVsHostiles >= 3.5 ? Math.min(4.2, 1.8 + (ratioVsHostiles - 3.5) * 0.5) : 1.0;
                // 零抵抗/真空推进无需按 10x 绞肉节律龟速爬行，按正常机动穿插速度推进 (~6~10秒拿空省)；
                // 真正存在敌对交火时则保留 10x 拟真战线拉锯与悬殊碾压破局曲线！
                const gain = hasHostileEnemy
                    ? Math.max(0.014, Math.min(0.14, ratioVsHostiles * 0.058 * sec)) * COMBAT_PACING_SCALE * overwhelmingMult * scorchSlow
                    : Math.max(0.065, Math.min(0.19, (0.075 + p.power * 0.032) * sec)) * scorchSlow;

                // 统一战线约束：若进攻方出发省内仍存在目标省所属势力 (ownerKey) 推进的突出部，先推回出发省内突出部，不并行打开第二条对冲战线
                let reclaimedInSource = false;
                if (ownerKey && ownerKey !== NEUTRAL_FACTION_KEY && ownerKey !== p.fKey && Array.isArray(p.missions)) {
                    for (const m of p.missions) {
                        for (const sId of (m.sourceTerritoryIds || [])) {
                            if (state.territories?.[sId]?.owner !== p.fKey) continue;
                            const srcOcc = sandbox.occupation?.byTerritoryId?.[sId];
                            if (!srcOcc || !srcOcc.contested || srcOcc.controllerFactionId !== p.fKey) continue;
                            const enemySalient = Number(srcOcc.progressByFactionId?.[ownerKey]) || 0;
                            if (enemySalient < 0.005) continue;
                            const recSrc = srcOcc?.frontSourceByFactionId?.[ownerKey] ?? null;
                            if (recSrc && recSrc !== tid) continue;
                            const nextSrcProg = { ...(srcOcc.progressByFactionId || {}) };
                            const nextSrcSec = { ...(srcOcc.frontSectorsByFactionId || {}) };
                            const nextSrcFrom = { ...(srcOcc.frontSourceByFactionId || {}) };
                            const remain = Number(Math.max(0, enemySalient - gain).toFixed(4));
                            if (remain >= 0.005) {
                                nextSrcProg[ownerKey] = remain;
                                if (Array.isArray(nextSrcSec[ownerKey]) && nextSrcSec[ownerKey].length > 0) {
                                    const scale = remain / Math.max(0.02, enemySalient);
                                    nextSrcSec[ownerKey] = nextSrcSec[ownerKey].map((sv) => Number(Math.max(0.018, sv * scale).toFixed(4)));
                                }
                                sandbox.occupation.byTerritoryId[sId] = createOccupationState({
                                    ...srcOcc,
                                    contested: true,
                                    status: OCCUPATION_STATUSES.CONTESTED,
                                    progressByFactionId: nextSrcProg,
                                    frontSectorsByFactionId: nextSrcSec,
                                    frontTrend: 'pushed_back',
                                    updatedAtMs: now,
                                });
                            } else {
                                delete nextSrcProg[ownerKey];
                                delete nextSrcSec[ownerKey];
                                delete nextSrcFrom[ownerKey];
                                const otherEnemy = Object.entries(nextSrcProg).some(([fid, val]) => fid !== p.fKey && val >= 0.005);
                                if (!otherEnemy) nextSrcProg[p.fKey] = 1;
                                sandbox.occupation.byTerritoryId[sId] = createOccupationState({
                                    ...srcOcc,
                                    contested: otherEnemy,
                                    status: otherEnemy ? OCCUPATION_STATUSES.CONTESTED : OCCUPATION_STATUSES.CONTROLLED,
                                    progressByFactionId: nextSrcProg,
                                    frontSectorsByFactionId: nextSrcSec,
                                    frontSourceByFactionId: nextSrcFrom,
                                    frontMomentum: 0,
                                    frontTrend: otherEnemy ? 'holding' : null,
                                    updatedAtMs: now,
                                });
                            }
                            delete nextProgressMap[p.fKey];
                            reclaimedInSource = true;
                            break;
                        }
                        if (reclaimedInSource) break;
                    }
                }
                if (reclaimedInSource) {
                    return;
                }

                const cap = hasHostileEnemy ? 0.96 : 1.0;
                const nextProg = Math.min(cap, Number(((nextProgressMap[p.fKey] ?? 0.04) + gain).toFixed(4)));
                nextProgressMap[p.fKey] = nextProg;
            }
        });

        // 领土面积守恒校准：多方围殴同一省时，所有攻方推进度总和守恒在 <= 0.96（守军存活）或按战力瓜分全境（敌对攻方内战）
        const activeContenderKeys = survivingContenders
            .filter((p) => (nextProgressMap[p.fKey] ?? 0) > 0)
            .map((p) => p.fKey);
        let anyHostilePairSurviving = false;
        let allSurvivingAreAllied = survivingContenders.length >= 2;
        for (let i = 0; i < survivingContenders.length; i += 1) {
            for (let j = i + 1; j < survivingContenders.length; j += 1) {
                const fA = survivingContenders[i].fKey;
                const fB = survivingContenders[j].fKey;
                if (atWarMap.get(fA)?.has(fB) || atWarMap.get(fB)?.has(fA)) {
                    anyHostilePairSurviving = true;
                }
                if (!isAlliedPair(alliedMap, fA, fB)) {
                    allSurvivingAreAllied = false;
                }
            }
        }
        const isNeutralTerritory = ownerKey === NEUTRAL_FACTION_KEY;
        const isPeacefulNeutralPartitionCandidate = (
            isNeutralTerritory
            && !defenderTeamAliveAfter
            && survivingContenders.length >= 2
            && !anyHostilePairSurviving
        );
        if (activeContenderKeys.length >= 2 && !isPeacefulNeutralPartitionCandidate) {
            const totalContenderProg = activeContenderKeys.reduce((s, fk) => s + (nextProgressMap[fk] ?? 0), 0);
            const maxAllowedTotal = defenderTeamAliveAfter ? 0.96 : 1.0;
            if (totalContenderProg > maxAllowedTotal) {
                const scaleDown = maxAllowedTotal / totalContenderProg;
                activeContenderKeys.forEach((fk) => {
                    nextProgressMap[fk] = Number(Math.max(0.025, (nextProgressMap[fk] ?? 0.04) * scaleDown).toFixed(4));
                });
            }
        }

        // 为每个围殴/联军攻方生成或按比例同步 5 扇区不规则前沿，保证 3D 战线自然有机
        survivingContenders.forEach((p) => {
            const prog = nextProgressMap[p.fKey];
            if (!Number.isFinite(prog) || prog <= 0) return;
            const prevSec = resolveInitialSectorProgress(prevOcc, p.fKey, prog, `${tid}:${p.fKey}`);
            const prevMean = prevSec.reduce((s, v) => s + v, 0) / FRONTLINE_SECTOR_COUNT;
            const ratioScale = prevMean > 0.01 ? (prog / prevMean) : 1;
            nextFrontSectorsMap[p.fKey] = prevSec.map((sv) => Number(Math.max(0.02, Math.min(0.96, sv * ratioScale)).toFixed(4)));
        });

        // 守方防线总崩溃判定：被多方围殴或四面合围，当防线韧性耗竭且攻方总侵蚀 >= 0.65，守方防线整体溃败！
        const totalDefenderIncoming = participants
            .filter((p) => p.isDefenderSide)
            .reduce((sum, p) => sum + (incomingDamageByFaction.get(p.fKey) || 0), 0);
        const totalAttackerProg = survivingContenders.reduce((sum, p) => sum + (nextProgressMap[p.fKey] ?? 0), 0);
        const cohesionDrainStep = Math.min(0.14, (totalDefenderIncoming / 1600) * siegeGeo.encirclementCohesionMult);
        const nextCohesion = Math.max(0.04, Number(((prevOcc.cohesion ?? 1) - cohesionDrainStep).toFixed(4)));
        const defenderCollapsedBySiege = defenderTeamAliveAfter
            && survivingContenders.length >= 1
            && !anyHostilePairSurviving
            && nextCohesion <= 0.16
            && totalAttackerProg >= 0.72;

        let winner = null;
        let isAlliedJointWin = false;
        let shouldCommitPeacefulPartition = false;
        let partitionShares = null;

        if ((!defenderTeamAliveAfter || defenderCollapsedBySiege) && survivingContenders.length === 1 && survivingContenders[0].fKey !== NEUTRAL_FACTION_KEY) {
            winner = survivingContenders[0];
        } else if (isPeacefulNeutralPartitionCandidate) {
            // 非敌对多方争夺同一中立地块且未互相宣战：各方继续向剩余空白推进，一旦会师占满全境 (总和 >= 0.995)，
            // 按各方实际推进占比“你占多少我占多少”永久和平分治，绝不驱逐另一方！
            const rawSum = survivingContenders.reduce((sum, p) => sum + Math.max(0.02, nextProgressMap[p.fKey] ?? 0.02), 0);
            if (rawSum >= 0.995) {
                shouldCommitPeacefulPartition = true;
                partitionShares = {};
                survivingContenders.forEach((p) => {
                    const share = Math.max(0.02, nextProgressMap[p.fKey] ?? 0.02) / rawSum;
                    partitionShares[p.fKey] = Number(share.toFixed(4));
                    const prevSec = nextFrontSectorsMap[p.fKey];
                    if (Array.isArray(prevSec) && prevSec.length > 0) {
                        const mean = prevSec.reduce((a, b) => a + b, 0) / prevSec.length;
                        const sc = mean > 0.01 ? share / mean : 1;
                        nextFrontSectorsMap[p.fKey] = prevSec.map((sv) => Number(Math.max(0.02, Math.min(0.96, sv * sc)).toFixed(4)));
                    }
                });
            }
        } else if ((!defenderTeamAliveAfter || defenderCollapsedBySiege) && survivingContenders.length >= 2 && allSurvivingAreAllied) {
            // 同联盟联军联合击溃敌方领土守军：按战功与推进份额推举主攻盟友夺占，其余盟友和平完结任务并共同驻防！
            const rankedAllies = [...survivingContenders]
                .filter((p) => p.fKey !== NEUTRAL_FACTION_KEY)
                .sort((a, b) => (
                    (nextProgressMap[b.fKey] ?? 0) - (nextProgressMap[a.fKey] ?? 0)
                    || b.power - a.power
                    || String(a.fKey).localeCompare(String(b.fKey))
                ));
            winner = rankedAllies[0] || null;
            isAlliedJointWin = Boolean(winner);
        } else if (!defenderTeamAliveAfter && survivingContenders.length >= 2 && !anyHostilePairSurviving) {
            const ranked = [...survivingContenders]
                .filter((p) => p.fKey !== NEUTRAL_FACTION_KEY)
                .sort((a, b) => (
                    (nextProgressMap[b.fKey] ?? 0) - (nextProgressMap[a.fKey] ?? 0)
                    || b.power - a.power
                    || String(a.fKey).localeCompare(String(b.fKey))
                ));
            if (ranked[0] && (nextProgressMap[ranked[0].fKey] ?? 0) >= 0.90) {
                winner = ranked[0];
            }
        }

        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));

        const nextFrontSources = { ...(prevOcc.frontSourceByFactionId || {}) };
        const nextFrontSourcesList = { ...(prevOcc.frontSourcesByFactionId || {}) };
        survivingContenders.forEach((p) => {
            const mergedSrcs = [
                ...(Array.isArray(prevOcc.frontSourcesByFactionId?.[p.fKey]) ? prevOcc.frontSourcesByFactionId[p.fKey] : []),
                ...(Array.isArray(p.sourceIds) ? p.sourceIds : []),
            ].filter(Boolean);
            if (mergedSrcs.length > 0) {
                const uniqueSrcs = [...new Set(mergedSrcs)];
                nextFrontSources[p.fKey] = uniqueSrcs[0];
                nextFrontSourcesList[p.fKey] = uniqueSrcs;
            }
        });

        if (shouldCommitPeacefulPartition && partitionShares) {
            commitPeacefulNeutralPartition(state, bucket.territory, survivingContenders, partitionShares, prevOcc, {
                frontSourceByFactionId: nextFrontSources,
                frontSourcesByFactionId: nextFrontSourcesList,
                frontSectorsByFactionId: nextFrontSectorsMap,
                now,
            });
        } else if (winner) {
            const prevOwner = bucket.territory.owner ?? null;
            const winMission = winner.primaryMission || {
                id: `melee_win_${tid}_${now}`,
                factionId: winner.fKey,
                targetTerritoryId: tid,
                sourceTerritoryIds: winner.sourceIds || [],
                metadata: {},
            };
            const remainingDefenders = defenderCollapsedBySiege
                ? participants.filter((p) => p.isDefenderSide).flatMap((p) => p.units)
                : [];
            const captureRes = commitCaptureBreakthrough(state, bucket.territory, winMission, prevOcc, {
                env: resolveEnvironmentalModifiers(state, winMission, bucket.territory, winner.units),
                collapsed: true,
                captureMode: defenderCollapsedBySiege ? CAPTURE_MODES.COHESION_COLLAPSE : CAPTURE_MODES.DEFENDERS_WIPED,
                collapseReason: isAlliedJointWin
                    ? '同盟联军协同合围击溃守军，联合夺占战区'
                    : (anyHostilePairSurviving ? '多方会战清场胜出并夺占目标' : '多向围攻压垮守军并夺占目标'),
                defenders: remainingDefenders,
                now,
            });
            if (prevOwner && prevOwner !== winner.fKey) {
                reassignCapitalIfLost(state, prevOwner);
            }
            completeWinnerMissionsOnCapture(
                state,
                tid,
                bucket.territory,
                winner.fKey,
                winner.missions,
                captureRes,
                now,
            );
        } else if (survivingContenders.length === 0 && defenderTeamAliveAfter) {
            // 全部进攻方均已被击溃/全歼：守军彻底收复失地并清除敌方残余突出部，阵线回归原本边界！
            if (isTerritoryPartitioned(bucket.territory) && !Object.isFrozen(bucket.territory)) {
                bucket.territory.partitionByFactionId = null;
            }
            sandbox.occupation.byTerritoryId[tid] = createOccupationState({
                territoryId: tid,
                controllerFactionId: bucket.territory.owner ?? null,
                status: bucket.territory.owner ? OCCUPATION_STATUSES.CONTROLLED : OCCUPATION_STATUSES.NEUTRAL,
                contested: false,
                progressByFactionId: bucket.territory.owner ? { [bucket.territory.owner]: 1 } : {},
                cohesion: Math.min(1, Number(((prevOcc.cohesion ?? 0.8) + 0.12).toFixed(4))),
                frontMomentum: 0,
                frontTrend: null,
                updatedAtMs: now,
            });
        } else {
            const leadAttacker = [...survivingContenders].sort((a, b) => (b.power || 0) - (a.power || 0))[0] || null;
            const totalAtkPow = survivingContenders.reduce((s, p) => s + (p.power || 0), 0);
            const defSides = participants.filter((p) => p.isDefenderSide);
            const totalDefPow = defSides.reduce((s, p) => s + (p.power || 0), 0);
            sandbox.occupation.byTerritoryId[tid] = createOccupationState({
                ...prevOcc,
                controllerFactionId: bucket.territory.owner ?? null,
                status: OCCUPATION_STATUSES.CONTESTED,
                contested: true,
                progressByFactionId: nextProgressMap,
                cohesion: nextCohesion,
                frontSourceByFactionId: nextFrontSources,
                frontSourcesByFactionId: nextFrontSourcesList,
                frontSectorsByFactionId: nextFrontSectorsMap,
                encirclementSummary: {
                    totalAxes: siegeGeo.totalSiegeAxes,
                    attackerCount: survivingContenders.length,
                    isEncircled: siegeGeo.isEncircled,
                    isAlliedJoint: allSurvivingAreAllied,
                    alliedDefendersCount,
                },
                battleBreakdown: buildBattleBreakdown({
                    attackerFactionId: leadAttacker?.fKey ?? null,
                    defenderFactionId: bucket.territory.owner ?? null,
                    attackerPower: totalAtkPow,
                    defenderPower: totalDefPow,
                    powerRatio: totalDefPow > 0.01 ? (totalAtkPow / totalDefPow) : 99,
                    pushRatePerSec: 0,
                    targetTerritory: bucket.territory,
                    siege: siegeGeo,
                    attackers: survivingContenders.flatMap((p) => p.units || []),
                    defenders: defSides.flatMap((p) => p.units || []),
                    isMultiFaction: true,
                }),
                frontTrend: anyHostilePairSurviving ? 'stalemate' : 'advancing',
                updatedAtMs: now,
            });
        }

        touchedTerritories.forEach((syncTid) => {
            if (!Object.isFrozen(state.territories?.[syncTid])) {
                syncTerritoryArmyFromLiveFormations(state, syncTid);
            }
        });
        resolvedCount += 1;
    });

    return { resolvedCount };
}
