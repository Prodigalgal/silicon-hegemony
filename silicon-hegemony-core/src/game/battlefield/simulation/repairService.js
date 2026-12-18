import { getFactionEraIndex } from '../../eraCatalog.js';
import { civicDecision } from '../society/civicDecisions.js';
import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { isPassablePlanePoint } from '../continuousPathfinding.js';
import { dispatchRepairRecovery } from '../logistics/repairRecoveryConvoy.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo, creditSettlementCargo } from '../logistics/settlementCargo.js';
import { getVehicleFuelCapacity } from '../logistics/unitFieldSupplies.js';
import { routeDistance, routeHeading } from '../navigation/routeGeometry.js';
import { workRouteMetres } from '../logistics/workSupplyArea.js';
import { moveFieldServiceUnit } from './fieldServiceMovement.js';
import { getAssignedMechanic, getGroundRepairJob, getRepairableGroundSpec, getRepairTicketTechnician, groundVehicleDamageRatio } from './repairDamage.js';
import { indexAdmissionHold } from './medicalAdmissionCommitments.js';
import { hasMedicalMovementOverride } from './medicalWounds.js';
import { fieldRepairSeconds, getRepairStand, isRepairStandOpen, pickRepairStand, readyAtRepairStand, repairApproachPoint,
    REPAIR_INSPECTION_SECONDS } from './repairWorkSite.js';
import { faceWorkPoint } from '../society/walkingTurn.js';

const STAFF_COST = { [R.FOOD]: 4, [R.WOOD]: 3, [R.METAL]: 1 };

function functioning(site) {
    return site?.kind === WORLD_SITE_KINDS.REPAIR_WORKSHOP && site.status === 'operational' && site.hp > 0 && site.ownerFactionId;
}

function workshopAccess(state, workshop, x, y) {
    const era = getFactionEraIndex(state.factions[workshop.ownerFactionId], 3);
    const shape = getSiteFootprint(workshop, { eraIndex: era, campaignMap: state.campaignMap });
    if (!shape) return null;
    const heading = Math.PI / 2 - routeHeading(workshop.planeX, workshop.planeY, x, y);
    for (const offset of [0, -0.65, 0.65, Math.PI]) {
        const point = getSiteFootprintWorkPoint(shape, heading + offset, metresToWorld(8.5));
        if (isPassablePlanePoint(state.campaignMap, ...point)) return point;
    }
    return null;
}

function nearestWorkshop(state, factionId, x, y, supplies = null) {
    let best = 205, result = null;
    for (const site of Object.values(state.worldSites?.byId ?? {})) {
        if (!functioning(site) || site.ownerFactionId !== factionId) continue;
        if (routeDistance(x, y, site.planeX, site.planeY) > metresToWorld(224)) continue;
        if (supplies && !canSpendSettlementCargo(getSettlementCargoEndpoint(state, site.regionId), supplies)) continue;
        const gate = workshopAccess(state, site, x, y);
        if (!gate) continue;
        const distance = workRouteMetres(state.campaignMap, { planeX: x, planeY: y }, ...gate);
        if (distance < best) { best = distance; result = { site, gate }; }
    }
    return result;
}

function repairIngredients(era, field) {
    if (era <= 1) return field ? { [R.WOOD]: 1 } : { [R.WOOD]: 3, [R.METAL]: 1 };
    return field ? { [R.METAL]: 2, [R.MACHINE_PARTS]: 0.4 } : { [R.METAL]: 4, [R.MACHINE_PARTS]: 1.2 };
}

function queueRepairTarget(sim, vehicle, requested = false) {
    const existing = getGroundRepairJob(sim, vehicle);
    if (existing) { existing.requested ||= requested; return existing; }
    const job = { uid: sim.unitUid[vehicle], phase: 'awaiting', requested, queuedAt: sim.simTimeSec,
        resumeAt: sim.simTimeSec, factionIdx: sim.factionIdx[vehicle] };
    sim.groundRepairByVehicle.set(vehicle, job);
    return job;
}

const MAX_SERVICE_ROUTE_CHECKS = 32;
const SERVICE_RANGE_METRES = 108;
const toMetres = distance => distance / metresToWorld(1);
const stancePorts = [-1, 1].flatMap(side => [-0.15, 0.16].map(forward => ({ side, forward })));

