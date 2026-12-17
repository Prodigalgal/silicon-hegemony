import { WORLD_SITE_KINDS } from '../../game/sovereignty/worldSiteCatalog.js';
import { shouldPlanFactionLocally } from '../policy/aiControlSwitches.js';
import { constructionCommitments } from '../../game/battlefield/logistics/constructionCommitments.js';
import { getSettlementCargoEndpoint } from '../../game/battlefield/logistics/settlementCargo.js';
import { BROADCAST_CATEGORIES } from '../../game/broadcastBubbles.js';
import { SANDBOX_POSTURES } from './sandboxStrategicAi.js';
import { getFactionEraIndex } from '../../game/eraCatalog.js';
import { findVehicleProductionSite, getFactionVehicleAvailability, getTransportVehicleProfile, queueTransportVehicleBuild } from '../../game/battlefield/transportFleet.js';
import { launchMissileFromSilo } from '../../game/battlefield/airSortieSim.js';
import { collectOperationalDocks, findNearestOperationalAirbase } from '../../game/battlefield/logistics/logisticsFacilities.js';
import { findContinuousLandPath } from '../../game/battlefield/continuousPathfinding.js';
import { findDockToIslandSeaRoute } from '../../game/battlefield/logistics/troopFerry.js';
import { emitThrottledStrategicBubble } from '../../game/battlefield/doctrine/strategicBroadcast.js';

export function stepAiTransportVehicleProduction(sim, state, fid, sit, ownSites = null) {
    if (!sim || !state || !fid || !sit || !shouldPlanFactionLocally(state, fid)) return false;
    const faction = state.factions[fid];
    if (faction.isDefeated) return false;
    const cash = (Number(faction.money) || 0) - Math.max(0, Number(faction.reservedMoney) || 0);
    const era = getFactionEraIndex(faction, 3);
    const sites = ownSites ?? Object.values(state.worldSites?.byId ?? {}).filter(site => site?.ownerFactionId === fid);
    let committed;

    function produce(mode, desired, reserve) {
        const available = getFactionVehicleAvailability(sim, fid, mode);
        if (available.building || available.total >= desired) return false;
        const profile = getTransportVehicleProfile(mode, era);
        if (era < profile.unlockEra || cash < profile.cost + reserve) return false;
        for (const site of sites) {
            if (!site || !findVehicleProductionSite(state, fid, mode, { siteId: site.id })) continue;
            const endpoint = getSettlementCargoEndpoint(state, site.regionId);
            if (!endpoint) continue;
            // Already-loaded materials are absent from storage. Only unpaid
            // construction deliveries, including today's new site, compete here.
            committed ??= constructionCommitments(state, sim, sites, state.battlefieldSummary, sites);
            const pending = committed.get(site.regionId);
            if (!Object.entries(profile.materials).every(([key, amount]) =>
                (endpoint.settlement.storage[key] ?? 0) >= amount + (pending?.[key] ?? 0))) continue;
            // The common order path verifies research, charges this town and
            // the treasury, and starts a timed, crew-managed production order.
            return queueTransportVehicleBuild(sim, state, fid, mode, { siteId: site.id }).ok;
        }
        return false;
    }

    const multiCity = (sit.ownCitiesCount ?? 1) >= 2;
    const atWar = sit.warEnemies?.length > 0;
    const hasFacility = kind => sites.some(site => site.kind === kind && site.status === 'operational' && (site.hp ?? 1) > 0);
    if (produce('road', 1, 40)) return true;
    if (hasFacility(WORLD_SITE_KINDS.NAVAL_BASE) && produce('sea', atWar || multiCity ? 3 : 2, 40)) return true;
    if (era >= 3 && hasFacility(WORLD_SITE_KINDS.AIRBASE) && produce('air', atWar ? 3 : 2, 90)) return true;
    if (era >= 2 && sim.railCorridors?.some(rc => rc?.factionId === fid && rc.status === 'operational')
        && produce('rail', 2, 110)) return true;
    return produce('road', multiCity ? 3 : 2, 70);
}

/**
 * AI 战时战略导弹井发射调度：瞄准敌方最高价值枢纽/导弹井/军工厂/防空阵地发射远程高抛弹道导弹并播报战况！
 */
