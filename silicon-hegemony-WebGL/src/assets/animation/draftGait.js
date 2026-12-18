import { draftFooting } from './draftFooting.js';
import { DRAFT_HORSE as horse } from '../rig/draftHorse.js';
import { ROAD_WHEELS } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';

const TAU = Math.PI * 2;
const smooth = t => t * t * (3 - 2 * t);
const clamp = n => Math.min(1, Math.max(0, n));
export const CART_WHEEL_RADIUS = ROAD_WHEELS.cart.radius;
export const CYCLES_PER_REVOLUTION = 2;
export const DRAFT_STRIDE = CART_WHEEL_RADIUS * TAU / CYCLES_PER_REVOLUTION;

// Change in yaw per unit of horizontal path, measured over a single simulation
// step. This also works across ±π and in reverse. Teleports have no roll.
export function draftCurvature(convoy) {
    const yaw = convoy.yaw ?? 0;
    const roll = convoy.wheelAngle ?? 0;
    const delta = roll - (convoy.prevWheelAngle ?? roll);
    const arc = Math.atan2(Math.sin(delta), Math.cos(delta)) * CART_WHEEL_RADIUS;
    if (Math.abs(arc) < 1e-6) return 0;
    const turn = yaw - (convoy.prevYaw ?? yaw);
    return Math.max(-0.75, Math.min(0.75, Math.atan2(Math.sin(turn), Math.cos(turn)) / arc));
}

// The wheel is a distance encoder. Reverse travel retraces the stance. A
// smooth swing returns the hoof without sliding it during the support interval.
export function solveDraftLeg(out, turns, index, phase, speed, front, left, plane, curvature, soles) {
    const turnSlot = index * 4 + (front ? 0 : 2);
    const trot = smooth(clamp((speed - 0.34) / 0.45));
    const offset = (left ? 0 : 0.5) + (front ? 0 : 0.25 + 0.25 * trot);
    const fraction = phase / TAU + offset;
    const t = fraction - Math.floor(fraction);
    const stance = 0.595 - 0.10 * trot;
    const swing = clamp((t - stance) / (1 - stance));
    const blend = smooth(clamp(speed / 0.15));
    const distance = (stance * 0.5 - t + smooth(swing)) * DRAFT_STRIDE * blend;
    const swingHeight = Math.sin(Math.PI * swing) ** 2 * (0.054 + 0.038 * trot) * blend;
    const { upper, lower } = horse;
    const target = draftFooting(distance, curvature, plane, front, left);
    const { lateral, reach } = target;
    const lift = swingHeight + target.lift;
    soles.array[turnSlot] = target.pitch;
    soles.array[turnSlot + 1] = target.roll;
    if (speed <= 0 && Math.abs(lift) + Math.abs(lateral) + Math.abs(reach) < 1e-7) {
        out.setXYZW(index, 0, 0, 0, 0);
        turns.array[turnSlot] = turns.array[turnSlot + 1] = 0;
        return;
    }
    const slide = 0.34 * reach;
    const forward = reach - slide;
    const extension = upper + lower - 0.002 * blend;
    const down = Math.min(upper + lower - lift, Math.sqrt(Math.max(0, extension ** 2 - forward ** 2 - lateral ** 2)));
    const length = Math.hypot(down, lateral);
    const cos = (length ** 2 + forward ** 2 - upper ** 2 - lower ** 2) / (2 * upper * lower);
    const flex = (front ? 1 : -1) * Math.acos(Math.max(-1, Math.min(1, cos)));
    const pitch = Math.atan2(-forward, length) - Math.atan2(lower * Math.sin(flex), upper + lower * Math.cos(flex));
    out.setXYZW(index, pitch, flex, down + lift - upper - lower, slide);
    turns.array[turnSlot] = Math.atan2(lateral, down);
    turns.array[turnSlot + 1] = target.yaw;
}
