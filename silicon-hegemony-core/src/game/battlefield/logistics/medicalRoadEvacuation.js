import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { getRoadConvoyClearance } from '../battlefieldVehicleBounds.js';
import { isPassablePlanePoint } from '../continuousPathfinding.js';
import { offsetInPlane, planeDistanceMetres, planeHeading } from '../navigation/planarCourse.js';
import { routeHeading } from '../navigation/routeGeometry.js';
import { firstSiteAlongRoute, getSiteNavigation } from '../navigation/siteNavigation.js';
import { detachEquipmentCrew } from '../simulation/equipmentCrew.js';
import { medicalRoute, medicalRouteRevision } from '../simulation/medicalRoutes.js';
import { operationalHospital } from '../simulation/medicalAdmissionCommitments.js';
import { hospitalEntries, hospitalHasRoom, hospitalStamp } from '../simulation/medicalHospitalAccess.js';
import { getMedicalWound, LEG_INJURY_MASK } from '../simulation/medicalWounds.js';
import { checkAndReserveTransportVehicle } from '../transportFleet.js';
import { resolveRoadDeparture, sendRoadConvoyToParkingLot, stepRoadConvoyRoute, validateRoadWaypointsOnDryLand } from './convoyRoadMotion.js';
import { collectOperationalMotorPools } from './logisticsFacilities.js';
import { beginRoadPassengerTransfer, getRoadPassengerRamp, releasePassengerTransfer, stepPassengerTransfer } from './passengerRampTransfer.js';
import { roadSpeedScale } from './roadTroopProfiles.js';
import { getSettlementCargoEndpoint, spendSettlementCargo } from './settlementCargo.js';
import { assignTransportCrew, waitForTransportCrew } from './transportCrew.js';
import { recordHumanCare, recordHumanCareCost } from '../simulation/humanCostLedger.js';
import { claimMedicalCarryPartner, releasePartner, validCarryPartner } from '../simulation/medicalCarry.js';
import { beginMedicalStretcherTransfer, medicalStretcherRampClear, stepMedicalStretcherTransfer } from './medicalStretcherTransfer.js';

const PURPOSE = 'medical_evacuation';
const FOOT_MIN_METRES = 72;
const PATIENT_RAMP_WALK_METRES = 16;
const HP = 118;
const OFFLOAD_SEARCH_COOLDOWN = 6;
const OFFLOAD_MOVE_LIMIT = 18;
const OFFLOAD_ATTEMPTS = 3;
const stop = c => { c.vx = c.vy = c.moveSpeedRatio = 0; };
const point = (sim, unit) => [sim.x[unit], sim.y[unit]];

function setRoadPath(c, route) {
    c.waypoints = route;
    c.waypointIdx = 1;
    [c.targetX, c.targetY] = route.at(-1);
}

function roadPath(state, from, to, eraIndex) {
    const clearance = getRoadConvoyClearance({ mode: 'road', eraIndex });
    const path = medicalRoute(state, from, to, clearance, getSiteNavigation(state, true));
    return path && validateRoadWaypointsOnDryLand(state.campaignMap, path.waypoints) ? path : null;
}

function hospitalIsCurrent(state, convoy) {
    const hospital = state.worldSites?.byId?.[convoy.medicalHospitalId];
    return operationalHospital(hospital) && hospital.ownerFactionId === convoy.factionId
        && state.territories?.[hospital.regionId]?.owner === convoy.factionId
        && planeDistanceMetres([hospital.planeX, hospital.planeY], convoy.hospitalAtDispatch) < 0.5;
}