export function stepAiMissileSiloOperations(sim, state, fid, sit) {
    if (!sim || !state || !fid || !sit) return false;
    if (!sit.warEnemies || sit.warEnemies.length === 0 || !sit.priorityTargets || sit.priorityTargets.length === 0) return false;
    if (!sim._lastAiMissileSecByFaction) sim._lastAiMissileSecByFaction = {};
    const lastSec = sim._lastAiMissileSecByFaction[fid] ?? -999;
    if (sim.simTimeSec - lastSec < 12.0) return false;

    const byId = state.worldSites?.byId || {};
    const silos = [];
    if (sim._siteIndex?.ref === byId && sim._siteIndex.rev === (Number(state.worldSites?.revision) || 0) && Array.isArray(sim._siteIndex.missileSilos)) {
        for (let i = 0; i < sim._siteIndex.missileSilos.length; i += 1) {
            const s = sim._siteIndex.missileSilos[i];
            if (s && s.ownerFactionId === fid) silos.push(s);
        }
    } else {
        for (const sid in byId) {
            if (!Object.hasOwn(byId, sid)) continue;
            const s = byId[sid];
            if (s && s.ownerFactionId === fid && s.kind === WORLD_SITE_KINDS.MISSILE_SILO && s.status !== 'constructing' && s.status !== 'ruined') {
                silos.push(s);
            }
        }
    }
    if (silos.length === 0) return false;

    const target = sit.priorityTargets[0];
    if (!target || !Array.isArray(target.pos)) return false;
    let launched = 0;
    for (let i = 0; i < silos.length; i += 1) {
        const res = launchMissileFromSilo(sim, state, silos[i], target.pos[0], target.pos[1]);
        if (res.ok) launched += 1;
    }
    if (launched > 0) {
        sim._lastAiMissileSecByFaction[fid] = sim.simTimeSec;
        emitThrottledStrategicBubble(sim, state, fid, {
            title: '战略导弹打击',
            text: `【${sit.personality.labelZh}】导弹发射井点火起竖，向敌方${target.name || '核心枢纽'}齐射 ${launched} 枚远程弹道导弹！`,
            category: BROADCAST_CATEGORIES.COMBAT,
            priority: 82,
            minIntervalSec: 16,
        });
        return true;
    }
    return false;
}

/**
 * AI 战时自主空降突击调度（Era 3+）：
 * 拥有已完工空军基地 + 空闲运输机 + 足够预备步兵时，主动发起敌后伞兵空降突袭（优先跨海岛屿、山脉纵深或敌方兵工厂/弹药库/城市侧翼）！
 */
