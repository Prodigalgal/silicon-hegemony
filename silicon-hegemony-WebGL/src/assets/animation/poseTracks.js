// A clip never drives gameplay time. Samples are [progress, joint blend, pitch, sink in m, roll].
// All angles are radians. A bounded cubic keeps contact holds flat and does not overshoot extrema.
const limits = [[0, 1], [0, 1], [-0.85, 0.85], [-0.15, 0.5], [-0.5, 0.5]];

function slope(a, b, c, column) {
    const m = (b[column] - a[column]) / (b[0] - a[0]);
    const n = (c[column] - b[column]) / (c[0] - b[0]);
    return m * n > 0 ? 2 * m * n / (m + n) : 0;
}

export function compilePoseTrack(name, keys, loop = false) {
    if (!Array.isArray(keys) || keys.length < 2 || keys.length > 32) throw new RangeError(`Invalid key count in clip "${name}"`);
    const frames = keys.map((key, i) => {
        if (!Array.isArray(key) || key.length !== 5 || !limits.every(([min, max], n) =>
            Number.isFinite(key[n]) && key[n] >= min && key[n] <= max)
            || (i && key[0] - keys[i - 1][0] < 0.001)) throw new RangeError(`Invalid key ${i} in clip "${name}"`);
        return Object.freeze([...key]);
    });
    const first = frames[0], last = frames.at(-1);
    if (first[0] !== 0 || last[0] !== 1 || (loop && first.some((x, k) => k > 0 && last[k] !== x))) {
        throw new RangeError(`Invalid endpoints in clip "${name}"`);
    }
    const tangents = frames.map((b, i) => {
        const a = frames[i - 1] ?? [frames.at(-2)[0] - 1, ...frames.at(-2).slice(1)];
        const c = frames[i + 1] ?? [frames[1][0] + 1, ...frames[1].slice(1)];
        return Object.freeze(b.map((_, n) => n === 0 || (!loop && (b === first || b === last)) ? 0 : slope(a, b, c, n)));
    });
    return Object.freeze({ frames: Object.freeze(frames), tangents: Object.freeze(tangents), loop });
}

export function samplePoseTrack({ frames, tangents }, progress, out = {}) {
    const t = Math.min(1, Math.max(0, progress));
    let i = 0;
    while (i < frames.length - 2 && t > frames[i + 1][0]) i++;
    const a = frames[i], b = frames[i + 1], span = b[0] - a[0];
    if (t === a[0] || t === b[0]) {
        const key = t === a[0] ? a : b;
        out.amount = key[1];
        out.pitch = key[2];
        out.sink = key[3];
        out.roll = key[4];
        return out;
    }
    const u = (t - a[0]) / span, w = u * u * (3 - 2 * u);
    const start = span * u * (1 - u) ** 2, end = span * u * u * (u - 1);
    const at = (k) => a[k] + w * (b[k] - a[k]) + start * tangents[i][k] + end * tangents[i + 1][k];
    out.amount = at(1);
    out.pitch = at(2);
    out.sink = at(3);
    out.roll = at(4);
    return out;
}
