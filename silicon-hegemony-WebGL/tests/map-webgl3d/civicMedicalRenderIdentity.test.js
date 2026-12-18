import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { LIMB_INJURY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { BATTLEFIELD_ROLES as ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { ANIM_ACTION_MODES as MODE } from '../../src/assets/rig/rigConstants.js';
import { getMedicalPose, medicalStretcherRamp } from '../../src/map-webgl3d/units/renderMedicalActions.js';

test('geometry-only input without a unitUid array still presents an empty scene and a civilian ramp transfer', () => {
    const empty = { simTimeSec: 2 };
    assert.equal(medicalStretcherRamp(empty, 0), null);
    assert.equal(getMedicalPose(empty, 0), null);
    const ramp = { deployment: .8 };
    const job = { patient: 0, partner: 2, roadCarry: { phase: 'carry', method: 'stretcher', patient: 0, ramp } };
    const sim = {
        simTimeSec: 2,
        medicalWoundsByUnit: new Map([[0, { carriedBy: 1, transport: 'stretcher', roadStretcherRamp: ramp }]]),
        medicalResponders: new Map([[1, { job }], [2, { assist: 1 }]]),
    };
    for (const index of [0, 1, 2]) assert.equal(medicalStretcherRamp(sim, index), ramp);
    assert.equal(getMedicalPose(sim, 0).patient, 'stretcher');
    assert.equal(getMedicalPose(sim, 1).position, 'front');
    assert.equal(getMedicalPose(sim, 2).position, 'rear');
    sim.alive = Uint8Array.of(0, 1, 1);
    assert.equal(medicalStretcherRamp(sim, 0), null);
    assert.equal(getMedicalPose(sim, 1), null);
});

function fullFixture() {
    const sim = new BattlefieldSimulation({ capacity: 16 });
    const spawn = (role, factionId = 'blue') => sim.spawnUnit({ role, factionId, x: .5, y: .5, exactPosition: true });
    const patient = spawn(ROLE.CIVILIAN), lead = spawn(ROLE.MEDIC), rear = spawn(ROLE.MEDIC);
    const other = spawn(ROLE.WORKER), stranger = spawn(ROLE.CIVILIAN, 'green');
    const ramp = { deployment: 1 };
    const job = { patient, patientUid: sim.unitUid[patient], partner: rear, partnerUid: sim.unitUid[rear],
        roadCarry: { phase: 'carry', method: 'stretcher', patient, ramp } };
    const wound = { uid: sim.unitUid[patient], carriedBy: lead, transport: 'stretcher', roadStretcherRamp: ramp };
    sim.medicalWoundsByUnit.set(patient, wound);
    sim.medicalResponders.set(lead, { uid: sim.unitUid[lead], job });
    sim.medicalResponders.set(rear, { uid: sim.unitUid[rear], assist: lead });
    return { sim, patient, lead, rear, other, stranger, ramp, job, wound };
}

test('full SIM rejects reused patient, lead and rear slots without drawing previous occupants', () => {
    for (const reused of ['patient', 'lead', 'rear']) {
        const o = fullFixture();
        const { sim, patient, lead, rear, ramp } = o;
        assert.equal(getMedicalPose(sim, patient).patient, 'stretcher');
        assert.equal(getMedicalPose(sim, lead).mode, MODE.STRETCHER_CARRY);
        assert.equal(getMedicalPose(sim, rear).position, 'rear');
        assert.equal(medicalStretcherRamp(sim, o[reused]), ramp);
        sim.unitUid[o[reused]] += 1000;
        assert.equal(getMedicalPose(sim, o[reused]), null);
        assert.equal(medicalStretcherRamp(sim, o[reused]), null);
        if (reused === 'patient') {
            assert.equal(getMedicalPose(sim, lead), null);
            assert.equal(medicalStretcherRamp(sim, rear), null);
        } else if (reused === 'lead') {
            assert.equal(getMedicalPose(sim, patient).patient, 'ground');
            assert.equal(medicalStretcherRamp(sim, patient), null);
            assert.equal(getMedicalPose(sim, rear), null);
        }
    }
});

test('discharged residents needing mobility assistance remain grounded without inheriting old slots', () => {
    const { sim, patient } = fullFixture();
    const wound = { uid: sim.unitUid[patient], rehabilitated: true, stabilized: true,
        missingLimbs: LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG, recoveredAt: 5 };
    sim.medicalWoundsByUnit.set(patient, wound);
    const first = getMedicalPose(sim, patient, undefined, 5, true);
    const next = getMedicalPose(sim, patient, undefined, 12, true);
    assert.equal(first.mode, MODE.PATIENT_PRONE);
    assert.deepEqual(first, next, 'reduced motion keeps a stationary grounded pose');
    sim.unitUid[patient]++;
    assert.equal(getMedicalPose(sim, patient), null);
});

test('a loading or unloading animation never inherits a different patient or crosses factions', () => {
    const { sim, patient, lead, rear, other, stranger, ramp, job, wound } = fullFixture();
    for (const phase of ['lift','lower']) {
        job.roadCarry.phase = phase;
        job.roadCarry.untilSec = 1;
        assert.equal(getMedicalPose(sim, lead).stretcherId, patient);
        assert.equal(getMedicalPose(sim, rear).stretcherId, patient);
        assert.equal(medicalStretcherRamp(sim, lead), ramp);
        job.roadCarry.patient = other;
        assert.equal(medicalStretcherRamp(sim, lead), null);
        assert.equal(medicalStretcherRamp(sim, patient), null);
        assert.equal(getMedicalPose(sim, patient).patient, 'ground');
        job.roadCarry.patient = patient;
    }
    delete job.patientUid;
    assert.equal(getMedicalPose(sim, lead).stretcherId, patient, 'legacy full data needs a valid wound backlink');
    delete wound.carriedBy;
    assert.equal(getMedicalPose(sim, lead), null);
    Object.assign(job, { patient: stranger, patientUid: sim.unitUid[stranger] });
    job.roadCarry.patient = stranger;
    assert.equal(getMedicalPose(sim, lead), null);
    assert.equal(medicalStretcherRamp(sim, rear), null);
});
