import { Matrix4, Vector3 } from 'three';
import { LAND_SEAM_BASE_Y, planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';
import { roadLoadingSurface } from './roadSupport.js';

const edge = new Vector3(), across = new Vector3(), run = new Vector3(), normal = new Vector3();
const matrix = new Matrix4();

// Construct the transverse hinge and the centreline from the real tilted edge.
// The positions used by the simulation stay in map space. Feet query the same
// top face that the instanced mesh draws, including its lateral slope.
function frame(ramp, surface) {
    const deck = roadLoadingSurface(ramp, surface, LAND_SEAM_BASE_Y);
    const cos = Math.cos(ramp.accessYaw), sin = Math.sin(ramp.accessYaw);
    const c = Math.cos(deck.roll), s = Math.sin(deck.roll);
    const dz = s * Math.sin(deck.pitch);
    edge.set(planeXToWorldX(ramp.vehicle[0]) + cos * deck.x + sin * deck.z, deck.y,
        planeYToWorldZ(ramp.vehicle[1]) - sin * deck.x + cos * deck.z);
    across.set(-cos * c - sin * dz, -s * Math.cos(deck.pitch), sin * c - cos * dz);
    const shore = surface?.(...ramp.shore);
    run.set(planeXToWorldX(ramp.shore[0]), Number.isFinite(shore) ? shore : LAND_SEAM_BASE_Y,
        planeYToWorldZ(ramp.shore[1])).sub(edge);
}

export function roadRampHeight(ramp, x, y, surface) {
    frame(ramp, surface);
    const dx = planeXToWorldX(x) - edge.x, dz = planeYToWorldZ(y) - edge.z;
    const det = across.x * run.z - across.z * run.x;
    if (Math.abs(det) < 1e-8) return edge.y;
    const lateral = (dx * run.z - dz * run.x) / det;
    const along = (across.x * dz - across.z * dx) / det;
    return edge.y + lateral * across.y + Math.max(0, Math.min(1, along)) * run.y;
}

export function writeRoadRamp(mesh, index, ramp, deployment, surface) {
    frame(ramp, surface);
    if (deployment < 1) {
        const grade = Math.atan2(run.y, Math.hypot(run.x, run.z));
        run.applyAxisAngle(across, (grade - Math.PI * 0.48) * (1 - deployment));
    }
    normal.crossVectors(run, across).normalize().multiplyScalar(ramp.width * 0.045);
    across.multiplyScalar(ramp.width);
    matrix.makeBasis(across, normal, run).setPosition(edge.addScaledVector(run, 0.5));
    mesh.setMatrixAt(index, matrix);
}
