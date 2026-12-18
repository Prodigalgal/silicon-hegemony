/**
 * @file rebellionSchismSystem.js
 * @description 动态叛变与阵营分裂仿真内核：
 * - 持续追踪每个存活势力的政治稳定度 (stability: 0~100) 与叛乱动荡值 (unrest: 0~100)，
 *   由真实战局态势驱动（厌战度、被合围兵力占比、低士气、国库危机/重税、受损基建、外城扩张过载）；
 * - 支持三种有机分裂形态：
 *   1. `regional_secession`（外城行省分裂独立）：远离首都的副城携周边领土与守军宣布独立；
 *   2. `military_mutiny`（前线军团哗变叛变）：士气崩溃/断补的前线军团就地倒戈并建立叛军司令部；
 *   3. `civil_uprising`（民众与民兵起义分裂）：困顿的普通群众与自治民兵在边缘农庄/仓库揭竿而起；
 * - 严格写入谱系字段 (`parentFactionId`, `rootOriginFactionId`, `inheritedAiEndpointFrom`)，
 *   确保分裂出的新阵营在单机与联机模式下均自动继承原阵营的 AI 指挥端点（Base URL / Model / Provider / Key / 思考参数）！
 */

import {
    AUTO_REBELLION_GRACE_MS,
    AUTO_REBELLION_MAX_STABILITY,
    AUTO_REBELLION_MIN_SEVERE_FACTORS,
    AUTO_REBELLION_MIN_UNREST,
    clamp,
    countActiveChildrenOf,
    countAliveFactions,
    evaluateFactionRebellionRisk,
    MAX_REBEL_CHILDREN_PER_PARENT,
    MAX_TOTAL_ALIVE_FACTIONS,
    MIN_PARENT_UNITS_FOR_AUTO_REBELLION,
    REBELLION_COOLDOWN_MS,
    REBELLION_TYPES,
    resolveRebellionEpicenter,
} from './rebellion/rebellionRisk.js';
import { createInitialFactionTechnologyState } from '../technologySystem.js';
import { BASE_ACTION_POINTS, REALTIME_RESOURCE_TUNING } from '../constants.js';
import { commitOwnerGridEdits, decodeOwnerGrid, ensureSovereigntyField, getSlotForFaction } from '../sovereignty/sovereigntyCodec.js';
import { getBaseMapRaster, getChunkIndexForCell, planeToGrid, SOVEREIGNTY_MOUNTAIN_SLOT, SOVEREIGNTY_SEA_SLOT } from '../sovereignty/sovereigntyRaster.js';
import { cloneTacticalTilesForMutation, hasTacticalTileMap, pickTileAtPlane, syncMacroStatesFromTacticalTiles } from '../tactical/tacticalTileState.js';
import {
    cloneWorldSitesForMutation,
    findNonOverlappingSiteSpot,
    SITE_MAX_HP_MAP,
    syncSovereigntyFromWorldSites,
    WORLD_SITE_KINDS,
} from '../sovereignty/worldSites.js';
import { clampToPassablePlanePoint } from './continuousPathfinding.js';
import { BATTLEFIELD_ROLES, ROLE_SPEC_BY_CODE, UNIT_ORDER_MODES } from './battlefieldCatalog.js';
import { hasCorpsCaptain, replaceCorpsCaptain } from './simulation/corpsLeadership.js';
import { escalateHostilitiesToWar } from '../diplomacySystem.js';
import { queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../broadcastBubbles.js';
import { CHRONICLE_CATEGORIES, recordChronicleMilestone } from '../matchChronicleAnalytics.js';
import { suppressDefeatedRebels } from './rebellion/rebellionSuppression.js';

export { REBELLION_TYPES, MAX_TOTAL_ALIVE_FACTIONS, MAX_REBEL_CHILDREN_PER_PARENT, AUTO_REBELLION_GRACE_MS, REBELLION_COOLDOWN_MS, MIN_PARENT_UNITS_FOR_AUTO_REBELLION, AUTO_REBELLION_MIN_UNREST, AUTO_REBELLION_MAX_STABILITY, AUTO_REBELLION_MIN_SEVERE_FACTORS, evaluateFactionRebellionRisk } from './rebellion/rebellionRisk.js';
export { suppressDefeatedRebels } from './rebellion/rebellionSuppression.js';

const REBEL_COLOR_PALETTE = Object.freeze([
    '#e11d48',
    '#f59e0b',
    '#10b981',
    '#8b5cf6',
    '#06b6d4',
    '#ec4899',
    '#84cc16',
    '#f97316',
    '#6366f1',
    '#14b8a6',
    '#a855f7',
    '#ef4444',
    '#0ea5e9',
    '#eab308',
]);

const REBEL_SUFFIX_BY_TYPE = Object.freeze({
    [REBELLION_TYPES.REGIONAL_SECESSION]: ['独立阵线', '自由邦', '自治共和', '分离政权'],
    [REBELLION_TYPES.MILITARY_MUTINY]: ['哗变军团', '救国军政府', '倒戈兵团', '铁血叛军'],
    [REBELLION_TYPES.CIVIL_UPRISING]: ['义军阵线', '起义公社', '民兵同盟', '红旗革命军'],
});

function pickDistinctRebelColor(factions = {}, seedNum = 1) {
    const used = new Set(
        Object.values(factions || {})
            .map((f) => String(f?.color || '').trim().toLowerCase())
            .filter(Boolean),
    );
    const startIdx = Math.abs(Math.floor(seedNum)) % REBEL_COLOR_PALETTE.length;
    for (let i = 0; i < REBEL_COLOR_PALETTE.length; i += 1) {
        const candidate = REBEL_COLOR_PALETTE[(startIdx + i) % REBEL_COLOR_PALETTE.length];
        if (!used.has(candidate.toLowerCase())) {
            return candidate;
        }
    }
    return REBEL_COLOR_PALETTE[startIdx];
}

function buildRebelFactionName(parentFaction, rebellionType, seqNum, cityName = '') {
    const suffixes = REBEL_SUFFIX_BY_TYPE[rebellionType] || REBEL_SUFFIX_BY_TYPE[REBELLION_TYPES.REGIONAL_SECESSION];
    const suffix = suffixes[(Math.max(1, seqNum) - 1) % suffixes.length];
    const baseName = String(parentFaction?.name || parentFaction?.id || '前朝')
        .replace(/(独立阵线|自由邦|自治共和|分离政权|哗变军团|救国军政府|倒戈兵团|铁血叛军|义军阵线|起义公社|民兵同盟|红旗革命军)$/g, '')
        .trim();
    const hasCjk = /[\u4e00-\u9fff]/.test(baseName);
    const maxLen = hasCjk ? 6 : 12;
    const shortBase = baseName.length > maxLen ? baseName.slice(0, maxLen).trim() : baseName;
    if (cityName && rebellionType === REBELLION_TYPES.REGIONAL_SECESSION) {
        const cleanCity = String(cityName).replace(/·.*$/, '').trim();
        if (cleanCity && cleanCity.length <= 5) {
            return `${cleanCity}${suffix}`;
        }
    }
    return `${shortBase || '新锐'}·${suffix}`;
}

/**
 * 解析叛变分裂阵营应继承的 AI 指挥端点来源势力 ID（沿父链回溯到最初实体端点持有者）。
 */
export function resolveInheritedAiEndpointSource(state, factionId) {
    const factions = state?.factions;
    if (!factions || !factionId) return factionId || null;
    const f = factions[factionId];
    if (!f) return factionId;
    return f.inheritedAiEndpointFrom || f.parentFactionId || f.rootOriginFactionId || factionId;
}

/**
 * 立刻执行一次完整的阵营叛变/分裂事件（原子、不可变安全，兼容严格 Redux 冻结态）：
 * 1. 创建分裂阵营并继承原阵营科技、学说与 AI 指挥端点谱系 (`inheritedAiEndpointFrom`)；
 * 2. 在 `sovereigntyField` 划出叛军有机飞地/领土并重编脏分块；
 * 3. 移交飞地内 `worldSites` 并确保叛军拥有自己的司令部主城与物资仓库；
 * 4. 转移叛变军团/周边单位（含工人/群众/民兵）至新阵营；
 * 5. 与母国立刻进入全面内战状态 (`WAR`)，播报世界事件与编年史里程碑。
 */
export function triggerFactionRebellion(state, sim, parentFactionId, {
    rebellionType = null,
    cause = null,
    nowMs = state?.simulationTimeMs ?? 0,
    onFactionSpawned = null,
} = {}) {
    if (!state?.factions || !parentFactionId) {
        return { ok: false, error: '缺少战局或母国势力参数' };
    }
    const parent = state.factions[parentFactionId];
    if (!parent || parent.isDefeated) {
        return { ok: false, error: '母国势力不存在或已覆灭' };
    }
    if (countAliveFactions(state) >= MAX_TOTAL_ALIVE_FACTIONS) {
        return { ok: false, error: '当前存活势力数量已达上限，无法继续分裂' };
    }

    const seq = (Number(state.realtime?.nextRebellionSeq) || 0) + 1;
    if (state.realtime && !Object.isFrozen(state.realtime)) {
        state.realtime.nextRebellionSeq = seq;
    }

    const epicenter = resolveRebellionEpicenter(state, sim, parentFactionId, rebellionType);
    const resolvedType = epicenter.type;
    const rebelId = `${parentFactionId}_reb_${seq}`;
    const rebelColor = pickDistinctRebelColor(state.factions, seq * 7 + Object.keys(state.factions).length);
    const rebelName = buildRebelFactionName(parent, resolvedType, seq, epicenter.anchorSite?.name || '');
    const inheritedFrom = resolveInheritedAiEndpointSource(state, parentFactionId);
    const rootOrigin = parent.rootOriginFactionId || parentFactionId;
    const reasonText = cause || (
        resolvedType === REBELLION_TYPES.REGIONAL_SECESSION
            ? '外城离心与地方分离浪潮爆发'
            : (resolvedType === REBELLION_TYPES.MILITARY_MUTINY
                ? '前线军团厌战断补、愤而倒戈哗变'
                : '重税民怨与自治民兵起义爆发')
    );

    // 1. 构造新分裂阵营对象（继承母国科技/学说与 AI 指挥端点来源！）
    const parentMoney = Math.max(0, Number(parent.money) || 0);
    const seizedMoney = Math.min(Math.round(parentMoney * 0.28), 650);
    const starterMoney = Math.max(460, seizedMoney + 260);
    if (!Object.isFrozen(parent)) {
        parent.money = Math.max(80, parentMoney - seizedMoney);
        parent.unrest = Math.max(12, Math.round((Number(parent.unrest) || 60) * 0.35));
        parent.stability = Math.min(72, Math.max(45, Math.round((Number(parent.stability) || 35) + 22)));
        parent.lastRebellionAtMs = nowMs;
    }

    const baseTech = createInitialFactionTechnologyState();
    const inheritedTech = parent.technology
        ? {
            ...baseTech,
            completedIds: Array.isArray(parent.technology.completedIds) ? [...parent.technology.completedIds] : [],
            currentId: null,
            progress: 0,
        }
        : baseTech;

    const rebelFaction = {
        id: rebelId,
        name: rebelName,
        isHuman: false,
        isRebelFaction: true,
        parentFactionId,
        rootOriginFactionId: rootOrigin,
        inheritedAiEndpointFrom: inheritedFrom,
        rebellionType: resolvedType,
        rebellionAtMs: nowMs,
        rebellionCause: reasonText,
        money: starterMoney,
        computing_power: Math.max(35, Math.round((Number(parent.computing_power) || 50) * 0.75)),
        totalArmy: { regulars: 0, militia: 0 },
        totalPopulation: 250000,
        color: rebelColor,
        actionPoints: BASE_ACTION_POINTS,
        actionPointCap: REALTIME_RESOURCE_TUNING.actionPointCap,
        operationSlots: REALTIME_RESOURCE_TUNING.initialOperationSlots,
        commandQueueCap: REALTIME_RESOURCE_TUNING.commandQueueCap,
        reservedMoney: 0,
        reservedComputingPower: 0,
        tax_rate: 'MEDIUM',
        scouted_territories: [],
        longTermGoal: `推翻原宗主「${parent.name || parentFactionId}」并巩固独立政权`,
        shortTermObjective: '保卫起义根据地，集结倒戈主力反攻母国',
        avgSatisfaction: 76,
        stability: 78,
        unrest: 12,
        warExhaustion: 0,
        lastRebellionAtMs: nowMs,
        reputation_penalty: { turns: 0, value: 0 },
        doctrine: parent.doctrine ?? null,
        doctrineLevel: Number(parent.doctrineLevel) || 0,
        techLevel: Number(parent.techLevel) || 0,
        technology: inheritedTech,
        era: parent.era
            ? { ...parent.era, enteredAtMs: nowMs, unlockedAtMsByEra: { ...(parent.era.unlockedAtMsByEra || {}) } }
            : undefined,
        generals: [],
        attack_bonus: 0,
        isDefeated: false,
    };

    if (Object.isFrozen(state.factions)) {
        state.factions = { ...state.factions, [rebelId]: rebelFaction };
    } else {
        state.factions[rebelId] = rebelFaction;
    }

    // 2. 初始化 AI 调度、记忆与提案槽位（不可变安全写回）
    const nextAiState = {
        factionId: rebelId,
        status: 'idle',
        queuePosition: null,
        cooldownUntilMs: nowMs + 1500,
        activeOperationIds: [],
        queuedOperationIds: [],
        lastThinkAtMs: null,
        startedThinkingAtMs: null,
        lastDecisionSummary: '',
        lastError: null,
        activeRequest: null,
        lastDecisionSource: null,
        lastModel: state.aiStates?.[inheritedFrom]?.lastModel ?? null,
        lastProviderLabel: state.aiStates?.[inheritedFrom]?.lastProviderLabel ?? null,
        lastReasoningEffort: state.aiStates?.[inheritedFrom]?.lastReasoningEffort ?? null,
        lastLatencyMs: null,
        lastThinkingTrace: '',
        lastFallbackKind: null,
        inheritedAiEndpointFrom: inheritedFrom,
    };
    state.aiStates = Object.isFrozen(state.aiStates)
        ? { ...(state.aiStates || {}), [rebelId]: nextAiState }
        : Object.assign(state.aiStates || {}, { [rebelId]: nextAiState });

    const rebelMemory = {
        longTermGoal: rebelFaction.longTermGoal,
        shortTermObjective: rebelFaction.shortTermObjective,
        notes: [`因「${reasonText}」从 ${parent.name || parentFactionId} 叛变独立，已继承原阵营 AI 指挥端点。`],
        updatedAtMs: nowMs,
    };
    state.aiMemories = { ...(state.aiMemories || {}), [rebelId]: rebelMemory };
    state.deferredCandidates = { ...(state.deferredCandidates || {}), [rebelId]: [] };
    state.rejectedProposals = { ...(state.rejectedProposals || {}), [rebelId]: [] };

    // 3. 在上层连续主权场 (sovereigntyField) 中划出叛军有机飞地领土！
    const field = ensureSovereigntyField(state);
    const raster = getBaseMapRaster(state.campaignMap);
    const enclaveRadiusPlane = resolvedType === REBELLION_TYPES.REGIONAL_SECESSION ? 0.068 : 0.052;
    let paintedCells = 0;

    if (field && raster) {
        const parentSlot = getSlotForFaction(field, parentFactionId);
        const rebelSlot = getSlotForFaction(field, rebelId);
        const baseGrid = decodeOwnerGrid(field);
        if (baseGrid && rebelSlot > 0) {
            const workingGrid = new Uint8Array(baseGrid);
            const dirtyChunks = new Set();
            const W = field.width;
            const H = field.height;
            const [cx, cy] = planeToGrid(epicenter.x, epicenter.y, W, H);
            const radCells = resolvedType === REBELLION_TYPES.REGIONAL_SECESSION ? 14 : 11;
            const rCeil = radCells + 3;
            const x0 = Math.max(0, cx - rCeil);
            const x1 = Math.min(W - 1, cx + rCeil);
            const y0 = Math.max(0, cy - rCeil);
            const y1 = Math.min(H - 1, cy + rCeil);

            for (let gy = y0; gy <= y1; gy += 1) {
                const row = gy * W;
                const dy = gy - cy;
                for (let gx = x0; gx <= x1; gx += 1) {
                    const idx = row + gx;
                    if (raster.regionGrid[idx] < 0 || raster.mountainMask?.[idx]) continue;
                    const curSlot = workingGrid[idx];
                    if (curSlot === SOVEREIGNTY_SEA_SLOT || curSlot === SOVEREIGNTY_MOUNTAIN_SLOT) continue;
                    // 只剥离母国领土或无主荒野，绝不侵占无关第三国！
                    if (curSlot !== parentSlot && curSlot !== 0) continue;
                    const d = Math.hypot(gx - cx, dy);
                    const organic = 0.80 + (raster.organicNoise?.[idx] ?? 0.5) * 0.40;
                    if (d > radCells * organic) continue;
                    workingGrid[idx] = rebelSlot;
                    dirtyChunks.add(getChunkIndexForCell(gx, gy));
                    paintedCells += 1;
                }
            }
            if (dirtyChunks.size > 0) {
                commitOwnerGridEdits(state, workingGrid, dirtyChunks);
            }
        }
    }

    // 4. 同步战术微地块归属（如果启用了 tacticalTiles，则确保叛军拥有起义锚点微地块以便宏观存活判定）
    if (hasTacticalTileMap(state)) {
        const tile = pickTileAtPlane(state.campaignMap, epicenter.x, epicenter.y);
        if (tile) {
            const mutTt = cloneTacticalTilesForMutation(state.tacticalTiles);
            const prevOwner = mutTt.ownerByTileId[tile.id];
            if (prevOwner === parentFactionId || prevOwner == null) {
                mutTt.ownerByTileId[tile.id] = rebelId;
                mutTt.revision = (Number(mutTt.revision) || 0) + 1;
                state.tacticalTiles = mutTt;

                // 严格不可变安全保护：decision/Redux 路径下 territories / occupation / settlements 可能处于冻结态
                if (state.territories) {
                    const nextTerr = {};
                    for (const tid of Object.keys(state.territories)) {
                        const t = state.territories[tid];
                        nextTerr[tid] = t
                            ? {
                                ...t,
                                army: t.army ? { ...t.army } : { regulars: 0, militia: 0 },
                                ...(t.facilities && typeof t.facilities === 'object' ? { facilities: { ...t.facilities } } : {}),
                            }
                            : t;
                    }
                    state.territories = nextTerr;
                }
                if (state.totalWarSandbox) {
                    const sb = Object.isFrozen(state.totalWarSandbox) ? { ...state.totalWarSandbox } : state.totalWarSandbox;
                    if (sb.occupation) {
                        sb.occupation = {
                            ...sb.occupation,
                            byTerritoryId: { ...(sb.occupation.byTerritoryId || {}) },
                        };
                    }
                    if (sb.settlements?.byId) {
                        const nextSetById = {};
                        for (const sid of Object.keys(sb.settlements.byId)) {
                            const s = sb.settlements.byId[sid];
                            nextSetById[sid] = s ? { ...s } : s;
                        }
                        sb.settlements = {
                            ...sb.settlements,
                            byId: nextSetById,
                            byTerritoryId: { ...(sb.settlements.byTerritoryId || {}) },
                            byFactionId: { ...(sb.settlements.byFactionId || {}) },
                        };
                    }
                    state.totalWarSandbox = sb;
                }
                syncMacroStatesFromTacticalTiles(state, nowMs);
            }
        }
    }

    // 5. 移交叛变飞地内的坐标建筑 (worldSites)，并保证叛军拥有自己的司令部主城与物资仓库！
    const sites = cloneWorldSitesForMutation(state.worldSites);
    let hasRebelCity = false;
    let hasRebelWarehouse = false;
    let flippedSiteCount = 0;

    for (const id in sites.byId) {
        if (!Object.hasOwn(sites.byId, id)) continue;
        const s = sites.byId[id];
        if (!s || s.ownerFactionId !== parentFactionId) continue;
        // 绝不直接抢走母国首都主城本身（保持母国核心仍能抵抗内战）
        if (s.kind === WORLD_SITE_KINDS.CITY && s.isCapital) continue;
        const dist = Math.hypot(s.planeX - epicenter.x, s.planeY - epicenter.y);
        if (dist <= enclaveRadiusPlane || s.id === epicenter.anchorSite?.id) {
            sites.byId[id] = {
                ...s,
                ownerFactionId: rebelId,
                isCapital: s.kind === WORLD_SITE_KINDS.CITY && !hasRebelCity,
                capturedAtMs: nowMs,
            };
            if (s.kind === WORLD_SITE_KINDS.CITY) {
                if (!hasRebelCity) {
                    epicenter.x = Number(s.planeX.toFixed(5));
                    epicenter.y = Number(s.planeY.toFixed(5));
                }
                hasRebelCity = true;
            }
            if (s.kind === WORLD_SITE_KINDS.MATERIAL_WAREHOUSE || s.kind === WORLD_SITE_KINDS.SUPPLY_DEPOT) {
                hasRebelWarehouse = true;
            }
            flippedSiteCount += 1;
        }
    }

    if (!hasRebelCity) {
        const citySeq = sites.nextSiteSeq ?? 1;
        sites.nextSiteSeq = citySeq + 1;
        const hqId = `site:city:rebel_${seq}_${citySeq}`;
        const cleanHqSpot = findNonOverlappingSiteSpot(state, {
            factionId: rebelId,
            kind: WORLD_SITE_KINDS.CITY,
            siteId: hqId,
            isCapital: true,
            desiredX: epicenter.x,
            desiredY: epicenter.y,
            existingSites: Object.values(sites.byId),
            requireOwnership: false,
            allowExactDesired: true,
            allowOccupyFarmland: true,
            startRingWorld: 2.2,
            maxRingWorld: 10.0,
            ringStepWorld: 0.9,
            angleSeed: citySeq,
        });
        const [hqX, hqY] = cleanHqSpot || [epicenter.x, epicenter.y];
        epicenter.x = Number(hqX.toFixed(5));
        epicenter.y = Number(hqY.toFixed(5));
        sites.byId[hqId] = {
            id: hqId,
            kind: WORLD_SITE_KINDS.CITY,
            name: `${rebelName}司令部`,
            enName: `${rebelName} HQ`,
            planeX: Number(hqX.toFixed(5)),
            planeY: Number(hqY.toFixed(5)),
            regionId: epicenter.anchorSite?.regionId || null,
            ownerFactionId: rebelId,
            level: 1,
            isCapital: true,
            population: 180000,
            moneyYield: 42,
            status: 'operational',
            buildProgress: 1,
            materialsDelivered: 0,
            materialsRequired: 0,
            hp: SITE_MAX_HP_MAP[WORLD_SITE_KINDS.CITY] ?? 600,
            maxHp: SITE_MAX_HP_MAP[WORLD_SITE_KINDS.CITY] ?? 600,
            builtAtMs: nowMs,
        };
        hasRebelCity = true;
    }

    if (!hasRebelWarehouse) {
        const whSeq = sites.nextSiteSeq ?? 1;
        sites.nextSiteSeq = whSeq + 1;
        const whId = `site:${WORLD_SITE_KINDS.MATERIAL_WAREHOUSE}:${String(whSeq).padStart(4, '0')}`;
        const cleanWhSpot = findNonOverlappingSiteSpot(state, {
            factionId: rebelId,
            kind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
            siteId: whId,
            desiredX: epicenter.x,
            desiredY: epicenter.y,
            existingSites: Object.values(sites.byId),
            requireOwnership: false,
            allowExactDesired: false,
            startRingWorld: 3.4,
            maxRingWorld: 9.0,
            ringStepWorld: 0.85,
            angleSeed: whSeq,
        });
        const [wx, wy] = cleanWhSpot || clampToPassablePlanePoint(state.campaignMap, epicenter.x + 0.024, epicenter.y + 0.018);
        sites.byId[whId] = {
            id: whId,
            kind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
            name: `${rebelName}·建材仓库`,
            enName: `${rebelName} Warehouse`,
            planeX: Number(wx.toFixed(5)),
            planeY: Number(wy.toFixed(5)),
            regionId: epicenter.anchorSite?.regionId || null,
            ownerFactionId: rebelId,
            level: 1,
            isCapital: false,
            status: 'operational',
            buildProgress: 1,
            materialsDelivered: 0,
            materialsRequired: 0,
            hp: SITE_MAX_HP_MAP[WORLD_SITE_KINDS.MATERIAL_WAREHOUSE] ?? 280,
            maxHp: SITE_MAX_HP_MAP[WORLD_SITE_KINDS.MATERIAL_WAREHOUSE] ?? 280,
            builtAtMs: nowMs,
        };
    }

    sites.revision = (Number(sites.revision) || 0) + 1;
    state.worldSites = sites;
    if (state.pixelSandboxEnabled) {
        syncSovereigntyFromWorldSites(state);
    }

    // 6. 实时战场单位倒戈（BattlefieldSimulation）：哗变军团 + 飞地周边官兵/工人/民兵/群众即刻换旗！
    let defectedUnits = 0;
    if (sim) {
        const parentFIdx = sim.factionIdxById?.get(parentFactionId);
        const rebelFIdx = sim.registerFaction(rebelId);
        if (parentFIdx !== undefined && rebelFIdx >= 0) {
            const candidates = [];
            for (let i = 0; i < sim.capacity; i += 1) {
                if (!sim.alive[i] || sim.factionIdx[i] !== parentFIdx) continue;
                const inMutinyCorps = epicenter.mutinyCorpsId !== null && sim.corpsId[i] === epicenter.mutinyCorpsId;
                const d = Math.hypot(sim.x[i] - epicenter.x, sim.y[i] - epicenter.y);
                candidates.push({ idx: i, inMutinyCorps, d, role: sim.role[i] });
            }
            candidates.sort((a, b) => (Number(b.inMutinyCorps) - Number(a.inMutinyCorps)) || (a.d - b.d));

            const targetDefects = Math.max(12, Math.min(Math.floor(candidates.length * 0.42), 34));
            for (let k = 0; k < candidates.length && defectedUnits < targetDefects; k += 1) {
                const c = candidates[k];
                const shouldDefect = c.inMutinyCorps
                    || c.d <= enclaveRadiusPlane * 1.15
                    || defectedUnits < 12;
                if (!shouldDefect) continue;
                const idx = c.idx;
                if (typeof sim.setUnitFaction === 'function') {
                    sim.setUnitFaction(idx, rebelFIdx);
                } else {
                    sim.factionIdx[idx] = rebelFIdx;
                }
                sim.corpsId[idx] = -1;
                sim.orderMode[idx] = UNIT_ORDER_MODES.LOOSE_PATROL;
                sim.homeX[idx] = epicenter.x;
                sim.homeY[idx] = epicenter.y;
                sim.morale[idx] = 0.96;
                sim.encircled[idx] = 0;
                const spec = ROLE_SPEC_BY_CODE[sim.role[idx]];
                if (spec?.maxAmmo) {
                    sim.ammo[idx] = Math.max(sim.ammo[idx], Math.round(spec.maxAmmo * 0.85));
                }
                // 将较远抽调倒戈的兵力直接集结到起义据点周边（视觉上呈现起义聚众！）
                if (c.d > enclaveRadiusPlane * 1.35) {
                    const ang = (k * 2.399) % (Math.PI * 2);
                    const rad = 0.008 + (k % 5) * 0.004;
                    const [nx, ny] = clampToPassablePlanePoint(
                        state.campaignMap,
                        epicenter.x + Math.cos(ang) * rad,
                        epicenter.y + Math.sin(ang) * rad,
                    );
                    sim.x[idx] = nx;
                    sim.y[idx] = ny;
                    sim.prevX[idx] = nx;
                    sim.prevY[idx] = ny;
                    sim.goalX[idx] = nx;
                    sim.goalY[idx] = ny;
                }
                defectedUnits += 1;
            }

            // 如果哗变的整个军团倒戈，注销母国旧军团记录，避免幽灵军团指针
            if (epicenter.mutinyCorpsId !== null && sim.corpsById?.has(epicenter.mutinyCorpsId)) {
                sim.corpsById.delete(epicenter.mutinyCorpsId);
            }

            // 确保新叛军至少有基本社会班底（工人 + 群众 + 自治民兵）以维持活态循环
            const ensureRoleMin = (roleCode, minCount) => {
                let cur = 0;
                for (let i = 0; i < sim.capacity; i += 1) {
                    if (sim.alive[i] && sim.factionIdx[i] === rebelFIdx && sim.role[i] === roleCode) cur += 1;
                }
                for (let n = cur; n < minCount; n += 1) {
                    const ang = (n * 1.9 + seq) % (Math.PI * 2);
                    sim.spawnUnit({
                        factionId: rebelId,
                        role: roleCode,
                        x: epicenter.x + Math.cos(ang) * 0.012,
                        y: epicenter.y + Math.sin(ang) * 0.012,
                        homeX: epicenter.x,
                        homeY: epicenter.y,
                        campaignMap: state.campaignMap,
                    });
                    defectedUnits += 1;
                }
            };
            ensureRoleMin(BATTLEFIELD_ROLES.WORKER, 4);
            ensureRoleMin(BATTLEFIELD_ROLES.CIVILIAN, 6);
            ensureRoleMin(BATTLEFIELD_ROLES.MILITIA, 5);
            ensureRoleMin(BATTLEFIELD_ROLES.RIFLEMAN, 6);

            // 若母国某常规军团原属叛军，剔除叛变成员后重算计数
            sim.corpsById?.forEach((corps) => {
                if (corps.factionId !== parentFactionId) return;
                if (!hasCorpsCaptain(sim, corps)) replaceCorpsCaptain(sim, corps);
            });

            sim.summaryRevision += 1;
        }
    }

    // 7. 叛军与原母国立即爆发内战状态 (WAR)！（确保 diplomacy 容器可写）
    if (state.totalWarSandbox) {
        const sb = Object.isFrozen(state.totalWarSandbox) ? { ...state.totalWarSandbox } : state.totalWarSandbox;
        if (sb.diplomacy && Object.isFrozen(sb.diplomacy)) {
            sb.diplomacy = {
                ...sb.diplomacy,
                relations: { ...(sb.diplomacy.relations || {}) },
                warGoals: { ...(sb.diplomacy.warGoals || {}) },
                recentEvents: Array.isArray(sb.diplomacy.recentEvents) ? [...sb.diplomacy.recentEvents] : [],
            };
        }
        state.totalWarSandbox = sb;
    }
    escalateHostilitiesToWar(state, rebelId, parentFactionId, {
        nowMs,
        reason: `rebellion_${resolvedType}`,
    });

    // 8. 触发回调（供 AIServiceController 立刻绑定继承的原阵营 AI 指挥端点）
    if (typeof onFactionSpawned === 'function') {
        onFactionSpawned({
            rebelFactionId: rebelId,
            parentFactionId,
            inheritedAiEndpointFrom: inheritedFrom,
            rebellionType: resolvedType,
            rebelName,
        });
    }

    // 9. 播报戏剧化世界事件、实况气泡与编年史里程碑
    const title = resolvedType === REBELLION_TYPES.MILITARY_MUTINY
        ? `前线哗变叛乱：${rebelName} 倒戈独立！`
        : (resolvedType === REBELLION_TYPES.CIVIL_UPRISING
            ? `揭竿起义分裂：${rebelName} 宣布脱离 ${parent.name || parentFactionId}！`
            : `疆域分裂独立：${rebelName} 自 ${parent.name || parentFactionId} 割据建政！`);
    const summary = `因${reasonText}，${rebelName} 率 ${defectedUnits} 名倒戈兵民与 ${flippedSiteCount} 座设施宣布独立并展开内战（已继承 ${parent.name || parentFactionId} 的 AI 指挥端点）。`;

    queueWorldEvent(state, {
        category: 'crisis',
        severity: 'critical',
        factionIds: [rebelId, parentFactionId],
        dedupeKey: `rebellion:${rebelId}`,
        watchPriority: 96,
        title,
        summary,
    });
    recordBroadcastBubble(state, {
        category: BROADCAST_CATEGORIES.CRISIS || 'crisis',
        factionId: rebelId,
        title,
        summary,
        nowMs,
    });
    recordChronicleMilestone(state, {
        dedupeKey: `rebellion:${rebelId}`,
        category: CHRONICLE_CATEGORIES.DIPLOMACY || 'diplomacy',
        severity: 'critical',
        title,
        summary,
        factionIds: [rebelId, parentFactionId],
    });

    return {
        ok: true,
        rebelFactionId: rebelId,
        rebelFaction,
        parentFactionId,
        inheritedAiEndpointFrom: inheritedFrom,
        rebellionType: resolvedType,
        epicenter: [epicenter.x, epicenter.y],
        paintedCells,
        flippedSiteCount,
        defectedUnits,
        reason: reasonText,
    };
}

/**
 * 1 Hz 周期步进：检测被压制叛军并自动收编余部为友军，更新稳定度/动荡度并在压力爆表时自动触发叛变与分裂！
 */
export function processRebellionSchismTick(state, sim, deltaMs, { onFactionSpawned = null } = {}) {
    if (!state?.factions || !state.pixelSandboxEnabled || !Number.isFinite(deltaMs) || deltaMs <= 0) {
        return [];
    }
    const dtSec = Math.min(5, deltaMs / 1000);
    const nowMs = Number(state.simulationTimeMs) || 0;
    const spawned = [];

    // 先检查是否有叛军已被压制，自动将其剩余兵力整编转化为友军！
    suppressDefeatedRebels(state, sim, nowMs);

    const factionIds = Object.keys(state.factions);
    for (let i = 0; i < factionIds.length; i += 1) {
        const fid = factionIds[i];
        const faction = state.factions[fid];
        if (!faction || faction.isDefeated || Object.isFrozen(faction)) continue;

        const risk = evaluateFactionRebellionRisk(state, sim, fid);
        const nextUnrest = clamp(risk.unrest + risk.pressurePerSec * dtSec, 0, 100);
        const targetStability = clamp(100 - nextUnrest * 0.88, 6, 100);
        const nextStability = clamp(risk.stability + (targetStability - risk.stability) * Math.min(1, dtSec * 0.24), 0, 100);

        faction.unrest = Number(nextUnrest.toFixed(1));
        faction.stability = Number(nextStability.toFixed(1));

        // 严格极端危机闸门：必须同时满足长时间保护/冷却期、极高动荡(>=92)且极低稳定(<=16)且叠加多重重大危机才自动叛变！
        const lastRebAt = Number(faction.lastRebellionAtMs) || 0;
        const cooledDown = lastRebAt <= 0 ? (nowMs >= AUTO_REBELLION_GRACE_MS) : (nowMs - lastRebAt >= REBELLION_COOLDOWN_MS);
        const isExtremeCollapse = nextUnrest >= AUTO_REBELLION_MIN_UNREST
            && nextStability <= AUTO_REBELLION_MAX_STABILITY
            && (risk.severeCrisisCount >= AUTO_REBELLION_MIN_SEVERE_FACTORS || (nextUnrest >= 97 && nextStability <= 10));
        const canSplit = cooledDown
            && isExtremeCollapse
            && risk.totalUnits >= MIN_PARENT_UNITS_FOR_AUTO_REBELLION
            && countAliveFactions(state) < MAX_TOTAL_ALIVE_FACTIONS
            && countActiveChildrenOf(state, fid) < MAX_REBEL_CHILDREN_PER_PARENT;

        if (canSplit) {
            const res = triggerFactionRebellion(state, sim, fid, {
                rebellionType: risk.recommendedType,
                cause: risk.reason,
                nowMs,
                onFactionSpawned,
            });
            if (res.ok) {
                spawned.push(res);
            }
        }
    }

    return spawned;
}
