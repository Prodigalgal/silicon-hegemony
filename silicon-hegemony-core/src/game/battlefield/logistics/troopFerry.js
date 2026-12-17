import { resolveEraSeaSpeed } from './logisticsFacilities.js';
import {
    clampToPassablePlanePoint,
    findContinuousSeaPath,
} from '../continuousPathfinding.js';
import { checkAndReserveTransportVehicle } from '../transportFleet.js';
import { assignTransportCrew } from './transportCrew.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { setCorpsPhase } from '../simulation/corpsLeadership.js';
import {
    beginFerryPassengerTransfer,
    releasePassengerTransfer,
    resolvePassengerBerth,
    stepPassengerTransfer,
} from './passengerRampTransfer.js';

export { findDockToIslandSeaRoute } from './troopFerryRoute.js';

/**
 * 在码头准备渡船，乘员通过跳板后才随船出发。
 */
export function launchTroopFerry(sim, state, {
    factionId,
    originDock,
    destDock = null,
    seaWaypoints,
    landingShorePt,
    landingTargetX,
    landingTargetY,
    landLegAfterLanding = null,
    unitIndices = [],
    corpsId = null,
    pioneerMissionId = null,
    purpose = 'ferry_troops',
} = {}) {
    if (!sim || !state?.campaignMap || !factionId || !Array.isArray(seaWaypoints) || seaWaypoints.length < 2) {
        return { ok: false, error: '无效的轮渡航线参数' };
    }
    const aliveUnits = [...new Set(unitIndices)].filter((u) => u >= 0 && u < sim.capacity && sim.alive[u]
        && sim.embarkedFerryId[u] < 0 && !sim.passengerTransfersByUnit.has(u) && !sim.equipmentCrewByUnit.has(u));
    if (aliveUnits.length === 0) {
        return { ok: false, error: '无待登船存活单位' };
    }
    const fleetReserve = checkAndReserveTransportVehicle(sim, state, factionId, 'sea');
    if (!fleetReserve.ok) {
        return fleetReserve;
    }
    const factionEra = getFactionEraIndex(state.factions?.[factionId], 3);
    const fIdx = sim.registerFaction(factionId);
    const originShore = originDock ? [originDock.planeX, originDock.planeY] : null;
    const originBerth = resolvePassengerBerth(state.campaignMap, seaWaypoints[0], originShore, factionEra);
    const destinationBerth = resolvePassengerBerth(state.campaignMap, seaWaypoints.at(-1), landingShorePt, factionEra);
    const adjustedRoute = findContinuousSeaPath(state.campaignMap, ...originBerth.water, ...destinationBerth.water);
    const route = adjustedRoute.ok ? adjustedRoute.waypoints : seaWaypoints;
    const startPt = route[0];
    const nextPt = route[1];
    const endPt = route.at(-1);
    const initYaw = Math.atan2(nextPt[0] - startPt[0], nextPt[1] - startPt[1]);
    const ferryId = sim.nextConvoyId;
    sim.nextConvoyId += 1;

    const cargoScale = Math.max(0.95, Math.min(1.9, 0.92 + aliveUnits.length * 0.055));
    const maxHp = factionEra >= 3 ? 220 : (factionEra >= 2 ? 185 : 145);
    const ferry = {
        id: ferryId,
        factionId,
        targetFactionId: null,
        targetSiteId: destDock?.id || null,
        corridorId: null,
        hubDestinationSiteId: destDock?.id || null,
        hubFinalTargetSiteId: null,
        hubFinalTargetX: landingTargetX ?? landingShorePt?.[0] ?? endPt[0],
        hubFinalTargetY: landingTargetY ?? landingShorePt?.[1] ?? endPt[1],
        originDockSiteId: originDock?.id || null,
        destDockSiteId: destDock?.id || null,
        destHasDock: Boolean(destDock),
        unidirectionalUnloadOnly: !destDock,
        carryingReturnCargo: false,
        vehicleReserved: true,
        vehicleLossRecorded: false,
        landingShorePt: destinationBerth.shore,
        landLegAfterLanding: Array.isArray(landLegAfterLanding) ? landLegAfterLanding : null,
        carriedUnitIndices: [],
        carriedUnitCount: 0,
        pioneerMissionId: pioneerMissionId ?? null,
        airMissionType: null,
        flightLeg: 'outbound',
        originAirbaseSiteId: null,
        landingAirbaseSiteId: null,
        returnOriginX: null,
        returnOriginY: null,
        dropX: null,
        dropY: null,
        droppedCrates: false,
        purpose,
        cargoKind: purpose === 'ferry_pioneer' ? 'materials' : 'troops',
        factionIdx: fIdx,
        eraIndex: factionEra,
        mode: 'sea',
        cargoScale: Number(cargoScale.toFixed(2)),
        originX: startPt[0],
        originY: startPt[1],
        targetX: endPt[0],
        targetY: endPt[1],
        corpsId: corpsId ?? null,
        waypoints: route.map((p) => [p[0], p[1]]),
        outboundSeaWaypoints: route.map((p) => [p[0], p[1]]),
        waypointIdx: 1,
        x: startPt[0],
        y: startPt[1],
        z: 0,
        prevX: startPt[0],
        prevY: startPt[1],
        prevZ: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: initYaw,
        prevYaw: initYaw,
        pitch: 0,
        roll: 0,
        speed: resolveEraSeaSpeed(factionEra),
        status: 'boarding',
        unloadTimerSec: 0,
        crashAgeSec: 0,
        ammoPayload: 0,
        hp: maxHp,
        maxHp,
        createdAtSec: sim.simTimeSec,
    };

    beginFerryPassengerTransfer(sim, state, ferry, originBerth.shore, aliveUnits, true);
    if (ferry.passengerTransfer.passengers.length === 0) {
        releasePassengerTransfer(sim, ferry);
        return { ok: false, error: '待登船单位无法步行到码头' };
    }

    assignTransportCrew(sim, ferry, fleetReserve.requiresCrew, originBerth.shore);
    sim.convoys.push(ferry);
    if (sim.convoys.length > 64) {
        const dropIdx = sim.convoys.findIndex((cv) => !cv.shipment && !cv.passengerTransfer
            && cv.purpose !== 'ferry_troops' && cv.purpose !== 'ferry_pioneer' && cv.purpose !== 'road_troops'
            && cv.purpose !== 'repair_recovery' && cv.airMissionType !== 'paratroop_drop');
        if (dropIdx >= 0) sim.convoys.splice(dropIdx, 1);
    }
    sim.summaryRevision += 1;
    return { ok: true, ferry };
}

