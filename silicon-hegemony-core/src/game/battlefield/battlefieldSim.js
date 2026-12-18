/**
 * @file battlefieldSim.js
 * @description 20 Hz 高频 SoA 自由个体物理、实体弹道交火与混编军团仿真内核：
 * - 零 Redux 污染：1400 个自由单位槽位 + 520 发在途实体弹药 + 96 个爆炸特效全部存放于扁平 TypedArray 中；
 * - 60x38 零分配空间哈希网格：支持 O(1) 近邻分离避让、防堆叠、远近索敌、直瞄碰撞与炮弹溅射；
 * - 完整混编战术状态机：松散巡逻 / 防线段镇守 / 区域巡逻 / 军团长举旗集结 -> 避山行军 -> 混编交火展开（坦克抗线、步兵两翼、火炮后排曲射）-> 弹尽/重损有序回撤；
 * - 真实实体弹药消耗与物理后勤补弹闭环：不再使用抽象补给线或合围断补，部队开火扣减随身弹药，依托己方城池/弹药库与卡车/火车/轮渡/空投箱真实补弹。
 */

import { BATTLEFIELD_STEP_DT, MAX_BATTLEFIELD_UNITS } from './battlefieldCatalog.js';
import { getPassableFn, HASH_CELLS, HASH_H, HASH_W, rebuildSpatialHash, refreshWarMask, syncSiteSpatialCache } from './simulation/battlefieldSpatialIndex.js';
import { ProjectilePool } from './projectilePool.js';
import { getBaseMapRaster, SOVEREIGNTY_H, SOVEREIGNTY_W } from '../sovereignty/sovereigntyRaster.js';
import { TacticalInfluenceField } from './influenceField.js';
import { emitUnitIntent } from '../../ai/tactics/unitMicroAi.js';
import {
    awardUnitKill,
    collectFactionCityAnchors,
    detachUnitFromCorps,
    hashUnitSeed,
    killUnit,
    moveUnitForSandbox,
    refreshAfterSandboxEdit,
    seedInitialArmies,
    setUnitFaction,
    spawnUnit,
} from './simulation/battlefieldUnitRoster.js';
import {
    dispatchParatrooperAirdrop,
    dispatchSandboxPioneerCity,
    dispatchSandboxSupplyConvoy,
    flushCompletedPioneerMissions,
    stepSandboxLogistics,
} from './sandboxLogistics.js';
import { flushPendingSocietyMutations, stepSocietyLifecycle } from './societyLifecycleSim.js';
import { updateUnitStridePhases } from './simulation/physicalMotion.js';
import { burnMovementFuel } from './logistics/unitFieldSupplies.js';
import { collectMobileSupplies, indexSupplyStops } from './logistics/mobileSupply.js';
import { stepUnitSupplySharing } from './logistics/unitSupplySharing.js';
import { stepAutonomyGoals } from './autonomy/autonomyGoals.js';
import { GROUND_EQUIPMENT_PROFILES, queueGroundEquipmentProduction, stepGroundEquipmentProduction } from './logistics/groundEquipmentProduction.js';
import { stepEquipmentCrews } from './simulation/equipmentCrew.js';
import { stepGroundCrewEvacuations } from './simulation/vehicleOccupantSurvival.js';
import { flushMedicalStateWrites, stepMedicalService } from './simulation/medicalService.js';
import { flushRepairStateWrites, stepRepairService } from './simulation/repairService.js';
import { syncStrategicEquipmentCrews } from './simulation/strategicEquipmentCrew.js';
import { sweepConvoyCargoHandling } from './logistics/convoyCargoHandling.js';
import { stepConstructionDispatch } from './logistics/constructionDispatch.js';
import { queueOrApplyMutation } from './society/societyMutations.js';
import { proposeGarrisonCover } from './simulation/garrisonConstruction.js';
import { isHoldingDefensiveLine } from './simulation/garrisonPosts.js';
import { getFactionEraIndex } from '../eraCatalog.js';
import { dispatchAirbaseDroneSortie, stepAirSortiesAndAntiAir } from './airSortieSim.js';
import { queueTransportVehicleBuild } from './transportFleet.js';
import { buildSummarySnapshot, findUnitIdxByUid, getUnitDetailSnapshot, pickUnitAtPlane } from './simulation/battlefieldInspection.js';
import { flushCivicRoadShuttleFuel } from './logistics/civicShuttleState.js';
import { recomputeAllCorpsCounts, recomputeCorpsCounts, stepCorpsState } from './simulation/battlefieldCorps.js';
import { refreshSupplyAndEncirclement, resolveSolidCollisions, stepFootpathWear } from './simulation/battlefieldTerrainMotion.js';
import {
    computeRegularUnitDesiredVelocity,
    integrateRegularUnitMotion,
    resolveTerrainCollisions,
    stepRegularUnits,
} from './simulation/battlefieldUnitMovement.js';
import { stepInfantryFieldWorks } from './simulation/infantryFieldWorks.js';
import {
    assignTerritoryPatrolTarget,
    findFriendlyCoverPoint,
    isNearCapitalHub,
    steerViaUnitPath,
    stepLoosePatrolVelocity,
    syncTerritoryPatrolPoints,
} from './simulation/battlefieldPatrolMovement.js';
import { scanRegularUnitHostiles, stepRegularUnitAttack, stepUnitBlackboardDecay } from './simulation/battlefieldTargeting.js';
import { biteZombieTarget, convertUnitToZombie, getZombieExposure, stepZombieUnits, triggerZombieOutbreak } from './simulation/battlefieldZombieCombat.js';
import { applyUnitKnockback, enterCavalryDisengage, resolveMeleeStrikeUnit, tryVeteranReequip } from './simulation/battlefieldMeleeCombat.js';
import { stepLandmineDetonations } from './simulation/battlefieldLandmines.js';
import {
    computeFormationSlot,
    disperseCorps,
    issueAssaultOrder,
    issueGarrisonLineOrder,
    issuePatrolAreaOrder,
    issueRetreatOrder,
} from './simulation/battlefieldOrders.js';

