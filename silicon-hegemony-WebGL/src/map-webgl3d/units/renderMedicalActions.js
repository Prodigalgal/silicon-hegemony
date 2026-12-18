import * as THREE from 'three';
import { LIMB_INJURY, ARM_INJURY_MASK, LEG_INJURY_MASK, medicalRecoveryMode } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { movementDistanceMetres } from '@silicon-hegemony/core/game/battlefield/unitLocomotion.js';
import { HUMAN_ACTION_TIMING, humanActionProgress } from '@silicon-hegemony/core/game/battlefield/humanActionTiming.js';
import { carryProgress, graspProgress } from '@silicon-hegemony/core/game/battlefield/simulation/medicalCarry.js';
import { DEFAULT_UNIT_ANIMATION } from '../../assets/animation/unitAnimation.js';
import { samplePoseTrack } from '../../assets/animation/poseTracks.js';
import { createStretcher } from '../../assets/people/stretcher.js';
import { drawStretchers } from './stretcherPose.js';
import { takeMedicalAudioCues } from './medicalAudioCues.js';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { ANIM_ACTION_MODES as MODE } from '../../assets/rig/rigConstants.js';
import { commitInstancedRange, LAND_SEAM_BASE_Y, planeXToWorldX, planeYToWorldZ, worldToPlane } from '../webglSandtableLayout.js';

const MAX_STRETCHERS = 32;
const clamp = n => Math.min(1, Math.max(0, n));
const ease = n => { const t = clamp(n); return t * t * (3 - 2 * t); };

export function initMedicalVisuals(layer) {
    const model = createStretcher();
    const cloth = new THREE.InstancedMesh(model.cloth, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 }), MAX_STRETCHERS);
    const rails = new THREE.InstancedMesh(model.rail, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.64 }), MAX_STRETCHERS * 2);
    for (const mesh of [cloth, rails]) {
        mesh.count = 0;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
    }
    layer.group.add(cloth, rails);
    return { cloth, rails, teams: new Map(), smokeAt: new Map(), heard: new Map(), renderedModes: Object.create(null) };
}

function ridingPose(sit, lift) {
    const pitch = -Math.PI / 2 + sit * (Math.PI / 2 + 0.16) + 0.16 * lift;
    const pelvis = 0.17 + 0.108 * sit + lift * 0.785;
    return { mode: MODE.RIDING_BACK, amount: sit * 0.45 + lift * 0.55, pitch,
        height: pelvis - Math.cos(pitch) * 0.79, patient: 'back', forward: -0.79 * Math.sin(pitch) + 0.062 * lift };
}

function liveRenderSlot(sim, unit) {
    return Number.isInteger(unit) && unit >= 0
        && (sim.alive == null ? sim.unitUid == null : Boolean(sim.alive[unit]));
}

function currentRenderRecord(sim, unit, entry) {
    return entry && liveRenderSlot(sim, unit)
        && (sim.unitUid == null || (entry.uid != null && sim.unitUid[unit] === entry.uid)) ? entry : null;
}

function alliesOnRenderSlots(sim, unit, other) {
    return unit !== other && liveRenderSlot(sim, other) && (sim.factionIdx == null
        ? sim.unitUid == null
        : sim.factionIdx[unit] != null && sim.factionIdx[unit] === sim.factionIdx[other]);
}

function currentWound(sim, unit) {
    return currentRenderRecord(sim, unit, sim.medicalWoundsByUnit?.get(unit));
}

function currentResponder(sim, unit) {
    return currentRenderRecord(sim, unit, sim.medicalResponders?.get(unit));
}

function jobPatient(job) {
    return job.patient ?? job.roadCarry?.patient;
}

function currentJob(sim, unit) {
    const job = currentResponder(sim, unit)?.job;
    if (!job) return null;
    const patient = jobPatient(job);
    const expectedUid = job.patientUid ?? job.roadCarry?.patientUid;
    if (job.patient != null && job.roadCarry?.patient != null && job.patient !== job.roadCarry.patient) return null;
    if (patient != null && (!alliesOnRenderSlots(sim, unit, patient)
        || (sim.unitUid != null && expectedUid != null && sim.unitUid[patient] !== expectedUid))) return null;
    // Older presentation payloads never carried unitUid. A full SIM without an explicit
    // stretcher patient UID may only fall back to a current wound linked back to this responder.
    if (sim.unitUid != null && (job.roadCarry?.method ?? job.method) === 'stretcher' && expectedUid == null) {
        const wound = currentWound(sim, patient);
        if (!wound || (wound.carriedBy !== unit && wound.responder !== unit)) return null;
    }
    return job;
}

