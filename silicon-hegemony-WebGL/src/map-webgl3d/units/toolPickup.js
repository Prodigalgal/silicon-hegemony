import { MathUtils, Vector3 } from 'three';
import { stageTool } from '../../assets/animation/workContact.js';
import { samplePoseTrack } from '../../assets/animation/poseTracks.js';
import { sampleHandPositions } from './unitCarriedCargo.js';

const left = new Vector3(), right = new Vector3();

export function toolPickupPose(work, clips) {
    const setup = work.setup;
    const progress = setup.progress;
    const start = samplePoseTrack(clips[work.stage], 0);
    const grip = MathUtils.smoothstep(progress, 0.04, 0.47);
    const raised = MathUtils.smoothstep(progress, 0.47, 1);
    const reach = (grip - raised) * (work.stage === 'frame' ? 0.16 : 0.065);
    return { type: stageTool[work.stage], face: setup.face, amount: start.amount, grip, raised,
        pitch: start.pitch * grip + reach, sink: start.sink * grip + reach, roll: start.roll * grip };
}

// Sample the free arms after grounding the feet, before either hand has IK.
export function blendToolReach(pose, bucket, slot, clock) {
    if (!pose || pose.grip === 0 || pose.grip === 1) return pose;
    if (!sampleHandPositions(bucket, slot, clock, left, right)) return { ...pose, grip: 0 };
    pose.left = left;
    pose.right = right;
    return pose;
}