/**
 * 轮渡抵岸后将船上所有存活士兵/工兵安全卸放到目标岛屿滩头或码头，恢复地面战斗/推进状态！
 */
export function disembarkFerryUnits(sim, state, ferry, walkedAshore = false) {
    if (!sim || !ferry || !Array.isArray(ferry.carriedUnitIndices) || ferry.carriedUnitIndices.length === 0) {
        return 0;
    }
    const campaignMap = state?.campaignMap;
    const baseShore = ferry.landingShorePt
        || clampToPassablePlanePoint(campaignMap, ferry.x, ferry.y, 18, { minMountainDist: 1, minSeaDist: 1 });
    const [sx, sy] = baseShore;
    let landedCount = 0;

    for (let k = 0; k < ferry.carriedUnitIndices.length; k += 1) {
        const u = ferry.carriedUnitIndices[k];
        if (u < 0 || u >= sim.capacity || !sim.alive[u]) continue;
        if (sim.embarkedFerryId) sim.embarkedFerryId[u] = -1;
        if (!walkedAshore) {
            const ang = (k * 2.399963) % (Math.PI * 2);
            const ring = k === 0 ? 0 : Math.min(0.011, 0.0028 + Math.floor(k / 5) * 0.0024);
            const [lx, ly] = clampToPassablePlanePoint(
                campaignMap,
                sx + Math.cos(ang) * ring,
                sy + Math.sin(ang) * ring,
                12,
                { minMountainDist: 1, minSeaDist: 1 },
            );
            sim.x[u] = sim.prevX[u] = lx;
            sim.y[u] = sim.prevY[u] = ly;
        }
        sim.vx[u] = 0;
        sim.vy[u] = 0;
        sim.homeX[u] = sim.x[u];
        sim.homeY[u] = sim.y[u];
        sim._unitPatrolPath?.delete(u);
        landedCount += 1;
    }

    // 军团跨海渡船抵岸：军团立即切换为登陆推进态，沿对岸陆路航点向目标发起突击！
    if (ferry.purpose === 'ferry_troops' && ferry.corpsId !== null && sim.corpsById?.has(ferry.corpsId)) {
        const corps = sim.corpsById.get(ferry.corpsId);
        if (corps) {
            const inlandWps = Array.isArray(ferry.landLegAfterLanding) && ferry.landLegAfterLanding.length >= 2
                ? ferry.landLegAfterLanding
                : [[sx, sy], [ferry.hubFinalTargetX ?? sx, ferry.hubFinalTargetY ?? sy]];
            corps.waypoints = inlandWps;
            corps.waypointIdx = Math.min(1, inlandWps.length - 1);
            setCorpsPhase(corps, 'advancing', 'ferry_landed', sim.simTimeSec);
            corps._stallSec = 0;
            if (corps.ferryPlan) {
                corps.ferryPlan.phase = 'landed';
                corps.ferryPlan.ferryConvoyId = -1;
            }
            for (let k = 0; k < ferry.carriedUnitIndices.length; k += 1) {
                const u = ferry.carriedUnitIndices[k];
                if (u >= 0 && u < sim.capacity && sim.alive[u] && sim.corpsId[u] === corps.id) {
                    sim.orderMode[u] = UNIT_ORDER_MODES.CORPS_MARCH;
                }
            }
        }
    }

    // 工兵跨海拓城抵岸：工兵沿目标岛屿陆路前往选定荒野坐标建造新主城！
    if (ferry.purpose === 'ferry_pioneer' && ferry.pioneerMissionId !== null && Array.isArray(sim.pioneerMissions)) {
        const mission = sim.pioneerMissions.find((m) => m.id === ferry.pioneerMissionId);
        if (mission) {
            const inlandWps = Array.isArray(ferry.landLegAfterLanding) && ferry.landLegAfterLanding.length >= 2
                ? ferry.landLegAfterLanding
                : [[sx, sy], [mission.targetX, mission.targetY]];
            mission.waypoints = inlandWps;
            mission.waypointIdx = Math.min(1, inlandWps.length - 1);
            mission.status = 'marching';
            mission.stallSec = 0;
            mission.lastProgX = sx;
            mission.lastProgY = sy;
            if (mission.ferryPlan) {
                mission.ferryPlan.phase = 'landed';
            }
        }
    }

    ferry.carriedUnitIndices = [];
    ferry.carriedUnitCount = 0;
    sim.summaryRevision += 1;
    return landedCount;
}

