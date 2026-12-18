import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getSiteConstructionPlan } from '../../src/game/sovereignty/siteConstructionProfiles.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { canUseFieldAidKit, getMedicalWound, LIMB_INJURY, medicalCarePhase, medicalRecoveryMode,
    medicalMovementFactor, medicalSmokeBlocksAim, recordMedicalTrauma } from '../../src/game/battlefield/simulation/medicalWounds.js';
import { flushMedicalStateWrites, orderMedicalAid, stepMedicalService } from '../../src/game/battlefield/simulation/medicalService.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { SOVEREIGNTY_W, SOVEREIGNTY_H, withSandboxTerrainEdits } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { CARRY_GEOMETRY, carryProgress } from '../../src/game/battlefield/simulation/medicalCarry.js';
import { planeDistanceMetres, offsetInPlane } from '../../src/game/battlefield/navigation/planarCourse.js';
import { getRoadPassengerRamp } from '../../src/game/battlefield/logistics/passengerRampTransfer.js';
import { ensureFactionTransportFleet, getFactionVehicleAvailability } from '../../src/game/battlefield/transportFleet.js';
import { describeUnitTask } from '../../src/game/battlefield/autonomy/unitTaskStatus.js';
import { humanCareSnapshot, recordHumanCare, regionalMedicalPriority, sampleRegionalRecovery, districtRecoveryNeeds } from '../../src/game/battlefield/simulation/humanCostLedger.js';
import { buildMcpFactionSnapshot } from '../../src/services/mcpFactionSnapshot.js';
import { buildOnlineGameState } from '../../src/services/client/online/onlineGameSync.js';

import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { indexAdmissionHold } from '../../src/game/battlefield/simulation/medicalAdmissionCommitments.js';
import { availableSettlementFreight } from '../../src/game/battlefield/logistics/settlementFreightDispatch.js';
import { stepRepairService } from '../../src/game/battlefield/simulation/repairService.js';

const FACTION = 'faction_1';
const STEP = 0.1;

function fixture(t, { startingEra = ERA_IDS.MODERN } = {}) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([{ name: '蓝穹', isHuman: true }, { name: '赤铁', isHuman: false }], {
        startMode: 'PROCEDURAL_CAMPAIGN', mapSeed: 'MOTOR-POOL-LOOP-01', archetype: 'continental', regionCount: 44,
        startingEra, frontierFounding: true, pixelSandbox: true,
    }));
    const sim = ensureBattlefieldSimulation(state);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    const city = Object.values(state.worldSites.byId).find((site) => site.kind === WORLD_SITE_KINDS.CITY && site.ownerFactionId === FACTION);
    const hospital = { id: 'test-hospital', kind: WORLD_SITE_KINDS.HOSPITAL, ownerFactionId: FACTION,
        regionId: city.regionId, planeX: city.planeX + 0.035, planeY: city.planeY, level: 1, hp: 325, maxHp: 325, status: 'operational' };
    state.worldSites.byId[hospital.id] = hospital;
    const storage = () => state.totalWarSandbox.settlements.byId[`settlement:${city.regionId}`].storage;
    Object.assign(storage(), { medicine: 40, food: 40, wood: 40 });
    const footprint = getSiteFootprint(hospital, { campaignMap: state.campaignMap, eraIndex: 3 });
    const point = getSiteFootprintWorkPoint(footprint, 0.28, metresToWorld(6));
    function spawn(role, dx = 0, dy = 0) {
        const index = sim.spawnUnit({ factionId: FACTION, role, x: point[0] + dx, y: point[1] + dy, campaignMap: state.campaignMap,
            exactPosition: true, ignoreFactionLimit: true });
        assert.ok(index >= 0);
        sim.aliveIndices[sim.aliveListLen++] = index;
        return index;
    }
    return { engine, sim, state, point, hospital, storage, spawn };
}

function woundUnit(sim, patient) {
    sim.hp[patient] = sim.maxHp[patient] * 0.43;
    const wounded = recordMedicalTrauma(sim, patient, sim.maxHp[patient] * 0.57, true);
    assert.ok(wounded?.bleedPerSec > 0);
    return wounded;
}

const pos = (sim, i) => [sim.x[i], sim.y[i]];

