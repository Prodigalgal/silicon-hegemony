import { LIMB_IDS as L } from './rigConstants.js';

// Bind-space paths for hand props. Each item turns as a rigid object about
// its grip, clears the elbow and stays on the back when the hand releases.
// Displacements are in half-scale figure coordinates, angles in radians.
const wide = [0.17, 0.272, -0.174, -1.615, -0.087];
const compact = [0.139, 0.209, -0.10, -1.955, wide[4]];
const compactLimit = 0.45;
const left = [0.015, 0.149, -0.164, -1.48, -0.039];
const right = [-0.04, 0.139, -0.121, 0, 0.038];
const gripDepth = 0.0055, lift = 0.032, behind = 0.04;

export function stowedPoint(pos, pivot, limb, t, width) {
    const shield = width < compactLimit ? compact : wide;
    const [dx, dy, dz, yaw, out] = limb === L.SHIELD_ARM ? shield : limb === L.LEFT_ARM ? left : right;
    const c = Math.cos(yaw * t), s = Math.sin(yaw * t), arc = 4 * t * (1 - t);
    const x = pos[0] - pivot[0], z = pos[2] - pivot[2] - gripDepth;
    return [pivot[0] + x * c + z * s + dx * t + out * arc, pos[1] + dy * t + lift * arc,
        pivot[2] + gripDepth + z * c - x * s + dz * t - (limb === L.SHIELD_ARM ? behind * arc : 0)];
}

const path = a => 'vec4(' + a.slice(0, 4).map(n => n.toFixed(6)).join(', ') + ')';
export const STOWED_GEAR_GLSL = `
void stowGear(inout vec3 p, inout vec3 n, float limb, float t) {
    bool shield = limb == ${L.SHIELD_ARM}.0;
    bool left = limb == ${L.LEFT_ARM}.0;
    vec4 back = aAnimState.x < ${compactLimit} ? ${path(compact)} : ${path(wide)};
    vec4 path = shield ? back : left ? ${path(left)} : ${path(right)};
    float side = shield ? ${wide[4]} : left ? ${left[4]} : ${right[4]};
    vec3 grip = aLimbPivot + vec3(0.0, 0.0, ${gripDepth});
    vec3 clearance = vec3(side, ${lift}, shield ? -${behind} : 0.0);
    p = grip + voxelRotY(p - grip, path.w * t) + path.xyz * t + clearance * (4.0 * t * (1.0 - t));
    n = voxelRotY(n, path.w * t);
}`;
