import { ENTITY_STATES, OCCUPATION_STATUSES, createOccupationState } from '../totalWarSandboxSchema.js';
import {
    FRONTLINE_SECTOR_COUNT,
    analyzeSiegeGeometry,
    assignEntitiesToFrontSectors,
    buildBattleBreakdown,
    clamp01,
    collectAllFrontAttackers,
    getAttackerSpearheadWeight,
    getDefenderBranchWeight,
    hashSeedUnit,
    resolveEnvironmentalModifiers,
    resolveInitialSectorProgress,
} from './frontlineSectors.js';
import { applyDivisionScaleAttrition } from './frontlineAttrition.js';
import { commitCaptureBreakthrough } from './frontlineTerritoryControl.js';
import { FORMATION_BRANCHES, FORMATION_STANCES, getFormationStance } from '../formations/formationCatalog.js';
import { getFormationStanceModifiers } from '../formations/formationManagement.js';
import { syncTerritoryArmyFromLiveFormations } from '../formations/formationApRules.js';
import {
    FIELD_SUPPLY_COMBAT_STEP_DRAIN_PER_SEC,
    drainTerritoryFieldSupply,
} from '../supplyLineRules.js';

export { findFriendlyEscapeTerritory } from './frontlineAttrition.js';
export { FRONTLINE_SECTOR_COUNT } from './frontlineSectors.js';
export {
    advanceDefenderFrontlineRollback,
    commitPeacefulNeutralPartition,
    consolidatePeacetimeOccupationTick,
    hasActiveAssaultOnTerritory,
    hasPendingDefenderRollback,
    settleIdleOccupationIfUnengaged,
} from './frontlineTerritoryControl.js';

export const COMBAT_PACING_SCALE = 0.10;

export const CAPTURE_MODES = Object.freeze({
    DEFENDERS_WIPED: 'defenders_wiped',
    COHESION_COLLAPSE: 'cohesion_collapse',
    DECISIVE_OVERRUN: 'decisive_overrun',
    BLITZ_CAPITULATION: 'blitz_capitulation',
});

export const ANNIHILATION_REASONS = Object.freeze({
    ENCIRCLED: 'encircled',
    OVERRUN: 'overrun',
    SUPPLY_COLLAPSE: 'supply_collapse',
    PURSUIT_WIPED: 'pursuit_wiped',
    SUICIDE_ASSAULT: 'suicide_assault',
});

