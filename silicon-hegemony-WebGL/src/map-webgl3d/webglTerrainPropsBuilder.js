/**
 * @file webglTerrainPropsBuilder.js
 * @description 《文明》系列风格立体细致 3D 地貌与自然景观模型合批构造器（InstancedMesh 极低 Draw Call）：
 *              - 多峰雪顶阿尔卑斯式立体山脉群（主峰+侧岭+洁白雪帽）
 *              - 丰茂双层针叶松林 + 蓬松圆冠阔叶树群（自动避让铁路中线与城市中心）
 *              - 平原柔和绿丘与微缩红顶村舍农庄
 *              - 沙漠暖金沙丘台地与绿洲棕榈簇
 *              - 湿地浅水洼与芦苇丛
 *              - 彩色瓦顶城镇楼群 + 铁路红砖站房
 */

import * as THREE from 'three';
import {
    CONTINUOUS_BIOME,
    getBaseMapRaster,
} from '@silicon-hegemony/core/game/sovereignty/sovereigntyRaster.js';
import {
    getSiteWorldRadius,
    hasPhysicalWorldSiteBuilding,
} from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { SEA_LEVEL_Y, getTerrainElevation, planeToWorld, worldToPlane } from './webglSandtableLayout.js';
import { getAirfieldRunwayFootprint, getAirfieldApronFootprint, siteFootprintDistance } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { STRUCTURE_ASSET_IDS, getDefaultArtAssetRegistry } from '../assets/index.js';

function hash01(seed) {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
}

function applyFoliageWindSway(material, windTimeUniform) {
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uWindTime = windTimeUniform;
        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                '#include <common>\nuniform float uWindTime;',
            )
            .replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                #ifdef USE_INSTANCING
                    float windPhase = instanceMatrix[3][0] * 0.58 + instanceMatrix[3][2] * 0.44;
                    float swayWeight = max(0.0, transformed.y - 0.16);
                    transformed.x += sin(uWindTime * 1.85 + windPhase) * 0.095 * swayWeight;
                    transformed.z += cos(uWindTime * 1.42 + windPhase * 1.3) * 0.065 * swayWeight;
                #endif`,
            );
    };
    return material;
}

/**
 * 构建所有自然地貌、城镇、农舍与铁路站房的 3D InstancedMesh 并挂载到目标 group。
 */