export class BattlefieldSimulation {
    constructor({ capacity = MAX_BATTLEFIELD_UNITS, seed = 1337 } = {}) {
        this.capacity = Math.max(64, Math.min(2400, capacity));
        this.seed = seed >>> 0;
        this.simTimeSec = 0.5;
        this.simTimeSec = 0;
        this.accumulatorSec = 0.5;
        this.accumulatorSec = 0;
        this.stepCount = 0;
        this.summaryRevision = 1;
        this.seeded = false;
        this.isRemoteReplica = false;

        const N = this.capacity;
        this.alive = new Uint8Array(N);
        this.factionIdx = new Uint8Array(N);
        this.role = new Uint8Array(N);
        this.unitEra = new Uint8Array(N);
        this.unitEra.fill(3);
        this.unitEraLocked = new Uint8Array(N);
        this._factionEraByIdx = new Uint8Array(32);
        this._factionEraByIdx.fill(3);
        this.corpsId = new Int16Array(N);
        this.corpsId.fill(-1);
        this.orderMode = new Uint8Array(N);
        this.encircled = new Uint8Array(N);

        this.x = new Float32Array(N);
        this.y = new Float32Array(N);
        this.prevX = new Float32Array(N);
        this.prevY = new Float32Array(N);
        this.vx = new Float32Array(N);
        this.vy = new Float32Array(N);
        this.yaw = new Float32Array(N);
        this.prevYaw = new Float32Array(N);
        this.turretYaw = new Float32Array(N);
        this.prevTurretYaw = new Float32Array(N);
        this.aimElevation = new Float32Array(N);
        this.prevAimElevation = new Float32Array(N);
        this.groundTravel = new Float32Array(N);
        this.prevGroundTravel = new Float32Array(N);
        this.groundTurn = new Float32Array(N);
        this.prevGroundTurn = new Float32Array(N);
        this.stridePhase = new Float32Array(N);
        this.prevStridePhase = new Float32Array(N);
        this.fireRecoil = new Float32Array(N);
        this.attackAnimKind = new Uint8Array(N);
        this.attackAnimPhase = new Float32Array(N);
        this.traitFlags = new Uint8Array(N);
        this.killCount = new Uint16Array(N);
        this.veteranRank = new Uint8Array(N);
        this.unitUid = new Uint32Array(N);
        this.unitName = new Array(N).fill('');
        this.infectedCount = new Uint16Array(N);
        this.infectionBites = new Uint8Array(N);
        this.lastZombieBiteSec = new Float32Array(N);
        this.knockbackX = new Float32Array(N);
        this.knockbackY = new Float32Array(N);
        // 骑兵向前破阵冲锋状态机（0=蓄势冲锋 CHARGE，1=撞击后顺势向前突进 BREAKTHROUGH）
        this.chargePhase = new Uint8Array(N);
        this.chargeTimer = new Float32Array(N);
        this.chargeDirX = new Float32Array(N);
        this.chargeDirY = new Float32Array(N);
        this._lockedSiteIdx = new Int16Array(N);
        this._lockedSiteIdx.fill(-1);
        this._lockedHostileIdx = new Int16Array(N);
        this._lockedHostileIdx.fill(-1);
        this._civReclaimCooldown = new Float32Array(N);
        this._nextUnitUid = 1;
        this._usedUnitNames = new Set();
        this.homeSiteId = new Array(N).fill(null);
        this.fleeTargetX = new Float32Array(N);
        this.fleeTargetY = new Float32Array(N);

        this.hp = new Float32Array(N);
        this.maxHp = new Float32Array(N);
        this.ammo = new Uint16Array(N);
        this.maxAmmo = new Uint16Array(N);
        this.morale = new Float32Array(N);

        this.homeX = new Float32Array(N);
        this.homeY = new Float32Array(N);
        this.goalX = new Float32Array(N);
        this.goalY = new Float32Array(N);
        this.wanderTimer = new Float32Array(N);
        this.formSlotX = new Float32Array(N);
        this.formSlotY = new Float32Array(N);
        this.attackCooldown = new Float32Array(N);
        // 现代自动步枪长点射状态机：剩余发数 + 到下一发的间隔（一轮点射跨多个仿真步）
        this.burstShotsLeft = new Uint8Array(N);
        this.burstTimer = new Float32Array(N);
        // 步兵作战姿态（站立/蹲/卧）与就地构筑的野战工事进度
        this.stance = new Uint8Array(N);
        this.entrenchment = new Float32Array(N);
        this.entrenchCover = new Float32Array(N);
        this.entrenchBuilt = new Uint8Array(N);
        // 工人 / 普通群众 / 自治民兵自主状态与可视化搬运货物槽位
        this.taskState = new Uint8Array(N);
        this.carryKind = new Uint8Array(N);
        this.taskTimer = new Float32Array(N);
        // Zero means unpaired. The UID disambiguates a recycled unit slot.
        this.socialPeerSlot = new Uint32Array(N);
        this.socialPeerUid = new Uint32Array(N);
        this.taskTargetSiteId = new Array(N).fill(null);

        // 零 GC 空间哈希链表 + 紧凑活跃单位索引表 + 战争状态位图 + 空间哈希建筑缓存（极致性能优化）
        this.hashW = HASH_W;
        this.hashH = HASH_H;
        this.cellHead = new Int16Array(HASH_CELLS);
        this.cellHead.fill(-1);
        this.nextUnit = new Int16Array(N);
        this.nextUnit.fill(-1);
        this.aliveIndices = new Int32Array(N);
        this.aliveListLen = 0;
        this.warMask = new Uint32Array(32);
        this._warMaskRelsRef = undefined;
        this._warMaskFCount = -1;
        this._pairKeyCache = new Array(32 * 32).fill(null);
        this._factionUnitCounts = new Uint16Array(32);
        this._freeSlotHint = 0;
        // 60 列空间哈希行占有位图（30bit×2=60bit/行，共 304 字节，跳过 >85% 空桶且 100% 保持严格扫描顺序）
        this._unitRowMaskLo = new Uint32Array(HASH_H);
        this._unitRowMaskHi = new Uint32Array(HASH_H);
        // 行级与格级势力位掩码（O(1) 跳过全友军行/格，消除和平及大军团内部无效邻格扫描！）
        this._rowFactionMask = new Uint32Array(HASH_H);
        this._cellFactionMask = new Uint32Array(HASH_CELLS);
        this._siteRowMaskLo = new Uint32Array(HASH_H);
        this._siteRowMaskHi = new Uint32Array(HASH_H);
        this._siteRowFactionMask = new Uint32Array(HASH_H);
        this._siteCellFactionMask = new Uint32Array(HASH_CELLS);
        // 专供丧尸狂潮的活体（非丧尸）独立空间哈希与紧凑列表 + 碰撞脏表（避免丧尸互相扫描 13×13 与无碰撞二次弛豫）
        this._livingCellHead = new Int16Array(HASH_CELLS);
        this._livingCellHead.fill(-1);
        this._livingNext = new Int16Array(N);
        this._livingNext.fill(-1);
        this._livingRowMaskLo = new Uint32Array(HASH_H);
        this._livingRowMaskHi = new Uint32Array(HASH_H);
        this._livingIndices = new Int16Array(N);
        this._livingCount = 0;
        this._zombieIndices = new Int16Array(N);
        this._zombieCount = 0;
        this._zombieTargetIdx = new Int16Array(N);
        this._zombieTargetIdx.fill(-1);
        this._militiaTargetIdx = new Int16Array(N);
        this._militiaTargetIdx.fill(-1);
        this._militiaFallbackTimer = new Float32Array(N);
        this._detonatedLandmineIds = new Set();
        this._coverBuilderCounts = new Map();
        this._societyIndices = new Int16Array(N);
        this._societyCount = 0;
        this._livingHashPopulated = false;
        this._collidedIndices = new Int16Array(N);
        this._collidedMark = new Uint8Array(N);
        // 零 GC 热路径复用输出缓冲与单次绑定可通行断言（彻底消除 _fixedStep 内每帧闭包与短生命周期数组分配）
        this._steerOut = [0, 0];
        this._coverOut = [0, 0];
        this._scanOut = {
            sepX: 0,
            sepY: 0,
            nearestHostile: -1,
            nearestHostileD2: 0,
            targetSiteX: 0,
            targetSiteY: 0,
            targetSiteIdx: -1,
            targetSiteEdgeDist: Infinity,
            hasTargetSite: false,
            assaultSiteIdx: -1,
            assaultSiteX: 0,
            assaultSiteY: 0,
            assaultSiteEdgeDist: Infinity,
            effRange: 0,
        };
        this._desVelOut = { vx: 0, vy: 0, holdToFire: false };
        this._passableRasterRef = null;
        this._passableFn = null;
        // 紧凑防空载具索引表（供 airSortieSim 直接读取，免除 1400 单位全扫）
        this._aaVehicleIndices = new Int16Array(N);
        this._aaVehicleCount = 0;
        // 单位直线视线畅通走廊缓存（目标未变且单位仍沿已验证直线前进时 O(1) 跳过 100~300 次栅格探测）
        this._losStartX = new Float32Array(N);
        this._losStartY = new Float32Array(N);
        this._losTargetX = new Float32Array(N);
        this._losTargetY = new Float32Array(N);
        this._losValid = new Uint8Array(N);
        this._patrolSiteStructSig = '';
        this._summaryCache = null;
        this._summaryCacheKey = '';

        const MAX_SITES_CACHE = 2048;
        this._siteCacheRev = -1;
        this._siteCacheRef = null;
        this._siteCount = 0;
        this._siteX = new Float32Array(MAX_SITES_CACHE);
        this._siteY = new Float32Array(MAX_SITES_CACHE);
        this._siteSolidR = new Float32Array(MAX_SITES_CACHE);
        this._siteFootprints = new Array(MAX_SITES_CACHE).fill(null);
        this._siteFieldCoverLayouts = new Array(MAX_SITES_CACHE).fill(null);
        this._siteIsFieldCover = new Uint8Array(MAX_SITES_CACHE);
        this._fieldCoverLayoutsById = new Map();
        this._fieldCoverCacheRevision = 0;
        this._fieldCoverSlots = new Array(N).fill(null);
        this._siteContact = { x: 0, y: 0, depth: 0 };
        this._siteOwnerFIdx = new Int16Array(MAX_SITES_CACHE);
        this._siteTargetable = new Uint8Array(MAX_SITES_CACHE);
        this._siteIsSupplyHub = new Uint8Array(MAX_SITES_CACHE);
        this._sitePriorityWeight = new Float32Array(MAX_SITES_CACHE);
        this._siteIds = new Array(MAX_SITES_CACHE);
        this._siteCellHead = new Int16Array(HASH_CELLS);
        this._siteCellHead.fill(-1);
        this._siteNext = new Int16Array(MAX_SITES_CACHE);
        this._siteNext.fill(-1);
        // 统一按 worldSites.revision 缓存的建筑分类索引（供 airSortieSim / sandboxLogistics / societyLifecycle / transportFleet 共享）
        this._siteIndex = {
            rev: -1,
            ref: null,
            aaSites: [],
            missileSilos: [],
            airbases: [],
            landmines: [],
            coverWorkByFaction: new Map(),
            byFaction: new Map(),
            eraByFaction: new Map(),
            footprintsById: new Map(),
            campaignMap: null,
        };

        // 实体弹道池与爆炸冲击波池（520 弹道 + 96 爆炸）
        this.projectiles = new ProjectilePool();

        // 连续自由坐标三栖物流车队、工兵建主城任务与延迟提交的社会生态变更
        this.convoys = [];
        this.vehicleEvacuations = [];
        // Derived each step from current vehicle hazards, including after restore.
        this.vehicleEvacuationMovement = new Set();
        this.ragdollEvents = [];
        this.nextRagdollEventId = 1;
        this.impactRecoveryByUnit = new Map();
        this.medicalWoundsByUnit = new Map();
        this.humanCostByFaction = new Map();
        this.civilianRefuges = new Map();
        this.medicalResponders = new Map();
        this.medicalHospitals = new Map();
        this.medicalSmoke = [];
        this.nextMedicalSmokeId = 1;
        this.groundRepairByVehicle = new Map();
        this.repairTechnicians = new Map();
        this.repairWorkshopStaff = new Map();
        this.settlementShipmentHistory = {};
        this.pioneerMissions = [];
        this.pendingPioneerCompletions = [];
        this.pendingSocietyMutations = [];
        this.workMaterialOrdersByUnit = new Map();
        this.supplyTrips = new Map();
        this._supplyStops = new Map();
        this.supplyShares = [];
        this.supplyShareCooldowns = new Map();
        this.harvestLoads = new Map();
        this.receivingBays = new Map();
        this.walkingTurns = new Map();
        this.constructionBoxes = new Map();
        this.cropRows = new Map();
        this.nextHarvestId = 1;
        this.residentialVisits = new Map();
        this.cargoHandlersBySite = new Map();
        this.cargoHandlingByUnit = new Map();
        this.passengerTransfersByUnit = new Map();
        this.groundEquipmentOrders = [];
        this.nextGroundEquipmentOrderId = 1;
        this.equipmentCrews = new Map();
        this.equipmentCrewByUnit = new Map();
        this.nextEquipmentCabinId = 3_000_000;
        this.unitFuel = new Float32Array(N);
        this.onSiteMaterialNeeds = new Map();
        this.nextWorkMaterialOrderId = 1;
        this.societyStats = {};
        this.nextConvoyId = 1;
        this.nextPioneerMissionId = 1;
        this._lastRenderAdvanceWallMs = 0.5;
        this._lastRenderAdvanceWallMs = 0;
        this._lastSocietyConvertSec = 0.5;
        this._lastSocietyConvertSec = 0;
        this._lastCivilianBirthSec = 0.5;
        this._lastCivilianBirthSec = 0;

        this.factionIds = [];
        this.factionIdxById = new Map();
        this.corpsById = new Map();
        this.autonomyGoals = new Map();
        this.autonomyGoalReceipts = new Map();
        this.nextAutonomyGoalId = 1;
        this.unitSightMemory = new Map();
        this.suspendedWorkerJobs = new Map();
        this.civicDecisions = new Map();
        this.civicWorkStands = new Map();
        this.deferredWorkSites = new Map();
        this._factionIntel = null;
        this.nextCorpsId = 1;
        this.activeCount = 0;
        this._rngCursor = 1;
        this._lastPaintAtSec = -1.5;
        this._lastAutoGrowthSec = 0.5;
        this._lastAutoGrowthSec = 0;
        this._lastSupplyCheckSec = -1.5;
        this._lastDoctrineTickSec = -1.5;
        this._pioneerUnitSet = new Set();
        // 领地全域巡逻航点缓存（仅在领土或建筑变更时刷新，零帧内 GC）+ 单兵避山巡逻路径 + 单兵防卡死脱困追踪
        this._patrolCacheRev = -1;
        this._patrolCacheSiteRev = -1;
        this._patrolPointsByFIdx = new Map();
        this._capitalAnchorsByFIdx = new Map();
        this._unitPatrolPath = new Map();
        this._unitStallSec = new Float32Array(N);
        this._unitProgX = new Float32Array(N);
        this._unitProgY = new Float32Array(N);
        this._stepAstarBudget = 16;
        this._stepPatrolAssignBudget = 28;
        this._stepReclaimBudget = 1;
        this._societySiteCache = null;
        this._societyPathByUnit = new Map();
        this._threatenedSitesByFaction = new Map();
        this._civilianBirthAccumByFaction = {};
        this._lastAiBubbleSecByFaction = {};
        this._lastDipEvalSecByFaction = {};
        this._zombieOutbreakActive = false;
        this._aaVehicleMgAt = new Map();
        this._railCorridorCitySig = '';
        this._lastMissileSiloScanSec = -1.5;

        // 零 GC 个体 Utility AI 简明黑板（压制恐惧、疲劳度、威胁记忆、掩体、微意图标、步坦协同、性格种子）
        this.suppression = new Float32Array(N);
        this.fatigue = new Float32Array(N);
        this.tension = new Float32Array(N);
        this.actionRetry = new Float32Array(N);
        this.lastRangedChance = new Float32Array(N);
        this.lastThreatX = new Float32Array(N);
        this.lastThreatY = new Float32Array(N);
        this.lastThreatAge = new Float32Array(N);
        this.lastThreatAge.fill(99);
        this.coverX = new Float32Array(N);
        this.coverY = new Float32Array(N);
        this.coverBonus = new Float32Array(N);
        this.intentKind = new Uint8Array(N);
        this.intentTimer = new Float32Array(N);
        this.squadRole = new Uint8Array(N);
        this.escortTankIdx = new Int16Array(N);
        this.escortTankIdx.fill(-1);
        this.personalitySeed = new Uint8Array(N);
        this.captainWhistleAge = new Float32Array(N);
        this.captainWhistleAge.fill(10);
        // 3A 受击/摧毁方向、口径烈度与能量属性零 GC 遥测（驱动定向击退、装甲跳弹火星、飞炮塔与高能电弧解体！）
        this.lastHitDirX = new Float32Array(N);
        this.lastHitDirY = new Float32Array(N);
        this.lastHitSeverity = new Float32Array(N);
        this.lastHitIsEnergy = new Uint8Array(N);
        // 登船渡海状态（-1=地面正常；>=0 为所乘轮渡 convoy.id，航渡中安全随船移动不与地面/水域冲突）
        this.embarkedFerryId = new Int32Array(N);
        this.embarkedFerryId.fill(-1);

        // WorldBox 级全图人流/车流自然踩踏土路密度场（240x150 Uint8，仅 36 KB）
        this.footpathW = SOVEREIGNTY_W;
        this.footpathH = SOVEREIGNTY_H;
        this.footpathWear = new Uint8Array(SOVEREIGNTY_W * SOVEREIGNTY_H);
        this.footpathRevision = 0;
        this._lastFootpathDecaySec = 0.5;
        this._lastFootpathDecaySec = 0;

        // L1/L2/L3 空间战术影响力场 + 战役规划黑板 + 史官/世界导演事件通道（全部在构造函数内预声明以保 V8 单态 Hidden Class）
        this.influenceField = new TacticalInfluenceField();
        this._lastInfluenceUpdateSec = -1.5;
        this._retreatGradOut = { x: 0, y: 0 };
        this.recentHeroPromotions = [];
        this.recentBattleCasualties = [];
        this.pendingSupplyDrops = [];
        this._lastCampaignPlanSec = -1.5;
        this._campaignPlanByFaction = new Map();

        // 三栖经济/建材/城际物流网络 + 像素沙盘铁路走廊缓存 + 机场起飞无人机编队与防空阵地冷却 + 实体车船机队库存
        this._lastAutoLogisticsSec = 0.5;
        this._lastAutoLogisticsSec = 0;
        this._autoLogisticsCursor = 0;
        this.transportFleetByFaction = new Map();
        this._lastStateRef = null;
        this.railCorridors = [];
        this.railCorridorVersion = 0;
        this._railCorridorSiteRev = -1;
        this._railCorridorCache = new Map();
        this.airSorties = [];
        this.nextAirSortieId = 1;
        this.supplyCrates = [];
        this.nextSupplyCrateId = 1;
        this.paratrooperDrops = [];
        this.nextParatrooperDropId = 1;
        this._airbaseCooldownBySiteId = new Map();
        this._airbaseLaunchReadyAtBySiteId = new Map();
        this._aaSiteCooldownBySiteId = new Map();
        this._missileSiloCooldownBySiteId = new Map();
        // 防空机枪塔 / 防空导弹阵地 / 战略导弹井实时炮塔水平转向与炮管俯仰角遥测（供 WebGL 60FPS 炮塔与炮管同步旋转抬仰！）
        this._siteTurretAimById = new Map();
        this._lastAiParatroopSecByFaction = {};
        this._lastAiMissileSecByFaction = {};
        this._lastAiNavalSecByFaction = {};
        this._lastAirSortieSpawnSec = 0.5;
        this._lastAirSortieSpawnSec = 0;
    }