// A paid, occupied shuttle keeps the same crew and fuel on redirection.
// The common bed/kit calculator sees the new earmark when we change hospitalId.
function redirectMedicalRoad(sim, state, c, job, patient) {
    const previous = c.medicalPreviousHospitals ?? [];
    if (!c.medicalFuelLoaded || previous.length >= 2 || !c.carriedUnitIndices.length) return false;
    const origin = [c.x, c.y], excluded = new Set([...previous, c.medicalHospitalId]);
    const candidates = Object.values(state.worldSites?.byId ?? {}).filter(site => operationalHospital(site)
        && site.ownerFactionId === c.factionId && !excluded.has(site.id)
        && state.territories?.[site.regionId]?.owner === c.factionId
        && planeDistanceMetres(origin, [site.planeX, site.planeY]) < 240
        && hospitalHasRoom(sim, state, site, patient, true))
        .sort((a, b) => planeDistanceMetres(origin, [a.planeX, a.planeY]) - planeDistanceMetres(origin, [b.planeX, b.planeY])
            || a.id.localeCompare(b.id));
    let next = null;
    for (const site of candidates.slice(0, 4)) {
        for (const entry of hospitalEntries(sim, state, site, patient)) {
            const carStop = offsetInPlane(entry, planeHeading(entry, origin), 8);
            const path = roadPath(state, origin, carStop, c.eraIndex);
            if (!path || path.metres > 320 || (next && next.path.metres <= path.metres)) continue;
            const endYaw = routeHeading(...path.waypoints.at(-2), ...carStop);
            const ramp = offloadRampAt(state, { ...c, x: carStop[0], y: carStop[1], yaw: endYaw }, true);
            if (!ramp) continue;
            const walk = medicalRoute(state, ramp.shore, entry,
                c.medicalStretcher ? metresToWorld(1.53) : undefined);
            if (!walk || walk.metres > 24) continue;
            next = { site, entry, carStop, path };
        }
    }
    if (!next) return false;
    c.medicalPreviousHospitals = [...previous, c.medicalHospitalId];
    c.medicalHospitalId = next.site.id;
    c.hospitalAtDispatch = [next.site.planeX, next.site.planeY];
    c.clinicStop = next.carStop;
    c.roadRevision = medicalRouteRevision(state);
    c.medicalArrived = false;
    Object.assign(job, { hospitalId: next.site.id, hospitalStamp: hospitalStamp(next.site), entry: next.entry,
        transportRevision: c.roadRevision, route: {}, stalled: 0 });
    setRoadPath(c, next.path.waypoints);
    setOffloadBlock(sim, c, 'medical_road_redirected');
    publishStage(sim, c, 'drive');
    return true;
}

export function canWalkMedicalRamp(wound) {
    return !!wound?.stabilized && !(wound.missingLimbs & LEG_INJURY_MASK) && !(wound.bleedPerSec > 0);
}

export function startMedicalRoadEvacuation(sim, state, medic, job, wound, destination) {
    const patient = job.patient;
    if (!wound?.stabilized || wound.bleedPerSec > 0 || job.roadTried || destination.metres < FOOT_MIN_METRES || sim.convoys.length >= 52) return false;
    const stretcher = !canWalkMedicalRamp(wound);
    // Non-ambulatory patients never enter the standard walking roster.
    if (stretcher && !claimMedicalCarryPartner(sim, medic, job)) return false;
    job.roadTried = true;
    const factionIdx = sim.factionIdx[medic], factionId = sim.factionIds[factionIdx];
    const authority = checkAndReserveTransportVehicle(sim, state, factionId, 'road');
    if (!authority.ok) return false;
    const near = point(sim, patient), entry = destination.entry;
    const eraIndex = getFactionEraIndex(state.factions[factionId], 3);
    if (eraIndex < 2) return false; // this pickup uses the existing truck tailgate mesh
    const yards = collectOperationalMotorPools(state, factionId).filter(site => !site.decommission)
        .sort((a, b) => planeDistanceMetres([a.planeX, a.planeY], near) - planeDistanceMetres([b.planeX, b.planeY], near)
            || String(a.id).localeCompare(String(b.id)));
    for (const yard of yards.slice(0, 3)) {
        const home = resolveRoadDeparture(state, yard, near, eraIndex, authority.requiresCrew);
        const heading = planeHeading(home, near);
        for (const offset of [0, 0.65, -.65, 1.08, -1.08]) {
            const pickup = offsetInPlane(near, heading + offset, 7.8);
            const finish = offsetInPlane(entry, planeHeading(entry, pickup), 8);
            const outbound = roadPath(state, home, pickup, eraIndex);
            const inbound = outbound && roadPath(state, pickup, finish, eraIndex);
            if (!outbound || !inbound || (outbound.metres + inbound.metres) / 7.8 + 12 >= destination.metres / 0.97) continue;
            const [x, y] = outbound.waypoints[0];
            const yaw = routeHeading(x, y, ...outbound.waypoints[1]);
            const c = { id: sim.nextConvoyId++, factionId, factionIdx, eraIndex, mode: 'road', purpose: PURPOSE,
                cargoKind: 'medical', cargoScale: 1, status: 'pickup', x, y, prevX: x, prevY: y, originX: x, originY: y,
                yaw, prevYaw: yaw, vx: 0, vy: 0, speed: 7.8 / roadSpeedScale(eraIndex), hp: HP, maxHp: HP,
                vehicleReserved: true, passengerCapacity: stretcher ? 3 : 2, carriedUnitIndices: [], carriedUnitCount: 0,
                homeParkingSiteId: yard.id, homeParkingX: yard.planeX, homeParkingY: yard.planeY, fuel: 0,
                medicalCrew: { patient, patientUid: wound.uid, medic, medicUid: sim.unitUid[medic],
                    ...(stretcher ? { partner: job.partner, partnerUid: job.partnerUid } : {}) },
                medicalStretcher: stretcher,
                medicalHospitalId: destination.site.id, hospitalAtDispatch: [destination.site.planeX, destination.site.planeY],
                clinicStop: finish, medicalStage: 'pickup', stageAt: sim.simTimeSec,
                roadRevision: medicalRouteRevision(state) };
            setRoadPath(c, outbound.waypoints);
            assignTransportCrew(sim, c, authority.requiresCrew, null);
            sim.convoys.push(c);
            Object.assign(job, { phase: 'road_evacuate', roadConvoyId: c.id, roadStage: 'pickup' });
            wound.roadTransportId = c.id;
            wound.awaitingLift = false;
            wound.fieldAidUntil = null;
            sim.summaryRevision += 1;
            return true;
        }
    }
    return false;
}

