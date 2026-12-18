import {
    segmentSiteFootprintHit,
    siteFootprintOverlapsCell,
} from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { SANDTABLE_DEPTH, SANDTABLE_WIDTH } from '../webglSandtableLayout.js';

export function getTerrainPeakUnderFootprint(footprint, grid, sampleElevation) {
    const { width, height, elevations, diagonals } = grid;
    const { x, y, radius, cos, sin, scale, shape } = footprint;
    const left = Math.max(0, Math.floor((x - radius / SANDTABLE_WIDTH) * width));
    const right = Math.min(width - 1, Math.floor((x + radius / SANDTABLE_WIDTH) * width));
    const top = Math.max(0, Math.floor((y - radius / SANDTABLE_DEPTH) * height));
    const bottom = Math.min(height - 1, Math.floor((y + radius / SANDTABLE_DEPTH) * height));
    const halfWidth = SANDTABLE_WIDTH / (2 * width);
    const halfDepth = SANDTABLE_DEPTH / (2 * height);
    const stride = width + 1;
    let peak = sampleElevation(x, y);
    for (const corner of shape.corners) {
        const px = x + (cos * corner.x + sin * corner.z) * scale / SANDTABLE_WIDTH;
        const py = y + (-sin * corner.x + cos * corner.z) * scale / SANDTABLE_DEPTH;
        peak = Math.max(peak, sampleElevation(px, py));
    }

    // Within each terrain triangle the height is linear. Any peak in the
    // clipped polygon lies at a footprint corner or on a clipped mesh edge.
    function includeEdge(x0, y0, h0, x1, y1, h1) {
        const high = Math.max(h0, h1);
        if (high <= peak) return;
        const entry = h0 >= h1
            ? segmentSiteFootprintHit(footprint, x0, y0, x1, y1)
            : segmentSiteFootprintHit(footprint, x1, y1, x0, y0);
        if (Number.isFinite(entry)) peak = Math.max(peak, high - Math.abs(h1 - h0) * entry);
    }

    for (let row = top; row <= bottom; row += 1) {
        const y0 = row / height;
        const y1 = (row + 1) / height;
        for (let col = left; col <= right; col += 1) {
            if (!siteFootprintOverlapsCell(footprint, (col + 0.5) / width, (row + 0.5) / height, halfWidth, halfDepth)) continue;
            const x0 = col / width;
            const x1 = (col + 1) / width;
            const vertex = row * stride + col;
            const h00 = elevations[vertex];
            const h10 = elevations[vertex + 1];
            const h01 = elevations[vertex + stride];
            const h11 = elevations[vertex + stride + 1];
            includeEdge(x0, y0, h00, x1, y0, h10);
            includeEdge(x0, y1, h01, x1, y1, h11);
            includeEdge(x0, y0, h00, x0, y1, h01);
            includeEdge(x1, y0, h10, x1, y1, h11);
            if (diagonals[row * width + col] === 0) {
                includeEdge(x0, y0, h00, x1, y1, h11);
            } else {
                includeEdge(x1, y0, h10, x0, y1, h01);
            }
        }
    }
    return peak;
}