    emitIntent(unitIdx, intentKind, durationSec = 1.65, force = false) {
        emitUnitIntent(this, unitIdx, intentKind, durationSec, force);
    }

    _nextRand() {
        this._rngCursor += 1;
        return hashUnitSeed(this.seed + this._rngCursor * 2654435761);
    }

    registerFaction(factionId) {
        if (!factionId) return -1;
        const existing = this.factionIdxById.get(factionId);
        if (existing !== undefined) return existing;
        // 保护 31-bit warMask 位图：超长对局若经历大量叛变导致阵营槽位逼近 31 上限，安全回收已覆灭且无兵无建筑的旧阵营槽位！
        if (this.factionIds.length >= 30) {
            const st = this._lastStateRef;
            const factions = st?.factions;
            const sitesById = st?.worldSites?.byId;
            for (let slot = 0; slot < this.factionIds.length && slot < 31; slot += 1) {
                const oldFid = this.factionIds[slot];
                if (!oldFid || (this._factionUnitCounts[slot] || 0) > 0) continue;
                const oldFac = factions?.[oldFid];
                if (oldFac && !oldFac.isDefeated) continue;
                let hasOwnedSite = false;
                if (sitesById) {
                    for (const sid in sitesById) {
                        if (Object.hasOwn(sitesById, sid) && sitesById[sid]?.ownerFactionId === oldFid) {
                            hasOwnedSite = true;
                            break;
                        }
                    }
                }
                if (hasOwnedSite) continue;
                this.factionIdxById.delete(oldFid);
                this.factionIds[slot] = factionId;
                this.factionIdxById.set(factionId, slot);
                for (let k = 0; k < 32; k += 1) {
                    this._pairKeyCache[(slot << 5) + k] = null;
                    this._pairKeyCache[(k << 5) + slot] = null;
                }
                this._warMaskFCount = -1;
                this._siteCacheRev = -1;
                return slot;
            }
        }
        const idx = this.factionIds.length;
        this.factionIds.push(factionId);
        this.factionIdxById.set(factionId, idx);
        return idx;
    }