function currentAssist(sim, unit, responder) {
    const leader = responder?.assist;
    if (!alliesOnRenderSlots(sim, unit, leader)) return null;
    const job = currentJob(sim, leader);
    const partner = job?.partner ?? job?.roadCarry?.partner;
    const partnerUid = job?.partnerUid ?? job?.roadCarry?.partnerUid;
    if (!job || (partner != null && partner !== unit)
        || (sim.unitUid != null && ((partnerUid != null && partnerUid !== sim.unitUid[unit])
            || ((job.roadCarry?.method ?? job.method) === 'stretcher' && partner !== unit)))) return null;
    return job;
}

export function medicalStretcherRamp(sim, unit) {
    const wound = currentWound(sim, unit);
    if (wound?.roadStretcherRamp) {
        // A transfer may still supply the patient's ramp while unloading without an active
        // helper job. If a job does exist, it must describe this same transfer patient.
        const carrier = wound.carriedBy;
        const claim = sim.medicalResponders?.get(carrier)?.job;
        if (!claim) return wound.roadStretcherRamp;
        const valid = currentJob(sim, carrier);
        return valid && jobPatient(valid) === unit ? wound.roadStretcherRamp : null;
    }
    const responder = currentResponder(sim, unit);
    const job = currentJob(sim, unit) ?? currentAssist(sim, unit, responder);
    return job?.roadCarry?.ramp ?? null;
}

