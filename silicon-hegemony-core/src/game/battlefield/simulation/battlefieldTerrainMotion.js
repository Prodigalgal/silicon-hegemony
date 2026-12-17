import { movementSpeedMetres } from '../unitLocomotion.js';
import { isUnitIndoors } from '../society/residentialVisits.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { HASH_H, HASH_W } from './battlefieldSpatialIndex.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { queueOrApplyMutation } from '../society/societyMutations.js';
import { atSupplyBay, getVehicleFuelCapacity } from '../logistics/unitFieldSupplies.js';
import { stepBattlefieldContacts } from './battlefieldContacts.js';

export function stepFootpathWear(battlefield, raster) {
    const RW = raster.width;
    const RH = raster.height;
    if (!battlefield.footpathWear || RW !== battlefield.footpathW || RH !== battlefield.footpathH) return;
    const fp = battlefield.footpathWear;
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const seaDist = raster.seaDist || null;
    const hasSea = Boolean(raster.hasSea);
    const aliveIndices = battlefield.aliveIndices;
    const aliveListLen = battlefield.aliveListLen;
    let wearTouched = false;
    for (let ai = 0; ai < aliveListLen; ai += 1) {
        const idx = aliveIndices[ai];
        if (!battlefield.alive[idx]) continue;
        if (battlefield.embarkedFerryId[idx] >= 0 || isUnitIndoors(battlefield.residentialVisits?.get(idx))) continue;
        const speed = movementSpeedMetres(battlefield.vx[idx], battlefield.vy[idx]);
        if (speed < 0.32) continue;
        let fgx = (battlefield.x[idx] * RW) | 0;
        let fgy = (battlefield.y[idx] * RH) | 0;
        if (fgx < 0) fgx = 0; else if (fgx >= RW) fgx = RW - 1;
        if (fgy < 0) fgy = 0; else if (fgy >= RH) fgy = RH - 1;
        const cIdx = fgy * RW + fgx;
        if (regionGrid[cIdx] < 0 || mountainMask?.[cIdx]) continue;
        if (hasSea && seaDist && seaDist[cIdx] < 2) continue;
        const rC = battlefield.role[idx];
        const heavy = rC === BATTLEFIELD_ROLES.TANK || rC === BATTLEFIELD_ROLES.ARTILLERY || rC === BATTLEFIELD_ROLES.AA_VEHICLE;
        const addW = Math.min(heavy ? 6 : 4, Math.max(1, Math.round(speed * (heavy ? 1.5 : 1))));
        const curW = fp[cIdx];
        if (curW < 255) {
            fp[cIdx] = curW + addW > 255 ? 255 : curW + addW;
            wearTouched = true;
        }
    }
    if (battlefield.simTimeSec - battlefield._lastFootpathDecaySec >= 12.0) {
        battlefield._lastFootpathDecaySec = battlefield.simTimeSec;
        for (let k = 0; k < fp.length; k += 1) {
            if (fp[k] > 0) {
                fp[k] -= 1;
                wearTouched = true;
            }
        }
    }
    if (wearTouched) {
        battlefield.footpathRevision += 1;
    }
}

export function resolveSolidCollisions(battlefield, state, preResolvedRaster = null) {
    if (!battlefield._siteCacheRef) battlefield._syncSiteSpatialCache(state);
    battlefield._rebuildSpatialHash(false);
    const raster = preResolvedRaster?.regionGrid ? preResolvedRaster : getBaseMapRaster(state?.campaignMap);
    stepBattlefieldContacts(battlefield, raster);
    battlefield._resolveTerrainCollisions(state, raster);
}