test('functional recovery and aid capacity use the authoritative wound and survive cold restore', t => {
    const { state, sim, spawn } = fixture(t);
    const client = spawn(ROLE.CIVILIAN);
    const uid = sim.unitUid[client];
    const arms = LIMB_INJURY.LEFT_ARM | LIMB_INJURY.RIGHT_ARM;
    const wound = { uid, missingLimbs: arms, fieldKit: 1, bleedPerSec: 1, lastTraumaAt: 0 };
    sim.medicalWoundsByUnit.set(client, wound);
    sim.simTimeSec = 10;
    assert.equal(canUseFieldAidKit(wound), false);
    assert.equal(orderMedicalAid(sim, FACTION, uid, true).ok, false);
    stepMedicalService(sim, state, STEP, true);
    assert.equal(wound.fieldKit, 1);
    assert.equal(wound.aidRequest?.reason, 'limb_injury');
    Object.assign(wound, { rehabilitated: true, stabilized: true, bleedPerSec: 0,
        aidRequest: null, missingLimbs: LIMB_INJURY.LEFT_LEG });
    assert.equal(medicalRecoveryMode(wound), 'mobility_aid');
    assert.equal(medicalCarePhase(sim, client, wound), 'discharged');
    assert.equal(orderMedicalAid(sim, FACTION, uid, false).ok, false);
    assert.ok(medicalMovementFactor(sim, client) > 0 && medicalMovementFactor(sim, client) < 1);
    wound.missingLimbs |= arms;
    const revived = new BattlefieldSimulation();
    hydrateBattlefieldSnapshot(revived, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    const slot = revived.findUnitIdxByUid(uid);
    const restored = getMedicalWound(revived, slot);
    assert.equal(medicalRecoveryMode(restored), 'assisted');
    assert.equal(medicalMovementFactor(revived, slot), 0);
});

test('walking recovery takes a local light-duty slot while assisted movement does not; physical shift resumes on reload', t => {
    const { sim, state, hospital, spawn, storage } = fixture(t);
    state.aiControls.worldAutonomyEnabled = true;
    const walking = spawn(ROLE.CIVILIAN);
    const moreHelp = spawn(ROLE.CIVILIAN, 0.0009, -0.0002);
    const identity = i => ({ uid: sim.unitUid[i], stabilized: true, rehabilitated: true, recoveredAt: 0, bleedPerSec: 0 });
    sim.medicalWoundsByUnit.set(walking, { ...identity(walking), missingLimbs: LIMB_INJURY.LEFT_LEG });
    sim.medicalWoundsByUnit.set(moreHelp, { ...identity(moreHelp),
        missingLimbs: LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG });
    const before = { ...storage() }, helpedStart = pos(sim, moreHelp);
    sim.medicalHospitals.set(hospital.id, { nextStaffAt: 1000 });
    const step = runtime => runtime._fixedStep(0.05, state, { deferStateWrites: true });
    for (let i = 0; i < 760 && getMedicalWound(sim, walking)?.lightDuty?.phase !== 'working'; i++) step(sim);
    const duty = getMedicalWound(sim, walking).lightDuty;
    assert.equal(duty?.phase, 'working', JSON.stringify(duty));
    assert.equal(duty.siteId, hospital.id);
    assert.equal(sim.taskState[walking], TASK.CIV_LIGHT_DUTY);
    assert.equal(describeUnitTask(sim, state, walking).action, 'civil_light_duty');
    assert.equal(sim.taskState[moreHelp], TASK.IDLE);
    assert.deepEqual(pos(sim, moreHelp), helpedStart);
    const copy = new BattlefieldSimulation();
    hydrateBattlefieldSnapshot(copy, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    const worker = copy.findUnitIdxByUid(identity(walking).uid);
    assert.equal(getMedicalWound(copy, worker).lightDuty.phase, 'working');
    for (let i = 0; i < 260 && !getMedicalWound(copy, worker).lightDutyCount; i++) step(copy);
    assert.equal(getMedicalWound(copy, worker).lightDutyCount, 1);
    assert.equal(storage().medicine, before.medicine);
    assert.equal(storage().food, before.food);
});

function rescue(t) {
    const context = fixture(t);
    const { sim, spawn } = context;
    const patient = spawn(ROLE.WORKER);
    const front = spawn(ROLE.MEDIC, 0.00028, 0.00023);
    const rear = spawn(ROLE.MEDIC, 0.00084, 0.00048);
    const wound = woundUnit(sim, patient);
    wound.requested = true;
    wound.fieldKit = 0;
    return { ...context, patient, front, rear, wound };
}

function advanceTo(sim, state, medic, phase) {
    for (let i = 0; i < 380; i++) {
        sim.simTimeSec += STEP;
        stepMedicalService(sim, state, STEP, true);
        const job = sim.medicalResponders.get(medic)?.job;
        if (job?.phase === phase) return job;
    }
    assert.fail(`Did not enter ${phase}`);
}

test('平民主动求援，己方医护无需指令即可接手，安全的步兵自行消耗敷料', (t) => {
    const { sim, state, point, spawn, hospital, storage } = fixture(t);
    const civilian = spawn(ROLE.CIVILIAN);
    const soldier = spawn(ROLE.RIFLEMAN, -0.0008, 0.00050);
    const enemy = sim.spawnUnit({ factionId: 'faction_2', role: ROLE.MEDIC, x: point[0], y: point[1],
        campaignMap: state.campaignMap, exactPosition: true, ignoreFactionLimit: true });
    assert.ok(enemy >= 0);
    sim.aliveIndices[sim.aliveListLen++] = enemy;
    const caseWound = woundUnit(sim, civilian);
    caseWound.missingLimbs = 0;
    caseWound.fieldKit = 0;
    const selfWound = woundUnit(sim, soldier);
    selfWound.missingLimbs = 0;
    sim.lastThreatAge[soldier] = 12;

    sim.simTimeSec += STEP;
    stepMedicalService(sim, state, STEP, true);
    assert.equal(caseWound.aidRequest.reason, 'bleeding');
    assert.equal(sim.getUnitDetailSnapshot(civilian, state).medical.phase, 'wait_for_aid');
    assert.equal(describeUnitTask(sim, state, civilian).action, 'wait_for_aid');
    assert.ok(!selfWound.aidRequest);
    assert.ok(!sim.medicalResponders.get(enemy)?.job);
    const recorded = caseWound.aidRequest.sinceSec;
    for (let i = 0; i < 41; i += 1) {
        sim.simTimeSec += STEP;
        stepMedicalService(sim, state, STEP, true);
    }
    assert.equal(caseWound.aidRequest.sinceSec, recorded);
    assert.ok(!sim.medicalResponders.get(enemy)?.job);
    assert.equal(selfWound.fieldKit, 0);
    assert.equal(selfWound.bleedPerSec, 0);
    assert.equal(sim.getUnitDetailSnapshot(soldier, state).medical.phase, 'stabilized');

    const medic = spawn(ROLE.MEDIC, 0.00028, 0.00023);
    const loaded = new BattlefieldSimulation({ seed: 1777 });
    hydrateBattlefieldSnapshot(loaded, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    loaded._rebuildSpatialHash();
    assert.equal(getMedicalWound(loaded, civilian).aidRequest.sinceSec, recorded);
    advanceTo(loaded, state, medic, 'approach');
    assert.equal(loaded.medicalResponders.get(medic).job.patientUid, loaded.unitUid[civilian]);
    assert.equal(loaded.getUnitDetailSnapshot(civilian, state).medical.phase, 'medic_approaching');
    advanceTo(loaded, state, medic, 'treat');
    assert.equal(loaded.getUnitDetailSnapshot(civilian, state).medical.phase, 'field_aid');
    const before = storage().medicine;
    advanceTo(loaded, state, medic, 'admission');
    flushMedicalStateWrites(loaded, state);
    flushMedicalStateWrites(loaded, state);
    assert.equal(getMedicalWound(loaded, civilian).inHospital, hospital.id);
    assert.equal(getMedicalWound(loaded, civilian).aidRequest, null);
    assert.equal(loaded.getUnitDetailSnapshot(civilian, state).medical.phase, 'hospital_treatment');
    assert.equal(storage().medicine, before - 2);

    const oldUid = sim.unitUid[civilian];
    sim.killUnit(civilian);
    const replacement = spawn(ROLE.WORKER);
    assert.equal(replacement, civilian);
    assert.notEqual(sim.unitUid[replacement], oldUid);
    assert.equal(sim.getUnitDetailSnapshot(replacement, state).medical, null);
});

test('现场止血后保留转运需求，补足药品即可再次派遣并收治', (t) => {
    const { state, sim, spawn, storage, hospital } = fixture(t);
    const patient = spawn(ROLE.CIVILIAN);
    const medic = spawn(ROLE.MEDIC, 0.00028, 0.00023);
    const wound = woundUnit(sim, patient);
    wound.fieldKit = 0;
    wound.missingLimbs = 0;
    storage().medicine = 0;
    advanceTo(sim, state, medic, 'treat');
    for (let i = 0; i < 30; i += 1) {
        sim.simTimeSec += STEP;
        stepMedicalService(sim, state, STEP, true);
    }
    assert.ok(wound.stabilized);
    assert.equal(wound.aidRequest.reason, 'evacuation');
    const waiting = sim.getUnitDetailSnapshot(patient, state).medical;
    assert.equal(waiting.phase, 'awaiting_transport');
    assert.equal(waiting.careBlock, 'hospital_no_bed_or_supplies');
    assert.equal(wound.responder, null);

    storage().medicine = 2;
    advanceTo(sim, state, medic, 'admission');
    flushMedicalStateWrites(sim, state);
    assert.equal(wound.inHospital, hospital.id);
    assert.equal(storage().medicine, 0);
});

test('医护已经出发时恢复自救条件，伤员可自行包扎并释放救护认领', (t) => {
    const { state, sim, spawn } = fixture(t);
    const patient = spawn(ROLE.RIFLEMAN);
    const medic = spawn(ROLE.MEDIC, 0.0008, 0.00048);
    const wound = woundUnit(sim, patient);
    wound.missingLimbs = 0;
    sim.suppression[patient] = 0.8;
    advanceTo(sim, state, medic, 'approach');
    assert.equal(wound.responder, medic);

    sim.suppression[patient] = 0;
    sim.lastThreatAge[patient] = 8;
    sim.simTimeSec += 1.5;
    stepMedicalService(sim, state, STEP, true);
    assert.equal(wound.fieldKit, 0);
    assert.equal(wound.responder, null);
    assert.equal(sim.medicalResponders.get(medic).job, null);
    assert.equal(sim.medicalResponders.get(medic).kits, 3);
    assert.equal(sim.getUnitDetailSnapshot(patient, state).medical.phase, 'self_aid');
});

function queueCasualty(sim, index, hpRatio, bleed) {
    sim.hp[index] = sim.maxHp[index] * hpRatio;
    const wound = { uid: sim.unitUid[index], bleedPerSec: bleed, missingLimbs: 0,
        fieldKit: 0, lastTraumaAt: sim.simTimeSec, requested: true };
    sim.medicalWoundsByUnit.set(index, wound);
    return wound;
}

test('分诊优先处理能到达、失血更快的伤员，而不是固定选最近的轻伤', t => {
    const { sim, state, spawn } = fixture(t);
    const medic = spawn(ROLE.MEDIC, 0.001, 0.002);
    const mild = spawn(ROLE.WORKER, 0.002, 0.002);
    const severe = spawn(ROLE.CIVILIAN, 0.006, 0.002);
    queueCasualty(sim, mild, 0.84, 0.3);
    queueCasualty(sim, severe, 0.34, 1.7);
    sim.simTimeSec += STEP;
    stepMedicalService(sim, state, STEP, true);
    const job = sim.medicalResponders.get(medic)?.job;
    assert.equal(job?.patient, severe);
    assert.equal(job?.triage.priority, 'urgent');
    assert.ok(job?.triage.travelSec > 3);
    assert.equal(getMedicalWound(sim, mild).responder, undefined);
});

function paintIsland(state, hospital, center) {
    const [gx, gy] = center;
    const edits = {};
    for (let y = gy - 5; y <= gy + 5; y++) for (let x = gx - 6; x <= gx + 6; x++) {
        edits[y * SOVEREIGNTY_W + x] = { kind: 'land', regionId: hospital.regionId };
    }
    const level = withSandboxTerrainEdits(state.campaignMap, edits);
    const water = { ...edits };
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (dx || dy) water[(gy + dy) * SOVEREIGNTY_W + gx + dx] = { kind: 'water' };
    }
    return { level, blocked: withSandboxTerrainEdits(level, water) };
}

function triageIsland(t) {
    const value = fixture(t);
    const { state, sim, hospital, point, spawn } = value;
    const x = Math.floor(point[0] * SOVEREIGNTY_W) + 9, y = Math.floor(point[1] * SOVEREIGNTY_H) + 5;
    const position = (dx, dy) => [(x + dx + 0.5) / SOVEREIGNTY_W, (y + dy + 0.5) / SOVEREIGNTY_H];
    const maps = paintIsland(state, hospital, [x, y]);
    state.campaignMap = maps.level;
    function at(role, dx, dy) {
        const [px, py] = position(dx, dy);
        return spawn(role, px - point[0], py - point[1]);
    }
    const critical = at(ROLE.CIVILIAN, 0, 0);
    const other = at(ROLE.WORKER, -2, 2);
    const medic = at(ROLE.MEDIC, -2, 0);
    const first = queueCasualty(sim, critical, 0.45, 1.55);
    const second = queueCasualty(sim, other, 0.84, 0.15);
    return { ...value, maps, critical, other, medic, first, second };
}

test('隔水的伤员仍处于可站立地面；认领前排除断路，改派可达患者', t => {
    const { sim, state, maps, critical, other, medic, first } = triageIsland(t);
    state.campaignMap = maps.blocked;
    assert.ok(isPassablePlanePoint(state.campaignMap, ...pos(sim, critical)));
    sim.simTimeSec += STEP;
    stepMedicalService(sim, state, STEP, true);
    assert.equal(first.responder, undefined);
    assert.ok(first.approachBlock.until > sim.simTimeSec);
    assert.equal(describeUnitTask(sim, state, critical).blockedReason, 'aid_route_unreachable');
    const job = sim.medicalResponders.get(medic)?.job;
    assert.equal(job?.patient, other);
    assert.ok(job.approach.points.length >= 2);
});

test('已经出发后路线被切断即释放原认领；冷读档继续新任务，不抢其他医护的病例', t => {
    const { sim, state, maps, critical, other, medic, first } = triageIsland(t);
    sim.simTimeSec += STEP;
    stepMedicalService(sim, state, STEP, true);
    assert.equal(sim.medicalResponders.get(medic)?.job.patient, critical);
    state.campaignMap = maps.blocked;
    sim.simTimeSec += STEP;
    stepMedicalService(sim, state, STEP, true);
    assert.equal(first.responder, null);
    assert.equal(sim.medicalResponders.get(medic)?.job.patient, other);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    assert.equal(restored.medicalResponders.get(medic).job.patientUid, restored.unitUid[other]);
    assert.equal(getMedicalWound(restored, other).responder, medic);
    assert.equal(getMedicalWound(restored, critical).responder, null);
    assert.ok(getMedicalWound(restored, critical).approachBlock);
    restored.simTimeSec += STEP;
    stepMedicalService(restored, state, STEP, true);
    assert.equal(restored.medicalResponders.get(medic).job.patient, other);
});

test('现场风险变化和新伤恶化触发重排，但实体现场处置开始后不换患者', t => {
    const { sim, state, spawn } = fixture(t);
    const medic = spawn(ROLE.MEDIC, 0.001, 0.002);
    const first = spawn(ROLE.WORKER, 0.003, 0.002);
    const second = spawn(ROLE.CIVILIAN, 0.0045, 0.002);
    queueCasualty(sim, first, 0.85, 0.3);
    const secondWound = queueCasualty(sim, second, 0.85, 0.3);
    sim.simTimeSec += STEP;
    stepMedicalService(sim, state, STEP, true);
    assert.equal(sim.medicalResponders.get(medic)?.job.patient, first);
    sim.suppression[first] = 0.95;
    sim.lastThreatAge[first] = 0;
    sim.hp[second] *= 0.45;
    secondWound.bleedPerSec = 1.8;
    for (let i = 0; i < 12; i++) { sim.simTimeSec += STEP; stepMedicalService(sim, state, STEP, true); }
    assert.equal(sim.medicalResponders.get(medic)?.job.patient, second);
    assert.equal(getMedicalWound(sim, first).responder, null);
    advanceTo(sim, state, medic, 'treat');
    sim.hp[first] *= 0.34;
    getMedicalWound(sim, first).bleedPerSec = 2.1;
    sim.simTimeSec += STEP;
    stepMedicalService(sim, state, STEP, true);
    assert.equal(sim.medicalResponders.get(medic)?.job.patient, second);
});

test('an assigned evacuation protects the remaining hospital medicine from a kit refill', (t) => {
    const { state, sim, front, spawn, storage, hospital } = rescue(t);
    const job = advanceTo(sim, state, front, 'assemble');
    assert.equal(job.hospitalId, hospital.id);
    storage().medicine = 2;
    const extra = spawn(ROLE.MEDIC);
    const responder = { uid: sim.unitUid[extra], kits: 0, smokes: 0, resupplyAt: hospital.id };
    sim.medicalResponders.set(extra, responder);
    flushMedicalStateWrites(sim, state);
    assert.equal(storage().medicine, 2);
    assert.equal(responder.kits, 0);

    advanceTo(sim, state, front, 'admission');
    flushMedicalStateWrites(sim, state);
    assert.equal(storage().medicine, 0);
    assert.equal(getMedicalWound(sim, job.patient).inHospital, hospital.id);
});

test('a casualty is admitted once after the original destination is destroyed', (t) => {
    const { state, sim, front, storage, hospital, patient } = rescue(t);
    const job = advanceTo(sim, state, front, 'carry');
    assert.equal(job.hospitalId, hospital.id);
    const [planeX, planeY] = offsetInPlane([hospital.planeX, hospital.planeY], 0, 27);
    const alternate = { ...hospital, id: 'backup-hospital', planeX, planeY };
    state.worldSites.byId[alternate.id] = alternate;
    hospital.status = 'ruined';
    hospital.hp = 0;
    const before = storage().medicine;
    advanceTo(sim, state, front, 'admission');
    assert.equal(job.previousHospitalId, hospital.id);
    assert.equal(job.hospitalId, alternate.id);
    assert.equal(storage().medicine, before);
    flushMedicalStateWrites(sim, state);
    flushMedicalStateWrites(sim, state);
    assert.equal(getMedicalWound(sim, patient).inHospital, alternate.id);
    assert.equal(storage().medicine, before - 2);
});

test('待入院时医院停用，转运改接另一家；抵达前不能扣粮药', t => {
    const { state, sim, front, patient, hospital, storage } = rescue(t);
    const job = advanceTo(sim, state, front, 'admission');
    const [planeX, planeY] = offsetInPlane([hospital.planeX, hospital.planeY], 0, 26);
    const alternate = { ...hospital, id: 'standby-hospital', planeX, planeY };
    state.worldSites.byId[alternate.id] = alternate;
    sim.medicalHospitals.set(alternate.id, { nextStaffAt: 10000 });
    hospital.decommission = { at: sim.simTimeSec };
    state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
    const stock = { ...storage() };
    flushMedicalStateWrites(sim, state);
    assert.equal(job.previousHospitalId, hospital.id);
    assert.equal(job.hospitalId, alternate.id);
    assert.equal(job.phase, 'carry');
    assert.equal(getMedicalWound(sim, patient).inHospital, undefined);
    assert.equal(storage().medicine, stock.medicine);
    advanceTo(sim, state, front, 'admission');
    flushMedicalStateWrites(sim, state);
    flushMedicalStateWrites(sim, state);
    assert.equal(getMedicalWound(sim, patient).inHospital, alternate.id);
    assert.equal(storage().medicine, stock.medicine - 2);
    assert.equal(storage().food, stock.food - 2);
});

test('病床满时原地放下并保留求援；放下途中读档后仍可重派，只在入院时扣账', t => {
    const { state, sim, front, patient, hospital, storage, spawn } = rescue(t);
    sim.medicalHospitals.set(hospital.id, { nextStaffAt: 10000 });
    const job = advanceTo(sim, state, front, 'carry');
    const occupied = [];
    for (let n = 0; n < 3; n++) {
        const other = spawn(ROLE.CIVILIAN, 0.002, 0.002);
        occupied.push(other);
        sim.hp[other] = 2;
        sim.embarkedFerryId[other] = 4_000_000 + other;
        sim.medicalWoundsByUnit.set(other, { uid: sim.unitUid[other], inHospital: hospital.id, fieldKit: 1,
            bleedPerSec: 0, hospitalExit: job.entry, missingLimbs: 0 });
    }
    const point = pos(sim, patient);
    const stock = { ...storage() };
    advanceTo(sim, state, front, 'lower');
    assert.equal(job.abandon, true);
    assert.equal(job.blockedReason, 'hospital_no_bed_or_supplies');
    assert.ok(planeDistanceMetres(point, pos(sim, patient)) < 0.02);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    restored._rebuildSpatialHash();
    for (let n = 0; n < 18; n++) { restored.simTimeSec += STEP; stepMedicalService(restored, state, STEP, true); }
    const lowered = getMedicalWound(restored, patient);
    assert.equal(lowered.carriedBy, null);
    assert.equal(lowered.responder, null);
    assert.equal(lowered.careBlock, 'hospital_no_bed_or_supplies');
    assert.ok(planeDistanceMetres(point, pos(restored, patient)) < 0.02);
    assert.equal(storage().medicine, stock.medicine);
    for (const index of occupied) restored.hp[index] = restored.maxHp[index];
    let atAdmission = null;
    for (let n = 0; n < 550 && lowered.inHospital !== hospital.id; n++) {
        restored.simTimeSec += STEP;
        stepMedicalService(restored, state, STEP, true);
        if ([...restored.medicalResponders.values()].some(row => row.job?.patient === patient && row.job.phase === 'admission')) {
            atAdmission = { ...storage() };
        }
        flushMedicalStateWrites(restored, state);
    }
    assert.equal(lowered.inHospital, hospital.id);
    assert.ok(atAdmission);
    flushMedicalStateWrites(restored, state);
    assert.equal(storage().medicine, atAdmission.medicine - 2);
    assert.equal(storage().food, stock.food - 2);
});

test('接收城市转归另一阵营时，旧医院不能从对方仓库扣取粮药', t => {
    const { state, sim, front, hospital, patient, storage } = rescue(t);
    const job = advanceTo(sim, state, front, 'admission');
    assert.equal(job.hospitalId, hospital.id);
    const region = state.territories[hospital.regionId];
    const settlement = state.totalWarSandbox.settlements.byId['settlement:' + hospital.regionId];
    region.owner = settlement.factionId = 'faction_2';
    const before = { ...storage() };
    flushMedicalStateWrites(sim, state);
    assert.equal(getMedicalWound(sim, patient).inHospital, undefined);
    assert.equal(storage().medicine, before.medicine);
    assert.equal(storage().food, before.food);
    assert.equal(humanCareSnapshot(sim, state, FACTION).admissionMedicine, 0);
});

test('已入院后设施失效，患者从实体出口重新求援，不清除已结费用', t => {
    const { state, sim, front, patient, hospital, storage } = rescue(t);
    const job = advanceTo(sim, state, front, 'admission');
    const entry = [...job.entry];
    flushMedicalStateWrites(sim, state);
    const stock = { ...storage() };
    assert.equal(getMedicalWound(sim, patient).inHospital, hospital.id);
    hospital.status = 'ruined';
    hospital.hp = 0;
    sim.simTimeSec += STEP;
    stepMedicalService(sim, state, STEP, true);
    const wound = getMedicalWound(sim, patient);
    assert.equal(wound.inHospital, null);
    assert.equal(sim.embarkedFerryId[patient], -1);
    assert.equal(wound.careBlock, 'hospital_unavailable');
    assert.equal(wound.requested, true);
    assert.ok(planeDistanceMetres(entry, pos(sim, patient)) < 0.05);
    assert.equal(storage().medicine, stock.medicine);
    assert.equal(storage().food, stock.food);
});

test('可步行伤员与医护实地登车和下车，运输与入院分开扣燃料和粮药', t => {
    const { sim, state, point, hospital, spawn, storage } = fixture(t);
    const gx = Math.floor(point[0] * SOVEREIGNTY_W) + 6, gy = Math.floor(point[1] * SOVEREIGNTY_H) + 7;
    const coords = (x, y) => [(gx + x + 0.5) / SOVEREIGNTY_W, (gy + y + 0.5) / SOVEREIGNTY_H];
    const ground = {};
    for (let dy = -4; dy <= 4; dy++) for (let dx = -6; dx <= 12; dx++) {
        ground[(gy + dy) * SOVEREIGNTY_W + gx + dx] = { kind: 'land', regionId: hospital.regionId };
    }
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, ground);
    [hospital.planeX, hospital.planeY] = coords(8, 0);
    const [px, py] = coords(-2, -1);
    const yard = { ...hospital, id: 'medical-motor-pool', kind: WORLD_SITE_KINDS.MOTOR_POOL, planeX: px, planeY: py };
    state.worldSites.byId[yard.id] = yard;
    state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
    assert.ok(sim.buildTransportVehicle(state, FACTION, 'road', { immediate: true, chargeCost: false }).ok);
    ensureFactionTransportFleet(sim, FACTION).road.crewManaged = 1;
    function here(role, x, y) { const p = coords(x, y); return spawn(role, p[0] - point[0], p[1] - point[1]); }
    const patient = here(ROLE.CIVILIAN, 0, 0);
    const medic = here(ROLE.MEDIC, 0.12, .09);
    here(ROLE.CIVILIAN, -1.55, -1);
    sim.hp[patient] = sim.maxHp[patient] * 0.55;
    const trauma = recordMedicalTrauma(sim, patient, sim.maxHp[patient] * 0.45);
    Object.assign(trauma, { fieldKit: 0, requested: true });
    storage().fuel = 10;
    sim.medicalHospitals.set(hospital.id, { nextStaffAt: 10000 });
    const before = { ...storage() };
    const stages = new Set();
    let withDriver = false, actuallyRiding = false, beforeAdmission = null, reloaded = false;
    let runtime = sim;
    for (let frame = 0; frame < 3400; frame++) {
        runtime._fixedStep(0.05, state, { deferStateWrites: true });
        const car = runtime.convoys.find(c => c.purpose === 'medical_evacuation');
        if (car) {
            stages.add(car.medicalStage);
            withDriver ||= runtime.equipmentCrews.get(car.crewKey)?.members?.some(m => m?.phase === 'seated') ?? false;
            actuallyRiding ||= runtime.embarkedFerryId[patient] === car.id && runtime.embarkedFerryId[medic] === car.id;
            if (car.medicalStage === 'drive') {
                assert.equal(getFactionVehicleAvailability(runtime, FACTION, 'road').available, 0);
                assert.equal(getMedicalWound(runtime, patient).inHospital, undefined);
                assert.equal(storage().food, before.food);
            }
        }
        if (runtime.medicalResponders.get(medic)?.job?.phase === 'admission') beforeAdmission = { ...storage() };
        flushMedicalStateWrites(runtime, state);
        if (!reloaded && car?.medicalStage === 'drive') {
            const copy = new BattlefieldSimulation({ capacity: runtime.capacity });
            hydrateBattlefieldSnapshot(copy, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(runtime))));
            copy._rebuildSpatialHash();
            assert.equal(copy.embarkedFerryId[patient], car.id);
            assert.ok(copy.convoys.find(c => c.id === car.id)?.medicalFuelLoaded);
            runtime = copy;
            reloaded = true;
        }
        if (getMedicalWound(runtime, patient)?.inHospital === hospital.id) break;
    }
    assert.ok(withDriver && actuallyRiding && reloaded, JSON.stringify([...stages]));
    assert.ok(['pickup', 'boarding', 'drive', 'unloading'].every(stage => stages.has(stage)), JSON.stringify([...stages]));
    assert.equal(getMedicalWound(runtime, patient).inHospital, hospital.id);
    assert.ok(beforeAdmission);
    assert.equal(storage().fuel, before.fuel - 1);
    assert.equal(storage().food, before.food - 2);
    assert.equal(storage().medicine, beforeAdmission.medicine - 2);
    const beforeRead = humanCareSnapshot(runtime, state, FACTION);
    assert.deepEqual(beforeRead.civilians, { injured: 1, stabilized: 1, evacuated: 1, admitted: 1, recovered: 0, deceased: 0 });
    assert.equal(beforeRead.evacuationFuel, 1);
    assert.equal(beforeRead.admissionMedicine, 2);
    assert.equal(beforeRead.admissionFood, 2);
    assert.equal(beforeRead.clinics[hospital.regionId].occupied, 1);
    assert.equal(beforeRead.clinics[hospital.regionId].incoming, 0);
    flushMedicalStateWrites(runtime, state);
    assert.deepEqual(humanCareSnapshot(runtime, state, FACTION), beforeRead);
    for (let i = 0; i < 450; i++) {
        runtime.simTimeSec += 0.1;
        stepMedicalService(runtime, state, 0.1, true);
        if (!getMedicalWound(runtime, patient).inHospital) break;
    }
    const discharged = humanCareSnapshot(runtime, state, FACTION, hospital.regionId);
    assert.equal(discharged.civilians.recovered, 1);
    assert.equal(discharged.clinics[hospital.regionId].occupied, 0);
    assert.equal(discharged.admissionMedicine, 2);
});

