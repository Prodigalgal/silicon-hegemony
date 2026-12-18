import { Matrix4 } from 'three';
import { driverTime } from '../../assets/animation/cartBoarding.js';
import { benchEase } from '@silicon-hegemony/core/game/battlefield/logistics/cartBench.js';
import { CART_WHEEL_RADIUS, CYCLES_PER_REVOLUTION, draftCurvature, solveDraftLeg } from '../../assets/animation/draftGait.js';
import { DRAFT_HORSE as horse } from '../../assets/rig/draftHorse.js';
import { ANIM_ACTION_MODES, attachAnimStateAttribute, createAnimStateAttribute, commitAnimStateRange } from '../units/voxelLimbRig.js';
import { lerpAngle } from '../units/voxelUnitMatrices.js';

const mount = new Matrix4().makeTranslation(0, horse.rootY, horse.rootZ);
const legRoot = new Matrix4();

export function bindDraftCart(layer, bundle, capacity) {
    const anim = layer._cartAnimAttr = createAnimStateAttribute(capacity);
    const wheels = layer._cartWheelAttr = createAnimStateAttribute(capacity);
    bundle.secondary.setAttribute('aDraftAccent', layer._draftAccent = createAnimStateAttribute(capacity));
    const legs = layer._draftLegs = Array.from({ length: 4 }, () => createAnimStateAttribute(capacity));
    const turns = layer._draftTurns = [createAnimStateAttribute(capacity), createAnimStateAttribute(capacity)];
    const soles = layer._draftSoles = [createAnimStateAttribute(capacity), createAnimStateAttribute(capacity)];
    bundle.horseLegsA.setAttribute('aDraftSole', soles[0]);
    bundle.horseLegsB.setAttribute('aDraftSole', soles[1]);
    bundle.horseLegsA.setAttribute('aDraftContact', turns[0]);
    bundle.horseLegsB.setAttribute('aDraftContact', turns[1]);
    attachAnimStateAttribute(bundle.primary, anim);
    attachAnimStateAttribute(bundle.secondary, anim, wheels);
    attachAnimStateAttribute(bundle.accent, anim, wheels);
    attachAnimStateAttribute(bundle.horseLegsA, anim, legs[0], legs[1]);
    attachAnimStateAttribute(bundle.horseLegsB, anim, legs[2], legs[3]);
}

export function cartPhase(convoy, alpha) {
    const angle = convoy.wheelAngle ?? 0;
    return lerpAngle(convoy.prevWheelAngle ?? angle, angle, alpha) * CYCLES_PER_REVOLUTION;
}

export function roadMotionAmount(c) {
    if (c.status === 'unloading' || c.status === 'loading' || c.status === 'boarding' || c.status === 'disembarking') return 0;
    return Number.isFinite(c.moveSpeedRatio) ? Math.max(0, Math.min(1, c.moveSpeedRatio)) : 1;
}

export function writeDraftCart(layer, index, chassis, scale, convoy, speed, alpha, plane, waitingForDriver, crew, detail, animation) {
    legRoot.multiplyMatrices(chassis, mount);
    layer.cartHorseLegsAMesh.setMatrixAt(index, legRoot);
    layer.cartHorseLegsBMesh.setMatrixAt(index, legRoot);
    const angle = convoy.wheelAngle ?? 0;
    const center = lerpAngle(convoy.prevWheelAngle ?? angle, angle, alpha);
    const phase = center * CYCLES_PER_REVOLUTION;
    const curvature = draftCurvature(convoy);
    const turns = layer._draftTurns;
    const legs = layer._draftLegs;
    const driver = crew?.cartScale ? 2 + benchEase(driverTime(crew.members[0], alpha), 0.90, 1) : waitingForDriver ? 1 : 0;
    layer._cartAnimAttr.setXYZW(index, phase, speed, driver, ANIM_ACTION_MODES.DRAW_CART);
    const gaze = animation?.gaze ?? 1, gesture = animation?.gesture ?? 1;
    if (detail) layer._draftAccent.setXYZW(index, gaze ? detail[0]*gaze : 0, gaze ? detail[1]*gaze : 0,
        gaze ? detail[2]*gaze : 0, gesture ? detail[3]*gesture : 0);
    else layer._draftAccent.setXYZW(index, 0, 0, 0, 0);
    const soles = layer._draftSoles;
    solveDraftLeg(legs[0], turns[0], index, phase, speed, true, true, plane, curvature, soles[0]);
    solveDraftLeg(legs[1], turns[0], index, phase, speed, false, false, plane, curvature, soles[0]);
    solveDraftLeg(legs[2], turns[1], index, phase, speed, true, false, plane, curvature, soles[1]);
    solveDraftLeg(legs[3], turns[1], index, phase, speed, false, true, plane, curvature, soles[1]);

    const wheels = layer._cartWheelAttr.array;
    const offset = index * 4;
    for (let side = 0; side < 2; side++) {
        const next = convoy.axleAngles?.[side] ?? angle;
        wheels[offset + side] = lerpAngle(convoy.prevAxleAngles?.[side] ?? convoy.prevWheelAngle ?? next, next, alpha) - center;
    }
    wheels[offset + 2] = center * CART_WHEEL_RADIUS * scale;
    const ramp = convoy.passengerTransfer?.ramp;
    const end = ramp?.deployment ?? convoy.gateProgress ?? 0;
    const previous = ramp?.prevDeployment ?? convoy.prevGateProgress ?? end;
    wheels[offset + 3] = previous + (end - previous) * alpha;
}

export function commitDraftCart(layer, count) {
    commitAnimStateRange(layer._cartAnimAttr, count);
    commitAnimStateRange(layer._cartWheelAttr, count);
    commitAnimStateRange(layer._draftAccent, count);
    for (const leg of layer._draftLegs) commitAnimStateRange(leg, count);
    for (const turn of layer._draftTurns) commitAnimStateRange(turn, count);
    for (const sole of layer._draftSoles) commitAnimStateRange(sole, count);
}
