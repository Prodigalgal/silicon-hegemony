import * as THREE from 'three';
import { getTerrainElevation, planeToWorld } from '../webglSandtableLayout.js';
import { computeQuadraticControlPoint, sampleQuadraticBezier } from '@silicon-hegemony/core/strategic/strategicMapProjection.js';

const MAX_CONTRAILS = 12;

function createGradientContrailLine(points, tailRgb, midRgb, headRgb, opacity, renderOrder) {
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const n = points.length;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1) {
        const u = n > 1 ? i / (n - 1) : 1;
        let r;
        let g;
        let b;
        if (u < 0.62) {
            const f = u / 0.62;
            r = tailRgb[0] + (midRgb[0] - tailRgb[0]) * f;
            g = tailRgb[1] + (midRgb[1] - tailRgb[1]) * f;
            b = tailRgb[2] + (midRgb[2] - tailRgb[2]) * f;
        } else {
            const f = (u - 0.62) / 0.38;
            r = midRgb[0] + (headRgb[0] - midRgb[0]) * f;
            g = midRgb[1] + (headRgb[1] - midRgb[1]) * f;
            b = midRgb[2] + (headRgb[2] - midRgb[2]) * f;
        }
        colors[i * 3] = r;
        colors[i * 3 + 1] = g;
        colors[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const mat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity,
        depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.renderOrder = renderOrder;
    return line;
}

export function triggerStrategicMissileEvent(vfxManager, {
    kind = 'strategic_impact',
    sourceTerritoryId = null,
    targetTerritoryId = null,
    interceptorTerritoryIds = [],
    regionsById = {},
    regionElevById = {},
    elapsedSec = 0,
} = {}) {
    const dstReg = targetTerritoryId ? regionsById?.[targetTerritoryId] : null;
    if (!dstReg) {
        return false;
    }
    const srcReg = (sourceTerritoryId && regionsById?.[sourceTerritoryId]) ? regionsById[sourceTerritoryId] : null;
    const yDst = regionElevById?.[dstReg.id] ?? getTerrainElevation(dstReg);
    const ySrc = srcReg ? (regionElevById?.[srcReg.id] ?? getTerrainElevation(srcReg)) : (yDst + 0.4);
    const srcPlane = srcReg ? [srcReg.planeX, srcReg.planeY] : [dstReg.planeX - 0.04, dstReg.planeY - 0.03];
    const dstPlane = [dstReg.planeX, dstReg.planeY];
    const [sxW, , szW] = planeToWorld(srcPlane[0], srcPlane[1], ySrc);
    const [dxW, , dzW] = planeToWorld(dstPlane[0], dstPlane[1], yDst);
    const worldSpan = Math.max(3.5, Math.hypot(dxW - sxW, dzW - szW));
    const arcPeak = Math.max(4.8, Math.min(13.5, worldSpan * 0.42));
    const ctrl = computeQuadraticControlPoint(srcPlane[0], srcPlane[1], dstPlane[0], dstPlane[1], 0.06);

    const steps = 24;
    const arcPts = [];
    for (let i = 0; i <= steps; i += 1) {
        const u = i / steps;
        const p2 = sampleQuadraticBezier(srcPlane, ctrl, dstPlane, u);
        const yGround = ySrc + (yDst - ySrc) * u;
        const yArc = yGround + 0.16 + Math.sin(u * Math.PI) * arcPeak;
        const [wx, , wz] = planeToWorld(p2[0], p2[1], 0);
        arcPts.push(new THREE.Vector3(wx, yArc, wz));
    }

    const trailGroup = new THREE.Group();
    const isIntercept = kind === 'missile_intercepted';
    const isLaunch = kind === 'missile_launched';
    const endIdx = isIntercept
        ? Math.max(4, Math.floor(steps * 0.72))
        : (isLaunch ? Math.max(4, Math.floor(steps * 0.48)) : steps);

    const primaryLine = createGradientContrailLine(
        arcPts.slice(0, endIdx + 1),
        [0.54, 0.58, 0.64],
        isIntercept ? [0.98, 0.74, 0.24] : (isLaunch ? [0.98, 0.84, 0.30] : [0.98, 0.50, 0.16]),
        [1.0, 0.97, 0.86],
        isLaunch ? 0.76 : 0.90,
        21,
    );
    trailGroup.add(primaryLine);

    if (isLaunch) {
        for (let i = 0; i < 10; i += 1) {
            const ang = (i / 10) * Math.PI * 2;
            const spd = 0.55 + Math.random() * 0.8;
            vfxManager.spawnParticle({
                x: sxW,
                y: ySrc + 0.25,
                z: szW,
                vx: Math.cos(ang) * spd,
                vy: 1.2 + Math.random() * 1.1,
                vz: Math.sin(ang) * spd,
                maxLife: 0.72 + Math.random() * 0.35,
                size: i % 3 === 0 ? 3.2 : 2.2,
                r: i % 3 === 0 ? 0.78 : 1.0,
                g: i % 3 === 0 ? 0.80 : 0.78,
                b: i % 3 === 0 ? 0.84 : 0.32,
                isSmoke: i % 3 === 0,
            });
        }
    } else if (isIntercept) {
        const interceptPt = arcPts[endIdx];
        const samId = (interceptorTerritoryIds || []).find((id) => regionsById?.[id]);
        const samReg = samId ? regionsById[samId] : dstReg;
        const ySam = regionElevById?.[samReg.id] ?? getTerrainElevation(samReg);
        const [ixW, , izW] = planeToWorld(samReg.planeX, samReg.planeY, ySam);

        const samPts = [];
        for (let s = 0; s <= 8; s += 1) {
            const t = s / 8;
            const bow = Math.sin(t * Math.PI) * 0.8;
            samPts.push(new THREE.Vector3(
                ixW + (interceptPt.x - ixW) * t,
                (ySam + 0.25) + (interceptPt.y - (ySam + 0.25)) * t + bow,
                izW + (interceptPt.z - izW) * t,
            ));
        }
        const samLine = createGradientContrailLine(
            samPts,
            [0.16, 0.56, 0.78],
            [0.36, 0.86, 0.98],
            [0.94, 0.99, 1.0],
            0.94,
            22,
        );
        trailGroup.add(samLine);

        // 高空防空拦截双正交爆轰波纹 + 雷达电离火花
        const burstSpecs = [
            { color: 0x38bdf8, rx: Math.PI * 0.35, maxScale: 2.3, durationSec: 0.95, opacity: 0.90 },
            { color: 0xe0f2fe, rx: Math.PI * 0.85, maxScale: 1.75, durationSec: 0.78, opacity: 0.82 },
        ];
        burstSpecs.forEach((spec, bIdx) => {
            const burstGeo = new THREE.RingGeometry(0.45, 0.68, 32);
            const burstMat = new THREE.MeshBasicMaterial({
                color: spec.color,
                transparent: true,
                opacity: spec.opacity,
                depthWrite: false,
                side: THREE.DoubleSide,
                blending: THREE.AdditiveBlending,
            });
            const burstMesh = new THREE.Mesh(burstGeo, burstMat);
            burstMesh.position.copy(interceptPt);
            burstMesh.rotation.set(spec.rx, elapsedSec + bIdx * 0.9, 0);
            burstMesh.renderOrder = 22;
            vfxManager.shockwavesGroup.add(burstMesh);
            vfxManager.shockwaveRings.set(`intercept:${targetTerritoryId}:${bIdx}:${Math.round(elapsedSec * 100)}:${vfxManager.shockwaveRings.size}`, {
                mesh: burstMesh,
                startedAtSec: elapsedSec,
                durationSec: spec.durationSec,
                minScale: 0.28,
                maxScale: spec.maxScale,
                baseOpacity: spec.opacity,
                scale3d: true,
            });
        });

        for (let i = 0; i < 18; i += 1) {
            const phi = Math.acos(1 - 2 * ((i + 0.5) / 18));
            const theta = Math.PI * (1 + Math.sqrt(5)) * i;
            const spd = 1.4 + Math.random() * 1.4;
            const isGold = i % 4 === 0;
            vfxManager.spawnParticle({
                x: interceptPt.x,
                y: interceptPt.y,
                z: interceptPt.z,
                vx: Math.sin(phi) * Math.cos(theta) * spd,
                vy: Math.cos(phi) * spd,
                vz: Math.sin(phi) * Math.sin(theta) * spd,
                maxLife: 0.65 + Math.random() * 0.30,
                size: isGold ? 2.8 : 2.3,
                r: isGold ? 1.0 : 0.42,
                g: isGold ? 0.86 : 0.90,
                b: isGold ? 0.35 : 1.0,
                isSmoke: false,
            });
        }
    } else {
        // strategic_impact: 地面核/常规战略弹着点双环冲击波 + 烈焰烟柱
        const ringColors = [0xef4444, 0xf59e0b];
        ringColors.forEach((hex, rIdx) => {
            const ringGeo = new THREE.RingGeometry(0.62, 0.92, 42);
            ringGeo.rotateX(-Math.PI / 2);
            const ringMat = new THREE.MeshBasicMaterial({
                color: hex,
                transparent: true,
                opacity: 0.85,
                depthWrite: false,
                side: THREE.DoubleSide,
                blending: THREE.AdditiveBlending,
            });
            const ringMesh = new THREE.Mesh(ringGeo, ringMat);
            ringMesh.position.set(dxW, yDst + 0.12 + rIdx * 0.04, dzW);
            ringMesh.renderOrder = 19;
            vfxManager.shockwavesGroup.add(ringMesh);
            vfxManager.shockwaveRings.set(`impact:${targetTerritoryId}:${rIdx}:${Math.round(elapsedSec * 100)}:${vfxManager.shockwaveRings.size}`, {
                mesh: ringMesh,
                startedAtSec: elapsedSec + rIdx * 0.08,
                durationSec: 1.25,
                minScale: 0.35,
                maxScale: 3.1 - rIdx * 0.6,
                baseOpacity: 0.85,
            });
        });

        for (let i = 0; i < 22; i += 1) {
            const ang = (i / 22) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
            const spd = 0.8 + Math.random() * 1.5;
            const smoke = i % 3 === 0;
            vfxManager.spawnParticle({
                x: dxW + Math.cos(ang) * 0.25,
                y: yDst + 0.18,
                z: dzW + Math.sin(ang) * 0.25,
                vx: Math.cos(ang) * spd,
                vy: smoke ? (1.1 + Math.random() * 0.9) : (0.9 + Math.random() * 1.3),
                vz: Math.sin(ang) * spd,
                maxLife: smoke ? 1.35 : 0.78,
                size: smoke ? 3.8 : 2.9,
                r: smoke ? 0.35 : 1.0,
                g: smoke ? 0.36 : 0.54,
                b: smoke ? 0.40 : 0.18,
                isSmoke: smoke,
            });
        }
    }

    vfxManager.contrailsGroup.add(trailGroup);
    vfxManager.missileContrails.push({
        group: trailGroup,
        startedAtSec: elapsedSec,
        durationSec: isLaunch ? 2.6 : 4.6,
    });
    while (vfxManager.missileContrails.length > MAX_CONTRAILS) {
        const oldest = vfxManager.missileContrails.shift();
        vfxManager.contrailsGroup.remove(oldest.group);
        oldest.group.traverse((obj) => {
            obj.geometry?.dispose?.();
            obj.material?.dispose?.();
        });
    }
    return true;
}

export function stepMissileContrails(vfxManager, elapsedSec) {
    for (let i = vfxManager.missileContrails.length - 1; i >= 0; i -= 1) {
        const item = vfxManager.missileContrails[i];
        const progress = (elapsedSec - item.startedAtSec) / item.durationSec;
        if (progress >= 1) {
            vfxManager.contrailsGroup.remove(item.group);
            item.group.traverse((obj) => {
                obj.geometry?.dispose?.();
                obj.material?.dispose?.();
            });
            vfxManager.missileContrails.splice(i, 1);
        } else {
            const remain = Math.max(0, 1 - Math.max(0, progress));
            const alphaFactor = Math.pow(remain, 1.35);
            item.group.traverse((obj) => {
                if (obj.material && typeof obj.material.opacity === 'number') {
                    if (obj.material.userData.__baseOpacity === undefined) {
                        obj.material.userData.__baseOpacity = obj.material.opacity;
                    }
                    obj.material.opacity = obj.material.userData.__baseOpacity * alphaFactor;
                }
            });
        }
    }
}

export function triggerAirNavalEvent(vfxManager, {
    kind = 'air_strike_impact',
    sourceTerritoryId = null,
    targetTerritoryId = null,
    interceptorTerritoryIds = [],
    regionsById = {},
    regionElevById = {},
    elapsedSec = 0,
} = {}) {
    const dstReg = targetTerritoryId ? regionsById?.[targetTerritoryId] : null;
    if (!dstReg) return false;
    const yDst = regionElevById?.[dstReg.id] ?? getTerrainElevation(dstReg);
    const [dxW, , dzW] = planeToWorld(dstReg.planeX, dstReg.planeY, yDst);

    if (kind === 'air_intercepted') {
        return vfxManager.triggerStrategicMissileEvent({
            kind: 'missile_intercepted',
            sourceTerritoryId,
            targetTerritoryId,
            interceptorTerritoryIds,
            regionsById,
            regionElevById,
            elapsedSec,
        });
    }
    if (kind === 'air_strike_impact') {
        return vfxManager.triggerStrategicMissileEvent({
            kind: 'strategic_impact',
            sourceTerritoryId,
            targetTerritoryId,
            regionsById,
            regionElevById,
            elapsedSec,
        });
    }

    const isNaval = kind.startsWith('naval');
    const isLanding = kind === 'amphibious_landing';
    const ringHex = kind === 'air_superiority_established'
        ? 0x38bdf8
        : (isLanding ? 0xf43f5e : (kind === 'naval_blockade_active' ? 0x6366f1 : 0x06b6d4));
    const ringGeo = new THREE.RingGeometry(0.55, 0.85, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
        color: ringHex,
        transparent: true,
        opacity: 0.86,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.set(dxW, yDst + (isNaval ? 0.14 : 0.35), dzW);
    ringMesh.renderOrder = 20;
    vfxManager.shockwavesGroup.add(ringMesh);
    vfxManager.shockwaveRings.set(`airnaval:${kind}:${targetTerritoryId}:${Math.round(elapsedSec * 100)}:${vfxManager.shockwaveRings.size}`, {
        mesh: ringMesh,
        startedAtSec: elapsedSec,
        durationSec: 1.15,
        minScale: 0.4,
        maxScale: isLanding ? 2.9 : 2.4,
        baseOpacity: 0.86,
    });

    for (let i = 0; i < 14; i += 1) {
        const ang = (i / 14) * Math.PI * 2;
        const spd = 0.7 + Math.random() * 1.1;
        vfxManager.spawnParticle({
            x: dxW + Math.cos(ang) * 0.25,
            y: yDst + (isNaval ? 0.2 : 0.42),
            z: dzW + Math.sin(ang) * 0.25,
            vx: Math.cos(ang) * spd,
            vy: isNaval ? 1.1 : 1.4,
            vz: Math.sin(ang) * spd,
            maxLife: 0.75,
            size: 2.4,
            r: isLanding ? 0.98 : (isNaval ? 0.22 : 0.28),
            g: isLanding ? 0.32 : (isNaval ? 0.78 : 0.74),
            b: isLanding ? 0.45 : 0.98,
            isSmoke: false,
        });
    }
    return true;
}
