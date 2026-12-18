import { updateCargoDoorMotion, updateRailVehicleMotion, updateRoadVehicleMotion } from './simulation/physicalMotion.js';
/**
 * @file sandboxLogistics.js
 * @description 动态像素沙盒自由坐标三栖物流、工兵自由坐标建主城与兵工厂出兵闭环：
 * - 三栖前线弹药补给车队（road 避山公路卡车 / rail 高速铁路专列 / air 越山空运运输机），
 *   补给车到站后开门，单位主动靠近领取，空车或超时后返程。空投由补给箱单独处理。
 * - 工兵自由坐标建主城（SANDBOX_FOUND_CITY）：避山行军至合法荒野坐标 -> 落成 ★ 主城 Lv.1（worldSites）
 *   -> 自动在 sovereigntyField 画出有机领土圈并出动初始守备小人；
 * - 主城与军工厂周期性自然征召新兵/载具，真实从城心坐标走出来充实松散守备队（单国上限 250 / 全图 1400）。
 */

import { advanceRailCorridorConstruction, samplePolylineAtProgress } from './societyLifecycleSim.js';
import {
    buildTransportFleetSnapshot,
    checkAndReserveTransportVehicle,
    ensureFactionTransportFleet,
    getFactionVehicleAvailability,
    getTransportVehicleProfile,
    queueTransportVehicleBuild,
    recordTransportVehicleDestroyed,
    stepTransportFleetProduction,
    TRANSPORT_MODES,
    TRANSPORT_VEHICLE_SPECS,
} from './transportFleet.js';
import { dispatchSandboxSupplyConvoy } from './logistics/supplyConvoyDispatch.js';
import { stepAutonomousTriModalLogistics } from './logistics/autonomousLogistics.js';
import { stepSupplyCrates } from './logistics/fieldSupplyCrates.js';
import { stepParatrooperDrops } from './logistics/airborneDrops.js';
import { stepWaitingAndReturningConvoys } from './logistics/convoyReturns.js';
import { stepOutboundConvoy } from './logistics/convoyTransit.js';
import { stepTroopFerry } from './logistics/troopFerry.js';
import { waitForTransportCrew } from './logistics/transportCrew.js';
import { holdConstructionFreight } from './logistics/constructionFreight.js';
import { checkRelayDeparture } from './logistics/relayDeparture.js';
import { stepRoadTroopTransport } from './logistics/roadTroopTransport.js';
import { stepRoadTroopWreck } from './logistics/roadTroopWreck.js';
import { stepRepairRecovery } from './logistics/repairRecoveryConvoy.js';
import { stepMedicalRoadEvacuation } from './logistics/medicalRoadEvacuation.js';
import { stepCivicRoadShuttles } from './logistics/civicShuttleState.js';
import { stepRoadSettlementShipment } from './logistics/roadShipmentRecovery.js';
import { stepPioneerMissions } from './logistics/pioneerCities.js';
import { stepConvoyFuel } from './logistics/unitFieldSupplies.js';

export { collectOperationalMotorPools, findNearestOperationalMotorPool, collectOperationalDocks, findNearestOperationalAirbase } from './logistics/logisticsFacilities.js';
export { findDockToIslandSeaRoute, launchTroopFerry, disembarkFerryUnits } from './logistics/troopFerry.js';
export { smoothRailWaypoints, findOperationalRailCorridorBetween, planSandboxRailCorridors, refreshSandboxRailCorridors, planDirectSandboxRailCorridor } from './logistics/railCorridors.js';
export { dispatchLastMileDistributionTrucks, dispatchSandboxSupplyConvoy, dispatchSandboxConstructionConvoy, dispatchSandboxIntercityTransfer, dispatchSandboxTradeConvoy } from './logistics/supplyConvoyDispatch.js';
export { dispatchParatrooperAirdrop, stepParatrooperDrops } from './logistics/airborneDrops.js';
export { dispatchSandboxPioneerCity, flushCompletedPioneerMissions } from './logistics/pioneerCities.js';
export { spawnAirdropSupplyCrates, stepSupplyCrates } from './logistics/fieldSupplyCrates.js';
export { resolveConvoyCurbsideStopSpec } from './logistics/convoyRoadMotion.js';
export { applyConvoyCombatDamage } from './logistics/convoyDamage.js';

export { advanceRailCorridorConstruction, samplePolylineAtProgress };