    getFactionId(fIdx) {
        return this.factionIds[fIdx] || null;
    }

    countFactionUnits(factionId) {
        const fIdx = this.factionIdxById.get(factionId);
        if (fIdx === undefined) return 0;
        return this._factionUnitCounts[fIdx] || 0;
    }

    _allocSlot() {
        const cap = this.capacity;
        const alive = this.alive;
        let hint = this._freeSlotHint;
        if (hint < 0 || hint >= cap) hint = 0;
        for (let k = 0; k < cap; k += 1) {
            const i = hint + k < cap ? hint + k : hint + k - cap;
            if (!alive[i]) {
                this._freeSlotHint = i + 1 < cap ? i + 1 : 0;
                return i;
            }
        }
        return -1;
    }

    spawnUnit(options) {
        return spawnUnit(this, options);
    }

    awardUnitKill(killerIdx, _victimIdx) {
        return awardUnitKill(this, killerIdx, _victimIdx);
    }

    killUnit(idx, killerIdx, cause) {
        return killUnit(this, idx, killerIdx, cause);
    }

    setUnitFaction(idx, newFIdx) {
        return setUnitFaction(this, idx, newFIdx);
    }

    detachUnitFromCorps(idx) {
        return detachUnitFromCorps(this, idx);
    }

    moveUnitForSandbox(idx, x, y) {
        return moveUnitForSandbox(this, idx, x, y);
    }