for (const mode of ['walking pair','stretcher team','sealed walking pair']) test('civilian clinic closure reroutes the ' + mode + ' without rebilling', t => {
    const assisted = mode === 'stretcher team', sealed = mode === 'sealed walking pair';
    const { sim, state, point, hospital, spawn, storage } = fixture(t);
    const gx = Math.floor(point[0] * SOVEREIGNTY_W) + 6, gy = Math.floor(point[1] * SOVEREIGNTY_H) + 7;
    const coords = (x, y) => [(gx + x + 0.5) / SOVEREIGNTY_W, (gy + y + 0.5) / SOVEREIGNTY_H];
    const ground = {};
    for (let dy = -4; dy <= 4; dy++) for (let dx = -6; dx <= 12; dx++) {
        ground[(gy + dy) * SOVEREIGNTY_W + gx + dx] = { kind: 'land', regionId: hospital.regionId };
    }
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, ground);
    [hospital.planeX, hospital.planeY] = coords(8, 0);
    const [px, py] = coords(-2, -1);
    const yard = { ...hospital, id: 'civilian-shuttle-yard', kind: WORLD_SITE_KINDS.MOTOR_POOL, planeX: px, planeY: py };
    state.worldSites.byId[yard.id] = yard;
    state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
    assert.ok(sim.buildTransportVehicle(state, FACTION, 'road', { immediate: true, chargeCost: false }).ok);
    ensureFactionTransportFleet(sim, FACTION).road.crewManaged = 1;
    function here(role, x, y) { const p = coords(x, y); return spawn(role, p[0] - point[0], p[1] - point[1]); }
    const patient = here(ROLE.CIVILIAN, 0, 0), medic = here(ROLE.MEDIC, .12, .09);
    const partner = assisted ? here(ROLE.MEDIC, -.14, .09) : null;
    here(ROLE.CIVILIAN, -1.55, -1);
    sim.hp[patient] = sim.maxHp[patient] * .55;
    const trauma = recordMedicalTrauma(sim, patient, sim.maxHp[patient] * .45);
    Object.assign(trauma, { fieldKit: 0, requested: true, ...(assisted && { missingLimbs: LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG }) });
    storage().fuel = 10;
    sim.medicalHospitals.set(hospital.id, { nextStaffAt: 10000 });
    const before = { ...storage() }, stages = new Set();
    let runtime = sim, blockedAt, loaded = false, actualMovement = false, rampOpened = false, steppedOff = false, closed = false;
    let closedAt, heldForReview = false;
    const watch = () => runtime.convoys.find(c => c.purpose === 'medical_evacuation');
    for (let i = 0; i < 3000; i++) {
        runtime._fixedStep(.05, state, { deferStateWrites: true });
        flushMedicalStateWrites(runtime, state);
        const car = watch();
        if (!car) continue;
        stages.add(car.medicalStage);
        if (car.medicalStage === 'drive' && !closed) {
            const blockedRamp = getRoadPassengerRamp(state, car); assert.ok(blockedRamp);
            const [x, y] = blockedRamp.shore;
            state.worldSites.byId['closed-access-kiosk'] = { ...hospital, id: 'closed-access-kiosk',
                kind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, planeX: x, planeY: y, level: 1 };
            hospital.decommission = { draining: true };
            state.worldSites.structureRevision++;
            blockedAt = [car.x, car.y];
            closedAt = runtime.simTimeSec;
            if (sealed) {
                const occupiedX = Math.floor(car.x * SOVEREIGNTY_W), occupiedY = Math.floor(car.y * SOVEREIGNTY_H);
                const water = {};
                for (const i of Object.keys(ground).map(Number)) {
                    if (i === occupiedY * SOVEREIGNTY_W + occupiedX) continue;
                    water[i] = { kind: 'water', regionId: hospital.regionId };
                }
                state.campaignMap = withSandboxTerrainEdits(state.campaignMap, water);
            }
            closed = true;
        }
        if (sealed && closed && !heldForReview && runtime.simTimeSec > closedAt + 3) {
            assert.equal(car.medicalStage, 'hold_exit');
            assert.equal(runtime.embarkedFerryId[patient], car.id);
            assert.equal(runtime.embarkedFerryId[medic], car.id);
            assert.ok(planeDistanceMetres(blockedAt, [car.x,car.y]) < .03);
            assert.equal(storage().fuel, before.fuel - 1);
            state.campaignMap = withSandboxTerrainEdits(state.campaignMap, ground);
            heldForReview = true;
        }
        if (car.medicalStage === 'seek_exit') {
            assert.equal(runtime.embarkedFerryId[patient], car.id);
            assert.equal(runtime.embarkedFerryId[medic], car.id);
            if (assisted) assert.equal(runtime.embarkedFerryId[partner], car.id);
            assert.equal(getMedicalWound(runtime, patient).roadTransportId, car.id);
            actualMovement ||= planeDistanceMetres(blockedAt, [car.x, car.y]) > .8;
            if (!loaded) {
                const restored = new BattlefieldSimulation({ capacity: runtime.capacity });
                hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(runtime))));
                restored._rebuildSpatialHash();
                runtime = restored;
                assert.equal(watch().medicalStage, 'seek_exit');
                assert.equal(watch().medicalOffload.tried.length, 1);
                loaded = true;
            }
        }
        if (car.medicalStage === 'unloading') {
            const ramp = car.passengerTransfer?.ramp ?? car.medicalStretcherTransfer?.ramp;
            rampOpened ||= (ramp?.deployment ?? 0) >= 1;
            steppedOff ||= runtime.embarkedFerryId[patient] < 0 && (!assisted
                || (car.medicalStretcherTransfer?.phase === 'sliding' && runtime.embarkedFerryId[partner] < 0));
            if (assisted && car.medicalStretcherTransfer?.phase === 'sliding') {
                assert.equal(runtime.passengerTransfersByUnit.has(patient), false);
                assert.ok(Math.abs(planeDistanceMetres(pos(runtime, patient), pos(runtime, partner)) - CARRY_GEOMETRY.stretcher.offset) < .025, JSON.stringify({ distance:planeDistanceMetres(pos(runtime, patient), pos(runtime, partner)), partnerSeat:runtime.embarkedFerryId[partner], partnerAlive:runtime.alive[partner], p:pos(runtime, patient), rear:pos(runtime,partner), travel:car.medicalStretcherTransfer.travel, offload:car.medicalOffload }));
            }
            assert.equal(getMedicalWound(runtime, patient).inHospital, undefined);
        }
        if (closed && runtime.embarkedFerryId[patient] < 0 && runtime.embarkedFerryId[medic] < 0
            && getMedicalWound(runtime, patient).roadTransportId == null) break;
    }
    assert.ok(!sealed || heldForReview);
    assert.ok(loaded && actualMovement && rampOpened && steppedOff, JSON.stringify({
        stages:[...stages], loaded, actualMovement, rampOpened, steppedOff, car:watch()?.medicalOffload,
    }));
    assert.equal(storage().fuel, before.fuel - 1);
    assert.equal(storage().food, before.food);
    assert.equal(storage().medicine, before.medicine);
    assert.equal(humanCareSnapshot(runtime, state, FACTION).admissionMedicine, 0);
});

