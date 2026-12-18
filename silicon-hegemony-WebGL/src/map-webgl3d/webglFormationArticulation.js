import { Euler, Matrix4 } from 'three';
import { TACTICAL_UNIT_ASSET_IDS as ASSET } from '../assets/artAssetContracts.js';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';
import { VEHICLE_PART_SLOTS } from '../assets/rig/vehiclePartSlots.js';
import { angleDiff } from './units/voxelUnitMatrices.js';
import { writeVehiclePartMotion } from './units/vehiclePartMotion.js';
import { SHIP_MOTION_PROFILES } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';

import { formationMotion } from '../assets/animation/formationMotion.js';
export { getFormationNavalPoseProfile, getFormationAircraftPoseProfile } from '../assets/animation/formationMotion.js';

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const rotorRoot = new Matrix4(), tilt = new Matrix4(), pivotOffset = new Matrix4(), diskEuler = new Euler();

function mainDiskRoot(root, mesh, detail) {
    const part = mesh?.userData.vehiclePart ?? mesh?.geometry.userData.vehiclePart;
    if (!detail || (!detail.diskPitch && !detail.diskRoll) || part?.channel !== 'rotor'
        || part.axis !== 'y' || part.slide || part.parent || part.amount === 0 || !part.pivot) return root;
    const [x,y,z] = part.pivot;
    // Use the live rig pivot, then let the existing leaf perform *exactly* its old spin.
    // This local parent transform is not a speed, phase or spin multiplier.
    diskEuler.set(detail.diskPitch,0,detail.diskRoll);
    return rotorRoot.copy(root).multiply(pivotOffset.makeTranslation(x,y,z))
        .multiply(tilt.makeRotationFromEuler(diskEuler)).multiply(pivotOffset.makeTranslation(-x,-y,-z));
}