function candidateServiceRoute(sim, state, vehicle, mechanic, openPorts, budget) {
    const x = sim.x[mechanic], y = sim.y[mechanic];
    const from = { planeX: x, planeY: y };
    const positions = openPorts.map(({ port, stand }) => {
        const approach = repairApproachPoint(sim, vehicle, mechanic, port, stand);
        // Prefer the same nearest side as ordinary physical servicing. The
        // approach check below can still reject it and try another side.
        return { port, approach, stand, direct: routeDistance(x, y, ...stand.point) };
    }).sort((a, b) => a.direct - b.direct);
    for (const { port, approach, stand } of positions) {
        if (budget.left <= 0) return null;
        budget.left--;
        const route = workRouteMetres(state.campaignMap, from, ...approach);
        const lastLeg = toMetres(routeDistance(...approach, ...stand.point));
        if (Number.isFinite(route) && route + lastLeg <= SERVICE_RANGE_METRES * 1.55) return { port, metres: route + lastLeg };
    }
    return null;
}

function assignMechanics(sim, state) {
    const candidates = [...sim.groundRepairByVehicle].filter(([, job]) => job.phase === 'awaiting' && job.resumeAt <= sim.simTimeSec);
    const urgency = (vehicle, job) => groundVehicleDamageRatio(sim, vehicle)
        + Math.min(0.7, Math.max(0, sim.simTimeSec - (job.queuedAt ?? job.resumeAt)) / 180);
    candidates.sort(([a, first], [b, second]) => Number(second.requested) - Number(first.requested)
        || urgency(b, second) - urgency(a, first) || sim.unitUid[a] - sim.unitUid[b]);
    const budget = { left: MAX_SERVICE_ROUTE_CHECKS };
    for (const [vehicle, job] of candidates) {
        if (budget.left <= 0) break;
        if (!sim.alive[vehicle] || sim.unitUid[vehicle] !== job.uid || sim.suppression[vehicle] > 0.72) continue;
        const available = [];
        for (const [index, technician] of sim.repairTechnicians) {
            if (!sim.alive[index] || technician.uid !== sim.unitUid[index]
                || technician.target != null || sim.factionIdx[index] !== job.factionIdx || hasMedicalMovementOverride(sim, index)
                || sim.embarkedFerryId[index] >= 0 || (technician.retryAt ?? 0) > sim.simTimeSec) continue;
            const distance = toMetres(routeDistance(sim.x[index], sim.y[index], sim.x[vehicle], sim.y[vehicle]));
            if (distance > SERVICE_RANGE_METRES) continue;
            const factor = 1 + sim.fatigue[index] * 0.35, partPenalty = technician.kits > 0 ? 0 : 25;
            available.push({ index, technician, factor, partPenalty, heuristic: distance * factor + partPenalty });
        }
        if (!available.length) {
            if (job.blockedReason == null) job.blockedReason = 'waiting_mechanic';
            continue;
        }
        available.sort((a, b) => a.heuristic - b.heuristic || a.technician.uid - b.technician.uid);
        const openPorts = stancePorts.map(port => ({ port, stand: getRepairStand(sim, vehicle, port) }))
            .filter(access => isRepairStandOpen(state, access.stand));
        let pick = null;
        for (const option of available.slice(0, 6)) {
            const route = candidateServiceRoute(sim, state, vehicle, option.index, openPorts, budget);
            if (!route) continue;
            const score = route.metres * option.factor + option.partPenalty;
            if (!pick || score < pick.score || (score === pick.score && option.technician.uid < pick.technician.uid)) {
                pick = { ...option, ...route, score };
            }
        }
        if (!pick) {
            if (budget.left > 0 && job.blockedReason !== 'access_blocked') {
                job.blockedReason = 'access_blocked';
                sim.summaryRevision++;
            }
            continue;
        }
        const { technician, index } = pick;
        job.mechanic = index;
        job.mechanicUid = technician.uid;
        job.workPort = pick.port;
        job.phase = 'approach';
        job.blockedReason = null;
        technician.target = vehicle;
        technician.path = null;
        technician.startedAt = sim.simTimeSec;
        civicDecision(sim, index, { reason: job.requested ? 'player_repair_request' : 'priority_repair',
            next: 'inspect_vehicle', targetId: job.uid, targetKind: 'unit', travelMetres: pick.metres });
    }
}

