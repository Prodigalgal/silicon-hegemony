import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { hesitationLeft, HESITATION_SEC } from '@silicon-hegemony/core/game/battlefield/unitComposure.js';
import { PLANE_HEIGHT_METRES as H, PLANE_WIDTH_METRES as W } from '@silicon-hegemony/core/game/battlefield/navigation/planarCourse.js';
import { ANIM_ACTION_MODES as MODE } from '../../assets/rig/rigConstants.js';
import { angleDiff } from './voxelUnitMatrices.js';
import { DEFAULT_UNIT_ANIMATION } from '../../assets/animation/unitAnimation.js';
import { conversationProgress } from '../../assets/animation/humanClips.js';
import { samplePoseTrack } from '../../assets/animation/poseTracks.js';

// Resting scan width, time between glances, habitual inclination and exertion posture.
function bearing(scan, dwell, pitch, slump) {
    return Object.freeze({ scan, dwell, pitch, slump });
}

export const HUMAN_BEARINGS = Object.freeze({
    [ROLE.RIFLEMAN]: bearing(0.54, 2.20, 0.03, 0.11),
    [ROLE.MG_TROOPER]: bearing(0.41, 2.75, 0.07, 0.16),
    [ROLE.PIONEER]: bearing(0.66, 2.45, 0.08, 0.10),
    [ROLE.CAPTAIN]: bearing(0.79, 1.85, -0.04, 0.07),
    [ROLE.WORKER]: bearing(0.44, 3.40, 0.11, 0.15),
    [ROLE.CIVILIAN]: bearing(0.62, 3.15, 0.04, 0.17),
    [ROLE.MILITIA]: bearing(0.73, 1.78, 0.06, 0.13),
    [ROLE.ARCHER]: bearing(0.57, 2.55, -0.06, 0.09),
    [ROLE.ROCKET_TROOPER]: bearing(0.39, 2.38, 0.04, 0.15),
    [ROLE.VANGUARD]: bearing(0.34, 2.62, 0.02, 0.12),
    [ROLE.ZOMBIE]: bearing(0.48, 1.26, 0.23, 0),
    [ROLE.MEDIC]: bearing(0.68, 2.12, 0.12, 0.11),
    [ROLE.REPAIR_TECHNICIAN]: bearing(0.49, 3.05, 0.15, 0.14),
});

const limit = (x, max) => Math.min(max, Math.max(-max, x));
const smooth = (x) => x * x * (3 - 2 * x);
const relative = (dx, dz, yaw) => Math.abs(dx) + Math.abs(dz) < 0.025 ? 0 : angleDiff(yaw, Math.atan2(dx, dz));

export function createAttentionBuffers(capacity) {
    return { uid: new Uint32Array(capacity), at: new Float64Array(capacity).fill(-1),
        yaw: new Float32Array(capacity), pitch: new Float32Array(capacity) };
}

// Both participants sample the same conversation, including the pause between turns.
export function speakingGesture(sim, i, peer, time, animation = DEFAULT_UNIT_ANIMATION) {
    const progress = conversationProgress(sim.unitUid[i], sim.unitUid[peer], time);
    const pose = samplePoseTrack(animation.clips.speak, progress);
    pose.amount = progress ? Math.min(1, pose.amount * animation.gesture) : 0;
    return pose;
}

function focusUnit(sim, i, role, peer, crew) {
    if (peer >= 0) return peer;
    if (crew) return crew.equipment;
    const medical = sim.medicalResponders?.get(i);
    const job = medical?.job ?? (medical?.assist != null ? sim.medicalResponders?.get(medical.assist)?.job : null);
    if (job && job.patientUid === sim.unitUid[job.patient] && (job.phase === 'treat' || job.phase === 'approach' || job.phase === 'lift')) return job.patient;
    const service = sim.repairTechnicians?.get(i);
    if (service?.target != null) return service.target;
    if (role === ROLE.ZOMBIE) return sim._zombieTargetIdx?.[i];
    if (role === ROLE.MILITIA) return sim._militiaTargetIdx?.[i];
    const target = sim._lockedHostileIdx?.[i];
    return target >= 0 && sim.factionIdx[target] !== sim.factionIdx[i] ? target : -1;
}

