import { Euler, Vector3 } from 'three';
import { cabClimbPose, cabHandle, easeCab } from '@silicon-hegemony/core/game/battlefield/logistics/truckCab.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { planeXToWorldX, planeYToWorldZ, worldToPlane } from '../webglSandtableLayout.js';
import { roadContactPlane } from '../convoys/roadSupport.js';
import { equipmentAccessPose } from './unitMechanicalPose.js';
import { cabSole } from '../../assets/animation/cabSteps.js';

const pose = new Euler(), origin = new Vector3(), foot = new Vector3();
const feet = [new Vector3(), new Vector3()];

export function cabDriverContact(handle, crew, member, alpha, progress, surface, ground) {
    if (!crew?.cabScale || (member.phase !== 'opening' && member.phase !== 'mounting')) return null;
    const { anchor: { x, y, yaw }, cabScale } = crew;
    const wx = planeXToWorldX(x), wz = planeYToWorldZ(y);
    const frame = roadContactPlane(surface, wx, wz, yaw, cabScale, 'tailgate', surface?.(x, y) ?? ground);
    pose.set(frame.pitch, yaw, frame.roll, 'YXZ');
    origin.set(wx, frame.y, wz);
    const open = equipmentAccessPose(crew, alpha);
    handle.fromArray(cabHandle(open)).multiplyScalar(cabScale).applyEuler(pose).add(origin);
    const reach = easeCab(open * 9 + 0.2) * (1 - easeCab(progress / 0.24));
    if (member.phase === 'opening') return { reach, height: ground, lean: 0, tuck: 0 };
    const p = cabClimbPose(progress);
    foot.set(p.x, p.y, p.z).multiplyScalar(cabScale).applyEuler(pose).add(origin);
    for (const [side, sole] of feet.entries()) {
        cabSole(sole, progress, side).multiplyScalar(cabScale).applyEuler(pose).add(origin);
        const outside = 1 - easeCab((progress - (side ? 0.37 : 0.22)) / 0.18);
        if (outside > 0 && surface) {
            const terrain = surface(...worldToPlane(sole.x, sole.z));
            const plane = origin.y + (sole.x - wx) * (Math.cos(yaw) * Math.tan(frame.roll) - Math.sin(yaw) * Math.tan(frame.pitch))
                + (sole.z - wz) * (-Math.sin(yaw) * Math.tan(frame.roll) - Math.cos(yaw) * Math.tan(frame.pitch));
            if (Number.isFinite(terrain)) sole.y += (terrain - plane) * outside;
        }
    }
    const tuck = easeCab((progress - 0.46) / 0.32);
    // The driver lowers their head below the lintel and turns onto the seat.
    const lean = tuck * (0.42 - 0.36 * easeCab((progress - 0.81) / 0.19));
    const height = ground + (foot.y - ground) * easeCab((progress - 0.24) / 0.22);
    return { reach, height: height - tuck * Math.max(0, metresToWorld(1.76) - 0.15 * cabScale), lean, feet };
}