function releaseTechnician(job, technician) {
    if (job) { job.mechanic = null; job.mechanicUid = null; }
    technician.target = null;
    technician.path = null;
}

const AT_STAND = metresToWorld(0.075);

function refundFieldKit(job, technician) {
    if (technician && job.phase === 'field' && job.kitReserved !== false) technician.kits += 1;
    delete job.fieldElapsed;
    delete job.prevFieldElapsed;
    delete job.kitReserved;
}

function retryApproach(job, technician, port = job.workPort) {
    refundFieldKit(job, technician);
    job.workPort = port;
    job.phase = 'approach';
    technician.path = null;
    delete technician.approachTarget;
}

function pauseRepair(sim, job, technician, reason, delay) {
    if (technician && sim.alive[job.mechanic]) civicDecision(sim, job.mechanic, { reason,
        next: 'seek_available_work', targetId: job.uid, targetKind: 'unit' });
    refundFieldKit(job, technician);
    if (technician) releaseTechnician(job, technician);
    delete job.workPort;
    job.phase = 'awaiting';
    job.blockedReason = reason;
    job.resumeAt = sim.simTimeSec + delay;
    delete job.resupplySiteId;
    delete job.resupplyGate;
    sim.summaryRevision++;
}

function handleFieldRepair(sim, state, vehicle, job, deferStateWrites, dt) {
    const mechanic = job.mechanic;
    const technician = getAssignedMechanic(sim, vehicle, job);
    if (job.phase === 'clear') {
        const stand = getRepairStand(sim, vehicle, job.workPort);
        const clear = technician && stand && sim.embarkedFerryId[mechanic] < 0
            && routeDistance(sim.x[mechanic], sim.y[mechanic], sim.x[vehicle], sim.y[vehicle]) < stand.clearRadius;
        if (clear && sim.simTimeSec < job.resumeAt) {
            if (!hasMedicalMovementOverride(sim, mechanic)) {
                moveFieldServiceUnit(sim, state, mechanic, stand.clearPoint, 1.15, dt, technician, 0, 0.07, stand.yaw);
            }
        } else {
            if (technician) releaseTechnician(job, technician);
            sim.groundRepairByVehicle.delete(vehicle);
            sim.summaryRevision += 1;
        }
        return;
    }
    if (!technician || fieldRepairExpired(sim, technician, vehicle) || sim.embarkedFerryId[mechanic] >= 0) {
        if (technician) technician.retryAt = sim.simTimeSec + 12;
        pauseRepair(sim, job, technician, 'mechanic_unavailable', 5);
        job.mechanic = job.mechanicUid = null;
        return;
    }
    if (hasMedicalMovementOverride(sim, mechanic)) {
        pauseRepair(sim, job, technician, 'mechanic_unavailable', 4);
        return;
    }
    if (job.phase === 'resupply') {
        const workshop = state.worldSites?.byId?.[job.resupplySiteId];
        if (!functioning(workshop) || workshop.ownerFactionId !== sim.factionIds[job.factionIdx]) {
            pauseRepair(sim, job, technician, 'workshop_unavailable', 3);
        } else if (moveFieldServiceUnit(sim, state, mechanic, job.resupplyGate, 2.1, dt, technician, metresToWorld(0.7))) {
            job.phase = 'collect_parts';
        }
        return;
    }
    if (job.phase === 'collect_parts') return;
    let stand = getRepairStand(sim, vehicle, job.workPort);
    if (job.phase === 'approach') {
        if ((job.nextPortCheck ?? 0) <= sim.simTimeSec || !stand) {
            job.nextPortCheck = sim.simTimeSec + 0.65;
            if (!isRepairStandOpen(state, stand)) {
                job.workPort = pickRepairStand(sim, state, vehicle, mechanic);
                stand = getRepairStand(sim, vehicle, job.workPort);
            }
        }
        if (!stand) {
            pauseRepair(sim, job, technician, 'access_blocked', 5);
            return;
        }
        const point = repairApproachPoint(sim, vehicle, mechanic, job.workPort, stand);
        if (!technician.approachTarget || routeDistance(...technician.approachTarget, ...point) > metresToWorld(0.28)) {
            technician.approachTarget = point;
            technician.path = null;
        }
        const final = point === stand.point;
        if (moveFieldServiceUnit(sim, state, mechanic, point, 2.4, dt, technician, final ? AT_STAND : 0,
            final ? 0.07 : 0.12) && final) {
            faceWorkPoint(sim, mechanic, stand.yaw, dt);
            if (readyAtRepairStand(sim, vehicle, mechanic, stand)) {
                job.phase = 'evaluate';
                job.resumeAt = sim.simTimeSec + REPAIR_INSPECTION_SECONDS;
            }
        }
        return;
    }
    if (!readyAtRepairStand(sim, vehicle, mechanic, stand)) {
        retryApproach(job, technician, stand ? job.workPort : null);
        return;
    }
    if (job.phase === 'field') {
        const duration = fieldRepairSeconds(sim.unitEra[vehicle]);
        // Old field jobs only saved a deadline. They return to the approach
        // if no work position was saved, reusing the refunded kit exactly once.
        const elapsed = job.fieldElapsed ?? Math.max(0, Math.min(duration, duration - (job.resumeAt - sim.simTimeSec)));
        job.prevFieldElapsed = elapsed;
        job.fieldElapsed = Math.min(duration, elapsed + dt);
        if (job.fieldElapsed < duration - 1e-7) return;
        const repairAmount = sim.maxHp[vehicle] * (groundVehicleDamageRatio(sim, vehicle) >= 0.78 ? 0.21 : 0.17);
        sim.hp[vehicle] = Math.min(sim.maxHp[vehicle], sim.hp[vehicle] + repairAmount);
        const capacity = getVehicleFuelCapacity(sim.role[vehicle], sim.unitEra[vehicle]);
        if (capacity && sim.unitFuel[vehicle] <= 0 && technician.emergencyFuel > 0) {
            sim.unitFuel[vehicle] = Math.min(capacity, technician.emergencyFuel);
            technician.emergencyFuel = 0;
        }
        // Keep the technician's narrow collision pair until they have taken
        // a few steps back. Swapping back to the broad sphere at the instant
        // of settlement would push both actors away from the work position.
        job.kitReserved = false;
        job.phase = 'clear';
        job.resumeAt = sim.simTimeSec + 6;
        technician.path = null;
        sim.summaryRevision += 1;
    } else if (!deferStateWrites && job.phase === 'evaluate') {
        authorizeFieldWork(sim, state, vehicle, job, technician);
    }
}

