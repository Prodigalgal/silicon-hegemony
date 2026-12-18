import { Color, Euler, Matrix4, Vector3 } from 'three';
import { CARGO_EDGE_METRES, CARGO_HEIGHT_METRES } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { boxesOnBed, cartBoxSlot } from '@silicon-hegemony/core/game/battlefield/logistics/cartFreight.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { HELD_CRATE_EDGE } from '../../assets/people/cargoCrate.js';
import { planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';
import { roadContactPlane } from './roadSupport.js';

const matrix = new Matrix4(), pivot = new Vector3(), rotation = new Euler(), size = new Vector3();
const grain = new Color(0xfacc15), timber = new Color(0xd97706);
const half = metresToWorld(CARGO_HEIGHT_METRES / 2);
const scale = metresToWorld(CARGO_EDGE_METRES) / HELD_CRATE_EDGE;

export function writeCartBoxes(mesh, index, chassis, cartScale, c) {
    const count = boxesOnBed(c);
    for (let i = 0; i < count; i++) {
        const { x, z, floor } = cartBoxSlot(i, cartScale);
        matrix.makeTranslation(x / cartScale, (floor + half) / cartScale, z / cartScale)
            .scale(size.setScalar(scale / cartScale)).premultiply(chassis);
        mesh.setMatrixAt(index, matrix);
        mesh.setColorAt(index++, c.cargoKind === 'grain' ? grain : timber);
    }
    return index;
}

// Use the actual bed point throughout contact. Include the horizontal
// displacement of the crate centre on a banked chassis.
export function cartStackSupport({ vehicle: [x, y], slot, scale, accessYaw }, surface, ground) {
    const wx = planeXToWorldX(x), wz = planeYToWorldZ(y);
    const frame = roadContactPlane(surface, wx, wz, accessYaw, scale, 'cart', surface?.(x, y) ?? ground);
    const { pitch, roll } = frame;
    pivot.set(slot.x, slot.floor + half, slot.z).applyEuler(rotation.set(pitch, accessYaw, roll, 'YXZ'));
    return { x: wx + pivot.x, z: wz + pivot.z, pitch, roll,
        floor: frame.y + pivot.y - half / (Math.cos(pitch) * Math.cos(roll)) };
}
