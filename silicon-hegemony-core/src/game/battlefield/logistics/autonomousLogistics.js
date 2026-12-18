import { planSandboxRailCorridors } from './railCorridors.js';
import { getAllowedConvoyModesForEra, getFactionEraIndex } from '../../eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import {
    dispatchLastMileDistributionTrucks,
    dispatchSandboxIntercityTransfer,
} from './supplyConvoyDispatch.js';
import { collectFactionCentralAirHubs, collectOperationalDocks } from './logisticsFacilities.js';
import { MATERIALS } from '../society/workMaterialLedger.js';
import { getGarrisonMaterialNeed } from '../simulation/garrisonPosts.js';

/**
 * 活世界分层三栖物流自动调度器（中心枢纽干线铁路/航空 → 中心站台转公路货车末梢分发！）：
 * - 仅中心建筑（CITY ↔ CITY）使用已竣工铁路干线跑火车，火车抵达 B 城后自动派出公路货车分发到 B 城下辖农庄/工厂/兵营/工地；
 * - 航空运输机同理：仅在中心枢纽（AIRBASE / CITY）间执飞，降落 B 中心后自动转由公路货车分发至 B 下辖领地；
 * - 工地缺料由城市调拨补足仓储。单城阶段由公路货车承担中心与下辖设施的物流配送。
 */