export function stepAiParatrooperOperations(sim, state, fid, sit, fTotals) {
    if (!sim || !state || !fid || !sit || !fTotals) return false;
    const eraIndex = Number.isFinite(sit.eraIndex) ? sit.eraIndex : getFactionEraIndex(state.factions?.[fid], 3);
    if (eraIndex < 3) return false;
    if (!sit.warEnemies || sit.warEnemies.length === 0 || !sit.priorityTargets || sit.priorityTargets.length === 0) return false;
    if (sit.posture === SANDBOX_POSTURES.RECOVERY) return false;
    if ((fTotals.regulars || 0) < 10) return false;

    if (!sim._lastAiParatroopSecByFaction) sim._lastAiParatroopSecByFaction = {};
    const lastSec = sim._lastAiParatroopSecByFaction[fid] ?? -999;
    const cooldown = (sit.personality?.profile?.aggression || 1.0) >= 1.3 ? 28.0 : 38.0;
    if (sim.simTimeSec - lastSec < cooldown) return false;

    const airAvail = getFactionVehicleAvailability(sim, fid, 'air');
    if (airAvail.available <= 0) return false;

    // 防止同势力同时堆积多架空降运输机导致兵力被抽空
    const activeAirdrops = Array.isArray(sim.convoys)
        ? sim.convoys.filter((cv) => cv && cv.factionId === fid && cv.purpose === 'paratroop_drop' && cv.status !== 'returning' && cv.status !== 'crashing').length
        : 0;
    if (activeAirdrops >= 1) return false;

    const airbase = findNearestOperationalAirbase(state, fid, sit.priorityTargets[0].pos[0], sit.priorityTargets[0].pos[1]);
    if (!airbase) return false;

    // 优先挑选敌方纵深高价值目标（工业/导弹井/机场/主城），着陆点微微偏置至目标侧翼空旷陆地避免直接落进建筑实体里
    let chosenTarget = null;
    for (let i = 0; i < sit.priorityTargets.length; i += 1) {
        const tgt = sit.priorityTargets[i];
        if (!tgt || !Array.isArray(tgt.pos)) continue;
        const distFromBase = Math.hypot(tgt.pos[0] - airbase.planeX, tgt.pos[1] - airbase.planeY);
        if (distFromBase < 0.065) continue;
        chosenTarget = tgt;
        // 优先空降敌方后方高价值设施或跨海目标
        if (tgt.kind === WORLD_SITE_KINDS.MILITARY_FACTORY
            || tgt.kind === WORLD_SITE_KINDS.MISSILE_SILO
            || tgt.kind === WORLD_SITE_KINDS.AIRBASE
            || tgt.kind === WORLD_SITE_KINDS.AMMO_DEPOT
            || tgt.kind === WORLD_SITE_KINDS.CITY) {
            break;
        }
    }
    if (!chosenTarget) chosenTarget = sit.priorityTargets[0];

    const dx = chosenTarget.pos[0] - airbase.planeX;
    const dy = chosenTarget.pos[1] - airbase.planeY;
    const len = Math.max(0.001, Math.hypot(dx, dy));
    // 瞄准目标外缘侧翼约 0.022 距离处展开伞降落地集结突袭
    const dropX = Math.max(0.03, Math.min(0.97, chosenTarget.pos[0] - (dx / len) * 0.020));
    const dropY = Math.max(0.03, Math.min(0.97, chosenTarget.pos[1] - (dy / len) * 0.020));

    const maxTroops = Math.max(5, Math.min(10, Math.floor((fTotals.regulars || 10) * 0.24)));
    const res = sim.dispatchParatrooperAirdrop(state, fid, {
        targetX: dropX,
        targetY: dropY,
        maxTroops,
        minBatch: 4,
        airbaseSiteId: airbase.id,
    });
    if (res?.ok) {
        sim._lastAiParatroopSecByFaction[fid] = sim.simTimeSec;
        emitThrottledStrategicBubble(sim, state, fid, {
            title: '敌后空降突击',
            text: `【${sit.personality.labelZh}】空军运输机搭载 ${res.draftedCount || maxTroops} 名伞兵从机场起飞，奇袭空降敌方${chosenTarget.name || '纵深要害'}！`,
            category: BROADCAST_CATEGORIES.COMBAT,
            priority: 84,
            minIntervalSec: 18,
        });
        return true;
    }
    return false;
}

/**
 * AI 主动舰船运用调度（两栖跨海登陆作战 + 跨海商船贸易 + 沿海港口补给航线）：
 * 确保拥有沿海码头（NAVAL_BASE）和舰船的 AI 势力高频投入真实 3D 船只参与海运、商贸与跨岛登陆！
 */