function fieldRepairExpired(sim, technician, vehicle) {
    return sim.simTimeSec - technician.startedAt > 82 || sim.suppression[vehicle] > 0.84;
}

function authorizeFieldWork(sim, state, vehicle, job, technician) {
    if (job.resumeAt > sim.simTimeSec) return;
    const mechanic = job.mechanic;
    const stand = getRepairStand(sim, vehicle, job.workPort);
    if (!readyAtRepairStand(sim, vehicle, mechanic, stand) || !isRepairStandOpen(state, stand)) {
        retryApproach(job, technician, null);
        return;
    }
    const era = sim.unitEra[vehicle];
    const factionId = sim.factionIds[job.factionIdx];
    if (groundVehicleDamageRatio(sim, vehicle) >= 0.78) {
        const workshop = nearestWorkshop(state, factionId, sim.x[vehicle], sim.y[vehicle], repairIngredients(era, false));
        if (workshop && dispatchRepairRecovery(sim, state, job, workshop.site, workshop.gate, vehicle)) {
            releaseTechnician(job, technician);
            return;
        }
    }
    if (technician.kits > 0) {
        technician.kits -= 1;
        job.kitReserved = true;
        job.fieldElapsed = job.prevFieldElapsed = 0;
        job.resumeAt = sim.simTimeSec + fieldRepairSeconds(era);
        job.phase = 'field';
    } else {
        const workshop = nearestWorkshop(state, factionId, sim.x[mechanic], sim.y[mechanic], repairIngredients(era, true));
        if (!workshop) {
            pauseRepair(sim, job, technician, 'waiting_parts', 11);
            return;
        }
        job.resupplySiteId = workshop.site.id;
        job.resupplyGate = workshop.gate;
        job.phase = 'resupply';
        civicDecision(sim, job.mechanic, { reason: 'waiting_parts', next: 'collecting_parts', targetId: workshop.site.id });
        job.blockedReason = 'collecting_parts';
        technician.path = null;
    }
}

