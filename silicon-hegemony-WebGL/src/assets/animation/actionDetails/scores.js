// Authored additive gesture scores. Times run from rest to rest. Values are stylistic
// proportions, not simulation units. A knot is [beat, pitch, roll, gaze yaw, gaze pitch, limb].
const zero = Object.freeze([0,0,0,0,0,0]);
const rest = Object.freeze([1,0,0,0,0,0]);
const byId = new Map();

export function score(family, name, cue, arm, knots) {
    const id = family + '/' + name;
    if (byId.has(id)) throw new Error('Duplicate detail action: ' + id);
    let last = 0;
    for (const knot of knots) {
        if (knot.length !== 6 || knot[0] <= last || knot[0] >= 1 || knot.some(v => !Number.isFinite(v) || Math.abs(v) > 1)) {
            throw new Error('Invalid gesture knot: ' + id);
        }
        last = knot[0];
        Object.freeze(knot);
    }
    const detail = Object.freeze({ id, cue, arm, keys: Object.freeze([zero, ...knots, rest]) });
    byId.set(id, detail);
    return detail;
}
export const getScore = id => byId.get(id);

export function sampleScore(detail, progress, out) {
    const keys = detail.keys;
    const t = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
    let i = 1;
    while (i < keys.length - 1 && keys[i][0] < t) ++i;
    const a = keys[i - 1], b = keys[i];
    const u = (t - a[0]) / (b[0] - a[0]), w = u*u*(3-2*u);
    out.pitch = a[1] + (b[1]-a[1])*w;
    out.roll = a[2] + (b[2]-a[2])*w;
    out.gazeYaw = a[3] + (b[3]-a[3])*w;
    out.gazePitch = a[4] + (b[4]-a[4])*w;
    out.limb = a[5] + (b[5]-a[5])*w;
    out.arm = detail.arm;
    return out;
}
