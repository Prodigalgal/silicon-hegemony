import { NEUTRAL_THEATER_KEY } from './activeRegionFronts.js';
import { areFactionsAllied, isAtWar } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { extractZeroSegmentsFromGrid, smoothPolylineChaikin, stitchDirectedSegments } from '../webglFrontlineContours.js';
import { parseHexRgb255 } from '../webglSandtableLayout.js';

/**
 * 在多战段推进数组上进行平滑余弦插值，将不同军团战段的突击深度连续映射为有机的突出部/凹陷轮廓。
 */
export function sampleSectorProfile(sectorRatios, u) {
    if (!Array.isArray(sectorRatios) || sectorRatios.length === 0) return 0;
    if (sectorRatios.length === 1) return sectorRatios[0];
    const clamped = Math.max(0, Math.min(1, Number(u) || 0.5));
    const maxIdx = sectorRatios.length - 1;
    const pos = clamped * maxIdx;
    const i0 = Math.floor(pos);
    const i1 = Math.min(maxIdx, i0 + 1);
    const frac = pos - i0;
    const smooth = 0.5 - 0.5 * Math.cos(frac * Math.PI);
    return sectorRatios[i0] + (sectorRatios[i1] - sectorRatios[i0]) * smooth;
}

export function drawTheaterFrontlineContours({
    frontline,
    territories,
    activeEntries,
    W,
    H,
    diploState,
    entryAdvFields,
    grid,
    contestedEntryIdxGrid,
    rawSignedGrid,
    entryCountByRIdx,
    factions,
}) {
    // 将归属势力 ID 折叠为小整数索引表（仅 O(regionIds.length)），消除 16 万像素级字符串数组与哈希查找分配
    const ownerIdToIdx = new Map();
    let nextOwnerIdx = 0;
    const getOwnerIdx = (ownerKey) => {
        if (!ownerKey) return -1;
        let oIdx = ownerIdToIdx.get(ownerKey);
        if (oIdx === undefined) {
            oIdx = nextOwnerIdx;
            nextOwnerIdx += 1;
            ownerIdToIdx.set(ownerKey, oIdx);
        }
        return oIdx;
    };
    const regionOwnerIdx = frontline._regionOwnerIdx;
    for (let rIdx = 0; rIdx < frontline.regionIds.length; rIdx += 1) {
        regionOwnerIdx[rIdx] = getOwnerIdx(territories[frontline.regionIds[rIdx]]?.owner || '');
    }
    for (let idx = 0; idx < activeEntries.length; idx += 1) {
        const entry = activeEntries[idx];
        entry.invaderOwnerIdx = getOwnerIdx(entry.invaderId);
        entry.defenderOwnerIdx = getOwnerIdx(entry.ownerId || NEUTRAL_THEATER_KEY);
    }

    const expandPairBox = (pairInfo, rIdx) => {
        const bbox = frontline.regionBBoxes[rIdx];
        if (!bbox) return;
        if (bbox.minX < pairInfo.minX) pairInfo.minX = bbox.minX;
        if (bbox.minY < pairInfo.minY) pairInfo.minY = bbox.minY;
        if (bbox.maxX > pairInfo.maxX) pairInfo.maxX = bbox.maxX;
        if (bbox.maxY > pairInfo.maxY) pairInfo.maxY = bbox.maxY;
    };

    // 汇总所有战区阵营对：
    // 1) 同势力进攻相邻中立省统一合入 `${invaderId}|__neutral__` 连续战线（含己方邻省静默桥接段）；
    // 2) 正式阵营对 `${fLeft}|${fRight}` 连续战区战线；
    // 3) 同省多攻方交锋 / 和平分治共管区内部 `${fLeft}|${fRight}` 接缝线（宣战为双轨交火线，未宣战为和平国界线）。
    const activeTheaterPairs = new Map();
    const entriesByRIdx = new Map();

    for (let idx = 0; idx < activeEntries.length; idx += 1) {
        const entry = activeEntries[idx];
        let listForR = entriesByRIdx.get(entry.rIdx);
        if (!listForR) {
            listForR = [];
            entriesByRIdx.set(entry.rIdx, listForR);
        }
        listForR.push(idx);

        if (entry.isPartitioned) continue;

        const isNeutralTarget = !entry.ownerId;
        const fA = entry.invaderId;
        const fB = isNeutralTarget ? NEUTRAL_THEATER_KEY : entry.ownerId;
        if (!fA || !fB || fA === fB) continue;
        // 对中立目标始终固定实控进攻方在左 (fLeft)、中立空白在右 (fRight)，绝不因 '_' < 'f' 字典序反转两侧配色！
        const fLeft = isNeutralTarget ? fA : (fA < fB ? fA : fB);
        const fRight = isNeutralTarget ? NEUTRAL_THEATER_KEY : (fA < fB ? fB : fA);
        const pairKey = `${fLeft}|${fRight}`;
        let pairInfo = activeTheaterPairs.get(pairKey);
        if (!pairInfo) {
            pairInfo = {
                pairKey,
                pairKind: isNeutralTarget ? 'neutral' : 'war',
                fLeft,
                fRight,
                fLeftIdx: getOwnerIdx(fLeft),
                fRightIdx: getOwnerIdx(fRight),
                isNeutralTarget,
                isInternalContactOnly: false,
                isAtWarContact: !isNeutralTarget,
                isPartitionContact: false,
                minX: W,
                minY: H,
                maxX: -1,
                maxY: -1,
                entryIndices: [],
                bridgeRegionIndices: new Set(),
                internalContactRIndices: new Set(),
            };
            activeTheaterPairs.set(pairKey, pairInfo);
        }
        pairInfo.entryIndices.push(idx);
        expandPairBox(pairInfo, entry.rIdx);
        entry.sourceIndices.forEach((sIdx) => expandPairBox(pairInfo, sIdx));
        if (isNeutralTarget) {
            const nbs = frontline._neighborsByRIdx[entry.rIdx];
            if (nbs) {
                nbs.forEach((nbIdx) => {
                    const nbT = territories[frontline.regionIds[nbIdx]];
                    if (nbT && (nbT.owner === fLeft || Number(nbT.partitionByFactionId?.[fLeft]) > 0.01)) {
                        pairInfo.bridgeRegionIndices.add(nbIdx);
                        expandPairBox(pairInfo, nbIdx);
                    }
                });
            }
        }
    }

    // 扫描所有同省 >= 2 股实控/进攻势力的地块（多方同抢中立省如津城、多国围殴、和平分治共管区），生成精确双色内接缝线
    entriesByRIdx.forEach((idxList, rIdx) => {
        if (idxList.length < 2) return;
        for (let a = 0; a < idxList.length; a += 1) {
            for (let b = a + 1; b < idxList.length; b += 1) {
                const eA = activeEntries[idxList[a]];
                const eB = activeEntries[idxList[b]];
                if (!eA?.invaderId || !eB?.invaderId || eA.invaderId === eB.invaderId) continue;
                const fLeft = eA.invaderId < eB.invaderId ? eA.invaderId : eB.invaderId;
                const fRight = eA.invaderId < eB.invaderId ? eB.invaderId : eA.invaderId;
                const isPartitionContact = Boolean(eA.isPartitioned || eB.isPartitioned);
                const atWar = isAtWar(diploState, fLeft, fRight);
                const allied = !atWar && areFactionsAllied(diploState, fLeft, fRight);
                if (allied && !isPartitionContact) continue;

                const pairKey = `${fLeft}|${fRight}`;
                let pairInfo = activeTheaterPairs.get(pairKey);
                if (!pairInfo) {
                    pairInfo = {
                        pairKey,
                        pairKind: isPartitionContact ? 'partition' : (atWar ? 'war_internal' : 'peace_internal'),
                        fLeft,
                        fRight,
                        fLeftIdx: getOwnerIdx(fLeft),
                        fRightIdx: getOwnerIdx(fRight),
                        isNeutralTarget: false,
                        isInternalContactOnly: true,
                        isAtWarContact: atWar,
                        isPartitionContact,
                        minX: W,
                        minY: H,
                        maxX: -1,
                        maxY: -1,
                        entryIndices: [idxList[a], idxList[b]],
                        bridgeRegionIndices: new Set(),
                        internalContactRIndices: new Set(),
                    };
                    activeTheaterPairs.set(pairKey, pairInfo);
                } else if (pairInfo.isInternalContactOnly) {
                    if (!pairInfo.entryIndices.includes(idxList[a])) pairInfo.entryIndices.push(idxList[a]);
                    if (!pairInfo.entryIndices.includes(idxList[b])) pairInfo.entryIndices.push(idxList[b]);
                    pairInfo.isAtWarContact = pairInfo.isAtWarContact || atWar;
                    pairInfo.isPartitionContact = pairInfo.isPartitionContact || isPartitionContact;
                }
                pairInfo.internalContactRIndices.add(rIdx);
                expandPairBox(pairInfo, rIdx);
            }
        }
    });

    const neededOwnerMaskLen = nextOwnerIdx + 4;
    if (frontline._defenderOwnerMask.length < neededOwnerMaskLen) {
        frontline._defenderOwnerMask = new Uint8Array(neededOwnerMaskLen * 2);
    }
    if (frontline._contestedEntryMask.length < activeEntries.length + 1) {
        frontline._contestedEntryMask = new Uint8Array((activeEntries.length + 1) * 2);
    }

    const evalEntrySignedAt = (eIdx, gx, gy) => {
        const entry = activeEntries[eIdx];
        const adv = entryAdvFields[eIdx];
        if (!entry || !adv) return 0.25;
        const olx = gx - adv.x0;
        const oly = gy - adv.y0;
        if (olx < 0 || olx >= adv.bw || oly < 0 || oly >= adv.bh) return 0.25;
        const oli = oly * adv.bw + olx;
        if (!adv.inTarget[oli]) return 0.25;
        const rawLocalRatio = Array.isArray(entry.sectorRatios) && entry.sectorRatios.length >= 2
            ? sampleSectorProfile(entry.sectorRatios, adv.lateralU[oli])
            : entry.ratio;
        const localRatio = entry.ratio >= 0.04
            ? Math.max(rawLocalRatio, entry.ratio * 0.48, 0.035)
            : rawLocalRatio;
        return adv.advance[oli] - localRatio;
    };

    // 收集每个交战省归属的战线曲线采样点，用于驱动兵牌贴线、战况气泡与交火粒子
    const subCurvesByEntryIdx = Array.from({ length: activeEntries.length }, () => []);

    activeTheaterPairs.forEach((pairInfo) => {
        if (pairInfo.maxX < pairInfo.minX || pairInfo.maxY < pairInfo.minY) return;
        const x0 = Math.max(0, pairInfo.minX - 3);
        const y0 = Math.max(0, pairInfo.minY - 3);
        const x1 = Math.min(W - 1, pairInfo.maxX + 3);
        const y1 = Math.min(H - 1, pairInfo.maxY + 3);
        const bw = x1 - x0 + 1;
        const bh = y1 - y0 + 1;
        const totalBox = bw * bh;

        const pairPhi = frontline._pairPhiScratch.subarray(0, totalBox);
        pairPhi.fill(NaN);
        const pairValid = frontline._pairValidScratch.subarray(0, totalBox);
        pairValid.fill(0);

        const contestedMask = frontline._contestedEntryMask;
        contestedMask.fill(0);
        const allowedMask = frontline._allowedRegionMask;
        allowedMask.fill(0);
        const targetMask = frontline._pairTargetMask;
        targetMask.fill(0);
        const bridgeOwnerMask = frontline._pairBridgeOwnerMask;
        bridgeOwnerMask.fill(0);
        const defenderOwnerMask = frontline._defenderOwnerMask;
        defenderOwnerMask.fill(0);
        const pairEntryByRIdx = frontline._pairEntryByRIdx;
        pairEntryByRIdx.fill(-1);

        for (let ei = 0; ei < pairInfo.entryIndices.length; ei += 1) {
            const eIdx = pairInfo.entryIndices[ei];
            contestedMask[eIdx] = 1;
            const e = activeEntries[eIdx];
            allowedMask[e.rIdx] = 1;
            targetMask[e.rIdx] = 1;
            pairEntryByRIdx[e.rIdx] = eIdx;
            if (e.ownerId) {
                const defOIdx = ownerIdToIdx.get(e.ownerId);
                if (defOIdx !== undefined) defenderOwnerMask[defOIdx] = 1;
            }
            const srcs = e.sourceIndices;
            for (let si = 0; si < srcs.length; si += 1) {
                allowedMask[srcs[si]] = 1;
            }
        }
        pairInfo.bridgeRegionIndices.forEach((bIdx) => {
            bridgeOwnerMask[bIdx] = 1;
            allowedMask[bIdx] = 1;
        });

        // 预建省内双攻方/分治共管对索引，便于在 internalContactRIndices 内以亚像素精度计算 (signedL - signedR) 接缝场
        const internalEntryPairByRIdx = new Map();
        pairInfo.internalContactRIndices.forEach((rIdx) => {
            const rList = entriesByRIdx.get(rIdx) || [];
            let leftEIdx = -1;
            let rightEIdx = -1;
            for (let ri = 0; ri < rList.length; ri += 1) {
                const idx = rList[ri];
                if (activeEntries[idx]?.invaderId === pairInfo.fLeft) leftEIdx = idx;
                else if (activeEntries[idx]?.invaderId === pairInfo.fRight) rightEIdx = idx;
            }
            if (leftEIdx >= 0 && rightEIdx >= 0) {
                internalEntryPairByRIdx.set(rIdx, [leftEIdx, rightEIdx]);
                allowedMask[rIdx] = 1;
            }
        });

        const { fLeftIdx, fRightIdx, isNeutralTarget, isInternalContactOnly } = pairInfo;
        for (let ly = 0; ly < bh; ly += 1) {
            const gy = y0 + ly;
            const gRow = gy * W;
            const lRow = ly * bw;
            for (let lx = 0; lx < bw; lx += 1) {
                const gx = x0 + lx;
                const gIdx = gRow + gx;
                const rIdx = grid[gIdx];
                if (rIdx < 0) continue;
                const li = lRow + lx;
                const cIdx = contestedEntryIdxGrid[gIdx];
                const regOwnerIdx = regionOwnerIdx[rIdx];

                // 1) 同省双攻方 / 分治共管内接缝像素：直接沿 (signedLeft - signedRight) = 0 抽取精确亚像素双色界线！
                const internalPair = internalEntryPairByRIdx.get(rIdx);
                if (internalPair) {
                    const winEntry = cIdx >= 0 ? activeEntries[cIdx] : null;
                    const isClaimed = Boolean(winEntry && (winEntry.isPartitioned || rawSignedGrid[gIdx] < 0));
                    if (isClaimed && (winEntry.invaderId === pairInfo.fLeft || winEntry.invaderId === pairInfo.fRight)) {
                        const sL = evalEntrySignedAt(internalPair[0], gx, gy);
                        const sR = evalEntrySignedAt(internalPair[1], gx, gy);
                        const diff = (sL - sR) * 0.5;
                        const clamped = Math.max(-0.45, Math.min(0.45, diff));
                        pairPhi[li] = Math.abs(clamped) < 0.002 ? (winEntry.invaderId === pairInfo.fLeft ? -0.002 : 0.002) : clamped;
                        pairValid[li] = 1;
                    }
                    continue;
                }
                if (isInternalContactOnly) {
                    // 仅作省界外沿 1px 连续锚定参考，不向外部常规领土延伸重复国界
                    if (regOwnerIdx === fLeftIdx) pairPhi[li] = -0.26;
                    else if (regOwnerIdx === fRightIdx) pairPhi[li] = 0.26;
                    continue;
                }

                // 2) 统一中立战区 (invader | __neutral__)：仅在被本势力进攻的中立省与相邻己方桥接省间构建连续场，
                //    被其他第三方攻方占领的像素置为 NaN，确保三方交汇点精确收敛、绝不抢占他国前线色带！
                if (isNeutralTarget) {
                    if (targetMask[rIdx] === 1) {
                        const winEntry = cIdx >= 0 ? activeEntries[cIdx] : null;
                        const sWin = rawSignedGrid[gIdx];
                        if (winEntry && sWin < 0) {
                            if (winEntry.invaderId === pairInfo.fLeft) {
                                pairPhi[li] = -Math.max(0.004, Math.min(0.45, -sWin));
                                pairValid[li] = 1;
                            }
                            // else: 被第三方攻方占据的像素，留空 NaN 交由双方内接缝 pair 绘制！
                        } else {
                            const ownEIdx = pairEntryByRIdx[rIdx];
                            const ownS = ownEIdx >= 0 ? evalEntrySignedAt(ownEIdx, gx, gy) : (Number.isFinite(sWin) ? sWin : 0.22);
                            pairPhi[li] = Math.max(0.004, Math.min(0.45, ownS > 0 ? ownS : 0.18));
                            pairValid[li] = 1;
                        }
                    } else if (bridgeOwnerMask[rIdx] === 1) {
                        const winEntry = cIdx >= 0 ? activeEntries[cIdx] : null;
                        if (winEntry?.isPartitioned) {
                            if (winEntry.invaderId === pairInfo.fLeft) pairPhi[li] = -0.26;
                        } else if (regOwnerIdx === fLeftIdx) {
                            pairPhi[li] = -0.26;
                        }
                    }
                    continue;
                }

                // 3) 正式阵营对 (fLeft | fRight) 连续战区场
                const ownEIdx = pairEntryByRIdx[rIdx];
                const useSeparateMulti = entryCountByRIdx[rIdx] > 1 && ownEIdx >= 0;
                const isContestedCell = useSeparateMulti || (cIdx >= 0 && contestedMask[cIdx] === 1);
                if (!isContestedCell && allowedMask[rIdx] === 0 && (regOwnerIdx < 0 || defenderOwnerMask[regOwnerIdx] === 0)) {
                    continue;
                }

                let effOwnerIdx = -1;
                let depth = 0.26;
                if (useSeparateMulti) {
                    const ownEntry = activeEntries[ownEIdx];
                    let ownSigned = evalEntrySignedAt(ownEIdx, gx, gy);
                    if (cIdx >= 0 && cIdx !== ownEIdx && rawSignedGrid[gIdx] < 0 && rawSignedGrid[gIdx] < ownSigned) {
                        // 该像素已被另一攻方占据：对本阵营对留空，避免与第三方重叠画错色带
                        continue;
                    }
                    if (ownSigned < 0) {
                        effOwnerIdx = ownEntry.invaderOwnerIdx;
                        depth = Math.max(0.004, Math.min(0.45, -ownSigned));
                    } else {
                        effOwnerIdx = ownEntry.defenderOwnerIdx;
                        depth = Math.max(0.004, Math.min(0.45, ownSigned));
                    }
                } else if (cIdx >= 0) {
                    const cEntry = activeEntries[cIdx];
                    const s = rawSignedGrid[gIdx];
                    if (cEntry.isPartitioned || s < 0) {
                        effOwnerIdx = cEntry.invaderOwnerIdx;
                        depth = Math.max(0.004, Math.min(0.45, cEntry.isPartitioned ? 0.26 : -s));
                    } else {
                        effOwnerIdx = cEntry.defenderOwnerIdx;
                        depth = Math.max(0.004, Math.min(0.45, s));
                    }
                } else {
                    effOwnerIdx = regOwnerIdx;
                }
                if (effOwnerIdx === fLeftIdx) {
                    pairPhi[li] = -depth;
                    if (isContestedCell) pairValid[li] = 1;
                } else if (effOwnerIdx === fRightIdx) {
                    pairPhi[li] = depth;
                    if (isContestedCell) pairValid[li] = 1;
                }
            }
        }

        // 跨省连续桥接掩码：
        // - 正式阵营对：把突出部侧翼省界与多场相邻战斗连接段无缝桥接为同一条 HOI4 贯穿式战线；
        // - 统一中立战区：把己方邻省（如凤浦）与被进攻中立省（如朔屯）未交火的共享边界静默桥接，彻底消除角落折返缺口！
        if (!isInternalContactOnly) {
            const isMultiEntry = pairInfo.entryIndices.length > 1;
            for (let ly = 1; ly < bh - 1; ly += 1) {
                const gy = y0 + ly;
                const lRow = ly * bw;
                for (let lx = 1; lx < bw - 1; lx += 1) {
                    const li = lRow + lx;
                    if (pairValid[li]) continue;
                    const phiSelf = pairPhi[li];
                    if (!Number.isFinite(phiSelf)) continue;

                    const selfSign = phiSelf < 0;
                    const vL = pairPhi[li - 1];
                    const vR = pairPhi[li + 1];
                    const vU = pairPhi[li - bw];
                    const vD = pairPhi[li + bw];
                    const vUL = pairPhi[li - bw - 1];
                    const vUR = pairPhi[li - bw + 1];
                    const vDL = pairPhi[li + bw - 1];
                    const vDR = pairPhi[li + bw + 1];
                    const hasOppositeSign = (
                        (Number.isFinite(vL) && (vL < 0) !== selfSign)
                        || (Number.isFinite(vR) && (vR < 0) !== selfSign)
                        || (Number.isFinite(vU) && (vU < 0) !== selfSign)
                        || (Number.isFinite(vD) && (vD < 0) !== selfSign)
                        || (Number.isFinite(vUL) && (vUL < 0) !== selfSign)
                        || (Number.isFinite(vUR) && (vUR < 0) !== selfSign)
                        || (Number.isFinite(vDL) && (vDL < 0) !== selfSign)
                        || (Number.isFinite(vDR) && (vDR < 0) !== selfSign)
                    );
                    if (!hasOppositeSign) continue;

                    const gx = x0 + lx;
                    if (isNeutralTarget) {
                        // 仅当己方桥接省紧贴本战区被攻打中立省的未占领侧时激活桥接段，绝不蔓延到无关中立省边界
                        let touchesTargetNeutral = false;
                        for (let dy = -1; dy <= 1 && !touchesTargetNeutral; dy += 1) {
                            const ny = gy + dy;
                            if (ny < 0 || ny >= H) continue;
                            for (let dx = -1; dx <= 1; dx += 1) {
                                const nx = gx + dx;
                                if (nx < 0 || nx >= W) continue;
                                const nr = grid[ny * W + nx];
                                if (nr >= 0 && targetMask[nr] === 1) {
                                    touchesTargetNeutral = true;
                                    break;
                                }
                            }
                        }
                        if (touchesTargetNeutral) {
                            pairValid[li] = 1;
                        }
                        continue;
                    }

                    let touchesContested = false;
                    const selfRegion = grid[gy * W + gx];
                    let touchesAllowed = selfRegion >= 0 && allowedMask[selfRegion] === 1;
                    const dyMin = Math.max(-2, -gy);
                    const dyMax = Math.min(2, H - 1 - gy);
                    const dxMin = Math.max(-2, -gx);
                    const dxMax = Math.min(2, W - 1 - gx);

                    for (let dy = dyMin; dy <= dyMax && !touchesContested; dy += 1) {
                        const nRow = (gy + dy) * W;
                        for (let dx = dxMin; dx <= dxMax; dx += 1) {
                            const nGIdx = nRow + gx + dx;
                            const cIdx = contestedEntryIdxGrid[nGIdx];
                            if (cIdx >= 0 && contestedMask[cIdx] === 1) {
                                touchesContested = true;
                                break;
                            }
                            if (isMultiEntry && !touchesAllowed) {
                                const nr = grid[nGIdx];
                                if (nr >= 0 && allowedMask[nr] === 1) {
                                    touchesAllowed = true;
                                }
                            }
                        }
                    }
                    if (touchesContested || (isMultiEntry && touchesAllowed)) {
                        pairValid[li] = 1;
                    }
                }
            }
        }

        // 对紧贴有效掩码的 1px 外环补齐连续场值，确保省界与三方交汇点插值平滑闭合
        for (let ly = 0; ly < bh; ly += 1) {
            const lRow = ly * bw;
            for (let lx = 0; lx < bw; lx += 1) {
                const li = lRow + lx;
                if (Number.isFinite(pairPhi[li])) continue;
                let sum = 0;
                let cnt = 0;
                if (lx > 0 && pairValid[li - 1] && Number.isFinite(pairPhi[li - 1])) { sum += pairPhi[li - 1]; cnt += 1; }
                if (lx + 1 < bw && pairValid[li + 1] && Number.isFinite(pairPhi[li + 1])) { sum += pairPhi[li + 1]; cnt += 1; }
                if (ly > 0 && pairValid[li - bw] && Number.isFinite(pairPhi[li - bw])) { sum += pairPhi[li - bw]; cnt += 1; }
                if (ly + 1 < bh && pairValid[li + bw] && Number.isFinite(pairPhi[li + bw])) { sum += pairPhi[li + bw]; cnt += 1; }
                if (cnt > 0) pairPhi[li] = sum / cnt;
            }
        }

        const rawSegs = extractZeroSegmentsFromGrid(pairPhi, pairValid, x0, y0, bw, bh, W, H);
        const stitched = stitchDirectedSegments(rawSegs);
        const leftRgb = parseHexRgb255(factions[pairInfo.fLeft]?.color || '#dc2626');
        // 中立右侧使用 [0, 0, 0] 哨兵，使 FRONTLINE_FRAG 严格只画进攻方实色轨 + 锐利墨缝，绝不向白色荒野溢出蓝边！
        const rightRgb = isNeutralTarget
            ? [0, 0, 0]
            : parseHexRgb255(factions[pairInfo.fRight]?.color || '#2563eb');

        for (let c = 0; c < stitched.length; c += 1) {
            const chain = stitched[c];
            if (chain.points.length < 2) continue;
            const smoothed = smoothPolylineChaikin(chain.points, {
                closed: chain.closed,
                iterations: chain.points.length < 48 ? 3 : 2,
            });
            if (smoothed.length < 2) continue;

            let arcLen = 0;
            for (let k = 1; k < smoothed.length; k += 1) {
                arcLen += Math.hypot(smoothed[k][0] - smoothed[k - 1][0], smoothed[k][1] - smoothed[k - 1][1]);
            }
            if (arcLen < 0.0025) continue;

            const nPts = smoothed.length;
            const vertexMeta = new Float32Array(nPts * 4);
            const touchedEntries = new Set();
            let elevSum = 0;
            let anyActiveCombat = false;
            const fallbackEntry = activeEntries[pairInfo.entryIndices[0]];
            const isPeaceInternal = isInternalContactOnly && !pairInfo.isAtWarContact;

            for (let k = 0; k < nPts; k += 1) {
                const px = smoothed[k][0];
                const py = smoothed[k][1];
                const gx = Math.max(0, Math.min(W - 1, Math.floor(px * W)));
                const gy = Math.max(0, Math.min(H - 1, Math.floor(py * H)));
                const cellRIdx = grid[gy * W + gx];
                let matchedIdx = (cellRIdx >= 0 && entryCountByRIdx[cellRIdx] > 1 && pairEntryByRIdx[cellRIdx] >= 0)
                    ? pairEntryByRIdx[cellRIdx]
                    : contestedEntryIdxGrid[gy * W + gx];
                let touchesBridgeOwned = isNeutralTarget && cellRIdx >= 0 && bridgeOwnerMask[cellRIdx] === 1;
                let touchesOccupiedAdvance = false;

                if (matchedIdx < 0 || contestedMask[matchedIdx] === 0 || isNeutralTarget) {
                    for (let dy = -2; dy <= 2; dy += 1) {
                        const ny = gy + dy;
                        if (ny < 0 || ny >= H) continue;
                        for (let dx = -2; dx <= 2; dx += 1) {
                            const nx = gx + dx;
                            if (nx < 0 || nx >= W) continue;
                            const nGIdx = ny * W + nx;
                            const probeR = grid[nGIdx];
                            if (isNeutralTarget && probeR >= 0 && bridgeOwnerMask[probeR] === 1) {
                                touchesBridgeOwned = true;
                            }
                            const probeC = contestedEntryIdxGrid[nGIdx];
                            if (
                                isNeutralTarget
                                && probeC >= 0
                                && activeEntries[probeC]?.invaderId === pairInfo.fLeft
                                && rawSignedGrid[nGIdx] < 0
                            ) {
                                touchesOccupiedAdvance = true;
                            }
                            if (matchedIdx < 0 || contestedMask[matchedIdx] === 0) {
                                if (probeR >= 0 && entryCountByRIdx[probeR] > 1 && pairEntryByRIdx[probeR] >= 0) {
                                    matchedIdx = pairEntryByRIdx[probeR];
                                } else if (probeC >= 0 && contestedMask[probeC] === 1) {
                                    matchedIdx = probeC;
                                }
                            }
                        }
                    }
                }

                const e = (matchedIdx >= 0 && contestedMask[matchedIdx] === 1)
                    ? activeEntries[matchedIdx]
                    : fallbackEntry;
                if (matchedIdx >= 0 && contestedMask[matchedIdx] === 1 && !e.isPartitioned && !isPeaceInternal) {
                    touchedEntries.add(matchedIdx);
                    if (!isNeutralTarget || !touchesBridgeOwned || touchesOccupiedAdvance) {
                        subCurvesByEntryIdx[matchedIdx].push({ px, py, k, chainPoints: smoothed });
                    }
                }

                let vMom = 0;
                let vInt = 0.12;
                let vCoh = e.cohesion ?? 1;
                let vAct = 0.25;

                if (isPeaceInternal) {
                    // 和平分治边界 / 未宣战双雄中立会师接缝：干净的双色和平国界线，无交火火花
                    vMom = 0;
                    vInt = 0.10;
                    vCoh = 1;
                    vAct = 0.25;
                } else if (isNeutralTarget && touchesBridgeOwned && !touchesOccupiedAdvance) {
                    // 统一中立战线上经过己方已控邻省（如凤浦西侧）的未交火衔接段：自动降级为静默实线，无缝连结两侧交火锋线
                    vMom = 0;
                    vInt = 0.08;
                    vCoh = 1;
                    vAct = 0.15;
                } else {
                    const orientSign = e.invaderId === pairInfo.fLeft ? 1 : -1;
                    const activeFlag = isInternalContactOnly ? pairInfo.isAtWarContact : e.isActiveCombat;
                    vMom = activeFlag ? orientSign * e.momentum : 0;
                    vInt = activeFlag ? e.intensity : 0.18;
                    vCoh = e.cohesion ?? 1;
                    vAct = activeFlag ? 1 : (isNeutralTarget ? 0.15 : 0.5);
                    if (activeFlag) anyActiveCombat = true;
                }
                elevSum += e.elev;

                const m4 = k * 4;
                vertexMeta[m4] = vMom;
                vertexMeta[m4 + 1] = vInt;
                vertexMeta[m4 + 2] = vCoh;
                vertexMeta[m4 + 3] = vAct;
            }

            // 沿连续战线对顶点动量、烈度与活跃模式做 5 点平滑，让交火段与静默衔接段过渡如丝般顺滑
            if ((touchedEntries.size > 1 || isNeutralTarget) && nPts >= 5) {
                const copyMeta = new Float32Array(vertexMeta);
                for (let k = 1; k < nPts - 1; k += 1) {
                    const k0 = Math.max(0, k - 2) * 4;
                    const k1 = (k - 1) * 4;
                    const k2 = k * 4;
                    const k3 = (k + 1) * 4;
                    const k4 = Math.min(nPts - 1, k + 2) * 4;
                    for (let ch = 0; ch < 4; ch += 1) {
                        vertexMeta[k2 + ch] = (
                            copyMeta[k0 + ch] * 0.12
                            + copyMeta[k1 + ch] * 0.24
                            + copyMeta[k2 + ch] * 0.28
                            + copyMeta[k3 + ch] * 0.24
                            + copyMeta[k4 + ch] * 0.12
                        );
                    }
                }
            }

            const primaryEntry = touchedEntries.size > 0
                ? activeEntries[[...touchedEntries][0]]
                : fallbackEntry;
            const orientPrimary = primaryEntry.invaderId === pairInfo.fLeft ? 1 : -1;

            frontline.activeFrontCurves.push({
                curveKey: `act:${pairInfo.pairKind}:${pairInfo.pairKey}:${c}`,
                pairKey: pairInfo.pairKey,
                pairKind: pairInfo.pairKind,
                territoryId: touchedEntries.size === 1
                    ? primaryEntry.id
                    : `theater:${pairInfo.fLeft}:${pairInfo.fRight}`,
                curveIndex: c,
                points: smoothed,
                closed: chain.closed,
                elev: elevSum / Math.max(1, nPts),
                attackerRgb: leftRgb,
                defenderRgb: rightRgb,
                momentum: isPeaceInternal ? 0 : orientPrimary * primaryEntry.momentum,
                intensity: isPeaceInternal ? 0.10 : primaryEntry.intensity,
                cohesion: isPeaceInternal ? 1 : primaryEntry.cohesion,
                isActiveCombat: anyActiveCombat,
                borderModeVal: isPeaceInternal ? 0.25 : (anyActiveCombat ? 1.0 : (isNeutralTarget ? 0.15 : 0.5)),
                vertexMeta,
            });
        }
    });
    return subCurvesByEntryIdx;
}