export function getMedicalPose(sim, unit, animation = DEFAULT_UNIT_ANIMATION, now = sim.simTimeSec, reducedMotion = false) {
    const wound = currentWound(sim, unit);
    const responder = currentResponder(sim, unit);
    const assignment = currentJob(sim, unit) ?? currentAssist(sim, unit, responder);
    const job = assignment?.roadCarry ?? assignment;
    if (wound?.transport && wound.carriedBy != null) {
        const carrierJob = currentJob(sim, wound.carriedBy);
        if (!carrierJob || jobPatient(carrierJob) !== unit) {
            return { mode: MODE.PATIENT_PRONE, patient: 'ground', pitch: -Math.PI / 2,
                height: 0.167, forward: 0.843, amount: 0 };
        }
        const lift = carryProgress(carrierJob.roadCarry ?? carrierJob, now);
        if (wound.transport === 'stretcher') return {
            mode: MODE.PATIENT_PRONE, amount: 0, pitch: -Math.PI / 2, height: 0.27 + lift * 0.70,
            patient: 'stretcher', stretcherId: unit, position: 'patient', forward: 0.843,
        };
        return ridingPose(1, lift);
    }
    if (wound?.treatmentUntil > now) {
        const progress = humanActionProgress(now, wound.treatmentUntil, HUMAN_ACTION_TIMING.selfAid);
        const pose = samplePoseTrack(animation.clips.care, progress);
        const weight = ease(progress / 0.19) * ease((1 - progress) / 0.17);
        return { mode: MODE.SELF_AID, amount: pose.amount * 1.7 * weight, pitch: (0.12 + pose.pitch * 0.4) * weight,
            height: -0.21 * weight, roll: pose.roll * weight };
    }
    if (wound?.awaitingLift || wound?.fieldAidUntil > now) {
        const leader = currentJob(sim, wound.responder);
        const team = leader && jobPatient(leader) === unit ? leader.roadCarry ?? leader : null;
        if (team?.phase === 'assemble' && team.graspAt != null) {
            const progress = graspProgress(team, now);
            if (team.method === 'back') return ridingPose(progress, 0);
            return { mode: MODE.PATIENT_PRONE, patient: 'ground', pitch: -Math.PI / 2,
                height: 0.167 + progress * 0.30, forward: 0.843, amount: 0 };
        }
        const effort = wound.awaitingLift && wound.stabilized ? 0.06 : 0.18;
        const breath = reducedMotion ? 0.5 * effort : (0.5 + 0.5 * Math.sin(now * 3.6 + wound.uid)) * effort;
        return { mode: MODE.PATIENT_PRONE, patient: 'ground', pitch: -Math.PI / 2,
            height: 0.167 + breath * 0.018, forward: 0.843, amount: breath };
    }
    if (job?.phase === 'treat') {
        const throwing = job.smokeAt != null && now - job.smokeAt < 0.48;
        if (throwing) return { mode: MODE.MEDIC_SMOKE, amount: (now - job.smokeAt) / 0.48, pitch: 0.09, height: 0 };
        const poseDuration = Number.isFinite(job.smokeAt) ? HUMAN_ACTION_TIMING.fieldAid - 0.48 : HUMAN_ACTION_TIMING.fieldAid;
        const progress = humanActionProgress(now, job.untilSec, poseDuration);
        const pose = samplePoseTrack(animation.clips.care, progress);
        const weight = ease(progress / 0.15) * ease((1 - progress) / 0.17);
        return { mode: MODE.MEDIC_TREAT, amount: pose.amount * 1.85 * weight, pitch: (pose.pitch + 0.18) * weight,
            height: (-pose.sink - 0.116) * weight, roll: pose.roll * weight };
    }
    if (job && (job.graspAt != null || ['lift', 'carry', 'lower', 'admission'].includes(job.phase))) {
        const bend = job.phase === 'assemble' ? graspProgress(job, now) : 1 - carryProgress(job, now);
        const lift = 1 - bend;
        const otherEnd = responder?.assist != null;
        if (job.method === 'stretcher') return {
            mode: MODE.STRETCHER_CARRY, amount: lift, pitch: 0.031 + (1 - lift) * 0.23, height: -0.49 * (1 - lift),
            stretcherId: jobPatient(assignment), position: otherEnd ? 'rear' : 'front',
        };
        return { mode: MODE.BACK_CARRY, amount: lift, pitch: 0.23 + (1 - lift) * 0.29, height: -0.39 * (1 - lift) };
    }
    if (wound && !wound.inHospital && wound.roadTransportId == null && (sim.embarkedFerryId?.[unit] ?? -1) < 0
        && movementDistanceMetres(sim.vx?.[unit] ?? 0, sim.vy?.[unit] ?? 0) < 0.35 && (sim.suppression?.[unit] ?? 0) < 0.45) {
        if (medicalRecoveryMode(wound) === 'assisted') {
            const easedBreath = reducedMotion ? 0.04 : 0.04 + 0.025 * Math.sin(now * 1.8 + wound.uid);
            return { mode: MODE.PATIENT_PRONE, patient: 'ground', pitch: -Math.PI / 2,
                height: 0.167 + easedBreath * 0.018, forward: 0.843, amount: easedBreath };
        }
        const elapsed = Number.isFinite(wound.recoveredAt) ? now - wound.recoveredAt : Infinity;
        if (elapsed >= 0 && elapsed < 1.35) {
            const settle = 1 - ease(elapsed / 1.35);
            return { mode: MODE.CARE_RECOVERY, amount: settle, pitch: 0.16 * settle, height: -0.10 * settle };
        }
        const traumaAge = now - wound.lastTraumaAt;
        const lostLegs = (wound.missingLimbs & LEG_INJURY_MASK) === LEG_INJURY_MASK;
        // A patient unable to stand stays grounded; stretcher, other transport and recovering
        // ragdolls have already claimed their own renderer. No root motion is introduced here.
        if (lostLegs && (wound.aidRequest || wound.careBlock) && !wound.rehabilitated) {
            const breath = (reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now * 2.9 + wound.uid)) * (wound.stabilized ? 0.10 : 0.21);
            return { mode: MODE.PATIENT_PRONE, patient: 'ground', pitch: -Math.PI / 2,
                height: 0.167 + breath * 0.018, forward: 0.843, amount: breath };
        }
        if (wound.stabilized && !wound.rehabilitated && (wound.careBlock || wound.aidRequest?.reason === 'evacuation')) {
            return { mode: MODE.CARE_GUARD_BODY, amount: 0.26, pitch: 0.085, height: -0.035 };
        }
        const callAge = now - wound.aidRequest?.sinceSec;
        if (callAge >= 0 && !wound.stabilized && (wound.missingLimbs & ARM_INJURY_MASK) !== ARM_INJURY_MASK) {
            const phase = callAge % (4.8 + (wound.uid % 5) * 0.31);
            const gesture = ease(phase / 0.29) * (1 - ease((phase - 0.64) / 0.37));
            if (gesture > 0) {
                const mode = wound.missingLimbs & LIMB_INJURY.LEFT_ARM ? MODE.AID_SIGNAL_RIGHT : MODE.AID_SIGNAL_LEFT;
                return { mode, amount: gesture, pitch: 0.11 * gesture, height: -0.05 * gesture };
            }
        }
        if (traumaAge >= 0 && !wound.stabilized && wound.bleedPerSec > 0
            && (wound.aidRequest || sim.hp[unit] / Math.max(1, sim.maxHp[unit]) < 0.52)) {
            const sides = wound.missingLimbs & ARM_INJURY_MASK;
            const lean = sides === ARM_INJURY_MASK ? MODE.CARE_GUARD_BODY
                : sides === LIMB_INJURY.LEFT_ARM || (!sides && wound.uid % 2) ? MODE.CARE_GUARD_RIGHT : MODE.CARE_GUARD_LEFT;
            const intensity = ease(traumaAge / 0.27)
                * (0.43 + 0.22 * Math.min(1, wound.bleedPerSec) + (reducedMotion ? 0 : 0.07 * Math.sin(now * 3.9 + wound.uid)));
            return { mode: lean, amount: intensity, pitch: 0.31 * intensity, height: -0.07 * intensity,
                roll: (lean === MODE.CARE_GUARD_RIGHT ? -0.1 : lean === MODE.CARE_GUARD_LEFT ? 0.1 : 0) * intensity };
        }
    }
    return null;
}

