import { Matrix4, Vector3 } from 'three';
import { evaluateVoxelLimbTransform, LIMB_IDS as L } from '../../assets/rigAssetCatalog.js';
import { boneRow, FIRST_REIN, REIN_LINKS, writeMountBone } from '../../assets/rig/mountedRig.js';

const start = new Vector3(), end = new Vector3(), a = new Vector3(), b = new Vector3();
const x = new Vector3(), y = new Vector3(), z = new Vector3(), mid = new Vector3(), up = new Vector3(0, 1, 0);
const pose = new Matrix4(), offset = new Matrix4().makeTranslation(0, -0.45, 0);

export function writeMountedReins(bucket, slot, time, grips) {
    const { mount } = bucket;
    const { hand, head, straps } = mount.rig.reins;
    const anim = bucket.animStateAttr.array.subarray(slot * 4, slot * 4 + 4);
    const rig = bucket.rigStateAttr.array.subarray(slot * 4, slot * 4 + 4);
    const row = boneRow(mount, slot);
    if (hand) start.fromArray(evaluateVoxelLimbTransform(hand.point, hand.pivot, hand.meta, anim, time,
        { joint: hand.joint, rig, mount: row }));
    for (let side = 0; side < 2; side++) {
        if (grips) start.copy(grips[side]);
        end.fromArray(evaluateVoxelLimbTransform(straps[side], head.pivot,
            [L.HORSE_HEAD, head.amp ?? 1, head.phaseOff ?? 0, 0], anim, time, { mount: row }));
        const slack = Math.max(0.018, 0.13 - start.distanceTo(end) * 0.15);
        a.copy(start);
        for (let n = 1; n <= REIN_LINKS; n++) {
            const t = n / REIN_LINKS;
            const arc = 4 * t * (1 - t);
            b.lerpVectors(start, end, t);
            // Pass the far rein over the withers before falling to the cheek.
            if (bucket.rigProfileId === 'chariot_team') {
                // The driver's hand starts behind the front board. Keep the
                // long lines outside the horse's back and above the shafts.
                b.x += arc * (side ? 0.222 : -0.096);
                b.y += arc * (0.072 * (1 - t) - slack);
            } else {
                b.x += arc * (side ? 0.184 : -0.05);
                b.y += arc * (side ? 0.092 * (1 - t) : -slack);
            }
            z.subVectors(b, a);
            x.crossVectors(up, z).normalize();
            y.crossVectors(z, x).normalize();
            mid.lerpVectors(a, b, 0.5);
            pose.makeBasis(x, y, z.multiplyScalar(10)).setPosition(mid).multiply(offset);
            writeMountBone(mount, slot, FIRST_REIN + side * REIN_LINKS + n - 1, pose);
            a.copy(b);
        }
    }
}
