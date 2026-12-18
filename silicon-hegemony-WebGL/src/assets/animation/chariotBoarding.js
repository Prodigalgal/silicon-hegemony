import { deckClimb, DECK_EXIT, exitTurn } from '@silicon-hegemony/core/game/battlefield/logistics/chariotDeck.js';

const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

// The inside foot takes the first step. The outside boot stays on land
// until the other can carry weight, then goes directly to the floor.
export function deckSole(out, deck, seat, foot, t, turnOut = 0) {
    const inner = seat !== foot;
    const side = (seat ? 1 : -1) * deck.stance + (foot ? 0.135 : -0.135);
    const { approach, step, fore, floor, stepHeight } = deck;
    const edge = step - 0.34;
    const plant = fore + (inner ? 0.075 : -0.075);
    const first = ease(t / 0.225);
    let z, y, ground;
    if (inner) {
        const up = ease((t - 0.155) / 0.242);
        const across = ease((t - 0.653) / 0.255);
        z = approach + (step - approach) * up + (plant - step) * across;
        y = stepHeight * up + (floor - stepHeight) * across
            + 0.155 * (Math.sin(Math.PI * up) + Math.sin(Math.PI * across));
        ground = 1 - up;
    } else {
        const up = ease((t - 0.401) / 0.25);
        const finish = ease((t - 0.895) / 0.105);
        z = approach + (edge - approach) * first + (step + 0.32 - edge) * up + (plant - step - 0.32) * finish;
        y = floor * up + 0.089 * Math.sin(Math.PI * first) + 0.203 * Math.sin(Math.PI * up)
            + 0.049 * Math.sin(Math.PI * finish);
        ground = 1 - up;
    }
    out.set(side, y, z);
    if (turnOut > 0) {
        const step = ease((turnOut - (inner ? 0.46 : 0)) / 0.54);
        const angle = exitTurn(seat, (turnOut - (inner ? 0.46 : 0)) / 0.54);
        const offset = foot ? 0.135 : -0.135;
        out.x += (Math.cos(angle) - 1) * offset;
        out.z -= Math.sin(angle) * offset;
        out.y += 0.058 * Math.sin(Math.PI * step);
    }
    return ground;
}

export function deckStance(deck, member, alpha, phase, motion, yaw) {
    const last = member.prevProgress ?? member.progress ?? 0;
    const t = member.phase === 'seated' ? 1 : last + (member.progress - last) * alpha;
    const body = deckClimb(deck, member.seat, t);
    const prep = member.prevStowProgress ?? member.stowProgress ?? 1;
    const stow = prep + ((member.stowProgress ?? 1) - prep) * alpha;
    body.stow = ease(stow / 0.76);
    body.release = ease((stow - 0.76 + t * deck.duration / deck.stowSeconds) / 0.53);
    const turn = (member.startYaw ?? yaw) - yaw;
    const sway = Math.sin(phase + member.seat * 0.47) * motion;
    body.yaw = Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - ease(t / 0.2));
    if (member.phase === 'dismounting') {
        const side = member.seat ? 1 : -1;
        // Look back before the first downward step. Keep a hand free for
        // support until both boots are down, then pivot away from the lane.
        body.turnOut = Math.max(0, 1 - stow / DECK_EXIT.pivot);
        body.yaw += exitTurn(member.seat, body.turnOut);
        const glance = Math.sin(Math.PI * ease((1 - t) * 1.4));
        body.look = side * (0.87 * glance + 0.41 * Math.sin(Math.PI * body.turnOut));
        body.pitch = 0.29 * Math.sin(t * Math.PI);
        body.lean += 0.052 * glance;
    }
    body.lean += body.settle * (0.063 + 0.041 * sway);
    body.height -= (1 - body.settle) * (0.066 + 0.013 * Math.sin(t * Math.PI))
        + body.settle * (0.042 + 0.034 * Math.abs(sway));
    body.t = t;
    return body;
}

export function deckGrips(out, deck, seat, stance, side) {
    const sign = side ? 1 : -1;
    const { x, z, height, settle } = stance;
    const outside = seat === side;
    const rail = (deck.stance + 0.287) * sign;
    const arm = x + sign * 0.215;
    const boarding = outside ? ease((stance.t - 0.07) * 6) : 0;
    const hold = Math.min(deck.rail, Math.max(deck.rear + 0.26, z + 0.37));
    const onRail = Math.max(1.032, Math.min(deck.floor + 0.86, height + 1.19));
    out.set(arm + (rail - arm) * boarding, height + 0.985 + (onRail - height - 0.985) * boarding,
        z + 0.28 + (hold - z - 0.28) * boarding);
    const grip = x + sign * (seat ? 0.224 : 0.151);
    out.x += (grip - out.x) * settle;
    out.y += (deck.floor + (seat ? 1.025 : 1.105) - out.y) * settle;
    out.z += (deck.rail - (seat ? 0 : 0.035) - out.z) * settle;
}
