import { getFactionEraIndex } from '../../eras/eraIndex.js';
import { metresToWorld, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../physicalScale.js';
import { getReceivingBays, getReceivingPose, sameBay, CLOSED_SEC, OPENING_SEC, PLACED_SEC, RECEIVED_SEC } from '../../sovereignty/receivingBays.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { actionInterrupted } from '../unitComposure.js';
import { FOOT_SPEED, movementDistanceMetres, movementSpeedMetres } from '../unitLocomotion.js';
import { steerUnitToward } from './societyLocalMovement.js';
import { faceWorkPoint } from './walkingTurn.js';
import { workerAtFace, WORK_STOP } from './workerSiteContact.js';

const STAND_TOLERANCE_M = 0.07;
const QUEUE_SPACING = metresToWorld(1.08);
const lines = new WeakMap();

function layout(state, site) {
    return getReceivingBays(site, state.campaignMap, getFactionEraIndex(state.factions?.[site.ownerFactionId], 3));
}

function eligible(sim, i, load) {
    if (!load || !sim.alive[i] || sim.unitUid[i] !== load.uid || sim.factionIds[sim.factionIdx[i]] !== load.factionId
        || sim.embarkedFerryId?.[i] >= 0 || sim.equipmentCrewByUnit?.has(i)) return false;
    if (!load.direction) return sim.role[i] === BATTLEFIELD_ROLES.CIVILIAN && sim.carryKind[i] === CARRY_KINDS.GRAIN;
    const order = sim.workMaterialOrdersByUnit.get(i);
    if (sim.role[i] !== BATTLEFIELD_ROLES.WORKER || order?.id !== load.id || order.transfer !== load) return false;
    if (load.direction === 'pickup') return order.stage === 'reserved' && sim.taskTargetSiteId[i] === order.targetSiteId
        && sim.taskState[i] === TASK.WORKER_FETCH_MAT && order.warehouseId === load.storeId;
    return (order.stage === 'returning' || order.stage === 'releasing')
        && order.returnSiteId === load.storeId && sim.carryKind[i] === CARRY_KINDS.MATERIALS;
}

function activeRecord(sim, i, load) {
    const record = sim.receivingBays.get(load.bayKey);
    return record && record.phase !== 'closing' && record.worker === i && record.uid === load.uid
        && record.loadId === load.id && record.direction === load.direction ? record : null;
}

function closeBay(record, interrupted) {
    if (interrupted) record.interrupted = getReceivingPose(record.bay, record);
    record.phase = 'closing';
    record.elapsed = RECEIVED_SEC;
    if (interrupted) record.prevElapsed = RECEIVED_SEC;
}

export function leaveReceivingLine(sim, i, load, received = false) {
    if (!load) return;
    if (load.approach) lines.get(sim)?.get(load.approach.key)?.delete(load);
    delete load.approach;
    if (load.bayKey) {
        const record = activeRecord(sim, i, load);
        if (record && received && load.direction === 'pickup') sim.receivingBays.delete(load.bayKey);
        else if (record) closeBay(record, !received);
        delete load.bayKey;
    }
}

// Rebuild the transient queue index once per step from the saved approaches.
// Only people near the door enter its line. Long trips never reserve a hatch.
export function stepReceivingBays(sim, state, dt) {
    lines.delete(sim);
    for (const [key, record] of sim.receivingBays) {
        if (record.phase === 'closing') {
            record.prevElapsed = record.elapsed;
            record.elapsed += dt;
            if (record.elapsed >= CLOSED_SEC - 1e-6) sim.receivingBays.delete(key);
            continue;
        }
        const i = record.worker;
        const load = record.direction ? sim.workMaterialOrdersByUnit.get(i)?.transfer : sim.harvestLoads.get(i);
        const site = state.worldSites?.byId?.[record.bay.siteId];
        const sameLoad = load && load.uid === record.uid && load.id === record.loadId && load.bayKey === key;
        const assigned = record.direction ? load?.storeId === site?.id
            : sim.taskState[i] === TASK.CIV_UNLOAD_HARVEST && sim.taskTargetSiteId[i] === site?.id;
        if (sameLoad && eligible(sim, i, load) && assigned && site?.status === 'operational'
            && site.ownerFactionId === load.factionId && sameBay(record.bay, layout(state, site)[record.bay.index])) continue;
        if (sameLoad) {
            leaveReceivingLine(sim, i, load);
            if (!record.direction && sim.unitUid[i] === record.uid && sim.taskState[i] === TASK.CIV_UNLOAD_HARVEST) {
                sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
                sim.taskTimer[i] = 0;
            }
        } else closeBay(record, true);
    }
}

function siteLines(sim) {
    let index = lines.get(sim);
    if (index) return index;
    index = new Map();
    for (const [i, load] of sim.harvestLoads) {
        const a = load.approach;
        if (!a || !eligible(sim, i, load) || a.siteId !== sim.taskTargetSiteId[i]
            || (sim.taskState[i] !== TASK.CIV_HAUL_HARVEST && sim.taskState[i] !== TASK.CIV_UNLOAD_HARVEST)) continue;
        if (!index.has(a.key)) index.set(a.key, new Set());
        index.get(a.key).add(load);
    }
    for (const [i, order] of sim.workMaterialOrdersByUnit) {
        const load = order.transfer;
        const a = load?.approach;
        if (!a || load.storeId !== a.siteId || !eligible(sim, i, load)) continue;
        if (!index.has(a.key)) index.set(a.key, new Set());
        index.get(a.key).add(load);
    }
    lines.set(sim, index);
    return index;
}

function standGap(sim, i, bay) {
    return movementDistanceMetres(sim.x[i] - bay.stand[0], sim.y[i] - bay.stand[1]);
}

function bestApproach(frame, i, bays, radius, avoid) {
    const { sim, isCellPassable } = frame;
    const index = siteLines(sim);
    let best = null;
    for (const bay of bays) {
        const [x, y] = bay.stand;
        if (bay.key === avoid || !isCellPassable(x, y)
            || firstSiteAlongRoute(sim._siteNavigation, x, y, x, y, radius)) continue;
        const detour = firstSiteAlongRoute(sim._siteNavigation, sim.x[i], sim.y[i], x, y, radius);
        const gap = standGap(sim, i, bay);
        const ahead = index.get(bay.key)?.size ?? 0;
        const cost = gap + (detour ? 4 : 0) + ahead * CLOSED_SEC * FOOT_SPEED.LOAD;
        if (!best || cost < best.cost) best = { bay, gap, ahead, cost };
    }
    return best;
}

export function receivingApproachCost(frame, i, site, radius) {
    const choice = bestApproach(frame, i, layout(frame.state, site), radius);
    return choice ? metresToWorld(choice.cost) : Infinity;
}

function selectBay(frame, i, bays, load, radius, avoid) {
    const choice = bestApproach(frame, i, bays, radius, avoid);
    if (!choice) return null;
    const { sim } = frame;
    const index = siteLines(sim);
    const selected = choice.bay;
    const { key, siteId, index: number } = selected;
    load.approach = { key, siteId, index: number, best: choice.gap, progressAt: sim.simTimeSec };
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(load);
    sim._societyPathByUnit.delete(i);
    sim._sitePathByUnit?.delete(i);
    return choice;
}

function linePosition(sim, load, gap) {
    const a = load.approach;
    if (gap > 8 && a.joinedAt == null) return 0;
    a.joinedAt ??= sim.simTimeSec;
    let ahead = 0;
    for (const other of siteLines(sim).get(a.key) ?? []) {
        if (other === load || other.approach?.joinedAt == null) continue;
        const t = other.approach.joinedAt;
        if (other.bayKey || t < a.joinedAt || (t === a.joinedAt && other.uid < load.uid)) ahead++;
    }
    return ahead;
}

function aligned(sim, i, bay, shape) {
    return standGap(sim, i, bay) <= STAND_TOLERANCE_M && movementSpeedMetres(sim.vx[i], sim.vy[i]) <= 0.1
        && workerAtFace(shape, sim.x[i], sim.y[i], sim.yaw[i]);
}

export function readyAtReceivingBay(sim, state, site, shape, i, load, key) {
    const record = activeRecord(sim, i, load);
    return key && record && record.bay.key === key && record.elapsed === RECEIVED_SEC && record.phase === 'intake'
        && eligible(sim, i, load) && sameBay(record.bay, layout(state, site)[record.bay.index])
        && aligned(sim, i, record.bay, shape);
}

function walkToBay(frame, unit, radius, bay, load) {
    const { sim, state, isCellPassable, dt, terrainCost, RW, RH } = frame;
    const { i, spec } = unit;
    const a = load.approach;
    const gap = standGap(sim, i, bay);
    const ahead = linePosition(sim, load, gap);
    a.waiting = ahead > 0 || (gap <= STAND_TOLERANCE_M && sim.receivingBays.has(bay.key));
    const x = bay.stand[0] + Math.sin(bay.yaw) * ahead * QUEUE_SPACING / W;
    const y = bay.stand[1] + Math.cos(bay.yaw) * ahead * QUEUE_SPACING / H;
    if (ahead !== a.ahead) {
        if (ahead && firstSiteAlongRoute(sim._siteNavigation, x, y, ...bay.stand, radius)) return 'retry';
        a.ahead = ahead;
        a.progressAt = sim.simTimeSec;
        sim._societyPathByUnit.delete(i);
        sim._sitePathByUnit?.delete(i);
    }
    sim.goalX[i] = x;
    sim.goalY[i] = y;
    if (gap < a.best - 0.2) {
        a.best = gap;
        a.progressAt = sim.simTimeSec;
    }
    if (movementDistanceMetres(sim.x[i] - x, sim.y[i] - y) > STAND_TOLERANCE_M) {
        if (!isCellPassable(x, y) || sim.simTimeSec - a.progressAt > 12) return 'retry';
        steerUnitToward(sim, i, x, y, spec.speed * 0.96, dt, isCellPassable, terrainCost,
            RW, RH, state.campaignMap, WORK_STOP);
        return sim.taskState[i] === TASK.IDLE ? 'retry' : 'walking';
    }
    const brake = Math.exp(-14 * dt);
    sim.vx[i] *= brake;
    sim.vy[i] *= brake;
    faceWorkPoint(sim, i, bay.yaw + Math.PI, dt);
    return ahead || sim.receivingBays.has(bay.key) ? 'waiting' : 'arrived';
}

export function stepReceivingBay(frame, unit, site, load, radius, shape) {
    const { sim, state, dt } = frame;
    const { i } = unit;
    if (!eligible(sim, i, load)) return;
    const bays = layout(state, site);
    let record = activeRecord(sim, i, load);
    if (record && (!sameBay(record.bay, bays[record.bay.index]) || !aligned(sim, i, record.bay, shape))) {
        leaveReceivingLine(sim, i, load);
        record = null;
    }
    if (!record) {
        if (!load.direction) {
            sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
            sim.taskTimer[i] = 0;
        }
        let bay = bays[load.approach?.index];
        if (!bay || bay.key !== load.approach.key || !frame.isCellPassable(...bay.stand)) {
            leaveReceivingLine(sim, i, load);
            const choice = selectBay(frame, i, bays, load, radius);
            bay = choice?.bay;
            if (!load.direction && choice?.gap > 8 && choice.ahead >= 4) {
                // Leave a margin before changing destination to avoid alternating
                // between two busy stores on opposite sides of the same street.
                return { congested: true, distance: metresToWorld(choice.cost - 2) };
            }
        }
        if (!bay) return 'reroute';
        const status = walkToBay(frame, unit, radius, bay, load);
        if (status === 'retry') {
            leaveReceivingLine(sim, i, load);
            if (sim.taskState[i] === TASK.IDLE && load.direction) return 'reroute';
            if (!load.direction) sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
            return selectBay(frame, i, bays, load, radius, bay.key) ? 'walking' : 'reroute';
        }
        if (status !== 'arrived' || !aligned(sim, i, bay, shape) || actionInterrupted(sim, i)) return status;
        sim.vx[i] = sim.vy[i] = 0;
        if (!load.direction) sim.taskState[i] = TASK.CIV_UNLOAD_HARVEST;
        load.bayKey = bay.key;
        record = { worker: i, uid: load.uid, loadId: load.id, direction: load.direction, bay, phase: 'opening', elapsed: 0, prevElapsed: 0 };
        sim.receivingBays.set(bay.key, record);
    }
    const pickup = load.direction === 'pickup';
    const duration = pickup ? CLOSED_SEC : RECEIVED_SEC;
    if (record.elapsed === duration) return;
    record.prevElapsed = record.elapsed;
    const t = record.elapsed + dt;
    record.elapsed = t >= duration - 1e-6 ? duration : t;
    if (pickup) {
        const left = duration - record.elapsed;
        record.phase = left > RECEIVED_SEC ? 'opening' : left > PLACED_SEC ? 'dispatch'
            : left > OPENING_SEC ? 'lifting' : 'retracting';
    } else {
        record.phase = t < OPENING_SEC - 1e-6 ? 'opening' : t < PLACED_SEC - 1e-6 ? 'placing' : 'intake';
    }
    if (!load.direction) sim.taskTimer[i] = duration - record.elapsed;
    if (record.elapsed === duration) return 'completed';
}
