import { ANIM_ACTION_MODES as MODE } from './rigConstants.js';

// Each arm has three shoulder angles and an elbow angle. The second tuple
// gives the change between the settled pose and the peak of the action.
const POSES = {
    [MODE.JAVELIN_RELEASE]: [
        [[-0.37, 0.19, -0.1, -0.42], [-0.43, -0.06, -0.13, 0.05]],
        [[-0.37, -0.38, 0.24, -0.30], [-1.75, 0.72, -0.42, 0.20]],
    ],
    [MODE.CROSSBOW_RELEASE]: [
        [[-0.94, 0.27, -0.1, -0.31], [-0.10, 0, 0, 0.04]],
        [[-0.76, -0.27, 0.1, -0.56], [-0.15, 0, 0, -0.08]],
    ],
    [MODE.SHOULDER_LAUNCH]: [
        [[-1.12, 0.12, -0.07, -0.68], [-0.13, 0.06, 0, 0.14]],
        [[-0.63, -0.17, 0.22, -1.05], [-0.24, -0.05, 0.14, 0.11]],
    ],
    [MODE.SUPPORT_FIRE]: [
        [[-0.91, 0.22, -0.09, -0.45], [-0.10, 0.02, 0, -0.11]],
        [[-0.72, -0.28, 0.06, -0.63], [-0.17, 0, 0.03, -0.07]],
    ],
    [MODE.PRECISION_FIRE]: [
        [[-1.04, 0.26, -0.06, -0.37], [-0.07, 0, 0, 0.04]],
        [[-0.81, -0.30, 0.05, -0.74], [-0.13, 0, 0.04, -0.05]],
    ],
    [MODE.MUSKET_FIRE]: [
        [[-0.91, 0.29, -0.10, -0.27], [-0.29, 0, 0, -0.07]],
        [[-0.78, -0.31, 0.13, -0.59], [-0.32, -0.03, 0.09, -0.13]],
    ],
    [MODE.ENERGY_FIRE]: [
        [[-0.85, 0.26, -0.08, -0.42], [-0.03, 0.02, 0, 0]],
        [[-0.82, -0.26, 0.08, -0.60], [-0.05, 0.01, 0, 0.02]],
    ],
    [MODE.SHIELDED_FIRE]: [
        [[-0.34, 0.14, -0.19, -0.87], [-0.22, 0.17, -0.07, -0.14]],
        [[-0.75, -0.20, 0.06, -0.57], [-0.21, 0, 0.08, -0.09]],
    ],
    [MODE.CROSSBOW_SPAN]: [
        [[-0.46, 0.27, -0.07, -0.48], [0.30, 0.25, -0.12, -0.22]],
        [[-0.36, -0.11, 0.10, -0.43], [-0.54, -0.24, 0.14, -0.48]],
    ],
    [MODE.BOLT_CYCLE]: [
        [[-0.90, 0.24, -0.06, -0.43], [0.17, 0.04, 0, -0.04]],
        [[-0.71, -0.17, 0.11, -0.53], [-0.24, 0.48, 0.10, -0.42]],
    ],
    [MODE.RAMROD_LOAD]: [
        [[-0.28, 0.31, -0.14, -0.79], [-0.33, 0.15, 0, -0.19]],
        [[-0.42, -0.19, 0.17, -0.56], [-1.07, 0.46, 0.16, 0.39]],
    ],
};

function actionCurve(mode, act) {
    return mode >= MODE.CROSSBOW_SPAN ? Math.sin(act * Math.PI) : act * act;
}

export function applyInfantryWeaponShoulder(mode, left, act, elevation, pose) {
    const arms = POSES[mode];
    if (!arms) return;
    const [rest, stroke] = arms[left ? 0 : 1];
    const strength = actionCurve(mode, act);
    pose.rx = rest[0] + stroke[0] * strength - elevation * 0.36;
    pose.ry = rest[1] + stroke[1] * strength;
    pose.rz = rest[2] + stroke[2] * strength;
}

export function getInfantryWeaponElbow(mode, left, act, fallback) {
    const arms = POSES[mode];
    if (!arms) return fallback;
    const [rest, stroke] = arms[left ? 0 : 1];
    return rest[3] + stroke[3] * actionCurve(mode, act);
}

const glFloat = (value) => Number.isInteger(value) ? `${value}.0` : String(value);
const vec = (angles) => `vec4(${angles.map(glFloat).join(', ')})`;

// Generate the GPU joint routine from the same angles used for CPU picking.
export const INFANTRY_WEAPON_GLSL = /* glsl */ `
bool infantryWeaponAngles(float mode, bool left, float act, out vec4 angles) {
    if (mode < ${glFloat(MODE.JAVELIN_RELEASE)} || mode > ${glFloat(MODE.RAMROD_LOAD)}) return false;
    float strength = mode >= ${glFloat(MODE.CROSSBOW_SPAN)} ? sin(act * 3.14159265) : act * act;
    ${Object.entries(POSES).map(([mode, [[lRest, lStroke], [rRest, rStroke]]]) => `if (mode == ${mode}.0) {
        angles = left ? ${vec(lRest)} + ${vec(lStroke)} * strength : ${vec(rRest)} + ${vec(rStroke)} * strength;
        return true;
    }`).join(' else ')}
    return false;
}`;