function collectRepairParts(sim, state, vehicle, job, technician) {
    const site = state.worldSites.byId[job.resupplySiteId];
    const era = sim.unitEra[vehicle];
    if (!functioning(site) || site.ownerFactionId !== sim.factionIds[job.factionIdx]
        || routeDistance(sim.x[job.mechanic], sim.y[job.mechanic], ...job.resupplyGate) > metresToWorld(0.85)) {
        pauseRepair(sim, job, technician, 'workshop_unavailable', 3);
        return;
    }
    const endpoint = getSettlementCargoEndpoint(state, site.regionId);
    if (!spendSettlementCargo(state, endpoint, repairIngredients(era, true))) {
        pauseRepair(sim, job, technician, 'waiting_parts', 5);
        return;
    }
    technician.kits += 1;
    if (sim.unitFuel[vehicle] <= 0 && getVehicleFuelCapacity(sim.role[vehicle], era) > 0
        && spendSettlementCargo(state, endpoint, { [R.FUEL]: 1 })) technician.emergencyFuel = 1;
    delete job.resupplySiteId;
    delete job.resupplyGate;
    technician.path = null;
    job.phase = 'approach';
    job.blockedReason = null;
    sim.summaryRevision++;
}

function finishWorkshopRepairs(sim, state, vehicle, job) {
    const site = state.worldSites.byId[job.siteId];
    if (!functioning(site) || site.ownerFactionId !== sim.factionIds[job.factionIdx]) {
        pauseRepair(sim, job, null, 'workshop_unavailable', 5);
        job.siteId = null;
        return;
    }
    if (sim.simTimeSec < job.resumeAt) return;
    if (job.phase === 'workshop') {
        const occupied = [...sim.groundRepairByVehicle.values()].filter((active) => active.siteId === site.id && active.phase === 'overhaul').length;
        if (occupied >= (site.level ?? 1)) return;
        const endpoint = getSettlementCargoEndpoint(state, site.regionId);
        if (!spendSettlementCargo(state, endpoint, repairIngredients(sim.unitEra[vehicle], false))) {
            job.resumeAt = sim.simTimeSec + 3.5;
            return;
        }
        job.phase = 'overhaul';
        job.resumeAt = sim.simTimeSec + 7.5 + groundVehicleDamageRatio(sim, vehicle) * 8;
    } else {
        sim.hp[vehicle] = sim.maxHp[vehicle];
        sim.groundRepairByVehicle.delete(vehicle);
        sim.summaryRevision += 1;
    }
}

function staffWorkshops(sim, state) {
    for (const workshop of Object.values(state.worldSites?.byId ?? {})) {
        if (!functioning(workshop)) continue;
        const roster = sim.repairWorkshopStaff.get(workshop.id) ?? { nextAt: sim.simTimeSec + 4 };
        sim.repairWorkshopStaff.set(workshop.id, roster);
        if (roster.nextAt > sim.simTimeSec) continue;
        roster.nextAt = sim.simTimeSec + 15;
        if ([...sim.repairTechnicians.values()].some((person) => person.siteId === workshop.id)) continue;
        const gate = workshopAccess(state, workshop, workshop.planeX, workshop.planeY + 0.01);
        const endpoint = getSettlementCargoEndpoint(state, workshop.regionId);
        const careFood = indexAdmissionHold(sim, state).get(workshop.regionId)?.[R.FOOD] ?? 0;
        if (!gate || endpoint?.territory?.owner !== workshop.ownerFactionId
            || !canSpendSettlementCargo(endpoint, { ...STAFF_COST, [R.FOOD]: STAFF_COST[R.FOOD] + careFood })
            || !spendSettlementCargo(state, endpoint, STAFF_COST)) continue;
        const index = sim.spawnUnit({ role: ROLE.REPAIR_TECHNICIAN, factionId: workshop.ownerFactionId,
            x: gate[0], y: gate[1], campaignMap: state.campaignMap });
        if (index >= 0) sim.repairTechnicians.set(index, { uid: sim.unitUid[index], siteId: workshop.id,
            kits: 2, emergencyFuel: Number(getFactionEraIndex(state.factions[workshop.ownerFactionId], 3) >= 2
                && spendSettlementCargo(state, endpoint, { [R.FUEL]: 1 })), target: null });
        else creditSettlementCargo(state, endpoint, STAFF_COST);
    }
}

