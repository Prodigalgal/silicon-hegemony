import { metresToWorld } from '../../physicalScale.js';
import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { isPassablePlanePoint } from '../continuousPathfinding.js';
import { firstSiteAlongRoute, getSiteNavigation } from '../navigation/siteNavigation.js';
import { canSpendSettlementCargo, creditSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo } from '../logistics/settlementCargo.js';
import { routeDistance, routeHeading } from '../navigation/routeGeometry.js';
import { moveFieldServiceUnit } from './fieldServiceMovement.js';
import { medicalRoute, medicalRouteRevision, physicallyBesidePatient } from './medicalRoutes.js';
import { chooseMedicalAssignment, clearMedicalRouteFailure, noteMedicalRouteFailure,
    MEDICAL_WALK_SPEED, TRIAGE_REVIEW_SECONDS, TRIAGE_SWITCH_MARGIN } from './medicalTriage.js';
import { offsetInPlane, planeDistanceMetres } from '../navigation/planarCourse.js';
import { activeMedicalRoadAssignment, flushMedicalVehicleFuel, resumeMedicalRoadOnFoot, startMedicalRoadEvacuation } from '../logistics/medicalRoadEvacuation.js';
import { deployRescueSmoke, getMedicalWound, stabilizeMedicalWound, stepMedicalWounds, startSelfAid } from './medicalWounds.js';
import { isUnitRecoveringFromImpact } from './ragdollEvents.js';
import { recordHumanCare, recordHumanCareCost, sampleRegionalRecovery } from './humanCostLedger.js';
import { activeAdmissionDestinations, operationalHospital, PATIENT_COST } from './medicalAdmissionCommitments.js';
import { HUMAN_ACTION_TIMING } from '../humanActionTiming.js';
import { CARRY_GEOMETRY, availableMedic, lowerPatientBeforeRelease, planCarry, releasePartner, stepCarry, validCarryPartner } from './medicalCarry.js';

const STAFF_COST = Object.freeze({ [R.FOOD]: 5, [R.MEDICINE]: 2, [R.WOOD]: 1 });
const RESUPPLY_COST = Object.freeze({ [R.MEDICINE]: 2 });

function hospitalCargoEndpoint(state, hospital) {
    const endpoint = getSettlementCargoEndpoint(state, hospital.regionId);
    return endpoint?.territory?.owner === hospital.ownerFactionId ? endpoint : null;
}

function hospitalEntries(sim, state, hospital, unit) {
    const era = getFactionEraIndex(state.factions[hospital.ownerFactionId], 3);
    const footprint = getSiteFootprint(hospital, { eraIndex: era, campaignMap: state.campaignMap });
    if (!footprint) return [];
    const angle = Math.PI / 2 - routeHeading(hospital.planeX, hospital.planeY, sim.x[unit], sim.y[unit]);
    const radius = metresToWorld(2.4);
    return [0, -0.6, 0.6, Math.PI].map(offset => getSiteFootprintWorkPoint(footprint, angle + offset, radius))
        .filter(point => isPassablePlanePoint(state.campaignMap, ...point));
}

function hospitalStamp(site) {
    return [site.id, site.ownerFactionId, site.planeX, site.planeY, site.modelYaw, site.modelExpansion, site.level].join('|');
}

function activeHospitalAdmissions(sim, state, hospital, except = null) {
    let beds = 0, supplies = 0;
    for (const destination of activeAdmissionDestinations(sim, state, except)) {
        if (destination.ownerFactionId !== hospital.ownerFactionId) continue;
        if (destination.id === hospital.id) beds += 1;
        if (destination.regionId === hospital.regionId) supplies += 1;
    }
    return { beds, supplies };
}

function countOccupiedBeds(sim, hospital) {
    let occupied = 0;
    for (const [unit, wound] of sim.medicalWoundsByUnit) {
        if (sim.alive[unit] && wound.uid === sim.unitUid[unit] && wound.inHospital === hospital.id) occupied += 1;
    }
    return occupied;
}

function hospitalProvision(cost, pendingAdmissions) {
    return {
        ...cost,
        [R.FOOD]: (cost[R.FOOD] ?? 0) + PATIENT_COST[R.FOOD] * pendingAdmissions,
        [R.MEDICINE]: (cost[R.MEDICINE] ?? 0) + PATIENT_COST[R.MEDICINE] * pendingAdmissions,
    };
}