    refreshAfterSandboxEdit(state) {
        return refreshAfterSandboxEdit(this, state);
    }

    _syncTerritoryPatrolPoints(state) {
        return syncTerritoryPatrolPoints(this, state);
    }

    _isNearCapitalHub(fIdx, px, py) {
        return isNearCapitalHub(this, fIdx, px, py);
    }

    _assignTerritoryPatrolTarget(state, unitIdx, fIdx, ux, uy) {
        return assignTerritoryPatrolTarget(this, state, unitIdx, fIdx, ux, uy);
    }

    _steerViaUnitPath(campaignMap, unitIdx, ux, uy, targetX, targetY, forceRecompute, raster) {
        return steerViaUnitPath(this, campaignMap, unitIdx, ux, uy, targetX, targetY, forceRecompute, raster);
    }

    _findFriendlyCoverPoint(unitIdx, myFIdx, ux, uy, threatX, threatY, hx, hy) {
        return findFriendlyCoverPoint(this, unitIdx, myFIdx, ux, uy, threatX, threatY, hx, hy);
    }

    seedInitialArmies(state) {
        return seedInitialArmies(this, state);
    }

    _collectFactionCityAnchors(state, factionId) {
        return collectFactionCityAnchors(this, state, factionId);
    }

    issueAssaultOrder(state, factionId, targetX, targetY, options) {
        return issueAssaultOrder(this, state, factionId, targetX, targetY, options);
    }

