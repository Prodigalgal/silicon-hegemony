import { Euler, Matrix4, Vector3 } from 'three';
import { WORLD_UNITS_PER_METRE as m } from '@silicon-hegemony/core/game/physicalScale.js';
import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { driverTime, driverPose, driverSole, driverGrips } from '../../assets/animation/cartBoarding.js';
import { planeXToWorldX, planeYToWorldZ, LAND_SEAM_BASE_Y } from '../webglSandtableLayout.js';
import { cartPhase, roadMotionAmount } from '../convoys/draftCartRig.js';
import { roadContactPlane } from '../convoys/roadSupport.js';
import { lerpAngle } from './voxelUnitMatrices.js';
import { positionRider } from './openSeatPose.js';

const plane = new Matrix4(), turn = new Euler(), size = new Vector3(m, m, m);
const interpolate = (p, q, f) => Number.isFinite(p) ? p + (q - p) * f : q;

export function writeCartDrivers(layer, sim, alpha, surface, bounds) {
    let count = 0;
    for (const c of sim.convoys ?? []) {
        const crew = c.crewKey && sim.equipmentCrews?.get(c.crewKey);
        if (!crew?.cartScale || c.vehicleLossRecorded || c.id !== crew.transportId) continue;
        const member = crew.members[0];
        if (!member || (member.phase !== 'seated' && member.phase !== 'mounting')) continue;
        const i = member.index;
        if (sim.equipmentCrewByUnit.get(i) !== member || !sim.alive[i] || sim.unitUid[i] !== member.uid
            || sim.factionIdx[i] !== crew.factionIdx || (member.phase === 'seated' && sim.embarkedFerryId[i] !== crew.cabinId)) continue;
        const px = interpolate(c.prevX, c.x, alpha), py = interpolate(c.prevY, c.y, alpha);
        if (bounds && (px < bounds.minPx || px > bounds.maxPx || py < bounds.minPy || py > bounds.maxPy)) continue;
        const x = planeXToWorldX(px), z = planeYToWorldZ(py);
        const yaw = Number.isFinite(c.prevYaw) ? lerpAngle(c.prevYaw, c.yaw, alpha) : c.yaw || 0;
        const frame = roadContactPlane(surface, x, z, yaw, crew.cartScale, 'cart', surface?.(px, py) ?? LAND_SEAM_BASE_Y);
        plane.makeRotationFromEuler(turn.set(frame.pitch, yaw, frame.roll, 'YXZ')).scale(size).setPosition(x, frame.y, z);
        const era = sim.unitEra[i], role = sim.role[i];
        const bucket = layer.eraBuckets[era]?.[role] ?? layer.ensureUnitEraBucket(role, era);
        if (!bucket || bucket.cursor >= bucket.cfg.maxCount) continue;
        const slot = bucket.cursor++;
        const hip = ((bucket.legs?.[0].hip[1] ?? 0.5) * bucket.heightScale + bucket.groundOffset) / m;
        const body = driverPose(crew.cartScale / m, crew.entrySide ?? -1, driverTime(member, alpha),
            (member.startYaw ?? yaw) - yaw, hip, cartPhase(c, alpha), member.phase === 'seated' ? roadMotionAmount(c) : 0);
        positionRider(layer, sim, bucket, slot, body, member, body, surface, plane, driverSole, driverGrips);
        const colors = role === R.CIVILIAN ? layer._civRgb : role === R.WORKER ? layer._wrkRgb : layer._facRgb;
        const offset = 3 * (crew.factionIdx < layer._paletteFCount ? crew.factionIdx : 0);
        bucket.hullMesh.instanceColor.array.set(colors.subarray(offset, offset + 3), slot * 3);
        bucket.liveCount = bucket.cursor;
        bucket.unitIndices[slot] = i;
        bucket.unitUids[slot] = member.uid;
        count++;
    }
    return count;
}