function spendHospitalSupplies(sim, state, hospital, cost) {
    const endpoint = hospitalCargoEndpoint(state, hospital);
    const { supplies } = activeHospitalAdmissions(sim, state, hospital);
    return canSpendSettlementCargo(endpoint, hospitalProvision(cost, supplies)) && spendSettlementCargo(state, endpoint, cost);
}

function hospitalHasRoom(sim, state, hospital, patient, includeReservations) {
    const { beds, supplies } = includeReservations ? activeHospitalAdmissions(sim, state, hospital, patient) : { beds: 0, supplies: 0 };
    return countOccupiedBeds(sim, hospital) + beds < (hospital.level ?? 1) * 3
        && canSpendSettlementCargo(hospitalCargoEndpoint(state, hospital), hospitalProvision(PATIENT_COST, supplies));
}

function nearestHospital(sim, state, unit, { admit = false, exclude = null, method = null } = {}) {
    const factionId = sim.factionIds[sim.factionIdx[unit]];
    const start = [sim.x[unit], sim.y[unit]];
    const index = getSiteNavigation(state);
    const clearance = method ? metresToWorld(CARRY_GEOMETRY[method]?.clearance ?? 0.69) : undefined;
    let result = null, open = false, stocked = false;
    for (const site of Object.values(state.worldSites?.byId ?? {})) {
        if (!operationalHospital(site) || site.ownerFactionId !== factionId
            || planeDistanceMetres(start, [site.planeX, site.planeY]) > 230) continue;
        open = true;
        if (admit && !hospitalHasRoom(sim, state, site, unit, true)) continue;
        stocked = true;
        if (site.id === exclude) continue;
        for (const entry of hospitalEntries(sim, state, site, unit)) {
            const route = medicalRoute(state, start, entry, clearance, index);
            if (!route || route.metres > 420) continue;
            if (!result || route.metres < result.metres || (route.metres === result.metres && site.id < result.site.id)) {
                result = { site, entry, metres: route.metres };
            }
        }
    }
    const block = !open ? 'hospital_unavailable' : !stocked ? 'hospital_no_bed_or_supplies' : 'hospital_route_unreachable';
    return { destination: result, block };
}

function setHospital(job, destination, state) {
    job.hospitalId = destination.site.id;
    job.hospitalStamp = hospitalStamp(destination.site);
    job.entry = destination.entry;
    job.transportRevision = medicalRouteRevision(state);
    job.route = {};
    job.stalled = 0;
}

function stopEvacuation(sim, unit, responder, wound, reason) {
    wound.careBlock = reason;
    wound.retryAt = sim.simTimeSec + (reason === 'hospital_no_bed_or_supplies' ? 15 : 8);
    if (!lowerPatientBeforeRelease(sim, unit, responder.job, wound, reason)) releaseJob(sim, unit, responder);
}

function rerouteEvacuation(sim, state, unit, responder, wound, reason, exclude = null) {
    const job = responder.job;
    const { destination } = nearestHospital(sim, state, job.patient, { admit: true, exclude, method: job.method });
    if (!destination) {
        stopEvacuation(sim, unit, responder, wound, reason);
        return false;
    }
    if (job.hospitalId !== destination.site.id) job.previousHospitalId = job.hospitalId;
    setHospital(job, destination, state);
    if (job.phase === 'admission') job.phase = 'carry';
    job.alternateAtSec = sim.simTimeSec + 3;
    wound.careBlock = null;
    sim.summaryRevision += 1;
    return true;
}

function releaseJob(sim, medic, responder) {
    const job = responder.job;
    if (!job) return;
    const wound = getMedicalWound(sim, job.patient);
    if (wound?.responder === medic && wound.uid === job.patientUid) {
        wound.responder = null;
        if (wound.carriedBy != null || wound.awaitingLift) sim.vx[job.patient] = sim.vy[job.patient] = 0;
        wound.carriedBy = null;
        wound.transport = null;
        wound.awaitingLift = false;
        wound.fieldAidUntil = null;
    }
    releasePartner(sim, medic, job);
    responder.job = null;
    if (sim.unitUid[medic] === responder.uid) sim.vx[medic] = sim.vy[medic] = 0;
    sim.summaryRevision += 1;
}