export function medicalVoiceOcclusion(camera, cue, earY, sampleSurfaceElev) {
    if (!camera?.position || !sampleSurfaceElev) return 0;
    const [cx, cy] = worldToPlane(camera.position.x, camera.position.z);
    if (!Number.isFinite(cx + cy) || !Number.isFinite(earY)) return 0;
    let buried = 0;
    for (const t of [0.25,0.5,0.75]) {
        const terrain = sampleSurfaceElev(cue.x + (cx - cue.x) * t, cue.y + (cy - cue.y) * t);
        if (Number.isFinite(terrain) && terrain > earY + (camera.position.y - earY) * t) buried++;
    }
    return buried / 3;
}

export function syncMedicalVisuals(visuals, sim, sampleSurfaceElev, gpuParticles, isPaused, { camera, factionId, bounds } = {}) {
    const count = drawStretchers(visuals, sim.simTimeSec);
    commitInstancedRange(visuals.cloth, count);
    commitInstancedRange(visuals.rails, count * 2);
    const smoke = sim.medicalSmoke ?? [];
    for (const id of visuals.smokeAt.keys()) {
        if (!smoke.some((cloud) => cloud.id === id)) visuals.smokeAt.delete(id);
    }
    if (!isPaused && camera) {
        for (const cue of takeMedicalAudioCues(sim, factionId, bounds, visuals.heard)) {
            const earY = (sampleSurfaceElev?.(cue.x, cue.y) ?? LAND_SEAM_BASE_Y) + (cue.low ? 0.025 : 0.09);
            const location = { kind: cue.kind, power: 0.8, x: planeXToWorldX(cue.x), z: planeYToWorldZ(cue.y), y: earY, seed: cue.uid };
            if (cue.kind === 'careRamp') tacticalAudio.playImpact(location, camera);
            else tacticalAudio.playMedicalVoice({ ...location, occlusion: medicalVoiceOcclusion(camera, cue, earY, sampleSurfaceElev) }, camera);
        }
    }
    if (!gpuParticles || isPaused) return;
    for (const cloud of smoke) {
        if ((visuals.smokeAt.get(cloud.id) ?? -Infinity) > sim.simTimeSec) continue;
        visuals.smokeAt.set(cloud.id, sim.simTimeSec + 0.24);
        const phase = sim.simTimeSec * 3 + cloud.id;
        const spread = cloud.radius * Math.min(0.65, (sim.simTimeSec - cloud.startsAt) / 2.6);
        const y = sampleSurfaceElev?.(cloud.x, cloud.y) ?? LAND_SEAM_BASE_Y;
        for (let index = 0; index < 5; index += 1) {
            const angle = phase + index * (Math.PI * 2 / 5);
            gpuParticles.emitChimneySmoke(planeXToWorldX(cloud.x) + spread * Math.cos(angle), y + 0.016,
                planeYToWorldZ(cloud.y) + spread * Math.sin(angle), { scale: 1.45 });
        }
    }
}