export function flushRepairStateWrites(sim, state) {
    if (sim._workshopStaffScanPending) {
        sim._workshopStaffScanPending = false;
        staffWorkshops(sim, state);
    }
    for (const [vehicle, job] of sim.groundRepairByVehicle) {
        if (!sim.alive[vehicle] || sim.unitUid[vehicle] !== job.uid) continue;
        if (job.phase === 'evaluate' || job.phase === 'collect_parts') {
            const tech = getAssignedMechanic(sim, vehicle, job);
            if (tech && !hasMedicalMovementOverride(sim, job.mechanic)) {
                if (job.phase === 'evaluate') authorizeFieldWork(sim, state, vehicle, job, tech);
                else collectRepairParts(sim, state, vehicle, job, tech);
            }
        } else if (job.phase === 'workshop' || job.phase === 'overhaul') finishWorkshopRepairs(sim, state, vehicle, job);
    }
}

export function stepRepairService(sim, state, dt, deferStateWrites = false) {
    if (!sim.groundRepairByVehicle) return;
    for (const [index, tech] of sim.repairTechnicians) {
        if (!sim.alive[index] || sim.unitUid[index] !== tech.uid || sim.role[index] !== ROLE.REPAIR_TECHNICIAN) sim.repairTechnicians.delete(index);
    }
    for (const [vehicle, job] of sim.groundRepairByVehicle) {
        if (!getRepairableGroundSpec(sim, vehicle) || sim.unitUid[vehicle] !== job.uid || sim.factionIdx[vehicle] !== job.factionIdx) {
            const tech = getRepairTicketTechnician(sim, vehicle, job);
            if (tech) {
                refundFieldKit(job, tech);
                releaseTechnician(job, tech);
            }
            sim.groundRepairByVehicle.delete(vehicle);
        } else if (['approach', 'evaluate', 'field', 'clear', 'resupply', 'collect_parts'].includes(job.phase)) {
            handleFieldRepair(sim, state, vehicle, job, deferStateWrites, dt);
        } else if ((job.phase === 'tow' || job.phase === 'recovery') && !sim.convoys.some((convoy) => convoy.id === job.convoyId)) {
            job.phase = 'awaiting';
            job.convoyId = null;
            job.resumeAt = sim.simTimeSec + 5;
        }
    }
    if (sim.simTimeSec >= (sim._repairSurveyAt ?? 0)) {
        sim._repairSurveyAt = sim.simTimeSec + 0.75;
        for (let i = 0; i < sim.aliveListLen; i += 1) {
            const index = sim.aliveIndices[i];
            if (!sim.alive[index] || sim.embarkedFerryId[index] >= 0) continue;
            if (sim.role[index] === ROLE.REPAIR_TECHNICIAN) {
                if (!sim.repairTechnicians.has(index)) sim.repairTechnicians.set(index, { uid: sim.unitUid[index], kits: 1, target: null });
            } else if (sim.repairTechnicians.size > 0 && groundVehicleDamageRatio(sim, index) >= 0.39 && getRepairableGroundSpec(sim, index)) {
                queueRepairTarget(sim, index);
            }
        }
        assignMechanics(sim, state);
    }
    if (sim.simTimeSec >= (sim._workshopStaffAt ?? 0)) {
        sim._workshopStaffAt = sim.simTimeSec + 2;
        sim._workshopStaffScanPending = true;
    }
    if (!deferStateWrites) flushRepairStateWrites(sim, state);
}

export function orderGroundRepair(sim, factionId, uid) {
    const vehicle = sim.findUnitIdxByUid(Number(uid));
    if (vehicle < 0 || sim.factionIds[sim.factionIdx[vehicle]] !== factionId || !getRepairableGroundSpec(sim, vehicle)) {
        return { ok: false, error: '请选择己方可维修的地面载具或炮组。' };
    }
    if (groundVehicleDamageRatio(sim, vehicle) < 0.025) return { ok: false, error: '该装备当前无维修需求。' };
    queueRepairTarget(sim, vehicle, true);
    sim.summaryRevision += 1;
    return { ok: true };
}
