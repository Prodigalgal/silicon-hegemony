import { METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';

const coastFields = new WeakMap();

function getCoastField(raster) {
    const cached = coastFields.get(raster);
    if (cached) return cached;
    const { width, height, regionGrid } = raster;
    const stepX = METRES_PER_WORLD_UNIT * SANDTABLE_WORLD_W / width;
    const stepY = METRES_PER_WORLD_UNIT * SANDTABLE_WORLD_H / height;
    const diagonal = Math.hypot(stepX, stepY);
    const distances = new Float32Array(regionGrid.length);
    for (let y = 0; y < height; y += 1) {
        const row = y * width;
        for (let x = 0; x < width; x += 1) {
            const i = row + x;
            distances[i] = regionGrid[i] >= 0 ? 0 : Math.min(
                (x + 0.5) * stepX, (width - x - 0.5) * stepX, (y + 0.5) * stepY, (height - y - 0.5) * stepY,
                x > 0 ? distances[i - 1] + stepX : Infinity,
                y > 0 ? distances[i - width] + stepY : Infinity,
                x > 0 && y > 0 ? distances[i - width - 1] + diagonal : Infinity,
                x + 1 < width && y > 0 ? distances[i - width + 1] + diagonal : Infinity,
            );
        }
    }
    for (let y = height - 1; y >= 0; y -= 1) {
        for (let x = width - 1; x >= 0; x -= 1) {
            const i = y * width + x;
            distances[i] = Math.min(distances[i],
                x + 1 < width ? distances[i + 1] + stepX : Infinity,
                y + 1 < height ? distances[i + width] + stepY : Infinity,
                x + 1 < width && y + 1 < height ? distances[i + width + 1] + diagonal : Infinity,
                x > 0 && y + 1 < height ? distances[i + width - 1] + diagonal : Infinity);
        }
    }
    const field = { distances, diagonal, rasters: new Map() };
    coastFields.set(raster, field);
    return field;
}

export function getSeaClearanceRaster(raster, clearanceMetres) {
    if (!(clearanceMetres > 0)) return raster;
    const field = getCoastField(raster);
    const key = Math.ceil(clearanceMetres);
    let buffered = field.rasters.get(key);
    if (!buffered) {
        // Conservatively cover each full raster cell, including its corners.
        const threshold = key * 1.085 + field.diagonal;
        const regionGrid = raster.regionGrid.map((region, i) => region < 0 && field.distances[i] < threshold ? 0 : region);
        buffered = { ...raster, regionGrid };
        field.rasters.set(key, buffered);
    }
    return buffered;
}
