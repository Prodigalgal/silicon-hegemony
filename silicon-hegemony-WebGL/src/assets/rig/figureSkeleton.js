import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { LIMB_IDS as L } from './rigConstants.js';
import { LEG_JOINT } from './bipedAnatomy.js';

export const FIGURE_RIG_VERSION = 1;

const limits = {
    ankle: [0.055, 0.13], knee: [0.35, 0.49], hip: [0.73, 0.85], neck: [1.39, 1.49],
    shoulders: [0.36, 0.54], stance: [0.15, 0.25], shoulder: [1.27, 1.401], elbow: [0.98, 1.145], grip: [0.68, 0.883],
};

export function validateFigureRig(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('Expected figure skeleton settings');
    for (const [key, n] of Object.entries(options)) {
        const bounds = Object.hasOwn(limits, key) && limits[key];
        if (!bounds || !Number.isFinite(n) || n < bounds[0] || n > bounds[1]) {
            throw new RangeError(`Invalid figure skeleton measurement "${key}"`);
        }
    }
    const { neck = 1.432, shoulder = 1.343, elbow = 1.06, grip = 0.762 } = options;
    if (neck - shoulder < 0.035 || shoulder - elbow < 0.20 || elbow - grip < 0.20) {
        throw new RangeError('Figure skeleton joints overlap');
    }
}

function armLimb(role, era, left) {
    if (role === R.ZOMBIE) return left ? L.ZOMBIE_ARM_L : L.ZOMBIE_ARM_R;
    if (left && (role === R.VANGUARD || (role === R.RIFLEMAN && era < 2))) return L.SHIELD_ARM;
    if (!left && role === R.ARCHER && era < 2) return L.BOW_DRAW_ARM;
    return left ? L.LEFT_ARM : L.RIGHT_ARM;
}

// Rest transforms in metres. The parent names also drive attachment validation and retargeting.
export function createFigureSkeleton(model, patch = {}) {
    validateFigureRig(patch);
    const sizes = Object.freeze({ ankle: 0.088, knee: 0.426, hip: 0.79, neck: 1.432,
        shoulders: model.shoulders, stance: model.stance, shoulder: 1.343, elbow: 1.06, grip: 0.762, ...patch });
    validateFigureRig(sizes);
    const { hip, knee, ankle, neck, shoulders, stance, shoulder, elbow, grip } = sizes;
    const bones = Object.create(null);
    const add = (name, parent, limb, anchor, extra = {}) => {
        if (parent && !bones[parent]) throw new RangeError(`Unbound parent for ${name}`);
        bones[name] = { parent, limb, anchor, ...extra };
    };
    add('body', null, L.RIGID, [0, hip, 0]);
    add('head', 'body', L.HEAD, [0, neck, 0]);
    add('banner', 'body', L.BANNER, [-0.18, 2.355, -0.193]);
    for (const side of [-1, 1]) {
        const prefix = side < 0 ? 'left' : 'right';
        const x = side * stance / 2, armX = side * shoulders / 2;
        const limb = side < 0 ? L.LEFT_LEG : L.RIGHT_LEG;
        const arm = armLimb(model.role, model.era, side < 0);
        const leg = [x, hip, 0], top = [armX, shoulder, 0.005];
        const kneePoint = [x, knee, 0], anklePoint = [x, ankle, 0], elbowPoint = [armX, elbow, 0.005];
        const upper = { amp: model.heavy ? 0.83 : 1 };
        add(prefix + 'Thigh', 'body', limb, leg);
        add(prefix + 'Shin', prefix + 'Thigh', limb, kneePoint, { pivot: leg, joint: [...kneePoint, LEG_JOINT.SHIN], kneeDrop: hip - knee });
        add(prefix + 'Foot', prefix + 'Shin', limb, anklePoint, { pivot: leg, joint: [...anklePoint, LEG_JOINT.BOOT], kneeDrop: hip - knee });
        add(prefix + 'Arm', 'body', arm, top, upper);
        add(prefix + 'Forearm', prefix + 'Arm', arm, elbowPoint, { ...upper, pivot: top, joint: [...elbowPoint, 1] });
        add(prefix + 'Hand', prefix + 'Forearm', arm, [armX, grip, 0.016], { ...upper, pivot: top, joint: [...elbowPoint, 3] });
    }
    add('shieldField', 'leftHand', L.ENERGY_SHIELD, bones.leftHand.anchor, { pivot: bones.leftHand.pivot, joint: bones.leftHand.joint, amp: bones.leftHand.amp });
    add('rotor', 'rightHand', L.ROTARY_BARREL, bones.rightHand.anchor, { pivot: bones.rightHand.pivot, joint: bones.rightHand.joint, amp: bones.rightHand.amp });
    return { version: FIGURE_RIG_VERSION, sizes, bones,
        rest: Object.keys(patch).length ? createFigureSkeleton(model) : undefined };
}
