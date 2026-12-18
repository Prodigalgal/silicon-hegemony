import { CONTINUOUS_BIOME, SOVEREIGNTY_H, SOVEREIGNTY_W } from './terrainGrid.js';

const TERRAIN_MOVE_COST = Object.freeze({
    PLAINS: 1.0,
    DESERT: 1.08,
    URBAN: 1.12,
    FOREST: 1.24,
    SWAMP: 1.44,
    MOUNTAINS: 1.66,
    MOUNTAIN: 1.66,
});

function hashSeedString(seedStr = 'silicon') {
    let h = 2166136261;
    const s = String(seedStr || 'silicon');
    for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0) || 1337;
}

function createMulberry32(seedInt) {
    let a = seedInt >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hash2D(x, y, salt = 0) {
    const s = Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453123;
    return s - Math.floor(s);
}

function smoothNoise2D(x, y, salt = 0) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash2D(ix, iy, salt);
    const b = hash2D(ix + 1, iy, salt);
    const c = hash2D(ix, iy + 1, salt);
    const d = hash2D(ix + 1, iy + 1, salt);
    return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

function fbmOrganic(px, py, salt = 0) {
    return (
        smoothNoise2D(px * 6.4 + 1.9, py * 6.4 + 3.7, salt) * 0.50
        + smoothNoise2D(px * 15.2 + 8.3, py * 15.2 + 12.1, salt) * 0.34
        + smoothNoise2D(px * 31.0 + 19.7, py * 31.0 + 5.3, salt) * 0.16
    );
}

function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

function smoothMax(a, b, k = 0.14) {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.max(a, b) + h * h * k * 0.25;
}

function blurFloatGrid(src, W, H, passes = 2) {
    let cur = new Float32Array(src);
    let next = new Float32Array(W * H);
    for (let p = 0; p < passes; p += 1) {
        for (let gy = 0; gy < H; gy += 1) {
            const y0 = Math.max(0, gy - 1);
            const y1 = Math.min(H - 1, gy + 1);
            for (let gx = 0; gx < W; gx += 1) {
                const x0 = Math.max(0, gx - 1);
                const x1 = Math.min(W - 1, gx + 1);
                let sum = 0;
                let wSum = 0;
                for (let ny = y0; ny <= y1; ny += 1) {
                    const row = ny * W;
                    for (let nx = x0; nx <= x1; nx += 1) {
                        const wgt = (nx === gx && ny === gy) ? 2.2 : ((nx === gx || ny === gy) ? 1.15 : 0.65);
                        sum += cur[row + nx] * wgt;
                        wSum += wgt;
                    }
                }
                next[gy * W + gx] = sum / wSum;
            }
        }
        const tmp = cur;
        cur = next;
        next = tmp;
    }
    return cur;
}

/**
 * 预采样二次贝塞尔脊线为紧凑折线段 + 包围盒，支持 O(1) 包围盒裁剪与精确带符号横截面距离（用于非对称断层坡面与支脉衔接）。
 */
function buildSpinePolyline(ax, ay, cx, cy, bx, by, segCount, padMargin) {
    const ptsX = new Float32Array(segCount + 1);
    const ptsY = new Float32Array(segCount + 1);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let s = 0; s <= segCount; s += 1) {
        const t = s / segCount;
        const omt = 1 - t;
        const qx = omt * omt * ax + 2 * omt * t * cx + t * t * bx;
        const qy = omt * omt * ay + 2 * omt * t * cy + t * t * by;
        ptsX[s] = qx;
        ptsY[s] = qy;
        if (qx < minX) minX = qx;
        if (qx > maxX) maxX = qx;
        if (qy < minY) minY = qy;
        if (qy > maxY) maxY = qy;
    }
    return {
        segCount,
        ptsX,
        ptsY,
        minX: minX - padMargin,
        maxX: maxX + padMargin,
        minY: minY - padMargin,
        maxY: maxY + padMargin,
    };
}

function evalSpinePolyline(poly, px, py, out) {
    if (px < poly.minX || px > poly.maxX || py < poly.minY || py > poly.maxY) {
        out.dist = 1e6;
        out.t = 0;
        out.side = 0;
        return false;
    }
    const n = poly.segCount;
    const xs = poly.ptsX;
    const ys = poly.ptsY;
    let bestD2 = Infinity;
    let bestT = 0;
    let bestCross = 0;
    for (let i = 0; i < n; i += 1) {
        const ax = xs[i];
        const ay = ys[i];
        const dx = xs[i + 1] - ax;
        const dy = ys[i + 1] - ay;
        const len2 = dx * dx + dy * dy;
        const localT = len2 > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
        const qx = ax + dx * localT;
        const qy = ay + dy * localT;
        const rx = px - qx;
        const ry = py - qy;
        const d2 = rx * rx + ry * ry;
        if (d2 < bestD2) {
            bestD2 = d2;
            bestT = (i + localT) / n;
            bestCross = dx * ry - dy * rx;
        }
    }
    out.dist = Math.sqrt(bestD2);
    out.t = bestT;
    out.side = bestCross >= 0 ? 1 : -1;
    return true;
}

/**
 * 脊状分形噪声 (Ridged Multifractal)：生成锐利连绵的山脊峰线与分岔细脊，杜绝均匀孤立圆锥。
 */
function ridgedMultifractal(x, y, salt) {
    const n1 = 1.0 - Math.abs(smoothNoise2D(x, y, salt) * 2.0 - 1.0);
    const r1 = n1 * n1;
    const n2 = 1.0 - Math.abs(smoothNoise2D(x * 2.12 + 5.7, y * 2.12 - 3.9, salt + 11.3) * 2.0 - 1.0);
    const r2 = n2 * n2 * Math.max(0.28, r1);
    const n3 = 1.0 - Math.abs(smoothNoise2D(x * 4.35 - 8.1, y * 4.35 + 6.4, salt + 23.7) * 2.0 - 1.0);
    const r3 = n3 * n3 * Math.max(0.22, r2);
    return r1 * 0.56 + r2 * 0.30 + r3 * 0.14;
}