export function stepAiNavalOperations(sim, state, fid, sit, fTotals, activeAssaults = []) {
    if (!sim || !state || !fid || !sit) return false;
    if (!sim._lastAiNavalSecByFaction) sim._lastAiNavalSecByFaction = {};
    const lastSec = sim._lastAiNavalSecByFaction[fid] ?? -999;
    if (sim.simTimeSec - lastSec < 16.0) return false;

    const ownDocks = collectOperationalDocks(state, fid);
    if (ownDocks.length === 0) return false;
    const seaAvail = getFactionVehicleAvailability(sim, fid, 'sea');
    if (seaAvail.available <= 0) return false;

    // 1. 战时跨海两栖登陆突袭：若存在陆路不通但海路可达的敌方目标，主动发兵乘船抢滩登陆！
    if (sit.warEnemies?.length > 0 && sit.priorityTargets?.length > 0 && (fTotals?.loose || 0) >= 10 && activeAssaults.length < 3) {
        const originDock = ownDocks[0];
        for (let i = 0; i < Math.min(4, sit.priorityTargets.length); i += 1) {
            const tgt = sit.priorityTargets[i];
            if (!tgt || !Array.isArray(tgt.pos)) continue;
            const landCheck = findContinuousLandPath(state.campaignMap, originDock.planeX, originDock.planeY, tgt.pos[0], tgt.pos[1], { maxExpansions: 4000 });
            if (landCheck.ok) continue;
            const seaRoute = findDockToIslandSeaRoute(state, fid, originDock.planeX, originDock.planeY, tgt.pos[0], tgt.pos[1]);
            if (!seaRoute.ok) continue;
            const assaultRes = sim.issueAssaultOrder(state, fid, tgt.pos[0], tgt.pos[1], {
                forceRatio: 0.46,
                name: `${state.factions?.[fid]?.name || fid}两栖登陆舰队`,
            });
            if (assaultRes?.ok) {
                sim._lastAiNavalSecByFaction[fid] = sim.simTimeSec;
                emitThrottledStrategicBubble(sim, state, fid, {
                    title: '两栖渡海登陆',
                    text: `【${sit.personality.labelZh}】舰船从沿海码头起航，搭载突击部队跨海抢滩直扑${tgt.name || '敌方岛屿要塞'}！`,
                    category: BROADCAST_CATEGORIES.COMBAT,
                    priority: 82,
                    minIntervalSec: 18,
                });
                return true;
            }
        }
    }

    // 2. 和平/友好跨海商船贸易：搜索同样拥有完工码头的非敌对势力，主动派出远洋商船创收！
    const activeSeaCount = Array.isArray(sim.convoys)
        ? sim.convoys.filter((cv) => cv && cv.factionId === fid && cv.mode === 'sea' && cv.status !== 'crashing').length
        : 0;
    if (activeSeaCount >= 2) return false;

    const rivals = Array.isArray(sit.rivals) ? sit.rivals : [];
    for (let r = 0; r < rivals.length; r += 1) {
        const rival = rivals[r];
        if (!rival || rival.atWar) continue;
        const partnerDocks = collectOperationalDocks(state, rival.factionId);
        if (partnerDocks.length === 0) continue;
        const tradeRes = sim.dispatchSupplyConvoy(state, fid, {
            originX: ownDocks[0].planeX,
            originY: ownDocks[0].planeY,
            targetX: partnerDocks[0].planeX,
            targetY: partnerDocks[0].planeY,
            mode: 'sea',
            purpose: 'trade',
            targetFactionId: rival.factionId,
            cargoScale: 1.2,
        });
        if (tradeRes?.ok) {
            sim._lastAiNavalSecByFaction[fid] = sim.simTimeSec;
            emitThrottledStrategicBubble(sim, state, fid, {
                title: '远洋商贸航线',
                text: `【${sit.personality.labelZh}】商船队自港口鸣笛起航，驶往 ${rival.name} 码头开展海上贸易！`,
                category: BROADCAST_CATEGORIES.ECONOMY,
                priority: 64,
                minIntervalSec: 26,
            });
            return true;
        }
    }

    // 3. 国内沿海双港航运补给：若己方拥有 >= 2 座码头，启用海运货轮在两港间高频调拨物资！
    if (!state.pixelSandboxEnabled && ownDocks.length >= 2) {
        const srcDock = ownDocks[Math.floor(sim.simTimeSec) % ownDocks.length];
        const dstDock = ownDocks[(Math.floor(sim.simTimeSec) + 1) % ownDocks.length];
        if (srcDock.id !== dstDock.id && Math.hypot(srcDock.planeX - dstDock.planeX, srcDock.planeY - dstDock.planeY) >= 0.04) {
            const shipRes = sim.dispatchSupplyConvoy(state, fid, {
                originX: srcDock.planeX,
                originY: srcDock.planeY,
                targetX: dstDock.planeX,
                targetY: dstDock.planeY,
                mode: 'sea',
                purpose: 'transfer',
                cargoKind: 'goods',
                cargoScale: 1.25,
            });
            if (shipRes?.ok) {
                sim._lastAiNavalSecByFaction[fid] = sim.simTimeSec;
                return true;
            }
        }
    }

    return false;
}