for (const [era, assisted, failure] of [
    [ERA_IDS.INDUSTRIAL, false, 'clinic closed'],
    [ERA_IDS.SILICON, true, 'clinic closed'],
    [ERA_IDS.MODERN, false, 'road disconnected'],
]) {
    test('civilian alternate clinic uses a reserved kit after a cold ' + era + ' trip: ' + failure, t => {
        const { sim, state, point, hospital, spawn, storage } = fixture(t, { startingEra: era });
        const gx = Math.floor(point[0] * SOVEREIGNTY_W) + 6, gy = Math.floor(point[1] * SOVEREIGNTY_H) + 7;
        const coords = (x, y) => [(gx + x + 0.5) / SOVEREIGNTY_W, (gy + y + 0.5) / SOVEREIGNTY_H];
        const open = {};
        for (let dy = -5; dy <= 5; dy++) for (let dx = -6; dx <= 12; dx++) {
            open[(gy + dy) * SOVEREIGNTY_W + gx + dx] = { kind: 'land', regionId: hospital.regionId };
        }
        state.campaignMap = withSandboxTerrainEdits(state.campaignMap, open);
        [hospital.planeX, hospital.planeY] = coords(8, 0);
        const [px, py] = coords(-2, -1);
        const yard = { ...hospital, id: 'backup-clinic-yard', kind: WORLD_SITE_KINDS.MOTOR_POOL, planeX: px, planeY: py };
        state.worldSites.byId[yard.id] = yard;
        const [bx, by] = failure === 'road disconnected' ? coords(-3.2, 2.8) : coords(5.8, 2.8);
        const backup = { ...hospital, id: 'backup-clinic', planeX: bx, planeY: by, disabled: true };
        state.worldSites.byId[backup.id] = backup;
        sim.medicalHospitals.set(hospital.id, { nextStaffAt: 10_000 });
        sim.medicalHospitals.set(backup.id, { nextStaffAt: 10_000 });
        state.worldSites.structureRevision++;
        assert.ok(sim.buildTransportVehicle(state, FACTION, 'road', { immediate: true, chargeCost: false }).ok);
        ensureFactionTransportFleet(sim, FACTION).road.crewManaged = 1;
        function here(role, x, y) { const p = coords(x, y); return spawn(role, p[0] - point[0], p[1] - point[1]); }
        const patient = here(ROLE.CIVILIAN, 0, 0), medic = here(ROLE.MEDIC, .12, .09);
        const partner = assisted ? here(ROLE.MEDIC, -.14, .09) : null;
        here(ROLE.CIVILIAN, -1.55, -1);
        sim.hp[patient] = sim.maxHp[patient] * .55;
        const wound = recordMedicalTrauma(sim, patient, sim.maxHp[patient] * .45);
        Object.assign(wound, { fieldKit: 0, requested: true,
            ...(assisted && { missingLimbs: LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG }) });
        storage().fuel = 10;
        const before = { ...storage() };
        let runtime = sim, closed = false, saved = false, actualAppointment = false, actualUnload = false, gotIntake = false;
        for (let i = 0; i < 4700; i++) {
            runtime._fixedStep(.05, state, { deferStateWrites: true });
            const car = runtime.convoys.find(c => c.purpose === 'medical_evacuation');
            if (!closed && car?.medicalStage === 'drive') {
                assert.equal(car.medicalHospitalId, hospital.id);
                assert.equal(car.medicalStretcher, assisted);
                if (failure === 'road disconnected') assert.equal(hospital.disabled,undefined);
                if (failure === 'clinic closed') hospital.disabled = true;
                else {
                    // A synthetic municipal road break separates the two ends
                    // while the original clinic itself remains in service.
                    const breakAt = gx + 3;
                    const closure = Object.fromEntries(Array.from({length:SOVEREIGNTY_H},(_,y)=>[
                        y * SOVEREIGNTY_W + breakAt, {kind:'water',regionId:hospital.regionId},
                    ]));
                    state.campaignMap = withSandboxTerrainEdits(state.campaignMap,closure);
                }
                backup.disabled = false;
                state.worldSites.structureRevision++;
                closed = true;
            }
            if (car?.medicalStage === 'drive' && car.medicalHospitalId === backup.id && !saved) {
                assert.deepEqual(car.medicalPreviousHospitals,[hospital.id]);
                assert.equal(runtime.embarkedFerryId[patient],car.id);
                assert.equal(runtime.embarkedFerryId[medic],car.id);
                if (assisted) assert.equal(runtime.embarkedFerryId[partner],car.id);
                const job = runtime.medicalResponders.get(medic)?.job;
                assert.equal(job?.hospitalId, backup.id);
                assert.equal(storage().fuel, before.fuel - 1);
                assert.equal(storage().medicine, before.medicine);
                assert.equal(storage().food, before.food);
                const next = new BattlefieldSimulation({ capacity: runtime.capacity });
                hydrateBattlefieldSnapshot(next, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(runtime))));
                next._rebuildSpatialHash();
                runtime = next;
                assert.deepEqual(runtime.convoys.find(c=>c.id===car.id).medicalPreviousHospitals,[hospital.id]);
                saved = true;
            }
            if (saved && car?.medicalStage==='unloading' && car.medicalHospitalId===backup.id && car.medicalArrived) actualUnload = true;
            if (saved && runtime.medicalResponders.get(medic)?.job?.roadDelivered
                && runtime.medicalResponders.get(medic)?.job?.hospitalId===backup.id) actualAppointment = true;
            flushMedicalStateWrites(runtime,state);
            const admitted = getMedicalWound(runtime, patient)?.inHospital;
            if (admitted) {
                assert.equal(admitted, backup.id);
                gotIntake=true;
                break;
            }
        }
        assert.ok(closed && saved && actualAppointment && actualUnload && gotIntake,
            JSON.stringify({closed,saved,actualAppointment,actualUnload,gotIntake,clock:runtime.simTimeSec,
                care:runtime.medicalResponders.get(medic)?.job,wound:getMedicalWound(runtime,patient)}));
        assert.equal(storage().fuel,before.fuel-1);
        assert.equal(storage().food,before.food-2);
        assert.equal(storage().medicine,before.medicine-2);
        assert.equal(humanCareSnapshot(runtime,state,FACTION).admissionMedicine,2);
    });
}

