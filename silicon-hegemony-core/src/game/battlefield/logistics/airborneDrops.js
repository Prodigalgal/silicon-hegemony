import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { getEraDefinition, getFactionEraIndex } from '../../eraCatalog.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import { clampToPassablePlanePoint } from '../continuousPathfinding.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { CONVOY_SPEED, findNearestOperationalAirbase } from './logisticsFacilities.js';
import { checkAndReserveTransportVehicle } from '../transportFleet.js';
import { assignTransportCrew } from './transportCrew.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { computeAirbaseRunwayPlan } from '../aviation/airbaseRunwayGeometry.js';
import { GROUNDED_AIRCRAFT_ALTITUDE } from '../battlefieldVehicleBounds.js';
import { beginAircraftPassengerTransfer } from './passengerRampTransfer.js';
import { PERSON_DESCENT, resolveParachuteLanding, stepParachuteBodies } from './parachutePhysics.js';

const PARATROOPER_ELIGIBLE_ROLES = Object.freeze(new Set([
    BATTLEFIELD_ROLES.RIFLEMAN,
    BATTLEFIELD_ROLES.ARCHER,
    BATTLEFIELD_ROLES.ROCKET_TROOPER,
    BATTLEFIELD_ROLES.VANGUARD,
    BATTLEFIELD_ROLES.MG_TROOPER,
    BATTLEFIELD_ROLES.PIONEER,
]));

/**
 * 派遣空降突击运输机任务：
 * 1. 抽调机场周边一批步兵单位（默认 6~12 人，提高单架次投送效率）先赴己方机场跑道登机集合（status = 'boarding'）；
 * 2. 集结够人数（或满载）且机场跑道冷却就绪后起飞飞往目标空投区（status = 'enroute'）；
 * 3. 在快要抵达目的地（距目标 <= 0.048）时提前开舱持续投放降落伞士兵；
 * 4. 若飞抵目标点后机舱仍有未投完的士兵，立即转入「转圈巡航投放（status = 'orbit_drop'）」，绕目标点压坡盘旋投放直至全员跳伞完毕，再返航降落最近己方机场；
 * 5. 若中途被敌方防空火力击落，机舱内尚未跳伞的全体乘员随飞机一同阵亡！
 */
