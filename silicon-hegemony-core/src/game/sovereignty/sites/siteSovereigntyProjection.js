import {
    getBaseMapRaster,
    getChunkIndexForCell,
    SOVEREIGNTY_MOUNTAIN_SLOT,
    SOVEREIGNTY_NEUTRAL_SLOT,
    SOVEREIGNTY_SEA_SLOT,
} from '../sovereigntyRaster.js';
import { getSiteTerritoryRadiusCells, SITE_MAX_HP_MAP, WORLD_SITE_KINDS } from '../worldSiteCatalog.js';
import { commitOwnerGridEdits, decodeOwnerGrid, ensureSovereigntyField, getSlotForFaction } from '../sovereigntyCodec.js';

// 模块级主权投影零 GC 工作区与增量缓存（避免每次调用分配 468KB 与全图 111+ 站点重复 Dijkstra）
const SOV_DX8 = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);

const SOV_DY8 = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);

const SOV_STEP8 = new Float32Array([1, 1, 1, 1, 1.4142, 1.4142, 1.4142, 1.4142]);

const sovProjectionCache = new WeakMap();

const baseLandTemplateCache = new WeakMap();

let _sovCap = 0;

let _sovBestScore = new Float32Array(0);

let _sovDist = new Float32Array(0);

let _sovVisit = new Uint32Array(0);

let _sovClosed = new Uint32Array(0);

let _sovEpoch = 1;

let _sovHeapCap = 8192;

let _sovHeapNodes = new Int32Array(_sovHeapCap);

let _sovHeapDist = new Float32Array(_sovHeapCap);

let _sovHeapLen = 0;

function ensureSovScratch(total) {
    if (total > _sovCap) {
        _sovCap = total;
        _sovBestScore = new Float32Array(total);
        _sovDist = new Float32Array(total);
        _sovVisit = new Uint32Array(total);
        _sovClosed = new Uint32Array(total);
        _sovEpoch = 1;
    }
}

function nextSovEpoch() {
    _sovEpoch += 1;
    if (_sovEpoch >= 0xfffffff0) {
        _sovVisit.fill(0);
        _sovClosed.fill(0);
        _sovEpoch = 1;
    }
    return _sovEpoch;
}

function pushSovHeap(node, d) {
    let i = _sovHeapLen;
    if (i >= _sovHeapCap) {
        _sovHeapCap <<= 1;
        const nn = new Int32Array(_sovHeapCap);
        const nd = new Float32Array(_sovHeapCap);
        nn.set(_sovHeapNodes);
        nd.set(_sovHeapDist);
        _sovHeapNodes = nn;
        _sovHeapDist = nd;
    }
    _sovHeapLen = i + 1;
    while (i > 0) {
        const p = (i - 1) >> 1;
        const pd = _sovHeapDist[p];
        if (pd <= d) break;
        _sovHeapNodes[i] = _sovHeapNodes[p];
        _sovHeapDist[i] = pd;
        i = p;
    }
    _sovHeapNodes[i] = node;
    _sovHeapDist[i] = d;
}

function popSovHeap() {
    const top = _sovHeapNodes[0];
    const len = _sovHeapLen - 1;
    _sovHeapLen = len;
    if (len > 0) {
        const lastN = _sovHeapNodes[len];
        const lastD = _sovHeapDist[len];
        let i = 0;
        while (true) {
            const l = (i << 1) + 1;
            if (l >= len) break;
            const r = l + 1;
            let sm = i;
            let smD = lastD;
            const ld = _sovHeapDist[l];
            if (ld < smD) { sm = l; smD = ld; }
            if (r < len) {
                const rd = _sovHeapDist[r];
                if (rd < smD) { sm = r; smD = rd; }
            }
            if (sm === i) break;
            _sovHeapNodes[i] = _sovHeapNodes[sm];
            _sovHeapDist[i] = smD;
            i = sm;
        }
        _sovHeapNodes[i] = lastN;
        _sovHeapDist[i] = lastD;
    }
    return top;
}