function validMember(sim, index, uid) {
    return sim.alive[index] && sim.unitUid[index] === uid;
}

function roadJob(sim, c) {
    const team = c.medicalCrew;
    const responder = team && sim.medicalResponders.get(team.medic);
    return responder?.job?.roadConvoyId === c.id && responder.uid === team.medicUid ? responder.job : null;
}

function publishStage(sim, c, stage) {
    c.medicalStage = stage;
    c.stageAt = sim.simTimeSec;
    const job = roadJob(sim, c);
    if (job) job.roadStage = stage;
    sim.summaryRevision += 1;
}

function releaseSeat(sim, c, index, uid) {
    if (index == null || !validMember(sim, index, uid) || sim.embarkedFerryId[index] !== c.id) return;
    sim.embarkedFerryId[index] = -1;
    sim.vx[index] = sim.vy[index] = 0;
}

export function activeMedicalRoadAssignment(sim, unit, job) {
    return job?.phase === 'road_evacuate' && sim.convoys.find(c => c.id === job.roadConvoyId && c.purpose === PURPOSE
        && c.medicalCrew?.medic === unit && c.medicalCrew.medicUid === sim.unitUid[unit]
        && c.medicalCrew.patient === job.patient && c.medicalCrew.patientUid === job.patientUid) || null;
}

export function resumeMedicalRoadOnFoot(sim, unit, job, wound) {
    if (wound?.uid === job.patientUid) {
        if (sim.embarkedFerryId[job.patient] === job.roadConvoyId) sim.embarkedFerryId[job.patient] = -1;
        wound.awaitingLift = false;
        wound.fieldAidUntil = null;
        wound.roadTransportId = null;
        wound.roadHandoff = null;
        delete wound.roadStretcherRamp;
        wound.carriedBy = wound.transport = null;
        wound.careBlock = 'medical_road_interrupted';
    }
    if (sim.medicalResponders.get(unit)?.uid === sim.unitUid[unit] && sim.embarkedFerryId[unit] === job.roadConvoyId) sim.embarkedFerryId[unit] = -1;
    if (job.partner != null) {
        if (sim.unitUid[job.partner] === job.partnerUid && sim.embarkedFerryId[job.partner] === job.roadConvoyId) sim.embarkedFerryId[job.partner] = -1;
        releasePartner(sim, unit, job);
    }
    delete job.roadCarry;
    Object.assign(job, { phase: 'approach', roadConvoyId: null, roadStage: null, reviewAt: 0, approach: null, approachProgress: null,
        hospitalId: null, hospitalStamp: null });
    sim.summaryRevision += 1;
}