function setApproach(responder, choice, now) {
    const job = responder.job;
    job.approach = { revision: choice.rev, patientAt: choice.point, points: choice.path.waypoints, cursor: 1 };
    job.reviewAt = now + TRIAGE_REVIEW_SECONDS;
    job.triage = { priority: choice.priority, travelSec: Math.ceil(choice.eta), pressure: choice.pressure >= 0.65 };
}

function chooseRescue(sim, state, medic, responder) {
    const now = sim.simTimeSec;
    const before = responder.job;
    const { current, best } = chooseMedicalAssignment(sim, state, medic, responder);
    if (current && (before?.roadDelivered || !best || best.uid === current.uid || current.path.metres <= 2.8
        || best.score + TRIAGE_SWITCH_MARGIN >= current.score)) {
        setApproach(responder, current, now);
        return true;
    }
    if (before) releaseJob(sim, medic, responder);
    if (!best) return false;
    const wound = getMedicalWound(sim, best.patient);
    if (!wound || wound.uid !== best.uid || wound.responder != null) return false;
    wound.responder = medic;
    clearMedicalRouteFailure(sim, wound);
    responder.resupplyTrip = null;
    responder.resupplyAt = responder.resupplyEntry = null;
    responder.job = { phase: 'approach', patient: best.patient, patientUid: best.uid, createdAt: now };
    setApproach(responder, best, now);
    sim.summaryRevision += 1;
    return true;
}

function approachPatient(sim, state, medic, responder, dt) {
    const job = responder.job, patient = job.patient;
    const pos = [sim.x[medic], sim.y[medic]], target = [sim.x[patient], sim.y[patient]];
    if (physicallyBesidePatient(state, pos, target)) {
        sim.vx[medic] = sim.vy[medic] = 0;
        return true;
    }
    const approach = job.approach;
    const next = approach?.points[approach.cursor];
    if (!next) {
        job.reviewAt = sim.simTimeSec;
        return false;
    }
    const arrived = moveFieldServiceUnit(sim, state, medic, next, MEDICAL_WALK_SPEED, dt, job, 0, 0.09);
    if (arrived && approach.cursor + 1 < approach.points.length) approach.cursor += 1;
    const moved = job.approachProgress && planeDistanceMetres(job.approachProgress.point, [sim.x[medic], sim.y[medic]]) > 0.28;
    if (!job.approachProgress || moved) job.approachProgress = { point: [sim.x[medic], sim.y[medic]], at: sim.simTimeSec };
    else if (sim.simTimeSec - job.approachProgress.at > 2.0) {
        const wound = getMedicalWound(sim, patient);
        if (wound?.uid === job.patientUid) noteMedicalRouteFailure(sim, state, medic, responder, patient, wound);
        releaseJob(sim, medic, responder);
        responder.seekAt = sim.simTimeSec + 0.15;
    }
    return false;
}

function admitPatient(sim, state, unit, responder, wound, hospital) {
    const job = responder.job;
    if (!sim.alive[job.patient] || wound.uid !== job.patientUid || wound.responder !== unit || wound.carriedBy !== unit || !availableMedic(sim, unit, responder)
        || sim.factionIdx[job.patient] !== sim.factionIdx[unit] || sim.embarkedFerryId[job.patient] >= 0
        || (job.method === 'stretcher' && !validCarryPartner(sim, unit, job))
        || routeDistance(sim.x[job.patient], sim.y[job.patient], ...job.entry) > metresToWorld(0.42)) {
        releaseJob(sim, unit, responder);
        return;
    }
    if (!operationalHospital(hospital) || hospital.ownerFactionId !== sim.factionIds[sim.factionIdx[unit]]
        || (job.hospitalStamp && job.hospitalStamp !== hospitalStamp(hospital))
        || !isPassablePlanePoint(state.campaignMap, ...job.entry)) {
        rerouteEvacuation(sim, state, unit, responder, wound, 'hospital_unavailable');
        return;
    }
    const endpoint = hospitalCargoEndpoint(state, hospital);
    if (hospitalHasRoom(sim, state, hospital, job.patient, false) && spendSettlementCargo(state, endpoint, PATIENT_COST)) {
        recordHumanCare(sim, job.patient, 'admitted', { state, wound, territoryId: hospital.regionId });
        recordHumanCareCost(sim, hospital.ownerFactionId, hospital.regionId, { admissionMedicine: PATIENT_COST[R.MEDICINE], admissionFood: PATIENT_COST[R.FOOD] });
        wound.inHospital = hospital.id;
        wound.careBlock = null;
        wound.hospitalExit = job.entry;
        wound.requested = false;
        wound.aidRequest = null;
        wound.bleedPerSec = 0;
        wound.fieldKit = 1;
        const patient = job.patient;
        sim.embarkedFerryId[patient] = 4_000_000 + patient;
        sim.x[patient] = sim.prevX[patient] = hospital.planeX;
        sim.y[patient] = sim.prevY[patient] = hospital.planeY;
    } else {
        rerouteEvacuation(sim, state, unit, responder, wound, 'hospital_no_bed_or_supplies', hospital.id);
        return;
    }
    releaseJob(sim, unit, responder);
}