    issueGarrisonLineOrder(state, factionId, fromX, fromY, toX, toY, options) {
        return issueGarrisonLineOrder(this, state, factionId, fromX, fromY, toX, toY, options);
    }

    issuePatrolAreaOrder(state, factionId, centerX, centerY, options) {
        return issuePatrolAreaOrder(this, state, factionId, centerX, centerY, options);
    }

    issueRetreatOrder(state, factionId, corpsId) {
        return issueRetreatOrder(this, state, factionId, corpsId);
    }

    disperseCorps(corpsId) {
        return disperseCorps(this, corpsId);
    }

    dispatchSupplyConvoy(state, factionId, opts = {}) {
        return dispatchSandboxSupplyConvoy(this, state, factionId, opts);
    }

    dispatchPioneerCity(state, factionId, targetX, targetY, opts = {}) {
        return dispatchSandboxPioneerCity(this, state, factionId, targetX, targetY, opts);
    }

    _computeFormationSlot(role, indexInRole) {
        return computeFormationSlot(this, role, indexInRole);
    }

    _rebuildSpatialHash(buildLivingHash) {
        return rebuildSpatialHash(this, buildLivingHash);
    }

    _refreshWarMask(state) {
        return refreshWarMask(this, state);
    }

    applyUnitKnockback(unitIdx, dirX, dirY, impulse) {
        return applyUnitKnockback(this, unitIdx, dirX, dirY, impulse);
    }

    _enterCavalryDisengage(unitIdx, tgtX, tgtY, isCellPassable, opts) {
        return enterCavalryDisengage(this, unitIdx, tgtX, tgtY, isCellPassable, opts);
    }

    _convertUnitToZombie(targetIdx, infectorIdx) {
        return convertUnitToZombie(this, targetIdx, infectorIdx);
    }

    _getZombieExposure(unitIdx) {
        return getZombieExposure(this, unitIdx);
    }

    _biteZombieTarget(attackerIdx, targetIdx, spec) {
        return biteZombieTarget(this, attackerIdx, targetIdx, spec);
    }

    triggerZombieOutbreak(state, options) {
        return triggerZombieOutbreak(this, state, options);
    }

    _syncSiteSpatialCache(state) {
        return syncSiteSpatialCache(this, state);
    }

    advance(dtSec, state, opts = {}) {
        // Keep offline callers on the established step budget.
        return this._advanceFixed(dtSec, state, opts, 0.35, 5, Infinity);
    }

    _advanceFixed(dtSec, state, opts, maxInputSec, maxSubSteps, maxDebtSec) {
        if (this.isRemoteReplica || this.isLocalWorkerReplica || !state?.campaignMap) return 0;
        if (!this.seeded) {
            this.seedInitialArmies(state);
        }
        const input = Number(dtSec);
        const elapsed = Number.isFinite(input) ? Math.max(0, Math.min(maxInputSec, input)) : 0;
        this.accumulatorSec = Math.min(maxDebtSec, this.accumulatorSec + elapsed);
        let steps = 0;
        while (this.accumulatorSec + 1e-9 >= BATTLEFIELD_STEP_DT && steps < maxSubSteps) {
            this.accumulatorSec = Math.max(0, this.accumulatorSec - BATTLEFIELD_STEP_DT);
            this._fixedStep(BATTLEFIELD_STEP_DT, state, opts);
            steps += 1;
        }
        return steps;
    }

    /**
     * 专供 60 FPS WebGL 渲染主循环调用：彻底消除 1 Hz Redux 节拍导致的 1 FPS 抽帧卡顿！
     * 仅更新内部零 GC TypedArray（单位/弹道/车队），绝不原地修改冻结的 Redux state。
     */
    advanceRenderFrame(dtSec, state) {
        if (this.isRemoteReplica || state?.isPaused || state?.gameStatus === 'paused') return 0;
        this._lastRenderAdvanceWallMs = Date.now();
        // Same 20 Hz step, but do not make humans slow down when the GPU misses frames.
        // Keep catch-up bounded, even at 4x. Ordinary missed frames do not quantize the wall clock to 50 ms.
        return this._advanceFixed(dtSec, state, { deferStateWrites: true }, 2, 24, 2);
    }

