import { getFactionEraIndex } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { getSiteFootprint, getSiteFootprintWorkPoint, siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { canWorkOnConstruction } from '../../sovereignty/siteConstructionWork.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS, SOCIETY_TASK_STATES, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { getAirConvoyBodyScale, getSurfaceConvoyBodyScale } from '../battlefieldVehicleBounds.js';
import { hasClearLandLine, isPassablePlanePoint } from '../continuousPathfinding.js';
import { approachCargo, cargoContactProgress, cargoTransferPlan, GRIP_AT } from './cargoTransferMotion.js';
import { cargoWalkRoute } from './cargoWalkRoute.js';
import { cartHandoff } from './cartFreight.js';
import { constructionDestination } from './constructionReceipt.js';
import { chooseCivicWarehouseHandoff, isCivicWarehouseRoadJob, shouldReplanCivicWarehouseHandoff } from './civicWarehouseHandoff.js';
import { GATE_STANDOFF, ROAD_LOADING } from './roadLoadingLayout.js';
import { getMedicalWound, hasMedicalMovementOverride } from '../simulation/medicalWounds.js';

function canHandleCargo(sim, hand) {
    if (!isCrewAlive(sim, hand) || hasMedicalMovementOverride(sim, hand.index)) return false;
    const wound = getMedicalWound(sim, hand.index);
    return !wound?.missingLimbs && !wound?.bleedPerSec;
}

function isCrewAlive(sim, hand) {
    return sim.alive[hand.index] && sim.unitUid[hand.index] === hand.uid;
}

function releaseHand(sim, hand, retire = false) {
    if (hand.worksiteId) {
        retire = true;
        sim.cargoHandlersBySite.delete(hand.worksiteId);
    }
    if (retire) {
        const entry = sim.cargoHandlingByUnit.get(hand.index);
        if (entry === hand || entry?.unitUid === hand.uid) sim.cargoHandlingByUnit.delete(hand.index);
    } else sim.cargoHandlingByUnit.set(hand.index, hand);
    if (isCrewAlive(sim, hand) && sim.taskState[hand.index] === SOCIETY_TASK_STATES.WORKER_HANDLING_CARGO) {
        sim.carryKind[hand.index] = CARRY_KINDS.NONE;
        sim.taskTargetSiteId[hand.index] = null;
        sim.taskState[hand.index] = SOCIETY_TASK_STATES.IDLE;
        sim.vx[hand.index] = sim.vy[hand.index] = 0;
    }
    hand.convoyId = null;
}

export function sweepConvoyCargoHandling(sim, state) {
    if (!sim.cargoHandlersBySite.size) return;
    for (const [siteId, hand] of sim.cargoHandlersBySite) {
        const site = state.worldSites?.byId?.[siteId];
        if (hand.worksiteId) {
            const convoy = sim.convoys.find(c => c.id === hand.convoyId);
            if (!convoy || convoy.payloadDelivered || convoy.status !== 'unloading' || convoy.shipmentRecovery
                || convoy.targetSiteId !== siteId || convoy.shipment?.constructionSiteId !== siteId
                || !constructionDestination(state, hand.factionId, convoy.shipment)
                || !availableForWorksite(sim, hand) || sim.taskState[hand.index] !== SOCIETY_TASK_STATES.WORKER_HANDLING_CARGO) {
                releaseHand(sim, hand);
            }
            continue;
        }
        if (!site || site.status !== 'operational' || site.ownerFactionId !== hand.factionId || !canHandleCargo(sim, hand)) {
            releaseHand(sim, hand, true);
            sim.cargoHandlersBySite.delete(siteId);
            continue;
        }
        if (hand.convoyId == null) continue;
        const stillHandling = sim.convoys.some((c) => c.id === hand.convoyId && c.status === hand.operation && !c.payloadDelivered);
        if (!stillHandling) releaseHand(sim, hand);
    }
}

function getHandoffPoints(state, convoy, site) {
    const era = getFactionEraIndex(state.factions?.[site.ownerFactionId], 3);
    const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: era });
    const sideAngle = Math.atan2((convoy.y - site.planeY) * SANDTABLE_WORLD_H, (convoy.x - site.planeX) * SANDTABLE_WORLD_W);
    const dock = footprint ? getSiteFootprintWorkPoint(footprint, sideAngle, metresToWorld(0.80)) : [site.planeX, site.planeY];
    const air = convoy.mode === 'air';
    if (convoy.mode === 'sea' && footprint) {
        const stepX = footprint.cos * metresToWorld(2.4) / SANDTABLE_WORLD_W;
        const stepY = -footprint.sin * metresToWorld(2.4) / SANDTABLE_WORLD_H;
        const deck = [site.planeX, site.planeY];
        const apron = [deck[0] - stepX, deck[1] - stepY];
        if (hasClearLandLine(state.campaignMap, ...apron, ...deck, 0)) return { dock: apron, deck };
        const fallback = [site.planeX - stepX * 0.5, site.planeY - stepY * 0.5];
        if (hasClearLandLine(state.campaignMap, ...apron, ...fallback, 0)) return { dock: apron, deck: fallback };
        return null;
    }
    const scale = air ? getAirConvoyBodyScale() : getSurfaceConvoyBodyScale(convoy);
    const road = convoy.mode === 'road';
    const cart = convoy.eraIndex <= 1;
    // Stand clear of the fully lowered gate, with room for a load held close to the body.
    const support = cart ? 'cart' : 'tailgate';
    const layout = ROAD_LOADING[support];
    const back = road ? layout.rear * scale + metresToWorld(GATE_STANDOFF) : (cart ? 0.82 : 0.40) * scale;
    const lateral = metresToWorld(air ? 2.0 : road ? layout.lateral : 0.9);
    const yaw = convoy.yaw ?? 0;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    let x = convoy.x + (cos * lateral - sin * back) / SANDTABLE_WORLD_W;
    let y = convoy.y + (-sin * lateral - cos * back) / SANDTABLE_WORLD_H;
    if (air && footprint) {
        // Ramps stay on the taxiway side of the runway, away from the hangar wall.
        const sideX = footprint.sin * metresToWorld(2.2) / SANDTABLE_WORLD_W;
        const sideY = footprint.cos * metresToWorld(2.2) / SANDTABLE_WORLD_H;
        x = convoy.x - sin * back / SANDTABLE_WORLD_W + sideX;
        y = convoy.y - cos * back / SANDTABLE_WORLD_H + sideY;
        const apron = [x + 2.4 * sideX, y + 2.4 * sideY];
        if (hasClearLandLine(state.campaignMap, ...apron, x, y, 0)) return { dock: apron, deck: [x, y] };
    }
    const deck = [x, y];
    if (!isPassablePlanePoint(state.campaignMap, ...dock)) return null;
    if (!isPassablePlanePoint(state.campaignMap, ...deck) || !hasClearLandLine(state.campaignMap, ...dock, ...deck, 0)) {
        // A vehicle may park immediately beside a shoreline. Handle from the
        // dry side of its bed while preserving the reserved warehouse space.
        const clearance = road ? layout.halfWidth * scale + metresToWorld(GATE_STANDOFF) : lateral;
        const side = [convoy.x - cos * clearance / SANDTABLE_WORLD_W,
            convoy.y + sin * clearance / SANDTABLE_WORLD_H];
        if (!isPassablePlanePoint(state.campaignMap, ...side) || !hasClearLandLine(state.campaignMap, ...dock, ...side, 0)) return null;
        return { dock, deck: side };
    }
    return road ? { dock, deck, accessYaw: yaw, support, vehicle: [convoy.x, convoy.y], scale } : { dock, deck };
}