function stepRescue(sim, state, unit, responder, dt, deferStateWrites) {
    let job = responder.job;
    let wound = getMedicalWound(sim, job.patient);
    if (job.phase === 'road_evacuate') {
        if (activeMedicalRoadAssignment(sim, unit, job)) return;
        resumeMedicalRoadOnFoot(sim, unit, job, wound);
    }
    if (!wound || !sim.alive[job.patient] || wound.uid !== job.patientUid || sim.embarkedFerryId[job.patient] >= 0
        || wound.treatmentUntil || sim.factionIdx[unit] !== sim.factionIdx[job.patient] || sim.passengerTransfersByUnit.has(job.patient)
        || sim.equipmentCrewByUnit.has(job.patient) || isUnitRecoveringFromImpact(sim, job.patient)
        || sim.simTimeSec - job.createdAt > 175) { releaseJob(sim, unit, responder); return; }
    if (job.phase === 'approach') {
        const approach = job.approach;
        if (!approach || approach.revision !== medicalRouteRevision(state)
            || planeDistanceMetres(approach.patientAt, [sim.x[job.patient], sim.y[job.patient]]) > 0.9
            || sim.simTimeSec >= (job.reviewAt ?? 0)) {
            if (!chooseRescue(sim, state, unit, responder)) return;
            job = responder.job;
            wound = getMedicalWound(sim, job.patient);
        }
        if (!approachPatient(sim, state, unit, responder, dt)) return;
    }
    const patient = job.patient;
    if (job.phase === 'approach') {
        if (responder.smokes > 0 && (sim.suppression[patient] > 0.33 || sim.lastThreatAge[patient] < 2.9)) {
            deployRescueSmoke(sim, unit);
            responder.smokes -= 1;
            job.smokeAt = sim.simTimeSec;
        }
        job.phase = 'treat';
        job.untilSec = sim.simTimeSec + HUMAN_ACTION_TIMING.fieldAid;
        sim.yaw[unit] = routeHeading(sim.x[unit], sim.y[unit], sim.x[patient], sim.y[patient]);
        sim.yaw[patient] = sim.yaw[unit] + Math.PI / 2;
        sim.vx[patient] = sim.vy[patient] = 0;
        wound.fieldAidUntil = job.untilSec;
        sim.summaryRevision += 1;
    } else if (job.phase === 'treat') {
        if (!physicallyBesidePatient(state, [sim.x[unit], sim.y[unit]], [sim.x[patient], sim.y[patient]])) {
            job.phase = 'approach';
            job.reviewAt = 0;
            wound.fieldAidUntil = null;
            sim.summaryRevision += 1;
            return;
        }
        sim.vx[patient] = sim.vy[patient] = 0;
        if (sim.simTimeSec < job.untilSec) return;
        if (responder.kits > 0 && !wound.stabilized) {
            responder.kits -= 1;
            stabilizeMedicalWound(sim, patient, wound, 14);
        }
        const { destination, block } = nearestHospital(sim, state, patient, { admit: true });
        if (!destination) {
            stopEvacuation(sim, unit, responder, wound, block);
            return;
        }
        setHospital(job, destination, state);
        wound.careBlock = null;
        if (startMedicalRoadEvacuation(sim, state, unit, job, wound, destination)) return;
        if (!planCarry(sim, state, unit, wound, job)) {
            stopEvacuation(sim, unit, responder, wound, 'evacuation_access_blocked');
        }
    } else {
        let hospital = state.worldSites.byId[job.hospitalId];
        if (job.phase !== 'lower') {
            const usable = operationalHospital(hospital) && hospital.ownerFactionId === sim.factionIds[sim.factionIdx[unit]];
            const origin = [sim.x[patient], sim.y[patient]];
            const changed = usable && job.hospitalStamp && job.hospitalStamp !== hospitalStamp(hospital);
            const mapChanged = job.transportRevision != null && job.transportRevision !== medicalRouteRevision(state);
            const noRoom = usable && !hospitalHasRoom(sim, state, hospital, patient, false);
            const stalled = job.phase === 'carry' && job.stalled >= 1 && sim.simTimeSec >= (job.alternateAtSec ?? 0);
            if (!usable || changed || noRoom || mapChanged || stalled) {
                const keep = mapChanged && usable && !changed && !noRoom && !stalled
                    && medicalRoute(state, origin, job.entry, metresToWorld(CARRY_GEOMETRY[job.method]?.clearance ?? 0.69));
                if (keep) {
                    job.transportRevision = medicalRouteRevision(state);
                    job.route = {};
                } else {
                    const reason = !usable || changed ? 'hospital_unavailable' : noRoom ? 'hospital_no_bed_or_supplies' : 'hospital_route_unreachable';
                    if (!rerouteEvacuation(sim, state, unit, responder, wound, reason, changed ? null : job.hospitalId)) return;
                    hospital = state.worldSites.byId[job.hospitalId];
                }
            }
        }
        const result = stepCarry(sim, state, unit, job, wound, dt);
        if (result === 'blocked') {
            wound.careBlock ??= job.blockedReason ?? 'evacuation_access_blocked';
            wound.retryAt = sim.simTimeSec + 8;
            releaseJob(sim, unit, responder);
            return;
        }
        const arrived = result === 'arrived';
        if (arrived) {
            if (deferStateWrites) job.phase = 'admission';
            else admitPatient(sim, state, unit, responder, wound, hospital);
        }
    }
}