export function resolveFrontlineBattleStep(state, mission, {
    attackers = [],
    defenders = [],
    combatReport = null,
    deltaMs = 500,
    now = 0,
    readiness = { ammo: 1, fuel: 1 },
} = {}) {
    const sandbox = state?.totalWarSandbox;
    const targetTerritory = state?.territories?.[mission.targetTerritoryId];
    if (!sandbox || !targetTerritory) {
        return { captured: false, collapsed: false };
    }

    const prevOcc = sandbox.occupation?.byTerritoryId?.[targetTerritory.id] || createOccupationState({
        territoryId: targetTerritory.id,
        controllerFactionId: targetTerritory.owner ?? null,
        status: targetTerritory.owner ? OCCUPATION_STATUSES.CONTROLLED : OCCUPATION_STATUSES.NEUTRAL,
        progressByFactionId: targetTerritory.owner ? { [targetTerritory.owner]: 1 } : {},
    });

    const liveAttackers = attackers.filter((e) => e && e.state !== ENTITY_STATES.DEAD);
    if (liveAttackers.length === 0) {
        return { captured: false, collapsed: false, occupation: prevOcc };
    }

    const liveDefendersPre = defenders.filter((e) => e && e.state !== ENTITY_STATES.DEAD);
    const env = resolveEnvironmentalModifiers(state, mission, targetTerritory, liveAttackers, liveDefendersPre);
    const siege = analyzeSiegeGeometry(state, sandbox, targetTerritory.id, mission.factionId, env.sourceId);
    const axisCount = siege.totalSiegeAxes;
    const envelopmentMult = siege.envelopmentMult * siege.alliedCoopMult;
    const alliedDefendersCount = liveDefendersPre.filter((d) => d.factionId && d.factionId !== targetTerritory.owner).length;
    const alliedDefenseSynergyMult = alliedDefendersCount > 0 ? 1.12 : 1.0;

    const ammoMod = typeof readiness?.ammo === 'number'
        ? readiness.ammo
        : (Number.isFinite(Number(readiness?.ammo?.damageModifier)) ? Number(readiness.ammo.damageModifier) : 1);
    const fuelMod = typeof readiness?.fuel === 'number'
        ? readiness.fuel
        : (Number.isFinite(Number(readiness?.fuel?.damageModifier)) ? Number(readiness.fuel.damageModifier) : 1);
    const readinessMult = Math.max(0.35, Math.min(1.05, ammoMod * 0.6 + fuelMod * 0.4));
    const attackerPower = liveAttackers.reduce((s, e) => s + getAttackerSpearheadWeight(e), 0) * readinessMult * env.attackerEnvMult * envelopmentMult;
    const defenderPowerRaw = liveDefendersPre.reduce((s, e) => s + getDefenderBranchWeight(e), 0) * alliedDefenseSynergyMult;

    const attrition = applyDivisionScaleAttrition(
        state,
        sandbox,
        targetTerritory,
        mission,
        liveAttackers,
        liveDefendersPre,
        attackerPower,
        defenderPowerRaw,
        deltaMs,
        env,
        axisCount,
        now,
    );

    const liveDefenders = liveDefendersPre
        .map((d) => sandbox.entities.byId?.[d.id] || d)
        .filter((d) => d && d.state !== ENTITY_STATES.DEAD);
    const prevProgress = Number(prevOcc.progressByFactionId?.[mission.factionId]) || 0;
    const prevCohesion = Number.isFinite(prevOcc.cohesion) ? prevOcc.cohesion : 1;
    const isAmphibious = mission.type === 'AMPHIBIOUS_ASSAULT';
    const sec = Math.max(0.2, Math.min(3.5, (Number(deltaMs) || 400) / 1000));

    // 两栖无守军海岸登陆需先展开抢滩卸载与纵深推进，绝不瞬时一帧翻色（按 5x 拟真战争节奏拉长）
    if (liveDefenders.length === 0 && isAmphibious && prevProgress < 0.65) {
        const prevSectors = resolveInitialSectorProgress(prevOcc, mission.factionId, prevProgress, targetTerritory.id);
        const beachSectors = prevSectors.map((sv) => Number(clamp01(Math.min(0.94, Math.max(0.08, sv + 0.18 * COMBAT_PACING_SCALE * sec))).toFixed(4)));
        const nextBeachProg = Number((beachSectors.reduce((acc, v) => acc + v, 0) / FRONTLINE_SECTOR_COUNT).toFixed(4));
        const beachOcc = createOccupationState({
            territoryId: targetTerritory.id,
            controllerFactionId: targetTerritory.owner ?? null,
            status: OCCUPATION_STATUSES.CONTESTED,
            contested: true,
            progressByFactionId: {
                ...(prevOcc.progressByFactionId || {}),
                [mission.factionId]: nextBeachProg,
            },
            cohesion: Number(Math.max(0, prevCohesion - 0.12 * COMBAT_PACING_SCALE * sec).toFixed(4)),
            resistanceIntensity: 0.28,
            frontMomentum: 0.65,
            frontTrend: 'advancing',
            frontSourceByFactionId: {
                ...(prevOcc.frontSourceByFactionId || {}),
                ...(env.sourceId ? { [mission.factionId]: env.sourceId } : {}),
            },
            frontSectorsByFactionId: {
                ...(prevOcc.frontSectorsByFactionId || {}),
                [mission.factionId]: beachSectors,
            },
            frontSectorTrendsByFactionId: {
                ...(prevOcc.frontSectorTrendsByFactionId || {}),
                [mission.factionId]: new Array(FRONTLINE_SECTOR_COUNT).fill('advancing'),
            },
            frontSectorAssignmentsByFactionId: prevOcc.frontSectorAssignmentsByFactionId || {},
            collapsedAtMs: prevOcc.collapsedAtMs ?? null,
            collapseReason: prevOcc.collapseReason ?? null,
            updatedAtMs: now,
        });
        sandbox.occupation.byTerritoryId[targetTerritory.id] = beachOcc;
        const srcTerritory = env.sourceId ? state?.territories?.[env.sourceId] : null;
        if (srcTerritory && srcTerritory.supply_line_connected === false) {
            drainTerritoryFieldSupply(srcTerritory, 2.0 * sec);
        }
        return {
            captured: false,
            collapsed: false,
            occupation: beachOcc,
            bonusDamageDealt: attrition.bonusDamageDealt,
            bonusDamageTaken: attrition.bonusDamageTaken,
            destroyedEntityIds: attrition.destroyedIds,
            annihilatedEntityIds: attrition.annihilatedIds,
            routedEntityIds: attrition.routedIds,
        };
    }

    // 全境吞并条件 ①：守军已经被全歼或清空 -> 立即完整拿下
    if (liveDefenders.length === 0) {
        return commitCaptureBreakthrough(state, targetTerritory, mission, prevOcc, {
            env,
            collapsed: false,
            captureMode: CAPTURE_MODES.DEFENDERS_WIPED,
            collapseReason: '守军被清空/全歼，全境易手',
            defenders: [],
            attrition,
            powerRatio: 99,
            now,
        });
    }

    const defenderPower = liveDefenders.reduce((s, e) => s + getDefenderBranchWeight(e), 0) * Math.max(0.45, env.defenderEnvMult) * alliedDefenseSynergyMult;

    const powerRatio = attackerPower / Math.max(0.35, defenderPower);

    // 多战段非均衡推进：不同军团/兵种负责各自战段，装甲师在开阔地形撕开尖刀突出部、炮兵压制相邻扇区、强固点迟滞反推
    const allFrontAttackers = collectAllFrontAttackers(sandbox, targetTerritory.id, mission.factionId, liveAttackers);
    const prevAssignment = prevOcc.frontSectorAssignmentsByFactionId?.[mission.factionId] || null;
    const sectorAssignments = assignEntitiesToFrontSectors(allFrontAttackers, liveDefenders, prevAssignment);
    const prevSectors = resolveInitialSectorProgress(prevOcc, mission.factionId, prevProgress, targetTerritory.id);
    const terrainUpper = String(targetTerritory.terrain || 'PLAINS').toUpperCase();
    const openArmorTerrain = terrainUpper === 'PLAINS' || terrainUpper === 'DESERT';
    const roughArmorTerrain = terrainUpper === 'MOUNTAINS' || terrainUpper === 'MOUNTAIN' || terrainUpper === 'SWAMP';

    const sectorAtkBase = new Array(FRONTLINE_SECTOR_COUNT).fill(0);
    const sectorArtillerySupport = new Array(FRONTLINE_SECTOR_COUNT).fill(0);
    const sectorHasArmor = new Array(FRONTLINE_SECTOR_COUNT).fill(false);
    allFrontAttackers.forEach((entity) => {
        const sIdx = sectorAssignments.attackerSectorByEntityId[entity.id] ?? 2;
        const w = getAttackerSpearheadWeight(entity);
        sectorAtkBase[sIdx] += w;
        const branch = entity?.metadata?.formationBranch;
        if (branch === FORMATION_BRANCHES.ARMORED_DIVISION || entity?.type === 'tank') {
            sectorHasArmor[sIdx] = true;
        }
        if (branch === FORMATION_BRANCHES.ARTILLERY_BRIGADE) {
            sectorArtillerySupport[sIdx] += w * 0.42;
            if (sIdx > 0) sectorArtillerySupport[sIdx - 1] += w * 0.28;
            if (sIdx + 1 < FRONTLINE_SECTOR_COUNT) sectorArtillerySupport[sIdx + 1] += w * 0.28;
        }
    });

    const sectorDefBase = new Array(FRONTLINE_SECTOR_COUNT).fill(0);
    liveDefenders.forEach((entity) => {
        const sIdx = sectorAssignments.defenderSectorByEntityId[entity.id] ?? 2;
        sectorDefBase[sIdx] += getDefenderBranchWeight(entity);
    });

    const avgAttackerPushMult = allFrontAttackers.length > 0
        ? allFrontAttackers.reduce((sum, e) => sum + getFormationStanceModifiers(e).pushSpeedMult, 0) / allFrontAttackers.length
        : 1.0;
    const defendersHaveDefendStance = liveDefenders.some((d) => {
        const st = getFormationStance(d);
        return st === FORMATION_STANCES.DEFEND || st === FORMATION_STANCES.COUNTERATTACK;
    });
    const isDefenderSupplyBroken = Boolean(targetTerritory.is_supplied === false || (targetTerritory.supply_shortage_severity ?? 0) >= 0.45);
    const defenderHpAvgPre = liveDefenders.reduce((s, d) => s + (d.maxHp > 0 ? (d.hp ?? d.maxHp) / d.maxHp : 1), 0) / Math.max(1, liveDefenders.length);
    // 战力比驱动的分级抵抗速度：常规 1:1~3.4:1 战局保持 10x 拟真多战段拉锯，>=3.5x 悬殊碾压/断补溃军按比例提速突破，杜绝“零抵抗龟速爬行”
    const breakthroughAccel = powerRatio >= 3.5
        ? Math.min(2.6, 1.0 + (powerRatio - 3.5) * 0.42)
        : 1.0;
    const brokenGarrisonAccel = (isDefenderSupplyBroken && powerRatio >= 1.8 ? 1.25 : 1.0)
        * (defenderHpAvgPre <= 0.35 && powerRatio >= 2.0 ? 1.25 : 1.0);

    const rawNextSectors = new Array(FRONTLINE_SECTOR_COUNT);
    const sectorTrends = new Array(FRONTLINE_SECTOR_COUNT);
    let sumPushRate = 0;

    for (let s = 0; s < FRONTLINE_SECTOR_COUNT; s += 1) {
        const neighborAtk = (s > 0 ? sectorAtkBase[s - 1] : 0) + (s + 1 < FRONTLINE_SECTOR_COUNT ? sectorAtkBase[s + 1] : 0);
        const neighborDef = (s > 0 ? sectorDefBase[s - 1] : 0) + (s + 1 < FRONTLINE_SECTOR_COUNT ? sectorDefBase[s + 1] : 0);
        // 局部扇区兵力 + 侧翼支援 + 炮火压制 + 战区协同底盘
        const theaterAtkShare = (attackerPower / FRONTLINE_SECTOR_COUNT) * 0.52;
        const localAtkRaw = (sectorAtkBase[s] * 1.18 + neighborAtk * 0.22 + sectorArtillerySupport[s])
            * readinessMult * env.attackerEnvMult * envelopmentMult + theaterAtkShare;
        const armorBreakthroughMult = sectorHasArmor[s] ? (openArmorTerrain ? 1.22 : (roughArmorTerrain ? 0.86 : 1.0)) : 1.0;
        const localAtk = localAtkRaw * armorBreakthroughMult;

        // 扇区地形局部起伏（河弯、高地、交通枢纽强固点），确保即使同兵种也不会拉直尺推进
        const terrainSectorVar = 0.80 + hashSeedUnit(`${targetTerritory.id}:def:${s}`) * 0.44;
        const theaterDefShare = (defenderPower / FRONTLINE_SECTOR_COUNT) * 0.26;
        const localDef = Math.max(
            0.16,
            ((sectorDefBase[s] * 1.15 + neighborDef * 0.20) * Math.max(0.45, env.defenderEnvMult) + theaterDefShare) * terrainSectorVar,
        );

        // 将全局强弱与局部战段兵力比融合，既保留局部尖刀突破/侧翼滞后，又确保整体弱势试探被防守方直接推回边界
        const localRatio = (localAtk / localDef) * 0.45 + powerRatio * 0.55;
        const prevSecProg = prevSectors[s];
        let secPushRate;
        let secTrend = 'advancing';

        if (localRatio >= 1.22) {
            const rawAdv = Math.min(0.145, 0.052 * Math.sqrt(localRatio));
            secPushRate = rawAdv * breakthroughAccel * brokenGarrisonAccel;
            secTrend = 'advancing';
        } else if (localRatio >= 0.86) {
            const tacticalWave = Math.sin((now / 1000) * 1.15 + prevSecProg * 4.5 + s * 1.35) * 0.005;
            secPushRate = Math.max(0.004, 0.022 * localRatio) + tacticalWave;
            secTrend = localRatio < 1.04 ? 'stalemate' : 'advancing';
        } else if (prevCohesion <= 0.30 && localRatio >= 0.65) {
            secPushRate = 0.005;
            secTrend = 'stalemate';
        } else {
            // 防守方占优（尤其是防守/反攻姿态）：切实反推敌方战线，绝不再给失利攻方白送正向推进，且允许一路推回原边界(0%)！
            const tacticalWave = Math.sin((now / 1000) * 1.25 + prevSecProg * 4.0 + s * 1.1) * 0.004;
            const defendPushBackMult = defendersHaveDefendStance ? 1.55 : 1.15;
            const counterPush = -(0.88 - localRatio) * 0.072 * defendPushBackMult;
            secPushRate = Math.max(-0.14, counterPush + tacticalWave);
            secTrend = secPushRate < -0.004 ? 'pushed_back' : 'stalemate';
        }

        if (secPushRate > 0) {
            secPushRate *= avgAttackerPushMult;
            if (isAmphibious) {
                secPushRate *= (prevSecProg < 0.30 ? 0.52 : 0.68);
            }
            if (Number(targetTerritory.scorchedUntilMs) > now) {
                secPushRate *= 0.70;
            }
        }
        // 拉长 10x 拟真战争节奏（COMBAT_PACING_SCALE = 0.10）；守军反推失利攻势时不受慢速僵持拖累，确保肉眼可见回推
        const effectiveScale = secPushRate < 0
            ? (COMBAT_PACING_SCALE * (defendersHaveDefendStance ? 2.6 : 2.0))
            : COMBAT_PACING_SCALE;
        secPushRate *= effectiveScale;
        const secFloor = secPushRate < 0 ? 0 : (prevSecProg >= 0.05 ? 0.05 : 0.02);
        const rawSecNext = prevSecProg + secPushRate * sec;
        rawNextSectors[s] = clamp01(
            secPushRate < 0
                ? Math.max(secFloor, Math.min(0.95, rawSecNext))
                : Math.min(0.95, rawSecNext),
        );
        sectorTrends[s] = secTrend;
        sumPushRate += secPushRate;
    }

    // 侧翼连贯耦合：防止相邻战段拉出过窄尖刺与折角，同时充分保留约 18% 的突出部楔形张力
    const MAX_NEIGHBOR_GAP = 0.18;
    const nextSectors = [...rawNextSectors];
    for (let pass = 0; pass < 3; pass += 1) {
        const snap = [...nextSectors];
        for (let s = 0; s < FRONTLINE_SECTOR_COUNT; s += 1) {
            let v = snap[s];
            if (s > 0 && Math.abs(v - snap[s - 1]) > MAX_NEIGHBOR_GAP) {
                v += (snap[s - 1] - v) * 0.36;
            }
            if (s + 1 < FRONTLINE_SECTOR_COUNT && Math.abs(v - snap[s + 1]) > MAX_NEIGHBOR_GAP) {
                v += (snap[s + 1] - v) * 0.36;
            }
            const floorClamp = sumPushRate < 0 ? 0 : 0.02;
            nextSectors[s] = Number(clamp01(Math.max(floorClamp, Math.min(0.95, v))).toFixed(4));
        }
    }

    const pushRatePerSec = sumPushRate / FRONTLINE_SECTOR_COUNT;
    const avgSectorProgress = nextSectors.reduce((acc, v) => acc + v, 0) / FRONTLINE_SECTOR_COUNT;

    // HOI4 统一战线原则：若本次攻势任一己方出发省 (sourceTerritoryIds / env.sourceId) 境内仍存在被目标省所属势力 (targetOwnerId) 侵占的突出部，
    // 反击攻势必须先将本省境内的敌军突出部推回省界，清空后再跨过省界推入目标省，绝不在同一对邻省间同时并存两条反向重叠战线！
    const targetOwnerId = targetTerritory.owner ?? null;
    let salientSourceId = null;
    let sourceOcc = null;
    let enemySalientInSource = 0;
    if (targetOwnerId && targetOwnerId !== mission.factionId) {
        const candidateSourceIds = [];
        if (env.sourceId) candidateSourceIds.push(env.sourceId);
        if (Array.isArray(mission.sourceTerritoryIds)) {
            mission.sourceTerritoryIds.forEach((sid) => {
                if (sid && !candidateSourceIds.includes(sid)) candidateSourceIds.push(sid);
            });
        }
        for (const sid of candidateSourceIds) {
            if (state.territories?.[sid]?.owner !== mission.factionId) continue;
            const occCandidate = sandbox.occupation?.byTerritoryId?.[sid];
            if (!occCandidate || !occCandidate.contested || occCandidate.controllerFactionId !== mission.factionId) continue;
            const salient = Number(occCandidate.progressByFactionId?.[targetOwnerId]) || 0;
            if (salient < 0.005) continue;
            const recordedEnemySrc = occCandidate.frontSourceByFactionId?.[targetOwnerId] ?? null;
            if (recordedEnemySrc && recordedEnemySrc !== targetTerritory.id) continue;
            if (salient > enemySalientInSource) {
                enemySalientInSource = salient;
                salientSourceId = sid;
                sourceOcc = occCandidate;
            }
        }
    }

    let effectivePrevProgress = prevProgress;
    if (salientSourceId && sourceOcc && enemySalientInSource >= 0.005) {
        // 若历史状态或并发结算导致两省已同时互有突出部，先按净值抵消消除双向重叠，再继续由反击方推回己方境内残余突出部
        const nextSrcProgressMap = { ...(sourceOcc.progressByFactionId || {}) };
        const nextSrcSectorsMap = { ...(sourceOcc.frontSectorsByFactionId || {}) };
        const nextSrcSourceMap = { ...(sourceOcc.frontSourceByFactionId || {}) };
        const reclaimDelta = Math.max(0.012 * COMBAT_PACING_SCALE, Math.max(0.018 * COMBAT_PACING_SCALE, pushRatePerSec) * 1.15) * sec;

        const clearEnemySalientInSource = () => {
            delete nextSrcProgressMap[targetOwnerId];
            delete nextSrcSectorsMap[targetOwnerId];
            delete nextSrcSourceMap[targetOwnerId];
            const stillOtherEnemy = Object.entries(nextSrcProgressMap).some(([fid, p]) => fid !== mission.factionId && p >= 0.005);
            if (!stillOtherEnemy) {
                nextSrcProgressMap[mission.factionId] = 1;
            }
            sandbox.occupation.byTerritoryId[salientSourceId] = createOccupationState({
                ...sourceOcc,
                contested: stillOtherEnemy,
                status: stillOtherEnemy ? OCCUPATION_STATUSES.CONTESTED : OCCUPATION_STATUSES.CONTROLLED,
                progressByFactionId: nextSrcProgressMap,
                frontSectorsByFactionId: nextSrcSectorsMap,
                frontSourceByFactionId: nextSrcSourceMap,
                frontMomentum: 0,
                frontTrend: stillOtherEnemy ? 'holding' : null,
                updatedAtMs: now,
            });
        };

        if (effectivePrevProgress > enemySalientInSource + 0.005) {
            // 己方在目标省的推进显著更深：直接清零敌方在出发省的残余反向突出部，并将净推进折抵后继续向前结算
            clearEnemySalientInSource();
            effectivePrevProgress = Math.max(0.01, Number((effectivePrevProgress - enemySalientInSource).toFixed(4)));
        } else {
            // 敌方突出部更深或己方尚未攻入目标省：先清空目标省的反向残留（若有）并集中将敌方突出部推回省界
            let cleanedTargetOcc = prevOcc;
            if (effectivePrevProgress >= 0.005) {
                const nextTgtProgress = { ...(prevOcc.progressByFactionId || {}) };
                const nextTgtSectors = { ...(prevOcc.frontSectorsByFactionId || {}) };
                const nextTgtSource = { ...(prevOcc.frontSourceByFactionId || {}) };
                delete nextTgtProgress[mission.factionId];
                delete nextTgtSectors[mission.factionId];
                delete nextTgtSource[mission.factionId];
                const tgtStillContested = Object.entries(nextTgtProgress).some(([fid, p]) => fid !== targetOwnerId && p >= 0.005);
                if (!tgtStillContested && targetOwnerId) {
                    nextTgtProgress[targetOwnerId] = 1;
                }
                cleanedTargetOcc = createOccupationState({
                    ...prevOcc,
                    contested: tgtStillContested,
                    status: tgtStillContested ? OCCUPATION_STATUSES.CONTESTED : (targetOwnerId ? OCCUPATION_STATUSES.CONTROLLED : OCCUPATION_STATUSES.NEUTRAL),
                    progressByFactionId: nextTgtProgress,
                    frontSectorsByFactionId: nextTgtSectors,
                    frontSourceByFactionId: nextTgtSource,
                    frontMomentum: 0,
                    frontTrend: tgtStillContested ? 'holding' : null,
                    updatedAtMs: now,
                });
                sandbox.occupation.byTerritoryId[targetTerritory.id] = cleanedTargetOcc;
            }
            const netSalientBase = Math.max(0, enemySalientInSource - (effectivePrevProgress >= 0.005 ? effectivePrevProgress : 0));
            const remainSalient = Number(Math.max(0, netSalientBase - reclaimDelta).toFixed(4));
            if (remainSalient >= 0.005) {
                nextSrcProgressMap[targetOwnerId] = remainSalient;
                const oldSrcSectors = sourceOcc.frontSectorsByFactionId?.[targetOwnerId];
                if (Array.isArray(oldSrcSectors) && oldSrcSectors.length > 0) {
                    const scale = remainSalient / Math.max(0.02, enemySalientInSource);
                    nextSrcSectorsMap[targetOwnerId] = oldSrcSectors.map((sv) => Number(clamp01(Math.max(0.018, sv * scale)).toFixed(4)));
                }
                sandbox.occupation.byTerritoryId[salientSourceId] = createOccupationState({
                    ...sourceOcc,
                    contested: true,
                    status: OCCUPATION_STATUSES.CONTESTED,
                    progressByFactionId: nextSrcProgressMap,
                    frontSectorsByFactionId: nextSrcSectorsMap,
                    frontMomentum: Number((-Math.min(1, reclaimDelta / Math.max(0.01, 0.045 * sec))).toFixed(3)),
                    frontTrend: 'pushed_back',
                    updatedAtMs: now,
                });
                return {
                    captured: false,
                    collapsed: false,
                    occupation: cleanedTargetOcc,
                    bonusDamageDealt: attrition.bonusDamageDealt,
                    bonusDamageTaken: attrition.bonusDamageTaken,
                    destroyedEntityIds: attrition.destroyedIds,
                    annihilatedEntityIds: attrition.annihilatedIds,
                    routedEntityIds: attrition.routedIds,
                };
            }
            // 已将出发省境内的敌方突出部彻底推回省界，清除出发省被侵占状态，继续将剩余攻势推入目标省
            clearEnemySalientInSource();
            effectivePrevProgress = 0;
        }
    }

    const minFloor = pushRatePerSec < 0 ? 0 : (effectivePrevProgress >= 0.06 ? 0.06 : 0.02);
    const progressCap = effectivePrevProgress < prevProgress
        ? Math.max(0.02, Math.min(0.94, effectivePrevProgress + Math.max(0, pushRatePerSec) * sec))
        : 0.94;
    const nextProgress = clamp01(
        pushRatePerSec < 0
            ? Math.max(minFloor, Math.min(progressCap, avgSectorProgress))
            : Math.min(progressCap, avgSectorProgress),
    );
    if (nextProgress < avgSectorProgress - 0.005 && avgSectorProgress > 0.02) {
        const sectorScale = nextProgress / avgSectorProgress;
        for (let s = 0; s < nextSectors.length; s += 1) {
            nextSectors[s] = Number(clamp01(Math.max(pushRatePerSec < 0 ? 0 : 0.018, nextSectors[s] * sectorScale)).toFixed(4));
        }
    }
    const frontMomentum = Math.max(-1, Math.min(1, pushRatePerSec / (0.045 * COMBAT_PACING_SCALE)));
    const frontTrend = pushRatePerSec < (-0.005 * COMBAT_PACING_SCALE)
        ? 'pushed_back'
        : (pushRatePerSec < (0.012 * COMBAT_PACING_SCALE) && powerRatio < 1.05 ? 'stalemate' : 'advancing');

    // 计算守军抗战烈度与防线韧性 (Cohesion) 消耗（势均力敌 10x 节奏；悬殊碾压/断补溃兵按实情加速崩解）
    const hpAvg = liveDefenders.reduce((s, d) => s + (d.maxHp > 0 ? (d.hp ?? d.maxHp) / d.maxHp : 1), 0) / liveDefenders.length;
    const depthPressure = nextProgress >= 0.35 ? 1 + (nextProgress - 0.35) * 1.35 : 1.0;
    const fortMitigation = Math.max(0.85, Math.sqrt(Math.max(0.5, env.defenderEnvMult)));
    const casualtyShock = Math.min(0.085 * COMBAT_PACING_SCALE * breakthroughAccel, ((combatReport?.damageDealt || 0) + attrition.bonusDamageDealt) / (2400 / COMBAT_PACING_SCALE));
    const amphCohesionMult = isAmphibious ? 0.75 : 1.0;
    const baseCohesionDrain = (((0.030 * COMBAT_PACING_SCALE) * powerRatio * envelopmentMult * depthPressure * env.cohesionStressBonus * siege.encirclementCohesionMult * amphCohesionMult * Math.sqrt(breakthroughAccel)) / fortMitigation) * sec + casualtyShock;
    // 防守方正在反推击退敌军时，守军士气稳固不再白白掉韧性
    const nextCohesion = pushRatePerSec < 0
        ? clamp01(prevCohesion + 0.015 * sec)
        : clamp01(prevCohesion - baseCohesionDrain);
    const resistanceIntensity = clamp01(0.35 + (1 - Math.min(1, powerRatio * 0.5)) * 0.45 + (prevCohesion * 0.2));

    // 交战期间若守方目标或攻方出发地处于断线随军补给状态，按 10x 长线战斗节律逐步消耗随军口粮/弹药储备
    if (targetTerritory.supply_line_connected === false) {
        drainTerritoryFieldSupply(targetTerritory, FIELD_SUPPLY_COMBAT_STEP_DRAIN_PER_SEC * 0.18 * sec);
    }
    const atkSourceTerritory = env.sourceId ? state?.territories?.[env.sourceId] : null;
    if (atkSourceTerritory && atkSourceTerritory.supply_line_connected === false) {
        drainTerritoryFieldSupply(atkSourceTerritory, 2.0 * 0.18 * sec);
    }

    // 完整吞并判定（其余情形保持“局部蚕食/突出部拉锯”状态，不会莫名整块翻色）：
    // ② 防线总崩溃（单轴韧性<=20%且侵蚀>=45%；多轴合围韧性<=26%且侵蚀>=38%；或韧性耗竭<=10%且均血<=60% / <=5%）
    const collapseByCohesion = (
        (nextCohesion <= 0.20 && nextProgress >= 0.45)
        || (axisCount >= 2 && nextCohesion <= 0.26 && nextProgress >= 0.38)
        || (nextCohesion <= 0.10 && hpAvg <= 0.60)
        || (nextCohesion <= 0.05)
    );
    // ③ 核心枢纽沦陷（整体侵蚀>=85% 或 5个战段中至少4个推进>=80%）
    const deeplyTakenSectors = nextSectors.filter((sv) => sv >= 0.80).length;
    const captureByOverrun = nextProgress >= 0.85 || deeplyTakenSectors >= 4;
    // ④ 压倒性闪电吞并（攻防战力比>=3.6倍且推进>=58%且守军韧性<48%；两栖需站稳>=40%滩头才可闪电席卷）
    const captureByBlitz = (!isAmphibious || prevProgress >= 0.40) && powerRatio >= 3.6 && nextProgress >= 0.58 && nextCohesion <= 0.48;

    if (collapseByCohesion || captureByOverrun || captureByBlitz) {
        const captureMode = collapseByCohesion
            ? CAPTURE_MODES.COHESION_COLLAPSE
            : (captureByOverrun ? CAPTURE_MODES.DECISIVE_OVERRUN : CAPTURE_MODES.BLITZ_CAPITULATION);
        const reasonText = collapseByCohesion
            ? (axisCount > 1 ? '多路合围与长期消耗下守军防线崩溃垮台' : '经持续激烈抗战后守军防线韧性崩溃')
            : (captureByOverrun ? '核心交通枢纽与纵深战段全面沦陷' : '绝对兵力优势下闪电席卷全境');

        return commitCaptureBreakthrough(state, targetTerritory, mission, prevOcc, {
            env,
            collapsed: true,
            captureMode,
            collapseReason: reasonText,
            defenders: liveDefenders,
            attrition,
            powerRatio,
            now,
        });
    }

    const nextFrontSources = {
        ...(prevOcc.frontSourceByFactionId || {}),
        ...(env.sourceId ? { [mission.factionId]: env.sourceId } : {}),
    };
    const mergedOwnSources = [
        ...(Array.isArray(prevOcc.frontSourcesByFactionId?.[mission.factionId]) ? prevOcc.frontSourcesByFactionId[mission.factionId] : []),
        ...siege.ownSourceIds,
    ].filter((sid) => sid && state.territories?.[sid]?.owner !== targetTerritory.owner);
    const nextFrontSourcesList = {
        ...(prevOcc.frontSourcesByFactionId || {}),
        ...(mergedOwnSources.length > 0 ? { [mission.factionId]: [...new Set(mergedOwnSources)] } : {}),
    };
    const nextOcc = createOccupationState({
        territoryId: targetTerritory.id,
        controllerFactionId: targetTerritory.owner ?? null,
        status: OCCUPATION_STATUSES.CONTESTED,
        contested: nextProgress >= 0.02,
        progressByFactionId: {
            ...(prevOcc.progressByFactionId || {}),
            [mission.factionId]: Number(nextProgress.toFixed(4)),
        },
        cohesion: Number(nextCohesion.toFixed(4)),
        resistanceIntensity: Number(resistanceIntensity.toFixed(4)),
        frontMomentum: Number(frontMomentum.toFixed(3)),
        frontTrend,
        frontSourceByFactionId: nextFrontSources,
        frontSourcesByFactionId: nextFrontSourcesList,
        frontSectorsByFactionId: {
            ...(prevOcc.frontSectorsByFactionId || {}),
            [mission.factionId]: nextSectors,
        },
        frontSectorTrendsByFactionId: {
            ...(prevOcc.frontSectorTrendsByFactionId || {}),
            [mission.factionId]: sectorTrends,
        },
        frontSectorAssignmentsByFactionId: {
            ...(prevOcc.frontSectorAssignmentsByFactionId || {}),
            [mission.factionId]: sectorAssignments,
        },
        encirclementSummary: {
            totalAxes: siege.totalSiegeAxes,
            attackerCount: siege.attackingFactionIds.length,
            isEncircled: siege.isEncircled,
            isAlliedJoint: siege.alliedAttackerIds.length > 0,
            alliedDefendersCount,
        },
        battleBreakdown: buildBattleBreakdown({
            attackerFactionId: mission.factionId,
            defenderFactionId: targetTerritory.owner ?? null,
            attackerPower,
            defenderPower,
            powerRatio,
            pushRatePerSec,
            targetTerritory,
            env,
            siege,
            attackers: allFrontAttackers,
            defenders: liveDefenders,
            isMultiFaction: false,
        }),
        collapsedAtMs: prevOcc.collapsedAtMs ?? null,
        collapseReason: prevOcc.collapseReason ?? null,
        updatedAtMs: now,
    });

    sandbox.occupation.byTerritoryId[targetTerritory.id] = nextOcc;
    if (typeof targetTerritory.satisfaction === 'number') {
        targetTerritory.satisfaction = Math.max(15, Math.round(targetTerritory.satisfaction - pushRatePerSec * sec * 8));
    }

    if (!Object.isFrozen(targetTerritory)) {
        syncTerritoryArmyFromLiveFormations(state, targetTerritory.id);
    }

    return {
        captured: false,
        collapsed: false,
        occupation: nextOcc,
        bonusDamageDealt: attrition.bonusDamageDealt,
        bonusDamageTaken: attrition.bonusDamageTaken,
        destroyedEntityIds: attrition.destroyedIds,
        annihilatedEntityIds: attrition.annihilatedIds,
        routedEntityIds: attrition.routedIds,
    };
}