test('卧姿伤员和两名医护通过同一坡道在担架上车，存读档后卸车收治', t => {
    const { sim, state, point, hospital, spawn, storage } = fixture(t);
    const gx = Math.floor(point[0] * SOVEREIGNTY_W) + 6, gy = Math.floor(point[1] * SOVEREIGNTY_H) + 7;
    const coords = (x, y) => [(gx + x + 0.5) / SOVEREIGNTY_W, (gy + y + 0.5) / SOVEREIGNTY_H];
    const ground = {};
    for (let dy = -4; dy <= 4; dy++) for (let dx = -6; dx <= 12; dx++) {
        ground[(gy + dy) * SOVEREIGNTY_W + gx + dx] = { kind: 'land', regionId: hospital.regionId };
    }
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, ground);
    [hospital.planeX, hospital.planeY] = coords(8, 0);
    const [px, py] = coords(-2, -1);
    const yard = { ...hospital, id: 'medical-motor-pool', kind: WORLD_SITE_KINDS.MOTOR_POOL, planeX: px, planeY: py };
    state.worldSites.byId[yard.id] = yard;
    state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
    assert.ok(sim.buildTransportVehicle(state, FACTION, 'road', { immediate: true, chargeCost: false }).ok);
    ensureFactionTransportFleet(sim, FACTION).road.crewManaged = 1;
    function here(role, x, y) { const p = coords(x, y); return spawn(role, p[0] - point[0], p[1] - point[1]); }
    const patient = here(ROLE.CIVILIAN, 0, 0);
    const medic = here(ROLE.MEDIC, 0.12, .09);
    const partner = here(ROLE.MEDIC, -.14, .09);
    here(ROLE.CIVILIAN, -1.55, -1);
    sim.hp[patient] = sim.maxHp[patient] * 0.55;
    const trauma = recordMedicalTrauma(sim, patient, sim.maxHp[patient] * 0.45);
    Object.assign(trauma, { fieldKit: 0, requested: true, missingLimbs: LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG });
    storage().fuel = 10;
    sim.medicalHospitals.set(hospital.id, { nextStaffAt: 10000 });
    const before = { ...storage() };
    const stages = new Set();
    let withDriver = false, actuallyRiding = false, beforeAdmission = null, reloaded = false;
    let runtime = sim;
    const handoff = new Set();
    for (let frame = 0; frame < 3400; frame++) {
        runtime._fixedStep(0.05, state, { deferStateWrites: true });
        const car = runtime.convoys.find(c => c.purpose === 'medical_evacuation');
        if (car) {
            stages.add(car.medicalStage);
            if (car.medicalStretcherTransfer?.phase === 'sliding') {
                handoff.add(car.medicalStage);
                const sub = car.medicalStretcherTransfer;
                assert.equal(runtime.passengerTransfersByUnit.has(patient), false);
                assert.equal(getMedicalWound(runtime, patient).roadHandoff, car.medicalStage === 'boarding'
                    ? 'vehicle_stretcher_loading' : 'vehicle_stretcher_unloading');
                assert.ok(sub.travel > 0 && sub.ramp.deployment > 0.99);
                assert.ok(Math.abs(planeDistanceMetres(pos(runtime, patient), pos(runtime, medic)) - CARRY_GEOMETRY.stretcher.offset) < 0.02);
                assert.ok(Math.abs(planeDistanceMetres(pos(runtime, patient), pos(runtime, partner)) - CARRY_GEOMETRY.stretcher.offset) < 0.02);
            }
            withDriver ||= runtime.equipmentCrews.get(car.crewKey)?.members?.some(m => m?.phase === 'seated') ?? false;
            actuallyRiding ||= runtime.embarkedFerryId[patient] === car.id && runtime.embarkedFerryId[medic] === car.id && runtime.embarkedFerryId[partner] === car.id;
            if (car.medicalStage === 'drive') {
                assert.equal(getFactionVehicleAvailability(runtime, FACTION, 'road').available, 0);
                assert.equal(getMedicalWound(runtime, patient).inHospital, undefined);
                assert.equal(storage().food, before.food);
            }
        }
        if (runtime.medicalResponders.get(medic)?.job?.phase === 'admission') beforeAdmission = { ...storage() };
        flushMedicalStateWrites(runtime, state);
        if (!reloaded && car?.medicalStage === 'boarding' && car.medicalStretcherTransfer?.phase === 'sliding') {
            const copy = new BattlefieldSimulation({ capacity: runtime.capacity });
            hydrateBattlefieldSnapshot(copy, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(runtime))));
            copy._rebuildSpatialHash();
            assert.equal(copy.embarkedFerryId[patient], -1);
            assert.ok(copy.convoys.find(c => c.id === car.id)?.medicalFuelLoaded);
            assert.ok(copy.convoys.find(c => c.id === car.id)?.medicalStretcherTransfer.travel > 0);
            runtime = copy;
            reloaded = true;
        }
        if (getMedicalWound(runtime, patient)?.inHospital === hospital.id) break;
    }
    assert.ok(withDriver && actuallyRiding && reloaded, JSON.stringify({stages:[...stages], handoff:[...handoff], wound:getMedicalWound(runtime,patient), job:runtime.medicalResponders.get(medic)?.job, sim:runtime.simTimeSec}));
    assert.deepEqual([...handoff], ['boarding', 'unloading']);
    assert.ok(['pickup', 'boarding', 'drive', 'unloading'].every(stage => stages.has(stage)), JSON.stringify([...stages]));
    assert.equal(getMedicalWound(runtime, patient).inHospital, hospital.id);
    assert.ok(beforeAdmission);
    assert.equal(storage().fuel, before.fuel - 1);
    assert.equal(storage().food, before.food - 2);
    assert.equal(storage().medicine, beforeAdmission.medicine - 2);
    const beforeRead = humanCareSnapshot(runtime, state, FACTION);
    assert.deepEqual(beforeRead.civilians, { injured: 1, stabilized: 1, evacuated: 1, admitted: 1, recovered: 0, deceased: 0 });
    assert.equal(beforeRead.evacuationFuel, 1);
    assert.equal(beforeRead.admissionMedicine, 2);
    assert.equal(beforeRead.admissionFood, 2);
    assert.equal(beforeRead.clinics[hospital.regionId].occupied, 1);
    assert.equal(beforeRead.clinics[hospital.regionId].incoming, 0);
    flushMedicalStateWrites(runtime, state);
    assert.deepEqual(humanCareSnapshot(runtime, state, FACTION), beforeRead);
    for (let i = 0; i < 450; i++) {
        runtime.simTimeSec += 0.1;
        stepMedicalService(runtime, state, 0.1, true);
        if (!getMedicalWound(runtime, patient).inHospital) break;
    }
    const discharged = humanCareSnapshot(runtime, state, FACTION, hospital.regionId);
    assert.equal(discharged.civilians.recovered, 1);
    assert.equal(discharged.clinics[hospital.regionId].occupied, 0);
    assert.equal(discharged.admissionMedicine, 2);
});