function availableForWorksite(sim, hand) {
    const i = hand.index;
    return canHandleCargo(sim, hand) && sim.role[i] === BATTLEFIELD_ROLES.WORKER
        && sim.factionIds[sim.factionIdx[i]] === hand.factionId && sim.orderMode[i] === UNIT_ORDER_MODES.LOOSE_PATROL
        && sim.embarkedFerryId[i] < 0 && sim.corpsId[i] < 0 && !sim.equipmentCrewByUnit.has(i)
        && !sim.passengerTransfersByUnit.has(i) && !sim.residentialVisits.has(i) && !sim.workMaterialOrdersByUnit.has(i);
}

// A building under construction has no permanent terminal staff. Borrow one
// worker only for this handoff, preferring the builder waiting for this load.
function borrowWorker(sim, state, site, handling) {
    const waiting = !canWorkOnConstruction(site);
    const pickup = handling.transfer.pickup.point;
    const candidates = [];
    const count = sim.aliveListLen || sim.capacity;
    for (let n = 0; n < count; n++) {
        const i = sim.aliveListLen ? sim.aliveIndices[n] : n;
        if (sim.role[i] !== BATTLEFIELD_ROLES.WORKER || sim.carryKind[i] || sim.cargoHandlingByUnit.has(i)
            || sim.suppression[i] > 0.55) continue;
        const standby = waiting && sim.taskState[i] === SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR
            && sim.taskTargetSiteId[i] === site.id;
        if (!standby && (sim.taskState[i] !== SOCIETY_TASK_STATES.IDLE || sim.taskTargetSiteId[i])) continue;
        const distance = Math.hypot((sim.x[i] - pickup[0]) * SANDTABLE_WORLD_W, (sim.y[i] - pickup[1]) * SANDTABLE_WORLD_H);
        if (distance > metresToWorld(100)) continue;
        const hand = { index: i, uid: sim.unitUid[i], factionId: site.ownerFactionId, worksiteId: site.id };
        if (availableForWorksite(sim, hand)) candidates.push({ hand, standby, distance });
    }
    candidates.sort((a, b) => b.standby - a.standby || a.distance - b.distance);
    for (const { hand } of candidates) {
        const start = [sim.x[hand.index], sim.y[hand.index]];
        const walk = cargoWalkRoute(state, handling, start, pickup);
        if (!walk?.every((point, n) => hasClearLandLine(state.campaignMap, ...(walk[n - 1] ?? start), ...point, 0))) continue;
        sim._societyPathByUnit.delete(hand.index);
        sim.cargoHandlersBySite.set(site.id, hand);
        beginHandoff(handling, hand, walk);
        return hand;
    }
    return null;
}