export function startFerryDisembarkation(sim, state, ferry) {
    const indices = ferry.carriedUnitIndices.filter((index) => sim.alive[index] && sim.embarkedFerryId[index] === ferry.id);
    const shore = ferry.landingShorePt
        ?? clampToPassablePlanePoint(state.campaignMap, ferry.x, ferry.y, 18, { minSeaDist: 1 });
    ferry.carriedUnitIndices = indices;
    beginFerryPassengerTransfer(sim, state, ferry, shore, indices, false);
}

export function stepTroopFerry(sim, state, ferry, index, dt) {
    if (ferry.mode !== 'sea' || !ferry.passengerTransfer) return false;
    if (!stepPassengerTransfer(sim, ferry, dt)) return true;
    const { boarding, passengers } = ferry.passengerTransfer;
    releasePassengerTransfer(sim, ferry);
    if (boarding) {
        if (!ferry.carriedUnitIndices.some((unit) => sim.alive[unit] && sim.embarkedFerryId[unit] === ferry.id)) {
            sim.convoys.splice(index, 1);
        } else {
            ferry.status = 'enroute';
            const plan = sim.corpsById.get(ferry.corpsId)?.ferryPlan
                ?? sim.pioneerMissions.find((mission) => mission.id === ferry.pioneerMissionId)?.ferryPlan;
            if (plan) plan.phase = 'sailing';
        }
    } else {
        ferry.carriedUnitIndices = passengers.filter((passenger) => sim.alive[passenger.index]
            && sim.unitUid[passenger.index] === passenger.uid && sim.factionIdx[passenger.index] === ferry.factionIdx)
            .map((passenger) => passenger.index);
        disembarkFerryUnits(sim, state, ferry, true);
        ferry.carriedUnitCount = 0;
        ferry.status = 'returning';
        ferry.flightLeg = 'returning';
        ferry.waypoints = ferry.outboundSeaWaypoints?.length >= 2
            ? [...ferry.outboundSeaWaypoints].reverse()
            : [[ferry.x, ferry.y], [ferry.originX, ferry.originY]];
        ferry.waypointIdx = 1;
    }
    sim.summaryRevision += 1;
    return true;
}
