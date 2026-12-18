import { PLANE_WIDTH_METRES, PLANE_HEIGHT_METRES } from '../navigation/planarCourse.js';
import { hasClearLineOnRaster } from '../navigation/terrainPassability.js';
import { movementDistanceMetres } from '../unitLocomotion.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';

// Choose a visible inland waypoint. A route change must never move the person
// itself. Normal steering and collision checks still apply on the way there.
export function planWalkingExit(sim, i, raster, tx, ty, passable) {
    const { width, height, mountainDist, hasSea, seaDist } = raster;
    const x = sim.x[i], y = sim.y[i];
    const cx = Math.floor(x * width), cy = Math.floor(y * height);
    const here = cy * width + cx;
    if (!(mountainDist?.[here] <= 2 || (hasSea && seaDist?.[here] <= 2))) return;
    const openness = idx => Math.min(6, mountainDist?.[idx] ?? 3) * 1.4
        + (hasSea ? Math.min(6, seaDist?.[idx] ?? 3) : 3);
    const radius = sim._siteNavigation ? getGroundUnitDimensions(sim.role[i], sim.unitEra[i]).radius : 0;
    let best = openness(here), end;
    for (let row = Math.max(0, cy - 2); row <= Math.min(height - 1, cy + 2); row++) {
        for (let col = Math.max(0, cx - 2); col <= Math.min(width - 1, cx + 2); col++) {
            const idx = row * width + col;
            if (raster.regionGrid[idx] < 0 || raster.mountainMask?.[idx]) continue;
            const score = openness(idx) - Math.hypot(row - cy, col - cx) * 0.25;
            if (score <= best) continue;
            const ex = (col + 0.5) / width, ey = (row + 0.5) / height;
            if (!passable(ex, ey) || !hasClearLineOnRaster(raster, x, y, ex, ey, 0)) continue;
            // The most open cell can lie behind the very door we just left.
            const scale = Math.min(1, 2.5 / movementDistanceMetres(ex - x, ey - y));
            const step = [x + (ex - x) * scale, y + (ey - y) * scale];
            if (!passable(...step) || firstSiteAlongRoute(sim._siteNavigation, x, y, ...step, radius)) continue;
            best = score;
            end = step;
        }
    }
    if (!end) return;
    sim._societyPathByUnit.set(i, { tx, ty, exit: end, until: sim.simTimeSec + 4, uid: sim.unitUid[i] });
    sim._sitePathByUnit?.delete(i);
}

export function followWalkingExit(sim, i, path, tx, ty, hurrying) {
    if (!path?.exit) return null;
    if (sim.unitUid[i] === path.uid && !hurrying && sim.simTimeSec < path.until
        && movementDistanceMetres(path.tx - tx, path.ty - ty) < 0.15
        && movementDistanceMetres(path.exit[0] - sim.x[i], path.exit[1] - sim.y[i]) > 0.12) return path.exit;
    sim._societyPathByUnit.delete(i);
    sim._sitePathByUnit?.delete(i);
    return null;
}

// Rotate a single step in metres. Map axes have different scales. Directly
// swapping their deltas can increase walking speed by the map aspect ratio.
export function sideStep(sim, i, passable, dt) {
    const dx = sim.vx[i] * PLANE_WIDTH_METRES;
    const dy = sim.vy[i] * PLANE_HEIGHT_METRES;
    const hand = (i & 1) === 0 ? 1 : -1;
    const x = sim.x[i], y = sim.y[i];
    for (let k = 0; k < 4; k++) {
        const sign = k % 2 === 0 ? hand : -hand;
        const c = k < 2 ? Math.SQRT1_2 : 0;
        const s = k < 2 ? Math.SQRT1_2 * sign : sign;
        const vx = (dx * c - dy * s) / PLANE_WIDTH_METRES;
        const vy = (dy * c + dx * s) / PLANE_HEIGHT_METRES;
        const nx = x + vx * dt, ny = y + vy * dt;
        if (!passable(nx, ny)) continue;
        sim.x[i] = nx;
        sim.y[i] = ny;
        sim.vx[i] = vx;
        sim.vy[i] = vy;
        return;
    }
    sim.vx[i] = sim.vy[i] = 0;
}
