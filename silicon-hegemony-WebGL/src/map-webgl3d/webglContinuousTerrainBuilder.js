/**
 * @file webglContinuousTerrainBuilder.js
 * @description 一体化连续低多边形沙盘地形网格构建器（山脉由统一连续高度场直接隆起，彻底告别独立圆锥山体）：
 * - 从 240x150 底层构造地理栅格 (sovereigntyRaster) 重采样构建 256x160 统一连续地形网格（单 DrawCall 索引缓冲）；
 * - 海岸→平原→丘陵→山麓→山腰/支脉→主脊山峰共享 C1 连续高度场，并沿江河自动雕刻浅河谷；
 * - 自适应四边形对角线翻转（Adaptive Diagonal Flip）对齐山脊与沟谷走向，消除网格锯齿并呈现利落的低多边形切面；
 * - 离线烘焙多尺度山谷环境光遮蔽 (AO) 与沿主阳光方向的地平线软投影 (Directional Self-Shadow)，零运行时性能损耗；
 * - 提供与渲染三角面 1:1 重心匹配的精确地表高程采样器 sampleBorderElev(px, py) 与坡度采样器 sampleSurfaceSlope(px, py)。
 */

import * as THREE from 'three';
import { getTerrainPeakUnderFootprint } from './terrain/footprintElevation.js';
import {
    CONTINUOUS_BIOME,
    getBaseMapRaster,
} from '@silicon-hegemony/core/game/sovereignty/sovereigntyRaster.js';
import {
    LAND_SEAM_BASE_Y,
    SANDTABLE_DEPTH,
    SANDTABLE_WIDTH,
    SEA_LEVEL_Y,
    planeToWorld,
} from './webglSandtableLayout.js';

const GRID_W = 256;
const GRID_H = 160;

// 与 webglSandtableScene.js 主方向光 (66, 102, 48) 同方位角的地形自阴影采样方向（30° 黄金侧光角，立体投影与背坡层次更鲜明）
const SHADOW_DIR_X = 66 / Math.hypot(66, 48);
const SHADOW_DIR_Z = 48 / Math.hypot(66, 48);
const SHADOW_TAN_ELEV = 0.58;

/**
 * Chaikin 弯道柔化：将 Voronoi 折角河道转化为顺滑蜿蜒的自然江河曲线（供河床雕刻与 3D 河道共享）。
 */
export function smoothRiverPointsChaikin(rawPoints, iterations = 2) {
    if (!Array.isArray(rawPoints) || rawPoints.length < 3) return rawPoints || [];
    let pts = rawPoints;
    for (let it = 0; it < iterations; it += 1) {
        const next = [pts[0]];
        for (let i = 0; i < pts.length - 1; i += 1) {
            const a = pts[i];
            const b = pts[i + 1];
            next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
            next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
        }
        next.push(pts[pts.length - 1]);
        pts = next;
    }
    return pts;
}

function hash2DVert(x, y) {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return s - Math.floor(s);
}

function ridgeCrispNoise(px, py) {
    const sample = (x, y) => {
        const ix = Math.floor(x);
        const iy = Math.floor(y);
        const fx = x - ix;
        const fy = y - iy;
        const ux = fx * fx * (3 - 2 * fx);
        const uy = fy * fy * (3 - 2 * fy);
        const a = hash2DVert(ix, iy);
        const b = hash2DVert(ix + 1, iy);
        const c = hash2DVert(ix, iy + 1);
        const d = hash2DVert(ix + 1, iy + 1);
        return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
    };
    // 严格低于 256x160 网格奈奎斯特频率（每波 >= 6 个顶点），彻底消除低丘上的棋盘格锯齿！
    const r1 = 1.0 - Math.abs(sample(px * 26.0 + 3.1, py * 17.0 + 7.4) * 2.0 - 1.0);
    const r2 = 1.0 - Math.abs(sample(px * 44.0 - 5.2, py * 29.0 + 11.3) * 2.0 - 1.0);
    return r1 * r1 * 0.68 + r2 * r2 * 0.32;
}

function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
}