export function stepAutonomousTriModalLogistics(sim, state) {
    if (!sim || !state?.campaignMap || !state?.factions || !state?.worldSites?.byId) return;
    if (sim.simTimeSec < 2.2) return;
    if (sim.simTimeSec - (sim._lastAutoLogisticsSec || 0) < 1.6) return;
    sim._lastAutoLogisticsSec = sim.simTimeSec;

    planSandboxRailCorridors(sim, state, { maxNewPerCall: 1 });
    if (state.pixelSandboxEnabled) return;

    const byId = state.worldSites.byId;
    const factionIds = Object.keys(state.factions);
    if (factionIds.length === 0 || sim.convoys.length >= 44) return;

    // 每轮仅调度 1 个存活势力（轮询推进），彻底避免单帧多国同时寻路尖峰
    let pickedFid = null;
    let fi = 0;
    for (let probe = 0; probe < factionIds.length; probe += 1) {
        const idx = ((sim._autoLogisticsCursor || 0) + probe) % factionIds.length;
        const candId = factionIds[idx];
        const fac = state.factions[candId];
        if (fac && !fac.isDefeated && !fac.eliminated) {
            pickedFid = candId;
            fi = idx;
            sim._autoLogisticsCursor = (idx + 1) % factionIds.length;
            break;
        }
    }
    if (!pickedFid) return;

    const fid = pickedFid;
    const fac = state.factions[fid];
    const ownLogisticsConvoys = sim.convoys.filter(
        (c) => c.factionId === fid && (c.purpose === 'construction' || c.purpose === 'transfer' || c.purpose === 'distribute'),
    );
    if (ownLogisticsConvoys.length >= 4) return;

    const fEra = getFactionEraIndex(fac, 3);
    const allowedModes = getAllowedConvoyModesForEra(fEra);
    const canRail = allowedModes.includes('rail');
    const canAir = allowedModes.includes('air');

    const ownSites = [];
    for (const sid in byId) {
        if (!Object.hasOwn(byId, sid)) continue;
        const s = byId[sid];
        if (s && s.ownerFactionId === fid && s.status !== 'ruined') ownSites.push(s);
    }
    const ownCities = ownSites.filter((s) => s.kind === WORLD_SITE_KINDS.CITY);
    if (ownCities.length === 0) return;
    const capital = ownCities.find((c) => c.isCapital) || ownCities[0];

    // 给新出现的缺料需求留一轮空闲运力。
    const isNewMaterialNeed = (need, territoryId) => territoryId
        && sim.simTimeSec - (need.createdAtSec ?? sim.simTimeSec) < 4
        && !sim.convoys.some((convoy) => convoy.shipment?.targetTerritory === territoryId
            && Object.keys(need.cargo ?? { [MATERIALS]: need.amount }).some((resource) => convoy.shipment.cargo[resource] > 0)
            && !convoy.shipmentRecovery && !convoy.payloadDelivered);
    for (const order of sim.workMaterialOrdersByUnit.values()) {
        if (order.factionId === fid && order.stage === 'waiting' && isNewMaterialNeed(order, order.targetTerritoryId)) return;
    }
    for (const need of sim.onSiteMaterialNeeds.values()) {
        if (need.factionId === fid && isNewMaterialNeed(need, need.territoryId)) return;
    }
    for (const corps of sim.corpsById.values()) {
        const need = getGarrisonMaterialNeed(sim, corps, fid);
        if (need && isNewMaterialNeed(need, need.territoryId)) return;
    }

    // 中心枢纽干线物流：
    // - 铁路专列仅在 2 座及以上中心主城间（且已由工人铺通）运行；
    // - 航空运输机严格只在 2 座及以上已建成空军基地/机场之间执飞干线货运（单机场则执行前线空投补给）！
    const ownAirbases = canAir ? collectFactionCentralAirHubs(state, fid) : [];
    if (ownAirbases.length >= 2 && (sim.nextConvoyId % 2 === 0)) {
        const idxA = Math.floor(sim.simTimeSec / 6 + fi) % ownAirbases.length;
        const idxB = (idxA + 1) % ownAirbases.length;
        const abA = ownAirbases[idxA];
        const abB = ownAirbases[idxB];
        if (Math.hypot(abA.planeX - abB.planeX, abA.planeY - abB.planeY) >= 0.045) {
            dispatchSandboxIntercityTransfer(sim, state, fid, {
                originX: abA.planeX,
                originY: abA.planeY,
                targetX: abB.planeX,
                targetY: abB.planeY,
                mode: 'air',
                cargoScale: 1.30,
                cargoKind: 'goods',
            });
            return;
        }
    }
    // 3b. 沿海/跨岛海运轮渡干线：只要拥有 >= 2 座已完工军港码头，定期派船执行港口间海运调拨！
    const canSea = allowedModes.includes('sea');
    const ownDocks = canSea ? collectOperationalDocks(state, fid) : [];
    const activeOwnSea = sim.convoys.filter((c) => c.factionId === fid && c.mode === 'sea').length;
    if (ownDocks.length >= 2 && activeOwnSea < 2 && ((sim.nextConvoyId + fi) % 2 === 0)) {
        const idxA = Math.floor(sim.simTimeSec / 7 + fi) % ownDocks.length;
        const idxB = (idxA + 1) % ownDocks.length;
        const dockA = ownDocks[idxA];
        const dockB = ownDocks[idxB];
        if (Math.hypot(dockA.planeX - dockB.planeX, dockA.planeY - dockB.planeY) >= 0.032) {
            const seaRes = dispatchSandboxIntercityTransfer(sim, state, fid, {
                originX: dockA.planeX,
                originY: dockA.planeY,
                targetX: dockB.planeX,
                targetY: dockB.planeY,
                mode: 'sea',
                cargoScale: 1.25,
                cargoKind: 'goods',
            });
            if (seaRes?.ok) return;
        }
    }
    if (ownCities.length >= 2) {
        const opCorridors = (sim.railCorridors || []).filter((rc) => {
            if (rc.status !== 'operational') return false;
            const fs = byId[rc.fromSiteId];
            const ts = byId[rc.toSiteId];
            return fs && ts && fs.ownerFactionId === fid && ts.ownerFactionId === fid && fs.status !== 'ruined' && ts.status !== 'ruined';
        });
        if (canRail && opCorridors.length > 0) {
            const corr = opCorridors[(Math.floor(sim.simTimeSec / 5) + fi) % opCorridors.length];
            const flip = ((sim.nextConvoyId + fi) & 1) === 0;
            const fromC = byId[flip ? corr.toSiteId : corr.fromSiteId];
            const toC = byId[flip ? corr.fromSiteId : corr.toSiteId];
            if (fromC && toC) {
                dispatchSandboxIntercityTransfer(sim, state, fid, {
                    originX: fromC.planeX,
                    originY: fromC.planeY,
                    targetX: toC.planeX,
                    targetY: toC.planeY,
                    mode: 'rail',
                    cargoScale: 1.48,
                    cargoKind: 'goods',
                });
                return;
            }
        }
        // 若两城间铁路尚未铺好且未解锁空运，使用 auto（同岛走公路马车/卡车，跨海岛屿且已建码头时自动走轮渡转运！）
        const idxA = Math.floor(sim.simTimeSec / 6 + fi) % ownCities.length;
        const idxB = (idxA + 1) % ownCities.length;
        dispatchSandboxIntercityTransfer(sim, state, fid, {
            originX: ownCities[idxA].planeX,
            originY: ownCities[idxA].planeY,
            targetX: ownCities[idxB].planeX,
            targetY: ownCities[idxB].planeY,
            mode: 'auto',
            cargoScale: 1.08,
            cargoKind: 'goods',
        });
        return;
    }

    // 4. 单城阶段：仅用公路货车在首都与下辖农庄/工厂/仓库/兵营之间往返配送（绝不在单城农棚间修铁路或派大飞机！）
    dispatchLastMileDistributionTrucks(sim, state, fid, capital, {
        cargoKind: (sim.nextConvoyId & 1) === 0 ? 'grain' : 'goods',
        maxTrucks: 1,
    });
}