export function dispatchParatrooperAirdrop(sim, state, factionId, {
    targetX,
    targetY,
    maxTroops = 10,
    minBatch = 4,
    airbaseSiteId = null,
    ignoreRunwayCooldown = false,
} = {}) {
    if (!sim || !state?.campaignMap || !factionId) {
        return { ok: false, error: '缺少战场上下文或势力 ID' };
    }
    const factionEra = getFactionEraIndex(state.factions?.[factionId], 3);
    if (factionEra < 3) {
        return { ok: false, error: `空降兵空投作战需文明演进至【${getEraDefinition(3).zh}时代】方可解锁！` };
    }
    const probe = querySovereigntyAtPlane(state, targetX, targetY);
    if (!probe.isLand || probe.isMountain) {
        return { ok: false, error: '空降着陆点必须位于可通行的平原/丘陵陆地，不能落在海域或山巅！' };
    }
    const [tx, ty] = clampToPassablePlanePoint(state.campaignMap, targetX, targetY, 20, { minMountainDist: 1, minSeaDist: 1 });

    // 选定己方已完工空军基地
    let airbase = (airbaseSiteId && state.worldSites?.byId?.[airbaseSiteId]) || null;
    if (!airbase || airbase.ownerFactionId !== factionId || airbase.kind !== WORLD_SITE_KINDS.AIRBASE || airbase.status === 'constructing' || airbase.status === 'ruined') {
        airbase = findNearestOperationalAirbase(state, factionId, tx, ty);
    }
    if (!airbase) {
        return { ok: false, error: '发起空降作战须先修建并完工至少 1 座空军基地/机场！' };
    }

    // 校验实体运输机可用库存
    const reserveRes = checkAndReserveTransportVehicle(sim, state, factionId, 'air');
    if (!reserveRes.ok) {
        return reserveRes;
    }

    // 从己方机场周边筛选可登机步兵单位（非乘船/非在机/非工人平民/非重型车辆）
    const fIdx = sim.registerFaction(factionId);
    const alreadyAssigned = new Set();
    for (let i = 0; i < sim.convoys.length; i += 1) {
        const cv = sim.convoys[i];
        if (cv?.status === 'boarding' && Array.isArray(cv.boardingUnitIndices)) {
            for (let k = 0; k < cv.boardingUnitIndices.length; k += 1) {
                alreadyAssigned.add(cv.boardingUnitIndices[k]);
            }
        }
    }
    const candidates = [];
    for (let u = 0; u < sim.capacity; u += 1) {
        if (!sim.alive[u] || sim.factionIdx[u] !== fIdx) continue;
        if (sim.embarkedFerryId && sim.embarkedFerryId[u] >= 0) continue;
        if (alreadyAssigned.has(u) || sim.passengerTransfersByUnit.has(u)) continue;
        if (!PARATROOPER_ELIGIBLE_ROLES.has(sim.role[u])) continue;
        const dAb = Math.hypot(sim.x[u] - airbase.planeX, sim.y[u] - airbase.planeY);
        const orderPenalty = (sim.orderMode[u] === UNIT_ORDER_MODES.CORPS_MARCH) ? 0.14 : 0;
        candidates.push({ idx: u, score: dAb + orderPenalty, dist: dAb });
    }
    if (candidates.length === 0) {
        return { ok: false, error: '当前没有可前往机场登机的存活步兵单位！' };
    }
    candidates.sort((a, b) => a.score - b.score);
    const desiredCap = Math.max(2, Math.min(14, Math.floor(Number(maxTroops) || 10)));
    const drafted = candidates.slice(0, desiredCap).map((it) => it.idx);
    const effMinBatch = Math.min(drafted.length, Math.max(2, Math.min(desiredCap, Math.floor(Number(minBatch) || 4))));

    // 建立专属空降突击军团编号，落地后立即统一编制展开突击
    const corpsId = sim.nextCorpsId;
    sim.nextCorpsId += 1;
    const captainIdx = drafted[0];
    sim.corpsById.set(corpsId, {
        id: corpsId,
        name: `第${corpsId}空降团`,
        factionId,
        factionIdx: fIdx,
        captainIdx,
        captainUid: sim.unitUid[captainIdx],
        orderType: 'airdrop',
        targetX: tx,
        targetY: ty,
        waypoints: [[tx, ty]],
        waypointIdx: 0,
        state: 'airborne',
        unitCount: drafted.length,
        avgAmmoRatio: 1,
        ammoRatio: 1,
        avgMorale: 1,
        encircledRatio: 0,
        roleCounts: {},
        createdAtSec: sim.simTimeSec || 0,
    });

    // 命令待空降士兵向机场跑道集结登机
    for (let k = 0; k < drafted.length; k += 1) {
        const u = drafted[k];
        sim.corpsId[u] = corpsId;
        sim.orderMode[u] = UNIT_ORDER_MODES.LOOSE_PATROL;
        sim.homeX[u] = airbase.planeX;
        sim.homeY[u] = airbase.planeY;
        sim.goalX[u] = airbase.planeX;
        sim.goalY[u] = airbase.planeY;
        sim._unitPatrolPath?.delete(u);
    }

    const takeoffPlan = computeAirbaseRunwayPlan(airbase, state.campaignMap, tx, ty, { forTakeoff: true });
    const startX = takeoffPlan ? takeoffPlan.startPt[0] : airbase.planeX;
    const startY = takeoffPlan ? takeoffPlan.startPt[1] : airbase.planeY;
    const initYaw = takeoffPlan ? takeoffPlan.runwayHeadingWorldYaw : Math.atan2(tx - airbase.planeX, ty - airbase.planeY);
    const maxHp = factionEra >= 4 ? 205 : 155;
    const convoy = {
        id: sim.nextConvoyId,
        factionId,
        targetFactionId: null,
        targetSiteId: null,
        corridorId: null,
        hubDestinationSiteId: null,
        hubFinalTargetSiteId: null,
        hubFinalTargetX: tx,
        hubFinalTargetY: ty,
        originDockSiteId: null,
        destDockSiteId: null,
        destHasDock: false,
        unidirectionalUnloadOnly: false,
        carryingReturnCargo: false,
        homeParkingSiteId: null,
        homeParkingX: null,
        homeParkingY: null,
        returnParkingSiteId: null,
        pickupOriginX: startX,
        pickupOriginY: startY,
        deliveryWaypoints: null,
        loadTimerSec: 0,
        vehicleReserved: true,
        vehicleLossRecorded: false,
        landingShorePt: null,
        outboundSeaWaypoints: null,
        airMissionType: 'paratroop_drop',
        flightLeg: 'boarding',
        originAirbaseSiteId: airbase.id,
        landingAirbaseSiteId: airbase.id,
        takeoffRunwayPlan: takeoffPlan,
        landingRunwayPlan: null,
        returnOriginX: null,
        returnOriginY: null,
        dropX: tx,
        dropY: ty,
        droppedCrates: false,
        boardingUnitIndices: drafted,
        carriedUnitIndices: [],
        carriedUnitCount: 0,
        minBatchCount: effMinBatch,
        boardingElapsedSec: 0,
        maxBoardingSec: 12.0,
        dropIntervalSec: 0.42,
        dropCooldownSec: 0,
        orbitAngle: 0,
        orbitRadius: 0.022,
        totalDroppedCount: 0,
        ignoreRunwayCooldown: Boolean(ignoreRunwayCooldown),
        purpose: 'paratroop_drop',
        cargoKind: 'troops',
        factionIdx: fIdx,
        eraIndex: factionEra,
        mode: 'air',
        cargoScale: Number(Math.max(1.15, Math.min(1.85, 0.95 + drafted.length * 0.075)).toFixed(2)),
        originX: startX,
        originY: startY,
        targetX: tx,
        targetY: ty,
        corpsId,
        waypoints: takeoffPlan ? [takeoffPlan.startPt, takeoffPlan.liftoffPt, [tx, ty]] : [[startX, startY], [tx, ty]],
        waypointIdx: 1,
        x: startX,
        y: startY,
        z: GROUNDED_AIRCRAFT_ALTITUDE,
        prevX: startX,
        prevY: startY,
        prevZ: GROUNDED_AIRCRAFT_ALTITUDE,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: initYaw,
        prevYaw: initYaw,
        pitch: 0,
        roll: 0,
        speed: CONVOY_SPEED.air,
        status: 'boarding',
        unloadTimerSec: 0,
        crashAgeSec: 0,
        ammoPayload: 0,
        hp: maxHp,
        maxHp,
        createdAtSec: sim.simTimeSec || 0,
    };
    beginAircraftPassengerTransfer(sim, state, convoy);
    assignTransportCrew(sim, convoy, reserveRes.requiresCrew, null);
    sim.nextConvoyId += 1;
    sim.convoys.push(convoy);
    sim.summaryRevision += 1;

    return {
        ok: true,
        convoy,
        corpsId,
        airbaseSiteId: airbase.id,
        draftedCount: drafted.length,
        minBatchCount: effMinBatch,
        target: [tx, ty],
    };
}