export function refreshSupplyAndEncirclement(battlefield, state, deferStateWrites = false) {
    // 已彻底移除抽象“补给线/合围断补”概念：借助已建好的 _siteCellHead + _siteIsSupplyHub 空间哈希做 O(1) 邻近设施补弹/休整！
    battlefield._syncSiteSpatialCache(state);
    const siteCellHead = battlefield._siteCellHead;
    const siteNext = battlefield._siteNext;
    const siteRowLo = battlefield._siteRowMaskLo;
    const siteRowHi = battlefield._siteRowMaskHi;
    const siteX = battlefield._siteX;
    const siteY = battlefield._siteY;
    const siteOwnerFIdx = battlefield._siteOwnerFIdx;
    const siteIsSupplyHub = battlefield._siteIsSupplyHub;
    const hasSites = battlefield._siteCount > 0;
    const aliveIndices = battlefield.aliveIndices;
    const useCompact = battlefield.aliveListLen > 0 && battlefield.aliveListLen === battlefield.activeCount;
    const aliveLen = useCompact ? battlefield.aliveListLen : battlefield.capacity;
    const hubRadSq = 0.055 * 0.055;
    const span = 4;
    const supplyByHub = new Map();

    for (let ai = 0; ai < aliveLen; ai += 1) {
        const i = useCompact ? aliveIndices[ai] : ai;
        if (!battlefield.alive[i] || battlefield.embarkedFerryId[i] >= 0) continue;
        battlefield.encircled[i] = 0;
        const fIdx = battlefield.factionIdx[i];
        let nearHub = false;
        let hubSiteId = null;
        const needsAmmo = battlefield.ammo[i] < battlefield.maxAmmo[i] && battlefield.supplyTrips.get(i)?.convoyId == null;
        const destination = needsAmmo && battlefield.supplyTrips.get(i)?.siteId;

        if (hasSites) {
            const ux = battlefield.x[i];
            const uy = battlefield.y[i];
            let hx = (ux * HASH_W) | 0;
            let hy = (uy * HASH_H) | 0;
            if (hx < 0) hx = 0; else if (hx >= HASH_W) hx = HASH_W - 1;
            if (hy < 0) hy = 0; else if (hy >= HASH_H) hy = HASH_H - 1;
            const x0 = hx - span < 0 ? 0 : hx - span;
            const x1 = hx + span >= HASH_W ? HASH_W - 1 : hx + span;
            const y0 = hy - span < 0 ? 0 : hy - span;
            const y1 = hy + span >= HASH_H ? HASH_H - 1 : hy + span;
            const loM = x0 < 30 ? (((1 << ((x1 < 29 ? x1 : 29) - x0 + 1)) - 1) << x0) : 0;
            const hiS = x0 > 30 ? x0 - 30 : 0;
            const hiM = x1 >= 30 ? (((1 << (x1 - 30 - hiS + 1)) - 1) << hiS) : 0;

            for (let ny = y0; ny <= y1 && !nearHub; ny += 1) {
                const mLo = loM ? (siteRowLo[ny] & loM) : 0;
                const mHi = hiM ? (siteRowHi[ny] & hiM) : 0;
                if ((mLo | mHi) === 0) continue;
                const rowOff = ny * HASH_W;
                for (let half = 0; half < 2 && !nearHub; half += 1) {
                    let bits = half === 0 ? mLo : mHi;
                    const colBase = half === 0 ? 0 : 30;
                    while (bits !== 0) {
                        const lsb = bits & -bits;
                        const nx = colBase + (31 - Math.clz32(lsb));
                        bits ^= lsb;
                        let sIdx = siteCellHead[rowOff + nx];
                        while (sIdx >= 0) {
                            if (siteIsSupplyHub[sIdx] && siteOwnerFIdx[sIdx] === fIdx) {
                                const dx = ux - siteX[sIdx];
                                const dy = uy - siteY[sIdx];
                                if (dx * dx + dy * dy <= hubRadSq) {
                                    hubSiteId ??= battlefield._siteIds[sIdx];
                                    if (!needsAmmo || ((!destination || destination === battlefield._siteIds[sIdx])
                                        && atSupplyBay(battlefield, i, battlefield._siteFootprints[sIdx]))) {
                                        nearHub = true;
                                        hubSiteId = battlefield._siteIds[sIdx];
                                        break;
                                    }
                                }
                            }
                            sIdx = siteNext[sIdx];
                        }
                        if (nearHub) break;
                    }
                }
            }
        }

        if (hubSiteId) {
            const needsStock = (nearHub && needsAmmo) || battlefield.hp[i] < battlefield.maxHp[i]
                || battlefield.unitFuel[i] < getVehicleFuelCapacity(battlefield.role[i], battlefield.unitEra[i]);
            if (needsStock && hubSiteId) {
                if (!supplyByHub.has(hubSiteId)) supplyByHub.set(hubSiteId, []);
                supplyByHub.get(hubSiteId).push({ index: i, uid: battlefield.unitUid[i] });
            }
            if (battlefield.morale[i] < 1.0) {
                battlefield.morale[i] = Math.min(1.0, battlefield.morale[i] + 0.12);
            }
        } else if (battlefield.morale[i] < 1.0 && battlefield.suppression[i] < 0.35) {
            battlefield.morale[i] = Math.min(1.0, battlefield.morale[i] + 0.03);
        }
    }
    for (const [siteId, units] of supplyByHub) {
        // Dispatch scarce batches to the emptiest units first.
        if (units.length > 1) units.sort((a, b) =>
            battlefield.ammo[a.index] / (battlefield.maxAmmo[a.index] || 1)
            - battlefield.ammo[b.index] / (battlefield.maxAmmo[b.index] || 1));
        queueOrApplyMutation(battlefield, state, { type: 'resupply_units', siteId, units }, deferStateWrites);
    }
}