function staffHospitals(sim, state) {
    for (const hospital of Object.values(state.worldSites?.byId ?? {})) {
        if (!operationalHospital(hospital)) continue;
        const staff = sim.medicalHospitals.get(hospital.id) ?? { nextStaffAt: sim.simTimeSec + 5 };
        sim.medicalHospitals.set(hospital.id, staff);
        if (staff.nextStaffAt > sim.simTimeSec) continue;
        staff.nextStaffAt = sim.simTimeSec + 13;
        const onDuty = [...sim.medicalResponders.values()].filter((medic) => medic.homeSite === hospital.id).length;
        if (onDuty >= Math.min(6, (hospital.level ?? 1) + 1)) continue;
        const entry = hospitalEntries(sim, state, hospital, sim.aliveIndices[0] ?? 0)[0];
        if (!entry || !spendHospitalSupplies(sim, state, hospital, STAFF_COST)) continue;
        const medic = sim.spawnUnit({ factionId: hospital.ownerFactionId, role: ROLE.MEDIC, x: entry[0], y: entry[1], campaignMap: state.campaignMap });
        if (medic >= 0) sim.medicalResponders.set(medic, { uid: sim.unitUid[medic], kits: 3, smokes: 1, homeSite: hospital.id });
        else creditSettlementCargo(state, hospitalCargoEndpoint(state, hospital), STAFF_COST);
    }
}

function dischargePatient(sim, state, index, wound, hospital) {
    const nav = getSiteNavigation(state);
    const exits = [
        ...(wound.hospitalExit ? [wound.hospitalExit] : []),
        ...(hospital?.kind === WORLD_SITE_KINDS.HOSPITAL ? hospitalEntries(sim, state, hospital, index) : []),
    ];
    if (!exits.length) exits.push([sim.x[index], sim.y[index]]);
    const open = point => isPassablePlanePoint(state.campaignMap, ...point)
        && !firstSiteAlongRoute(nav, ...point, ...point, metresToWorld(0.38));
    let exit = exits.find(open);
    if (!exit) {
        // A saved doorway can become landlocked or covered by a new site.
        // Only allow a real nearby exit; never appear in a remote town.
        const last = exits[0];
        for (const range of [0.8, 1.6, 3.2, 5.5]) {
            for (let i = 0; i < 8; i += 1) {
                const candidate = offsetInPlane(last, i * Math.PI / 4, range);
                if (open(candidate)) { exit = candidate; break; }
            }
            if (exit) break;
        }
    }
    if (!exit) {
        if (wound.careBlock !== 'hospital_exit_blocked') sim.summaryRevision += 1;
        wound.careBlock = 'hospital_exit_blocked';
        return false;
    }
    wound.inHospital = null;
    sim.embarkedFerryId[index] = -1;
    sim.x[index] = sim.prevX[index] = sim.homeX[index] = exit[0];
    sim.y[index] = sim.prevY[index] = sim.homeY[index] = exit[1];
    sim.vx[index] = sim.vy[index] = 0;
    wound.hospitalExit = null;
    sim.summaryRevision += 1;
    return true;
}