/**
 * 从空降运输机尾舱弹出 1 名带降落伞的空降士兵到 sim.paratrooperDrops 队列中缓缓飘落至目标着陆点。
 */
export function releaseParatrooperFromPlane(sim, state, c) {
    if (!sim || !c || !Array.isArray(c.carriedUnitIndices) || c.carriedUnitIndices.length === 0) return false;
    if (!Array.isArray(sim.paratrooperDrops)) sim.paratrooperDrops = [];
    const u = c.carriedUnitIndices.shift();
    c.carriedUnitCount = c.carriedUnitIndices.length;
    if (u === undefined || u < 0 || u >= sim.capacity || !sim.alive[u]) return false;

    const dropSeq = (sim.nextParatrooperDropId || 1);
    sim.nextParatrooperDropId = dropSeq + 1;
    const ang = (dropSeq * 2.399963) % (Math.PI * 2);
    const spread = 0.005 + (dropSeq % 3) * 0.0038;
    const rawLandX = (Number.isFinite(c.dropX) ? c.dropX : c.x) * 0.45 + c.x * 0.55 + Math.cos(ang) * spread;
    const rawLandY = (Number.isFinite(c.dropY) ? c.dropY : c.y) * 0.45 + c.y * 0.55 + Math.sin(ang) * spread;
    const [landX, landY] = state?.campaignMap
        ? clampToPassablePlanePoint(state.campaignMap, rawLandX, rawLandY, 18, { minMountainDist: 1, minSeaDist: 1 })
        : [Math.max(0.02, Math.min(0.98, rawLandX)), Math.max(0.02, Math.min(0.98, rawLandY))];

    const startZ = Math.max(0.022, Number.isFinite(c.z) ? c.z - 0.002 : 0.032);
    if (sim.embarkedFerryId) sim.embarkedFerryId[u] = 900000 + dropSeq;
    sim.x[u] = c.x;
    sim.y[u] = c.y;
    sim.prevX[u] = c.x;
    sim.prevY[u] = c.y;

    sim.paratrooperDrops.push({
        id: dropSeq,
        unitIdx: u,
        factionId: c.factionId,
        factionIdx: c.factionIdx,
        role: sim.role[u],
        eraIndex: sim.unitEra ? sim.unitEra[u] : c.eraIndex,
        corpsId: c.corpsId ?? -1,
        x: c.x,
        y: c.y,
        z: startZ,
        vx: (Number.isFinite(c.vx) ? c.vx : 0) * 0.42,
        vy: (Number.isFinite(c.vy) ? c.vy : 0) * 0.42,
        vz: -0.002,
        prevX: c.x,
        prevY: c.y,
        prevZ: startZ,
        landX,
        landY,
        dropZoneX: c.dropX ?? landX,
        dropZoneY: c.dropY ?? landY,
        swayPhase: (dropSeq * 1.41) % (Math.PI * 2),
        createdAtSec: sim.simTimeSec || 0,
    });
    c.totalDroppedCount = (c.totalDroppedCount || 0) + 1;
    sim.summaryRevision += 1;
    return true;
}