export function publishRegionFrontlineCurves({frontline, activeEntries, entryAdvFields, subCurvesByEntryIdx}) {
    // 为每个活跃交战省生成精确的 curveSamples、samplePoints 与 anchorPlane（法线统一从该省进攻方指向防守方）
    for (let idx = 0; idx < activeEntries.length; idx += 1) {
        const entry = activeEntries[idx];
        if (entry.isPartitioned) continue;
        const advField = entryAdvFields[idx];
        if (!advField) continue;
        const { tangentX, tangentY } = advField;
        const isNeutralTarget = !entry.ownerId;
        const fA = entry.invaderId;
        const fB = isNeutralTarget ? NEUTRAL_THEATER_KEY : entry.ownerId;
        const fLeft = isNeutralTarget ? fA : (fA < fB ? fA : fB);
        // 在统一场曲线中右侧法线 (+dy, -dx) 指向 fRight；若本省进攻方是 fRight，则翻转法线使其指向守方 fLeft
        const normalSign = entry.invaderId === fLeft ? 1 : -1;

        const hits = subCurvesByEntryIdx[idx];
        let bestCurvePts = null;
        if (hits.length >= 2) {
            bestCurvePts = hits.map((h) => [h.px, h.py]);
        }

        const samplePoints = [];
        let anchorPlane = null;
        let anchorNormal = null;
        const curveSamples = [];

        if (bestCurvePts && bestCurvePts.length >= 2) {
            const nPts = bestCurvePts.length;
            const step = Math.max(1, Math.floor(nPts / 8));
            for (let k = 0; k < nPts - 1; k += step) {
                const p0 = bestCurvePts[k];
                const p1 = bestCurvePts[Math.min(nPts - 1, k + 1)];
                const dx = p1[0] - p0[0];
                const dy = p1[1] - p0[1];
                const len = Math.hypot(dx, dy);
                if (len < 1e-6) continue;
                samplePoints.push({
                    px: (p0[0] + p1[0]) * 0.5,
                    py: (p0[1] + p1[1]) * 0.5,
                    nx: (dy / len) * normalSign,
                    ny: (-dx / len) * normalSign,
                    elev: entry.elev,
                });
            }

            const cumArc = new Float32Array(nPts);
            for (let k = 1; k < nPts; k += 1) {
                cumArc[k] = cumArc[k - 1] + Math.hypot(
                    bestCurvePts[k][0] - bestCurvePts[k - 1][0],
                    bestCurvePts[k][1] - bestCurvePts[k - 1][1],
                );
            }
            const totalCurveLen = Math.max(1e-6, cumArc[nPts - 1]);
            const pFirst = bestCurvePts[0];
            const pLast = bestCurvePts[nPts - 1];
            const alignDot = (pLast[0] - pFirst[0]) * tangentX + (pLast[1] - pFirst[1]) * tangentY;
            const invertU = alignDot < 0;

            const sampleStride = Math.max(1, Math.floor((nPts - 1) / 24));
            for (let k = 0; k < nPts; k += sampleStride) {
                const pPrev = bestCurvePts[Math.max(0, k - 1)];
                const pNext = bestCurvePts[Math.min(nPts - 1, k + 1)];
                const dx = pNext[0] - pPrev[0];
                const dy = pNext[1] - pPrev[1];
                const len = Math.hypot(dx, dy) || 1;
                const rawFrac = cumArc[k] / totalCurveLen;
                curveSamples.push({
                    px: bestCurvePts[k][0],
                    py: bestCurvePts[k][1],
                    nx: (dy / len) * normalSign,
                    ny: (-dx / len) * normalSign,
                    u: invertU ? (1 - rawFrac) : rawFrac,
                });
            }
            if (curveSamples.length > 0 && curveSamples[curveSamples.length - 1].px !== pLast[0]) {
                const pPrev = bestCurvePts[Math.max(0, nPts - 2)];
                const dx = pLast[0] - pPrev[0];
                const dy = pLast[1] - pPrev[1];
                const len = Math.hypot(dx, dy) || 1;
                curveSamples.push({
                    px: pLast[0],
                    py: pLast[1],
                    nx: (dy / len) * normalSign,
                    ny: (-dx / len) * normalSign,
                    u: invertU ? 0 : 1,
                });
            }
            curveSamples.sort((a, b) => a.u - b.u);

            const midIdx = Math.floor(nPts * 0.5);
            anchorPlane = bestCurvePts[midIdx];
            const pPrev = bestCurvePts[Math.max(0, midIdx - 1)];
            const pNext = bestCurvePts[Math.min(nPts - 1, midIdx + 1)];
            const dx = pNext[0] - pPrev[0];
            const dy = pNext[1] - pPrev[1];
            const len = Math.hypot(dx, dy);
            if (len > 1e-6) {
                anchorNormal = [(dy / len) * normalSign, (-dx / len) * normalSign];
            }
        }

        const frontMeta = {
            territoryId: entry.id,
            invaderId: entry.invaderId,
            ownerId: entry.ownerId,
            invaderRank: entry.invaderRank,
            isActiveCombat: entry.isActiveCombat,
            ratio: entry.ratio,
            sectorRatios: entry.sectorRatios,
            sectorAssignments: entry.sectorAssignments,
            cohesion: entry.cohesion,
            momentum: entry.momentum,
            trend: entry.trend,
            intensity: entry.intensity,
            elev: entry.elev,
            anchorPlane,
            anchorNormal,
            curveSamples,
            samplePoints,
        };
        frontline.activeFrontMetaByTerritoryId.set(`${entry.id}|${entry.invaderId}`, frontMeta);
        if (entry.invaderRank === 0 || !frontline.activeFrontMetaByTerritoryId.has(entry.id)) {
            frontline.activeFrontMetaByTerritoryId.set(entry.id, frontMeta);
        }
    }
}
