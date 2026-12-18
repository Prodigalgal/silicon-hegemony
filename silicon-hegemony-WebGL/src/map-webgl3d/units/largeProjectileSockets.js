import { Matrix4, Vector3 } from 'three';
import { SITE_ASSET_IDS } from '../../assets/artAssetContracts.js';

const instance = new Matrix4();
const point = new Vector3();

// Read the exact instance submitted by the renderer, including its interpolated
// pose, non-uniform model scale and any parent transform. Return a snapshot.
function worldSocket(mesh, index, shotId) {
    const sockets = mesh?.geometry?.userData?.projectileSockets;
    if (!sockets?.length || !Number.isInteger(index) || index < 0 || index >= mesh.count) return null;
    for (let node = mesh; node; node = node.parent) {
        if (!node.visible) return null;
    }
    const local = sockets[(shotId >>> 0) % sockets.length]?.point;
    if (!local) return null;
    mesh.getMatrixAt(index, instance);
    if (instance.determinant() === 0) return null;
    mesh.updateWorldMatrix(true, false);
    const { x, y, z } = point.fromArray(local).applyMatrix4(instance).applyMatrix4(mesh.matrixWorld);
    return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, y, z } : null;
}

function siteSocket(layer, id, shotId) {
    if (!layer) return null;
    const aa = layer._aaMgAnchors?.findIndex(a => a.siteId === id && !a.isConstructing);
    if (aa >= 0) return worldSocket(layer._aaMgBarrelMesh, aa, shotId);
    const sam = layer._samSiteAnchors?.findIndex(a => a.siteId === id && !a.isConstructing);
    if (sam >= 0) return worldSocket(layer._samPodMesh, sam, shotId);
    // The animated silo rail is underground. The exposed opening stays fixed
    // as the cover slides off, so use the static building's own transform.
    const silo = layer._assetBuckets?.get(SITE_ASSET_IDS.MISSILE_SILO);
    const index = silo?.sites?.findIndex(s => s.id === id && s.status !== 'constructing');
    return worldSocket(silo?.naturalMesh, index, shotId);
}

export function resolveLargeSocket(runtime, source, shotId) {
    if (!runtime || !source) return null;
    if (source.siteId != null) return siteSocket(runtime.worldSitesLayer, source.siteId, shotId);
    if (source.sortieId != null) {
        const layer = runtime.sandboxConvoysLayer;
        const index = layer?._prevSortieState?.get(source.sortieId)?.instanceIndex;
        return worldSocket(layer?.droneTrimMesh, index, shotId);
    }
    if (source.formationId != null && runtime.unitsLayer?.renderedFormationIds?.has(source.formationId)) {
        for (const bucket of Object.values(runtime.unitsLayer.buckets)) {
            if (bucket.family !== 'naval' && bucket.family !== 'aircraft') continue;
            const index = bucket.formations?.findIndex(f => f.id === source.formationId);
            if (index >= 0) {
                return worldSocket(bucket.control, index, shotId)
                    ?? worldSocket(bucket.secondary, index, shotId)
                    ?? worldSocket(bucket.primary, index, shotId);
            }
        }
    }
    return null;
}