function getBaseLandTemplate(raster, total) {
    let tpl = baseLandTemplateCache.get(raster);
    if (tpl && tpl.length === total) return tpl;
    tpl = new Uint8Array(total);
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    for (let i = 0; i < total; i += 1) {
        if (regionGrid[i] < 0) tpl[i] = SOVEREIGNTY_SEA_SLOT;
        else if (mountainMask?.[i]) tpl[i] = SOVEREIGNTY_MOUNTAIN_SLOT;
        else tpl[i] = SOVEREIGNTY_NEUTRAL_SLOT;
    }
    baseLandTemplateCache.set(raster, tpl);
    return tpl;
}

function projectSingleSiteDijkstra(siteDesc, W, H, regionGrid, mountainMask, organicNoise, nextGrid, bestScore, dirtyChunks, baseGrid) {
    const { startIdx, slot, radius, maxReach, cityBonus } = siteDesc;
    const epoch = nextSovEpoch();
    _sovHeapLen = 0;
    _sovVisit[startIdx] = epoch;
    _sovDist[startIdx] = 0;
    pushSovHeap(startIdx, 0);

    while (_sovHeapLen > 0) {
        const cur = popSovHeap();
        // 闭集守卫：防止被多次松弛的堆内旧条目重复展开 8 邻域（削减 2.5×~4× 冗余展开！）
        if (_sovClosed[cur] === epoch) continue;
        _sovClosed[cur] = epoch;
        const curD = _sovDist[cur];
        const gx = cur % W;
        const gy = (cur - gx) / W;
        const effRad = radius * (0.85 + (organicNoise ? organicNoise[cur] : 0.5) * 0.30);
        if (curD <= effRad) {
            const score = (effRad - curD) / effRad + cityBonus;
            if (score > bestScore[cur]) {
                bestScore[cur] = score;
                nextGrid[cur] = slot;
                if (dirtyChunks && baseGrid && nextGrid[cur] !== baseGrid[cur]) {
                    dirtyChunks.add(getChunkIndexForCell(gx, gy));
                }
            }
        }
        if (curD >= maxReach) continue;

        const rowOff = gy * W;
        for (let d = 0; d < 8; d += 1) {
            const nx = gx + SOV_DX8[d];
            const ny = gy + SOV_DY8[d];
            if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
            const nIdx = ny * W + nx;
            if (_sovClosed[nIdx] === epoch || regionGrid[nIdx] < 0 || mountainMask?.[nIdx]) continue;
            if (d >= 4) {
                const o1 = rowOff + nx;
                const o2 = ny * W + gx;
                if (regionGrid[o1] < 0 || mountainMask?.[o1] || regionGrid[o2] < 0 || mountainMask?.[o2]) continue;
            }
            const nextD = curD + SOV_STEP8[d];
            if (nextD > maxReach) continue;
            if (_sovVisit[nIdx] !== epoch || nextD < _sovDist[nIdx]) {
                _sovVisit[nIdx] = epoch;
                _sovDist[nIdx] = nextD;
                pushSovHeap(nIdx, nextD);
            }
        }
    }
}

export const SITE_DAMAGED_NO_TERRITORY_HP_RATIO = 0.5;

/**
 * 判断一座建筑当前是否具备领土投影资格：
 * - 废墟（ruined）、已摧毁、耐久归零、严重损坏（HP < 50% 满血）或尚未完工的新建工地严禁产生任何领土范围！
 */
export function canSiteProjectTerritory(site) {
    if (!site || !site.ownerFactionId) return false;
    if (site.status === 'ruined' || site.status === 'destroyed') return false;
    if (site.status !== 'operational' && !(site.status === 'constructing' && site.wasOperational)) return false;
    const maxHp = Number.isFinite(site.maxHp) && site.maxHp > 0
        ? site.maxHp
        : (SITE_MAX_HP_MAP[site.kind] ?? 260);
    if (Number.isFinite(site.hp)) {
        if (site.hp <= 0) return false;
        if (site.hp < maxHp * SITE_DAMAGED_NO_TERRITORY_HP_RATIO) return false;
    }
    return getSiteTerritoryRadiusCells(site.kind) > 0;
}