function beginHandoff(handling, hand, walk = null) {
    handling.unitUid = hand.uid;
    handling.walk = walk;
    handling.phase = 'walkToCargo';
    handling.pivot = null;
    handling.age = 0;
}

function requestHandler(sim, state, site, point, handling) {
    const current = sim.cargoHandlersBySite.get(site.id);
    const work = site.status === 'constructing';
    if (current && current.factionId === site.ownerFactionId && Boolean(current.worksiteId) === work
        && (work ? availableForWorksite(sim, current) : canHandleCargo(sim, current))) return current;
    if (current) {
        releaseHand(sim, current, true);
        sim.cargoHandlersBySite.delete(site.id);
    }
    if (work) return borrowWorker(sim, state, site, handling);
    const eraIndex = getFactionEraIndex(state.factions?.[site.ownerFactionId], 3);
    // Each operating terminal has a single physical material handler.
    // Keep the character between transfers so a retry never adds a crew.
    const index = sim.spawnUnit({ factionId: site.ownerFactionId, role: BATTLEFIELD_ROLES.WORKER,
        eraIndex, x: point[0], y: point[1] });
    if (index < 0) return null;
    const hand = { index, uid: sim.unitUid[index], factionId: site.ownerFactionId, convoyId: null };
    sim.cargoHandlersBySite.set(site.id, hand);
    return hand;
}