function finish(sim, state, c, index, completed = false) {
    const team = c.medicalCrew;
    releasePassengerTransfer(sim, c);
    releaseSeat(sim, c, team.patient, team.patientUid);
    releaseSeat(sim, c, team.medic, team.medicUid);
    releaseSeat(sim, c, team.partner, team.partnerUid);
    delete c.medicalStretcherTransfer;
    delete c.medicalOffload;
    c.carriedUnitIndices = [];
    c.carriedUnitCount = 0;
    const job = roadJob(sim, c);
    const wound = getMedicalWound(sim, team.patient);
    if (job && validMember(sim, team.medic, team.medicUid)) {
        const appointment = completed && hospitalIsCurrent(state, c) ? {
            hospitalId: job.hospitalId, hospitalStamp: job.hospitalStamp, entry: job.entry, transportRevision: job.transportRevision,
        } : null;
        resumeMedicalRoadOnFoot(sim, team.medic, job, wound);
        if (appointment) {
            // Keep the appointment reserved during the transfer from the ramp
            // to the entrance. Only actual admission spends the local kit.
            Object.assign(job, appointment, { roadDelivered: true });
            if (wound?.uid === team.patientUid) wound.careBlock = null;
        }
    } else if (wound?.uid === team.patientUid && wound.roadTransportId === c.id) {
        wound.roadTransportId = null;
        wound.roadHandoff = null;
        delete wound.roadStretcherRamp;
        wound.carriedBy = wound.transport = null;
        wound.awaitingLift = false;
        wound.fieldAidUntil = null;
        wound.careBlock = 'medical_road_interrupted';
        wound.requested = true;
    }
    if (!c.vehicleLossRecorded && c.status !== 'crashing' && sendRoadConvoyToParkingLot(sim, state, c)) return;
    if (c.crewKey) detachEquipmentCrew(sim, state, c.crewKey, { lost: !!c.vehicleLossRecorded });
    sim.convoys.splice(index, 1);
    sim.summaryRevision += 1;
}

function rampAt(state, c) {
    const ramp = getRoadPassengerRamp(state, c);
    if (!ramp) return null;
    const index = getSiteNavigation(state), clearance = metresToWorld(.36);
    // A route beginning inside a footprint may be allowed to move out.
    // A ramp still needs a physically clear landing at its far end.
    return !firstSiteAlongRoute(index, ...ramp.shore, ...ramp.shore, clearance)
        && !firstSiteAlongRoute(index, ...ramp.deck, ...ramp.shore, clearance) ? ramp : null;
}

function followPassengerSeats(sim, c) {
    for (const i of c.carriedUnitIndices) {
        if (!sim.alive[i] || sim.embarkedFerryId[i] !== c.id) continue;
        sim.prevX[i] = sim.x[i]; sim.prevY[i] = sim.y[i];
        sim.x[i] = c.x; sim.y[i] = c.y;
    }
}

function offloadRampAt(state, c, extraRoom = Boolean(c.medicalOffload)) {
    const ramp = rampAt(state, c);
    return ramp && (!c.medicalStretcher || medicalStretcherRampClear(state, ramp, extraRoom)) ? ramp : null;
}

function setOffloadBlock(sim, c, code) {
    const wound = getMedicalWound(sim, c.medicalCrew.patient);
    if (wound?.uid === c.medicalCrew.patientUid && wound.careBlock !== code) {
        wound.careBlock = code;
        sim.summaryRevision += 1;
    }
}

function pickNearbyOffloadStop(state, c, rejected) {
    const origin = [c.x, c.y];
    for (const metres of [7, 12, 17]) {
        for (const turn of [0, .68, -.68, 1.12, -1.12]) {
            const point = offsetInPlane(origin, c.yaw + turn, metres);
            const key = point.map(n => n.toFixed(6)).join(':');
            if (rejected.includes(key) || !isPassablePlanePoint(state.campaignMap, ...point)) continue;
            const path = roadPath(state, origin, point, c.eraIndex);
            if (!path || path.metres > 28) continue;
            const last = path.waypoints.at(-2), aim = routeHeading(...last, ...point);
            if (offloadRampAt(state, { ...c, x: point[0], y: point[1], yaw: aim }, true)) return { path, key };
        }
    }
    return null;
}