test('救护历史识别本阵营人员、旧档和权限边界；重复伤势或槽位回收不重复记账', t => {
    const { sim, state, point, spawn, hospital } = fixture(t);
    const worker = spawn(ROLE.WORKER);
    const responder = spawn(ROLE.MEDIC, 0.00027, 0.00018);
    const other = sim.spawnUnit({ factionId: 'faction_2', role: ROLE.CIVILIAN, x: point[0], y: point[1],
        campaignMap: state.campaignMap, exactPosition: true });
    assert.ok(other >= 0);
    woundUnit(sim, worker);
    woundUnit(sim, worker);
    woundUnit(sim, responder);
    woundUnit(sim, other);
    sim.hp[worker] = 0;
    sim.killUnit(worker);
    sim.killUnit(worker);
    const actual = buildMcpFactionSnapshot(state, FACTION).medicalAftermath;
    assert.equal(actual.civilians.injured, 1);
    assert.equal(actual.civilians.deceased, 1);
    assert.equal(actual.responders.injured, 1);
    assert.equal(actual.clinics[hospital.regionId].beds, 3);
    const otherMcp = buildMcpFactionSnapshot(state, 'faction_2').medicalAftermath;
    assert.equal(otherMcp.civilians.injured, 1);
    assert.equal(otherMcp.civilians.deceased, 0);
    assert.equal(otherMcp.responders.injured, 0);
    assert.deepEqual(Object.keys(otherMcp.clinics), []);
    assert.equal(humanCareSnapshot(sim, state, 'faction_2', hospital.regionId), null);
    const saved = captureBattlefieldSnapshot(sim);
    assert.ok(saved.state.maps.humanCostByFaction.length > 0);
    const publicSnapshot = buildOnlineGameState(state).battlefieldSnapshot;
    assert.equal(Object.hasOwn(publicSnapshot.state.maps, 'humanCostByFaction'), false);
    assert.ok(publicSnapshot.state.maps.medicalWoundsByUnit.length > 0);
    const relayAfterRestore = buildOnlineGameState({ ...state, battlefieldSessionId: null, battlefieldSnapshot: saved });
    assert.equal(Object.hasOwn(relayAfterRestore.battlefieldSnapshot.state.maps, 'humanCostByFaction'), false);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(humanCareSnapshot(restored, state, FACTION), actual);
    restored.isRemoteReplica = true;
    assert.equal(humanCareSnapshot(restored, state, FACTION), null);
    delete saved.state.maps.humanCostByFaction;
    hydrateBattlefieldSnapshot(restored, saved);
    restored.isRemoteReplica = false;
    assert.equal(humanCareSnapshot(restored, state, FACTION).civilians.injured, 0);
    assert.equal(humanCareSnapshot(restored, state, FACTION).clinics[hospital.regionId].beds, 3);
});

