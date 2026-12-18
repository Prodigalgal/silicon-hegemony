import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from './planarCourse.js';
import { MOUNT_WALK, mountedPeak } from '../unitPerformance.js';
import { firstSiteAlongRoute } from './siteNavigation.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';

// Blend in ground space. A close point behind a moving mount must not
// reverse its momentum as it passes over that point.
export function mountedHeading(sim, i, x, y) {
    const dx = (x - sim.x[i]) * W, dy = (y - sim.y[i]) * H;
    const vx = (sim.vx?.[i] || 0) * W, vy = (sim.vy?.[i] || 0) * H;
    const speed = Math.hypot(vx, vy), distance = Math.hypot(dx, dy);
    if (speed < MOUNT_WALK) return distance > 0.025 ? Math.atan2(dx, dy) : sim.yaw[i];
    if (distance <= 0.025 || dx * vx + dy * vy <= 0) return Math.atan2(vx, vy);
    return Math.atan2(0.62 * vx / speed + 0.38 * dx / distance,
        0.62 * vy / speed + 0.38 * dy / distance);
}

const deviations = [0, 0.16, -0.16, 0.42, -0.42, 0.78, -0.78];

// Preserve the plane-normalized save format. Probe only the remaining
// travel of this stride, so distant shores cannot force a turn.
export function chooseMountedCourse(sim, i, yaw, passable) {
    const distance = Math.max(0.5, sim.chargeTimer[i] * mountedPeak(sim.role?.[i]));
    const radius = getGroundUnitDimensions(sim.role?.[i], sim.unitEra?.[i]).radius;
    const side = (i & 1) ? -1 : 1;
    for (const deviation of deviations) {
        const angle = yaw + side * deviation;
        const dx = Math.sin(angle) / W, dy = Math.cos(angle) / H;
        if (passable && (!passable(sim.x[i] + dx * distance / 2, sim.y[i] + dy * distance / 2)
            || !passable(sim.x[i] + dx * distance, sim.y[i] + dy * distance))) continue;
        if (firstSiteAlongRoute(sim._siteNavigation, sim.x[i], sim.y[i],
            sim.x[i] + dx * distance, sim.y[i] + dy * distance, radius)) continue;
        const magnitude = Math.hypot(dx, dy);
        sim.chargeDirX[i] = dx / magnitude;
        sim.chargeDirY[i] = dy / magnitude;
        return true;
    }
    return false;
}

export function continueMountedCourse(sim, i, x, y, passable) {
    const dx = sim.chargeDirX[i], dy = sim.chargeDirY[i];
    const yaw = dx || dy ? Math.atan2(dx * W, dy * H) : mountedHeading(sim, i, x, y);
    return chooseMountedCourse(sim, i, yaw, passable);
}

// Leave room for one simulation step of reaction before braking. At rest
// the mount can still step around a corner without backing into a wall.
export function mountedPathBlocked(index, x, y, yaw, speed, brake, dt, radius, passable) {
    const travel = Math.max(0, speed);
    const distance = 0.4 + travel * dt + travel * travel / (2 * brake);
    const ex = x + Math.sin(yaw) * distance / W;
    const ey = y + Math.cos(yaw) * distance / H;
    return !passable(ex, ey) || Boolean(firstSiteAlongRoute(index, x, y, ex, ey, radius));
}