export function writeFormationArticulation(bucket, item, root, pose, index, { access, targetYaw, dt }) {
    if (!bucket.hasParts) return;
    const progress = clamp01(Number(item.mission?.progress) || 0);
    const operating = item.mission?.status === 'running';
    const preparing = item.mission?.status === 'preparing';
    const active = operating || preparing;
    const motion = bucket.motion ?? formationMotion(bucket.assetId);
    const air = motion?.gearHeight != null ? motion : null;
    const naval = motion?.swellSpeed != null ? motion : null;
    const elevatorGain = air?.elevator ?? 0.68, aileronGain = air?.aileron ?? 0.80;
    const ship = SHIP_MOTION_PROFILES[item.formation?.type];
    const abovePad = (pose.heightAbovePad ?? 0) * METRES_PER_WORLD_UNIT;
    const flight = clamp01(abovePad / Math.max(1, air?.gearHeight ?? 12));
    const rotorTarget = active && access < 0.02 ? ((operating ? air?.rotorCruise : air?.rotorIdle) ?? 0) : 0;
    pose.rotorRate = pose.flightRotorSpeed ?? ((pose.rotorRate ?? 0) + (rotorTarget - (pose.rotorRate ?? 0)) * (1 - Math.exp(-dt * 2.6)));
    pose.rotorAngle = ((pose.rotorAngle ?? 0) + dt * pose.rotorRate) % (Math.PI * 2);
    const turretTarget = active && targetYaw != null ? angleDiff(pose.yaw, targetYaw) : 0;
    pose.turretAngle = (pose.turretAngle ?? 0) + angleDiff(pose.turretAngle ?? 0, turretTarget) * (1 - Math.exp(-dt * (naval?.traverse ?? 4.2)));
    const strike = active && item.mission.type === 'STRATEGIC_STRIKE';
    const desiredRack = strike ? (preparing ? 0.22 + progress * 0.78 : 1) : 0;
    pose.rack = (pose.rack ?? 0) + (desiredRack - (pose.rack ?? 0)) * (1 - Math.exp(-dt * 3.4));
    const radius = naval?.rudder ?? 0.49;
    const rudderTarget = ship ? Math.atan2((pose.turnRate ?? 0) * ship.dimensions[2] * 0.26, Math.max(0.1, pose.navalSpeed ?? 0))
        : (pose.turnRate ?? 0) * 0.38;
    const limitedRudder = Math.max(-radius, Math.min(radius, rudderTarget));
    pose.rudder = (pose.rudder ?? 0) + (limitedRudder - (pose.rudder ?? 0)) * (1 - Math.exp(-dt * 4.6));
    const shaftPitch = 0.75 + (ship?.draft ?? 0) * 0.72;
    const yawTravel = (pose.propellerTurn ?? 0) * (ship?.dimensions[0] ?? 0) * 0.22;
    const sailed = pose.propellerTravel ?? 0;

    const channels = {
        access: access * (1 - flight),
        elevator: -(pose.airPitch ?? 0) * elevatorGain,
        aileron: (pose.bankRoll ?? 0) * aileronGain,
        gear: pose.flightGear ?? (air?.gearHeight ? flight : 0),
        foldWing: pose.wingFold ?? 0,
        arrestHook: pose.hook ?? 0,
        rotor: pose.rotorAngle,
        turret: pose.turretAngle,
        gunPitch: active ? -0.035 - Math.sin(progress * Math.PI) * 0.16 : 0,
        radar: pose.animPhase * (naval?.radar ?? 0.95),
        rack: pose.rack,
        deckLift: preparing && bucket.assetId === ASSET.CARRIER ? Math.sin(progress * Math.PI / 2) : access,
        dive: (pose.depth ?? 0) / Math.max(1, ship?.diveDepth ?? 0),
        divePlane: (pose.divePitch ?? 0) * 0.85,
        rudder: pose.rudder,
        portScrew: 2 * Math.PI * (sailed + yawTravel) / shaftPitch,
        starboardScrew: -2 * Math.PI * (sailed - yawTravel) / shaftPitch,
    };
    // Readable secondary movement only on a mounted channel from the real
    // asset. No channels for weapons, mission logic or targeting are changed.
    const large = bucket.assetId === ASSET.BOMBER && air && !pose.detailFlightContact ? pose.largeWingDetail : null;
    if (large || pose.detailPose) {
        const hasChannel=name=>VEHICLE_PART_SLOTS.some(slot=>{
            const mesh=bucket[slot],data=mesh?.geometry.userData;
            const part=mesh?.userData.vehiclePart??data?.vehiclePart;
            return part?.channel===name && (!data?.visibleChannel || channels[data.visibleChannel]);
        });
        if (large) {
            if (hasChannel('aileron')) channels.aileron += large.wing;
            if (hasChannel('elevator')) channels.elevator += large.tail;
        } else {
            const d=pose.detailPose;
            // The additive track uses the same live motion gains as the primary track. Normalizing
            // by the original default gain preserves the authored detail at the default setting.
            if (air && !pose.detailFlightContact && hasChannel('aileron'))
                channels.aileron += d.roll * .72 * aileronGain / .80;
            if (air && !pose.detailFlightContact && hasChannel('elevator'))
                channels.elevator -= (d.pitch * .62 + (d.trim ?? 0)) * elevatorGain / .68;
            if (naval && radius > 0 && hasChannel('rudder') && Math.abs(pose.turnRate ?? 0) > .01)
                channels.rudder = Math.max(-radius, Math.min(radius, channels.rudder + d.roll * .28 + (d.trim ?? 0)));
            if (ship && pose.depth>0 && hasChannel('divePlane')) channels.divePlane+=d.pitch*.35+(d.trim??0);
        }
    }
    if (bucket.assetId === ASSET.BOMBER && item.mission?.type === 'AIR_SORTIE' && operating) {
        const sinceTarget = pose.secondsFromStation;
        channels.bombBay = item.mission.metadata?.airRecall ? 0 : Number.isFinite(sinceTarget)
            ? clamp01(1 - Math.abs(sinceTarget) / 2.7) : clamp01(1 - Math.abs(progress - 0.5) * 12);
    }
    for (const slot of VEHICLE_PART_SLOTS) {
        const mesh = bucket[slot];
        const partRoot = bucket.assetId === ASSET.HELICOPTER && slot === 'articulated'
            ? mainDiskRoot(root, mesh, pose.rotorDetail) : root;
        writeVehiclePartMotion(mesh, index, partRoot, channels);
        if (!mesh?.userData.wheels) continue;
        const radius = mesh.geometry.userData.wheelRadius * (bucket.metric?.scale.y ?? 1);
        mesh.userData.wheels.setXY(index, (pose.wheelTravel ?? 0) / radius, pose.steer ?? 0);
    }
}
