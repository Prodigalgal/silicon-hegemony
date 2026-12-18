import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { isAtWar } from '../../diplomacySystem.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { computeAirbaseRunwayPlan } from './airbaseRunwayGeometry.js';
import { getStrategicRunwayRemaining } from '../../missions/airNaval/airMissionMotion.js';
import { RESOURCE_TYPES } from '../../economyResourceCatalog.js';
import { readAirfieldStoresBalance } from '../../airfieldInventory.js';
import { getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';

export const MAX_ACTIVE_SORTIES = 18;

export const MAX_SORTIES_PER_AIRBASE = 3;

/** 每架次返场整备需要从基地仓库领取的油料与弹药（年度 3 现代 / 4 硅基）。 */
export const SORTIE_REARM_COST_MODERN = Object.freeze({ fuel: 6, ammunition: 4 });
export const SORTIE_REARM_COST_SILICON = Object.freeze({ fuel: 7, ammunition: 5 });

export function getSortieRearmCost(eraIndex = 3) {
    return eraIndex >= 4 ? SORTIE_REARM_COST_SILICON : SORTIE_REARM_COST_MODERN;
}

// 机场跑道统一最小起飞冷却时间（秒）：同一座空军基地起飞任意无人机/运输机/空降机后必须等待跑道整备完毕！
export const AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC = 8.0;

// 复用防空雷达空中目标表池（消除 20 Hz 每步新建数组与对象 GC）
export const _airTargetsScratch = [];

export function getAirbaseRunwayCooldownRemaining(sim, siteId) {
    if (!sim || !siteId) return 0;
    const readyAt = sim._airbaseLaunchReadyAtBySiteId?.get(siteId) || 0;
    const rem = readyAt - (sim.simTimeSec || 0);
    return rem > 0 ? Math.round(rem * 100) * 0.01 : 0;
}

export function checkAirbaseRunwayReady(sim, siteId, state = null) {
    const occupied = getStrategicRunwayRemaining(state, siteId);
    if (occupied > 0.01) {
        return { ok: false, reason: 'runway_occupied', remainingSec: occupied,
            error: `机场跑道正在执行起降（预计 ${occupied.toFixed(1)} 秒后开放）。` };
    }
    const remainingSec = getAirbaseRunwayCooldownRemaining(sim, siteId);
    if (remainingSec > 0.01) {
        return {
            ok: false,
            reason: 'runway_cooldown',
            remainingSec,
            error: `机场跑道起飞冷却中（剩余 ${remainingSec.toFixed(1)} 秒），请稍候或选择其他空闲机场！`,
        };
    }
    return { ok: true, remainingSec: 0 };
}

export function markAirbaseRunwayUsed(sim, siteId, cooldownSec = AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC) {
    if (!sim || !siteId) return;
    if (!sim._airbaseLaunchReadyAtBySiteId) {
        sim._airbaseLaunchReadyAtBySiteId = new Map();
    }
    const cd = Math.max(1.0, Number(cooldownSec) || AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC);
    sim._airbaseLaunchReadyAtBySiteId.set(siteId, (sim.simTimeSec || 0) + cd);
}

export function normalizeAngle(rad) {
    let a = rad;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

export function findNearestFriendlyAirbaseSite(state, factionId, x, y) {
    const byId = state?.worldSites?.byId;
    if (!byId || !factionId) return null;
    let best = null;
    let bestD = Infinity;
    for (const sid in byId) {
        if (!Object.hasOwn(byId, sid)) continue;
        const s = byId[sid];
        if (!s || s.ownerFactionId !== factionId || s.kind !== WORLD_SITE_KINDS.AIRBASE) continue;
        if (s.status === 'constructing' || s.status === 'ruined') continue;
        const d = Math.hypot(s.planeX - x, s.planeY - y);
        if (d < bestD) {
            bestD = d;
            best = s;
        }
    }
    return best;
}

/**
 * 为敌对势力寻找最高价值的对地打击目标（优先敌方火炮/坦克/防空阵地/军工厂/密集敌群/敌方主城）。
 */
export function pickAirStrikeTarget(sim, state, factionId, originX, originY, maxRange = 0.56) {
    const fIdx = sim.factionIdxById.get(factionId);
    const warBits = fIdx !== undefined && sim.warMask ? sim.warMask[fIdx] : 0;
    if (!warBits && !state?.factions) return null;

    let bestTarget = null;
    let bestScore = -Infinity;

    // 1. 优先搜索射程内的敌方高价值活体装甲/火炮/防空/军团集群
    const loopLen = sim.aliveListLen > 0 ? sim.aliveListLen : sim.capacity;
    const useCompact = sim.aliveListLen > 0;
    for (let ai = 0; ai < loopLen; ai += 1) {
        const u = useCompact ? sim.aliveIndices[ai] : ai;
        if (!sim.alive[u]) continue;
        const uFIdx = sim.factionIdx[u];
        if ((warBits & (1 << uFIdx)) === 0) continue;
        const r = sim.role[u];
        if (r === BATTLEFIELD_ROLES.CIVILIAN || r === BATTLEFIELD_ROLES.WORKER) continue;
        const d = Math.hypot(sim.x[u] - originX, sim.y[u] - originY);
        if (d > maxRange) continue;
        const roleBonus = r === BATTLEFIELD_ROLES.ARTILLERY
            ? 2.2
            : (r === BATTLEFIELD_ROLES.SAM_VEHICLE
                ? 2.15
                : (r === BATTLEFIELD_ROLES.AA_VEHICLE
                    ? 2.0
                    : (r === BATTLEFIELD_ROLES.TANK
                        ? 1.8
                        : (r === BATTLEFIELD_ROLES.CHARIOT ? 1.65 : (r === BATTLEFIELD_ROLES.CAPTAIN ? 1.6 : 1.0)))));
        const score = roleBonus - d * 2.2;
        if (score > bestScore) {
            bestScore = score;
            bestTarget = {
                x: sim.x[u],
                y: sim.y[u],
                unitIdx: u,
                siteId: null,
            };
        }
    }

    // 2. 搜索敌方高价值军事设施（兵工厂/防空阵地/空军基地/主城）
    const byId = state?.worldSites?.byId;
    if (byId) {
        const maxRangeSq = maxRange * maxRange;
        for (const sid in byId) {
            if (!Object.hasOwn(byId, sid)) continue;
            const s = byId[sid];
            if (!s || !s.ownerFactionId || s.ownerFactionId === factionId || s.status === 'ruined') continue;
            if (s.kind === WORLD_SITE_KINDS.FARMLAND) continue;
            const sFIdx = sim.factionIdxById.get(s.ownerFactionId);
            if (sFIdx !== undefined && sim.warMask) {
                if ((warBits & (1 << sFIdx)) === 0) continue;
            } else if (!isAtWar(state, factionId, s.ownerFactionId)) {
                continue;
            }
            const dx = s.planeX - originX;
            const dy = s.planeY - originY;
            const d2 = dx * dx + dy * dy;
            if (d2 > maxRangeSq) continue;
            const d = Math.sqrt(d2);
            const siteVal = s.kind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE
                ? 2.15
                : (s.kind === WORLD_SITE_KINDS.AA_MG_TURRET
                    ? 2.0
                    : (s.kind === WORLD_SITE_KINDS.MILITARY_FACTORY || s.kind === WORLD_SITE_KINDS.AIRBASE
                        ? 2.05
                        : (s.kind === WORLD_SITE_KINDS.CITY ? 1.85 : 1.35)));
            const score = siteVal - d * 2.1;
            if (score > bestScore) {
                bestScore = score;
                bestTarget = {
                    x: s.planeX,
                    y: s.planeY,
                    unitIdx: -1,
                    siteId: s.id,
                };
            }
        }
    }
    return bestTarget;
}

/**
 * 从指定空军基地跑道直接起飞 1~2 架武装攻击无人机奔袭打击目标！
 */
export function dispatchAirbaseDroneSortie(sim, state, factionId, {
    airbaseSite = null,
    targetX = null,
    targetY = null,
    targetUnitIdx = -1,
    targetSiteId = null,
    count = 1,
    ignoreRunwayCooldown = false,
} = {}) {
    if (!sim || !state?.worldSites?.byId || !factionId) {
        return { ok: false, error: '缺少战场或空军基地上下文' };
    }
    if (!Array.isArray(sim.airSorties)) sim.airSorties = [];
    if (sim.airSorties.length >= MAX_ACTIVE_SORTIES) {
        return { ok: false, error: '全图空域无人机编队已达上限' };
    }

    let base = airbaseSite;
    if (!base) {
        const byId = state.worldSites.byId;
        let fallbackBase = null;
        for (const sid in byId) {
            if (!Object.hasOwn(byId, sid)) continue;
            const s = byId[sid];
            if (s && s.ownerFactionId === factionId && s.kind === WORLD_SITE_KINDS.AIRBASE && s.status !== 'constructing' && s.status !== 'ruined') {
                if (!fallbackBase) fallbackBase = s;
                if (ignoreRunwayCooldown || checkAirbaseRunwayReady(sim, s.id, state).ok) {
                    base = s;
                    break;
                }
            }
        }
        if (!base) base = fallbackBase;
    }
    if (!base) return { ok: false, error: '该势力尚无已完工的空军基地跑道' };

    if (!ignoreRunwayCooldown) {
        const rwCheck = checkAirbaseRunwayReady(sim, base.id, state);
        if (!rwCheck.ok) return rwCheck;
    }

    let tx = Number(targetX);
    let ty = Number(targetY);
    let tUnit = targetUnitIdx;
    let tSite = targetSiteId;
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
        const picked = pickAirStrikeTarget(sim, state, factionId, base.planeX, base.planeY);
        if (!picked) return { ok: false, error: '航程内暂无可打击敌方目标' };
        tx = picked.x;
        ty = picked.y;
        tUnit = picked.unitIdx;
        tSite = picked.siteId;
    }

    const fIdx = sim.registerFaction(factionId);
    const fEra = getFactionEraIndex(state.factions?.[factionId], 3);
    const isSilicon = fEra >= 4;
    const spawnNum = Math.max(1, Math.min(3, Math.floor(count)));
    const created = [];

    // 出击即整备：机库必须先从基地所在城区仓库领足油料与空对地弹药，仓库空虚则拒绝起飞。
    // 无归属城区的孤立机场（如战役剧本临时跑道）不做库存拦截，但返场整备同样需要仓库。
    const rearmCost = getSortieRearmCost(fEra);
    const depot = getSettlementCargoEndpoint(state, base.regionId);
    if (depot && depot.territory.owner === factionId) {
        const stock = depot.settlement.storage || {};
        if (readAirfieldStoresBalance(stock, fEra) < rearmCost.ammunition * spawnNum) {
            return { ok: false, error: '空军基地弹药储备不足，需补给车队运抵' };
        }
        if ((Number(stock[RESOURCE_TYPES.FUEL]) || 0) < rearmCost.fuel * spawnNum) {
            return { ok: false, error: '空军基地油料储备不足，需补给车队运抵' };
        }
    }

    const takeoffPlan = computeAirbaseRunwayPlan(base, state.campaignMap, tx, ty, { forTakeoff: true });
    for (let k = 0; k < spawnNum && sim.airSorties.length < MAX_ACTIVE_SORTIES; k += 1) {
        const offSign = k === 0 ? 0 : (k % 2 === 1 ? -1 : 1);
        const startYaw = takeoffPlan ? takeoffPlan.runwayHeadingWorldYaw : Math.atan2(tx - base.planeX, ty - base.planeY);
        const slotPlan = k === 0
            ? takeoffPlan
            : computeAirbaseRunwayPlan(base, state.campaignMap, tx, ty, {
                forTakeoff: true,
                lateralOffsetLocalZ: offSign * 0.045,
            });
        const sx = slotPlan ? slotPlan.startPt[0] : base.planeX;
        const sy = slotPlan ? slotPlan.startPt[1] : base.planeY;
        const liftoffX = slotPlan ? slotPlan.liftoffPt[0] : base.planeX + Math.sin(startYaw) * 0.018;
        const liftoffY = slotPlan ? slotPlan.liftoffPt[1] : base.planeY + Math.cos(startYaw) * 0.018;
        const perpX = Math.cos(startYaw) * offSign * 0.004;
        const perpY = -Math.sin(startYaw) * offSign * 0.004;
        const maxHp = isSilicon ? 155 : 115;
        const sortie = {
            id: sim.nextAirSortieId,
            factionId,
            factionIdx: fIdx,
            eraIndex: fEra,
            kind: isSilicon ? 'silicon_ucav' : 'strike_drone',
            airbaseSiteId: base.id,
            homeX: base.planeX,
            homeY: base.planeY,
            takeoffStartX: sx,
            takeoffStartY: sy,
            takeoffEndX: liftoffX,
            takeoffEndY: liftoffY,
            ...(base.runway && slotPlan ? { takeoffRunwayPlan: slotPlan } : {}),
            landingPlan: null,
            rolloutHoldSec: 0,
            targetX: tx + perpX * 1.4,
            targetY: ty + perpY * 1.4,
            targetUnitIdx: tUnit,
            targetSiteId: tSite,
            x: sx,
            y: sy,
            z: 0.0005,
            prevX: sx,
            prevY: sy,
            prevZ: 0.0005,
            vx: 0,
            vy: 0,
            vz: 0,
            yaw: startYaw,
            prevYaw: startYaw,
            pitch: 0,
            roll: 0,
            speed: isSilicon ? 0.024 : 0.020, // 无人机速度再慢 50%（0.048/0.040 -> 0.024/0.020），略快于运输机 0.0175，俯冲投弹轨迹清晰可赏！
            state: 'takeoff', // 'takeoff' | 'ingress' | 'attack_run' | 'egress' | 'landing' | 'rollout' | 'rearming' | 'crashing'
            stateAgeSec: 0,
            fireCooldownSec: 0.25,
            ammoLeft: isSilicon ? 4 : 3,
            passesLeft: isSilicon ? 3 : 2,
            // 满油出击；航时按燃料消耗推进，耗尽必须返场整备再出动。
            fuelLeft: 1,
            fuelBurnPerSec: isSilicon ? 0.0105 : 0.0125,
            rearmCost,
            rearmWaitSec: 0,
            rearmRetrySec: 0,
            hp: maxHp,
            maxHp,
            evadePhase: (sim.nextAirSortieId * 1.73) % (Math.PI * 2),
            createdAtSec: sim.simTimeSec,
        };
        sim.nextAirSortieId += 1;
        sim.airSorties.push(sortie);
        created.push(sortie);
    }

    if (created.length > 0 && !ignoreRunwayCooldown) {
        markAirbaseRunwayUsed(sim, base.id, AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC);
    }
    sim.summaryRevision += 1;
    return { ok: created.length > 0, sorties: created, sortie: created[0] || null };
}
