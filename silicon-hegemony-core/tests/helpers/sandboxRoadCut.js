import { getBaseMapRaster, withSandboxTerrainEdits } from '../../src/game/sovereignty/sovereigntyRaster.js';

export function cutLandRoute(state, x) {
    const raster = getBaseMapRaster(state.campaignMap);
    const startColumn = Math.floor(x * raster.width);
    const edits = { ...state.campaignMap.sandboxTerrainByCell };
    for (let y = 0; y < raster.height; y += 1) {
        for (let column = startColumn; column < startColumn + 3; column += 1) {
            const cell = y * raster.width + column;
            const regionId = raster.regionIds[raster.regionGrid[cell]];
            if (regionId) edits[cell] = { kind: 'water', regionId };
        }
    }
    return { ...state, campaignMap: withSandboxTerrainEdits(state.campaignMap, edits) };
}
