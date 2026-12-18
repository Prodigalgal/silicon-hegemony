import { Matrix4, Vector3 } from 'three';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { CARRY_GEOMETRY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalCarry.js';
import { RAIL_SPACING } from '../../assets/people/stretcher.js';
import { sampleHandPositions } from './unitCarriedCargo.js';

const frontL = new Vector3(), frontR = new Vector3(), rearL = new Vector3(), rearR = new Vector3();
const center = new Vector3(), forward = new Vector3(), across = new Vector3(), up = new Vector3();
const rail = new Vector3(), axis = new Vector3(), matrix = new Matrix4();
const nominalSpan = metresToWorld(CARRY_GEOMETRY.stretcher.offset * 2);
const spacing = metresToWorld(RAIL_SPACING);
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function collectStretcherPose(visuals, pose, bucket, slot, wx, wy, wz, yaw) {
    if (pose.stretcherId == null) return;
    const id = pose.stretcherId;
    const team = visuals.teams.get(id) ?? {};
    team[pose.position] = { bucket, slot, wx, wy, wz, yaw };
    visuals.teams.set(id, team);
}

function fitHands(front, rear, clock) {
    if (!front || !rear || !sampleHandPositions(front.bucket, front.slot, clock, frontL, frontR)
        || !sampleHandPositions(rear.bucket, rear.slot, clock, rearL, rearR)) return false;
    center.addVectors(frontL, frontR).add(rearL).add(rearR).multiplyScalar(0.25);
    forward.addVectors(frontL, frontR).sub(rearL).sub(rearR).multiplyScalar(0.5);
    if (Math.abs(forward.length() - nominalSpan) > metresToWorld(0.38)) return false;
    forward.normalize();
    across.addVectors(frontR, rearR).sub(frontL).sub(rearL).multiplyScalar(0.5);
    up.crossVectors(forward, across).normalize();
    if (up.y < 0.65) return false;
    across.crossVectors(up, forward);
    return true;
}

function alignPatient(patient) {
    const { bucket, slot } = patient;
    const { widthScale, heightScale, lengthScale } = bucket;
    // Model origin is at the soles. Normal +Z becomes the upward-facing chest.
    axis.copy(forward).negate();
    matrix.makeBasis(across, axis, up).scale(rail.set(widthScale, heightScale, lengthScale));
    rail.copy(center).addScaledVector(forward, metresToWorld(0.843)).addScaledVector(up, metresToWorld(0.208));
    matrix.setPosition(rail);
    for (const mesh of [bucket.hullMesh, bucket.accentMesh, bucket.darkMesh]) mesh.setMatrixAt(slot, matrix);
}

export function drawStretchers(visuals, clock) {
    const { teams, rails, cloth } = visuals;
    let cursor = 0;
    for (const { front, rear, patient } of teams.values()) {
        if (!patient || cursor >= cloth.instanceMatrix.count) continue;
        const fitted = fitHands(front, rear, clock);
        if (!fitted) {
            const { wx, wy, wz, yaw } = patient;
            center.set(wx, wy - metresToWorld(0.208), wz);
            forward.set(Math.sin(yaw), 0, Math.cos(yaw));
            across.set(Math.cos(yaw), 0, -Math.sin(yaw));
            up.set(0, 1, 0);
        }
        const span = fitted ? (frontL.distanceTo(rearL) + frontR.distanceTo(rearR)) / 2 : nominalSpan;
        const width = fitted ? (frontL.distanceTo(frontR) + rearL.distanceTo(rearR)) / 2 : spacing;
        const scaleX = clamp(width / spacing, 0.86, 1.14);
        matrix.makeBasis(across, up, forward).scale(rail.set(scaleX, 1, 1)).setPosition(center);
        cloth.setMatrixAt(cursor, matrix);
        matrix.makeBasis(across, up, forward).scale(rail.set(1, 1, clamp(span / nominalSpan, 0.975, 1.025)));
        for (const sign of [-1, 1]) {
            rail.copy(center).addScaledVector(across, spacing * scaleX * 0.5 * sign);
            rails.setMatrixAt(cursor * 2 + Number(sign > 0), matrix.setPosition(rail));
        }
        alignPatient(patient);
        cursor++;
    }
    teams.clear();
    return cursor;
}
