import { compilePoseTrack, samplePoseTrack } from './poseTracks.js';
import { ANIM_ACTION_MODES as MODE } from '../rig/rigConstants.js';

const loops = {
    foundation: [[0, 0.46, 0.34, 0.1, 0.01], [0.38, 0.03, 0.17, 0.046, -0.04], [0.49, 0, 0.15, 0.04, -0.04],
        [0.71, 1, 0.50, 0.172, 0.051], [0.81, 1, 0.50, 0.172, 0.051], [1, 0.46, 0.34, 0.1, 0.01]],
    frame: [[0, 0, 0.26, 0.148, 0.03], [0.2, 0.15, 0.19, 0.129, 0.014], [0.57, 0.5, -0.055, 0.011, -0.025],
        [0.71, 0.5, -0.055, 0.011, -0.025], [1, 0, 0.26, 0.148, 0.03]],
    enclosure: [[0, 0, 0.115, 0.033, 0.02], [0.2, 0.12, 0.137, 0.041, 0.01],
        [0.33, 0.5, 0.195, 0.045, -0.036], [0.365, 0.5, 0.201, 0.046, -0.038],
        [0.48, 0.32, 0.154, 0.041, -0.012], [0.61, 0.5, 0.205, 0.047, -0.041],
        [0.64, 0.5, 0.207, 0.047, -0.041], [1, 0, 0.115, 0.033, 0.02]],
    finishing: [[0, 0.08, 0.12, 0.018, -0.04], [0.51, 0.45, 0.16, 0.047, 0.064], [1, 0.08, 0.12, 0.018, -0.04]],
    hammer: [[0, 0.52, 0.09, 0.035, 0], [0.38, 0, -0.061, 0, -0.045], [0.51, 0, -0.061, 0, -0.045],
        [0.70, 1, 0.28, 0.078, 0.059], [0.78, 0.93, 0.248, 0.07, 0.053], [1, 0.52, 0.09, 0.035, 0]],
    till: [[0, 0, 0.19, 0.035, -0.043], [0.16, 0, 0.19, 0.035, -0.043], [0.43, 1, 0.48, 0.195, 0.041],
        [0.55, 1, 0.48, 0.195, 0.041], [0.79, 0.55, 0.365, 0.106, 0.016], [1, 0, 0.19, 0.035, -0.043]],
    service: [[0, 0.07, 0.234, 0.053, 0.022], [0.38, 0.5, 0.318, 0.091, -0.054],
        [0.5, 0.5, 0.318, 0.091, -0.054], [0.72, 0.26, 0.28, 0.077, -0.02], [1, 0.07, 0.234, 0.053, 0.022]],
    care: [[0, 0.12, 0.27, 0.27, 0.024], [0.36, 0.5, 0.405, 0.30, -0.046],
        [0.57, 0.44, 0.37, 0.30, -0.039], [1, 0.12, 0.27, 0.27, 0.024]],
};

const gestures = {
    liftCargo: [[0, 0, 0, 0, 0], [0.15, 0.25, 0.34, 0.14, -0.01], [0.32, 1, 0.79, 0.49, 0],
        [0.41, 1, 0.79, 0.49, 0], [0.68, 1, 0.49, 0.24, 0.014], [0.91, 1, 0.055, 0.017, 0], [1, 1, 0, 0, 0]],
    placeCargo: [[0, 1, 0, 0, 0], [0.12, 1, 0.06, 0.02, 0], [0.37, 1, 0.57, 0.30, -0.012],
        [0.59, 1, 0.79, 0.49, 0], [0.68, 1, 0.79, 0.49, 0], [0.88, 0.2, 0.24, 0.10, 0.01], [1, 0, 0, 0, 0]],
    reachShelf: [[0, 0, 0, 0, 0], [0.18, 0.46, 0.133, 0.015, 0.006], [0.33, 1, 0.24, 0.022, 0],
        [0.53, 1, 0.24, 0.022, 0], [0.74, 1, 0.093, 0.012, 0], [1, 1, 0, 0, 0]],
    speak: [[0, 0, 0, 0, 0], [0.28, 0.64, 0.024, 0, -0.023], [0.42, 0.58, 0.015, 0, -0.009],
        [0.61, 0.92, 0.047, 0.012, -0.042], [1, 0, 0, 0, 0]],
    salute: [[0, 0, 0, 0, 0], [0.29, 1, -0.03, 0, 0.011], [0.74, 1, -0.03, 0, 0.011], [1, 0, 0, 0, 0]],
    climb: [[0, 0, 0, 0, 0], [0.26, 0.29, 0.21, 0, -0.06], [0.48, 0.48, 0.27, 0, 0.042],
        [0.82, 0.8, 0.18, 0, -0.056], [1, 1, 0, 0, 0]],
};

export const DEFAULT_CLIPS = Object.freeze(Object.fromEntries(Object.entries({ ...loops, ...gestures })
    .map(([name, keys]) => [name, compilePoseTrack(name, keys, Object.hasOwn(loops, name))])));

export function mergeClips(base, patch) {
    const result = { ...base };
    for (const [name, frames] of Object.entries(patch)) {
        if (!Object.hasOwn(DEFAULT_CLIPS, name)) throw new RangeError(`Unknown unit clip "${name}"`);
        if (frames === null) delete result[name];
        else result[name] = compilePoseTrack(name, frames, DEFAULT_CLIPS[name].loop);
    }
    return Object.freeze(result);
}

const workModes = {
    foundation: MODE.FARM_HOE, frame: MODE.PLACE_BEAM, enclosure: MODE.ASSEMBLE,
    finishing: MODE.SURFACE_FINISH, hammer: MODE.WORK_HAMMER, till: MODE.FARM_HOE,
};

export function applyWorkClip(p, clips, stage, progress) {
    const key = Object.hasOwn(workModes, stage) ? stage : 'hammer';
    const action = samplePoseTrack(clips[key], progress);
    p.mode = workModes[key];
    p.amount = action.amount;
    p.pitch += action.pitch;
    p.roll += action.roll;
    p.lower = action.sink;
}

// Turn ownership is common to the pair. Each actor supplies its own motion.
export function conversationProgress(uid, other, seconds) {
    const turn = seconds / 1.18 + ((uid + other) % 13) / 13;
    if ((Math.floor(turn) % 2 === 0) !== (uid < other)) return 0;
    return Math.min(1, (turn - Math.floor(turn)) / 0.88);
}
