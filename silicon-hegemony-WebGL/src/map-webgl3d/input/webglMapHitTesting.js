import { LAND_SEAM_BASE_Y, planeToWorld, SEA_LEVEL_Y, worldToPlane } from '../webglSandtableLayout.js';
import { pickTileAtPlane } from '@silicon-hegemony/core/game/tactical/tacticalTileState.js';
import { pickCampaignRegionAtPlane } from '@silicon-hegemony/core/strategic/strategicMapProjection.js';
import { getBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { findHoveredWorldSite } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';

export function pickPlaneAtScreen(runtime, sx, sy) {
    const ndcX = (sx / Math.max(1, runtime.width)) * 2 - 1;
    const ndcY = -(sy / Math.max(1, runtime.height)) * 2 + 1;
    if (runtime.terrainMesh) {
        runtime.raycaster.setFromCamera({ x: ndcX, y: ndcY }, runtime.cameraCtrl.camera);
        const hits = runtime.raycaster.intersectObject(runtime.terrainMesh, false);
        if (hits.length > 0 && hits[0].point) {
            const [px, py] = worldToPlane(hits[0].point.x, hits[0].point.z);
            if (px >= 0 && px <= 1 && py >= 0 && py <= 1) {
                return [Number(px.toFixed(5)), Number(py.toFixed(5))];
            }
        }
    }
    const plane = runtime.cameraCtrl.raycastPlane(ndcX, ndcY);
    if (plane && plane[0] >= 0 && plane[0] <= 1 && plane[1] >= 0 && plane[1] <= 1) {
        return [Number(plane[0].toFixed(5)), Number(plane[1].toFixed(5))];
    }
    return null;
}

export function pickTileAtScreen(runtime, sx, sy) {
    if (!runtime.isTacticalTileMesh) return null;
    const ndcX = (sx / Math.max(1, runtime.width)) * 2 - 1;
    const ndcY = -(sy / Math.max(1, runtime.height)) * 2 + 1;
    if (runtime.terrainMesh) {
        runtime.raycaster.setFromCamera({ x: ndcX, y: ndcY }, runtime.cameraCtrl.camera);
        const hits = runtime.raycaster.intersectObject(runtime.terrainMesh, false);
        if (hits.length > 0 && hits[0].face) {
            const attr = runtime.terrainMesh.geometry.getAttribute('aRegionIndex');
            if (attr) {
                const tIdx = Math.round(attr.getX(hits[0].face.a));
                if (runtime.tileIds[tIdx]) return runtime.tileIds[tIdx];
            }
        }
    }
    const plane = runtime.cameraCtrl.raycastPlane(ndcX, ndcY);
    return plane ? (pickTileAtPlane(runtime.state.data?.campaignMap, plane[0], plane[1])?.id ?? null) : null;
}

export function pickRegionAtScreen(runtime, sx, sy) {
    if (runtime.isTacticalTileMesh) {
        const tid = pickTileAtScreen(runtime, sx, sy);
        if (tid) {
            return runtime.state.data?.campaignMap?.tilesById?.[tid]?.stateId ?? null;
        }
    }
    const ndcX = (sx / Math.max(1, runtime.width)) * 2 - 1;
    const ndcY = -(sy / Math.max(1, runtime.height)) * 2 + 1;
    if (runtime.terrainMesh) {
        runtime.raycaster.setFromCamera({ x: ndcX, y: ndcY }, runtime.cameraCtrl.camera);
        const hits = runtime.raycaster.intersectObject(runtime.terrainMesh, false);
        if (hits.length > 0 && hits[0].face) {
            const attr = runtime.terrainMesh.geometry.getAttribute('aRegionIndex');
            if (attr) {
                const rIdx = Math.round(attr.getX(hits[0].face.a));
                if (runtime.regionIds[rIdx]) return runtime.regionIds[rIdx];
            }
        }
    }
    const plane = runtime.cameraCtrl.raycastPlane(ndcX, ndcY);
    return plane ? pickCampaignRegionAtPlane(runtime.state.data?.campaignMap, plane[0], plane[1]) : null;
}

export function pickFlagAtScreen(runtime, sx, sy) {
    for (let i = runtime.flagHitBoxes.length - 1; i >= 0; i -= 1) {
        const b = runtime.flagHitBoxes[i];
        if (sx >= b.x - 4 && sx <= b.x + b.w + 4 && sy >= b.y - 4 && sy <= b.y + b.h + 4) {
            return b;
        }
    }
    return null;
}

export function pickBubbleAtScreen(runtime, sx, sy) {
    const boxes = runtime.bubbleHitBoxes || [];
    for (let i = boxes.length - 1; i >= 0; i -= 1) {
        const b = boxes[i];
        if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) {
            return b;
        }
    }
    return null;
}

export function resolveLiveBattlefieldSim(runtime) {
    return runtime?.state?.battlefieldSim
        || getBattlefieldSimulation(runtime?.state?.data?.battlefieldSessionId)
        || null;
}

