import { activeMapSmoke } from '@silicon-hegemony/core/game/mapSmokeItem.js';
import { getTerrainElevation, planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';

// One still, opaque-centered map token per faction. No particle simulation or motion settings dependency.
export function drawMapSmokeScreens(ctx, { factions, simulationTimeMs, campaignMap, regionElevById, camera,
    width, height, visibleTerritoryIds, sampleSurfaceElev }) {
    let drawn = 0;
    for (const faction of Object.values(factions ?? {})) {
        const mark = activeMapSmoke(faction, simulationTimeMs);
        if (!mark || (visibleTerritoryIds && !visibleTerritoryIds.has(mark.territoryId))) continue;
        const region = campaignMap?.regionsById?.[mark.territoryId];
        if (!region || !Number.isFinite(region.planeX) || !Number.isFinite(region.planeY)) continue;
        const { planeX: x, planeY: y } = region;
        const elev = sampleSurfaceElev?.(x, y) ?? regionElevById?.[mark.territoryId] ?? getTerrainElevation(region);
        const r = Math.min(0.027, 0.18 / Math.sqrt(Math.max(1, campaignMap.regionCount ?? 48)));
        const project = (px, py) => camera.projectWorldToScreen(planeXToWorldX(px), elev + 0.12, planeYToWorldZ(py), width, height, {});
        const p = project(x, y), u = project(x + r, y), v = project(x, y + r);
        if (!p?.visible || !u?.visible || !v?.visible) continue;
        const ux = u.x - p.x, uy = u.y - p.y, vx = v.x - p.x, vy = v.y - p.y;
        if (!Number.isFinite(ux * vy - vx * uy) || Math.abs(ux * vy - vx * uy) < 0.5) continue;
        ctx.save();
        ctx.transform(ux, uy, vx, vy, p.x, p.y);
        const veil = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        veil.addColorStop(0, '#c6ced5');
        veil.addColorStop(0.63, '#8996a2');
        veil.addColorStop(0.81, 'rgba(109,126,140,0.84)');
        veil.addColorStop(1, 'rgba(109,126,140,0)');
        ctx.fillStyle = veil;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
        drawn++;
    }
    return drawn;
}