function continueResupply(sim, state, unit, responder, dt) {
    const trip = responder.resupplyTrip;
    if (!trip || responder.job || responder.assist != null) return;
    const hospital = state.worldSites.byId[trip.id];
    if (!operationalHospital(hospital) || hospital.ownerFactionId !== sim.factionIds[sim.factionIdx[unit]]
        || hospitalStamp(hospital) !== trip.stamp || medicalRouteRevision(state) !== trip.revision) {
        responder.resupplyTrip = null;
        responder.seekAt = 0;
        return;
    }
    if (moveFieldServiceUnit(sim, state, unit, trip.entry, 1.8, dt, trip, metresToWorld(0.5))) {
        responder.resupplyAt = trip.id;
        responder.resupplyEntry = trip.entry;
        responder.resupplyTrip = null;
    }
}

export function flushMedicalStateWrites(sim, state) {
    flushMedicalVehicleFuel(sim, state);
    for (const [index, responder] of sim.medicalResponders) {
        const job = responder.job;
        if (job?.phase === 'admission') {
            const hospital = state.worldSites.byId[job.hospitalId];
            const wound = getMedicalWound(sim, job.patient);
            if (wound?.uid === job.patientUid && sim.alive[index] && responder.uid === sim.unitUid[index]) {
                admitPatient(sim, state, index, responder, wound, hospital);
            } else releaseJob(sim, index, responder);
        }
        if (responder.resupplyAt) {
            const hospital = state.worldSites.byId[responder.resupplyAt];
            const entry = responder.resupplyEntry ?? (hospital && hospitalEntries(sim, state, hospital, index)[0]);
            if (availableMedic(sim, index, responder) && !responder.job && responder.assist == null && operationalHospital(hospital)
                && hospital.ownerFactionId === sim.factionIds[sim.factionIdx[index]] && entry
                && isPassablePlanePoint(state.campaignMap, ...entry)
                && planeDistanceMetres([sim.x[index], sim.y[index]], entry) <= (responder.resupplyEntry ? 0.75 : 9)
                && spendHospitalSupplies(sim, state, hospital, RESUPPLY_COST)) {
                responder.kits = 3;
                responder.smokes = 1;
                sim.summaryRevision += 1;
            }
            responder.resupplyAt = null;
            responder.resupplyEntry = null;
        }
    }
    if (sim._hospitalStaffScanPending) {
        sim._hospitalStaffScanPending = false;
        staffHospitals(sim, state);
    }
    sampleRegionalRecovery(sim, state);
}

