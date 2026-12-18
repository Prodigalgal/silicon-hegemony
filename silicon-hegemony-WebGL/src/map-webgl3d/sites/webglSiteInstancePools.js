import { getSiteModelYaw as getSiteDeterministicYaw, getSiteModelMetrics, getSiteModelOffsetX, hashSiteModelId } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import * as THREE from 'three';
import { commitInstancedRange, getTerrainElevation, planeToWorld, SEA_LEVEL_Y } from '../webglSandtableLayout.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { bindConstructionReveal } from './siteConstructionReveal.js';

export function getSiteDeterministicSeed(site) {
    return ((hashSiteModelId(site) % 10000) / 10000) * Math.PI * 2;
}

function nextPoolCapacity(requiredCount) {
    let cap = 24;
    while (cap < requiredCount) cap *= 2;
    return cap;
}

function createPooledInstancedMesh(geo, mat, capacity, { renderOrder = 0, sharedResources = false, withColor = true } = {}) {
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (withColor) {
        const colAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
        colAttr.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceColor = colAttr;
    }
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    mesh.count = 0;
    mesh.visible = false;
    mesh.userData._capacity = capacity;
    mesh.userData.sharedResources = sharedResources;
    return mesh;
}

export function disposeSubtree(root) {
    root.traverse((obj) => {
        obj.geometry?.dispose?.();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m?.dispose?.());
        else obj.material?.dispose?.();
    });
}

const _siteDummyScratch = new THREE.Object3D();

const _siteColorScratch = new THREE.Color();

const _constructTintColor = new THREE.Color(0xf59e0b);

const _damageTintColor = new THREE.Color(0x1f2937);

export function writeInstancedSiteCategory(mesh, items, {
    campaignMap,
    regionsById,
    regionElevById,
    factions,
    sampleSurfaceElev,
    siteElevCache = null,
    isDenseWorld,
    siteEraOf,
    yOffset = 0,
    preserveBaseColor = false,
}) {
    if (!mesh) return;
    if (!items || items.length === 0) {
        commitInstancedRange(mesh, 0, false);
        return;
    }
    const dummy = _siteDummyScratch;
    const color = _siteColorScratch;
    const cutoff = mesh.geometry.getAttribute('aConstructionCutoff');
    const hasElevSampler = typeof sampleSurfaceElev === 'function';

    for (let i = 0; i < items.length; i += 1) {
        const site = items[i];
        const isDock = site.kind === WORLD_SITE_KINDS.NAVAL_BASE;
        const rotY = getSiteDeterministicYaw(site, campaignMap);
        const metrics = getSiteModelMetrics(site, siteEraOf?.(site));
        const sc = metrics?.scale ?? 0.66;
        const footprintRadius = (metrics?.radius ?? 0.6) * sc;
        let elev;
        let placeElev;
        const cached = (siteElevCache && site.id) ? siteElevCache.get(site.id) : null;
        if (cached && cached.px === site.planeX && cached.py === site.planeY && cached.isDock === isDock
            && cached.footprintRadius === footprintRadius) {
            elev = cached.elev;
            placeElev = cached.placeElev;
        } else {
            const reg = site.regionId ? regionsById?.[site.regionId] : null;
            elev = hasElevSampler ? sampleSurfaceElev(site.planeX, site.planeY) : NaN;
            if (!Number.isFinite(elev)) {
                elev = (site.regionId && regionElevById?.[site.regionId])
                    ?? (reg ? getTerrainElevation(reg, { isDenseWorld }) : 0.65);
            }
            placeElev = sampleSurfaceElev?.siteGrades?.get(site.id)
                ?? (isDock ? Math.max(SEA_LEVEL_Y + 0.14, elev + 0.02) : elev);
            if (siteElevCache && site.id) {
                siteElevCache.set(site.id, { px: site.planeX, py: site.planeY, isDock, footprintRadius, elev, placeElev });
            }
        }
        let [wx, , wz] = planeToWorld(site.planeX, site.planeY, placeElev);
        if (isDock) {
            // 让栈桥主体向蓝海方向探出半个身位（岸堤稳坐沙滩，深木桩/桥墩直插蓝海水中！）
            const seaShift = getSiteModelOffsetX(site, sc);
            wx += Math.cos(rotY) * seaShift;
            wz -= Math.sin(rotY) * seaShift;
        }
        const isConstructing = site.status === 'constructing';
        const progress = isConstructing ? Math.max(0.025, Math.min(1, Number(site.buildProgress) || 0.025)) : 1;
        const sy = metrics?.scaleY ?? sc;
        if (cutoff) cutoff.setX(i, isConstructing ? progress * (metrics?.height ?? sc) / sy : 1000);
        dummy.position.set(wx, placeElev + yOffset, wz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(sc, sy, sc);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);

        if (preserveBaseColor) {
            color.setHex(0xffffff);
        } else {
            const hex = (site.ownerFactionId && factions?.[site.ownerFactionId]?.color) || '#94a3b8';
            color.set(hex);
        }
        const maxHp = Number(site.maxHp) || 260;
        const curHp = Number.isFinite(site.hp) ? site.hp : maxHp;
        if (isConstructing) {
            color.lerp(_constructTintColor, preserveBaseColor ? 0.18 : 0.35);
        } else if (curHp < maxHp - 2) {
            const dmgRatio = Math.max(0, Math.min(1, 1 - curHp / Math.max(1, maxHp)));
            color.lerp(_damageTintColor, 0.22 + dmgRatio * 0.45);
        }
        mesh.setColorAt(i, color);
    }
    commitInstancedRange(mesh, items.length, Boolean(mesh.instanceColor));
    if (cutoff) {
        cutoff.clearUpdateRanges();
        cutoff.addUpdateRange(0, items.length);
        cutoff.needsUpdate = true;
    }
    mesh.boundingSphere = null;
}

