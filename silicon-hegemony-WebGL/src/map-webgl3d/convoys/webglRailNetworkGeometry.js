import { LAND_SEAM_BASE_Y, planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';
import * as THREE from 'three';
import { RAIL_GAUGE_WORLD, RAIL_HEAD_WORLD } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';

const RAIL_SUBDIV_CACHE = new WeakMap();

/**
 * 切分铁路折线为「已由工人铺设完工段 [0..progress]」与「前方待施工勘测路基段 [progress..1]」，并自动细分确保紧密贴合地形起伏。
 */
function splitAndSubdivideRailPolyline(waypoints, progress, sampleSurfaceElev) {
    if (!Array.isArray(waypoints) || waypoints.length < 2) {
        return { built: [], survey: [] };
    }
    const elevFn = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev : null;
    let cached = RAIL_SUBDIV_CACHE.get(waypoints);
    if (!cached || cached.elevFn !== elevFn || cached.len !== waypoints.length) {
        // 先将粗折线细分为 <= 0.45 世界单位的致密采样点，确保越坡贴地绝不穿山埋入土丘！
        const dense = [];
        for (let i = 0; i < waypoints.length - 1; i += 1) {
            const a = waypoints[i];
            const b = waypoints[i + 1];
            const ax = planeXToWorldX(a[0]);
            const az = planeYToWorldZ(a[1]);
            const bx = planeXToWorldX(b[0]);
            const bz = planeYToWorldZ(b[1]);
            const segW = Math.hypot(bx - ax, bz - az);
            const steps = Math.max(1, Math.min(32, Math.ceil(segW / 0.44)));
            for (let s = 0; s < steps; s += 1) {
                const t = s / steps;
                dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
        dense.push(waypoints[waypoints.length - 1]);

        // 采样 3D 坐标与路肩最高高程（中心与左右路肩取 max，防止斜坡单侧被地形土坡吞没！）
        const worldPts = new Array(dense.length);
        for (let i = 0; i < dense.length; i += 1) {
            const p = dense[i];
            let topE = LAND_SEAM_BASE_Y;
            if (elevFn) {
                const prev = dense[Math.max(0, i - 1)];
                const next = dense[Math.min(dense.length - 1, i + 1)];
                const dpx = next[0] - prev[0];
                const dpy = next[1] - prev[1];
                const dLen = Math.max(1e-6, Math.hypot(dpx, dpy));
                const rpx = (-dpy / dLen) * 0.0018;
                const rpy = (dpx / dLen) * 0.0018;
                const eC = elevFn(p[0], p[1]);
                const eL = elevFn(Math.max(0.002, Math.min(0.998, p[0] + rpx)), Math.max(0.002, Math.min(0.998, p[1] + rpy)));
                const eR = elevFn(Math.max(0.002, Math.min(0.998, p[0] - rpx)), Math.max(0.002, Math.min(0.998, p[1] - rpy)));
                topE = Math.max(eC, eL, eR);
            }
            worldPts[i] = [planeXToWorldX(p[0]), topE, planeYToWorldZ(p[1])];
        }
        // 单轮向上包络平滑纵断面，确保铁路平顺跨越起伏小土丘，绝不出现折断台阶！
        for (let i = 1; i < worldPts.length - 1; i += 1) {
            const avgY = (worldPts[i - 1][1] + worldPts[i][1] * 2 + worldPts[i + 1][1]) * 0.25;
            worldPts[i][1] = Math.max(worldPts[i][1], avgY);
        }

        // 计算累计 3D 弧长并缓存，铺轨进度从 0%->100% 递增期间免重复地形采样！
        const cumLen = new Float32Array(worldPts.length);
        for (let i = 1; i < worldPts.length; i += 1) {
            const dx = worldPts[i][0] - worldPts[i - 1][0];
            const dy = worldPts[i][1] - worldPts[i - 1][1];
            const dz = worldPts[i][2] - worldPts[i - 1][2];
            cumLen[i] = cumLen[i - 1] + Math.hypot(dx, dy, dz);
        }
        cached = {
            elevFn,
            len: waypoints.length,
            worldPts,
            cumLen,
            totalW: cumLen[worldPts.length - 1],
        };
        RAIL_SUBDIV_CACHE.set(waypoints, cached);
    }

    const { worldPts, cumLen, totalW } = cached;
    if (totalW < 0.08) return { built: [], survey: [] };

    const clampedProg = Math.max(0, Math.min(1, Number(progress) || 0));
    if (clampedProg >= 0.999) return { built: worldPts, survey: [] };
    if (clampedProg <= 0.001) return { built: [], survey: worldPts };

    const splitDist = totalW * clampedProg;
    const built = [worldPts[0]];
    const survey = [];
    let splitDone = false;
    for (let i = 1; i < worldPts.length; i += 1) {
        if (!splitDone) {
            if (cumLen[i] < splitDist) {
                built.push(worldPts[i]);
            } else {
                const segL = Math.max(1e-6, cumLen[i] - cumLen[i - 1]);
                const t = Math.max(0, Math.min(1, (splitDist - cumLen[i - 1]) / segL));
                const a = worldPts[i - 1];
                const b = worldPts[i];
                const mid = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
                built.push(mid);
                survey.push(mid, worldPts[i]);
                splitDone = true;
            }
        } else {
            survey.push(worldPts[i]);
        }
    }
    return { built, survey };
}

/**
 * 构建连续焊接斜接（mitered）3D 铁路几何体：
 * - 梯形碎石道砟路基（底裙深入地表 -0.15，绝不悬空或被斜坡埋没）；
 * - 连续焊接双轨金属钢轨（无缝平滑弯道，彻底告别直角断开与锯齿）；
 * - 严格贴合三维坡度的深褐木枕木；
 * - 未完工施工段浅沙勘测路床 + 橘顶木质测量标桩。
 */
export function buildWeldedRailNetworkGeometries(railCorridors, sampleSurfaceElev) {
    const ballastPos = [];
    const ballastIdx = [];
    const steelPos = [];
    const steelIdx = [];
    const sleeperPos = [];
    const sleeperIdx = [];
    const surveyPos = [];
    const surveyCol = [];
    const surveyIdx = [];
    let builtSegCount = 0;
    let surveySegCount = 0;

    const pushQuad = (posArr, idxArr, p0, p1, p2, p3, colArr = null, rgb = null) => {
        const base = posArr.length / 3;
        posArr.push(
            p0[0], p0[1], p0[2],
            p1[0], p1[1], p1[2],
            p2[0], p2[1], p2[2],
            p3[0], p3[1], p3[2],
        );
        if (colArr && rgb) {
            for (let k = 0; k < 4; k += 1) colArr.push(rgb[0], rgb[1], rgb[2]);
        }
        idxArr.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const computeMiterRights = (pts) => {
        const rights = new Array(pts.length);
        for (let i = 0; i < pts.length; i += 1) {
            let tx = 0;
            let tz = 0;
            if (i > 0) {
                const dx = pts[i][0] - pts[i - 1][0];
                const dz = pts[i][2] - pts[i - 1][2];
                const l = Math.hypot(dx, dz);
                if (l > 1e-5) { tx += dx / l; tz += dz / l; }
            }
            if (i < pts.length - 1) {
                const dx = pts[i + 1][0] - pts[i][0];
                const dz = pts[i + 1][2] - pts[i][2];
                const l = Math.hypot(dx, dz);
                if (l > 1e-5) { tx += dx / l; tz += dz / l; }
            }
            const tl = Math.max(1e-5, Math.hypot(tx, tz));
            tx /= tl;
            tz /= tl;
            // 右向法线 (rx, rz) 垂直于切线 (tx, tz)
            rights[i] = [tz, -tx];
        }
        return rights;
    };

    // 连续挤出 3D 封闭轮廓带（profile: [[lateralOffset, heightOffset], ...]）
    const extrudeRibbon = (pts, rights, profile, posArr, idxArr, colArr = null, rgb = null) => {
        if (pts.length < 2) return;
        const pLen = profile.length;
        const startVert = posArr.length / 3;
        for (let i = 0; i < pts.length; i += 1) {
            const pt = pts[i];
            const r = rights[i];
            for (let k = 0; k < pLen; k += 1) {
                const lat = profile[k][0];
                const hOff = profile[k][1];
                posArr.push(pt[0] + r[0] * lat, pt[1] + hOff, pt[2] + r[1] * lat);
                if (colArr && rgb) colArr.push(rgb[0], rgb[1], rgb[2]);
            }
        }
        for (let i = 0; i < pts.length - 1; i += 1) {
            const row0 = startVert + i * pLen;
            const row1 = row0 + pLen;
            for (let k = 0; k < pLen - 1; k += 1) {
                const a = row0 + k;
                const b = row0 + k + 1;
                const c = row1 + k + 1;
                const d = row1 + k;
                idxArr.push(a, d, c, a, c, b);
            }
        }
    };

    const ballastProfile = [[-2.2, -0.3], [-1.57, 0.16], [1.57, 0.16], [2.2, -0.3]]
        .map(([lateral, height]) => [metresToWorld(lateral), metresToWorld(height)]);
    const railProfile = (side) => {
        const x = side * RAIL_GAUGE_WORLD / 2;
        const width = metresToWorld(0.08);
        const base = metresToWorld(0.22);
        return [[x - width, base], [x - width, RAIL_HEAD_WORLD], [x + width, RAIL_HEAD_WORLD], [x + width, base]];
    };
    const leftRailProfile = railProfile(-1);
    const rightRailProfile = railProfile(1);
    // 未完工施工段浅沙整平路床断面
    const surveyBedProfile = [
        [-0.18, -0.08],
        [-0.14, 0.038],
        [0.14, 0.038],
        [0.18, -0.08],
    ];

    for (let ci = 0; ci < railCorridors.length; ci += 1) {
        const c = railCorridors[ci];
        if (!c || !Array.isArray(c.waypoints) || c.waypoints.length < 2) continue;
        const prog = c.status === 'operational'
            ? 1.0
            : (Number.isFinite(Number(c.builtProgress)) ? Number(c.builtProgress) : 1.0);
        const { built, survey } = splitAndSubdivideRailPolyline(c.waypoints, prog, sampleSurfaceElev);

        if (built.length >= 2) {
            const rights = computeMiterRights(built);
            extrudeRibbon(built, rights, ballastProfile, ballastPos, ballastIdx);
            extrudeRibbon(built, rights, leftRailProfile, steelPos, steelIdx);
            extrudeRibbon(built, rights, rightRailProfile, steelPos, steelIdx);
            builtSegCount += built.length - 1;

            // 沿已铺设铁轨每隔 0.26 世界单位精确贴坡布置立体木枕木
            const sleeperSpacing = metresToWorld(0.85);
            let carry = sleeperSpacing * 0.5;
            const halfW = metresToWorld(1.26);
            const halfT = metresToWorld(0.12);
            const topH = metresToWorld(0.235);
            const botH = metresToWorld(0.14);
            for (let i = 0; i < built.length - 1; i += 1) {
                const a = built[i];
                const b = built[i + 1];
                const dx = b[0] - a[0];
                const dy = b[1] - a[1];
                const dz = b[2] - a[2];
                const segL = Math.hypot(dx, dy, dz);
                if (segL < 1e-5) continue;
                const ux = dx / segL;
                const uy = dy / segL;
                const uz = dz / segL;
                const hLen = Math.max(1e-5, Math.hypot(dx, dz));
                const rx = dz / hLen;
                const rz = -dx / hLen;

                while (carry < segL) {
                    const t = carry / segL;
                    const cx = a[0] + dx * t;
                    const cy = a[1] + dy * t;
                    const cz = a[2] + dz * t;
                    // 枕木顶面四角（严格沿三维切线坡度倾斜！）
                    const p00 = [cx - rx * halfW - ux * halfT, cy - uy * halfT + topH, cz - rz * halfW - uz * halfT];
                    const p10 = [cx + rx * halfW - ux * halfT, cy - uy * halfT + topH, cz + rz * halfW - uz * halfT];
                    const p11 = [cx + rx * halfW + ux * halfT, cy + uy * halfT + topH, cz + rz * halfW + uz * halfT];
                    const p01 = [cx - rx * halfW + ux * halfT, cy + uy * halfT + topH, cz - rz * halfW + uz * halfT];
                    const b00 = [p00[0], p00[1] - (topH - botH), p00[2]];
                    const b10 = [p10[0], p10[1] - (topH - botH), p10[2]];
                    const b11 = [p11[0], p11[1] - (topH - botH), p11[2]];
                    const b01 = [p01[0], p01[1] - (topH - botH), p01[2]];
                    pushQuad(sleeperPos, sleeperIdx, p00, p01, p11, p10);
                    pushQuad(sleeperPos, sleeperIdx, b00, p00, p10, b10);
                    pushQuad(sleeperPos, sleeperIdx, b11, p11, p01, b01);
                    carry += sleeperSpacing;
                }
                carry -= segL;
            }
        }

        if (survey.length >= 2) {
            const sRights = computeMiterRights(survey);
            // 浅黄褐色施工勘测整平路基带
            extrudeRibbon(survey, sRights, surveyBedProfile, surveyPos, surveyIdx, surveyCol, [0.76, 0.67, 0.50]);
            surveySegCount += survey.length - 1;

            // 沿未铺设勘测路床每隔 0.78 世界单位树立两侧橘红施工测量木桩
            let sCarry = 0.25;
            for (let i = 0; i < survey.length - 1; i += 1) {
                const a = survey[i];
                const b = survey[i + 1];
                const dx = b[0] - a[0];
                const dy = b[1] - a[1];
                const dz = b[2] - a[2];
                const segL = Math.hypot(dx, dy, dz);
                if (segL < 1e-5) continue;
                const hLen = Math.max(1e-5, Math.hypot(dx, dz));
                const rx = dz / hLen;
                const rz = -dx / hLen;
                while (sCarry < segL) {
                    const t = sCarry / segL;
                    const cx = a[0] + dx * t;
                    const cy = a[1] + dy * t;
                    const cz = a[2] + dz * t;
                    for (const side of [-1, 1]) {
                        const sx = cx + rx * side * 0.145;
                        const sz = cz + rz * side * 0.145;
                        const r = 0.022;
                        const y0 = cy + 0.02;
                        const y1 = cy + 0.19;
                        const rgb = [0.96, 0.58, 0.08];
                        pushQuad(surveyPos, surveyIdx, [sx - r, y0, sz - r], [sx + r, y0, sz - r], [sx + r, y1, sz - r], [sx - r, y1, sz - r], surveyCol, rgb);
                        pushQuad(surveyPos, surveyIdx, [sx + r, y0, sz + r], [sx - r, y0, sz + r], [sx - r, y1, sz + r], [sx + r, y1, sz + r], surveyCol, rgb);
                        pushQuad(surveyPos, surveyIdx, [sx - r, y1, sz - r], [sx + r, y1, sz - r], [sx + r, y1, sz + r], [sx - r, y1, sz + r], surveyCol, [0.99, 0.85, 0.28]);
                    }
                    sCarry += 0.78;
                }
                sCarry -= segL;
            }
        }
    }

    const toGeo = (pos, idx, col = null) => {
        const g = new THREE.BufferGeometry();
        if (pos.length > 0 && idx.length > 0) {
            g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
            if (col && col.length === pos.length) {
                g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
            }
            g.setIndex(idx);
            g.computeVertexNormals();
        }
        return g;
    };

    return {
        ballastGeo: toGeo(ballastPos, ballastIdx),
        steelGeo: toGeo(steelPos, steelIdx),
        sleeperGeo: toGeo(sleeperPos, sleeperIdx),
        surveyGeo: toGeo(surveyPos, surveyIdx, surveyCol),
        builtSegCount,
        surveySegCount,
    };
}
