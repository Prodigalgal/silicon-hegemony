import { railCivicWorkPoint } from './society/civicWorkApproach.js';
/**
 * @file societyLifecycleSim.js
 * @description 活态社会与后勤自治仿真内核（20 Hz 零 GC 推进）：
 * 1. 智能工人 (WORKER)：
 *    - 自动发现本国施工中（constructing）或受损（hp < maxHp）的建筑；
 *    - 自动前往最近建材仓库 / 补给枢纽 / 主城获取建材箱（carryKind = MATERIALS）-> 搬运至工地 -> 实地修建/修复；
 *    - 无工地时在仓库与工厂/主城间穿梭搬运物资产生少量工业产出。
 * 2. 普通群众 (CIVILIAN)：
 *    - 平民在成熟田垄收割，送原粮到仓库后结算收入，再用原粮加工口粮。
 *    - 当本国资金/物资充足时，自发前往征兵营/弹药库/主城转化为自治民兵（MILITIA）。
 * 3. 自治民兵 (MILITIA)：
 *    - 绝不受集团军/军团长直接征调控制，但全天候守卫乡土与设施，发现敌军侵入警戒圈即自动集结迎敌开火；
 *    - 当国家物资与军械充裕时，自主前往征兵营/弹药库/军工厂换装升级为正规军（步兵/重火力/坦克/火炮）。
 */

import { getBaseMapRaster } from '../sovereignty/sovereigntyRaster.js';
import { decodeOwnerGrid, getSlotForFaction } from '../sovereignty/sovereigntyCodec.js';
import { computeWorldDistBetweenPlane, getSiteSolidWorldRadius, WORLD_SITE_KINDS } from '../sovereignty/worldSiteCatalog.js';
import { EMPTY_ARRAY, getPerimeterWorkPoint } from './society/societySiteJobs.js';
import { siteFootprintDistance } from '../sovereignty/worldSiteGeometry.js';
import { findNearbyHostileArmedUnit } from './society/societyLocalMovement.js';
import { BATTLEFIELD_ROLES, SOCIETY_TASK_STATES } from './battlefieldCatalog.js';
import { getEraRoleSpec } from '../eraCatalog.js';
import { stepSocietyWorker } from './society/societyWorkers.js';
import { WORK_STANDOFF } from './society/workerSiteContact.js';
import { stepSocietyCivilian } from './society/societyCivilians.js';
import { stepCivilianShelter } from './society/civilianShelters.js';
import { stepSocietyMilitia } from './society/societyMilitia.js';
import { hasMedicalMovementOverride } from './simulation/medicalWounds.js';
import { stepCivilianRecoveryWork } from './society/civilianRecoveryWork.js';
import { spawnFactionPopulation } from './society/societyPopulation.js';
import { queueOrApplyMutation } from './society/societyMutations.js';
import { sweepAbandonedWorkMaterials } from './society/workMaterialLedger.js';
import { pruneCropRows, reserveReclamation } from './society/cropWork.js';
import { stepReceivingBays } from './society/warehouseBays.js';
import { releaseIdleWorkStands } from './society/workerSiteContact.js';
import { buildCivicOffers } from './society/civicDispatch.js';
import { sweepConstructionBoxes } from './society/constructionDelivery.js';

export { ensureFactionStats, samplePolylineAtProgress, advanceRailCorridorConstruction } from './society/societySiteJobs.js';
export { flushPendingSocietyMutations } from './society/societyMutations.js';
export { computeFactionCivilianGrowthRate } from './society/societyPopulation.js';

const _roleCountsScratch = new Map();

const _jobAssignScratch = new Map();

const _trainedWorkerScratch = new Map();

const _trainedPioneerScratch = new Map();

const _enlistedScratch = new Map();

const _promotedScratch = new Map();

const _factionMetaScratch = new Map();

const _stepJobsScratch = new Map();

const _emptyCountsFallback = Object.freeze({ total: 0, regular: 0, worker: 0, civilian: 0, militia: 0, tank: 0, artillery: 0 });
const _frameScratch = {};
const _unitScratch = {};

