function pointKey(x, y) {
    return `${Math.round(x * 20000)},${Math.round(y * 20000)}`;
}

/**
 * 将无序有向微线段拼接为连续有向折线，并保持原始法向（左攻右守）。
 */
export function stitchDirectedSegments(segments) {
    if (!segments || segments.length === 0) return [];
    const outMap = new Map();
    const inCount = new Map();
    const used = new Uint8Array(segments.length);

    for (let i = 0; i < segments.length; i += 1) {
        const seg = segments[i];
        const kA = pointKey(seg.ax, seg.ay);
        const kB = pointKey(seg.bx, seg.by);
        if (kA === kB) {
            used[i] = 1;
            continue;
        }
        let list = outMap.get(kA);
        if (!list) {
            list = [];
            outMap.set(kA, list);
        }
        list.push(i);
        inCount.set(kB, (inCount.get(kB) || 0) + 1);
    }

    const polylines = [];
    const buildFrom = (startIdx) => {
        const pts = [];
        let curIdx = startIdx;
        used[curIdx] = 1;
        let seg = segments[curIdx];
        pts.push([seg.ax, seg.ay], [seg.bx, seg.by]);

        let guard = 0;
        while (guard < segments.length + 2) {
            guard += 1;
            const last = pts[pts.length - 1];
            const k = pointKey(last[0], last[1]);
            const candidates = outMap.get(k);
            if (!candidates) break;
            let nextIdx = -1;
            for (let j = 0; j < candidates.length; j += 1) {
                if (!used[candidates[j]]) {
                    nextIdx = candidates[j];
                    break;
                }
            }
            if (nextIdx < 0) break;
            used[nextIdx] = 1;
            seg = segments[nextIdx];
            pts.push([seg.bx, seg.by]);
        }

        const first = pts[0];
        const last = pts[pts.length - 1];
        const closed = pts.length >= 4 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.004;
        polylines.push({ points: pts, closed });
    };

    // 先从开链端点出发（inCount === 0）
    for (let i = 0; i < segments.length; i += 1) {
        if (used[i]) continue;
        const kA = pointKey(segments[i].ax, segments[i].ay);
        if (!inCount.get(kA)) {
            buildFrom(i);
        }
    }
    // 再处理闭合环路（如合围口袋）
    for (let i = 0; i < segments.length; i += 1) {
        if (!used[i]) {
            buildFrom(i);
        }
    }

    return polylines;
}

/**
 * Chaikin 二阶折角平滑：彻底消除网格阶梯锯齿，得到流畅的战役级有机战线曲线。
 */
export function smoothPolylineChaikin(points, { closed = false, iterations = 2 } = {}) {
    if (!Array.isArray(points) || points.length < 3) return points || [];
    let cur = points;
    for (let iter = 0; iter < iterations; iter += 1) {
        const next = [];
        const n = cur.length;
        if (closed) {
            const count = (Math.hypot(cur[0][0] - cur[n - 1][0], cur[0][1] - cur[n - 1][1]) < 1e-5) ? n - 1 : n;
            if (count < 3) return cur;
            for (let i = 0; i < count; i += 1) {
                const p0 = cur[i];
                const p1 = cur[(i + 1) % count];
                next.push(
                    [p0[0] * 0.75 + p1[0] * 0.25, p0[1] * 0.75 + p1[1] * 0.25],
                    [p0[0] * 0.25 + p1[0] * 0.75, p0[1] * 0.25 + p1[1] * 0.75],
                );
            }
            next.push([next[0][0], next[0][1]]);
        } else {
            next.push(cur[0]);
            for (let i = 0; i < n - 1; i += 1) {
                const p0 = cur[i];
                const p1 = cur[i + 1];
                next.push(
                    [p0[0] * 0.75 + p1[0] * 0.25, p0[1] * 0.75 + p1[1] * 0.25],
                    [p0[0] * 0.25 + p1[0] * 0.75, p0[1] * 0.25 + p1[1] * 0.75],
                );
            }
            next.push(cur[n - 1]);
        }
        cur = next;
    }
    return cur;
}

