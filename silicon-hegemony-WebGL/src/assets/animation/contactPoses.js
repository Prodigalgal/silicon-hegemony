// Each side defines shoulder XYZ and elbow pitch in radians, from rest to contact.
// These poses are independent of bone lengths, vertex data and the game clock.
const mirror = ([x, y, z, elbow]) => [x, -y, -z, elbow];
const paired = (a, b = a) => [[a, b], [mirror(a), mirror(b)]];

export const CONTACT_POSES = {
    STRETCHER_CARRY: paired([0.18, 0, -0.093, -0.22], [0.19, 0, -0.093, -0.31]),
    BACK_CARRY: paired([0.41, 0.16, -0.11, -0.39], [1.08, 0.04, -0.15, -0.98]),
    RIDING_BACK: paired([0.02, 0, -0.02, -0.31], [-1.65, 0.025, -0.045, 1.08]),
    PATIENT_PRONE: [
        [[0.04, 0, 0.025, -0.17], [-0.10, 0.08, 0.045, -0.30]],
        [[0.05, -0.42, -0.14, -0.32], [-0.09, -0.35, -0.16, -0.41]],
    ],
    // Small readable gestures, authored for the game rig rather than clinical procedures.
    AID_SIGNAL_LEFT: [
        [[0.02, 0, 0.03, -0.18], [-1.62, 0.19, 0.24, -0.62]],
        [[0.02, 0, -0.03, -0.17], [-0.22, -0.41, -0.14, -0.67]],
    ],
    AID_SIGNAL_RIGHT: [
        [[0.02, 0, 0.03, -0.17], [-0.22, 0.41, 0.14, -0.67]],
        [[0.02, 0, -0.03, -0.18], [-1.62, -0.19, -0.24, -0.62]],
    ],
    CARE_GUARD_LEFT: [
        [[0.02, 0.04, 0.025, -0.17], [-0.26, 0.67, 0.18, -1.04]],
        [[0.02, -0.04, -0.025, -0.17], [-0.13, -0.10, -0.04, -0.34]],
    ],
    CARE_GUARD_RIGHT: [
        [[0.02, 0.04, 0.025, -0.17], [-0.13, 0.10, 0.04, -0.34]],
        [[0.02, -0.04, -0.025, -0.17], [-0.26, -0.67, -0.18, -1.04]],
    ],
    CARE_RECOVERY: paired([0.02, 0, 0.03, -0.15], [-0.22, 0.1, 0.16, -0.43]),
    SELF_AID: [
        [[0.02, 0.07, 0.04, -0.16], [-0.28, 0.84, 0.26, -0.89]],
        [[0.02, -0.07, -0.04, -0.16], [-0.32, -0.78, -0.22, -1.29]],
    ],
    MEDIC_TREAT: [
        [[0.02, 0.04, 0.06, -0.19], [-0.37, 0.26, 0.21, -0.21]],
        [[0.02, -0.04, -0.06, -0.19], [-0.33, -0.13, -0.24, -0.25]],
    ],
};