// 静态提升的零闭包社会辅助函数（固定单一函数对象引用，彻底消除 20Hz 闭包分配与 V8 多态去优化！）
function staticComputePerimeterWorkPoint(site, unitIndex, radius, pad, slotIndex = unitIndex) {
    const f = _frameScratch;
    return getPerimeterWorkPoint(site, f._footprints?.get(site?.id), f.sim.x[unitIndex], f.sim.y[unitIndex], slotIndex, radius, pad, f.raster);
}

function staticDistanceToSiteEdge(site, x, y) {
    const footprint = _frameScratch._footprints?.get(site.id);
    if (footprint) return siteFootprintDistance(footprint, x, y);
    const radius = site.isRailCorridor ? 0.14 : getSiteSolidWorldRadius(site.kind, site);
    return Math.max(0, computeWorldDistBetweenPlane(x, y, site.planeX, site.planeY) - radius);
}

function staticResolveWorkerTarget(targetId) {
    if (!targetId) return null;
    if (typeof targetId === 'string' && targetId.charCodeAt(0) === 114 && targetId.startsWith('rail:')) {
        return _frameScratch._railJobById.get(targetId) || null;
    }
    return _frameScratch.sitesById[targetId] || null;
}

function staticComputeWorkPointForTarget(target, unitIdx, workerWorldRad) {
    if (target?.isRailCorridor && target.corridor) {
        const rc = target.corridor;
        return railCivicWorkPoint(rc, unitIdx, workerWorldRad, _frameScratch.isCellPassable);
    }
    const pad = _frameScratch._footprints?.has(target?.id) ? Math.max(0, WORK_STANDOFF - workerWorldRad) : 0.08;
    return staticComputePerimeterWorkPoint(target, unitIdx, workerWorldRad, pad);
}

/**
 * 20 Hz 推进工人、普通群众与自治民兵的智能生态与社会动员转化。
 */
