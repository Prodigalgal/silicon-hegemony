import { BATTLEFIELD_ROLES, ROLE_SPEC_BY_CODE, ZOMBIE_FACTION_ID } from '../battlefieldCatalog.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { getSiteFootprint, isDenseSiteWorld } from '../../sovereignty/worldSiteGeometry.js';
import { getSiteNavigation } from '../navigation/siteNavigation.js';
import { getSiteSolidWorldRadius, hasPhysicalWorldSiteBuilding, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { FIELD_COVER_PROFILES } from '../fieldCoverProfiles.js';
import { cacheFieldCoverLayout } from '../../../ai/tactics/fieldCoverAi.js';
import { isUnitIndoors } from '../society/residentialVisits.js';

export const HASH_W = 60;

export const HASH_H = 38;

export const HASH_CELLS = HASH_W * HASH_H;

// 零对象查找表（供 800+ 单位 20 Hz 高密度碰撞与避让内循环直接下标读取，显著降低单步耗时）
export const ROLE_RADIUS_LUT = new Float32Array(ROLE_SPEC_BY_CODE.length);

export const ROLE_WORLD_RADIUS_LUT = new Float32Array(ROLE_SPEC_BY_CODE.length);

export const ROLE_INV_MASS_LUT = new Float32Array(ROLE_SPEC_BY_CODE.length);

for (let r = 0; r < ROLE_SPEC_BY_CODE.length; r += 1) {
    const sp = ROLE_SPEC_BY_CODE[r] || ROLE_SPEC_BY_CODE[0];
    ROLE_RADIUS_LUT[r] = sp.radius || 0.0011;
    ROLE_WORLD_RADIUS_LUT[r] = sp.worldRadius || 0.24;
    ROLE_INV_MASS_LUT[r] = 1 / Math.max(0.4, sp.mass || 1.0);
}

export function rebuildSpatialHash(battlefield, buildLivingHash = true) {
    battlefield.cellHead.fill(-1);
    battlefield._unitRowMaskLo.fill(0);
    battlefield._unitRowMaskHi.fill(0);
    const rowFMask = battlefield._rowFactionMask;
    const cellFMask = battlefield._cellFactionMask;
    if (rowFMask) rowFMask.fill(0);
    if (cellFMask) cellFMask.fill(0);

    const alive = battlefield.alive;
    const x = battlefield.x;
    const y = battlefield.y;
    const role = battlefield.role;
    const fIdxArr = battlefield.factionIdx;
    const cellHead = battlefield.cellHead;
    const nextUnit = battlefield.nextUnit;
    const aliveIndices = battlefield.aliveIndices;
    const embarked = battlefield.embarkedFerryId;
    const visits = battlefield.residentialVisits;
    const rowLo = battlefield._unitRowMaskLo;
    const rowHi = battlefield._unitRowMaskHi;

    // 碰撞解算前的二次重链快速路径：仅遍历紧凑 aliveIndices（跳过全部空闲槽位与重复阵营/角色分桶！）
    if (!buildLivingHash && battlefield.aliveListLen > 0 && battlefield.aliveListLen === battlefield.activeCount) {
        const aliveLen = battlefield.aliveListLen;
        for (let ai = 0; ai < aliveLen; ai += 1) {
            const i = aliveIndices[ai];
            if (!alive[i] || (embarked && embarked[i] >= 0) || isUnitIndoors(visits.get(i))) continue;
            let hx = (x[i] * HASH_W) | 0;
            let hy = (y[i] * HASH_H) | 0;
            if (hx < 0) hx = 0; else if (hx >= HASH_W) hx = HASH_W - 1;
            if (hy < 0) hy = 0; else if (hy >= HASH_H) hy = HASH_H - 1;
            const cell = hy * HASH_W + hx;
            nextUnit[i] = cellHead[cell];
            cellHead[cell] = i;
            if (hx < 30) rowLo[hy] |= (1 << hx);
            else rowHi[hy] |= (1 << (hx - 30));
            const fi = fIdxArr[i];
            if (fi < 31 && cellFMask && rowFMask) {
                const fBit = 1 << fi;
                cellFMask[cell] |= fBit;
                rowFMask[hy] |= fBit;
            }
        }
        return;
    }

    battlefield._factionUnitCounts.fill(0);
    let len = 0;
    let aaCount = 0;
    let livingCount = 0;
    let zombieCount = 0;
    let societyCount = 0;
    const fCounts = battlefield._factionUnitCounts;
    const aaIndices = battlefield._aaVehicleIndices;
    const livingIndices = battlefield._livingIndices;
    const zombieIndices = battlefield._zombieIndices;
    const societyIndices = battlefield._societyIndices;
    const cap = battlefield.capacity;
    for (let i = 0; i < cap; i += 1) {
        if (!alive[i]) continue;
        aliveIndices[len] = i;
        len += 1;
        const fi = fIdxArr[i];
        if (fi < 32) fCounts[fi] += 1;
        if (embarked && embarked[i] >= 0) continue;
        if (isUnitIndoors(visits.get(i))) {
            societyIndices[societyCount] = i;
            societyCount += 1;
            continue;
        }
        const r = role[i];
        if (r === BATTLEFIELD_ROLES.ZOMBIE) {
            zombieIndices[zombieCount] = i;
            zombieCount += 1;
        } else {
            livingIndices[livingCount] = i;
            livingCount += 1;
            if (r === BATTLEFIELD_ROLES.WORKER || r === BATTLEFIELD_ROLES.CIVILIAN || r === BATTLEFIELD_ROLES.MILITIA) {
                societyIndices[societyCount] = i;
                societyCount += 1;
            } else if (r === BATTLEFIELD_ROLES.AA_VEHICLE || r === BATTLEFIELD_ROLES.SAM_VEHICLE) {
                aaIndices[aaCount] = i;
                aaCount += 1;
            }
        }
        let hx = (x[i] * HASH_W) | 0;
        let hy = (y[i] * HASH_H) | 0;
        if (hx < 0) hx = 0; else if (hx >= HASH_W) hx = HASH_W - 1;
        if (hy < 0) hy = 0; else if (hy >= HASH_H) hy = HASH_H - 1;
        const cell = hy * HASH_W + hx;
        nextUnit[i] = cellHead[cell];
        cellHead[cell] = i;
        if (hx < 30) rowLo[hy] |= (1 << hx);
        else rowHi[hy] |= (1 << (hx - 30));
        if (fi < 31 && cellFMask && rowFMask) {
            const fBit = 1 << fi;
            cellFMask[cell] |= fBit;
            rowFMask[hy] |= fBit;
        }
    }
    battlefield.aliveListLen = len;
    battlefield._aaVehicleCount = aaCount;
    battlefield._livingCount = livingCount;
    battlefield._zombieCount = zombieCount;
    battlefield._societyCount = societyCount;
    if (buildLivingHash && zombieCount > 0 && livingCount > 0) {
        const livHead = battlefield._livingCellHead;
        const livNext = battlefield._livingNext;
        const livLo = battlefield._livingRowMaskLo;
        const livHi = battlefield._livingRowMaskHi;
        livHead.fill(-1);
        livLo.fill(0);
        livHi.fill(0);
        for (let k = 0; k < livingCount; k += 1) {
            const idx = livingIndices[k];
            let hx = (x[idx] * HASH_W) | 0;
            let hy = (y[idx] * HASH_H) | 0;
            if (hx < 0) hx = 0; else if (hx >= HASH_W) hx = HASH_W - 1;
            if (hy < 0) hy = 0; else if (hy >= HASH_H) hy = HASH_H - 1;
            const cell = hy * HASH_W + hx;
            livNext[idx] = livHead[cell];
            livHead[cell] = idx;
            if (hx < 30) livLo[hy] |= (1 << hx);
            else livHi[hy] |= (1 << (hx - 30));
        }
        battlefield._livingHashPopulated = true;
    } else if (buildLivingHash) {
        battlefield._livingHashPopulated = false;
    }
}

export function refreshWarMask(battlefield, state) {
    const count = Math.min(31, battlefield.factionIds.length);
    const rels = state?.totalWarSandbox?.diplomacy?.relations || null;
    // 60FPS 渲染帧中 Redux diplomacy.relations 处于不可变引用，O(1) 零开销跳过重算！
    if (
        rels === battlefield._warMaskRelsRef
        && count === battlefield._warMaskFCount
        && (!rels || Object.isFrozen(rels))
    ) {
        return;
    }
    battlefield._warMaskRelsRef = rels;
    battlefield._warMaskFCount = count;
    battlefield.warMask.fill(0);
    const pairKeys = battlefield._pairKeyCache;
    for (let a = 0; a < count; a += 1) {
        const fidA = battlefield.factionIds[a];
        if (!fidA) continue;
        const aIsZombie = fidA === ZOMBIE_FACTION_ID;
        const rowOff = a << 5;
        for (let b = a + 1; b < count; b += 1) {
            const fidB = battlefield.factionIds[b];
            if (!fidB) continue;
            let hostile = aIsZombie || fidB === ZOMBIE_FACTION_ID;
            if (!hostile && rels) {
                const pIdx = rowOff + b;
                let key = pairKeys[pIdx];
                if (key === null) {
                    key = fidA < fidB ? `${fidA}::${fidB}` : `${fidB}::${fidA}`;
                    pairKeys[pIdx] = key;
                }
                hostile = rels[key]?.state === 'war';
            }
            if (hostile) {
                battlefield.warMask[a] |= (1 << b);
                battlefield.warMask[b] |= (1 << a);
            }
        }
    }
}

function ensureSiteCacheCapacity(battlefield, minCap) {
    const curCap = battlefield._siteX.length;
    if (minCap <= curCap) return curCap;
    let nextCap = curCap;
    while (nextCap < minCap) nextCap *= 2;
    const growF32 = (oldArr) => { const n = new Float32Array(nextCap); n.set(oldArr); return n; };
    const growI16 = (oldArr, fill = 0) => { const n = new Int16Array(nextCap); if (fill) n.fill(fill); n.set(oldArr); return n; };
    const growU8 = (oldArr) => { const n = new Uint8Array(nextCap); n.set(oldArr); return n; };
    const growArr = (oldArr, fillVal) => {
        const n = new Array(nextCap).fill(fillVal);
        for (let k = 0; k < oldArr.length; k += 1) n[k] = oldArr[k];
        return n;
    };
    battlefield._siteX = growF32(battlefield._siteX);
    battlefield._siteY = growF32(battlefield._siteY);
    battlefield._siteSolidR = growF32(battlefield._siteSolidR);
    battlefield._siteFootprints = growArr(battlefield._siteFootprints, null);
    battlefield._siteFieldCoverLayouts = growArr(battlefield._siteFieldCoverLayouts, null);
    battlefield._siteIsFieldCover = growU8(battlefield._siteIsFieldCover);
    battlefield._siteOwnerFIdx = growI16(battlefield._siteOwnerFIdx, 0);
    battlefield._siteTargetable = growU8(battlefield._siteTargetable);
    battlefield._siteIsSupplyHub = growU8(battlefield._siteIsSupplyHub);
    battlefield._sitePriorityWeight = growF32(battlefield._sitePriorityWeight);
    battlefield._siteIds = growArr(battlefield._siteIds, undefined);
    battlefield._siteNext = growI16(battlefield._siteNext, -1);
    return nextCap;
}

export function syncSiteSpatialCache(battlefield, state) {
    const ws = state?.worldSites;
    const sitesById = ws?.byId;
    const siteIndex = battlefield._siteIndex;
    if (!sitesById) {
        battlefield._siteCacheRev = -1;
        battlefield._siteCacheRef = null;
        battlefield._siteCount = 0;
        battlefield._fieldCoverLayoutsById.clear();
        battlefield._siteCellHead.fill(-1);
        battlefield._siteRowMaskLo.fill(0);
        battlefield._siteRowMaskHi.fill(0);
        if (battlefield._siteRowFactionMask) battlefield._siteRowFactionMask.fill(0);
        if (battlefield._siteCellFactionMask) battlefield._siteCellFactionMask.fill(0);
        siteIndex.rev = -1;
        siteIndex.ref = null;
        siteIndex.aaSites.length = 0;
        if (siteIndex.missileSilos) siteIndex.missileSilos.length = 0;
        siteIndex.airbases.length = 0;
        siteIndex.byFaction.clear();
        siteIndex.footprintsById.clear();
        battlefield._siteNavigation = null;
        return;
    }
    const rev = Number(ws.structureRevision ?? ws.revision) || 0;
    const cmap = state?.campaignMap;
    const factions = state?.factions;
    if (rev === battlefield._siteCacheRev && sitesById === battlefield._siteCacheRef && cmap === siteIndex.campaignMap) {
        let eraChanged = false;
        for (const id in factions) {
            if (Object.hasOwn(factions, id) && siteIndex.eraByFaction.get(id) !== getFactionEraIndex(factions[id], 3)) {
                eraChanged = true;
                break;
            }
        }
        if (!eraChanged) return;
    }
    battlefield._siteCacheRev = rev;
    battlefield._siteCacheRef = sitesById;
    battlefield._siteNavigation = getSiteNavigation(state);
    battlefield._fieldCoverCacheRevision += 1;
    battlefield._siteCellHead.fill(-1);
    battlefield._siteRowMaskLo.fill(0);
    battlefield._siteRowMaskHi.fill(0);
    const siteRowFMask = battlefield._siteRowFactionMask;
    const siteCellFMask = battlefield._siteCellFactionMask;
    if (siteRowFMask) siteRowFMask.fill(0);
    if (siteCellFMask) siteCellFMask.fill(0);
    siteIndex.rev = rev;
    siteIndex.ref = sitesById;
    siteIndex.aaSites.length = 0;
    if (!siteIndex.missileSilos) siteIndex.missileSilos = [];
    else siteIndex.missileSilos.length = 0;
    siteIndex.airbases.length = 0;
    if (!siteIndex.landmines) siteIndex.landmines = [];
    else siteIndex.landmines.length = 0;
    if (!siteIndex.coverWorkByFaction) siteIndex.coverWorkByFaction = new Map();
    else siteIndex.coverWorkByFaction.clear();
    siteIndex.byFaction.clear();
    siteIndex.footprintsById.clear();
    siteIndex.campaignMap = cmap;
    siteIndex.eraByFaction.clear();
    for (const id in factions) {
        if (Object.hasOwn(factions, id)) siteIndex.eraByFaction.set(id, getFactionEraIndex(factions[id], 3));
    }

    let cnt = 0;
    let maxCnt = battlefield._siteX.length;
    const isDenseWorld = isDenseSiteWorld(cmap);
    const footprintOptions = { campaignMap: cmap, isDenseWorld };
    const rowLo = battlefield._siteRowMaskLo;
    const rowHi = battlefield._siteRowMaskHi;

    for (const id in sitesById) {
        if (!Object.hasOwn(sitesById, id)) continue;
        const s = sitesById[id];
        if (!s) continue;

        // 同步维护统一共享分类索引（供 airSortieSim / sandboxLogistics / transportFleet 零重复扫表！）
        const fid = s.ownerFactionId || null;
        const isOp = s.status !== 'ruined' && s.status !== 'constructing';
        if (fid) {
            let fb = siteIndex.byFaction.get(fid);
            if (!fb) {
                fb = { cities: [], docks: [], motorPools: [], airbases: [], prodMask: 0 };
                siteIndex.byFaction.set(fid, fb);
            }
            if (isOp) {
                const k = s.kind;
                if (k === WORLD_SITE_KINDS.CITY) {
                    fb.cities.push(s);
                    fb.prodMask |= 2; // rail (CITY / CIVILIAN_FACTORY / MILITARY_FACTORY / SUPPLY_DEPOT)
                } else if (k === WORLD_SITE_KINDS.NAVAL_BASE) {
                    fb.docks.push(s);
                    fb.prodMask |= 4; // sea
                } else if (k === WORLD_SITE_KINDS.MOTOR_POOL) {
                    fb.motorPools.push(s);
                    fb.prodMask |= 1; // road
                } else if (k === WORLD_SITE_KINDS.AIRBASE) {
                    fb.airbases.push(s);
                    fb.prodMask |= 8; // air
                    siteIndex.airbases.push(s);
                } else if (
                    k === WORLD_SITE_KINDS.CIVILIAN_FACTORY
                    || k === WORLD_SITE_KINDS.MILITARY_FACTORY
                    || k === WORLD_SITE_KINDS.SUPPLY_DEPOT
                ) {
                    fb.prodMask |= 2; // rail
                } else if (k === WORLD_SITE_KINDS.AIR_DEFENSE_SITE || k === WORLD_SITE_KINDS.AA_MG_TURRET) {
                    siteIndex.aaSites.push(s);
                } else if (k === WORLD_SITE_KINDS.MISSILE_SILO) {
                    siteIndex.missileSilos.push(s);
                } else if (k === WORLD_SITE_KINDS.LANDMINE) {
                    siteIndex.landmines.push(s);
                }
            }
            if (FIELD_COVER_PROFILES[s.kind] && s.status !== 'ruined') {
                const maxHp = Number(s.maxHp) || 200;
                const curHp = Number.isFinite(s.hp) ? s.hp : maxHp;
                if (s.status === 'constructing' || curHp < maxHp - 2) {
                    let coverJobs = siteIndex.coverWorkByFaction.get(fid);
                    if (!coverJobs) {
                        coverJobs = [];
                        siteIndex.coverWorkByFaction.set(fid, coverJobs);
                    }
                    coverJobs.push(s);
                }
            }
        }

        if (!hasPhysicalWorldSiteBuilding(s)) continue;
        const isNonSolidGround = s.kind === WORLD_SITE_KINDS.FARMLAND || s.kind === WORLD_SITE_KINDS.LANDMINE;
        // 耕地与地雷阵无建筑实体碰撞也不可被火炮/步兵锁定摧毁，绝不占用建筑空间哈希槽位！
        if (isNonSolidGround) continue;
        footprintOptions.eraIndex = siteIndex.eraByFaction.get(fid) ?? 3;
        const footprint = getSiteFootprint(s, footprintOptions);
        if (footprint) siteIndex.footprintsById.set(id, footprint);
        if (cnt >= maxCnt) {
            maxCnt = ensureSiteCacheCapacity(battlefield, cnt + 1);
        }
        const sx = s.planeX;
        const sy = s.planeY;
        battlefield._siteX[cnt] = sx;
        battlefield._siteY[cnt] = sy;
        battlefield._siteSolidR[cnt] = footprint?.radius ?? getSiteSolidWorldRadius(s.kind, s, { isDenseWorld });
        battlefield._siteFootprints[cnt] = footprint;
        const ownerFIdx = fid ? battlefield.registerFaction(fid) : -1;
        battlefield._siteOwnerFIdx[cnt] = ownerFIdx;
        battlefield._siteIsFieldCover[cnt] = FIELD_COVER_PROFILES[s.kind] ? 1 : 0;
        battlefield._siteFieldCoverLayouts[cnt] = cacheFieldCoverLayout(battlefield, s, ownerFIdx, footprint);
        battlefield._siteTargetable[cnt] = (s.status !== 'ruined' && ownerFIdx >= 0) ? 1 : 0;
        battlefield._siteIsSupplyHub[cnt] = (
            isOp && ownerFIdx >= 0 && (
                s.kind === WORLD_SITE_KINDS.CITY
                || s.kind === WORLD_SITE_KINDS.SUPPLY_DEPOT
                || s.kind === WORLD_SITE_KINDS.AMMO_DEPOT
                || s.kind === WORLD_SITE_KINDS.FUEL_DEPOT
                || s.kind === WORLD_SITE_KINDS.BARRACKS
                || s.kind === WORLD_SITE_KINDS.FORTIFICATION
                || s.kind === WORLD_SITE_KINDS.AIRBASE
                || s.kind === WORLD_SITE_KINDS.NAVAL_BASE
            )
        ) ? 1 : 0;
        battlefield._sitePriorityWeight[cnt] = s.kind === WORLD_SITE_KINDS.MISSILE_SILO
            ? 0.46
            : (s.kind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE
                ? 0.48
                : (s.kind === WORLD_SITE_KINDS.AA_MG_TURRET
                    ? 0.50
                    : (s.kind === WORLD_SITE_KINDS.FORTIFICATION
                        ? 0.52
                        : (s.kind === WORLD_SITE_KINDS.BARRACKS
                            ? 0.62
                            : (s.kind === WORLD_SITE_KINDS.MILITARY_FACTORY
                                ? 0.66
                                : (s.kind === WORLD_SITE_KINDS.CITY
                                    ? 0.68
                                    : (s.kind === WORLD_SITE_KINDS.AMMO_DEPOT
                                        ? 0.74
                                        : ((s.kind === WORLD_SITE_KINDS.AIRBASE || s.kind === WORLD_SITE_KINDS.NAVAL_BASE) ? 0.76 : 1.0))))))));
        battlefield._siteIds[cnt] = id;
        let hx = (sx * HASH_W) | 0;
        let hy = (sy * HASH_H) | 0;
        if (hx < 0) hx = 0; else if (hx >= HASH_W) hx = HASH_W - 1;
        if (hy < 0) hy = 0; else if (hy >= HASH_H) hy = HASH_H - 1;
        const cell = hy * HASH_W + hx;
        battlefield._siteNext[cnt] = battlefield._siteCellHead[cell];
        battlefield._siteCellHead[cell] = cnt;
        if (hx < 30) rowLo[hy] |= (1 << hx);
        else rowHi[hy] |= (1 << (hx - 30));
        if (ownerFIdx >= 0 && ownerFIdx < 31 && siteCellFMask && siteRowFMask && battlefield._siteTargetable[cnt]) {
            const sBit = 1 << ownerFIdx;
            siteCellFMask[cell] |= sBit;
            siteRowFMask[hy] |= sBit;
        }
        cnt += 1;
    }
    battlefield._siteCount = cnt;
    for (const [id, layout] of battlefield._fieldCoverLayoutsById) {
        if (layout.revision !== battlefield._fieldCoverCacheRevision) battlefield._fieldCoverLayoutsById.delete(id);
    }
}

export function getPassableFn(battlefield, raster) {
    if (battlefield._passableRasterRef === raster && battlefield._passableFn) {
        return battlefield._passableFn;
    }
    const RW = raster.width;
    const RH = raster.height;
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    battlefield._passableRasterRef = raster;
    battlefield._passableFn = (px, py) => {
        if (px <= 0.003 || px >= 0.997 || py <= 0.003 || py >= 0.997) return false;
        const gx = (px * RW) | 0;
        const gy = (py * RH) | 0;
        const idx = gy * RW + gx;
        return regionGrid[idx] >= 0 && !mountainMask?.[idx];
    };
    return battlefield._passableFn;
}
