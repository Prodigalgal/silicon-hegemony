import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from '@silicon-hegemony/core/game/eraCatalog.js';
import { getGroundDriveProfile, getGroundWheelbase, isTrackedGroundDrive } from '@silicon-hegemony/core/game/battlefield/simulation/groundVehicleMotion.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { SANDTABLE_DEPTH, SANDTABLE_WIDTH } from '../webglSandtableLayout.js';
import { angleDiff } from './voxelUnitMatrices.js';

export function battlefieldPoseAlpha(sim) {
    return Math.max(0, Math.min(1, (sim?.accumulatorSec ?? 0) / BATTLEFIELD_STEP_DT));
}

export function equipmentAccessPose(crew, alpha) {
    const now = crew?.accessOpen ?? 0;
    const previous = crew?.prevAccessOpen ?? now;
    return previous + (now - previous) * alpha;
}

export function residentialFloorHeight(visit, x, y, terrainY, anchor, stepped = false) {
    if (!visit || visit.phase === 'approach') return terrainY;
    const { entrance } = visit;
    const sin = Math.sin(entrance.yaw), cos = Math.cos(entrance.yaw);
    const thresholdX = entrance.threshold?.[0] ?? entrance.handle[0] - sin * metresToWorld(0.45) / SANDTABLE_WIDTH;
    const thresholdY = entrance.threshold?.[1] ?? entrance.handle[1] - cos * metresToWorld(0.45) / SANDTABLE_DEPTH;
    const dx = (x - thresholdX) * SANDTABLE_WIDTH, dz = (y - thresholdY) * SANDTABLE_DEPTH;
    const forward = sin * dx + cos * dz;
    const lateral = cos * dx - sin * dz;
    if (!anchor?.walkway) {
        if (forward > metresToWorld(0.55)) return terrainY;
        return (anchor?.wy ?? terrainY + entrance.floorY);
    }
    const { apron, steps, tread, end, halfWidth } = anchor.walkway;
    if (forward > end + tread || (forward >= 0 && Math.abs(lateral) > halfWidth)) return terrainY;
    if (forward <= apron) return anchor.wy;
    const progress = (forward - apron) / tread;
    const step = stepped ? Math.floor(progress) + 1 : progress;
    const high = Math.max(0, 1 - step / (steps + 1));
    return Math.max(terrainY, anchor.stairGround + (anchor.wy - anchor.stairGround) * high);
}

export function writeUnitMechanicalPose(layer, sim, bucket, i, slot, alpha, yaw, turretYaw, recoil, isVehicle, smoothing) {
    const p = bucket.rigStateAttr.array;
    const controls = bucket.rigControlsAttr.array;
    const off = slot * 4;
    const elevation = sim.aimElevation?.[i] ?? 0;
    const prevElevation = sim.prevAimElevation?.[i] ?? elevation;
    const aim = prevElevation + (elevation - prevElevation) * alpha;
    const yawDelta = angleDiff(yaw, turretYaw);
    p[off] = yawDelta;
    p[off + 1] = aim;
    p[off + 2] = p[off + 3] = 0;
    bucket.rigControlsAttr.setXYZW(slot, 0, 0, 0, 0);
    if (!isVehicle) {
        // Biped rig state X carries a forearm / upper arm length ratio, independent of facing direction.
        const sizes = bucket.hullMesh.geometry.userData.figureSkeleton?.sizes;
        p[off] = sizes ? (sizes.elbow - sizes.grip - 0.051) / (sizes.shoulder - sizes.elbow) : 0;
        return;
    }

    const localYaw = Math.atan2(Math.sin(yawDelta) / bucket.widthScale, Math.cos(yawDelta) / bucket.lengthScale);
    const forwardScale = Math.hypot(Math.sin(localYaw) * bucket.widthScale, Math.cos(localYaw) * bucket.lengthScale);
    p[off] = localYaw;
    p[off + 1] = Math.atan2(Math.sin(aim) * forwardScale, Math.cos(aim) * bucket.heightScale);

    const travel = sim.groundTravel?.[i] ?? 0;
    const previousTravel = sim.prevGroundTravel?.[i] ?? travel;
    const distance = travel - previousTravel;
    const turn = angleDiff(sim.prevYaw?.[i] ?? yaw, sim.yaw[i]);
    const role = bucket.cfg.role;
    const era = bucket.eraIndex;
    p[off + 2] = previousTravel + distance * alpha;
    p[off + 3] = equipmentAccessPose(sim.equipmentCrews?.get(i), alpha);
    controls[off + 1] = recoil;
    const turnTravel = sim.groundTurn?.[i] ?? 0;
    const previousTurn = sim.prevGroundTurn?.[i] ?? turnTravel;
    const accumulated = previousTurn + (turnTravel - previousTurn) * alpha;
    if (bucket.rigProfileId === 'chariot_team' || isTrackedGroundDrive(role, era)) {
        controls[off] = accumulated;
        return;
    }
    controls[off + 2] = accumulated;
    const spec = getEraRoleSpec(role, era);
    const drive = getGroundDriveProfile(role, era, spec);
    const wheelbase = metresToWorld(getGroundWheelbase(role, era, drive));
    const angle = Math.abs(distance) > 1e-5 ? Math.atan2(turn * wheelbase, Math.abs(distance)) * Math.sign(distance) : 0;
    const steer = Math.max(-drive.steerLimit, Math.min(drive.steerLimit, angle));
    layer._steerAngle[i] += (steer - layer._steerAngle[i]) * smoothing;
    controls[off] = Math.tan(layer._steerAngle[i]) / wheelbase;
}