export function stepSocietyLifecycle(sim, state, dt, { deferStateWrites = false } = {}) {
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!raster) return;
    stepReceivingBays(sim, state, dt);
    if (sim.constructionBoxes.size) sweepConstructionBoxes(sim, state);
    for (const [i, arc] of sim.walkingTurns) {
        if (arc.done || arc.step < sim.stepCount - 1 || arc.uid !== sim.unitUid[i]) sim.walkingTurns.delete(i);
    }
    if (sim.workMaterialOrdersByUnit.size || sim.onSiteMaterialNeeds.size) {
        sweepAbandonedWorkMaterials(sim, state, (mutation) => queueOrApplyMutation(sim, state, mutation, deferStateWrites));
    }
    const RW = raster.width;
    const RH = raster.height;
    const terrainCost = raster.terrainCost;
    const isCellPassable = typeof sim._getPassableFn === 'function'
        ? sim._getPassableFn(raster)
        : (px, py) => {
            if (px <= 0.003 || px >= 0.997 || py <= 0.003 || py >= 0.997) return false;
            const gx = (px * RW) | 0;
            const gy = (py * RH) | 0;
            const idx = gy * RW + gx;
            return raster.regionGrid[idx] >= 0 && !raster.mountainMask?.[idx];
        };

    // 按 (worldSites.byId, structureRevision ?? revision, railCorridorVersion) 缓存站点与工地基础索引（纯掉血绝不抖动重建！）
    const sitesById = state?.worldSites?.byId || {};
    const wsRev = Number(state?.worldSites?.structureRevision ?? state?.worldSites?.revision) || 0;
    const railVer = Number(sim.railCorridorVersion) || 0;
    let siteCache = sim._societySiteCache;
    if (!siteCache || siteCache.ref !== sitesById || siteCache.wsRev !== wsRev || siteCache.railVer !== railVer) {
        pruneCropRows(sim, sitesById);
        const sitesByFaction = new Map();
        const baseJobsByFaction = new Map();
        const ruinedSites = [];
        const railJobById = new Map();
        const factionSiteStats = new Map();

        for (const id in sitesById) {
            if (!Object.hasOwn(sitesById, id)) continue;
            const s = sitesById[id];
            if (!s) continue;
            if (s.status === 'ruined') {
                ruinedSites.push(s);
                continue;
            }
            const fid = s.ownerFactionId;
            if (!fid) continue;
            let fSites = sitesByFaction.get(fid);
            if (!fSites) {
                fSites = [];
                sitesByFaction.set(fid, fSites);
            }
            fSites.push(s);

            let st = factionSiteStats.get(fid);
            if (!st) {
                st = {
                    operationalSites: [],
                    residentialBlocks: [],
                    cityCount: 0,
                    resLevels: 0,
                    farmlandCount: 0,
                    farms: [],
                    hasArmory: false,
                    hasMilFactory: false,
                };
                factionSiteStats.set(fid, st);
            }
            if (s.status !== 'constructing' && !s.decommission) {
                st.operationalSites.push(s);
                const k = s.kind;
                if (k === WORLD_SITE_KINDS.FARMLAND) {
                    st.farmlandCount += 1;
                    st.farms.push(s);
                } else if (k === WORLD_SITE_KINDS.FARMSTEAD) {
                    st.farms.push(s);
                } else if (k === WORLD_SITE_KINDS.BARRACKS || k === WORLD_SITE_KINDS.AMMO_DEPOT) {
                    st.hasArmory = true;
                } else if (k === WORLD_SITE_KINDS.MILITARY_FACTORY) {
                    st.hasMilFactory = true;
                } else if (k === WORLD_SITE_KINDS.CITY) {
                    st.cityCount += 1;
                } else if (k === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK) {
                    st.residentialBlocks.push(s);
                    st.resLevels += Math.max(1, Number(s.level) || 1);
                }
            }

            if (s.kind === WORLD_SITE_KINDS.FARMLAND) continue;
            const maxHp = Number(s.maxHp) || 260;
            const curHp = Number.isFinite(s.hp) ? s.hp : maxHp;
            if (s.decommission?.draining) continue;
            if (s.decommission || s.status === 'constructing' || curHp < maxHp - 2) {
                let fJobs = baseJobsByFaction.get(fid);
                if (!fJobs) {
                    fJobs = [];
                    baseJobsByFaction.set(fid, fJobs);
                }
                const isCriticalKind = s.kind === WORLD_SITE_KINDS.CITY
                    || s.kind === WORLD_SITE_KINDS.FORTIFICATION
                    || s.kind === WORLD_SITE_KINDS.BARRACKS
                    || s.kind === WORLD_SITE_KINDS.MILITARY_FACTORY;
                const buildAlmostDone = s.status === 'constructing' && (Number(s.buildProgress) || 0) >= 0.55;
                const basePriority = s.status === 'constructing'
                    ? (buildAlmostDone ? 2.45 : 2.0) + (isCriticalKind ? 0.35 : 0)
                    : (isCriticalKind ? 2.15 : 1.15);
                fJobs.push({
                    site: s,
                    mode: s.decommission ? 'demolish' : s.status === 'constructing' ? 'build' : 'repair',
                    priority: basePriority,
                    assigned: 0,
                });
            }
        }

        // 将正在施工中的城际铁路干线加入工人铺轨任务队列
        if (Array.isArray(sim.railCorridors)) {
            for (let ri = 0; ri < sim.railCorridors.length; ri += 1) {
                const rc = sim.railCorridors[ri];
                if (!rc || rc.status !== 'constructing' || !rc.factionId) continue;
                const railProxy = {
                    id: rc.id,
                    kind: 'rail_corridor',
                    planeX: rc.headX,
                    planeY: rc.headY,
                    ownerFactionId: rc.factionId,
                    status: 'constructing',
                    isRailCorridor: true,
                    corridor: rc,
                };
                railJobById.set(rc.id, railProxy);
                let fJobs = baseJobsByFaction.get(rc.factionId);
                if (!fJobs) {
                    fJobs = [];
                    baseJobsByFaction.set(rc.factionId, fJobs);
                }
                fJobs.push({
                    site: railProxy,
                    mode: 'build_rail',
                    priority: 2.32,
                    assigned: 0,
                });
            }
        }

        siteCache = {
            ref: sitesById,
            wsRev,
            railVer,
            sitesByFaction,
            baseJobsByFaction,
            ruinedSites,
            railJobById,
            factionSiteStats,
        };
        sim._societySiteCache = siteCache;
    }

    const { sitesByFaction, baseJobsByFaction, ruinedSites, railJobById, factionSiteStats } = siteCache;
    const footprints = sim._siteIndex?.footprintsById || null;
    const cellHead = sim.cellHead;
    const nextUnit = sim.nextUnit;
    const hashW = sim.hashW;
    const hashH = sim.hashH;

    // 复用每步动态工地列表（仅当存在无主废墟时在 baseJobs 基础上合并废墟修复任务，平时零拷贝直引 baseJobsByFaction！）
    let jobsByFaction = baseJobsByFaction;
    const refreshThreatAlerts = (sim.stepCount % 10) === 0 || !sim._threatenedSitesByFaction;
    if (refreshThreatAlerts) {
        if (!sim._threatenedSitesByFaction) sim._threatenedSitesByFaction = new Map();
        else sim._threatenedSitesByFaction.clear();
    }
    if (ruinedSites.length > 0) {
        _stepJobsScratch.clear();
        baseJobsByFaction.forEach((list, fid) => {
            _stepJobsScratch.set(fid, list.slice());
        });
        jobsByFaction = _stepJobsScratch;
        for (let r = 0; r < ruinedSites.length; r += 1) {
            const ruin = ruinedSites[r];
            for (let fi = 0; fi < sim.factionIds.length; fi += 1) {
                const fid = sim.factionIds[fi];
                const ownList = sitesByFaction.get(fid) || EMPTY_ARRAY;
                let nearOwn = ruin.ruinedByFactionId === fid || ruin.formerOwnerFactionId === fid;
                if (!nearOwn) {
                    const maxD2 = 0.22 * 0.22;
                    for (let oi = 0; oi < ownList.length; oi += 1) {
                        const dx = ownList[oi].planeX - ruin.planeX;
                        const dy = ownList[oi].planeY - ruin.planeY;
                        if (dx * dx + dy * dy <= maxD2) {
                            nearOwn = true;
                            break;
                        }
                    }
                }
                if (!nearOwn) continue;
                const warBits = sim.warMask ? sim.warMask[fi] : 0;
                if (warBits !== 0) {
                    const enemyRightOnRuin = findNearbyHostileArmedUnit(sim, ruin.planeX, ruin.planeY, warBits, 0.018, cellHead, nextUnit, hashW, hashH);
                    if (enemyRightOnRuin) {
                        const friendlyEscort = findNearbyHostileArmedUnit(sim, ruin.planeX, ruin.planeY, (1 << fi), 0.032, cellHead, nextUnit, hashW, hashH);
                        if (!friendlyEscort) continue;
                    }
                }
                let fJobs = jobsByFaction.get(fid);
                if (!fJobs) {
                    fJobs = [];
                    jobsByFaction.set(fid, fJobs);
                }
                fJobs.push({
                    site: ruin,
                    mode: 'capture_repair',
                    priority: ruin.ruinedByFactionId === fid ? 2.6 : 1.6,
                    assigned: 0,
                });
            }
        }
    }

    // 复用 factionMeta（受威胁站点仅 2 Hz 刷新，且零重复遍历站点）
    const sovField = state?.sovereigntyField || null;
    const sovGrid = sovField ? decodeOwnerGrid(sovField) : null;
    const sovW = sovField?.width || 0;
    const sovH = sovField?.height || 0;
    const factionMeta = _factionMetaScratch;
    factionMeta.clear();
    for (let fi = 0; fi < sim.factionIds.length; fi += 1) {
        const fid = sim.factionIds[fi];
        const st = factionSiteStats.get(fid);
        const operationalSites = st ? st.operationalSites : EMPTY_ARRAY;
        const warBits = sim.warMask ? sim.warMask[fi] : 0;
        const ownSovSlot = sovField ? getSlotForFaction(sovField, fid) : 0;
        let threatenedSites = refreshThreatAlerts ? EMPTY_ARRAY : (sim._threatenedSitesByFaction.get(fid) || EMPTY_ARRAY);
        if (refreshThreatAlerts) {
            if (warBits !== 0 && operationalSites.length > 0) {
                let thList = null;
                for (let k = 0; k < operationalSites.length; k += 1) {
                    const s = operationalSites[k];
                    if (s.kind === WORLD_SITE_KINDS.FARMLAND) continue;
                    const maxHp = Number(s.maxHp) || 260;
                    const isDamaged = Number.isFinite(s.hp) && s.hp < maxHp * 0.92;
                    const hostileNear = isDamaged
                        ? findNearbyHostileArmedUnit(sim, s.planeX, s.planeY, warBits, 0.065, cellHead, nextUnit, hashW, hashH)
                        : findNearbyHostileArmedUnit(sim, s.planeX, s.planeY, warBits, 0.048, cellHead, nextUnit, hashW, hashH);
                    if (hostileNear) {
                        if (!thList) thList = [];
                        thList.push({ site: s, enemyX: hostileNear[0], enemyY: hostileNear[1] });
                    }
                }
                threatenedSites = thList || EMPTY_ARRAY;
            }
            sim._threatenedSitesByFaction.set(fid, threatenedSites);
        }
        factionMeta.set(fid, {
            operationalSites,
            residentialBlocks: st ? st.residentialBlocks : EMPTY_ARRAY,
            cityCount: st ? st.cityCount : 0,
            resLevels: st ? st.resLevels : 0,
            threatenedSites,
            farmlandCount: st ? st.farmlandCount : 0,
            farms: st ? st.farms : EMPTY_ARRAY,
            hasArmory: st ? st.hasArmory : false,
            hasMilFactory: st ? st.hasMilFactory : false,
            atWar: warBits !== 0,
            warBits,
            ownSovSlot,
        });
    }

    // 复用计数 Map（零每步新建 6 个 Map）
    const roleCountsByFaction = _roleCountsScratch;
    roleCountsByFaction.forEach((bag) => {
        bag.reclaimingByRegion?.clear();
        if (bag.freeWorkers) bag.freeWorkers.length = 0;
        bag.reclaiming = 0; bag.trainingWorkers = 0; bag.enlisting = 0; bag.promoting = 0;
        bag.total = 0; bag.regular = 0; bag.pioneer = 0; bag.worker = 0; bag.civilian = 0; bag.militia = 0;
        bag.tank = 0; bag.artillery = 0; bag.aa = 0; bag.sam = 0; bag.mg = 0; bag.archer = 0; bag.chariot = 0; bag.rocket = 0; bag.vanguard = 0;
    });
    const jobAssignCount = _jobAssignScratch;
    jobAssignCount.clear();
    const useCompactAlive = sim.aliveListLen > 0 && sim.aliveIndices;
    const loopCount = useCompactAlive ? sim.aliveListLen : sim.capacity;
    for (let ai = 0; ai < loopCount; ai += 1) {
        const i = useCompactAlive ? sim.aliveIndices[ai] : ai;
        if (!sim.alive[i]) continue;
        if (sim.embarkedFerryId[i] >= 0 || sim.equipmentCrewByUnit.has(i) || sim.vehicleEvacuationMovement?.has(i)) continue;
        const fid = sim.factionIds[sim.factionIdx[i]];
        if (!fid) continue;
        let bag = roleCountsByFaction.get(fid);
        if (!bag) {
            bag = { total: 0, regular: 0, pioneer: 0, worker: 0, civilian: 0, militia: 0, tank: 0, artillery: 0, aa: 0, sam: 0, mg: 0, archer: 0, chariot: 0, rocket: 0, vanguard: 0 };
            roleCountsByFaction.set(fid, bag);
            bag.reclaiming = 0; bag.trainingWorkers = 0; bag.enlisting = 0; bag.promoting = 0;
        }
        const r = sim.role[i];
        bag.total += 1;
        if (r === BATTLEFIELD_ROLES.WORKER) {
            bag.worker += 1;
            if ((sim.taskState[i] === SOCIETY_TASK_STATES.IDLE || sim.taskState[i] === SOCIETY_TASK_STATES.SOCIAL_GATHER)
                && !sim.workMaterialOrdersByUnit.has(i) && !sim.cargoHandlingByUnit?.has(i)
                && !sim.passengerTransfersByUnit.has(i) && !hasMedicalMovementOverride(sim, i)) {
                (bag.freeWorkers ??= []).push(i);
            }
            const targetId = sim.taskTargetSiteId[i];
            if (targetId && sim.taskState[i] >= SOCIETY_TASK_STATES.WORKER_FETCH_MAT && sim.taskState[i] <= SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR) {
                jobAssignCount.set(targetId, (jobAssignCount.get(targetId) || 0) + 1);
            }
        } else if (r === BATTLEFIELD_ROLES.CIVILIAN) {
            bag.civilian += 1;
            if (sim.taskState[i] === SOCIETY_TASK_STATES.CIV_RECLAIM_FARM) {
                reserveReclamation(bag, sitesById[sim.taskTargetSiteId[i]]);
            }
            if (sim.taskState[i] === SOCIETY_TASK_STATES.CIV_TRAIN_WORKER) bag.trainingWorkers++;
            if (sim.taskState[i] === SOCIETY_TASK_STATES.CIV_ENLIST_MILITIA) bag.enlisting++;
        } else if (r === BATTLEFIELD_ROLES.MILITIA) {
            bag.militia += 1;
            if (sim.taskState[i] === SOCIETY_TASK_STATES.MILITIA_UPGRADE_REGULAR) bag.promoting++;
        } else if (r === BATTLEFIELD_ROLES.PIONEER) {
            bag.pioneer += 1;
        } else if ((r >= BATTLEFIELD_ROLES.RIFLEMAN && r <= BATTLEFIELD_ROLES.AA_VEHICLE) || (r >= BATTLEFIELD_ROLES.ARCHER && r <= BATTLEFIELD_ROLES.SAM_VEHICLE)) {
            bag.regular += 1;
            if (r === BATTLEFIELD_ROLES.TANK) bag.tank += 1;
            else if (r === BATTLEFIELD_ROLES.ARTILLERY) bag.artillery += 1;
            else if (r === BATTLEFIELD_ROLES.AA_VEHICLE) bag.aa += 1;
            else if (r === BATTLEFIELD_ROLES.SAM_VEHICLE) bag.sam += 1;
            else if (r === BATTLEFIELD_ROLES.MG_TROOPER) bag.mg += 1;
            else if (r === BATTLEFIELD_ROLES.ARCHER) bag.archer += 1;
            else if (r === BATTLEFIELD_ROLES.CHARIOT) bag.chariot += 1;
            else if (r === BATTLEFIELD_ROLES.ROCKET_TROOPER) bag.rocket += 1;
            else if (r === BATTLEFIELD_ROLES.VANGUARD) bag.vanguard += 1;
        }
    }

    const canCheckConversion = (sim.simTimeSec - (sim._lastSocietyConvertSec || 0)) >= 2.2;
    if (canCheckConversion) {
        sim._lastSocietyConvertSec = sim.simTimeSec;
    }

    const trainedWorkerThisTick = _trainedWorkerScratch;
    const trainedPioneerThisTick = _trainedPioneerScratch;
    const enlistedCountThisTick = _enlistedScratch;
    const promotedCountThisTick = _promotedScratch;
    trainedWorkerThisTick.clear();
    trainedPioneerThisTick.clear();
    enlistedCountThisTick.clear();
    promotedCountThisTick.clear();
    const unitRowLo = sim._unitRowMaskLo;
    const unitRowHi = sim._unitRowMaskHi;

    const useSocietyCompact = Number.isInteger(sim._societyCount) && sim._societyIndices && sim.aliveListLen === sim.activeCount;
    const socLoopCount = useSocietyCompact ? sim._societyCount : loopCount;
    const frame = _frameScratch;
    frame.sim = sim;
    frame.state = state;
    frame.dt = dt;
    frame.deferStateWrites = deferStateWrites;
    frame.sitesById = sitesById;
    frame._footprints = footprints;
    frame._railJobById = railJobById;
    frame.resolveWorkerTarget = staticResolveWorkerTarget;
    frame.computeWorkPointForTarget = staticComputeWorkPointForTarget;
    frame.computePerimeterWorkPoint = staticComputePerimeterWorkPoint;
    frame.distanceToSiteEdge = staticDistanceToSiteEdge;
    frame.isCellPassable = isCellPassable;
    frame.raster = raster;
    frame.terrainCost = terrainCost;
    frame.RW = RW;
    frame.RH = RH;
    frame.sovGrid = sovGrid;
    frame.sovW = sovW;
    frame.sovH = sovH;
    frame.cellHead = cellHead;
    frame.nextUnit = nextUnit;
    frame.hashW = hashW;
    frame.hashH = hashH;
    frame.unitRowLo = unitRowLo;
    frame.unitRowHi = unitRowHi;
    frame.canCheckConversion = canCheckConversion;
    frame.jobAssignCount = jobAssignCount;
    frame.trainedPioneerThisTick = trainedPioneerThisTick;
    frame.trainedWorkerThisTick = trainedWorkerThisTick;
    frame.enlistedCountThisTick = enlistedCountThisTick;
    frame.promotedCountThisTick = promotedCountThisTick;
    releaseIdleWorkStands(frame);
    frame.civicOffers = buildCivicOffers(frame, roleCountsByFaction, factionMeta, jobsByFaction);
    const unit = _unitScratch;
    for (let ai = 0; ai < socLoopCount; ai += 1) {
        const i = useSocietyCompact ? sim._societyIndices[ai] : (useCompactAlive ? sim.aliveIndices[ai] : ai);
        if (!sim.alive[i]) continue;
        if (sim.cargoHandlingByUnit?.has(i) || sim.passengerTransfersByUnit.has(i) || hasMedicalMovementOverride(sim, i)) continue;
        if (sim.embarkedFerryId[i] >= 0 || sim.equipmentCrewByUnit.has(i) || sim.vehicleEvacuationMovement?.has(i)) continue;
        const r = sim.role[i];
        if (r !== BATTLEFIELD_ROLES.WORKER && r !== BATTLEFIELD_ROLES.CIVILIAN && r !== BATTLEFIELD_ROLES.MILITIA) continue;

        const fIdx = sim.factionIdx[i];
        const fid = sim.factionIds[fIdx];
        if (!fid) continue;
        const faction = state.factions?.[fid];
        const factionMoney = Number(faction?.money) || 0;
        const fMeta = factionMeta.get(fid);
        const operationalSites = fMeta ? fMeta.operationalSites : EMPTY_ARRAY;
        const ownJobs = jobsByFaction.get(fid) || EMPTY_ARRAY;
        const counts = roleCountsByFaction.get(fid) || _emptyCountsFallback;
        const spec = getEraRoleSpec(r, sim.unitEra[i]);
        const ux = sim.x[i];
        const uy = sim.y[i];

        if (sim.fireRecoil[i] > 0) {
            sim.fireRecoil[i] = Math.max(0, sim.fireRecoil[i] - dt * 5.2);
        }

        unit.i = i;
        unit.fIdx = fIdx;
        unit.fid = fid;
        unit.faction = faction;
        unit.factionMoney = factionMoney;
        unit.fMeta = fMeta;
        unit.operationalSites = operationalSites;
        unit.ownJobs = ownJobs;
        unit.counts = counts;
        unit.spec = spec;
        unit.ux = ux;
        unit.uy = uy;
        if ((r === BATTLEFIELD_ROLES.WORKER || r === BATTLEFIELD_ROLES.CIVILIAN) && stepCivilianShelter(frame, unit)) continue;
        if ((r === BATTLEFIELD_ROLES.WORKER || r === BATTLEFIELD_ROLES.CIVILIAN) && stepCivilianRecoveryWork(frame, unit)) continue;
        switch (r) {
            case BATTLEFIELD_ROLES.WORKER:
                stepSocietyWorker(frame, unit);
                break;
            case BATTLEFIELD_ROLES.CIVILIAN:
                stepSocietyCivilian(frame, unit);
                break;
            case BATTLEFIELD_ROLES.MILITIA:
                stepSocietyMilitia(frame, unit);
                break;
        }
    }

    // 4. 人口自然增长（居民楼按栋直接提升群众自然增长率 + 扩容住房上限！）：
    //    - 基础主城速率：0.09 人/秒；每建 1 栋已完工「居民楼」额外 +0.16 * level 人/秒，且上限 +14 * level！
    if (!sim._civilianBirthAccumByFaction) {
        sim._civilianBirthAccumByFaction = {};
    }
    spawnFactionPopulation(sim, roleCountsByFaction, factionMeta, dt, state);
}
