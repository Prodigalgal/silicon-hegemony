function traversable(raster, x, y, sea) {
    if (x < 0 || x >= raster.width || y < 0 || y >= raster.height) return false;
    const index = y * raster.width + x;
    return sea ? raster.regionGrid[index] < 0 : raster.regionGrid[index] >= 0 && !raster.mountainMask?.[index];
}

function traceCells(raster, ax, ay, bx, by, sea) {
    let x = Math.floor(ax);
    let y = Math.floor(ay);
    const endX = Math.floor(bx);
    const endY = Math.floor(by);
    if (!traversable(raster, x, y, sea) || !traversable(raster, endX, endY, sea)) return false;
    const dx = bx - ax;
    const dy = by - ay;
    const stepX = Math.sign(dx);
    const stepY = Math.sign(dy);
    const cellX = stepX ? 1 / Math.abs(dx) : Infinity;
    const cellY = stepY ? 1 / Math.abs(dy) : Infinity;
    let tx = stepX ? (stepX > 0 ? x + 1 - ax : ax - x) * cellX : Infinity;
    let ty = stepY ? (stepY > 0 ? y + 1 - ay : ay - y) * cellY : Infinity;
    while (x !== endX || y !== endY) {
        if (x === endX) tx = Infinity;
        if (y === endY) ty = Infinity;
        if (Math.abs(tx - ty) <= 1e-10) {
            // A diagonal at a cell corner only fits when both adjacent cells are clear.
            if (!traversable(raster, x + stepX, y, sea) || !traversable(raster, x, y + stepY, sea)) return false;
            x += stepX;
            y += stepY;
            tx += cellX;
            ty += cellY;
        } else if (tx < ty) {
            x += stepX;
            tx += cellX;
        } else {
            y += stepY;
            ty += cellY;
        }
        if (!traversable(raster, x, y, sea)) return false;
    }
    return true;
}

export function isClearRasterSegment(raster, ax, ay, bx, by, clearanceCells = 0, sea = false) {
    if (!Number.isFinite(ax + ay + bx + by)) return false;
    const fromX = ax * raster.width;
    const fromY = ay * raster.height;
    const toX = bx * raster.width;
    const toY = by * raster.height;
    if (!traceCells(raster, fromX, fromY, toX, toY, sea)) return false;
    if (!(clearanceCells > 0.05)) return true;
    const dx = toX - fromX;
    const dy = toY - fromY;
    const length = Math.hypot(dx, dy);
    if (length <= 1.2) return true;
    const sideX = -dy * clearanceCells / length;
    const sideY = dx * clearanceCells / length;
    // The ends may be a berth or narrow doorway. Apply the side margin to the travel corridor.
    const trim = Math.min(0.2, 0.65 / length);
    const sx = fromX + dx * trim;
    const sy = fromY + dy * trim;
    const ex = toX - dx * trim;
    const ey = toY - dy * trim;
    return traceCells(raster, sx + sideX, sy + sideY, ex + sideX, ey + sideY, sea)
        && traceCells(raster, sx - sideX, sy - sideY, ex - sideX, ey - sideY, sea);
}