export function stepConvoyCargoHandling(sim, state, convoy, siteId, dt) {
    if (!siteId) return true;
    const site = state.worldSites?.byId?.[siteId];
    if (convoy.shipment?.constructionSiteId && !convoy.shipmentRecovery && convoy.status === 'unloading') {
        if (convoy.mode !== 'road' || convoy.targetSiteId !== siteId || !convoy.shipment.reserved || !convoy.shipment.pickedUp
            || !site || constructionDestination(state, convoy.factionId, convoy.shipment) !== site) return false;
    } else if (site?.status !== 'operational') return false;
    const operation = convoy.status;
    let handling = convoy.cargoHandling;
    if (handling?.siteId !== siteId || handling.operation !== operation) {
        handling = { siteId, operation, mode: convoy.mode, phase: 'waiting', age: 0, moved: 0,
            total: convoy.cartBoxes?.length || 1, nextAttemptAt: 0 };
        if (operation === 'loading' && convoy.mode === 'road' && convoy.homeParkingSiteId) {
            const parkingYard = state.worldSites?.byId?.[convoy.homeParkingSiteId];
            const footprint = getSiteFootprint(parkingYard, { campaignMap: state.campaignMap });
            if (footprint && siteFootprintDistance(footprint, convoy.x, convoy.y) <= metresToWorld(1.4)) {
                // The paved service apron remains walkable during loading.
                handling.parkingYardSiteId = parkingYard.id;
            }
        }
        convoy.cargoHandling = handling;
    }
    if (handling.phase === 'complete') return true;
    if (sim.simTimeSec < handling.nextAttemptAt) return false;
    const civicRoad=isCivicWarehouseRoadJob(state,convoy)&&!convoy.shipmentRecovery;
    if(civicRoad&&shouldReplanCivicWarehouseHandoff(handling,state.worldSites?.structureRevision??0,state.campaignMap?.sandboxTerrainRevision??0)){
        handling.civicApronReady=false;
        handling.transfer=null;
        handling.walk=null;
    }
    if(civicRoad&&!handling.civicApronReady&&['waiting','walkToCargo'].includes(handling.phase)){
        const current=sim.cargoHandlersBySite.get(site.id);
        if(current?.convoyId!=null&&current.convoyId!==convoy.id&&canHandleCargo(sim,current)){
            handling.nextAttemptAt=sim.simTimeSec+.35;
            handling.civicApronBlocked='terminal_busy';
            return false;
        }
        const valid=current?.factionId===site.ownerFactionId&&canHandleCargo(sim,current);
        const start=valid?[sim.x[current.index],sim.y[current.index]]:null;
        const plan=chooseCivicWarehouseHandoff(state,convoy,site,handling,
            getHandoffPoints(state,convoy,site),start);
        if(!plan){
            handling.nextAttemptAt=sim.simTimeSec+1.5;
            handling.civicApronBlocked='no_walkable_terminal_pose';
            return false;
        }
        handling.points=plan.points;
        handling.walk=plan.walk;
        handling.civicApronReady=true;
        delete handling.civicApronBlocked;
    }
    if (!handling.points) handling.points = getHandoffPoints(state, convoy, site);
    if (convoy.cartBoxes && handling.points?.support === 'cart' && !handling.transfer) {
        const boxIndex = operation === 'loading' ? handling.moved : handling.total - handling.moved - 1;
        const points = cartHandoff(handling.points, boxIndex);
        if (isPassablePlanePoint(state.campaignMap, ...points.deck)
            && hasClearLandLine(state.campaignMap, ...points.dock, ...points.deck, 0)) handling.points = points;
    }
    if (!handling.points) {
        handling.nextAttemptAt = sim.simTimeSec + 0.7;
        return false;
    }
    const { dock } = handling.points;
    handling.transfer ??= cargoTransferPlan(convoy, handling.points);
    const { pickup, drop, kind } = handling.transfer;
    const hand = requestHandler(sim, state, site, dock, handling);
    if (!hand || (hand.convoyId != null && hand.convoyId !== convoy.id)) {
        handling.nextAttemptAt = sim.simTimeSec + 0.25;
        return false;
    }
    const index = hand.index;
    if (hand.uid !== handling.unitUid) beginHandoff(handling, hand, civicRoad ? handling.walk : null);
    hand.convoyId = convoy.id;
    hand.operation = operation;
    sim.cargoHandlingByUnit.set(index, handling);
    sim.taskState[index] = SOCIETY_TASK_STATES.WORKER_HANDLING_CARGO;
    sim.taskTargetSiteId[index] = siteId;
    handling.prevAge = handling.age;
    if (sim.suppression[index] > 0.55) {
        sim.vx[index] = 0;
        sim.vy[index] = 0;
        return false;
    }
    if (handling.phase === 'walkToCargo' || handling.phase === 'carryCargo') {
        const loaded = handling.phase === 'carryCargo';
        sim.carryKind[index] = loaded ? kind : CARRY_KINDS.NONE;
        const destination = loaded ? drop : pickup;
        handling.walk ??= cargoWalkRoute(state, handling, [sim.x[index], sim.y[index]], destination.point);
        if (!handling.walk) {
            sim.vx[index] = sim.vy[index] = 0;
            if (civicRoad && !loaded) {
                handling.civicApronReady=false; handling.transfer=null;
            }
            handling.nextAttemptAt = sim.simTimeSec + 0.65;
            return false;
        }
        const target = handling.walk.length === 1 ? destination : { point: handling.walk[0], yaw: sim.yaw[index], corner: true };
        if (approachCargo(sim, index, target, dt, loaded, handling)) {
            if (handling.walk.length > 1) {
                handling.walk.shift();
                return false;
            }
            // A returning handler may already be beside a closed vehicle. Keep
            // the load on its current support until the platform is horizontal.
            if (ROAD_LOADING[destination.support] && !(convoy.gateProgress >= 1)) return false;
            handling.walk = null;
            handling.phase = loaded ? 'place' : 'lift';
            handling.prevAge = handling.age = 0;
        }
        return false;
    }
    sim.vx[index] = 0;
    sim.vy[index] = 0;
    // A collision or a restored position must not finish a remote lift/drop.
    const station = handling.phase === 'lift' ? pickup : drop;
    if (Math.hypot((sim.x[index] - station.point[0]) * SANDTABLE_WORLD_W,
        (sim.y[index] - station.point[1]) * SANDTABLE_WORLD_H) > metresToWorld(0.12)) {
        handling.phase = handling.phase === 'lift' ? 'walkToCargo' : 'carryCargo';
        handling.prevAge = handling.age = 0;
        handling.walk = null;
        sim.carryKind[index] = handling.phase === 'carryCargo' ? kind : CARRY_KINDS.NONE;
        return false;
    }
    handling.age += dt;
    sim.carryKind[index] = cargoContactProgress(handling) >= GRIP_AT ? kind : CARRY_KINDS.NONE;
    if (handling.age < (handling.phase === 'lift' ? pickup : drop).seconds) return false;
    if (handling.phase === 'lift') {
        handling.prevAge = handling.age = 0;
        handling.phase = 'carryCargo';
        return false;
    }
    handling.moved += 1;
    if (handling.moved < handling.total) {
        handling.phase = 'walkToCargo';
        handling.prevAge = handling.age = 0;
        handling.transfer = null;
        handling.points = null;
        handling.civicApronReady=false;
        handling.walk = null;
        sim.summaryRevision += 1;
        return false;
    }
    handling.phase = 'complete';
    releaseHand(sim, hand);
    return true;
}

export function rebuildCargoHandlingIndex(sim) {
    sim.cargoHandlingByUnit.clear();
    for (const hand of sim.cargoHandlersBySite.values()) {
        if (!isCrewAlive(sim, hand)) continue;
        const convoy = hand.convoyId != null ? sim.convoys.find((entry) => entry.id === hand.convoyId) : null;
        sim.cargoHandlingByUnit.set(hand.index, convoy?.cargoHandling ?? hand);
    }
}