/**
 * 在 240x150 连续陆地栅格上生成符合真实板块造山规律的一体化连续地形与自然山脉骨架：
 * - 依据大陆主轴生成 2~3 条具有明确构造走向的弯曲主山脊（附随机高度/宽度/非对称坡度峰群与自然鞍部山口）；
 * - 沿主山脊两侧交错延展 3~5 条渐隐支脉，并叠加树枝状坡面沟谷侵蚀（山脊-支脉-山谷-鞍部-山麓五级自然结构）；
 * - 不可通行山脉核心 (mountainMask) 精准控制在陆地 7.5%~9.5%（上限 < 10.5%），严格保护城心与大陆全连通性；
 * - 连通性开凿山口同步柔化压低高程场，使战略隘口在 3D 地形上呈现真实下凹鞍部/峡谷；
 * - 输出 C1 连续无断层高程场 elevationGrid、气候寒冷度场 climateColdGrid 与山麓影响场 foothillField。
 */
function buildContinuousTectonicMountains(regionGrid, organicNoise, W, H, campaignMap) {
    const total = W * H;
    const mountainMask = new Uint8Array(total);
    const elevationGrid = new Float32Array(total);
    const climateColdGrid = new Float32Array(total);
    const foothillField = new Float32Array(total);
    const biomeGrid = new Uint8Array(total);

    const seedInt = hashSeedString(campaignMap?.seed || 'silicon-hegemony');
    const rand = createMulberry32(seedInt ^ 0x9E3779B9);
    const salt = (seedInt % 97) * 0.37;

    // 1. 统计陆地单元格、距海 BFS 距离，以及大陆质心与主惯性走向角（赋予山脉明确的构造延伸方向）
    const coastDist = new Int16Array(total);
    coastDist.fill(-1);
    const bfsQ = new Int32Array(total);
    let qHead = 0;
    let qTail = 0;
    let landCellCount = 0;
    let minGx = W;
    let maxGx = 0;
    let minGy = H;
    let maxGy = 0;
    let sumX = 0;
    let sumY = 0;

    for (let gy = 0; gy < H; gy += 1) {
        const row = gy * W;
        for (let gx = 0; gx < W; gx += 1) {
            const idx = row + gx;
            if (regionGrid[idx] < 0) continue;
            landCellCount += 1;
            sumX += gx;
            sumY += gy;
            if (gx < minGx) minGx = gx;
            if (gx > maxGx) maxGx = gx;
            if (gy < minGy) minGy = gy;
            if (gy > maxGy) maxGy = gy;

            const isEdgeCoast = gx === 0 || gx === W - 1 || gy === 0 || gy === H - 1
                || regionGrid[idx - 1] < 0 || regionGrid[idx + 1] < 0
                || regionGrid[idx - W] < 0 || regionGrid[idx + W] < 0;
            if (isEdgeCoast) {
                coastDist[idx] = 0;
                bfsQ[qTail] = idx;
                qTail += 1;
            }
        }
    }

    const meanX = landCellCount > 0 ? sumX / landCellCount : W * 0.5;
    const meanY = landCellCount > 0 ? sumY / landCellCount : H * 0.5;
    let cxx = 0;
    let cxy = 0;
    let cyy = 0;
    if (landCellCount > 0) {
        for (let gy = minGy; gy <= maxGy; gy += 2) {
            const row = gy * W;
            for (let gx = minGx; gx <= maxGx; gx += 2) {
                if (regionGrid[row + gx] < 0) continue;
                const dx = gx - meanX;
                const dy = gy - meanY;
                cxx += dx * dx;
                cxy += dx * dy;
                cyy += dy * dy;
            }
        }
    }
    const majorAxisAngle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);

    while (qHead < qTail) {
        const cur = bfsQ[qHead];
        qHead += 1;
        const d = coastDist[cur] + 1;
        const gx = cur % W;
        const gy = (cur - gx) / W;
        if (gx > 0 && regionGrid[cur - 1] >= 0 && coastDist[cur - 1] < 0) {
            coastDist[cur - 1] = d;
            bfsQ[qTail] = cur - 1;
            qTail += 1;
        }
        if (gx + 1 < W && regionGrid[cur + 1] >= 0 && coastDist[cur + 1] < 0) {
            coastDist[cur + 1] = d;
            bfsQ[qTail] = cur + 1;
            qTail += 1;
        }
        if (gy > 0 && regionGrid[cur - W] >= 0 && coastDist[cur - W] < 0) {
            coastDist[cur - W] = d;
            bfsQ[qTail] = cur - W;
            qTail += 1;
        }
        if (gy + 1 < H && regionGrid[cur + W] >= 0 && coastDist[cur + W] < 0) {
            coastDist[cur + W] = d;
            bfsQ[qTail] = cur + W;
            qTail += 1;
        }
    }

    // 2. 构建城心保护区掩码（确保初始首都与区域核心绝不落入山脉）
    const protectedMask = new Uint8Array(total);
    const regionsById = campaignMap?.regionsById || {};
    const protectedHubCells = [];
    const regionKeys = Object.keys(regionsById);
    for (let i = 0; i < regionKeys.length; i += 1) {
        const reg = regionsById[regionKeys[i]];
        if (!reg || !Number.isFinite(reg.planeX) || !Number.isFinite(reg.planeY)) continue;
        const hx = Math.max(0, Math.min(W - 1, Math.floor(reg.planeX * W)));
        const hy = Math.max(0, Math.min(H - 1, Math.floor(reg.planeY * H)));
        if (regionGrid[hy * W + hx] >= 0) {
            protectedHubCells.push(hy * W + hx);
        }
        const clearR = 4;
        for (let dy = -clearR; dy <= clearR; dy += 1) {
            const ny = hy + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -clearR; dx <= clearR; dx += 1) {
                if (dx * dx + dy * dy > clearR * clearR + 1) continue;
                const nx = hx + dx;
                if (nx < 0 || nx >= W) continue;
                protectedMask[ny * W + nx] = 1;
            }
        }
    }

    // 若陆地太小（例如小型单元测试地图），跳过造山防止误堵
    if (landCellCount < 420) {
        for (let gy = 0; gy < H; gy += 1) {
            const py = (gy + 0.5) / H;
            const row = gy * W;
            for (let gx = 0; gx < W; gx += 1) {
                const i = row + gx;
                if (regionGrid[i] >= 0) {
                    elevationGrid[i] = 0.40 + organicNoise[i] * 0.16;
                    climateColdGrid[i] = Math.max(0, Math.min(1, Math.abs(py - 0.52) * 1.9));
                    biomeGrid[i] = CONTINUOUS_BIOME.PLAINS;
                }
            }
        }
        return {
            mountainMask,
            elevationGrid,
            climateColdGrid,
            foothillField,
            biomeGrid,
            mountainRanges: [],
            landCellCount,
            mountainCellCount: 0,
            mountainRatio: 0,
        };
    }

    // 3. 构建具有明确地质构造走向的主山脉群 + 非等距随机山峰包络 + 鞍部山口 + 树枝状支脉骨架
    const spanX = Math.max(24, maxGx - minGx);
    const spanY = Math.max(24, maxGy - minGy);
    const diagSpan = Math.hypot(spanX, spanY);
    const ridgeCount = landCellCount > 8000 ? 3 : 2;
    const tectonicTrend = majorAxisAngle + (rand() - 0.5) * 0.42;
    const ridges = [];
    const spurs = [];

    for (let r = 0; r < ridgeCount; r += 1) {
        const baseFrac = (r + 0.5) / ridgeCount;
        // 同一大陆上的主山脉遵循协调的构造走向（微幅交错偏移，杜绝杂乱无章的孤峰堆积）
        const angle = tectonicTrend + (r === 1 ? (rand() - 0.5) * 0.44 : (rand() - 0.5) * 0.30);
        const cxMid = minGx + spanX * (0.20 + baseFrac * 0.60 + (rand() - 0.5) * 0.10);
        const cyMid = minGy + spanY * (0.24 + ((r * 0.37 + rand() * 0.42) % 0.56));
        const halfLen = (0.17 + rand() * 0.13) * diagSpan;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const bend = (rand() - 0.5) * halfLen * 0.86;
        const ax = cxMid - cosA * halfLen;
        const ay = cyMid - sinA * halfLen;
        const bx = cxMid + cosA * halfLen;
        const by = cyMid + sinA * halfLen;
        const ctrlX = cxMid - sinA * bend;
        const ctrlY = cyMid + cosA * bend;

        // 沿主山脊生成 4~6 个非等距、高度/宽度/坡度各异的自然主峰节点，形成连绵起伏山脊线
        const peakCount = 4 + Math.floor(rand() * 3);
        const peaks = [];
        let cursorT = 0.10 + rand() * 0.06;
        for (let pk = 0; pk < peakCount; pk += 1) {
            const rem = peakCount - pk;
            const slotW = Math.max(0.075, (0.90 - cursorT) / rem);
            const pt = Math.min(0.91, cursorT + slotW * (0.20 + rand() * 0.60));
            cursorT = pt + 0.055;
            peaks.push({
                t: pt,
                height: 0.78 + rand() * 0.72, // 主峰高耸、次峰错落，避免雷同高度
                widthT: 0.085 + rand() * 0.105,
                sharpness: 1.05 + rand() * 0.65,
            });
        }

        // 在峰间间隙设置 1~2 处自然鞍部山口
        const passT1 = peaks.length >= 2
            ? (peaks[0].t + peaks[1].t) * 0.5 + (rand() - 0.5) * 0.025
            : 0.36 + rand() * 0.18;
        const passT2 = peaks.length >= 4
            ? (peaks[2].t + peaks[3].t) * 0.5 + (rand() - 0.5) * 0.025
            : (r === 0 ? 0.68 + rand() * 0.12 : -1);

        const baseHalfWidth = 2.65 + rand() * 1.15;
        const asymmetry = (rand() - 0.5) * 0.58; // 构造断层非对称坡度：一侧陡峭、另一侧缓降入丘陵
        const rangeHeightMult = 0.88 + rand() * 0.36; // 不同山系整体海拔有高低层次
        const foothillReach = baseHalfWidth * 3.5 + 4.4;
        const poly = buildSpinePolyline(ax, ay, ctrlX, ctrlY, bx, by, 20, foothillReach + 4);

        const ridgeObj = {
            ax,
            ay,
            cx: ctrlX,
            cy: ctrlY,
            bx,
            by,
            angle,
            baseHalfWidth,
            asymmetry,
            rangeHeightMult,
            foothillReach,
            peaks,
            passT1,
            passT2,
            widthPhase: rand() * Math.PI * 2,
            poly,
            spurIndices: [],
        };
        ridges.push(ridgeObj);

        // 沿主山脊交错衍生 4~6 条清晰立体的斜向支脉，平滑延展入山麓与平原，支脉间自然夹出深邃山谷！
        const spurCount = 4 + Math.floor(rand() * 3);
        let prevSide = rand() > 0.5 ? 1 : -1;
        for (let sp = 0; sp < spurCount; sp += 1) {
            const st = 0.14 + ((sp + 0.22 + rand() * 0.56) / spurCount) * 0.72;
            if (Math.abs(st - passT1) < 0.075 || (passT2 > 0 && Math.abs(st - passT2) < 0.075)) continue;
            const omt = 1 - st;
            const rootX = omt * omt * ax + 2 * omt * st * ctrlX + st * st * bx;
            const rootY = omt * omt * ay + 2 * omt * st * ctrlY + st * st * by;
            const tx = 2 * omt * (ctrlX - ax) + 2 * st * (bx - ctrlX);
            const ty = 2 * omt * (ctrlY - ay) + 2 * st * (by - ctrlY);
            const tAng = Math.atan2(ty, tx);
            const side = (rand() < 0.76) ? -prevSide : prevSide;
            prevSide = side;
            const diverge = side * (0.58 + rand() * 0.62); // 33°~69° 自然斜交分岔
            const spAng = tAng + diverge;
            const spLen = (10.5 + rand() * 14.5) * (0.76 + 0.36 * Math.sin(st * Math.PI));
            const spBend = (rand() - 0.5) * spLen * 0.45;
            const endX = rootX + Math.cos(spAng) * spLen;
            const endY = rootY + Math.sin(spAng) * spLen;
            const midX = (rootX + endX) * 0.5 - Math.sin(spAng) * spBend;
            const midY = (rootY + endY) * 0.5 + Math.cos(spAng) * spBend;
            const spHalfW = 1.65 + rand() * 1.15;
            const spReach = spHalfW * 3.2 + 3.4;
            const spPoly = buildSpinePolyline(rootX, rootY, midX, midY, endX, endY, 12, spReach + 3);
            ridgeObj.spurIndices.push(spurs.length);
            spurs.push({
                halfWidth: spHalfW,
                reach: spReach,
                heightMult: rangeHeightMult * (0.56 + rand() * 0.34),
                asymmetry: (rand() - 0.5) * 0.44,
                poly: spPoly,
            });
        }
    }

    // 4. 计算连续锐脊山脉骨架势能场（指数/帐篷式尖脊断面取代圆顶枕头包络，主脊 + 支脉 smooth-max 融合 + 沟谷切割）
    const targetRatio = 0.084;
    const targetCount = Math.max(20, Math.round(landCellCount * targetRatio));
    const coreSignalField = new Float32Array(total);
    const heightEnvelopeField = new Float32Array(total);
    const valleyField = new Float32Array(total);
    const candidateCells = [];
    const evalOut = { dist: 0, t: 0, side: 1 };

    for (let gy = minGy; gy <= maxGy; gy += 1) {
        const row = gy * W;
        for (let gx = minGx; gx <= maxGx; gx += 1) {
            const idx = row + gx;
            if (regionGrid[idx] < 0) continue;
            const cDist = coastDist[idx];

            // 多尺度域扭曲：消除任何人工曲线感，赋予山脊自然地质弯折
            const warpX = (smoothNoise2D(gx * 0.065 + 1.3, gy * 0.065 + 4.7, salt + 3.1) - 0.5) * 4.8
                + (smoothNoise2D(gx * 0.165, gy * 0.165, salt + 9.4) - 0.5) * 1.8;
            const warpY = (smoothNoise2D(gx * 0.065 + 8.9, gy * 0.065 + 2.1, salt + 5.7) - 0.5) * 4.8
                + (smoothNoise2D(gx * 0.165 + 3.2, gy * 0.165 + 7.6, salt + 12.2) - 0.5) * 1.8;
            const qx = gx + warpX;
            const qy = gy + warpY;

            // 中高频脊状分形噪声：直接在山脊上刻画出尖锐棱线与支脉细脊
            const ridgeTex = ridgedMultifractal(gx * 0.135, gy * 0.135, salt + 17.3);
            const detailRidge = ridgedMultifractal(gx * 0.245 + 4.1, gy * 0.245 - 2.6, salt + 29.1);
            // 树枝状 V 型沟谷侵蚀场
            const vNoise1 = Math.abs(smoothNoise2D(qx * 0.155 + 2.4, qy * 0.155 - 5.1, salt + 41.3) * 2.0 - 1.0);
            const vNoise2 = Math.abs(smoothNoise2D(qx * 0.275 - 6.3, qy * 0.275 + 3.8, salt + 53.7) * 2.0 - 1.0);
            const valleyCut = (1.0 - smoothstep(0.0, 0.36, vNoise1)) * 0.65 + (1.0 - smoothstep(0.0, 0.30, vNoise2)) * 0.35;
            valleyField[idx] = valleyCut;

            let bestCore = 0;
            let bestMass = 0;
            let bestFoothill = 0;

            for (let r = 0; r < ridges.length; r += 1) {
                const rg = ridges[r];
                if (!evalSpinePolyline(rg.poly, qx, qy, evalOut)) continue;
                const { dist, t, side } = evalOut;

                const endTaper = Math.sin(Math.max(0.015, Math.min(0.985, t)) * Math.PI);
                const spineBackbone = Math.pow(endTaper, 0.58);
                const widthMod = 0.74 + 0.36 * spineBackbone + 0.20 * Math.sin(t * 10.5 + rg.widthPhase);
                const sideScale = 1.0 + side * rg.asymmetry;
                const effCoreW = rg.baseHalfWidth * widthMod * sideScale;
                const effFootW = rg.foothillReach * (0.64 + 0.42 * spineBackbone) * (0.84 + 0.22 * sideScale);

                // 鞍部山口：柔和下凹形成高峻山峰之间的天然鞍部/垭口（主干依然连绵，山口清晰可辨）
                const dPass1 = (t - rg.passT1) / 0.082;
                let passAtten = 1.0 - 0.64 * Math.exp(-dPass1 * dPass1);
                if (rg.passT2 > 0) {
                    const dPass2 = (t - rg.passT2) / 0.074;
                    passAtten *= (1.0 - 0.60 * Math.exp(-dPass2 * dPass2));
                }

                // 沿脊连续骨干 + 非等距随机高峰叠加：主山脉绵延不断，峰峦高低错落
                let peakEnv = 0.68 * spineBackbone;
                for (let pk = 0; pk < rg.peaks.length; pk += 1) {
                    const p = rg.peaks[pk];
                    const dt = (t - p.t) / p.widthT;
                    const bump = p.height * Math.exp(-Math.pow(Math.abs(dt), p.sharpness));
                    if (bump > peakEnv) peakEnv = bump;
                }
                peakEnv *= passAtten * rg.rangeHeightMult;

                // 山麓裙摆（凹曲线向平原自然融平，零硬边）
                const footLin = Math.max(0, 1.0 - dist / effFootW);
                const footConcave = footLin * footLin * Math.exp(-dist / Math.max(2.5, effFootW * 0.72));
                const footContrib = footConcave * (0.55 + 0.45 * peakEnv);
                if (footContrib > bestFoothill) bestFoothill = footContrib;

                // 锐脊指数-帐篷断面：dist=0 处为尖锐山脊棱线（一阶导数非零，彻底告别圆滑面包枕头！），两侧凹弧陡降至山麓！
                const reachSpan = Math.max(2.4, effCoreW * 3.0);
                const lin = Math.max(0, 1.0 - dist / reachSpan);
                const sharpTent = lin * Math.exp(-dist / Math.max(1.25, effCoreW * 1.05));
                const coreSig = sharpTent * passAtten * (0.72 + ridgeTex * 0.42);
                if (coreSig > bestCore) bestCore = coreSig;

                const massHeight = sharpTent * peakEnv * (0.76 + ridgeTex * 0.42 + detailRidge * 0.18);
                bestMass = smoothMax(bestMass, massHeight, 0.12);
            }

            // 累加斜向支脉：同样采用锐脊帐篷断面，清晰分叉并在支脉间刻出深谷！
            for (let sp = 0; sp < spurs.length; sp += 1) {
                const sr = spurs[sp];
                if (!evalSpinePolyline(sr.poly, qx, qy, evalOut)) continue;
                const { dist, t, side } = evalOut;
                const alongTaper = Math.pow(Math.max(0, 1.0 - t), 1.08);
                const sideScale = 1.0 + side * sr.asymmetry;
                const effW = sr.halfWidth * (0.42 + 0.68 * alongTaper) * sideScale;
                const effFoot = sr.reach * (0.48 + 0.56 * alongTaper);

                const footF = Math.max(0, 1.0 - dist / effFoot);
                const footVal = footF * footF * alongTaper * 0.75;
                if (footVal > bestFoothill) bestFoothill = footVal;

                const spSpan = Math.max(1.8, effW * 2.8);
                const spLin = Math.max(0, 1.0 - dist / spSpan);
                const spTent = spLin * Math.exp(-dist / Math.max(1.0, effW * 1.02));
                const spMass = spTent * alongTaper * sr.heightMult * (0.76 + ridgeTex * 0.38 + detailRidge * 0.14);
                bestMass = smoothMax(bestMass, spMass, 0.14);

                const spCore = spTent * Math.max(0, 1.0 - t * 1.35) * 0.80 * (0.70 + ridgeTex * 0.36);
                if (spCore > bestCore) bestCore = spCore;
            }

            // 在山腰至山麓带雕刻明显沟谷（主峰脊线保持巍峨锐利）
            const midSlopeBand = smoothstep(0.08, 0.44, bestMass) * (1.0 - smoothstep(0.95, 1.45, bestMass));
            const carvedMass = Math.max(0, bestMass - valleyCut * midSlopeBand * 0.44);

            coreSignalField[idx] = bestCore;
            heightEnvelopeField[idx] = carvedMass;
            foothillField[idx] = Math.min(1, bestFoothill);

            if (cDist >= 2 && !protectedMask[idx] && bestCore > 0.13 && carvedMass > 0.18) {
                candidateCells.push({ idx, score: bestCore * 0.65 + carvedMass * 0.35 + ridgeTex * 0.08 });
            }
        }
    }

    candidateCells.sort((a, b) => b.score - a.score);
    let mountainCellCount = 0;
    const maxBudget = Math.min(candidateCells.length, Math.round(landCellCount * 0.092));
    for (let i = 0; i < Math.min(targetCount, maxBudget); i += 1) {
        const idx = candidateCells[i].idx;
        mountainMask[idx] = 1;
        mountainCellCount += 1;
    }

    // 4b. 双轮封堵山脉边缘 1 格凹陷死角与内部微孔（防止寻路/单位钻入山崖 3 面围死的 U 型陷阱卡死！）
    const maxHoleCap = Math.round(landCellCount * 0.098);
    for (let pass = 0; pass < 2; pass += 1) {
        const holeFills = [];
        for (let gy = Math.max(1, minGy); gy <= Math.min(H - 2, maxGy); gy += 1) {
            const row = gy * W;
            for (let gx = Math.max(1, minGx); gx <= Math.min(W - 2, maxGx); gx += 1) {
                const idx = row + gx;
                if (mountainMask[idx] || regionGrid[idx] < 0 || protectedMask[idx]) continue;
                const orth = (mountainMask[idx - 1] ? 1 : 0)
                    + (mountainMask[idx + 1] ? 1 : 0)
                    + (mountainMask[idx - W] ? 1 : 0)
                    + (mountainMask[idx + W] ? 1 : 0);
                if (orth >= 3) {
                    holeFills.push(idx);
                }
            }
        }
        if (holeFills.length === 0) break;
        for (let i = 0; i < holeFills.length && mountainCellCount < maxHoleCap; i += 1) {
            mountainMask[holeFills[i]] = 1;
            mountainCellCount += 1;
        }
    }

    // 5. 连通性守护：若任一原本相连的城心因山脉被切隔，沿两城心最短直线开凿 5 格宽天然山口走廊，
    //    并同步记录 passCarveField 在连续高程场上柔化压低山体，形成真实可见的鞍部峡谷！
    const passCarveRaw = new Float32Array(total);
    let carvedAnyPass = false;
    if (protectedHubCells.length > 1 && mountainCellCount > 0) {
        const baseComp = new Int32Array(total);
        baseComp.fill(-1);
        let compId = 0;
        for (let i = 0; i < total; i += 1) {
            if (regionGrid[i] < 0 || baseComp[i] >= 0) continue;
            let h = 0;
            let t = 0;
            baseComp[i] = compId;
            bfsQ[t++] = i;
            while (h < t) {
                const cur = bfsQ[h++];
                const x = cur % W;
                const y = (cur - x) / W;
                if (x > 0 && regionGrid[cur - 1] >= 0 && baseComp[cur - 1] < 0) { baseComp[cur - 1] = compId; bfsQ[t++] = cur - 1; }
                if (x + 1 < W && regionGrid[cur + 1] >= 0 && baseComp[cur + 1] < 0) { baseComp[cur + 1] = compId; bfsQ[t++] = cur + 1; }
                if (y > 0 && regionGrid[cur - W] >= 0 && baseComp[cur - W] < 0) { baseComp[cur - W] = compId; bfsQ[t++] = cur - W; }
                if (y + 1 < H && regionGrid[cur + W] >= 0 && baseComp[cur + W] < 0) { baseComp[cur + W] = compId; bfsQ[t++] = cur + W; }
            }
            compId += 1;
        }

        const passVisited = new Int32Array(total);
        const hubsByBaseComp = new Map();
        for (let i = 0; i < protectedHubCells.length; i += 1) {
            const cell = protectedHubCells[i];
            const bc = baseComp[cell];
            if (bc < 0) continue;
            if (!hubsByBaseComp.has(bc)) hubsByBaseComp.set(bc, []);
            hubsByBaseComp.get(bc).push(cell);
        }

        let visitEpoch = 1;
        hubsByBaseComp.forEach((hubs) => {
            if (hubs.length <= 1) return;
            for (let attempt = 0; attempt < 6; attempt += 1) {
                visitEpoch += 1;
                const root = hubs[0];
                let h = 0;
                let t = 0;
                passVisited[root] = visitEpoch;
                bfsQ[t++] = root;
                while (h < t) {
                    const cur = bfsQ[h++];
                    const x = cur % W;
                    const y = (cur - x) / W;
                    if (x > 0 && regionGrid[cur - 1] >= 0 && !mountainMask[cur - 1] && passVisited[cur - 1] !== visitEpoch) { passVisited[cur - 1] = visitEpoch; bfsQ[t++] = cur - 1; }
                    if (x + 1 < W && regionGrid[cur + 1] >= 0 && !mountainMask[cur + 1] && passVisited[cur + 1] !== visitEpoch) { passVisited[cur + 1] = visitEpoch; bfsQ[t++] = cur + 1; }
                    if (y > 0 && regionGrid[cur - W] >= 0 && !mountainMask[cur - W] && passVisited[cur - W] !== visitEpoch) { passVisited[cur - W] = visitEpoch; bfsQ[t++] = cur - W; }
                    if (y + 1 < H && regionGrid[cur + W] >= 0 && !mountainMask[cur + W] && passVisited[cur + W] !== visitEpoch) { passVisited[cur + W] = visitEpoch; bfsQ[t++] = cur + W; }
                }
                const isolatedHub = hubs.find((cell) => passVisited[cell] !== visitEpoch);
                if (isolatedHub === undefined) break;

                const x0 = isolatedHub % W;
                const y0 = (isolatedHub - x0) / W;
                const x1 = root % W;
                const y1 = (root - x1) / W;
                const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
                for (let s = 0; s <= steps; s += 1) {
                    const fx = Math.round(x0 + ((x1 - x0) * s) / steps);
                    const fy = Math.round(y0 + ((y1 - y0) * s) / steps);
                    for (let dy = -2; dy <= 2; dy += 1) {
                        const ny = fy + dy;
                        if (ny < 0 || ny >= H) continue;
                        for (let dx = -2; dx <= 2; dx += 1) {
                            const d2 = dx * dx + dy * dy;
                            if (d2 > 5) continue;
                            const nx = fx + dx;
                            if (nx < 0 || nx >= W) continue;
                            const ni = ny * W + nx;
                            if (mountainMask[ni]) {
                                mountainMask[ni] = 0;
                                mountainCellCount -= 1;
                                carvedAnyPass = true;
                            }
                            const w = Math.max(0, 1 - d2 / 6.5);
                            if (w > passCarveRaw[ni]) passCarveRaw[ni] = w;
                        }
                    }
                }
            }
        });
    }

    const passCarveSmooth = carvedAnyPass ? blurFloatGrid(passCarveRaw, W, H, 2) : passCarveRaw;

    // 5b. 仅做单轮轻量核心柔化 + 城心平滑缓坡掩码（确保城池周边与可通行山麓绝不出现 60° 陡崖断层，视觉山体与 mountainMask 严格一致！）
    const mtnCoreFloat = new Float32Array(total);
    const protectedFloat = new Float32Array(total);
    for (let i = 0; i < total; i += 1) {
        mtnCoreFloat[i] = mountainMask[i] ? 1.0 : 0.0;
        protectedFloat[i] = protectedMask[i] ? 1.0 : 0.0;
    }
    const smoothMtnCore = blurFloatGrid(mtnCoreFloat, W, H, 1);
    const protectedSmooth = blurFloatGrid(protectedFloat, W, H, 2);

    // 6. 构建一体化连续五级高程场 elevationGrid、气候寒冷度场 climateColdGrid 与雨影生态 biomeGrid
    for (let gy = 0; gy < H; gy += 1) {
        const row = gy * W;
        const py = (gy + 0.5) / H;
        // 纬度气候基线：南北高纬较寒、中低纬较暖，叠加宏观海洋性/大陆性气候起伏
        const latCold = smoothstep(0.12, 0.46, Math.abs(py - 0.52));
        for (let gx = 0; gx < W; gx += 1) {
            const idx = row + gx;
            if (regionGrid[idx] < 0) {
                elevationGrid[idx] = 0;
                climateColdGrid[idx] = 0;
                foothillField[idx] = 0;
                biomeGrid[idx] = CONTINUOUS_BIOME.PLAINS;
                continue;
            }
            const cDist = Math.max(0, coastDist[idx]);
            const coastFade = smoothstep(0.0, 5.0, cDist);
            const inlandLift = Math.min(0.22, Math.pow(cDist, 0.72) * 0.028);
            const n = organicNoise[idx];

            // 广域柔和丘陵带（独立于主山脉之外的起伏低丘，赋予平原温和地形变化；靠近城心与海岸自动柔化平缓）
            const hillNoise = smoothNoise2D(gx * 0.052 + 4.1, gy * 0.052 - 2.3, salt + 61.1);
            const hillDetail = smoothNoise2D(gx * 0.12 - 1.8, gy * 0.12 + 6.4, salt + 71.9);
            const cityFlat = protectedMask[idx] ? 0.30 : 1.0;
            const rollingHills = Math.max(0, hillNoise - 0.54) * 0.62 * (0.65 + 0.35 * hillDetail) * coastFade * cityFlat;

            // 连续锐脊山脉隆起：城心保护区与山口走廊同步柔化压低山体，杜绝城旁可通行格耸起 60° 绝壁！
            const isMtnCore = mountainMask[idx] !== 0;
            const cityMtnDamp = isMtnCore ? 1.0 : (1.0 - 0.68 * protectedSmooth[idx]);
            const passDamp = (1.0 - 0.78 * passCarveSmooth[idx]) * cityMtnDamp;
            const mass = heightEnvelopeField[idx] * passDamp * coastFade;
            const coreBoost = smoothMtnCore[idx] * passDamp * coastFade;
            const crag = ridgedMultifractal(gx * 0.21 + 7.2, gy * 0.21 - 4.4, salt + 83.5);
            const footApron = foothillField[idx] * passDamp * coastFade;

            // 连续五级海拔合成：平原 0.34~0.58 | 丘陵 0.58~0.95 | 可通行山麓缓坡 0.90~1.34 | 不可通行山腰/主脊尖峰 1.50~4.60
            const baseElev = 0.34 + inlandLift + (n - 0.5) * 0.09 * coastFade + rollingHills;
            const mountainUplift = footApron * 0.38
                + mass * 1.92
                + coreBoost * (0.32 + crag * 0.88) * (0.65 + Math.min(1.10, mass * 0.75));
            let finalElev = Math.max(0.24, baseElev + mountainUplift);
            if (!isMtnCore && finalElev > 1.06) {
                // C1 平滑上限压缩：可通行山麓最高平稳过渡至 ~1.36（温和可走坡面），确保所有视觉高耸绝壁都严格位于 mountainMask 内！
                const excess = finalElev - 1.06;
                finalElev = 1.06 + (excess / (1.0 + excess * 2.4)) * 0.72;
            }
            elevationGrid[idx] = finalElev;

            // 气候寒冷度（0=暖热干燥低纬, 1=严寒高纬），控制积雪线高度
            const macroClimate = smoothNoise2D(gx * 0.026 + 3.4, gy * 0.026 + 8.1, salt + 31.1);
            const continentalCool = Math.min(0.18, cDist * 0.008);
            const coldVal = Math.max(0, Math.min(1, latCold * 0.62 + (1.0 - macroClimate) * 0.28 + continentalCool));
            climateColdGrid[idx] = coldVal;

            if (mountainMask[idx]) {
                biomeGrid[idx] = CONTINUOUS_BIOME.MOUNTAINS;
            } else {
                // 雨影判定：检测西侧 2~12 格内是否存在山脉阻挡湿润海风
                let blockedByWestRidge = false;
                let nearEastWindward = false;
                for (let d = 2; d <= 12; d += 2) {
                    if (gx - d >= 0 && mountainMask[row + gx - d]) blockedByWestRidge = true;
                    if (gx + d < W && mountainMask[row + gx + d]) nearEastWindward = true;
                }

                const moisture = smoothNoise2D(gx * 0.055, gy * 0.055, salt + 19.3)
                    + (cDist <= 3 ? 0.16 : 0)
                    + (nearEastWindward ? 0.22 : 0)
                    - (blockedByWestRidge ? 0.28 : 0);
                const heat = 1.0 - coldVal;

                if (cDist <= 2 && moisture > 0.72 && n < 0.42) {
                    biomeGrid[idx] = CONTINUOUS_BIOME.SWAMP;
                } else if (blockedByWestRidge && moisture < 0.36 && heat > 0.52) {
                    biomeGrid[idx] = CONTINUOUS_BIOME.DESERT;
                } else if (moisture > 0.54) {
                    biomeGrid[idx] = CONTINUOUS_BIOME.FOREST;
                } else {
                    biomeGrid[idx] = CONTINUOUS_BIOME.PLAINS;
                }
            }
        }
    }

    const mountainRanges = ridges.map((rg, ri) => ({
        index: ri,
        angle: Number(rg.angle.toFixed(3)),
        peakCount: rg.peaks.length,
        spurCount: rg.spurIndices.length,
        rangeHeightMult: Number(rg.rangeHeightMult.toFixed(3)),
    }));

    return {
        mountainMask,
        elevationGrid,
        climateColdGrid,
        foothillField,
        biomeGrid,
        mountainRanges,
        landCellCount,
        mountainCellCount,
        mountainRatio: landCellCount > 0 ? mountainCellCount / landCellCount : 0,
    };
}

