import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';

export function routeDistance(ax, ay, bx, by) {
    return Math.hypot((bx - ax) * W, (by - ay) * H);
}

export function routeHeading(ax, ay, bx, by) {
    return Math.atan2((bx - ax) * W, (by - ay) * H);
}

// Average the direction over a physical contact length. The centre still
// follows the exact rail/lane, but a body spanning two segments should not
// snap its heading when the centre crosses their shared vertex.
export function routeTangent(points, index, x, y, halfSpan, fallback) {
    let dx = 0, dz = 0;
    for (let side = -1; side <= 1; side += 2) {
        let left = halfSpan;
        let fromX = x, fromY = y;
        for (let n = side > 0 ? index : index - 1; n >= 0 && n < points.length && left > 1e-7; n += side) {
            const [toX, toY] = points[n];
            const ex = (toX - fromX) * W, ez = (toY - fromY) * H;
            const length = Math.hypot(ex, ez);
            if (length > 1e-9) {
                const weight = side * Math.min(1, left / length);
                dx += ex * weight;
                dz += ez * weight;
                left -= length;
            }
            fromX = toX; fromY = toY;
        }
    }
    return dx * dx + dz * dz > 1e-12 ? Math.atan2(dx, dz) : fallback;
}

export function roundRouteCorners(waypoints, turnRadius, passSegment = () => true, first = 1, last = waypoints.length - 2) {
    if (waypoints.length < 3) return waypoints;
    const result = [waypoints[0]];
    for (let i = 1; i < waypoints.length - 1; i += 1) {
        const before = waypoints[i - 1];
        const corner = waypoints[i];
        const after = waypoints[i + 1];
        const incoming = routeHeading(...before, ...corner);
        const outgoing = routeHeading(...corner, ...after);
        const change = Math.atan2(Math.sin(outgoing - incoming), Math.cos(outgoing - incoming));
        if (i < first || i > last || Math.abs(change) < 0.17 || Math.abs(change) > 2.95) {
            result.push(corner);
            continue;
        }
        const tangent = Math.tan(Math.abs(change) / 2);
        const trim = Math.min(routeDistance(...before, ...corner) * 0.42,
            routeDistance(...corner, ...after) * 0.42, turnRadius * tangent);
        let rounded = false;
        for (const fraction of [1, 0.55, 0.28]) {
            const offset = trim * fraction;
            if (offset < 0.004) break;
            const x0 = corner[0] - Math.sin(incoming) * offset / W;
            const y0 = corner[1] - Math.cos(incoming) * offset / H;
            const radius = Math.sign(change) * offset / tangent;
            const steps = Math.max(3, Math.ceil(Math.abs(change) / 0.14));
            const points = [[x0, y0]];
            for (let step = 1; step <= steps; step += 1) {
                const angle = incoming + change * step / steps;
                points.push([x0 + radius * (Math.cos(incoming) - Math.cos(angle)) / W,
                    y0 + radius * (Math.sin(angle) - Math.sin(incoming)) / H]);
            }
            if (!points.every((point, k) => passSegment(...(points[k - 1] ?? result.at(-1)), ...point))
                || !passSegment(...points.at(-1), ...after)) continue;
            result.push(...points);
            rounded = true;
            break;
        }
        if (!rounded) result.push(corner);
    }
    result.push(waypoints.at(-1));
    return result;
}

export function sampleRailTrail(convoy, x, y, yaw, distance, out = [0, 0, 0]) {
    const route = convoy.waypoints;
    let cursor = Math.min(route?.length - 2, Math.max(0, (convoy.waypointIdx || 1) - 1));
    if (!Number.isFinite(cursor)) cursor = -1;
    // Rendering interpolates across the previous tick's corner. Use the segment
    // that still contains the locomotive until it crosses that corner.
    const origin = route?.[cursor];
    const next = route?.[cursor + 1];
    if (origin && next && (x - origin[0]) * (next[0] - origin[0]) * W ** 2
        + (y - origin[1]) * (next[1] - origin[1]) * H ** 2 < -1e-9) cursor -= 1;
    for (; cursor >= 0 && distance > 1e-8; cursor -= 1) {
        const [px, py] = route[cursor];
        const segment = routeDistance(px, py, x, y);
        if (segment < 1e-8) continue;
        yaw = routeHeading(px, py, x, y);
        if (segment >= distance) break;
        distance -= segment;
        x = px;
        y = py;
    }
    out[0] = x - Math.sin(yaw) * distance / W;
    out[1] = y - Math.cos(yaw) * distance / H;
    out[2] = yaw;
    return out;
}