test('a stretcher waits for both handles, stays rigid when turning, and resumes after a save at assembly', (t) => {
    const { state, sim, patient, front, rear, wound } = rescue(t);
    const original = pos(sim, patient);
    const job = advanceTo(sim, state, front, 'assemble');
    assert.equal(job.partner, rear);
    assert.equal(wound.awaitingLift, true);
    assert.equal(wound.carriedBy, null);
    assert.equal(sim.medicalResponders.get(rear).assist, front);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
    restored._rebuildSpatialHash();
    const lifting = advanceTo(restored, state, front, 'lift');
    assert.equal(lifting.partner, rear);
    assert.ok(carryProgress(lifting, restored.simTimeSec) < 1e-7);
    assert.equal(getMedicalWound(restored, patient).carriedBy, front);
    assert.ok(planeDistanceMetres(original, pos(restored, patient)) < 0.01);
    const offset = CARRY_GEOMETRY.stretcher.offset;
    const axis = lifting.axis;
    lifting.entry = offsetInPlane(original, axis + 0.88, 3.5);
    let turning = false, travelled = 0;
    for (let tick = 0; tick < 25; tick++) {
        const before = [front, patient, rear].map((i) => pos(restored, i));
        restored.simTimeSec += STEP;
        stepMedicalService(restored, state, STEP, true);
        assert.equal(lifting.method, 'stretcher');
        const center = pos(restored, patient);
        for (const [i, sign] of [[front, 1], [rear, -1]]) {
            const expected = offsetInPlane(center, lifting.axis, sign * offset);
            assert.ok(planeDistanceMetres(expected, pos(restored, i)) < 0.002);
            assert.ok(planeDistanceMetres(pos(restored, i), before[i === front ? 0 : 2]) < 1.68 * STEP);
        }
        travelled += planeDistanceMetres(before[1], center);
        turning ||= Math.abs(lifting.axis - axis) > 0.15;
    }
    assert.ok(travelled > 0.58 && turning);
});

test('losing a helper lowers the patient before a solo carry, even when the helper slot is reused', (t) => {
    const { state, sim, patient, front, rear, wound } = rescue(t);
    const job = advanceTo(sim, state, front, 'carry');
    const center = pos(sim, patient);
    const before = sim.unitUid[rear];
    sim.killUnit(rear);
    const replacement = sim.spawnUnit({ role: ROLE.CIVILIAN, factionId: FACTION, x: 0.4, y: 0.5, exactPosition: true });
    assert.equal(replacement, rear);
    assert.notEqual(sim.unitUid[rear], before);
    const replacementPosition = pos(sim, rear);
    advanceTo(sim, state, front, 'lower');
    assert.equal(job.partner, null);
    assert.equal(carryProgress(job, sim.simTimeSec), 1);
    const next = advanceTo(sim, state, front, 'assemble');
    assert.equal(next.method, 'back');
    assert.equal(wound.carriedBy, null);
    assert.deepEqual(pos(sim, patient), center);
    advanceTo(sim, state, front, 'carry');
    assert.equal(wound.transport, 'back');
    assert.ok(Math.abs(planeDistanceMetres(pos(sim, patient), pos(sim, front)) - CARRY_GEOMETRY.back.offset) < 0.001);
    assert.deepEqual(pos(sim, rear), replacementPosition);
    assert.equal(humanCareSnapshot(sim, state, FACTION).civilians.evacuated, 1);
});

test('a wounded helper cannot occupy the other grip and admission rechecks patient identity and proximity', (t) => {
    const { state, sim, patient, front, rear, wound, storage } = rescue(t);
    const helperWound = woundUnit(sim, rear);
    Object.assign(helperWound, { missingLimbs: LIMB_INJURY.RIGHT_ARM, stabilized: true, bleedPerSec: 0, rehabilitated: true });
    const job = advanceTo(sim, state, front, 'admission');
    assert.equal(job.method, 'back');
    const stock = storage().medicine;
    sim._hospitalStaffScanPending = false;
    sim.x[patient] += 0.01;
    flushMedicalStateWrites(sim, state);
    assert.equal(storage().medicine, stock);
    assert.ok(!wound.inHospital && !wound.awaitingLift && wound.carriedBy == null);
    assert.equal(sim.embarkedFerryId[patient], -1);
});

test('hospital construction uses an era recipe; the facility pays local supplies to train visible medics', (t) => {
    const { state, sim, hospital, storage } = fixture(t);
    assert.notDeepEqual(getSiteConstructionPlan(hospital.kind, 0), getSiteConstructionPlan(hospital.kind, 3));
    stepMedicalService(sim, state, STEP);
    sim.simTimeSec = 7;
    const frozen = Object.freeze({ ...state });
    stepMedicalService(sim, frozen, STEP, true);
    assert.equal(sim.medicalResponders.size, 0);
    assert.equal(storage().medicine, 40);
    flushMedicalStateWrites(sim, state);
    assert.equal(sim.medicalResponders.size, 1);
    const [medic] = sim.medicalResponders.keys();
    assert.equal(sim.role[medic], ROLE.MEDIC);
    assert.equal(storage().medicine, 38);
});

test('local first aid consumes a dressing, stops bleeding and retains broken mobility through save/load', (t) => {
    const { engine, state, sim, spawn } = fixture(t);
    const patient = spawn(ROLE.RIFLEMAN);
    for (let i = 0; i < 4; i += 1) {
        sim.stepCount = i;
        woundUnit(sim, patient);
    }
    const wound = getMedicalWound(sim, patient);
    assert.ok(wound.missingLimbs > 0);
    wound.missingLimbs |= LIMB_INJURY.LEFT_LEG;
    assert.ok(medicalMovementFactor(sim, patient) < 0.45);
    const order = (who) => engine.submitPlayerOperations(state, who,
        [{ type: ACTION_TYPES.SANDBOX_MEDICAL_AID, unit_uid: sim.unitUid[patient], self: true }]);
    order('faction_2');
    assert.equal(wound.fieldKit, 1);
    assert.equal(order(FACTION).playerOperationFeedback.accepted, 0);
    assert.equal(wound.fieldKit, 1);
    assert.ok(orderMedicalAid(sim, FACTION, sim.unitUid[patient], true).ok);
    assert.equal(wound.fieldKit, 0);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
    for (let step = 0; step < 28; step += 1) { restored.simTimeSec += STEP; stepMedicalService(restored, state, STEP); }
    const after = getMedicalWound(restored, patient);
    assert.equal(after.bleedPerSec, 0);
    assert.equal(after.stabilized, true);
    assert.equal(after.missingLimbs, wound.missingLimbs);
});

for (const method of ['back', 'stretcher']) {
    test(`medics use ${method} evacuation under smoke and spend medicine on admission`, (t) => {
        const { state, sim, spawn, storage } = fixture(t);
        const patient = spawn(ROLE.RIFLEMAN);
        const medic = spawn(ROLE.MEDIC, 0.00028, 0.00023);
        if (method === 'stretcher') spawn(ROLE.MEDIC, 0.00060, 0.00037);
        const wound = woundUnit(sim, patient);
        wound.requested = true;
        wound.fieldKit = 0;
        sim.suppression[patient] = 0.9;
        sim.lastThreatAge[patient] = 0.4;
        let sawCarry = false, sawAdmission = false, sawSmoke = false;
        for (let step = 0; step < 450; step += 1) {
            sim.simTimeSec += STEP;
            stepMedicalService(sim, state, STEP, true);
            const job = sim.medicalResponders.get(medic)?.job;
            if (wound.transport === method) sawCarry = true;
            if (job?.phase === 'admission') {
                assert.equal(storage().medicine, 40);
                flushMedicalStateWrites(sim, state);
                assert.equal(storage().medicine, 38);
                assert.ok(wound.inHospital);
                sawAdmission = true;
            }
            const cloud = sim.medicalSmoke[0];
            if (cloud && sim.simTimeSec - cloud.startsAt > 0.7 && cloud.expiresAt > sim.simTimeSec) {
                sawSmoke = medicalSmokeBlocksAim(sim, cloud.x - 0.01, cloud.y, cloud.x + 0.01, cloud.y);
                assert.equal(medicalSmokeBlocksAim(sim, cloud.x - 0.01, cloud.y + 0.025, cloud.x + 0.01, cloud.y + 0.025), false);
            }
            if (sawAdmission && !wound.inHospital) break;
        }
        assert.ok(sawCarry, 'patient never carried');
        assert.ok(sawAdmission, 'patient did not reach hospital');
        assert.ok(sawSmoke, 'smoke never blocked a shot line');
        assert.equal(sim.hp[patient], sim.maxHp[patient]);
        assert.equal(sim.embarkedFerryId[patient], -1);
    });
}