export function disposeAssetBucket(siteLayer, bucket) {
    if (!bucket) return;
    const removeAndDispose = (m) => {
        if (!m) return;
        siteLayer.staticGroup.remove(m);
        m.geometry?.dispose?.();
        m.material?.dispose?.();
        m.dispose?.();
    };
    removeAndDispose(bucket.naturalMesh);
    removeAndDispose(bucket.accentMesh);
    removeAndDispose(bucket.glowMesh);
}

export function ensureAssetBucket(siteLayer, assetId, rule, requiredCount, assetRev) {
    let bucket = siteLayer._assetBuckets.get(assetId);
    // 首次创建或资产热替换时，获取一次几何体与材质并持久驻留于 staticGroup（零逐次销毁重绘闪烁！）
    if (!bucket || bucket.assetRev !== assetRev) {
        if (bucket) {
            siteLayer._disposeAssetBucket(bucket);
        }
        const bundle = siteLayer.assetRegistry.acquireGeometryBundle(assetId);
        if (!bundle) {
            siteLayer._assetBuckets.delete(assetId);
            return null;
        }
        const cap = nextPoolCapacity(requiredCount);
        const roughness = rule?.roughness ?? 0.76;
        const metalness = rule?.metalness ?? 0.12;
        const accentRoughness = rule?.accentRoughness ?? 0.48;
        const accentMetalness = rule?.accentMetalness ?? 0.18;
        let naturalMesh = null;
        let accentMesh = null;
        let glowMesh = null;
        if (bundle.natural) {
            const natMat = new THREE.MeshStandardMaterial({
                color: 0xffffff,
                vertexColors: true,
                roughness,
                metalness,
                flatShading: true,
            });
            naturalMesh = createPooledInstancedMesh(bundle.natural, natMat, cap);
            bindConstructionReveal(naturalMesh, cap);
            siteLayer.staticGroup.add(naturalMesh);
        }
        if (bundle.accent) {
            const accMat = new THREE.MeshStandardMaterial({
                color: 0xffffff,
                roughness: accentRoughness,
                metalness: accentMetalness,
                flatShading: true,
            });
            accentMesh = createPooledInstancedMesh(bundle.accent, accMat, cap);
            bindConstructionReveal(accentMesh, cap);
            siteLayer.staticGroup.add(accentMesh);
        }
        if (bundle.glow) {
            const glowMat = new THREE.MeshBasicMaterial({
                color: 0xffffff,
                vertexColors: true,
            });
            glowMesh = createPooledInstancedMesh(bundle.glow, glowMat, cap);
            bindConstructionReveal(glowMesh, cap);
            siteLayer.staticGroup.add(glowMesh);
        }
        bucket = { assetId, assetRev, capacity: cap, naturalMesh, accentMesh, glowMesh };
        siteLayer._assetBuckets.set(assetId, bucket);
        return bucket;
    }
    // 容量不足时原地倍增 InstancedMesh 容量（直接复用既有 geometry 与 material，零着色器重编译！）
    if (requiredCount > bucket.capacity) {
        const nextCap = nextPoolCapacity(requiredCount);
        const grow = (oldMesh) => {
            if (!oldMesh) return null;
            const nextMesh = createPooledInstancedMesh(oldMesh.geometry, oldMesh.material, nextCap);
            bindConstructionReveal(nextMesh, nextCap);
            siteLayer.staticGroup.remove(oldMesh);
            oldMesh.dispose?.();
            siteLayer.staticGroup.add(nextMesh);
            return nextMesh;
        };
        bucket.naturalMesh = grow(bucket.naturalMesh);
        bucket.accentMesh = grow(bucket.accentMesh);
        bucket.glowMesh = grow(bucket.glowMesh);
        bucket.capacity = nextCap;
    }
    return bucket;
}

export function ensureSharedPooledMesh(siteLayer, fieldName, geo, mat, requiredCount, { renderOrder = 0, withColor = true } = {}) {
    let mesh = siteLayer[fieldName];
    if (!mesh || mesh.userData._capacity < requiredCount) {
        const cap = nextPoolCapacity(requiredCount);
        const nextMesh = createPooledInstancedMesh(geo, mat, cap, {
            renderOrder,
            sharedResources: true,
            withColor,
        });
        if (mesh) {
            siteLayer.staticGroup.remove(mesh);
            mesh.dispose?.();
        }
        siteLayer.staticGroup.add(nextMesh);
        siteLayer[fieldName] = nextMesh;
        mesh = nextMesh;
    }
    return mesh;
}