    advanceDetachedFrame(dtSec, state, stepBudget = 24) {
        if (state?.isPaused || state?.gameStatus === 'paused' || state?.gameStatus === 'finished') return 0;
        return this._advanceFixed(dtSec, state, { deferStateWrites: true }, 2, Math.max(0, Math.min(24, stepBudget)), 2);
    }

    isDrivenByRenderLoop(nowWallMs = Date.now()) {
        return this._lastRenderAdvanceWallMs > 0 && (nowWallMs - this._lastRenderAdvanceWallMs) < 1500;
    }

    flushDeferredStateWrites(state) {
        const cities = flushCompletedPioneerMissions(this, state);
        const society = flushPendingSocietyMutations(this, state);
        flushCivicRoadShuttleFuel(this, state);
        flushMedicalStateWrites(this, state);
        flushRepairStateWrites(this, state);
        return cities + society;
    }

    _syncFactionEras(state) {
        const factions = state?.factions;
        if (!factions) return;
        for (let f = 0; f < this.factionIds.length; f += 1) {
            const fid = this.factionIds[f];
            if (!fid || !factions[fid]) continue;
            this._factionEraByIdx[f] = getFactionEraIndex(factions[fid], 3);
        }
    }

    _resolveMeleeStrikeUnit(attackerIdx, targetIdx, attackerSpec, options) {
        return resolveMeleeStrikeUnit(this, attackerIdx, targetIdx, attackerSpec, options);
    }

    _tryVeteranReequip(unitIdx, myFIdx, ux, uy, state) {
        return tryVeteranReequip(this, unitIdx, myFIdx, ux, uy, state);
    }

    _getPassableFn(raster) {
        return getPassableFn(this, raster);
    }

    _stepUnitBlackboardDecay(dt) {
        return stepUnitBlackboardDecay(this, dt);
    }

    _stepZombieUnits(dt, state, raster) {
        return stepZombieUnits(this, dt, state, raster);
    }

    _scanRegularUnitHostiles(i, rCode, uEra, spec, myFIdx, myWarMask, ux, uy, hx, hy, dt, out) {
        return scanRegularUnitHostiles(this, i, rCode, uEra, spec, myFIdx, myWarMask, ux, uy, hx, hy, dt, out);
    }

    _stepRegularUnitAttack(i, rCode, uEra, spec, myFIdx, ux, uy, dt, mode, state, deferStateWrites, scan, isIndependentTurretVehicle) {
        return stepRegularUnitAttack(this, i, rCode, uEra, spec, myFIdx, ux, uy, dt, mode, state, deferStateWrites, scan, isIndependentTurretVehicle);
    }

    _computeRegularUnitDesiredVelocity(i, rCode, spec, myFIdx, myWarMask, mode, ux, uy, hx, hy, dt, state, raster, scan, meleeInContact, isCellPassable, out, deferStateWrites = false) {
        return computeRegularUnitDesiredVelocity(this, i, rCode, spec, myFIdx, myWarMask, mode, ux, uy, hx, hy, dt, state, raster, scan, meleeInContact, isCellPassable, out, deferStateWrites);
    }

    _stepLoosePatrolVelocity(i, rCode, spec, myFIdx, myWarMask, mode, ux, uy, hx, hy, dt, state, raster, hasHostileInRange, isCellPassable, out) {
        return stepLoosePatrolVelocity(this, i, rCode, spec, myFIdx, myWarMask, mode, ux, uy, hx, hy, dt, state, raster, hasHostileInRange, isCellPassable, out);
    }

    _integrateRegularUnitMotion(i, spec, mode, ux, uy, dt, raster, isCellPassable, desVx, desVy, sepX, sepY, holdToFire, hasHostileInRange, isIndependentTurretVehicle) {
        return integrateRegularUnitMotion(this, i, spec, mode, ux, uy, dt, raster, isCellPassable, desVx, desVy, sepX, sepY, holdToFire, hasHostileInRange, isIndependentTurretVehicle);
    }

    _stepRegularUnits(dt, state, raster, deferStateWrites) {
        return stepRegularUnits(this, dt, state, raster, deferStateWrites);
    }

    _stepFootpathWear(raster) {
        return stepFootpathWear(this, raster);
    }