export {
    TRANSPORT_MODES,
    TRANSPORT_VEHICLE_SPECS,
    buildTransportFleetSnapshot,
    checkAndReserveTransportVehicle,
    ensureFactionTransportFleet,
    getFactionVehicleAvailability,
    getTransportVehicleProfile,
    queueTransportVehicleBuild,
    recordTransportVehicleDestroyed,
    stepTransportFleetProduction,
};

/**
 * 派遣战区难民车队逃往和平邻国主城（抵达后为接收国新增平民人口）。
 */
export function dispatchSandboxRefugeeConvoy(sim, state, fromFactionId, hostFactionId) {
    if (!sim || !state?.campaignMap || !fromFactionId || !hostFactionId || fromFactionId === hostFactionId) {
        return { ok: false, error: '无效的难民迁徙参数' };
    }
    const hostAnchors = sim._collectFactionCityAnchors(state, hostFactionId);
    if (hostAnchors.length === 0) return { ok: false, error: '接收国缺少主城' };
    return dispatchSandboxSupplyConvoy(sim, state, fromFactionId, {
        targetX: hostAnchors[0][0],
        targetY: hostAnchors[0][1],
        mode: 'road',
        cargoScale: 0.88,
        purpose: 'refugee',
        targetFactionId: hostFactionId,
    });
}

/**
 * 每步 20 Hz 推进车船机队建造队列、三栖补给车队、空投降落伞物资箱与士兵领取、工兵建主城任务与主城/兵工厂自然出兵。
 */
export function stepSandboxLogistics(sim, state, dt, { deferStateWrites = false } = {}) {
    stepCivicRoadShuttles(sim, state, dt, deferStateWrites);
    // 0a. 推进全势力交通工具建造队列（车船机队完工交付实体库存）
    stepTransportFleetProduction(sim, state, dt);

    // 0. 活世界三栖经济物流自动调度（工地建材运输、城际货车/铁路专列/双机场航空货机常态化互通）
    stepAutonomousTriModalLogistics(sim, state);

    // 0b. 推进所有空投降落伞物资箱（飘落着陆 -> 士兵奔赴实地领取！）与空降兵降落伞飘落
    stepSupplyCrates(sim, state, dt, { deferStateWrites });
    stepParatrooperDrops(sim, state, dt);

    // 1. 推进三栖补给车队并卸货/空投/返航机场/防空击落坠毁（双缓冲 prevX/prevY/prevZ/prevYaw 供 60 FPS 顺滑插值）
    for (let i = sim.convoys.length - 1; i >= 0; i -= 1) {
        const c = sim.convoys[i];
        // 车队燃油：按上一拍实际里程扣油、缺油减速、装卸停靠时从城区仓库补油。
        stepConvoyFuel(sim, state, c, dt);
        c.prevX = c.x;
        c.prevY = c.y;
        c.prevZ = Number.isFinite(c.z) ? c.z : 0;
        c.prevYaw = c.yaw;
        c.prevPitch = c.pitch;
        c.prevRoll = c.roll;
        c.prevRailTravel = c.railTravel ?? 0;
        if (stepRoadTroopWreck(sim, c, i, dt)) continue;
        if (!stepMedicalRoadEvacuation(sim, state, c, i, dt)
            && !stepRoadTroopTransport(sim, state, c, i, dt) && !stepRepairRecovery(sim, state, c, i, dt)) {
            const waiting = waitForTransportCrew(sim, state, c);
            if (c.shipment?.constructionSiteId && holdConstructionFreight(sim, state, c, i, waiting, deferStateWrites)) continue;
            if (c.shipment?.goalId && checkRelayDeparture(sim, state, c, i, waiting, deferStateWrites)) continue;
            if (waiting) {
                if (c.mode === 'road') updateRoadVehicleMotion(c, dt);
                continue;
            }
            if (!stepTroopFerry(sim, state, c, i, dt)
                && !stepRoadSettlementShipment(sim, state, c, i, deferStateWrites)
                && !stepWaitingAndReturningConvoys(c, dt, sim, i, state, deferStateWrites)) {
                stepOutboundConvoy(c, sim, state, dt, i, deferStateWrites);
            }
        }
        if (c.mode === 'road') updateRoadVehicleMotion(c, dt);
        else if (c.mode === 'rail') updateRailVehicleMotion(c);
        updateCargoDoorMotion(c, dt);
    }

    stepPioneerMissions(sim, dt, state, deferStateWrites);

}

export { requestCivicRoadShuttle } from './logistics/civicShuttleState.js';
