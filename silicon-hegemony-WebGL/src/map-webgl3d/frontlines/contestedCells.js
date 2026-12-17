import { sampleSectorProfile } from './theaterContours.js';

export function writeContestedFrontCells({frontline, activeEntries, W, H, d, grid}) {
    // 复用预分配缓冲，仅清除与更新活跃交战省份包围盒
    const rawSignedGrid = frontline._rawSignedGrid;
    const contestedEntryIdxGrid = frontline._contestedEntryIdxGrid;
    const entryAdvFields = new Array(activeEntries.length);

    for (let idx = 0; idx < activeEntries.length; idx += 1) {
        const entry = activeEntries[idx];
        const advField = frontline.getOrComputeAdvanceField(entry.rIdx, entry.sourceIndices);
        entryAdvFields[idx] = advField;
        if (!advField) continue;

        const { x0, y0, bw, bh, inTarget, advance, lateralU } = advField;
        frontline._dirtyBBoxes.push({ x0, y0, x1: x0 + bw - 1, y1: y0 + bh - 1 });
        const hasSectors = Array.isArray(entry.sectorRatios) && entry.sectorRatios.length >= 2;
        for (let ly = 0; ly < bh; ly += 1) {
            const gy = y0 + ly;
            const gRow = gy * W;
            const lRow = ly * bw;
            for (let lx = 0; lx < bw; lx += 1) {
                const li = lRow + lx;
                if (!inTarget[li]) continue;
                const rawLocalRatio = hasSectors
                    ? sampleSectorProfile(entry.sectorRatios, lateralU[li])
                    : entry.ratio;
                const localRatio = entry.ratio >= 0.04
                    ? Math.max(rawLocalRatio, entry.ratio * 0.48, 0.035)
                    : rawLocalRatio;
                const signed = advance[li] - localRatio;
                const gIdx = gRow + x0 + lx;
                // 同省双攻方共存时，像素归属推进更深入（有符号距离更小）的一方，保留两翼独立染色
                if (contestedEntryIdxGrid[gIdx] < 0 || signed < rawSignedGrid[gIdx]) {
                    rawSignedGrid[gIdx] = signed;
                    contestedEntryIdxGrid[gIdx] = idx;
                }
            }
        }
    }

    // 跨省同方向战线平滑耦合：当相邻两省同时被同一阵营进攻（如 A1->C1 且 A2->C2）时，
    // 在省界 3px 过渡带内平滑对齐有符号场，消除省界处的断崖跳变，让占领染色与战线丝带一气呵成
    if (activeEntries.length > 1) {
        const smoothedSigned = frontline._smoothedSignedScratch;
        const copyActiveBBoxes = () => {
            for (let idx = 0; idx < activeEntries.length; idx += 1) {
                const advField = entryAdvFields[idx];
                if (!advField) continue;
                const { x0, y0, bw, bh, inTarget } = advField;
                for (let ly = 0; ly < bh; ly += 1) {
                    const gRow = (y0 + ly) * W;
                    const lRow = ly * bw;
                    for (let lx = 0; lx < bw; lx += 1) {
                        if (!inTarget[lRow + lx]) continue;
                        const gIdx = gRow + x0 + lx;
                        smoothedSigned[gIdx] = rawSignedGrid[gIdx];
                    }
                }
            }
        };
        copyActiveBBoxes();
        for (let pass = 0; pass < 2; pass += 1) {
            for (let idx = 0; idx < activeEntries.length; idx += 1) {
                const advField = entryAdvFields[idx];
                if (!advField) continue;
                const entry = activeEntries[idx];
                const { x0, y0, bw, bh, inTarget } = advField;
                for (let ly = 0; ly < bh; ly += 1) {
                    const gy = y0 + ly;
                    const gRow = gy * W;
                    const lRow = ly * bw;
                    for (let lx = 0; lx < bw; lx += 1) {
                        if (!inTarget[lRow + lx]) continue;
                        const gx = x0 + lx;
                        const gIdx = gRow + gx;
                        if (contestedEntryIdxGrid[gIdx] !== idx) continue;
                        let sum = smoothedSigned[gIdx] * 2.0;
                        let wSum = 2.0;
                        let touchesSameInvaderNeighbor = false;
                        for (let dy = -2; dy <= 2; dy += 1) {
                            const ny = gy + dy;
                            if (ny < 0 || ny >= H) continue;
                            const nRow = ny * W;
                            for (let dx = -2; dx <= 2; dx += 1) {
                                if (dx === 0 && dy === 0) continue;
                                const nx = gx + dx;
                                if (nx < 0 || nx >= W) continue;
                                const nIdx = nRow + nx;
                                const otherEntryIdx = contestedEntryIdxGrid[nIdx];
                                if (otherEntryIdx >= 0 && otherEntryIdx !== idx) {
                                    const other = activeEntries[otherEntryIdx];
                                    if (other.invaderId === entry.invaderId && other.ownerId === entry.ownerId) {
                                        touchesSameInvaderNeighbor = true;
                                        sum += smoothedSigned[nIdx];
                                        wSum += 1.0;
                                    }
                                }
                            }
                        }
                        if (touchesSameInvaderNeighbor) {
                            rawSignedGrid[gIdx] = sum / wSum;
                        }
                    }
                }
            }
            if (pass === 0) {
                copyActiveBBoxes();
            }
        }
    }

    // 将每个交战/和平分治省的有符号距离场写入 GPU 纹理 uFrontFieldTex：
    // B 通道标记攻方/共管槽位 (0..3)，A 通道区分交战斜纹 (255) 与和平分治实色 (0)，并向 1px 外环做抗锯齿外推
    for (let idx = 0; idx < activeEntries.length; idx += 1) {
        const entry = activeEntries[idx];
        const advField = entryAdvFields[idx];
        if (!advField) continue;
        const { x0, y0, bw, bh, inTarget, sourceSet } = advField;
        for (let ly = 0; ly < bh; ly += 1) {
            const gy = y0 + ly;
            const gRow = gy * W;
            const lRow = ly * bw;
            for (let lx = 0; lx < bw; lx += 1) {
                const li = lRow + lx;
                if (!inTarget[li]) continue;
                const gIdx = gRow + x0 + lx;
                const winIdx = contestedEntryIdxGrid[gIdx];
                if (winIdx !== idx) continue;
                const signed = entry.isPartitioned ? Math.min(-0.12, rawSignedGrid[gIdx]) : rawSignedGrid[gIdx];
                if (entry.isPartitioned) rawSignedGrid[gIdx] = signed;
                const p4 = gIdx * 4;
                const enc = Math.max(0, Math.min(255, Math.round(128 + Math.max(-1, Math.min(1, signed * 3.8)) * 127)));
                d[p4] = enc;
                d[p4 + 1] = 255;
                const rankSlot = Math.max(0, Math.min(3, activeEntries[winIdx]?.invaderRank ?? 0));
                d[p4 + 2] = Math.round((rankSlot / 3) * 255);
                d[p4 + 3] = entry.isPartitioned ? 0 : 255;
            }
        }
        for (let ly = 0; ly < bh; ly += 1) {
            const gy = y0 + ly;
            const gRow = gy * W;
            const lRow = ly * bw;
            for (let lx = 0; lx < bw; lx += 1) {
                const li = lRow + lx;
                if (inTarget[li]) continue;
                const gx = x0 + lx;
                let sum = 0;
                let cnt = 0;
                let bestRankByte = 0;
                let bestAlphaByte = 255;
                let bestSigned = Infinity;
                const addBleed = (ngIdx) => {
                    const ns = rawSignedGrid[ngIdx];
                    sum += ns;
                    cnt += 1;
                    if (ns < bestSigned) {
                        bestSigned = ns;
                        const w = contestedEntryIdxGrid[ngIdx];
                        const winEntry = activeEntries[w];
                        const rSlot = Math.max(0, Math.min(3, winEntry?.invaderRank ?? 0));
                        bestRankByte = Math.round((rSlot / 3) * 255);
                        bestAlphaByte = winEntry?.isPartitioned ? 0 : 255;
                    }
                };
                if (lx > 0 && inTarget[li - 1]) addBleed(gRow + gx - 1);
                if (lx + 1 < bw && inTarget[li + 1]) addBleed(gRow + gx + 1);
                if (ly > 0 && inTarget[li - bw]) addBleed((gy - 1) * W + gx);
                if (ly + 1 < bh && inTarget[li + bw]) addBleed((gy + 1) * W + gx);
                if (cnt === 0) continue;
                const avgSigned = sum / cnt;
                const gIdx = gRow + gx;
                const p4 = gIdx * 4;
                if (d[p4 + 1] === 0) {
                    const neighRegion = grid[gIdx];
                    const bleedVal = sourceSet.has(neighRegion) ? Math.min(-0.25, avgSigned) : avgSigned;
                    d[p4] = Math.max(0, Math.min(255, Math.round(128 + Math.max(-1, Math.min(1, bleedVal * 3.8)) * 127)));
                    d[p4 + 2] = bestRankByte;
                    d[p4 + 3] = bestAlphaByte;
                }
            }
        }
    }
    return { rawSignedGrid, contestedEntryIdxGrid, entryAdvFields };
}