/**
 * 在局部有符号标量场上执行 Marching Squares，并基于局部梯度强制统一绕序（左负=攻方，右正=守方）。
 */
export function extractZeroSegmentsFromGrid(vals, validMask, x0, y0, bw, bh, gridW, gridH) {
    const segments = [];
    const interp = (ax, ay, av, bx, by, bv) => {
        const denom = bv - av;
        const t = Math.abs(denom) < 1e-7 ? 0.5 : Math.max(0, Math.min(1, -av / denom));
        return [
            (x0 + ax + (bx - ax) * t + 0.5) / gridW,
            (y0 + ay + (by - ay) * t + 0.5) / gridH,
        ];
    };

    for (let ly = 0; ly < bh - 1; ly += 1) {
        const row0 = ly * bw;
        const row1 = (ly + 1) * bw;
        for (let lx = 0; lx < bw - 1; lx += 1) {
            const i00 = row0 + lx;
            const i10 = i00 + 1;
            const i01 = row1 + lx;
            const i11 = i01 + 1;

            // 必须至少两个角点落在目标省真实像素内，严格裁齐省界，避免丝带端头刺出到邻省境内
            const insideCount = validMask[i00] + validMask[i10] + validMask[i01] + validMask[i11];
            if (insideCount < 2) continue;

            const v00 = vals[i00];
            const v10 = vals[i10];
            const v11 = vals[i11];
            const v01 = vals[i01];
            if (!Number.isFinite(v00) || !Number.isFinite(v10) || !Number.isFinite(v11) || !Number.isFinite(v01)) {
                continue;
            }

            const c00 = v00 < 0 ? 1 : 0;
            const c10 = v10 < 0 ? 1 : 0;
            const c11 = v11 < 0 ? 1 : 0;
            const c01 = v01 < 0 ? 1 : 0;
            const mask = c00 | (c10 << 1) | (c11 << 2) | (c01 << 3);
            if (mask === 0 || mask === 15) continue;

            // 4 条边上的零值交点：Top(0), Right(1), Bottom(2), Left(3)
            const edgePts = [];
            if (c00 !== c10) edgePts.push(interp(lx, ly, v00, lx + 1, ly, v10));
            if (c10 !== c11) edgePts.push(interp(lx + 1, ly, v10, lx + 1, ly + 1, v11));
            if (c11 !== c01) edgePts.push(interp(lx + 1, ly + 1, v11, lx, ly + 1, v01));
            if (c01 !== c00) edgePts.push(interp(lx, ly + 1, v01, lx, ly, v00));

            const gx = (v10 + v11) - (v00 + v01);
            const gy = (v01 + v11) - (v00 + v10);

            const emitOriented = (pA, pB) => {
                const dx = pB[0] - pA[0];
                const dy = pB[1] - pA[1];
                // 约定：右侧法线 (+dy, -dx) 指向正值（守方）
                if (dy * gx - dx * gy >= 0) {
                    segments.push({ ax: pA[0], ay: pA[1], bx: pB[0], by: pB[1] });
                } else {
                    segments.push({ ax: pB[0], ay: pB[1], bx: pA[0], by: pA[1] });
                }
            };

            if (edgePts.length === 2) {
                emitOriented(edgePts[0], edgePts[1]);
            } else if (edgePts.length === 4) {
                // 鞍点歧义消解：根据中心均值连接
                const centerVal = (v00 + v10 + v11 + v01) * 0.25;
                if ((centerVal < 0) === (c00 === 1)) {
                    emitOriented(edgePts[0], edgePts[1]);
                    emitOriented(edgePts[2], edgePts[3]);
                } else {
                    emitOriented(edgePts[0], edgePts[3]);
                    emitOriented(edgePts[1], edgePts[2]);
                }
            }
        }
    }
    return segments;
}