export function pickSiteAtScreen(runtime, sx, sy, plane, opts = {}) {
    const camera = runtime.cameraCtrl?.camera;
    if (runtime.worldSitesLayer && runtime.raycaster && camera) {
        const width = runtime.width || runtime.renderer?.domElement?.clientWidth || 1280;
        const height = runtime.height || runtime.renderer?.domElement?.clientHeight || 720;
        runtime.raycaster.setFromCamera({ x: sx * 2 / width - 1, y: 1 - sy * 2 / height }, camera);
        const building = runtime.worldSitesLayer.pickSite(runtime.raycaster);
        if (building || !plane) return building;
        // 原始/早期建筑模型较小或未进入实例桶时，退回按平面落点+建筑 footprint 拾取，
        // 保证任何时代的建筑都能被点击查看详情。
        const data = runtime.state.data;
        const hovered = findHoveredWorldSite(data?.worldSites, plane[0], plane[1], {
            campaignMap: data?.campaignMap,
            extraMarginWorld: 0,
            includeUnbuiltCity: Boolean(opts.includeUnbuiltCity),
            getSiteEraIndex: (site) => getFactionEraIndex(data?.factions?.[site.ownerFactionId], 3),
        });
        if (hovered) return hovered;
        const siteId = runtime.siteGroundworks?.findAirfieldAt(...plane);
        return siteId ? data?.worldSites?.byId?.[siteId] ?? null : null;
    }
    if (!plane) return null;
    const data = runtime.state.data;
    return findHoveredWorldSite(data?.worldSites, plane[0], plane[1], {
        campaignMap: data?.campaignMap,
        extraMarginWorld: 0,
        includeUnbuiltCity: Boolean(opts.includeUnbuiltCity),
        getSiteEraIndex: (site) => getFactionEraIndex(data?.factions?.[site.ownerFactionId], 3),
    });
}

export function pickCaptainCorpsAtScreen(runtime, sx, sy) {
    const sim = resolveLiveBattlefieldSim(runtime);
    const camera = runtime?.cameraCtrl || runtime?.camera;
    if (!sim?.corpsById || !camera || typeof camera.projectWorldToScreen !== 'function') return null;
    const width = runtime.width || runtime.renderer?.domElement?.clientWidth || 1280;
    const height = runtime.height || runtime.renderer?.domElement?.clientHeight || 720;
    const sampleElev = typeof runtime.sampleSurfaceElev === 'function' ? runtime.sampleSurfaceElev : null;
    let bestCorpsId = null;
    let bestDistSq = 28 * 28;

    sim.corpsById.forEach((corps) => {
        if (!corps || corps.captainIdx < 0 || !sim.alive[corps.captainIdx]) return;
        const capX = sim.x[corps.captainIdx];
        const capY = sim.y[corps.captainIdx];
        const rawElev = sampleElev ? sampleElev(capX, capY) : LAND_SEAM_BASE_Y;
        const elev = Number.isFinite(rawElev) ? Math.max(SEA_LEVEL_Y, rawElev) : LAND_SEAM_BASE_Y;
        const [wx, wy, wz] = planeToWorld(capX, capY, elev + 0.40);
        const pt = camera.projectWorldToScreen(wx, wy, wz, width, height);
        if (!pt?.visible) return;
        const dx = pt.x - sx;
        const dy = pt.y - sy;
        const d2 = dx * dx + dy * dy;
        if (d2 <= bestDistSq) {
            bestDistSq = d2;
            bestCorpsId = corps.id;
        }
    });
    return bestCorpsId;
}

export function pickUnitAtScreen(runtime, sx, sy) {
    const sim = resolveLiveBattlefieldSim(runtime);
    const camera = runtime.cameraCtrl?.camera;
    const units = runtime.voxelUnitsLayer;
    if (!sim || !camera || !units) return null;
    const width = runtime.width || runtime.renderer?.domElement?.clientWidth || 1280;
    const height = runtime.height || runtime.renderer?.domElement?.clientHeight || 720;
    runtime.raycaster.setFromCamera({ x: sx * 2 / width - 1, y: 1 - sy * 2 / height }, camera);
    return units.pickUnit(runtime.raycaster, sim);
}

export function pickFormationAtScreen(runtime, sx, sy) {
    const camera = runtime.cameraCtrl?.camera;
    if (!camera || !runtime.unitsLayer?.renderedFormationIds.size) return null;
    const width = runtime.width || runtime.renderer?.domElement?.clientWidth || 1280;
    const height = runtime.height || runtime.renderer?.domElement?.clientHeight || 720;
    runtime.raycaster.setFromCamera({ x: sx * 2 / width - 1, y: 1 - sy * 2 / height }, camera);
    return runtime.unitsLayer.pickFormation(runtime.raycaster);
}