    _fixedStep(dt, state, { deferStateWrites = false } = {}) {
        this._lastStateRef = state;
        this.simTimeSec += dt;
        this.stepCount += 1;
        this._stepAstarBudget = 12;
        this._stepPatrolAssignBudget = 28;
        this._stepReclaimBudget = 1;
        this._coverBuilderCounts.clear();
        const campaignMap = state.campaignMap;
        const raster = getBaseMapRaster(campaignMap);
        if (!raster) return;

        // 双缓冲快照上一物理步状态（原生单次 memcpy，<0.005 ms），供 60 FPS 精确无抖动插值
        this.prevX.set(this.x);
        this.prevY.set(this.y);
        this.prevYaw.set(this.yaw);
        this.prevTurretYaw.set(this.turretYaw);
        this.prevAimElevation.set(this.aimElevation);
        this.prevGroundTravel.set(this.groundTravel);
        this.prevGroundTurn.set(this.groundTurn);
        this.prevStridePhase.set(this.stridePhase);

        this._syncFactionEras(state);
        this._rebuildSpatialHash();
        this._syncSiteSpatialCache(state);
        this._refreshWarMask(state);
        this._syncTerritoryPatrolPoints(state);
        stepAutonomyGoals(this, state, dt, deferStateWrites);
        if (this.simTimeSec - this._lastInfluenceUpdateSec >= 0.5 || this._lastInfluenceUpdateSec < 0) {
            this._lastInfluenceUpdateSec = this.simTimeSec;
            this.influenceField.update(this, state);
        }

        // 标记正在执行拓城任务的工兵（避免松散巡逻覆盖工兵导航）
        this._pioneerUnitSet.clear();
        for (let p = 0; p < this.pioneerMissions.length; p += 1) {
            this._pioneerUnitSet.add(this.pioneerMissions[p].unitIdx);
        }

        // 上一步的接敌结果参与军团决策，再清空本步标记。
        this.corpsById.forEach((corps) => {
            this._stepCorpsState(corps, dt, state);
            corps.inCombat = false;
            if (state.pixelSandboxEnabled && isHoldingDefensiveLine(corps) && this.corpsById.has(corps.id)) {
                const build = proposeGarrisonCover(this, state, corps);
                if (build) queueOrApplyMutation(this, state, build, deferStateWrites);
            }
        });

        // 0. 零 GC 黑板全局衰减
        this._stepUnitBlackboardDecay(dt);
        syncStrategicEquipmentCrews(this, state);
        stepEquipmentCrews(this, state, dt);
        stepGroundCrewEvacuations(this, state);
        stepGroundEquipmentProduction(this, state, dt);

        // 1~3. 分拆执行丧尸专属 AI 与常规战斗单位 AI（各方法 <300 行，100% V8 TurboFan 编译！）
        if (this._zombieCount > 0) {
            this._stepZombieUnits(dt, state, raster);
        }
        indexSupplyStops(this);
        this._stepRegularUnits(dt, state, raster, deferStateWrites);
        // 3b. 步兵就地开挖战壕/堆砌沙包，随时间提供掩体加成并留下可见野战工事
        stepInfantryFieldWorks(this, state, dt, deferStateWrites);

        // 4. 推进工人/普通群众/自治民兵社会生态与动员转化
        sweepConvoyCargoHandling(this, state);
        stepConstructionDispatch(this, state);
        stepSocietyLifecycle(this, state, dt, { deferStateWrites });
        stepMedicalService(this, state, dt, deferStateWrites);
        stepRepairService(this, state, dt, deferStateWrites);

        // 5. 推进实体弹道碰撞、防空追踪导引与火炮爆炸溅射（支持炮火损毁敌方建筑触发工人抢修）
        this.projectiles.step(dt, this, state, { deferStateWrites });

        // 6. 推进自由坐标三栖物流、工兵建主城与主城出兵
        stepSandboxLogistics(this, state, dt, { deferStateWrites });

        // 6b. 推进空军基地跑道起飞攻击无人机编队 + 防空阵地/防空车导弹、高炮弹幕与硅基定向能拦截
        stepAirSortiesAndAntiAir(this, state, dt, { deferStateWrites });

        // 6c. 推进已完工地雷阵触发与范围引爆（友军安全通行，敌方地面单位/车队踩踏引爆）
        stepLandmineDetonations(this, state, deferStateWrites);

        // 7. 全角色质量加权刚性碰撞体积解算（单位↔单位 + 单位↔建筑主体 + 单位↔山脉海岸，彻底杜绝穿模卡山）
        this._resolveSolidCollisions(state, raster);
        burnMovementFuel(this);
        updateUnitStridePhases(this);

        // 7b. WorldBox 级自然踩踏乡间土路密度累积
        if ((this.stepCount & 3) === 0) {
            this._stepFootpathWear(raster);
        }

        collectMobileSupplies(this, state);
        // 8. 每 1.0s 刷新一次邻近设施自动补弹与休整
        if (this.simTimeSec - this._lastSupplyCheckSec >= 1.0) {
            this._lastSupplyCheckSec = this.simTimeSec;
            this._refreshSupplyAndEncirclement(state, deferStateWrites);
        }
        stepUnitSupplySharing(this, state);

        // 9. 每 10 步单遍 O(N) 刷新全军团摘要与交火态
        if (this.stepCount % 10 === 0) {
            this._recomputeAllCorpsCounts();
            this.summaryRevision += 1;
        }
    }

    _resolveTerrainCollisions(state, raster) {
        return resolveTerrainCollisions(this, state, raster);
    }

    _resolveSolidCollisions(state, preResolvedRaster) {
        return resolveSolidCollisions(this, state, preResolvedRaster);
    }

    _refreshSupplyAndEncirclement(state, deferStateWrites = false) {
        return refreshSupplyAndEncirclement(this, state, deferStateWrites);
    }

    _stepCorpsState(corps, dt, state) {
        return stepCorpsState(this, corps, dt, state);
    }

    _recomputeAllCorpsCounts() {
        return recomputeAllCorpsCounts(this);
    }

    _recomputeCorpsCounts(corps) {
        return recomputeCorpsCounts(this, corps);
    }

    dispatchAirbaseDroneSortie(state, factionId, opts = {}) {
        return dispatchAirbaseDroneSortie(this, state, factionId, opts);
    }

    dispatchParatrooperAirdrop(state, factionId, opts = {}) {
        this._lastStateRef = state;
        return dispatchParatrooperAirdrop(this, state, factionId, opts);
    }

    buildTransportVehicle(state, factionId, mode, opts = {}) {
        this._lastStateRef = state;
        if (Object.hasOwn(GROUND_EQUIPMENT_PROFILES, mode)) {
            return queueGroundEquipmentProduction(this, state, factionId, mode, opts.count, opts.siteId, opts.goalId);
        }
        return queueTransportVehicleBuild(this, state, factionId, mode, opts);
    }

    buildSummarySnapshot() {
        return buildSummarySnapshot(this);
    }

    findUnitIdxByUid(uid) {
        return findUnitIdxByUid(this, uid);
    }

    pickUnitAtPlane(px, py, maxDist) {
        return pickUnitAtPlane(this, px, py, maxDist);
    }

    getUnitDetailSnapshot(unitIdx, state) {
        return getUnitDetailSnapshot(this, unitIdx, state);
    }
}
