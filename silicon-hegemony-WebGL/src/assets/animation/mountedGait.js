import { mountedStride, MOUNT_TURN_RADIUS } from '@silicon-hegemony/core/game/battlefield/mountedGait.js';
import { WORLD_UNITS_PER_METRE as m } from '@silicon-hegemony/core/game/physicalScale.js';

function smooth(value) {
    const x = Math.min(1, Math.max(0, value));
    return x * x * (3 - 2 * x);
}
const wrap = x => Math.atan2(Math.sin(x), Math.cos(x));
const beat = [
    // Front left, front right, rear left, rear right. Diagonal pairs
    // synchronize at the trot and split into a leading/trailing pair at speed.
    [0, 0.50, 0.25, 0.75],
    [0, 0.50, 0.50, 1],
    [0, 0.16, 0.39, 0.55],
];

export function mountedRhythm(phase, speed, turnRate = 0) {
    const trot = smooth((speed - 1.8) / 1.65);
    const gallop = smooth((speed - 4.2) / 2.5);
    const stride = mountedStride(speed);
    const travel = Math.max(speed, Math.abs(turnRate) * MOUNT_TURN_RADIUS);
    const blend = smooth(travel / 0.34);
    const duty = Math.min(0.61 - 0.18 * trot - 0.20 * gallop, 0.84 / stride);
    return { phase: phase / (Math.PI * 2), stride, duty, trot, gallop, blend,
        advance: travel ? stride * speed / travel : 0, turn: travel ? stride * turnRate / travel : 0 };
}

export function mountedBeat(gait, index) {
    const { phase, trot, gallop, duty } = gait;
    const off = beat[0][index] * (1 - trot) + beat[1][index] * trot;
    const cycle = phase + off * (1 - gallop) + beat[2][index] * gallop;
    const t = cycle - Math.floor(cycle);
    return { t, swing: Math.max(0, (t - duty) / (1 - duty)) };
}

// Project the socket along a circular path. The fore and hind feet do
// not share a turning radius, especially during a standing turn.
function project(out, frame, socket, cycles) {
    const { x, z, yaw, gait } = frame;
    const turn = gait.turn * cycles;
    const mid = yaw + turn / 2;
    const chord = gait.advance * cycles * (Math.abs(turn) < 1e-6 ? 1 : 2 * Math.sin(turn / 2) / turn);
    const c = Math.cos(yaw + turn), s = Math.sin(yaw + turn);
    out.x = x + chord * m * Math.sin(mid) + socket.x * c + socket.z * s;
    out.z = z + chord * m * Math.cos(mid) + socket.z * c - socket.x * s;
    out.yaw = yaw + turn;
}

export function createHoofTrack() {
    return { planted: false, valid: false, lift: 0, dx: 0, dz: 0, dyaw: 0, goal: {} };
}

function phaseForFoot(foot, gait, index, reset) {
    const { t } = mountedBeat(gait, index);
    if (!foot.valid || reset) foot.phase = t;
    else {
        const elapsed = Math.max(0, gait.phase - foot.clock + (gait.phase < foot.clock - 0.5 ? 1 : 0));
        let next = foot.phase + elapsed;
        if (!foot.planted) {
            const error = t - next - Math.round(t - next);
            next += Math.max(-elapsed * 0.45, Math.min(elapsed * 0.45, error));
        }
        foot.phase = next - Math.floor(next);
    }
    foot.clock = gait.phase;
    return foot.phase;
}

function rememberRelease(foot, frame, socket) {
    const { duty, blend } = frame.gait;
    project(foot.goal, frame, socket, -0.5 * duty * blend);
    foot.dx = foot.x - foot.goal.x;
    foot.dz = foot.z - foot.goal.z;
    foot.dyaw = wrap(foot.yaw - foot.goal.yaw);
}

// Store the stance in world coordinates. This keeps a hoof fixed when
// acceleration, bank, steering or interpolation change within one step.
export function advanceHoof(foot, frame, socket, index) {
    const { gait, dt, reset } = frame;
    const t = phaseForFoot(foot, gait, index, reset);
    const swing = Math.max(0, (t - gait.duty) / (1 - gait.duty));
    const moving = gait.blend > 0.01;
    const landing = (gait.duty / 2 - t) * gait.blend;
    const continuing = foot.valid && !reset && foot.planted;
    if (reset || !foot.valid) {
        project(foot, frame, socket, moving ? landing : 0);
        foot.planted = !moving || !swing;
        foot.valid = true;
        foot.lift = 0;
        foot.dx = foot.dz = foot.dyaw = 0;
    }
    if (!moving) {
        // Finish a suspended step on stopping, leaving the other feet planted.
        foot.lift = Math.max(0, foot.lift - dt * 0.95 * m);
        foot.planted = foot.lift === 0;
    } else if (!swing) {
        if (!foot.planted) project(foot, frame, socket, landing);
        foot.planted = true;
        foot.lift = 0;
    } else {
        if (continuing) rememberRelease(foot, frame, socket);
        foot.planted = false;
        project(foot, frame, socket, (smooth(swing) - 0.5) * gait.duty * gait.blend);
        const residual = (1 - swing) ** 3;
        foot.x += foot.dx * residual;
        foot.z += foot.dz * residual;
        foot.yaw += foot.dyaw * residual;
        foot.lift = Math.sin(Math.PI * swing) ** 2 * (0.095 + 0.055 * gait.trot
            + 0.065 * gait.gallop) * gait.blend * m;
    }
    // A standing start, sudden slowdown or tight pivot may consume the
    // available reach before the next scheduled beat. Release that hoof.
    const dx = foot.x - frame.hipX, dz = foot.z - frame.hipZ;
    const reach = Math.hypot(dx, dz);
    const limit = socket.limit;
    if (reach > limit && (moving || !continuing)) {
        foot.x = frame.hipX + dx * limit / reach;
        foot.z = frame.hipZ + dz * limit / reach;
        if (continuing && moving && foot.planted) {
            foot.phase = gait.duty;
            foot.lift = 0.012 * m;
            foot.planted = false;
            rememberRelease(foot, frame, socket);
        }
    }
    return foot;
}