export function buildCivTerrainProps({
    group,
    campaignMap = null,
    pixelSandboxEnabled = false,
    worldSites = null,
    sampleSurfaceElev = null,
    sampleSurfaceSlope = null,
    regions = [],
    territories = {},
    tilesById = {},
    tacticalTiles = null,
    regionElevById = {},
    tileElevById = {},
    resolveRegionAnchor,
    scaleMult = 1,
    maxHexOffset = 0.8,
    isDenseWorld = false,
    isDark = false,
}) {
    const dummy = new THREE.Object3D();
    const hasTileMap = !pixelSandboxEnabled && Object.keys(tilesById).length > 0;
    const allTiles = hasTileMap ? Object.values(tilesById) : [];
    const railMap = tacticalTiles?.railByTileId || {};
    const raster = pixelSandboxEnabled && campaignMap ? getBaseMapRaster(campaignMap) : null;

    // 1. 山脉一体化：
    //    - 连续像素沙盒模式（主力模式）：山体 100% 由统一连续地形网格直接隆起生成，彻底停用独立圆锥山峰模型！
    //    - 仅旧版纯平面六角/省界兼容模式保留轻量化山峰地标。
    let mountainEntries = [];
    const propScaleMult = pixelSandboxEnabled ? scaleMult * 0.56 : scaleMult;

    if (!pixelSandboxEnabled && hasTileMap) {
        mountainEntries = allTiles
            .filter((tile) => {
                const k = String(tile?.terrain || '').toUpperCase();
                return (k === 'MOUNTAINS' || k === 'MOUNTAIN') && (!isDenseWorld || (tile.index % 2 === 0));
            })
            .map((tile) => ({
                id: tile.id,
                idx: tile.index || 0,
                planeX: tile.planeX,
                planeY: tile.planeY,
                elev: tileElevById[tile.id] ?? regionElevById[tile.stateId] ?? 1.45,
                hasRail: Boolean(railMap[tile.id]),
            }));
    } else if (!pixelSandboxEnabled) {
        mountainEntries = regions
            .filter((r) => {
                const k = String(r.terrain || '').toUpperCase();
                return k === 'MOUNTAINS' || k === 'MOUNTAIN';
            })
            .map((reg, idx) => ({
                id: reg.id,
                idx,
                planeX: reg.planeX,
                planeY: reg.planeY,
                elev: regionElevById[reg.id] ?? getTerrainElevation(reg, { isDenseWorld }),
                hasRail: false,
            }));
    }

    if (!pixelSandboxEnabled && mountainEntries.length > 0) {
        const mainPeaks = [];
        const snowCaps = [];
        const foothillPeaks = [];

        mountainEntries.forEach((entry, i) => {
            const [wx, , wz] = planeToWorld(entry.planeX, entry.planeY, entry.elev);
            const r1 = hash01(i * 1.73 + 0.4);
            const r2 = hash01(i * 3.19 + 2.1);
            const baseAng = r1 * Math.PI * 2;
            const centerShift = entry.hasRail ? maxHexOffset * 0.52 : maxHexOffset * 0.22;

            const mPeak = {
                wx: wx + Math.cos(baseAng) * centerShift,
                wy: entry.elev,
                wz: wz + Math.sin(baseAng) * centerShift,
                sx: (1.42 + r2 * 0.24) * propScaleMult,
                sy: (1.62 + r1 * 0.42) * propScaleMult,
                rot: baseAng,
            };
            mainPeaks.push(mPeak);
            snowCaps.push(mPeak);

            const flanks = isDenseWorld
                ? [
                    { ang: baseAng + 2.15, rad: maxHexOffset * 0.86, sx: 1.04, sy: 1.04, snow: true },
                    { ang: baseAng - 2.15, rad: maxHexOffset * 0.82, sx: 0.94, sy: 0.82, snow: false },
                ]
                : [
                    { ang: baseAng + 2.05, rad: maxHexOffset * 0.90, sx: 1.24, sy: 1.14, snow: true },
                    { ang: baseAng - 2.05, rad: maxHexOffset * 0.86, sx: 1.14, sy: 0.94, snow: true },
                    { ang: baseAng + 0.85, rad: maxHexOffset * 0.94, sx: 1.04, sy: 0.78, snow: false },
                ];
            flanks.forEach((fl, fi) => {
                const fwx = wx + Math.cos(fl.ang) * fl.rad;
                const fwz = wz + Math.sin(fl.ang) * fl.rad;
                const fp = {
                    wx: fwx,
                    wy: entry.elev,
                    wz: fwz,
                    sx: fl.sx * propScaleMult,
                    sy: fl.sy * propScaleMult,
                    rot: fl.ang + fi * 0.9,
                };
                if (fl.snow) {
                    mainPeaks.push(fp);
                    snowCaps.push(fp);
                } else {
                    foothillPeaks.push(fp);
                }
            });
        });

        const rockGeo = new THREE.ConeGeometry(1.32, 1.72, 7);
        rockGeo.translate(0, 0.78, 0);
        const rockMat = new THREE.MeshStandardMaterial({
            color: isDark ? 0x4b5869 : 0x7d766b,
            roughness: 0.90,
            metalness: isDark ? 0.12 : 0.03,
            flatShading: true,
        });
        const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, mainPeaks.length);

        const capGeo = new THREE.ConeGeometry(0.54, 0.72, 7);
        capGeo.translate(0, 1.34, 0);
        const capMat = new THREE.MeshStandardMaterial({
            color: isDark ? 0xcad6e3 : 0xebe7df,
            emissive: isDark ? 0x1e293b : 0x243447,
            emissiveIntensity: isDark ? 0.06 : 0.02,
            roughness: 0.72,
            metalness: 0.04,
            flatShading: true,
        });
        const capMesh = new THREE.InstancedMesh(capGeo, capMat, snowCaps.length);

        mainPeaks.forEach((p, idx) => {
            dummy.position.set(p.wx, p.wy - 0.18, p.wz);
            dummy.rotation.set(0, p.rot, 0);
            dummy.scale.set(p.sx, p.sy, p.sx);
            dummy.updateMatrix();
            rockMesh.setMatrixAt(idx, dummy.matrix);
        });
        snowCaps.forEach((p, idx) => {
            dummy.position.set(p.wx, p.wy - 0.18, p.wz);
            dummy.rotation.set(0, p.rot, 0);
            dummy.scale.set(p.sx, p.sy, p.sx);
            dummy.updateMatrix();
            capMesh.setMatrixAt(idx, dummy.matrix);
        });
        rockMesh.instanceMatrix.needsUpdate = true;
        capMesh.instanceMatrix.needsUpdate = true;
        group.add(rockMesh, capMesh);

        if (foothillPeaks.length > 0) {
            const footGeo = new THREE.ConeGeometry(1.18, 1.24, 6);
            footGeo.translate(0, 0.56, 0);
            const footMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0x3b4d46 : 0x6e8554,
                roughness: 0.90,
                flatShading: true,
            });
            const footMesh = new THREE.InstancedMesh(footGeo, footMat, foothillPeaks.length);
            foothillPeaks.forEach((p, idx) => {
                dummy.position.set(p.wx, p.wy - 0.14, p.wz);
                dummy.rotation.set(0, p.rot, 0);
                dummy.scale.set(p.sx, p.sy, p.sx);
                dummy.updateMatrix();
                footMesh.setMatrixAt(idx, dummy.matrix);
            });
            footMesh.instanceMatrix.needsUpdate = true;
            group.add(footMesh);
        }
    }

    // 2. 丰茂立体森林群（双层深翠针叶松 + 蓬松嫩绿阔叶树冠，逐棵精确贴合真实地表高程并受高山林线/陡坡自然约束！）
    let forestEntries = [];
    if (raster?.biomeGrid) {
        const RW = raster.width;
        const RH = raster.height;
        const stride = 3;
        let fIdx = 0;
        for (let gy = 2; gy < RH - 2; gy += stride) {
            for (let gx = 2; gx < RW - 2; gx += stride) {
                const jx = (hash01(gx * 11.3 + gy * 23.7 + 0.3) - 0.5) * stride * 0.92;
                const jy = (hash01(gx * 19.1 + gy * 7.9 + 4.2) - 0.5) * stride * 0.92;
                const sx = Math.max(1, Math.min(RW - 2, Math.round(gx + jx)));
                const sy = Math.max(1, Math.min(RH - 2, Math.round(gy + jy)));
                const idx = sy * RW + sx;
                if (raster.regionGrid[idx] < 0 || raster.mountainMask?.[idx]) continue;
                const biomeHere = raster.biomeGrid[idx];
                const isFoothillSkirt = Boolean(
                    biomeHere === CONTINUOUS_BIOME.PLAINS
                    && raster.foothillField
                    && raster.foothillField[idx] > 0.28
                    && hash01(gx * 9.7 + gy * 6.3 + 1.5) < 0.32,
                );
                if (biomeHere !== CONTINUOUS_BIOME.FOREST && !isFoothillSkirt) continue;
                // 自然斑块疏密起伏，避免网格感
                if (biomeHere === CONTINUOUS_BIOME.FOREST && hash01(gx * 3.7 + gy * 13.1 + 9.4) < 0.24) continue;
                const px = (gx + 0.5 + jx) / RW;
                const py = (gy + 0.5 + jy) / RH;
                const elev = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(px, py) : 0.78;
                if (elev > 2.30) continue;
                forestEntries.push({
                    idx: fIdx,
                    planeX: px,
                    planeY: py,
                    elev,
                    isFoothillSkirt,
                    isHub: false,
                    hasRail: false,
                });
                fIdx += 1;
            }
        }
    } else if (hasTileMap) {
        forestEntries = allTiles
            .filter((tile) => String(tile?.terrain || '').toUpperCase() === 'FOREST' && (!isDenseWorld || (tile.index % 2 === 0)))
            .map((tile) => ({
                idx: tile.index || 0,
                planeX: tile.planeX,
                planeY: tile.planeY,
                elev: tileElevById[tile.id] ?? regionElevById[tile.stateId] ?? 0.78,
                isFoothillSkirt: false,
                isHub: Boolean(tile.isHub),
                hasRail: Boolean(railMap[tile.id]),
            }));
    } else {
        forestEntries = regions
            .filter((r) => String(r.terrain || '').toUpperCase() === 'FOREST')
            .map((reg, idx) => ({
                idx,
                planeX: reg.planeX,
                planeY: reg.planeY,
                elev: regionElevById[reg.id] ?? getTerrainElevation(reg, { isDenseWorld }),
                isFoothillSkirt: false,
                isHub: false,
                hasRail: false,
            }));
    }

    if (forestEntries.length > 0) {
        const pineTrees = [];
        const broadleafTrees = [];
        const treesPerEntry = hasTileMap ? (isDenseWorld ? 3 : 6) : (pixelSandboxEnabled ? 3 : (isDenseWorld ? 3 : 5));
        const hasSurfaceSampler = typeof sampleSurfaceElev === 'function';
        const hasSlopeSampler = typeof sampleSurfaceSlope === 'function';

        forestEntries.forEach((entry, idx) => {
            const [wx, , wz] = planeToWorld(entry.planeX, entry.planeY, entry.elev);
            const baseCount = entry.isFoothillSkirt ? 2 : treesPerEntry;
            const countHere = (entry.isHub || entry.hasRail) ? Math.max(2, baseCount - 2) : baseCount;
            for (let t = 0; t < countHere; t += 1) {
                const seed = idx * 7.31 + t * 2.17;
                const ang = ((idx * 2.399 + t * ((Math.PI * 2) / countHere) + hash01(seed) * 1.15) % (Math.PI * 2));
                const minRad = (entry.isHub || entry.hasRail) ? maxHexOffset * 0.56 : maxHexOffset * 0.16;
                const rad = hasTileMap
                    ? minRad + hash01(seed + 1.3) * (maxHexOffset * 0.74)
                    : (pixelSandboxEnabled
                        ? (0.28 + hash01(seed + 1.3) * 1.65) * propScaleMult
                        : (0.72 + hash01(seed + 1.3) * 0.72) * propScaleMult);
                const twx = wx + Math.cos(ang) * rad;
                const twz = wz + Math.sin(ang) * rad;
                let twy = entry.elev;
                if (pixelSandboxEnabled) {
                    const [tpx, tpy] = worldToPlane(twx, twz);
                    if (tpx <= 0.006 || tpx >= 0.994 || tpy <= 0.006 || tpy >= 0.994) continue;
                    if (raster) {
                        const tgx = Math.max(0, Math.min(raster.width - 1, Math.floor(tpx * raster.width)));
                        const tgy = Math.max(0, Math.min(raster.height - 1, Math.floor(tpy * raster.height)));
                        const tIdx = tgy * raster.width + tgx;
                        if (raster.regionGrid[tIdx] < 0 || raster.mountainMask?.[tIdx]) continue;
                    }
                    if (hasSurfaceSampler) {
                        twy = sampleSurfaceElev(tpx, tpy);
                        // 避开海岸低水位及高山林线以上裸岩/积雪带，确保每棵树精准扎根在适宜海拔的坡面上！
                        if (!Number.isFinite(twy) || twy < SEA_LEVEL_Y + 0.16 || twy > 2.35) continue;
                    }
                    if (hasSlopeSampler && sampleSurfaceSlope(tpx, tpy) > 0.30) continue;
                }
                const s = (0.78 + hash01(seed + 4.1) * 0.58) * propScaleMult;
                const item = {
                    wx: twx,
                    wy: twy,
                    wz: twz,
                    s,
                    rot: ang,
                };
                // 山麓高地自动过渡为耐寒针叶松林，低海拔平原混交阔叶树与松树
                if (!entry.isFoothillSkirt && twy < 1.32 && (idx + t) % 3 === 0) {
                    broadleafTrees.push(item);
                } else {
                    pineTrees.push(item);
                }
            }
        });

        const allTrunks = [...pineTrees, ...broadleafTrees];
        const trunkGeo = new THREE.CylinderGeometry(0.065, 0.10, 0.38, 5);
        trunkGeo.translate(0, 0.13, 0);
        const trunkMat = new THREE.MeshStandardMaterial({
            color: isDark ? 0x4b3626 : 0x6b472a,
            roughness: 0.92,
            flatShading: true,
        });
        const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, allTrunks.length);
        allTrunks.forEach((tr, i) => {
            dummy.position.set(tr.wx, tr.wy - 0.06, tr.wz);
            dummy.rotation.set(0, tr.rot, 0);
            dummy.scale.setScalar(tr.s);
            dummy.updateMatrix();
            trunkMesh.setMatrixAt(i, dummy.matrix);
        });
        trunkMesh.instanceMatrix.needsUpdate = true;
        group.add(trunkMesh);

        let lowMesh = null;
        let topMesh = null;
        let leafMesh = null;
        const windTimeUniform = { value: 0 };
        group.userData.windTimeUniform = windTimeUniform;
        if (pineTrees.length > 0) {
            // 双层叠翠针叶松冠（哑光自然林绿 + 60 FPS 微风摇曳顶点着色器！）
            const lowCrownGeo = new THREE.ConeGeometry(0.38, 0.62, 6);
            lowCrownGeo.translate(0, 0.46, 0);
            const lowCrownMat = applyFoliageWindSway(new THREE.MeshStandardMaterial({
                color: isDark ? 0x1e4d37 : 0x2d5e3f,
                roughness: 0.90,
                flatShading: true,
            }), windTimeUniform);
            const topCrownGeo = new THREE.ConeGeometry(0.28, 0.52, 6);
            topCrownGeo.translate(0, 0.78, 0);
            const topCrownMat = applyFoliageWindSway(new THREE.MeshStandardMaterial({
                color: isDark ? 0x2a6646 : 0x42784b,
                roughness: 0.88,
                flatShading: true,
            }), windTimeUniform);
            lowMesh = new THREE.InstancedMesh(lowCrownGeo, lowCrownMat, pineTrees.length);
            topMesh = new THREE.InstancedMesh(topCrownGeo, topCrownMat, pineTrees.length);
            pineTrees.forEach((tr, i) => {
                dummy.position.set(tr.wx, tr.wy - 0.06, tr.wz);
                dummy.rotation.set(0, tr.rot, 0);
                dummy.scale.setScalar(tr.s);
                dummy.updateMatrix();
                lowMesh.setMatrixAt(i, dummy.matrix);
                topMesh.setMatrixAt(i, dummy.matrix);
            });
            lowMesh.instanceMatrix.needsUpdate = true;
            topMesh.instanceMatrix.needsUpdate = true;
            group.add(lowMesh, topMesh);
        }

        if (broadleafTrees.length > 0) {
            const leafGeo = new THREE.DodecahedronGeometry(0.34, 0);
            leafGeo.scale(1.08, 0.88, 1.08);
            leafGeo.translate(0, 0.54, 0);
            const leafMat = applyFoliageWindSway(new THREE.MeshStandardMaterial({
                color: isDark ? 0x2e6d45 : 0x5a8c4e,
                roughness: 0.88,
                flatShading: true,
            }), windTimeUniform);
            leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, broadleafTrees.length);
            broadleafTrees.forEach((tr, i) => {
                dummy.position.set(tr.wx, tr.wy - 0.06, tr.wz);
                dummy.rotation.set(0.2, tr.rot, 0.15);
                dummy.scale.setScalar(tr.s);
                dummy.updateMatrix();
                leafMesh.setMatrixAt(i, dummy.matrix);
            });
            leafMesh.instanceMatrix.needsUpdate = true;
            group.add(leafMesh);
        }

        // 建造/开垦/铺轨自动清树机制：凡落位于林地的建筑、耕地与铁路走廊，自动将占地范围内的树木实例缩放清零，彻底杜绝树木穿模建筑与铁轨！
        let lastSitesRoot = worldSites || null;
        let lastRailCorridors = null;
        const clearTreesAroundWorldSites = (sitesRoot = lastSitesRoot, railCorridors = lastRailCorridors) => {
            if (sitesRoot) lastSitesRoot = sitesRoot;
            if (railCorridors) lastRailCorridors = railCorridors;
            const sitesById = lastSitesRoot?.byId;
            const clearZones = [];
            const airfieldSurfaces = [];
            if (sitesById) {
                for (const sid in sitesById) {
                    if (!Object.hasOwn(sitesById, sid)) continue;
                    const s = sitesById[sid];
                    if (!s || !hasPhysicalWorldSiteBuilding(s)) continue;
                    const [swx, , swz] = planeToWorld(s.planeX, s.planeY, 0);
                    const rad = getSiteWorldRadius(s.kind, s) + 0.34;
                    clearZones.push([swx, swz, rad * rad]);
                    const runway = getAirfieldRunwayFootprint(s), apron = getAirfieldApronFootprint(s);
                    if (runway) airfieldSurfaces.push(runway);
                    if (apron) airfieldSurfaces.push(apron);
                }
            }
            const railSegs = [];
            const railClearR2 = 0.44 * 0.44;
            if (Array.isArray(lastRailCorridors)) {
                for (let ci = 0; ci < lastRailCorridors.length; ci += 1) {
                    const wps = lastRailCorridors[ci]?.waypoints;
                    if (!Array.isArray(wps) || wps.length < 2) continue;
                    for (let wi = 0; wi < wps.length - 1; wi += 1) {
                        const [ax, , az] = planeToWorld(wps[wi][0], wps[wi][1], 0);
                        const [bx, , bz] = planeToWorld(wps[wi + 1][0], wps[wi + 1][1], 0);
                        railSegs.push([ax, az, bx, bz]);
                    }
                }
            }
            if (clearZones.length === 0 && railSegs.length === 0 && airfieldSurfaces.length === 0) return;
            const isBlocked = (wx, wz) => {
                for (let z = 0; z < clearZones.length; z += 1) {
                    const dx = wx - clearZones[z][0];
                    const dz = wz - clearZones[z][1];
                    if (dx * dx + dz * dz <= clearZones[z][2]) return true;
                }
                if (airfieldSurfaces.length > 0) {
                    const [x, y] = worldToPlane(wx, wz);
                    if (airfieldSurfaces.some((surface) => siteFootprintDistance(surface, x, y) <= 0.34)) return true;
                }
                for (let r = 0; r < railSegs.length; r += 1) {
                    const [ax, az, bx, bz] = railSegs[r];
                    const vx = bx - ax;
                    const vz = bz - az;
                    const l2 = vx * vx + vz * vz;
                    const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((wx - ax) * vx + (wz - az) * vz) / l2)) : 0;
                    const px = ax + vx * t;
                    const pz = az + vz * t;
                    const dx = wx - px;
                    const dz = wz - pz;
                    if (dx * dx + dz * dz <= railClearR2) return true;
                }
                return false;
            };
            const cDummy = new THREE.Object3D();
            for (let i = 0; i < allTrunks.length; i += 1) {
                const tr = allTrunks[i];
                const hidden = isBlocked(tr.wx, tr.wz);
                cDummy.position.set(tr.wx, tr.wy - 0.06, tr.wz);
                cDummy.rotation.set(0, tr.rot, 0);
                cDummy.scale.setScalar(hidden ? 0 : tr.s);
                cDummy.updateMatrix();
                trunkMesh.setMatrixAt(i, cDummy.matrix);
            }
            trunkMesh.instanceMatrix.needsUpdate = true;
            if (lowMesh && topMesh) {
                for (let i = 0; i < pineTrees.length; i += 1) {
                    const tr = pineTrees[i];
                    const hidden = isBlocked(tr.wx, tr.wz);
                    cDummy.position.set(tr.wx, tr.wy - 0.06, tr.wz);
                    cDummy.rotation.set(0, tr.rot, 0);
                    cDummy.scale.setScalar(hidden ? 0 : tr.s);
                    cDummy.updateMatrix();
                    lowMesh.setMatrixAt(i, cDummy.matrix);
                    topMesh.setMatrixAt(i, cDummy.matrix);
                }
                lowMesh.instanceMatrix.needsUpdate = true;
                topMesh.instanceMatrix.needsUpdate = true;
            }
            if (leafMesh) {
                for (let i = 0; i < broadleafTrees.length; i += 1) {
                    const tr = broadleafTrees[i];
                    const hidden = isBlocked(tr.wx, tr.wz);
                    cDummy.position.set(tr.wx, tr.wy - 0.06, tr.wz);
                    cDummy.rotation.set(0.2, tr.rot, 0.15);
                    cDummy.scale.setScalar(hidden ? 0 : tr.s);
                    cDummy.updateMatrix();
                    leafMesh.setMatrixAt(i, cDummy.matrix);
                }
                leafMesh.instanceMatrix.needsUpdate = true;
            }
        };
        group.userData.clearTreesAroundWorldSites = clearTreesAroundWorldSites;
        if (worldSites) {
            clearTreesAroundWorldSites(worldSites);
        }
    }

    // 3. 平原细腻麦田地块与微缩红顶农舍（彻底移除违和的绿色多边形半球疙瘩，还平原手绘田园质感）
    if (hasTileMap) {
        const farmTransforms = [];
        const cottageTransforms = [];
        allTiles.forEach((tile, idx) => {
            if (String(tile?.terrain || '').toUpperCase() !== 'PLAINS') return;
            if (tile.isHub || railMap[tile.id]) return;
            const tileBldgs = tacticalTiles?.buildingsByTileId?.[tile.id];
            if (Array.isArray(tileBldgs) && tileBldgs.length > 0) return;
            const h = hash01(idx * 5.13 + 1.9);
            const elev = tileElevById[tile.id] ?? regionElevById[tile.stateId] ?? 0.68;
            const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, elev);
            if (!isDenseWorld && h > 0.68) {
                const ang = hash01(idx * 2.71) * Math.PI;
                farmTransforms.push({
                    wx: wx + Math.cos(ang) * maxHexOffset * 0.20,
                    wy: elev,
                    wz: wz + Math.sin(ang) * maxHexOffset * 0.20,
                    sx: (0.76 + hash01(idx * 9.1) * 0.28) * scaleMult,
                    sz: (0.52 + hash01(idx * 4.7) * 0.24) * scaleMult,
                    rot: ang,
                });
            } else if (!isDenseWorld && h < 0.20) {
                const ang = hash01(idx * 3.83) * Math.PI * 2;
                cottageTransforms.push({
                    wx: wx + Math.cos(ang) * maxHexOffset * 0.34,
                    wy: elev,
                    wz: wz + Math.sin(ang) * maxHexOffset * 0.34,
                    s: 0.74 * scaleMult,
                    rot: ang,
                });
            }
        });

        if (farmTransforms.length > 0) {
            const farmGeo = new THREE.BoxGeometry(0.95, 0.03, 0.56);
            farmGeo.translate(0, 0.015, 0);
            const farmMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0x3b4e38 : 0xb5a86a,
                roughness: 0.94,
                metalness: 0.0,
                flatShading: true,
            });
            const farmMesh = new THREE.InstancedMesh(farmGeo, farmMat, farmTransforms.length);
            farmTransforms.forEach((ft, i) => {
                dummy.position.set(ft.wx, ft.wy - 0.005, ft.wz);
                dummy.rotation.set(0, ft.rot, 0);
                dummy.scale.set(ft.sx, 1, ft.sz);
                dummy.updateMatrix();
                farmMesh.setMatrixAt(i, dummy.matrix);
            });
            farmMesh.instanceMatrix.needsUpdate = true;
            group.add(farmMesh);
        }

        if (cottageTransforms.length > 0) {
            const wallGeo = new THREE.BoxGeometry(0.28, 0.18, 0.24);
            wallGeo.translate(0, 0.09, 0);
            const wallMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0x94a3b8 : 0xf4ead3,
                roughness: 0.78,
                flatShading: true,
            });
            const roofGeo = new THREE.ConeGeometry(0.24, 0.16, 4);
            roofGeo.rotateY(Math.PI * 0.25);
            roofGeo.translate(0, 0.25, 0);
            const roofMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0xb45309 : 0xc84b31,
                roughness: 0.72,
                flatShading: true,
            });
            const wallMesh = new THREE.InstancedMesh(wallGeo, wallMat, cottageTransforms.length);
            const roofMesh = new THREE.InstancedMesh(roofGeo, roofMat, cottageTransforms.length);
            cottageTransforms.forEach((ct, i) => {
                dummy.position.set(ct.wx, ct.wy - 0.02, ct.wz);
                dummy.rotation.set(0, ct.rot, 0);
                dummy.scale.setScalar(ct.s);
                dummy.updateMatrix();
                wallMesh.setMatrixAt(i, dummy.matrix);
                roofMesh.setMatrixAt(i, dummy.matrix);
            });
            wallMesh.instanceMatrix.needsUpdate = true;
            roofMesh.instanceMatrix.needsUpdate = true;
            group.add(wallMesh, roofMesh);
        }
    }

    // 4. 沙漠温润风蚀沙丘台地（连续像素沙盒模式由连续地形高度场原生雕刻沙丘与岩岭，跳过旧版六角台地圆柱！）
    const desertEntries = pixelSandboxEnabled
        ? []
        : (hasTileMap
            ? allTiles
                .filter((tile) => String(tile?.terrain || '').toUpperCase() === 'DESERT' && ((tile.index || 0) % (isDenseWorld ? 4 : 3) === 0))
                .map((tile) => ({
                    idx: tile.index || 0,
                    planeX: tile.planeX,
                    planeY: tile.planeY,
                    elev: tileElevById[tile.id] ?? regionElevById[tile.stateId] ?? 0.62,
                }))
            : regions
                .filter((r) => String(r.terrain || '').toUpperCase() === 'DESERT')
                .map((reg, idx) => ({
                    idx,
                    planeX: reg.planeX,
                    planeY: reg.planeY,
                    elev: regionElevById[reg.id] ?? getTerrainElevation(reg, { isDenseWorld }),
                })));

    if (desertEntries.length > 0) {
        const mesaGeo = new THREE.CylinderGeometry(0.56, 1.06, 0.24, 6);
        mesaGeo.translate(0, 0.10, 0);
        const mesaMat = new THREE.MeshStandardMaterial({
            color: isDark ? 0x7a6242 : 0xc9a56e,
            roughness: 0.92,
            flatShading: true,
        });
        const mesaMesh = new THREE.InstancedMesh(mesaGeo, mesaMat, desertEntries.length);
        desertEntries.forEach((entry, idx) => {
            const [wx, , wz] = planeToWorld(entry.planeX, entry.planeY, entry.elev);
            const ang = (idx * 1.9 + 0.6) % (Math.PI * 2);
            const rad = hasTileMap ? maxHexOffset * 0.42 : 1.38 * scaleMult;
            dummy.position.set(wx + Math.cos(ang) * rad, entry.elev - 0.06, wz + Math.sin(ang) * rad);
            dummy.rotation.set(0, ang, 0);
            dummy.scale.set(scaleMult * 0.95, scaleMult * 0.95, scaleMult * 0.72);
            dummy.updateMatrix();
            mesaMesh.setMatrixAt(idx, dummy.matrix);
        });
        mesaMesh.instanceMatrix.needsUpdate = true;
        group.add(mesaMesh);
    }

    // 5. 都市/省会精致微缩街区（像素沙盒模式下由真实坐标居民楼/仓库/主城独立表达，跳过旧版假街区避免与主城叠影！）
    const urbanRegions = pixelSandboxEnabled
        ? []
        : regions.filter((r) => {
        const t = territories?.[r.id];
        if (t?.isWilderness && !t?.owner) return false;
        if (hasTileMap && r.hubTileId) {
            const hubBldgs = tacticalTiles?.buildingsByTileId?.[r.hubTileId];
            if (Array.isArray(hubBldgs) && hubBldgs.some((b) => b?.kind === 'main_city')) {
                return false;
            }
        }
        return String(r.terrain || '').toUpperCase() === 'URBAN' || Number(r.hubTier || 0) >= 2;
    });
    if (urbanRegions.length > 0) {
        const districtTransforms = [];
        urbanRegions.forEach((reg, idx) => {
            const anchor = resolveRegionAnchor(reg);
            if (!anchor) return;
            const isMajor = Number(reg.hubTier || 1) >= 3 || String(reg.terrain || '').toUpperCase() === 'URBAN';
            const offsets = isDenseWorld
                ? [{ dx: -maxHexOffset * 0.48, dz: -maxHexOffset * 0.40, s: isMajor ? 1.05 : 0.84 }]
                : (isMajor
                    ? [
                        { dx: -maxHexOffset * 0.48, dz: -maxHexOffset * 0.38, s: 1.08 },
                        { dx: -maxHexOffset * 0.14, dz: -maxHexOffset * 0.54, s: 0.82 },
                    ]
                    : [
                        { dx: -maxHexOffset * 0.46, dz: -maxHexOffset * 0.40, s: 0.90 },
                    ]);
            offsets.forEach((off, oi) => {
                districtTransforms.push({
                    wx: anchor.wx + off.dx,
                    wy: anchor.elev,
                    wz: anchor.wz + off.dz,
                    s: off.s * propScaleMult,
                    rot: ((idx + oi) * 0.62) % (Math.PI * 2),
                });
            });
        });

        if (districtTransforms.length > 0) {
            const urbanBundle = getDefaultArtAssetRegistry().acquireGeometryBundle(STRUCTURE_ASSET_IDS.URBAN_DISTRICT);
            const uMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0x627387 : 0xede3cf,
                roughness: 0.64,
                metalness: isDark ? 0.28 : 0.08,
                flatShading: true,
            });
            const rMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0x457396 : 0xb95335,
                roughness: 0.68,
                metalness: isDark ? 0.24 : 0.08,
                flatShading: true,
            });
            const aMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0xd9ad4e : 0xc7953b,
                roughness: 0.44,
                metalness: 0.52,
                flatShading: true,
            });
            const uMesh = new THREE.InstancedMesh(urbanBundle.primary, uMat, districtTransforms.length);
            const rMesh = new THREE.InstancedMesh(urbanBundle.secondary, rMat, districtTransforms.length);
            const aMesh = new THREE.InstancedMesh(urbanBundle.accent, aMat, districtTransforms.length);
            districtTransforms.forEach((tb, i) => {
                dummy.position.set(tb.wx, tb.wy - 0.02, tb.wz);
                dummy.rotation.set(0, tb.rot, 0);
                dummy.scale.setScalar(tb.s);
                dummy.updateMatrix();
                uMesh.setMatrixAt(i, dummy.matrix);
                rMesh.setMatrixAt(i, dummy.matrix);
                aMesh.setMatrixAt(i, dummy.matrix);
            });
            uMesh.instanceMatrix.needsUpdate = true;
            rMesh.instanceMatrix.needsUpdate = true;
            aMesh.instanceMatrix.needsUpdate = true;
            group.add(uMesh, rMesh, aMesh);
        }
    }

    // 6. 铁路枢纽维多利亚红砖站房（石砌站台 + 拱形铁艺雨棚 + 钟楼站舍）
    if (hasTileMap && Object.keys(railMap).length > 0) {
        const stationTiles = [];
        for (const tid in railMap) {
            if (!Object.hasOwn(railMap, tid)) continue;
            const entry = railMap[tid];
            if (!entry || (typeof entry === 'object' && (entry.damaged || entry.underConstruction))) continue;
            const tile = tilesById[tid];
            if (tile && (tile.isHub || Number(tacticalTiles?.depotByTileId?.[tid]) > 0)) {
                stationTiles.push(tile);
            }
        }
        if (stationTiles.length > 0) {
            const stBundle = getDefaultArtAssetRegistry().acquireGeometryBundle(STRUCTURE_ASSET_IDS.RAIL_STATION);
            const stMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0x9a4227 : 0xb04832,
                roughness: 0.68,
                metalness: 0.14,
                flatShading: true,
            });
            const canopyMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0x475569 : 0x3b4a59,
                roughness: 0.56,
                metalness: 0.36,
                flatShading: true,
            });
            const trimMat = new THREE.MeshStandardMaterial({
                color: isDark ? 0xe5bc63 : 0xd8ab48,
                roughness: 0.38,
                metalness: 0.58,
                flatShading: true,
            });
            const stMesh = new THREE.InstancedMesh(stBundle.primary, stMat, stationTiles.length);
            const cpMesh = new THREE.InstancedMesh(stBundle.secondary, canopyMat, stationTiles.length);
            const trMesh = new THREE.InstancedMesh(stBundle.accent, trimMat, stationTiles.length);
            stationTiles.forEach((tile, i) => {
                const elev = tileElevById[tile.id] ?? regionElevById[tile.stateId] ?? 0.68;
                const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, elev);
                dummy.position.set(wx + maxHexOffset * 0.42, elev - 0.01, wz - maxHexOffset * 0.38);
                dummy.rotation.set(0, 0.32, 0);
                dummy.scale.setScalar(scaleMult * 1.04);
                dummy.updateMatrix();
                stMesh.setMatrixAt(i, dummy.matrix);
                cpMesh.setMatrixAt(i, dummy.matrix);
                trMesh.setMatrixAt(i, dummy.matrix);
            });
            stMesh.instanceMatrix.needsUpdate = true;
            cpMesh.instanceMatrix.needsUpdate = true;
            trMesh.instanceMatrix.needsUpdate = true;
            group.add(stMesh, cpMesh, trMesh);
        }
    }
}