/**
 * 建筑驱动的唯一领土投影引擎（带结构指纹 O(1) 跳过 + 单调新增增量投影 + 删除/损毁全量干净重算）：
 * - 仅状态完好（HP >= 50% 且 operational）的永久建筑围绕自身向四周有机投影领土（遇山脉/海洋止步）；
 * - 施工中（constructing）、严重损坏（HP < 50%）与被摧毁的废墟（ruined）均绝不投影领土，
 *   一旦建筑受损失效或被打爆即刻干净收缩对应势力范围，待工人修复后重新恢复领土！
 */
export function syncSovereigntyFromWorldSites(state) {
    if (!state?.campaignMap || !state?.worldSites?.byId) {
        return { flippedCount: 0, activeFrontCount: 0 };
    }
    const field = ensureSovereigntyField(state);
    const raster = getBaseMapRaster(state.campaignMap);
    if (!field?.chunks || !raster) {
        return { flippedCount: 0, activeFrontCount: 0 };
    }

    const W = field.width;
    const H = field.height;
    const total = W * H;
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const organicNoise = raster.organicNoise;
    const sitesById = state.worldSites.byId;
    const sandboxRegionOwners = state.pixelSandboxEnabled ? (state.sandboxRegionOwners ?? null) : null;

    // 1. 单遍收集有效领土投影建筑并生成轻量结构指纹（耗时 ~5µs）
    const activeSites = [];
    let sigLo = 2166136261;
    let sigHi = 0x9e3779b9;
    for (const id in sitesById) {
        if (!Object.hasOwn(sitesById, id)) continue;
        const site = sitesById[id];
        if (!canSiteProjectTerritory(site)) continue;
        const baseRad = getSiteTerritoryRadiusCells(site.kind);
        if (baseRad <= 0) continue;
        const slot = getSlotForFaction(field, site.ownerFactionId);
        if (!slot) continue;

        const lv = Math.min(3, Math.max(0, (Number(site.level) || 1) - 1));
        const radius = baseRad * (1 + lv * 0.12);
        const maxReach = radius * 1.18;
        let cx = Math.floor(site.planeX * W);
        let cy = Math.floor(site.planeY * H);
        if (cx < 0) cx = 0; else if (cx >= W) cx = W - 1;
        if (cy < 0) cy = 0; else if (cy >= H) cy = H - 1;
        const startIdx = cy * W + cx;
        if (regionGrid[startIdx] < 0 || mountainMask?.[startIdx]) continue;

        const cityBonus = site.kind === WORLD_SITE_KINDS.CITY ? 0.12 : 0;
        const entryKey = (startIdx * 32 + slot) * 4 + lv + (cityBonus > 0 ? 100000000 : 0) + Math.round(radius * 100) * 131;
        sigLo = Math.imul(sigLo ^ entryKey, 16777619) >>> 0;
        sigHi = (sigHi + Math.imul(entryKey ^ (activeSites.length * 37), 2246822519)) >>> 0;
        activeSites.push({
            id,
            startIdx,
            cx,
            cy,
            slot,
            radius,
            maxReach,
            cityBonus,
            entryKey,
        });
    }

    const fieldRev = field.revision ?? 0;
    const prevCache = sovProjectionCache.get(field.chunks);
    if (
        prevCache
        && prevCache.revision === fieldRev
        && prevCache.raster === raster
        && prevCache.sandboxRegionOwners === sandboxRegionOwners
        && prevCache.activeCount === activeSites.length
        && prevCache.sigLo === sigLo
        && prevCache.sigHi === sigHi
    ) {
        return { flippedCount: 0, activeFrontCount: 0 };
    }

    const baseGrid = decodeOwnerGrid(field);
    if (!baseGrid) return { flippedCount: 0, activeFrontCount: 0 };

    ensureSovScratch(total);
    const tpl = getBaseLandTemplate(raster, total);
    const nextGrid = new Uint8Array(total);
    const bestScore = _sovBestScore;
    const dirtyChunks = new Set();

    // 2. 尝试增量局部投影：仅新建少量建筑或局部摧毁少量建筑时，避免重跑全图 100+ 站点 Dijkstra！
    let ranIncremental = false;
    if (!sandboxRegionOwners && !prevCache?.sandboxRegionOwners && prevCache?.revision === fieldRev
        && prevCache.raster === raster && prevCache.bestScore && prevCache.siteMap) {
        const prevMap = prevCache.siteMap;
        const added = [];
        const removedOrChanged = [];
        const seenIds = new Set();

        for (let i = 0; i < activeSites.length; i += 1) {
            const s = activeSites[i];
            seenIds.add(s.id);
            const old = prevMap.get(s.id);
            if (!old) {
                added.push(s);
            } else if (old.entryKey !== s.entryKey) {
                removedOrChanged.push(old);
                added.push(s);
            }
        }
        prevMap.forEach((old, oid) => {
            if (!seenIds.has(oid)) {
                removedOrChanged.push(old);
            }
        });

        if (removedOrChanged.length === 0 && added.length > 0 && added.length <= 10) {
            // 纯新增建筑（严格单调扩张）：直接复用上一份 bestScore 与 baseGrid，仅对新增建筑跑局部 Dijkstra！
            nextGrid.set(baseGrid);
            bestScore.set(prevCache.bestScore);
            for (let i = 0; i < added.length; i += 1) {
                projectSingleSiteDijkstra(added[i], W, H, regionGrid, mountainMask, organicNoise, nextGrid, bestScore, dirtyChunks, baseGrid);
            }
            ranIncremental = true;
        }
        // 若存在任何建筑被毁/受损失效/变主（removedOrChanged.length > 0），一律走下方基于纯净中立模板 tpl 的全量重算，
        // 彻底杜绝任何残留“幽灵领土像素”或边界平分漂移！
    }

    if (!ranIncremental) {
        nextGrid.set(tpl);
        bestScore.fill(-1);
        for (let i = 0; i < activeSites.length; i += 1) {
            projectSingleSiteDijkstra(activeSites[i], W, H, regionGrid, mountainMask, organicNoise, nextGrid, bestScore, null, null);
        }
    }

    if (sandboxRegionOwners) {
        const slotsByRegion = new Int16Array(raster.regionIds.length);
        slotsByRegion.fill(-1);
        for (const [regionId, factionId] of Object.entries(sandboxRegionOwners)) {
            const rIdx = raster.regionIndexById.get(regionId);
            if (rIdx !== undefined) slotsByRegion[rIdx] = getSlotForFaction(field, factionId);
        }
        for (let i = 0; i < total; i += 1) {
            const slot = slotsByRegion[regionGrid[i]];
            if (slot >= 0 && !mountainMask?.[i]) nextGrid[i] = slot;
        }
    }

    let flippedCount = 0;
    if (!ranIncremental) {
        for (let i = 0; i < total; i += 1) {
            if (nextGrid[i] !== baseGrid[i]) {
                const gx = i % W;
                const gy = (i - gx) / W;
                dirtyChunks.add(getChunkIndexForCell(gx, gy));
                flippedCount += 1;
            }
        }
    } else if (dirtyChunks.size > 0) {
        // 仅统计脏块内的翻转像素数
        dirtyChunks.forEach((chunkIdx) => {
            const cx = chunkIdx % 15;
            const cy = (chunkIdx - cx) / 15;
            const x0 = cx * 16;
            const y0 = cy * 15;
            for (let ly = 0; ly < 15; ly += 1) {
                const row = (y0 + ly) * W + x0;
                for (let lx = 0; lx < 16; lx += 1) {
                    if (nextGrid[row + lx] !== baseGrid[row + lx]) flippedCount += 1;
                }
            }
        });
    }

    if (dirtyChunks.size > 0) {
        commitOwnerGridEdits(state, nextGrid, dirtyChunks);
    }

    const finalField = state.sovereigntyField || field;
    const siteMap = new Map();
    for (let i = 0; i < activeSites.length; i += 1) {
        siteMap.set(activeSites[i].id, activeSites[i]);
    }
    sovProjectionCache.set(finalField.chunks, {
        revision: finalField.revision ?? 0,
        raster,
        sandboxRegionOwners,
        sigLo,
        sigHi,
        activeCount: activeSites.length,
        bestScore: new Float32Array(bestScore),
        siteMap,
    });
    return { flippedCount, activeFrontCount: 0 };
}
