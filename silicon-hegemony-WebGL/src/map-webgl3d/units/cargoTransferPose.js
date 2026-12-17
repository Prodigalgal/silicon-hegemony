import { Euler, MathUtils, Matrix4, Vector3 } from 'three';
import { CARGO_EDGE_METRES, CARGO_HEIGHT_METRES, cargoContactProgress } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { ROAD_LOADING } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { METRES_PER_WORLD_UNIT, metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { RECEIVING_CRATE_OFFSET, RECEIVING_CRATE_TRAVEL } from '@silicon-hegemony/core/game/sovereignty/receivingBays.js';
import { sampleCargoAction } from '../../assets/animation/cargoContact.js';
import { HELD_CRATE_EDGE, CARGO_GRIPS, LID_HINGE, LID_ANGLE, LID_GRIPS } from '../../assets/people/cargoCrate.js';
import { DROP_REACH_M } from '@silicon-hegemony/core/game/battlefield/society/constructionDelivery.js';
import { worldToPlane, planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';
import { roadLoadingSurface } from '../convoys/roadSupport.js';
import { cartStackSupport } from '../convoys/cartFreight.js';
import { reachHands } from './handInteractions.js';
import { sampleHandPositions } from './unitCarriedCargo.js';
import { lerpAngle, writeYXZMatrixSC } from './voxelUnitMatrices.js';

const crateScale = metresToWorld(CARGO_EDGE_METRES) / HELD_CRATE_EDGE;
const halfHeight = metresToWorld(CARGO_HEIGHT_METRES / 2);
const carryHeight = metresToWorld(1.003);
const mix = (a, b, k) => a + (b - a) * k;
const matrix = new Matrix4(), left = new Vector3(), right = new Vector3(), target = new Vector3();

function restingBase(surface, x, z, sin, cos, ground) {
    if (!surface) return { x, z, pitch: 0, roll: 0, floor: ground };
    const r = metresToWorld(CARGO_EDGE_METRES / 2);
    const corner = (i, j) => {
        const y = surface(...worldToPlane(x + (i * cos + j * sin) * r, z + (j * cos - i * sin) * r));
        return Number.isFinite(y) ? y : ground;
    };
    const lf = corner(-1, 1), rf = corner(1, 1), lb = corner(-1, -1), rb = corner(1, -1);
    const rise = (lf + rf - lb - rb) / 4;
    const cross = (rf + rb - lf - lb) / 4;
    const pitch = -Math.atan2(rise, r), roll = Math.atan2(cross * Math.cos(pitch), r);
    // On a saddle, raise the fitted plane to the higher diagonal so the base stays above ground.
    const floor = Math.max(lf + rb, rf + lb) / 2;
    return { x, z, pitch, roll, floor };
}

function supportPose(points, station, surface, ground) {
    const sin = Math.sin(station.yaw), cos = Math.cos(station.yaw);
    const forward = metresToWorld(DROP_REACH_M);
    const x = planeXToWorldX(station.point[0]) + sin * forward;
    const z = planeYToWorldZ(station.point[1]) + cos * forward;
    if (!points.vehicle || station.support === 'ground') return restingBase(surface, x, z, sin, cos, ground);
    if (points.slot) return cartStackSupport(points, surface, ground);
    const dx = x - planeXToWorldX(points.vehicle[0]), dz = z - planeYToWorldZ(points.vehicle[1]);
    const shelf = roadLoadingSurface(points, surface, ground, dx * cos - dz * sin);
    const inset = metresToWorld(0.085);
    const adjust = shelf.z + inset - dx * sin - dz * cos;
    return { x: x + adjust * sin, z: z + adjust * cos, pitch: shelf.pitch, roll: shelf.roll,
        floor: shelf.y - inset * Math.tan(shelf.pitch) };
}

function receivingSupport({ bay, intake }, surface, ground) {
    const [px, py] = bay.threshold;
    const base = surface?.siteGrades?.get(bay.siteId) ?? surface?.(px, py);
    const offset = RECEIVING_CRATE_OFFSET - RECEIVING_CRATE_TRAVEL * intake;
    return { x: planeXToWorldX(px) + Math.sin(bay.yaw) * offset,
        z: planeYToWorldZ(py) + Math.cos(bay.yaw) * offset,
        floor: (Number.isFinite(base) ? base : ground) + bay.floorY, pitch: 0, roll: 0 };
}

const cartOrientation = new Euler(), stroke = new Vector3();
function moveCartCrate(action, rest, points, t) {
    // Lift normal to the bed, then draw directly aft. Keep the load parallel
    // with the other boxes until the front edge has cleared the stack.
    const lift = MathUtils.smoothstep(t, 0.38, 0.52);
    const draw = MathUtils.smoothstep(t, 0.48, 0.76);
    const settle = MathUtils.smoothstep(t, 0.71, 0.98);
    const lip = Math.max(0, ROAD_LOADING.cart.topY * points.scale - points.slot.floor);
    stroke.set(0, lift * (lip + metresToWorld(0.045)), -draw * metresToWorld(CARGO_EDGE_METRES + 0.05))
        .applyEuler(cartOrientation.set(rest.pitch, points.accessYaw, rest.roll, 'YXZ'));
    rest.x += stroke.x;
    rest.floor += stroke.y;
    rest.z += stroke.z;
    action.forward = action.height = action.level = settle;
    action.extraLift = 0;
    // A downhill bed requires a longer reach. Uphill, shift onto the
    // heels while the upper boxes pass close to the worker's face.
    const reach = action.grip * (1 - draw) * MathUtils.clamp(0.12 + rest.pitch, -0.06, 0.3);
    const lean = draw * (1 - settle) * MathUtils.clamp(rest.pitch, -0.18, 0.055);
    action.balance += reach * 0.5 + lean * 0.7;
    action.pitch += reach + lean;
}

export function prepareCargoPose(handling, clips, alpha, ground, surface) {
    const station = handling.phase === 'place' ? handling.transfer.drop : handling.transfer.pickup;
    const t = cargoContactProgress(handling, alpha);
    const { receiving } = handling;
    const rest = receiving ? receivingSupport(receiving, surface, ground)
        : t === 1 ? null : supportPose(handling.points, station, surface, ground);
    const action = sampleCargoAction(clips, handling.phase, t, rest ? (rest.floor - ground) * METRES_PER_WORLD_UNIT : 0);
    if (rest && !receiving && handling.points.slot && station.support === 'cart') {
        moveCartCrate(action, rest, handling.points, t);
    }
    if (receiving) {
        // Clear a high tray before it extends under the held crate. The placement
        // stroke absorbs this lift so the base comes to rest exactly on the tray.
        const lift = Math.max(0, rest.floor + halfHeight + metresToWorld(0.045) - ground - carryHeight);
        action.extraLift += lift * METRES_PER_WORLD_UNIT * receiving.open * action.height;
        // The extended tray is closer to the chest than a truck bed. Reach with
        // the arms and counterbalance a squat instead of leaning through its edge.
        action.balance = receiving.shift * METRES_PER_WORLD_UNIT - action.sink * 0.38;
        action.pitch = Math.min(action.pitch, 0.10 + action.sink * 1.35);
        action.forward = Math.min(action.forward, MathUtils.smoothstep(t, 0.50, 0.88));
    }
    return { ...action, rest, receiving, unpack: handling.unpack, yaw: station.yaw, kind: handling.transfer.kind, progress: t };
}

export function groundedBoxMatrix(box, surface, out) {
    const sin = Math.sin(box.yaw), cos = Math.cos(box.yaw);
    const rest = restingBase(surface, planeXToWorldX(box.x), planeYToWorldZ(box.y), sin, cos, 0);
    const y = rest.floor + halfHeight / (Math.cos(rest.pitch) * Math.cos(rest.roll));
    writeYXZMatrixSC(out.elements, 0, rest.x, y, rest.z, sin, cos, rest.pitch, rest.roll, crateScale, crateScale, crateScale);
}

// Local coordinates are shared by the lid mesh and both wrist targets.
export function hingeTransform(out, open) {
    const [, y, z] = LID_HINGE;
    const angle = open * LID_ANGLE, sin = Math.sin(angle), cos = Math.cos(angle);
    out.makeRotationX(angle).setPosition(0, y - y * cos + z * sin, z - y * sin - z * cos);
    return out;
}

const hinge = new Matrix4();
function reachLid(side, unpack) {
    const slide = MathUtils.smoothstep(unpack.unpack, 0, 0.32);
    target.fromArray(LID_GRIPS[side]).applyMatrix4(hingeTransform(hinge, unpack.open));
    if (slide === 1) return;
    // Clear the top rail before coming in from the side handle.
    const [x, y, z] = CARGO_GRIPS[side];
    const over = MathUtils.smoothstep(slide, 0.53, 1);
    target.set(mix(x, target.x, over) + (side ? 1 : -1) * 0.019 * Math.sin(Math.PI * slide),
        mix(y, target.y, MathUtils.smoothstep(slide, 0, 0.53)) + 0.026 * Math.sin(Math.PI * slide),
        mix(z, target.z, slide));
}

export function writeTransferCrate(system, bucket, slot, clock, out, off, pose, x, ground, z, yaw, bob) {
    const { rest, forward, height, level, grip } = pose;
    const heading = rest ? lerpAngle(pose.yaw, yaw, forward) : yaw;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const pitch = rest ? rest.pitch * (1 - level) : 0;
    const roll = rest ? rest.roll * (1 - level) : 0;
    const distance = pose.receiving ? metresToWorld(0.335 + pose.receiving.open * 0.046) + pose.receiving.shift
        : metresToWorld(0.335 + 0.081 * Math.min(1, Math.max(0, ((rest?.floor ?? ground) - ground)
            * METRES_PER_WORLD_UNIT - 0.27)) * (1 - height));
    const cx = mix(rest?.x ?? x, x + distance * sin, forward);
    const cz = mix(rest?.z ?? z, z + distance * cos, forward);
    const cy = mix((rest?.floor ?? ground) + halfHeight / (Math.cos(pitch) * Math.cos(roll)), ground + carryHeight + bob, height)
        + metresToWorld(pose.extraLift);
    writeYXZMatrixSC(out, off, cx, cy, cz, sin, cos, pitch, roll, crateScale, crateScale, crateScale);
    const aboveTray = pose.receiving && grip < 1 ? MathUtils.smoothstep(pose.receiving.extension, 0, 0.91) : 0;
    if ((!grip && !aboveTray) || !bucket.hands) return;
    matrix.fromArray(out, off);
    if (grip < 1 && !sampleHandPositions(bucket, slot, clock, left, right)) return;
    for (let side = 0; side < 2; side++) {
        const hand = side ? right : left;
        if (pose.unpack?.unpack > 0) reachLid(side, pose.unpack);
        else target.fromArray(CARGO_GRIPS[side]);
        target.applyMatrix4(matrix);
        if (grip === 1) hand.copy(target);
        else if (aboveTray) {
            // Let go outwards, then withdraw above the lip before lowering the wrists.
            hand.y += Math.max(0, rest.floor + metresToWorld(0.1) - hand.y) * aboveTray;
            hand.lerp(target, grip);
            const arc = 4 * grip * (1 - grip);
            const spread = metresToWorld(side ? 0.08 : -0.08) * arc;
            hand.x += cos * spread;
            hand.z -= sin * spread;
            hand.y += metresToWorld(0.09) * arc;
        } else hand.lerp(target, grip);
    }
    reachHands(system, bucket, slot, left, right);
}