function waitForClearOffload(sim, state, c) {
    const revision = medicalRouteRevision(state);
    const saved = c.medicalOffload;
    const offload = c.medicalOffload = saved?.revision === revision ? saved
        : { revision, tried: [], checkAt: 0 };
    setOffloadBlock(sim, c, 'medical_offload_wait_clear');
    if (c.medicalStage !== 'hold_exit') publishStage(sim, c, 'hold_exit');
    if (!c.medicalFuelLoaded || offload.tried.length >= OFFLOAD_ATTEMPTS || sim.simTimeSec < offload.checkAt) return;
    offload.checkAt = sim.simTimeSec + OFFLOAD_SEARCH_COOLDOWN;
    const stop = pickNearbyOffloadStop(state, c, offload.tried);
    if (!stop) {
        // Only a real access change or an opening at the current stop can
        // unblock the holding position. Never eject passengers by timeout.
        offload.tried.length = 0;
        offload.checkAt = Number.MAX_SAFE_INTEGER;
        return;
    }
    offload.tried.push(stop.key);
    c.status = 'enroute';
    setRoadPath(c, stop.path.waypoints);
    setOffloadBlock(sim, c, 'medical_offload_moving');
    publishStage(sim, c, 'seek_exit');
}

function exitVehicle(sim, state, c, index, completed = false) {
    stop(c);
    releasePassengerTransfer(sim, c);
    if (!c.carriedUnitIndices.length) { finish(sim, state, c, index); return; }
    const ramp = offloadRampAt(state, c);
    if (!ramp) {
        c.medicalArrived = false;
        waitForClearOffload(sim, state, c);
        return;
    }
    c.medicalArrived = completed && hospitalIsCurrent(state, c);
    if (c.medicalStretcher) {
        const wound = getMedicalWound(sim, c.medicalCrew.patient);
        if (!wound || wound.uid !== c.medicalCrew.patientUid) { finish(sim, state, c, index); return; }
        if (!beginMedicalStretcherTransfer(sim, state, c, ramp, roadJob(sim, c), wound, false)) {
            // Keep the patient secure. Re-evaluate if terrain or the access lane clears.
            waitForClearOffload(sim, state, c);
            return;
        }
    } else beginRoadPassengerTransfer(sim, state, c, ramp, c.carriedUnitIndices, false);
    if (c.medicalOffload) setOffloadBlock(sim, c, 'medical_offload_unloading');
    publishStage(sim, c, 'unloading');
}

export function flushMedicalVehicleFuel(sim, state) {
    for (const convoy of sim.convoys) {
        if (convoy.purpose !== PURPOSE || !convoy.medicalRefuelPending) continue;
        convoy.medicalRefuelPending = false;
        if (convoy.medicalFuelLoaded || convoy.vehicleLossRecorded || convoy.status === 'returning') continue;
        const yard = state.worldSites?.byId?.[convoy.homeParkingSiteId];
        const valid = yard?.status === 'operational' && !yard.decommission && yard.ownerFactionId === convoy.factionId;
        const endpoint = valid && getSettlementCargoEndpoint(state, yard.regionId);
        if (endpoint?.territory?.owner === convoy.factionId && spendSettlementCargo(state, endpoint, { [R.FUEL]: 1 })) {
            convoy.fuel = 1;
            convoy.fuelStarved = false;
            convoy.medicalFuelLoaded = true;
            recordHumanCareCost(sim, convoy.factionId, yard.regionId, { evacuationFuel: 1 });
        } else convoy.medicalFuelRejected = true;
        sim.summaryRevision += 1;
    }
}