function sampleBilinear(arr, w, h, px, py) {
    const fx = Math.max(0, Math.min(w - 1.001, px * w - 0.5));
    const fy = Math.max(0, Math.min(h - 1.001, py * h - 0.5));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const v00 = arr[y0 * w + x0];
    const v10 = arr[y0 * w + x1];
    const v01 = arr[y1 * w + x0];
    const v11 = arr[y1 * w + x1];
    return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

function boxBlurField(src, w, h, passes = 2, centerWeight = 2.0) {
    let cur = new Float32Array(src);
    let next = new Float32Array(w * h);
    for (let p = 0; p < passes; p += 1) {
        for (let y = 0; y < h; y += 1) {
            const y0 = Math.max(0, y - 1);
            const y1 = Math.min(h - 1, y + 1);
            for (let x = 0; x < w; x += 1) {
                const x0 = Math.max(0, x - 1);
                const x1 = Math.min(w - 1, x + 1);
                let sum = 0;
                let cnt = 0;
                for (let ny = y0; ny <= y1; ny += 1) {
                    const row = ny * w;
                    for (let nx = x0; nx <= x1; nx += 1) {
                        const wgt = (nx === x && ny === y) ? centerWeight : ((nx === x || ny === y) ? 1.15 : 0.65);
                        sum += cur[row + nx] * wgt;
                        cnt += wgt;
                    }
                }
                next[y * w + x] = sum / cnt;
            }
        }
        const tmp = cur;
        cur = next;
        next = tmp;
    }
    return cur;
}

/**
 * 沿 campaignMap.rivers 在统一高度场中柔和下切浅河床，使河道与山地峡谷、平原和入海口自然咬合。
 */
function carveRiverChannels(vWorldY, vLand, VW, VH, campaignMap, waterlineY, waterlineIso) {
    const rivers = campaignMap?.rivers;
    if (!Array.isArray(rivers) || rivers.length === 0) return;

    const carveDepth = new Float32Array(VW * VH);
    const bankRadCells = 3.2;
    const bankRad2 = bankRadCells * bankRadCells;

    for (let r = 0; r < rivers.length; r += 1) {
        const rawPts = rivers[r]?.points;
        if (!Array.isArray(rawPts) || rawPts.length < 2) continue;
        const pts = smoothRiverPointsChaikin(rawPts, 2);
        const n = pts.length;
        for (let i = 0; i < n - 1; i += 1) {
            const ax = pts[i][0] * GRID_W;
            const ay = pts[i][1] * GRID_H;
            const bx = pts[i + 1][0] * GRID_W;
            const by = pts[i + 1][1] * GRID_H;
            const segDx = bx - ax;
            const segDy = by - ay;
            const segLen2 = segDx * segDx + segDy * segDy;
            const minX = Math.max(0, Math.floor(Math.min(ax, bx) - bankRadCells));
            const maxX = Math.min(VW - 1, Math.ceil(Math.max(ax, bx) + bankRadCells));
            const minY = Math.max(0, Math.floor(Math.min(ay, by) - bankRadCells));
            const maxY = Math.min(VH - 1, Math.ceil(Math.max(ay, by) + bankRadCells));
            const prog = n > 1 ? (i + 0.5) / (n - 1) : 0.5;
            const maxCut = 0.11 + prog * 0.08;

            for (let gy = minY; gy <= maxY; gy += 1) {
                const row = gy * VW;
                for (let gx = minX; gx <= maxX; gx += 1) {
                    const t = segLen2 > 1e-6 ? clamp(((gx - ax) * segDx + (gy - ay) * segDy) / segLen2, 0, 1) : 0;
                    const qx = ax + segDx * t;
                    const qy = ay + segDy * t;
                    const d2 = (gx - qx) * (gx - qx) + (gy - qy) * (gy - qy);
                    if (d2 >= bankRad2) continue;
                    const w = 1 - Math.sqrt(d2) / bankRadCells;
                    const sm = w * w * (3 - 2 * w);
                    const vi = row + gx;
                    // 若河道穿过丘陵或支脉，向下自然切割出河谷峡口，杜绝河水爬山或被斜坡截断！
                    const hillExcess = Math.max(0, vWorldY[vi] - 1.05);
                    const cut = sm * (maxCut + hillExcess * 0.62);
                    if (cut > carveDepth[vi]) carveDepth[vi] = cut;
                }
            }
        }
    }

    for (let i = 0; i < vWorldY.length; i += 1) {
        const cut = carveDepth[i];
        if (cut <= 1e-4 || vLand[i] < waterlineIso) continue;
        const minSafeY = waterlineY + 0.045;
        vWorldY[i] = Math.max(minSafeY, vWorldY[i] - cut);
    }
}

/**
 * 构建一体化连续低多边形沙盘 3D 地形、平滑海岸线、静态 AO/方向光自阴影与精确三角面高程采样器。
 */
export function buildContinuousPixelSandboxGeometry(campaignMap) {
    const raster = getBaseMapRaster(campaignMap);
    const regions = Object.values(campaignMap?.regionsById || {});
    const regionIds = raster?.regionIds || regions.map((r) => r.id);
    const regionElevById = {};

    const RW = raster?.width || 240;
    const RH = raster?.height || 150;
    const rTotal = RW * RH;

    // 1. 从 240x150 栅格提取平滑陆地场、连续构造高程场、气候寒冷度场、山麓场与 4 通道生态权重
    const rawLand = new Float32Array(rTotal);
    const rawElev = new Float32Array(rTotal);
    const rawCold = new Float32Array(rTotal);
    const rawFoothill = new Float32Array(rTotal);
    const rawWForest = new Float32Array(rTotal);
    const rawWMountain = new Float32Array(rTotal);
    const rawWDesert = new Float32Array(rTotal);
    const rawWSwamp = new Float32Array(rTotal);

    if (raster) {
        const hasCold = Boolean(raster.climateColdGrid);
        const hasFoot = Boolean(raster.foothillField);
        for (let i = 0; i < rTotal; i += 1) {
            if (raster.regionGrid[i] >= 0) {
                rawLand[i] = 1.0;
                rawElev[i] = raster.elevationGrid?.[i] ?? 0.44;
                rawCold[i] = hasCold ? raster.climateColdGrid[i] : 0.35;
                rawFoothill[i] = hasFoot ? raster.foothillField[i] : 0.0;
                const b = raster.biomeGrid?.[i] ?? CONTINUOUS_BIOME.PLAINS;
                if (b === CONTINUOUS_BIOME.FOREST) rawWForest[i] = 1.0;
                else if (b === CONTINUOUS_BIOME.MOUNTAINS) rawWMountain[i] = 1.0;
                else if (b === CONTINUOUS_BIOME.DESERT) rawWDesert[i] = 1.0;
                else if (b === CONTINUOUS_BIOME.SWAMP) rawWSwamp[i] = 1.0;
            } else {
                rawLand[i] = 0.0;
                rawElev[i] = 0.0;
                rawCold[i] = hasCold ? raster.climateColdGrid[i] : 0.35;
                rawFoothill[i] = 0.0;
            }
        }
    }

    // 优先直接复用 raster.smoothLand，保证 3D 视觉海岸线与模拟判海 100% 统一；
    // 高程直接采样原始连续构造高程场 rawElev（不做模糊抹平，完整保留尖锐山脊棱线、支脉与沟谷！）。
    const smoothLand = raster?.smoothLand || boxBlurField(rawLand, RW, RH, 2);
    const smoothElev = rawElev;
    const smoothCold = boxBlurField(rawCold, RW, RH, 2, 2.4);
    const smoothFoothill = boxBlurField(rawFoothill, RW, RH, 1, 3.2);
    const smoothForest = boxBlurField(rawWForest, RW, RH, 2);
    const smoothMountain = boxBlurField(rawWMountain, RW, RH, 2);
    const smoothDesert = boxBlurField(rawWDesert, RW, RH, 2);
    const smoothSwamp = boxBlurField(rawWSwamp, RW, RH, 2);

    // 2. 重采样至 256x160 统一连续顶面高度场
    const VW = GRID_W + 1;
    const VH = GRID_H + 1;
    const vCount = VW * VH;
    const vLand = new Float32Array(vCount);
    const vWorldY = new Float32Array(vCount);
    const vRegionIdx = new Int16Array(vCount);
    const vBiomeF = new Float32Array(vCount);
    const vBiomeM = new Float32Array(vCount);
    const vBiomeD = new Float32Array(vCount);
    const vBiomeS = new Float32Array(vCount);
    const vCold = new Float32Array(vCount);
    const vFoothill = new Float32Array(vCount);

    const WATERLINE_Y = SEA_LEVEL_Y - 0.05; // 精确匹配 seaMesh.position.y (0.03)
    const WATERLINE_ISO = 0.38;

    for (let gy = 0; gy < VH; gy += 1) {
        const py = gy / GRID_H;
        const ry = Math.max(0, Math.min(RH - 1, Math.floor(py * RH)));
        for (let gx = 0; gx < VW; gx += 1) {
            const px = gx / GRID_W;
            const rx = Math.max(0, Math.min(RW - 1, Math.floor(px * RW)));
            const vi = gy * VW + gx;

            const lVal = sampleBilinear(smoothLand, RW, RH, px, py);
            const eVal = sampleBilinear(smoothElev, RW, RH, px, py);
            const mVal = sampleBilinear(smoothMountain, RW, RH, px, py);
            const fVal = sampleBilinear(smoothFoothill, RW, RH, px, py);
            const cVal = sampleBilinear(smoothCold, RW, RH, px, py);
            vLand[vi] = lVal;
            vBiomeF[vi] = sampleBilinear(smoothForest, RW, RH, px, py);
            vBiomeM[vi] = mVal;
            vBiomeD[vi] = sampleBilinear(smoothDesert, RW, RH, px, py);
            vBiomeS[vi] = sampleBilinear(smoothSwamp, RW, RH, px, py);
            vCold[vi] = clamp(cVal, 0, 1);
            vFoothill[vi] = clamp(Math.max(fVal, mVal), 0, 1);

            // 视觉-物理 1:1 严格对齐海平面：
            // - lVal < 0.38 (海域) 严格低于 seaMesh.y (0.03)，绝不冒出伪陆地；
            // - lVal >= 0.38 (陆地) 立即平滑隆起高于水面，平原->丘陵->山麓->山腰->山峰连续自然隆起！
            if (lVal < 0.12) {
                vWorldY[vi] = WATERLINE_Y - 0.36;
            } else if (lVal < WATERLINE_ISO) {
                vWorldY[vi] = WATERLINE_Y - ((WATERLINE_ISO - lVal) / (WATERLINE_ISO - 0.12)) * 0.34;
            } else {
                const coastFade = Math.min(1.0, (lVal - WATERLINE_ISO) / 0.34);
                const shoreRamp = Math.pow(coastFade, 0.72);
                const baseLandY = WATERLINE_Y + 0.015 + shoreRamp * (LAND_SEAM_BASE_Y - WATERLINE_Y + 0.055);

                // 分段平滑连续锐脊隆起曲线：
                // 平原 (eVal 0.34~0.68) 轻缓平稳 y=0.68~0.94；
                // 丘陵与山麓 (eVal 0.68~1.50) 自然爬坡过渡 y=0.94~2.10；
                // 山腰支脉与高耸主脊 (eVal 1.50~4.8) 立体雕琢 y=2.10~5.65，叠加锐脊棱面细节雕刻出棱角分明的微缩沙盘群山！
                const abovePlain = Math.max(0, eVal - 0.34);
                const lowlandRelief = Math.min(abovePlain, 0.38) * 0.56;
                const uplandExcess = Math.max(0, abovePlain - 0.38);
                const crispFacet = ridgeCrispNoise(px, py);
                const crispWeight = smoothstep(0.18, 0.72, uplandExcess);
                const ridgeMod = 1.0 + (crispFacet - 0.38) * 0.42 * crispWeight;
                const mountainRelief = Math.pow(uplandExcess, 1.12) * 1.36 * ridgeMod;
                const gentleUndulation = (
                    Math.sin(px * 44.0 + py * 29.0) * 0.014
                    + Math.cos(px * 71.0 - py * 57.0) * 0.009
                );
                const totalRelief = Math.min(5.25, lowlandRelief + mountainRelief + gentleUndulation);
                vWorldY[vi] = baseLandY + Math.max(0, totalRelief) * coastFade;
            }

            let rIdx = raster ? raster.regionGrid[ry * RW + rx] : 0;
            if (rIdx < 0) rIdx = 0;
            vRegionIdx[vi] = rIdx;
        }
    }

    // 2b. 沿江河水系在高度场中柔化雕刻浅河谷，使河流自然卧于地势低谷并顺滑入海
    carveRiverChannels(vWorldY, vLand, VW, VH, campaignMap, WATERLINE_Y, WATERLINE_ISO);

    // 3. 按中心差分计算连续顶点平滑法线（同时为树线与地表材质提供精确坡度）
    const vNormals = new Float32Array(vCount * 3);
    const cellWorldX = SANDTABLE_WIDTH / GRID_W;
    const cellWorldZ = SANDTABLE_DEPTH / GRID_H;
    for (let gy = 0; gy < VH; gy += 1) {
        const yU = Math.max(0, gy - 1);
        const yD = Math.min(VH - 1, gy + 1);
        for (let gx = 0; gx < VW; gx += 1) {
            const xL = Math.max(0, gx - 1);
            const xR = Math.min(VW - 1, gx + 1);
            const hL = vWorldY[gy * VW + xL];
            const hR = vWorldY[gy * VW + xR];
            const hU = vWorldY[yU * VW + gx];
            const hD = vWorldY[yD * VW + gx];
            const nx = -(hR - hL) / (2 * cellWorldX);
            const ny = 1.0;
            const nz = -(hD - hU) / (2 * cellWorldZ);
            const len = Math.hypot(nx, ny, nz) || 1;
            const o = (gy * VW + gx) * 3;
            vNormals[o] = nx / len;
            vNormals[o + 1] = ny / len;
            vNormals[o + 2] = nz / len;
        }
    }

    // 3b. 烘焙多尺度山谷环境光遮蔽 (vAO) 与沿主阳光方向的地平线地形自阴影 (vSunVis)
    const vAO = new Float32Array(vCount);
    const vSunVisRaw = new Float32Array(vCount);
    const stepGx = SHADOW_DIR_X / cellWorldX;
    const stepGz = SHADOW_DIR_Z / cellWorldZ;
    const gridStepLen = Math.hypot(stepGx, stepGz) || 1;
    const marchDx = stepGx / gridStepLen; // 每次步进恰好 1 个网格单元，快速且无漏采
    const marchDz = stepGz / gridStepLen;
    const worldStepDist = Math.hypot(marchDx * cellWorldX, marchDz * cellWorldZ);
    const rayRisePerStep = worldStepDist * SHADOW_TAN_ELEV;
    const MARCH_STEPS = 14;

    for (let gy = 0; gy < VH; gy += 1) {
        const row = gy * VW;
        for (let gx = 0; gx < VW; gx += 1) {
            const vi = row + gx;
            if (vLand[vi] < 0.08) {
                vAO[vi] = 1.0;
                vSunVisRaw[vi] = 1.0;
                continue;
            }
            const h0 = vWorldY[vi];

            // 多尺度凹度 AO：对比 1 环（细沟谷/山脚折痕）与 3 环（宽山谷/鞍部盆地）邻域平均高度
            const xL1 = gx > 0 ? gx - 1 : 0;
            const xR1 = gx + 1 < VW ? gx + 1 : VW - 1;
            const yU1 = gy > 0 ? gy - 1 : 0;
            const yD1 = gy + 1 < VH ? gy + 1 : VH - 1;
            const avg1 = (
                vWorldY[row + xL1] + vWorldY[row + xR1]
                + vWorldY[yU1 * VW + gx] + vWorldY[yD1 * VW + gx]
            ) * 0.25;

            const xL3 = gx >= 3 ? gx - 3 : 0;
            const xR3 = gx + 3 < VW ? gx + 3 : VW - 1;
            const yU3 = gy >= 3 ? gy - 3 : 0;
            const yD3 = gy + 3 < VH ? gy + 3 : VH - 1;
            const avg3 = (
                vWorldY[row + xL3] + vWorldY[row + xR3]
                + vWorldY[yU3 * VW + gx] + vWorldY[yD3 * VW + gx]
                + vWorldY[yU3 * VW + xL3] + vWorldY[yU3 * VW + xR3]
                + vWorldY[yD3 * VW + xL3] + vWorldY[yD3 * VW + xR3]
            ) * 0.125;

            const cav1 = avg1 - h0;
            const cav3 = avg3 - h0;
            const cavity = Math.max(0, cav1) * 0.85 + Math.max(0, cav3) * 0.52;
            const ridgeLift = Math.max(0, -cav3) * 0.10;
            vAO[vi] = clamp(1.0 - cavity * 0.56 + ridgeLift, 0.62, 1.07);

            // 沿主阳光方向步进地平线软投影：山脉高脊向背光侧山谷与山麓投下清晰柔和的方向阴影
            let maxOcc = 0;
            let sx = gx;
            let sy = gy;
            for (let step = 1; step <= MARCH_STEPS; step += 1) {
                sx += marchDx;
                sy += marchDz;
                const ix = Math.round(sx);
                const iy = Math.round(sy);
                if (ix < 0 || ix >= VW || iy < 0 || iy >= VH) break;
                const hSample = vWorldY[iy * VW + ix];
                const rayH = h0 + step * rayRisePerStep;
                const diff = hSample - rayH;
                if (diff > 0) {
                    const distFade = 1.0 - (step / (MARCH_STEPS + 2)) * 0.36;
                    const occ = smoothstep(0.0, 0.36 + step * 0.045, diff) * distFade;
                    if (occ > maxOcc) maxOcc = occ;
                    if (maxOcc >= 0.96) break;
                }
            }
            vSunVisRaw[vi] = 1.0 - maxOcc * 0.78;
        }
    }
    // 单轮柔和滤波赋予地形投影沙盘级柔和半影，彻底消除像素阶梯锯齿
    const vSunVis = boxBlurField(vSunVisRaw, VW, VH, 1, 2.2);

    // 4. 自适应对角线翻转构建索引网格（沿山脊/沟谷高差更小的对角线切分，消除斜向山脉锯齿并产出自然多边形切面！）
    const vertMap = new Int32Array(vCount);
    vertMap.fill(-1);
    const activeVerts = [];
    const indices = [];
    const quadFlip = new Uint8Array(GRID_W * GRID_H);

    const ensureVert = (vi) => {
        let mapped = vertMap[vi];
        if (mapped >= 0) return mapped;
        mapped = activeVerts.length;
        vertMap[vi] = mapped;
        activeVerts.push(vi);
        return mapped;
    };

    for (let gy = 0; gy < GRID_H; gy += 1) {
        const row0 = gy * VW;
        const row1 = row0 + VW;
        const qRow = gy * GRID_W;
        for (let gx = 0; gx < GRID_W; gx += 1) {
            const i00 = row0 + gx;
            const i10 = i00 + 1;
            const i01 = row1 + gx;
            const i11 = i01 + 1;
            const maxL = Math.max(vLand[i00], vLand[i10], vLand[i01], vLand[i11]);
            if (maxL < 0.08) continue;

            const v00 = ensureVert(i00);
            const v01 = ensureVert(i01);
            const v11 = ensureVert(i11);
            const v10 = ensureVert(i10);

            const diagA = Math.abs(vWorldY[i00] - vWorldY[i11]);
            const diagB = Math.abs(vWorldY[i10] - vWorldY[i01]);
            if (diagA <= diagB) {
                quadFlip[qRow + gx] = 0;
                indices.push(v00, v01, v11, v00, v11, v10);
            } else {
                quadFlip[qRow + gx] = 1;
                indices.push(v00, v01, v10, v10, v01, v11);
            }
        }
    }

    const outVCount = activeVerts.length;
    const positions = new Float32Array(outVCount * 3);
    const normals = new Float32Array(outVCount * 3);
    const regionIndices = new Float32Array(outVCount);
    const planePositions = new Float32Array(outVCount * 2);
    const centerPlanes = new Float32Array(outVCount * 2);
    const regionRadii = new Float32Array(outVCount);
    const terrainKinds = new Float32Array(outVCount);
    const biomeWeights = new Float32Array(outVCount * 4);
    const edgeDists = new Float32Array(outVCount);
    const terrainMeta = new Float32Array(outVCount * 4);

    for (let k = 0; k < outVCount; k += 1) {
        const vi = activeVerts[k];
        const gy = (vi / VW) | 0;
        const gx = vi - gy * VW;
        const px = gx / GRID_W;
        const py = gy / GRID_H;
        const wy = vWorldY[vi];
        const o3 = k * 3;
        positions[o3] = (px - 0.5) * SANDTABLE_WIDTH;
        positions[o3 + 1] = wy;
        positions[o3 + 2] = (py - 0.5) * SANDTABLE_DEPTH;
        const vn3 = vi * 3;
        normals[o3] = vNormals[vn3];
        normals[o3 + 1] = vNormals[vn3 + 1];
        normals[o3 + 2] = vNormals[vn3 + 2];
        regionIndices[k] = vRegionIdx[vi];
        const o2 = k * 2;
        planePositions[o2] = px;
        planePositions[o2 + 1] = py;
        centerPlanes[o2] = px;
        centerPlanes[o2 + 1] = py;
        regionRadii[k] = 0.04;
        const mW = vBiomeM[vi];
        const fW = vBiomeF[vi];
        const dW = vBiomeD[vi];
        const sW = vBiomeS[vi];
        let tKind = 0;
        if (mW > 0.42) tKind = 2;
        else if (fW > 0.45) tKind = 1;
        else if (dW > 0.45) tKind = 3;
        else if (sW > 0.45) tKind = 4;
        terrainKinds[k] = tKind;
        const o4 = k * 4;
        biomeWeights[o4] = fW;
        biomeWeights[o4 + 1] = mW;
        biomeWeights[o4 + 2] = dW;
        biomeWeights[o4 + 3] = sW;
        const lv = vLand[vi];
        edgeDists[k] = lv < 0 ? 0 : (lv > 1 ? 1 : lv);

        terrainMeta[o4] = vAO[vi];
        terrainMeta[o4 + 1] = vSunVis[vi];
        terrainMeta[o4 + 2] = vCold[vi];
        terrainMeta[o4 + 3] = vFoothill[vi];
    }

    const terrainGeom = new THREE.BufferGeometry();
    terrainGeom.setIndex(
        outVCount > 65535
            ? new THREE.Uint32BufferAttribute(indices, 1)
            : new THREE.Uint16BufferAttribute(indices, 1),
    );
    terrainGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    terrainGeom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    terrainGeom.setAttribute('aRegionIndex', new THREE.BufferAttribute(regionIndices, 1));
    terrainGeom.setAttribute('aPlanePos', new THREE.BufferAttribute(planePositions, 2));
    terrainGeom.setAttribute('aCenterPlane', new THREE.BufferAttribute(centerPlanes, 2));
    terrainGeom.setAttribute('aRegionRadius', new THREE.BufferAttribute(regionRadii, 1));
    terrainGeom.setAttribute('aTerrainKind', new THREE.BufferAttribute(terrainKinds, 1));
    terrainGeom.setAttribute('aBiomeWeights', new THREE.BufferAttribute(biomeWeights, 4));
    terrainGeom.setAttribute('aEdgeDist', new THREE.BufferAttribute(edgeDists, 1));
    terrainGeom.setAttribute('aTerrainMeta', new THREE.BufferAttribute(terrainMeta, 4));
    terrainGeom.computeBoundingSphere();

    // 5. 使用 Marching Squares 在 land = 0.40 等值面上提取与海平面 1:1 贴合的顺滑有机海岸描边
    const coastPos = [];
    const ISO = 0.40;
    const interp = (aVal, bVal) => {
        const d = bVal - aVal;
        return Math.abs(d) < 1e-5 ? 0.5 : Math.max(0, Math.min(1, (ISO - aVal) / d));
    };
    const pushCoastSeg = (ax, ay, bx, by) => {
        const [wx0, , wz0] = planeToWorld(ax, ay, SEA_LEVEL_Y + 0.08);
        const [wx1, , wz1] = planeToWorld(bx, by, SEA_LEVEL_Y + 0.08);
        coastPos.push(wx0, SEA_LEVEL_Y + 0.085, wz0, wx1, SEA_LEVEL_Y + 0.085, wz1);
    };

    for (let gy = 0; gy < GRID_H; gy += 1) {
        for (let gx = 0; gx < GRID_W; gx += 1) {
            const v00 = vLand[gy * VW + gx];
            const v10 = vLand[gy * VW + gx + 1];
            const v11 = vLand[(gy + 1) * VW + gx + 1];
            const v01 = vLand[(gy + 1) * VW + gx];
            const code = (v00 >= ISO ? 8 : 0) | (v10 >= ISO ? 4 : 0) | (v11 >= ISO ? 2 : 0) | (v01 >= ISO ? 1 : 0);
            if (code === 0 || code === 15) continue;
            const top = [(gx + interp(v00, v10)) / GRID_W, gy / GRID_H];
            const right = [(gx + 1) / GRID_W, (gy + interp(v10, v11)) / GRID_H];
            const bottom = [(gx + interp(v01, v11)) / GRID_W, (gy + 1) / GRID_H];
            const left = [gx / GRID_W, (gy + interp(v00, v01)) / GRID_H];
            switch (code) {
                case 1: case 14: pushCoastSeg(left[0], left[1], bottom[0], bottom[1]); break;
                case 2: case 13: pushCoastSeg(bottom[0], bottom[1], right[0], right[1]); break;
                case 3: case 12: pushCoastSeg(left[0], left[1], right[0], right[1]); break;
                case 4: case 11: pushCoastSeg(top[0], top[1], right[0], right[1]); break;
                case 5:
                    pushCoastSeg(left[0], left[1], top[0], top[1]);
                    pushCoastSeg(bottom[0], bottom[1], right[0], right[1]);
                    break;
                case 6: case 9: pushCoastSeg(top[0], top[1], bottom[0], bottom[1]); break;
                case 7: case 8: pushCoastSeg(left[0], left[1], top[0], top[1]); break;
                case 10:
                    pushCoastSeg(top[0], top[1], right[0], right[1]);
                    pushCoastSeg(left[0], left[1], bottom[0], bottom[1]);
                    break;
                default: break;
            }
        }
    }

    const coastGeom = new THREE.BufferGeometry();
    coastGeom.setAttribute('position', new THREE.Float32BufferAttribute(coastPos, 3));
    const borderGeom = new THREE.BufferGeometry();
    borderGeom.setAttribute('position', new THREE.Float32BufferAttribute([], 3));

    // 与渲染网格自适应三角剖分 100% 精确重心匹配的地表高程查询器（零悬浮、零穿模！）
    const sampleRawGround = (px, py) => {
        if (!Number.isFinite(px) || !Number.isFinite(py)) return LAND_SEAM_BASE_Y;
        const gx = Math.max(0, Math.min(GRID_W - 0.0001, px * GRID_W));
        const gy = Math.max(0, Math.min(GRID_H - 0.0001, py * GRID_H));
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const x1 = x0 + 1;
        const y1 = y0 + 1;
        const tx = gx - x0;
        const ty = gy - y0;
        const y00 = vWorldY[y0 * VW + x0];
        const y10 = vWorldY[y0 * VW + x1];
        const y01 = vWorldY[y1 * VW + x0];
        const y11 = vWorldY[y1 * VW + x1];
        let h;
        if (quadFlip[y0 * GRID_W + x0] === 0) {
            // 对角线 (0,0)-(1,1)
            if (tx >= ty) {
                h = y00 + (y10 - y00) * tx + (y11 - y10) * ty;
            } else {
                h = y00 + (y11 - y01) * tx + (y01 - y00) * ty;
            }
        } else {
            // 对角线 (1,0)-(0,1)
            if (tx + ty <= 1.0) {
                h = y00 + (y10 - y00) * tx + (y01 - y00) * ty;
            } else {
                h = y11 + (y01 - y11) * (1 - tx) + (y10 - y11) * (1 - ty);
            }
        }
        return h;
    };

    const sampleBorderElev = (px, py) => Math.max(SEA_LEVEL_Y + 0.05, sampleRawGround(px, py));

    const heightGrid = { width: GRID_W, height: GRID_H, elevations: vWorldY, diagonals: quadFlip };
    const sampleFootprintPeak = (footprint) => getTerrainPeakUnderFootprint(footprint, heightGrid, sampleBorderElev);

    // O(1) 地表坡度查询器（0 = 水平，1 = 垂直陡崖），供树木林线过滤与建筑贴地防穿模使用
    const sampleSurfaceSlope = (px, py) => {
        if (!Number.isFinite(px) || !Number.isFinite(py)) return 0;
        const gx = Math.max(0, Math.min(GRID_W - 0.0001, px * GRID_W));
        const gy = Math.max(0, Math.min(GRID_H - 0.0001, py * GRID_H));
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const x1 = x0 + 1;
        const y1 = y0 + 1;
        const tx = gx - x0;
        const ty = gy - y0;
        const ny00 = vNormals[(y0 * VW + x0) * 3 + 1];
        const ny10 = vNormals[(y0 * VW + x1) * 3 + 1];
        const ny01 = vNormals[(y1 * VW + x0) * 3 + 1];
        const ny11 = vNormals[(y1 * VW + x1) * 3 + 1];
        const ny = (ny00 * (1 - tx) + ny10 * tx) * (1 - ty) + (ny01 * (1 - tx) + ny11 * tx) * ty;
        return clamp(1.0 - ny, 0, 1);
    };

    // O(1) 零分配地表单位法线采样器（供载具/骑兵/火车贴坡俯仰侧倾物理对齐，零额外高度差采样开销！）
    const sampleSurfaceNormal = (px, py, out = [0, 1, 0]) => {
        if (!Number.isFinite(px) || !Number.isFinite(py)) {
            out[0] = 0; out[1] = 1; out[2] = 0;
            return out;
        }
        const gx = Math.max(0, Math.min(GRID_W - 0.0001, px * GRID_W));
        const gy = Math.max(0, Math.min(GRID_H - 0.0001, py * GRID_H));
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const x1 = x0 + 1;
        const y1 = y0 + 1;
        const tx = gx - x0;
        const ty = gy - y0;
        const i00 = (y0 * VW + x0) * 3;
        const i10 = (y0 * VW + x1) * 3;
        const i01 = (y1 * VW + x0) * 3;
        const i11 = (y1 * VW + x1) * 3;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const nx = vNormals[i00] * w00 + vNormals[i10] * w10 + vNormals[i01] * w01 + vNormals[i11] * w11;
        const ny = vNormals[i00 + 1] * w00 + vNormals[i10 + 1] * w10 + vNormals[i01 + 1] * w01 + vNormals[i11 + 1] * w11;
        const nz = vNormals[i00 + 2] * w00 + vNormals[i10 + 2] * w10 + vNormals[i01 + 2] * w01 + vNormals[i11 + 2] * w11;
        const invL = 1 / Math.max(1e-5, Math.hypot(nx, ny, nz));
        out[0] = nx * invL;
        out[1] = ny * invL;
        out[2] = nz * invL;
        return out;
    };

    for (let i = 0; i < regionIds.length; i += 1) {
        const reg = campaignMap?.regionsById?.[regionIds[i]];
        regionElevById[regionIds[i]] = reg
            ? sampleBorderElev(reg.planeX, reg.planeY)
            : LAND_SEAM_BASE_Y;
    }

    return {
        terrainGeom,
        borderGeom,
        coastGeom,
        regionIds,
        regionElevById,
        sharedBorderArcs: [],
        sampleBorderElev,
        sampleRawGround,
        sampleFootprintPeak,
        sampleSurfaceSlope,
        sampleSurfaceNormal,
    };
}
