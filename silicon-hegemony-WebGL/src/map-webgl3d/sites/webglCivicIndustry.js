import { Color, Matrix4, Vector3 } from 'three';
import { civicConstructionPaused } from '@silicon-hegemony/core/game/civicPrerequisites.js';
import { getSiteModelMetrics } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eras/eraIndex.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';

const KINDS = new Set(['smelter', 'machine_works', 'rail_works']);
const CAP = 64;
const INACTIVE = 0xa8a39a, WAIT = 0xca8744, ACTIVE = 0x82ab7d, WORK = 0xc6a361;
const clamp = value => Math.max(0, Math.min(1, value));
const color = new Color();
const matrix = new Matrix4();
const vector = new Vector3();

export function civicIndustryDisplayState(data, site) {
    const progress = clamp(site.buildProgress ?? 0);
    const operational = site.status === 'operational' && (site.hp ?? 1) > 0 && !site.decommission
        && !(Number.isFinite(site.maxHp) && site.hp < site.maxHp * .5)
        && !site.disabled && site.operational !== false;
    if (site.status === 'constructing') {
        return { phase: civicConstructionPaused(data, site) ? 'waiting' : 'building', progress };
    }
    if (!operational || site.civilDispatch?.mode === 'paused') return { phase: 'stopped', progress: 1 };
    if (site.kind === 'rail_works') return { phase: 'ready', progress: 1 };
    const sandbox = data?.totalWarSandbox;
    const settlementId = sandbox?.settlements?.byTerritoryId?.[site.regionId];
    const settlement = sandbox?.settlements?.byId?.[settlementId];
    const receipt = settlement?.factionId === site.ownerFactionId
        ? sandbox?.economy?.bySettlementId?.[settlementId]?.productionLines?.factoryAssignments?.[site.id] : null;
    return { phase: (receipt?.output > 0 && receipt?.utilization > 0) ? 'working' : 'ready', progress: 1 };
}

export function syncCivicIndustryVisuals(layer, usedAssetIds, factions) {
    const rows = [];
    for (const assetId of usedAssetIds) {
        const bucket = layer._assetBuckets.get(assetId);
        if (!bucket?.naturalMesh || !bucket.sites?.[0] || !KINDS.has(bucket.sites[0].kind)) continue;
        for (let index = 0; index < bucket.sites.length && rows.length < CAP; index++) {
            const site = bucket.sites[index], base = new Matrix4();
            bucket.naturalMesh.getMatrixAt(index, base);
            const metrics = getSiteModelMetrics(site, getFactionEraIndex(factions?.[site.ownerFactionId], 3));
            rows.push({ id: site.id, bucket, index, base, height: metrics.height / metrics.scaleY });
        }
    }
    layer.civicIndustryRows = rows;
    if (!rows.length) {
        if (layer._civicIndustryMesh) commitInstancedRange(layer._civicIndustryMesh, 0, false);
        return;
    }
    layer._ensureSharedPooledMesh('_civicIndustryMesh', layer._sharedScaffGeo, layer._sharedScaffMat, rows.length * 3);
}

export function civicIndustryPose(site, snapshot, now, still) {
    const { phase, progress } = snapshot;
    if (phase === 'building' || phase === 'waiting') {
        // The hook travels only over progress already booked by the Core.
        // A missing prerequisite never moves, even if the animation clock runs.
        return { x: -.33 + .58 * (still ? .5 : progress), y: .09 + .61 * (still ? .5 : progress), z: .25,
            tint: phase === 'waiting' ? WAIT : WORK, stop: phase === 'waiting' };
    }
    const profile = site.kind === 'smelter' ? { x: .22, y: .22, travel: .072, duration: 4.0, axis: 'y' }
        : site.kind === 'machine_works' ? { x: .23, y: .145, travel: .15, duration: 3.2, axis: 'x' }
            : { x: .21, y: .109, travel: 0, duration: 1, axis: 'x' };
    const stroke = phase === 'working' && !still
        ? (.5 - .5 * Math.cos(now * (Math.PI * 2) / profile.duration)) * profile.travel : 0;
    return { x: profile.x + (profile.axis === 'x' ? stroke : 0), y: profile.y + (profile.axis === 'y' ? stroke : 0),
        z: site.kind === 'rail_works' ? .25 : .283,
        tint: phase === 'working' ? ACTIVE : phase === 'stopped' ? WAIT : INACTIVE, stop: phase === 'stopped' };
}