export function stepMedicalRoadEvacuation(sim, state, c, index, dt) {
    if (c.purpose !== PURPOSE || c.status === 'returning') return false;
    const { patient, patientUid, medic, medicUid } = c.medicalCrew;
    const wound = getMedicalWound(sim, patient);
    const stage = c.medicalStage;
    if (c.vehicleLossRecorded || c.status === 'crashing') { finish(sim, state, c, index); return true; }
    const job = roadJob(sim, c);
    if (stage === 'unloading') {
        const complete = c.medicalStretcher
            ? stepMedicalStretcherTransfer(sim, state, c, dt, job, wound) === 'arrived'
            : stepPassengerTransfer(sim, c, dt);
        if (complete) finish(sim, state, c, index, c.medicalArrived);
        return true;
    }
    if (stage === 'hold_exit') { exitVehicle(sim, state, c, index); return true; }
    if (stage === 'seek_exit') {
        if (!c.medicalOffload || medicalRouteRevision(state) !== c.medicalOffload.revision
            || sim.simTimeSec - c.stageAt > OFFLOAD_MOVE_LIMIT || waitForTransportCrew(sim, state, c)) {
            exitVehicle(sim, state, c, index);
            return true;
        }
        const movement = stepRoadConvoyRoute(state, c, dt, { stopWorldDist: metresToWorld(.40) });
        followPassengerSeats(sim, c);
        if (movement !== 'moving') exitVehicle(sim, state, c, index);
        return true;
    }
    const canLoad = c.medicalStretcher
        ? wound?.stabilized && !(wound.bleedPerSec > 0) && (c.carriedUnitIndices.length > 0 || (job && validCarryPartner(sim, medic, job)))
        : canWalkMedicalRamp(wound);
    if (!validMember(sim, patient, patientUid) || !validMember(sim, medic, medicUid) || !job
        || wound?.uid !== patientUid || (stage !== 'drive' && !canLoad)
        || sim.simTimeSec - c.stageAt > (stage === 'drive' ? 110 : 48)) {
        exitVehicle(sim, state, c, index);
        return true;
    }
    if (!hospitalIsCurrent(state, c)) {
        if (stage !== 'drive' || !redirectMedicalRoad(sim, state, c, job, patient)) exitVehicle(sim, state, c, index);
        return true;
    }
    if (stage === 'boarding') {
        const progress = c.medicalStretcher ? stepMedicalStretcherTransfer(sim, state, c, dt, job, wound)
            : stepPassengerTransfer(sim, c, dt) ? 'arrived' : 'waiting';
        if (progress === 'waiting') return true;
        if (progress === 'blocked' || c.carriedUnitCount !== (c.medicalStretcher ? 3 : 2) || waitForTransportCrew(sim, state, c)) {
            exitVehicle(sim, state, c, index);
            return true;
        }
        releasePassengerTransfer(sim, c);
        delete c.medicalStretcherTransfer;
        delete job.roadCarry;
        wound.roadHandoff = null;
        const path = roadPath(state, [c.x, c.y], c.clinicStop, c.eraIndex);
        if (!path) { exitVehicle(sim, state, c, index); return true; }
        c.status = 'enroute'; c.roadRevision = medicalRouteRevision(state);
        recordHumanCare(sim, patient, 'evacuated', { state, wound });
        setRoadPath(c, path.waypoints); publishStage(sim, c, 'drive');
        return true;
    }
    if (waitForTransportCrew(sim, state, c)) {
        if (stage === 'drive') exitVehicle(sim, state, c, index);
        return true;
    }
    if (!c.medicalFuelLoaded) {
        if (c.medicalFuelRejected) exitVehicle(sim, state, c, index);
        else c.medicalRefuelPending = true;
        return true;
    }
    if (c.roadRevision !== medicalRouteRevision(state)) {
        const path = roadPath(state, [c.x, c.y], [c.targetX, c.targetY], c.eraIndex);
        if (!path) {
            if (stage !== 'drive' || !redirectMedicalRoad(sim, state, c, job, patient)) exitVehicle(sim, state, c, index);
            return true;
        }
        c.roadRevision = medicalRouteRevision(state);
        setRoadPath(c, path.waypoints);
    }
    const movement = stepRoadConvoyRoute(state, c, dt, { stopWorldDist: metresToWorld(1.6) });
    if (stage === 'drive') {
        followPassengerSeats(sim, c);
        if (movement !== 'moving'
            && (movement === 'arrived' || !redirectMedicalRoad(sim, state, c, job, patient))) {
            exitVehicle(sim, state, c, index, movement === 'arrived');
        }
    } else if (movement !== 'moving') {
        const ramp = movement === 'arrived' && rampAt(state, c);
        const access = ramp && medicalRoute(state, point(sim, patient), ramp.shore);
        if (!access || access.metres > PATIENT_RAMP_WALK_METRES) { finish(sim, state, c, index); return true; }
        stop(c);
        if (c.medicalStretcher) {
            if (!beginMedicalStretcherTransfer(sim, state, c, ramp, job, wound, true)) {
                finish(sim, state, c, index);
                return true;
            }
        } else {
            beginRoadPassengerTransfer(sim, state, c, ramp, [patient, medic], true);
            if (c.passengerTransfer.passengers.length !== 2) { finish(sim, state, c, index); return true; }
        }
        publishStage(sim, c, 'boarding');
    }
    return true;
}