test('regional recovery samples physical population and stock once per period; medical need uses existing logistics types', t => {
    const { sim, state, hospital, storage, spawn } = fixture(t);
    const unit = spawn(ROLE.CIVILIAN);
    const home = { ...hospital, id: 'sheltered-home', kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, level: 2 };
    state.worldSites.byId[home.id] = home;
    sim.homeSiteId[unit] = home.id;
    sim.taskState[unit] = TASK.CIV_FARMING;
    const area = hospital.regionId;
    const expectedHousing = Object.values(state.worldSites.byId).filter(site => site.ownerFactionId === FACTION && site.regionId === area
        && site.kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK && site.status === 'operational' && site.hp > 0 && !site.decommission)
        .reduce((sum,site) => sum + (site.level ?? 1), 0);
    // Use the same real settlement stocks and economy result the HUD reads.
    state.totalWarSandbox.economy.bySettlementId[`settlement:${area}`] = { production: { food: 4 } };
    const wound = { uid: sim.unitUid[unit], requested: true, inHospital: hospital.id, stabilized: true };
    sim.medicalWoundsByUnit.set(unit, wound);
    recordHumanCare(sim, unit, 'admitted', { state, wound, territoryId: area });
    storage().medicine = 0;
    sampleRegionalRecovery(sim, state);
    const first = humanCareSnapshot(sim, state, FACTION, area).recovery[area];
    assert.equal(first.length, 1);
    assert.equal(first[0].housingLevels, expectedHousing);
    assert.equal(first[0].foodOutput, 4);
    assert.ok(first[0].unavailable >= 1);
    // A waiting patient makes this region a medicine stockpile priority.
    delete wound.inHospital;
    Object.assign(wound, { careBlock: 'hospital_no_bed_or_supplies', requested: true });
    const oldRegion = sim._lastStateRef;
    sim._lastStateRef = state;
    const [x,y] = [hospital.planeX,hospital.planeY];
    const ix = Math.floor(x * SOVEREIGNTY_W), iy = Math.floor(y * SOVEREIGNTY_H);
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, { [iy*SOVEREIGNTY_W+ix]: { kind:'land', regionId:area } });
    sim.x[unit] = x; sim.y[unit] = y;
    assert.deepEqual(regionalMedicalPriority(sim,state,FACTION)?.resourceType, 'medicine');
    assert.equal(regionalMedicalPriority(sim,state,'faction_2'), null);
    delete wound.careBlock; wound.requested = false;
    storage().medicine = 10;
    assert.equal(regionalMedicalPriority(sim,state,FACTION), null);
    sim.simTimeSec += 12;
    sampleRegionalRecovery(sim,state);
    sampleRegionalRecovery(sim,state);
    const second = humanCareSnapshot(sim,state,FACTION,area).recovery[area];
    assert.equal(second.length, 2);
    assert.equal(second[1].medicine, 10);
    assert.ok(second[1].working > first[0].working);
    const copy = new BattlefieldSimulation({ capacity:sim.capacity });
    hydrateBattlefieldSnapshot(copy, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    sampleRegionalRecovery(copy,state);
    assert.deepEqual(humanCareSnapshot(copy,state,FACTION,area).recovery[area],second);
    assert.equal(humanCareSnapshot(copy,state,'faction_2',area),null);
    sim._lastStateRef = oldRegion;
});


test('district recovery prioritizes destroyed clinics and shelter homes only while capacity is missing',t=>{
    const {engine,sim,state,point,spawn,hospital}=fixture(t);
    const id=hospital.regionId;
    const x=Math.floor(point[0]*SOVEREIGNTY_W), y=Math.floor(point[1]*SOVEREIGNTY_H);
    state.campaignMap=withSandboxTerrainEdits(state.campaignMap,{[y*SOVEREIGNTY_W+x]:{kind:'land',regionId:id}});
    const unit=spawn(ROLE.CIVILIAN);
    const wound={uid:sim.unitUid[unit],requested:true,stabilized:true,careBlock:'hospital_unavailable'};
    sim.medicalWoundsByUnit.set(unit,wound);
    const how=()=>districtRecoveryNeeds(sim,state,FACTION,id);
    assert.equal(how().find(g=>g.siteKind===WORLD_SITE_KINDS.HOSPITAL),undefined);
    hospital.status='ruined'; hospital.hp=0;
    const housing={...hospital,id:'damaged-district-home',kind:WORLD_SITE_KINDS.RESIDENTIAL_BLOCK};
    state.worldSites.byId[housing.id]=housing;
    const need=how();
    assert.deepEqual(need.map(g=>g.reason),['recovery_restore_clinic','recovery_rebuild_housing']);
    assert.deepEqual(districtRecoveryNeeds(sim,state,'faction_2',id),[]);
    const feedback=engine.submitPlayerOperations(state,FACTION,[{type:'SANDBOX_AUTONOMY_GOAL',
        kind:need[0].kind,siteKind:need[0].siteKind,territoryId:id,count:1,priority:3}]).playerOperationFeedback;
    assert.equal(feedback.accepted,1,JSON.stringify(feedback));
    assert.deepEqual(how().map(g=>g.reason),['recovery_rebuild_housing']);
    Object.assign(housing,{status:'operational',hp:250});
    Object.assign(hospital,{status:'operational',hp:250});
    assert.deepEqual(how(),[]);
});

test('district replacement closes only housing loss actually covered by new local capacity',t=>{
    const {sim,state,hospital}=fixture(t);
    const id=hospital.regionId, sites=state.worldSites.byId;
    const housing=(name, fields)=>sites[name]={...hospital,id:name,kind:WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
        regionId:id,ownerFactionId:FACTION,status:'operational',hp:250,...fields};
    const needsHousing=()=>districtRecoveryNeeds(sim,state,FACTION,id).some(g=>g.siteKind===WORLD_SITE_KINDS.RESIDENTIAL_BLOCK);
    housing('preexisting-home',{builtAtMs:5});
    housing('foreign-home',{builtAtMs:90,ownerFactionId:'faction_2',formerOwnerFactionId:FACTION});
    housing('original-home-loss',{housingOpenedAtMs:1,housingLostAtMs:10,hp:0,status:'ruined'});
    assert.equal(needsHousing(),true);
    const replacement=housing('district-replacement',{builtAtMs:12,status:'constructing'});
    assert.equal(needsHousing(),false,'active construction suppresses a parallel order');
    Object.assign(replacement,{status:'operational',housingOpenedAtMs:40});
    assert.equal(needsHousing(),false,'operational replacement covers old loss without erasing the ruin');
    Object.assign(replacement,{status:'ruined',hp:0,housingLostAtMs:50});
    assert.equal(needsHousing(),true,'new loss reopens capacity');
    housing('second-replacement',{builtAtMs:60,housingOpenedAtMs:72});
    assert.equal(needsHousing(),false,'same capacity is counted once across a chain of replacements');
    housing('unrelated-new-loss',{builtAtMs:0,housingLostAtMs:80,hp:0,status:'ruined'});
    assert.equal(needsHousing(),true,'earlier replacement cannot cover a later independent loss');
});

test('committed hospital intake survives economy, freight quotation and workshop competition through cold save', (t) => {
    const { sim, state, hospital, front, patient, wound, storage, point } = rescue(t);
    wound.missingLimbs = LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG;
    const carrying = advanceTo(sim, state, front, 'carry');
    assert.equal(carrying.hospitalId, hospital.id);
    Object.assign(storage(), { medicine: 2, food: 5, wood: 80, metal: 20 });
    const settlement = state.totalWarSandbox.settlements.byId['settlement:' + hospital.regionId];
    const workshop = { ...hospital, id:'intake-competing-workshop', kind:WORLD_SITE_KINDS.REPAIR_WORKSHOP,
        planeX:hospital.planeX+.004, planeY:hospital.planeY+.002 };
    const gx=Math.floor(point[0]*SOVEREIGNTY_W), gy=Math.floor(point[1]*SOVEREIGNTY_H), terrain={};
    for(let y=-3;y<=3;y++)for(let x=-3;x<=3;x++){
        terrain[(gy+y)*SOVEREIGNTY_W+gx+x]={kind:'land',regionId:hospital.regionId};
    }
    state.campaignMap=withSandboxTerrainEdits(state.campaignMap,terrain);
    state.worldSites.byId[workshop.id] = workshop;
    sim.repairWorkshopStaff.set(workshop.id, { nextAt: 0 });
    const loaded = new BattlefieldSimulation({ capacity:sim.capacity });
    hydrateBattlefieldSnapshot(loaded, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    loaded._rebuildSpatialHash();
    const care = () => indexAdmissionHold(loaded, state).get(hospital.regionId);
    assert.deepEqual(care(), { food: 2, medicine: 2 });
    assert.equal(availableSettlementFreight(state, settlement, 'medicine', false, true, care()), 0);
    stepRepairService(loaded, state, 0.1);
    assert.ok(![...loaded.repairTechnicians.values()].some(unit => unit.siteId === workshop.id));
    assert.equal(storage().food, 5);
    advanceEconomySimulation(state, { battlefield:loaded, nowMs:1000 });
    assert.ok(storage().food>=2 && storage().medicine>=2);
    const before={food:storage().food,medicine:storage().medicine};
    advanceTo(loaded, state, front, 'admission');
    flushMedicalStateWrites(loaded, state);
    assert.ok(getMedicalWound(loaded, patient).inHospital);
    assert.equal(storage().food,before.food-2);
    assert.equal(storage().medicine,before.medicine-2);
    const account=humanCareSnapshot(loaded,state,FACTION,hospital.regionId);
    assert.equal(account.admissionFood,2);
    assert.equal(account.admissionMedicine,2);
    assert.ok(!care(),'a completed intake does not hold or bill supplies again');
});

test('local Worker replica can rank a hospital shortage, but a remote client cannot', (t) => {
    const { sim,state,hospital,spawn,storage }=fixture(t);
    const patient=spawn(ROLE.WORKER);
    const gx=Math.floor(sim.x[patient]*SOVEREIGNTY_W),gy=Math.floor(sim.y[patient]*SOVEREIGNTY_H);
    state.campaignMap=withSandboxTerrainEdits(state.campaignMap,{[gy*SOVEREIGNTY_W+gx]:{kind:'land',regionId:hospital.regionId}});
    sim.medicalWoundsByUnit.set(patient,{uid:sim.unitUid[patient],requested:true});
    storage().medicine=0;
    const expected=regionalMedicalPriority(sim,state,FACTION);
    assert.equal(expected?.resourceType,'medicine');
    sim.isRemoteReplica=true;
    assert.equal(regionalMedicalPriority(sim,state,FACTION),null);
    sim.isLocalWorkerReplica=true;
    assert.deepEqual(regionalMedicalPriority(sim,state,FACTION),expected);
    assert.equal(regionalMedicalPriority(sim,state,'faction_2'),null);
});
