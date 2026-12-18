import { LAND_SEAM_BASE_Y, SEA_LEVEL_Y, SANDTABLE_DEPTH, SANDTABLE_WIDTH, planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';
import { roadRampHeight, writeRoadRamp } from './roadRampPose.js';

export const FERRY_MOORED_Y = SEA_LEVEL_Y - 0.014;

function shoreElevation(ramp, sampleSurfaceElev) {
    return sampleSurfaceElev ? sampleSurfaceElev(...ramp.shore) : LAND_SEAM_BASE_Y;
}

function deckElevation(ramp, sampleSurfaceElev) {
    const base = ramp.deckGround
        ? (sampleSurfaceElev ? sampleSurfaceElev(...ramp.deckGround) : LAND_SEAM_BASE_Y)
        : FERRY_MOORED_Y;
    return base + ramp.deckHeight;
}

export function passengerRampHeight(ramp, x, y, sampleSurfaceElev) {
    if (ramp.vehicle && ramp.support) return roadRampHeight(ramp, x, y, sampleSurfaceElev);
    const dx = (ramp.shore[0] - ramp.deck[0]) * SANDTABLE_WIDTH;
    const dz = (ramp.shore[1] - ramp.deck[1]) * SANDTABLE_DEPTH;
    const dot = (x - ramp.deck[0]) * SANDTABLE_WIDTH * dx + (y - ramp.deck[1]) * SANDTABLE_DEPTH * dz;
    const along = Math.max(0, Math.min(1, dot / Math.max(1e-8, dx * dx + dz * dz)));
    const deckHeight = deckElevation(ramp, sampleSurfaceElev);
    return deckHeight + (shoreElevation(ramp, sampleSurfaceElev) - deckHeight) * along;
}

export function writePassengerRamp(mesh, index, dummy, color, vehicle, alpha, sampleSurfaceElev) {
    const ramp = vehicle.passengerTransfer?.ramp ?? vehicle.medicalStretcherTransfer?.ramp;
    if (!ramp) return false;
    const before = ramp.prevDeployment ?? ramp.deployment;
    const deployment = before + (ramp.deployment - before) * alpha;
    if (deployment <= 0) return false;
    if (ramp.vehicle && ramp.support) {
        writeRoadRamp(mesh, index, ramp, deployment, sampleSurfaceElev);
        mesh.setColorAt(index, color.setHex(vehicle.eraIndex <= 1 ? 0x826443 : 0x71829a));
        return true;
    }
    const dx = (ramp.shore[0] - ramp.deck[0]) * SANDTABLE_WIDTH;
    const dz = (ramp.shore[1] - ramp.deck[1]) * SANDTABLE_DEPTH;
    const deckHeight = deckElevation(ramp, sampleSurfaceElev);
    const dy = shoreElevation(ramp, sampleSurfaceElev) - deckHeight;
    const run = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    const length = Math.hypot(run, dy);
    const loweredPitch = Math.atan2(dy, run);
    const pitch = loweredPitch + (1 - deployment) * (Math.PI * 0.48 - loweredPitch);
    const horizontal = Math.cos(pitch) * length * 0.5;
    dummy.position.set(planeXToWorldX(ramp.deck[0]) + Math.sin(yaw) * horizontal,
        deckHeight + Math.sin(pitch) * length * 0.5, planeYToWorldZ(ramp.deck[1]) + Math.cos(yaw) * horizontal);
    dummy.rotation.set(-pitch, yaw, 0, 'YXZ');
    dummy.scale.set(ramp.width, ramp.width * 0.045, Math.max(0.001, length));
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    mesh.setColorAt(index, color.setHex(vehicle.eraIndex <= 1 ? 0x826443 : 0x71829a));
    dummy.rotation.order = 'XYZ';
    return true;
}