export function animateCivicIndustryVisuals(layer, { data, now = 0, reducedMotion = false, viewerFactionId } = {}) {
    const mesh = layer._civicIndustryMesh, rows = layer.civicIndustryRows ?? [];
    if (!mesh || !rows.length) return;
    const sites = data?.worldSites?.byId;
    if (!data?.pixelSandboxEnabled || !sites) {
        if (mesh.visible) commitInstancedRange(mesh, 0, false);
        layer.civicIndustryStates = null;
        return;
    }
    const economy = data.totalWarSandbox?.economy;
    const worldRevision = data.worldSites.revision;
    const resolutionTick = Math.floor(now * 4);
    const counts = { working: 0, building: 0, waiting: 0, stopped: 0, ready: 0 };
    let cursor = 0, changed = false;
    for (const row of rows) {
        const site = sites[row.id];
        if (!site || site.status === 'ruined') continue;
        if (row.site !== site || row.worldRevision !== worldRevision || row.economy !== economy || row.tick !== resolutionTick
            || row.viewer !== viewerFactionId) {
            row.site = site; row.worldRevision = worldRevision; row.economy = economy;
            row.tick = resolutionTick; row.viewer = viewerFactionId;
            // Geometry is public. Suppress private production/priority
            // indicators in a foreign territory when a player faction exists.
            row.snapshot = viewerFactionId && site.ownerFactionId !== viewerFactionId
                ? { phase: site.status === 'constructing' ? 'building' : 'ready', progress: clamp(site.buildProgress ?? 0) }
                : civicIndustryDisplayState(data, site);
        }
        const snapshot = row.snapshot;
        counts[snapshot.phase]++;
        if (site.status === 'constructing' && row.cutoff !== snapshot.progress) {
            row.cutoff = snapshot.progress;
            for (const m of [row.bucket.naturalMesh, row.bucket.accentMesh, row.bucket.glowMesh]) {
                const attr = m?.geometry?.getAttribute('aConstructionCutoff');
                if (attr) {
                    attr.setX(row.index, Math.max(.025, snapshot.progress) * row.height);
                    attr.needsUpdate = true;
                }
            }
        }
        const pose = civicIndustryPose(site, snapshot, now, reducedMotion);
        const signature = [pose.x, pose.y, pose.z, pose.tint, pose.stop, cursor].join('|');
        if (signature !== row.signature) {
            row.signature = signature;
            changed = true;
            const part = (x, y, z, w, h, d, tint, roll = 0) => {
                matrix.makeRotationZ(roll).scale(vector.set(w, h, d));
                matrix.setPosition(x, y, z).premultiply(row.base);
                mesh.setMatrixAt(cursor, matrix);
                mesh.setColorAt(cursor++, color.setHex(tint));
            };
            if (pose.stop) {
                part(pose.x, pose.y, pose.z, .134, .03, .043, pose.tint, Math.PI / 5);
                part(pose.x, pose.y, pose.z + .002, .134, .03, .043, pose.tint, -Math.PI / 5);
                part(pose.x, pose.y - .061, pose.z, .082, .021, .058, 0x594838);
            } else {
                part(pose.x, pose.y, pose.z, .114, .032, .107, pose.tint);
                part(pose.x - .045, pose.y + .028, pose.z, .021, .046, .096, pose.tint);
                part(pose.x + .045, pose.y + .028, pose.z, .021, .046, .096, pose.tint);
            }
        } else cursor += 3;
    }
    if (changed || mesh.count !== cursor || mesh.visible !== Boolean(cursor)) commitInstancedRange(mesh, cursor, Boolean(cursor));
    layer.civicIndustryStates = counts;
}

