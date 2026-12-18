import { getSiteConstructionStage } from '@silicon-hegemony/core/game/sovereignty/siteConstructionWork.js';
import { getSiteFootprint } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { commitInstancedRange, planeToWorld } from '../webglSandtableLayout.js';

const MAX_PARTS_PER_SITE = 12;

export function syncConstructionStaging(layer, sites, { campaignMap, siteEraOf }) {
    if (!sites.length) {
        if (layer._scaffMesh) commitInstancedRange(layer._scaffMesh, 0, false);
        return;
    }
    const mesh = layer._ensureSharedPooledMesh('_scaffMesh', layer._sharedScaffGeo, layer._sharedScaffMat,
        sites.length * MAX_PARTS_PER_SITE);
    const transform = layer._dummy;
    const tint = layer._tmpColor;
    let cursor = 0;
    for (const site of sites) {
        const footprint = getSiteFootprint(site, { campaignMap, eraIndex: siteEraOf(site) });
        const base = layer._siteElevCache.get(site.id)?.placeElev;
        if (!footprint || !Number.isFinite(base)) continue;
        const [wx, , wz] = planeToWorld(footprint.x, footprint.y, base);
        const corners = footprint.shape.corners;
        const halfW = Math.max(...corners.map((corner) => Math.abs(corner.x))) * footprint.scale;
        const halfD = Math.max(...corners.map((corner) => Math.abs(corner.z))) * footprint.scale;
        const { cos, sin, height } = footprint;
        const yaw = Math.atan2(sin, cos);
        const beam = Math.max(0.007, Math.min(0.028, height * 0.09));
        const progress = site.buildProgress ?? 0;
        const stage = getSiteConstructionStage(progress);
        const part = (x, y, z, width, rise, depth, color) => {
            transform.position.set(wx + x * cos + z * sin, base + y, wz - x * sin + z * cos);
            transform.rotation.set(0, yaw, 0);
            transform.scale.set(width, rise, depth);
            transform.updateMatrix();
            mesh.setMatrixAt(cursor, transform.matrix);
            mesh.setColorAt(cursor++, tint.setHex(color));
        };
        if (stage === 'foundation') {
            part(0, 0.009, 0, halfW * 1.70, 0.018, halfD * 1.62, 0x7d684c);
            for (const z of [-halfD * 0.65, halfD * 0.65]) part(0, 0.023, z, halfW * 1.7, beam, beam, 0xb8a58c);
            part(halfW * 0.42, 0.055, halfD * 0.57, halfW * 0.35, 0.083, halfD * 0.32, 0x997957);
        } else if (stage === 'frame' || stage === 'enclosure') {
            const platformY = height * (stage === 'frame' ? 0.53 : 0.83);
            for (const x of [-halfW * 0.91, halfW * 0.91]) {
                for (const z of [-halfD * 0.91, halfD * 0.91]) part(x, platformY * 0.55, z, beam, platformY * 1.10, beam, 0x9d7651);
                part(x, platformY, 0, beam, beam, halfD * 1.85, 0xb59b76);
            }
            for (const z of [-halfD * 0.91, halfD * 0.91]) part(0, platformY, z, halfW * 1.86, beam, beam, 0xb59b76);
            if (stage === 'enclosure') {
                part(0, platformY * 0.52, halfD * 0.94, halfW * 1.80, beam * 0.65, halfD * 0.31, 0x64584b);
                part(0, platformY * 0.61, halfD, halfW * 1.80, beam, beam, 0xc19755);
            }
        } else {
            part(-halfW * 0.49, 0.038, halfD * 0.73, halfW * 0.60, 0.065, halfD * 0.24, 0x94734e);
            part(halfW * 0.56, 0.027, halfD * 0.53, halfW * 0.32, 0.048, halfD * 0.32, 0x9a9383);
        }
    }
    commitInstancedRange(mesh, cursor, true);
    mesh.boundingSphere = null;
}