export function resolveHumanPresence(buffer, sim, i, role, time, yaw, move, mode, action, peer, visit, crew, patient, suppressed,
    style = DEFAULT_UNIT_ANIMATION) {
    const uid = sim.unitUid?.[i] ?? i + 1;
    const profile = HUMAN_BEARINGS[role] ?? HUMAN_BEARINGS[ROLE.RIFLEMAN];
    const phase = (uid * 2.399963 + (sim.personalitySeed?.[i] ?? 0) * 0.093) % 6.2831853;
    const fatigue = Math.min(1, sim.fatigue?.[i] ?? 0);
    const resting = sim.taskState?.[i] === TASK.SOCIAL_GATHER || sim.taskState?.[i] === TASK.CIV_REST_HOME;
    const undead = role === ROLE.ZOMBIE;
    const idle = (mode === MODE.NONE || mode === MODE.REST) && !crew && !patient;
    const still = (1 - move) * (1 - suppressed);
    const breath = undead ? 0 : Math.sin(time * (1.48 + 1.8 * fatigue + 0.58 * move) + phase) * style.restBreath;
    let pitch = profile.pitch * (1 - move) + breath * 0.016, glance = 0;
    let lean = idle ? (profile.slump * fatigue + (resting ? 0.055 : 0) + 0.012 * breath) * still : 0;
    let sway = idle ? Math.sin(time * 0.79 + phase) * still * (undead ? 0.046 : 0.019) * style.idleWeight : 0;
    const focus = focusUnit(sim, i, role, peer, crew);
    if (visit?.entrance && mode === MODE.OPEN_DOOR) {
        // The hand starts on the left and follows the inward swing toward the hinge.
        glance = -0.48 + Math.min(1, action * 1.8) * 0.62;
    } else if (focus >= 0 && focus !== i && sim.alive[focus] && !(sim.embarkedFerryId?.[focus] >= 0)) {
        glance = relative((sim.x[focus] - sim.x[i]) * W, (sim.y[focus] - sim.y[i]) * H, yaw);
    } else if (role === ROLE.WORKER && sim.taskState?.[i] === TASK.WORKER_BUILD_OR_REPAIR) {
        if (mode === MODE.SURFACE_FINISH) glance = 0.05 + action * 0.86;
        if (mode === MODE.FARM_HOE) glance = -0.24;
        if (mode === MODE.ASSEMBLE || mode === MODE.WORK_HAMMER) glance = 0.24;
    } else if (mode === MODE.WORK_HAMMER || mode === MODE.PLACE_BEAM || mode === MODE.ASSEMBLE || mode === MODE.SURFACE_FINISH) {
        const site = sim._lastStateRef?.worldSites?.byId?.[sim.taskTargetSiteId?.[i]];
        if (site) glance = relative((site.planeX - sim.x[i]) * W, (site.planeY - sim.y[i]) * H, yaw);
    } else if (sim.lastThreatAge?.[i] < 1.6 && !resting) {
        glance = relative((sim.lastThreatX[i] - sim.x[i]) * W, (sim.lastThreatY[i] - sim.y[i]) * H, yaw);
    } else if (idle) {
        const scan = time / (profile.dwell * style.glanceInterval) + phase, stop = Math.floor(scan);
        const shift = smooth(Math.min(1, (scan - stop) * 5));
        const previous = Math.sin(stop * 2.47 + phase);
        glance = (previous + (Math.sin((stop + 1) * 2.47 + phase) - previous) * shift) * profile.scan * (1 - 0.78 * move);
        if (move > 0.15) glance += limit(relative(sim.vx[i] * W, sim.vy[i] * H, yaw), 0.49) * move;
    }
    if (mode === MODE.SOCIETY_TALK) {
        const nod = Math.max(0, Math.sin(time * 4.6 + phase));
        pitch = 0.025 + (action > 0.01 ? 0.035 : 0.15) * nod ** 4;
        lean = 0.028 * action;
        sway = 0.019 * Math.sin(time * 2.15 + phase);
    } else if (mode === MODE.SALUTE) pitch = -0.035;
    else if (mode === MODE.MEDIC_TREAT) pitch = 0.43 + 0.06 * action;
    else if (mode === MODE.OPEN_DOOR || mode === MODE.LIFT_CARGO || mode === MODE.PLACE_CARGO) pitch = 0.32;
    else if (mode === MODE.CARRY_CRATE || mode === MODE.STRETCHER_CARRY) pitch = 0.14 + 0.055 * breath;
    else if (mode === MODE.WORK_HAMMER || mode === MODE.ASSEMBLE || mode === MODE.FARM_HOE) pitch = 0.22 + 0.095 * action;
    else if (mode === MODE.SURFACE_FINISH) pitch = 0.23 - action * 0.56;
    else if (mode === MODE.PLACE_BEAM) pitch = 0.30 - 1.15 * action;
    else if (mode === MODE.CLIMB_STEP) pitch = -0.29 * Math.sin(Math.PI * action);
    else if (mode === MODE.SEARCH) pitch = 0.21;
    else if (mode === MODE.REST) pitch += 0.10 + fatigue * 0.10;
    if (!patient && !resting) {
        const tension = sim.tension?.[i] || 0;
        const retry = hesitationLeft(sim, i);
        if (tension > 0.2) glance += 0.055 * tension * Math.sin(time * 8 + phase);
        if (retry > 0) {
            const beat = Math.sin(Math.PI * retry / HESITATION_SEC);
            pitch += 0.19 * beat;
            glance += 0.23 * beat * Math.cos(retry * 9);
        }
    }
    const tracking = !patient && buffer.uid[i] === uid && buffer.at[i] >= 0;
    const dt = time - buffer.at[i];
    const smoothTurn = tracking && dt >= 0 && dt < 0.6;
    const desiredYaw = patient ? 0 : limit(glance * style.gaze, (crew ? 0.58 : 0.95) - suppressed * 0.27);
    const desiredPitch = patient ? 0 : limit(pitch + suppressed * 0.11, 0.55);
    buffer.yaw[i] = smoothTurn ? buffer.yaw[i] + limit((desiredYaw - buffer.yaw[i]) * (1 - Math.exp(-12 * dt)), dt * style.headTurn) : desiredYaw;
    buffer.pitch[i] = smoothTurn ? buffer.pitch[i] + limit((desiredPitch - buffer.pitch[i]) * (1 - Math.exp(-10 * dt)), dt * 2.35) : desiredPitch;
    buffer.uid[i] = uid;
    buffer.at[i] = time;
    return { yaw: buffer.yaw[i], pitch: buffer.pitch[i], lean, sway };
}