export function stepMedicalService(sim, state, dt, deferStateWrites = false) {
    if (!sim.medicalWoundsByUnit) return;
    stepMedicalWounds(sim, dt);
    for (const [index, wound] of sim.medicalWoundsByUnit) {
        if (!wound.inHospital) continue;
        const hospital = state.worldSites?.byId?.[wound.inHospital];
        if (!operationalHospital(hospital) || hospital.ownerFactionId !== sim.factionIds[sim.factionIdx[index]]) {
            if (dischargePatient(sim, state, index, wound, hospital)) {
                wound.careBlock = 'hospital_unavailable';
                wound.requested = true;
                wound.retryAt = sim.simTimeSec;
            }
            continue;
        }
        sim.hp[index] = Math.min(sim.maxHp[index], sim.hp[index] + dt * (5.6 + (hospital.level ?? 1) * 1.1));
        if (sim.hp[index] >= sim.maxHp[index] - 0.01 && dischargePatient(sim, state, index, wound, hospital)) {
            wound.requested = false;
            wound.aidRequest = null;
            wound.careBlock = null;
            wound.rehabilitated = true;
            wound.recoveredAt = sim.simTimeSec;
            recordHumanCare(sim, index, 'recovered', { state, wound, territoryId: hospital.regionId });
            sim.summaryRevision += 1;
        }
    }
    for (let i = sim.medicalSmoke.length - 1; i >= 0; i -= 1) {
        if (sim.medicalSmoke[i].expiresAt <= sim.simTimeSec) sim.medicalSmoke.splice(i, 1);
    }
    for (const [index, responder] of sim.medicalResponders) {
        const ride = activeMedicalRoadAssignment(sim, index, responder.job);
        if (!ride && responder.job?.phase === 'road_evacuate') {
            resumeMedicalRoadOnFoot(sim, index, responder.job, getMedicalWound(sim, responder.job.patient));
        }
        if (!sim.alive[index] || sim.role[index] !== ROLE.MEDIC || sim.unitUid[index] !== responder.uid) {
            const job = responder.job;
            const wound = job && getMedicalWound(sim, job.patient);
            if (wound && wound.uid === job?.patientUid && wound.carriedBy === index) wound.careBlock = 'evacuation_interrupted';
            releaseJob(sim, index, responder);
            sim.medicalResponders.delete(index);
        } else if (responder.job && !ride && !availableMedic(sim, index, responder)) {
            const wound = getMedicalWound(sim, responder.job.patient);
            if (wound?.uid === responder.job.patientUid && wound.carriedBy === index) wound.careBlock = 'evacuation_interrupted';
            releaseJob(sim, index, responder);
        } else if (responder.assist != null) {
            const leader = sim.medicalResponders.get(responder.assist);
            if (leader?.job?.partner !== index || leader.job.partnerUid !== responder.uid) responder.assist = null;
        }
    }
    for (let i = 0; i < sim.aliveListLen; i += 1) {
        const index = sim.aliveIndices[i];
        if (sim.role[index] !== ROLE.MEDIC || !sim.alive[index] || sim.embarkedFerryId[index] >= 0
            || isUnitRecoveringFromImpact(sim, index)) continue;
        let responder = sim.medicalResponders.get(index);
        if (!responder) {
            responder = { uid: sim.unitUid[index], kits: 3, smokes: 1 };
            sim.medicalResponders.set(index, responder);
        }
        if (responder.assist != null || !availableMedic(sim, index, responder)) continue;
        if (responder.job) stepRescue(sim, state, index, responder, dt, deferStateWrites);
        else if (sim.simTimeSec >= (responder.seekAt ?? 0)) {
            responder.seekAt = sim.simTimeSec + 0.55;
            if (!chooseRescue(sim, state, index, responder) && !responder.resupplyTrip
                && !responder.resupplyAt && (responder.kits < 3 || responder.smokes < 1)) {
                const { destination } = nearestHospital(sim, state, index);
                if (destination && responder.kits < 3 && destination.metres > 0.5) {
                    responder.resupplyTrip = { id: destination.site.id, entry: destination.entry,
                        stamp: hospitalStamp(destination.site), revision: medicalRouteRevision(state) };
                } else if (destination && planeDistanceMetres([sim.x[index], sim.y[index]], destination.entry) <= 9) {
                    responder.resupplyAt = destination.site.id;
                }
            }
        }
        if (!responder.job) continueResupply(sim, state, index, responder, dt);
    }
    if (sim.simTimeSec >= (sim._scanMedicalHospitalsAt ?? 0)) {
        sim._scanMedicalHospitalsAt = sim.simTimeSec + 2;
        sim._hospitalStaffScanPending = true;
    }
    if (!deferStateWrites) flushMedicalStateWrites(sim, state);
}

export function orderMedicalAid(sim, factionId, unitUid, self = false) {
    const index = sim.findUnitIdxByUid(Number(unitUid));
    const wound = index >= 0 ? getMedicalWound(sim, index) : null;
    if (!wound || sim.factionIds[sim.factionIdx[index]] !== factionId) return { ok: false, error: '请选择己方伤员。' };
    if (wound.rehabilitated) return { ok: false, error: '该单位已出院，没有待处理的救护请求。' };
    if (self) return startSelfAid(sim, index) ? { ok: true } : { ok: false, error: '该单位当前无法自救。' };
    wound.requested = true;
    wound.requestedAtSec ??= sim.simTimeSec;
    wound.retryAt = 0;
    sim.summaryRevision += 1;
    return { ok: true };
}