/**
 * 20 Hz 推进所有在空降落伞士兵飘落物理，触地后立即解伞着陆并投入战斗！
 */
export function stepParatrooperDrops(sim, state, dt) {
    if (!sim || !Array.isArray(sim.paratrooperDrops)) return;
    const landed = stepParachuteBodies(sim, sim.paratrooperDrops, dt, PERSON_DESCENT,
        pd => pd && pd.unitIdx >= 0 && pd.unitIdx < sim.capacity && sim.alive[pd.unitIdx]);
    for (let i = sim.paratrooperDrops.length - 1; i >= 0; i -= 1) {
        const pd = sim.paratrooperDrops[i];
        const u = pd?.unitIdx ?? -1;
        if (!pd || u < 0 || u >= sim.capacity || !sim.alive[u]) {
            sim.paratrooperDrops.splice(i, 1);
            continue;
        }
        sim.x[u] = pd.x;
        sim.y[u] = pd.y;
        sim.prevX[u] = pd.prevX;
        sim.prevY[u] = pd.prevY;

        if (landed.has(pd)) {
            const [x, y] = resolveParachuteLanding(pd, state.campaignMap);
            if (sim.embarkedFerryId) sim.embarkedFerryId[u] = -1;
            sim.x[u] = x;
            sim.y[u] = y;
            sim.prevX[u] = x;
            sim.prevY[u] = y;
            sim.vx[u] = 0;
            sim.vy[u] = 0;
            sim.homeX[u] = pd.dropZoneX;
            sim.homeY[u] = pd.dropZoneY;
            sim.goalX[u] = pd.dropZoneX;
            sim.goalY[u] = pd.dropZoneY;
            sim._unitPatrolPath?.delete(u);
            if (pd.corpsId >= 0 && sim.corpsById?.has(pd.corpsId)) {
                const corps = sim.corpsById.get(pd.corpsId);
                if (corps) {
                    corps.state = 'engaged';
                    sim.orderMode[u] = UNIT_ORDER_MODES.CORPS_HOLD;
                }
            } else {
                sim.orderMode[u] = UNIT_ORDER_MODES.LOOSE_PATROL;
            }
            sim.projectiles?.spawnImpact({
                kind: IMPACT_KINDS.RESUPPLY,
                factionIdx: pd.factionIdx,
                x, y,
                z: 0.002,
                duration: 0.55,
                radius: 0.0055,
            });
            sim.paratrooperDrops.splice(i, 1);
            sim.summaryRevision += 1;
        }
    }
}