export function buildGeneratedLandscape(campaignMap) {
    const W = SOVEREIGNTY_W;
    const H = SOVEREIGNTY_H;
    const total = W * H;
    const regionIds = Array.isArray(campaignMap.regionIds) && campaignMap.regionIds.length > 0
        ? campaignMap.regionIds
        : Object.keys(campaignMap.regionsById);
    const regionIndexById = new Map(regionIds.map((id, idx) => [id, idx]));
    const regionGrid = new Int16Array(total);
    regionGrid.fill(-1);
    const terrainCost = new Float32Array(total);
    terrainCost.fill(99);
    const organicNoise = new Float32Array(total);
    const regionCellCounts = new Int32Array(regionIds.length);
    const regionBBoxes = new Array(regionIds.length);

    for (let gy = 0; gy < H; gy += 1) {
        const py = (gy + 0.5) / H;
        const row = gy * W;
        for (let gx = 0; gx < W; gx += 1) {
            organicNoise[row + gx] = fbmOrganic((gx + 0.5) / W, py);
        }
    }

    const xs = [];
    const rasterizeRings = (rings, rIdx, baseCost, boundsAcc) => {
        const outer = rings[0];
        if (!Array.isArray(outer) || outer.length < 3) return;
        let ringMinY = 1;
        let ringMaxY = 0;
        for (let i = 0; i < outer.length; i += 1) {
            const ry = outer[i][1];
            if (ry < ringMinY) ringMinY = ry;
            if (ry > ringMaxY) ringMaxY = ry;
        }
        const sy0 = Math.max(0, Math.floor(ringMinY * H));
        const sy1 = Math.min(H - 1, Math.ceil(ringMaxY * H));

        for (let gy = sy0; gy <= sy1; gy += 1) {
            const py = (gy + 0.5) / H;
            xs.length = 0;
            for (let r = 0; r < rings.length; r += 1) {
                const ring = rings[r];
                if (!Array.isArray(ring) || ring.length < 3) continue;
                const n = ring.length;
                for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
                    const yi = ring[i][1];
                    const yj = ring[j][1];
                    if ((yi > py) !== (yj > py)) {
                        const xi = ring[i][0];
                        const xj = ring[j][0];
                        xs.push(xi + ((py - yi) * (xj - xi)) / (yj - yi));
                    }
                }
            }
            if (xs.length < 2) continue;
            xs.sort((a, b) => a - b);
            const rowOff = gy * W;
            for (let k = 0; k + 1 < xs.length; k += 2) {
                const gx0 = Math.max(0, Math.floor(xs[k] * W));
                const gx1 = Math.min(W - 1, Math.ceil(xs[k + 1] * W) - 1);
                for (let gx = gx0; gx <= gx1; gx += 1) {
                    const idx = rowOff + gx;
                    if (regionGrid[idx] !== rIdx) {
                        regionGrid[idx] = rIdx;
                        boundsAcc.count += 1;
                    }
                    terrainCost[idx] = baseCost * (0.84 + organicNoise[idx] * 0.34);
                    if (gx < boundsAcc.minX) boundsAcc.minX = gx;
                    if (gx > boundsAcc.maxX) boundsAcc.maxX = gx;
                    if (gy < boundsAcc.minY) boundsAcc.minY = gy;
                    if (gy > boundsAcc.maxY) boundsAcc.maxY = gy;
                }
            }
        }
    };

    const hasTilesGrid = Boolean(
        campaignMap.tilesById
        && Array.isArray(campaignMap.tileIds)
        && campaignMap.tileIds.length > 0,
    );

    if (hasTilesGrid) {
        // 优先直接光栅化真实陆地六角微地块（tilesById）：100% 精确还原多岛、海湾与内海孔洞，绝不因外包络多边形误填海域或丢失离岛！
        const boundsByRegion = Array.from({ length: regionIds.length }, () => ({
            minX: W,
            minY: H,
            maxX: -1,
            maxY: -1,
            count: 0,
        }));
        for (let t = 0; t < campaignMap.tileIds.length; t += 1) {
            const tile = campaignMap.tilesById[campaignMap.tileIds[t]];
            if (!tile || !Array.isArray(tile.polygon) || tile.polygon.length < 3) continue;
            const rIdx = regionIndexById.get(tile.stateId);
            if (rIdx === undefined) continue;
            const reg = campaignMap.regionsById[tile.stateId];
            const terrainKey = String(tile.terrain || reg?.terrain || 'PLAINS').toUpperCase();
            const baseCost = TERRAIN_MOVE_COST[terrainKey] ?? 1.0;
            rasterizeRings([tile.polygon], rIdx, baseCost, boundsByRegion[rIdx]);
        }
        for (let rIdx = 0; rIdx < regionIds.length; rIdx += 1) {
            const b = boundsByRegion[rIdx];
            const region = campaignMap.regionsById[regionIds[rIdx]];
            if (b.count === 0 && region && Number.isFinite(region.planeX) && Number.isFinite(region.planeY)) {
                const gx = Math.max(0, Math.min(W - 1, Math.floor(region.planeX * W)));
                const gy = Math.max(0, Math.min(H - 1, Math.floor(region.planeY * H)));
                const idx = gy * W + gx;
                regionGrid[idx] = rIdx;
                terrainCost[idx] = 1.0;
                b.minX = b.maxX = gx;
                b.minY = b.maxY = gy;
                b.count = 1;
            }
            regionCellCounts[rIdx] = b.count;
            regionBBoxes[rIdx] = b.count > 0 ? { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY } : null;
        }
    } else {
        for (let rIdx = 0; rIdx < regionIds.length; rIdx += 1) {
            const id = regionIds[rIdx];
            const region = campaignMap.regionsById[id];
            if (!region) continue;
            const terrainKey = String(region.terrain || 'PLAINS').toUpperCase();
            const baseCost = TERRAIN_MOVE_COST[terrainKey] ?? 1.0;
            const boundsAcc = { minX: W, minY: H, maxX: -1, maxY: -1, count: 0 };

            const parts = Array.isArray(region.polygonParts) && region.polygonParts.length > 0
                ? region.polygonParts
                : ((Array.isArray(region.polygons) && region.polygons.length > 0
                    ? region.polygons
                    : (Array.isArray(region.polygon) ? [region.polygon] : [])
                ).map((outer) => ({ outer, holes: [] })));

            for (let p = 0; p < parts.length; p += 1) {
                const outer = parts[p]?.outer;
                if (!Array.isArray(outer) || outer.length < 3) continue;
                const rings = [outer, ...(Array.isArray(parts[p]?.holes) ? parts[p].holes : [])];
                rasterizeRings(rings, rIdx, baseCost, boundsAcc);
            }

            if (boundsAcc.count === 0 && Number.isFinite(region.planeX) && Number.isFinite(region.planeY)) {
                const gx = Math.max(0, Math.min(W - 1, Math.floor(region.planeX * W)));
                const gy = Math.max(0, Math.min(H - 1, Math.floor(region.planeY * H)));
                const idx = gy * W + gx;
                regionGrid[idx] = rIdx;
                terrainCost[idx] = baseCost;
                boundsAcc.minX = boundsAcc.maxX = gx;
                boundsAcc.minY = boundsAcc.maxY = gy;
                boundsAcc.count = 1;
            }

            regionCellCounts[rIdx] = boundsAcc.count;
            regionBBoxes[rIdx] = boundsAcc.count > 0
                ? { minX: boundsAcc.minX, minY: boundsAcc.minY, maxX: boundsAcc.maxX, maxY: boundsAcc.maxY }
                : null;
        }
    }

    return {
        regionIds, regionIndexById, regionGrid, terrainCost, organicNoise, regionCellCounts, regionBBoxes,
        tectonic: buildContinuousTectonicMountains(regionGrid, organicNoise, W, H, campaignMap),
    };
}
