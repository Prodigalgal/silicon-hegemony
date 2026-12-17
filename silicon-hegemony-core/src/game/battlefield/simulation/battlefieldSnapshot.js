import { captureFieldCoverAssignments } from '../../../ai/tactics/fieldCoverAi.js';
import { rebuildCargoHandlingIndex } from '../logistics/convoyCargoHandling.js';
import { rebuildPassengerTransferIndex } from '../logistics/passengerRampTransfer.js';
import { rebuildEquipmentCrewIndex } from './equipmentCrew.js';
import { getVehicleFuelCapacity } from '../logistics/unitFieldSupplies.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { getEraRoleSpec } from '../../eraCatalog.js';

const SNAPSHOT_VERSION = 1;
const FOOTPATH_BLOCK_SIZE = 1024;

// Persist simulation inputs and decisions. Spatial indexes and scratch buffers are rebuilt.
const UNIT_BUFFERS = [
    'alive', 'factionIdx', 'role', 'unitEra', 'unitEraLocked', 'corpsId', 'orderMode', 'encircled',
    'stridePhase', 'prevStridePhase',
    'x', 'y', 'prevX', 'prevY', 'vx', 'vy', 'yaw', 'prevYaw', 'turretYaw', 'prevTurretYaw',
    'aimElevation', 'prevAimElevation', 'groundTravel', 'prevGroundTravel', 'groundTurn', 'prevGroundTurn',
    'stridePhase', 'prevStridePhase', 'fireRecoil', 'attackAnimKind', 'attackAnimPhase',
    'traitFlags', 'killCount', 'veteranRank', 'unitUid', 'infectedCount', 'infectionBites',
    'lastZombieBiteSec', 'knockbackX', 'knockbackY', 'chargePhase', 'chargeTimer', 'chargeDirX',
    'chargeDirY', '_lockedSiteIdx', '_lockedHostileIdx', '_civReclaimCooldown', 'fleeTargetX',
    'fleeTargetY', 'hp', 'maxHp', 'ammo', 'maxAmmo', 'morale', 'homeX', 'homeY', 'goalX',
    'goalY', 'wanderTimer', 'formSlotX', 'formSlotY', 'attackCooldown', 'taskState',
    'carryKind', 'taskTimer', 'socialPeerSlot', 'socialPeerUid', '_zombieTargetIdx', '_militiaTargetIdx', '_militiaFallbackTimer',
    '_unitStallSec', '_unitProgX', '_unitProgY', 'suppression', 'fatigue', 'lastThreatX',
    'tension', 'actionRetry', 'lastRangedChance',
    'lastThreatY', 'lastThreatAge', 'coverX', 'coverY', 'coverBonus', 'intentKind', 'intentTimer',
    'squadRole', 'escortTankIdx', 'personalitySeed', 'captainWhistleAge', 'lastHitDirX',
    'lastHitDirY', 'lastHitSeverity', 'lastHitIsEnergy', 'embarkedFerryId', 'unitFuel',
    'burstShotsLeft', 'burstTimer',
    'stance', 'entrenchment', 'entrenchCover', 'entrenchBuilt',
];

const OPTIONAL_UNIT_BUFFERS = new Set([
    'stridePhase', 'prevStridePhase',
    'tension', 'actionRetry', 'lastRangedChance',
    'socialPeerSlot', 'socialPeerUid',
    'aimElevation', 'prevAimElevation', 'groundTravel', 'prevGroundTravel', 'groundTurn', 'prevGroundTurn',
    'burstShotsLeft', 'burstTimer',
    'stance', 'entrenchment', 'entrenchCover', 'entrenchBuilt',
]);
const UNIT_LISTS = ['unitName', 'homeSiteId', 'taskTargetSiteId'];
const SIMULATION_STATE = [
    'nextAutonomyGoalId',
    'simTimeSec', 'accumulatorSec', 'stepCount', 'summaryRevision', 'seeded', 'activeCount',
    '_nextUnitUid', '_rngCursor', '_freeSlotHint', 'factionIds', 'nextCorpsId', '_factionIntel',
    'convoys', 'nextConvoyId', 'supplyShares', 'settlementShipmentHistory', 'pioneerMissions', 'nextPioneerMissionId',
    'groundEquipmentOrders', 'nextGroundEquipmentOrderId', 'nextEquipmentCabinId',
    'pendingPioneerCompletions', 'pendingSocietyMutations', 'societyStats',
    'nextWorkMaterialOrderId', 'nextHarvestId',
    '_lastSocietyConvertSec', '_lastCivilianBirthSec', '_civilianBirthAccumByFaction',
    '_lastPaintAtSec', '_lastAutoGrowthSec', '_lastSupplyCheckSec', '_lastDoctrineTickSec',
    '_lastAiBubbleSecByFaction', '_lastDipEvalSecByFaction', '_zombieOutbreakActive',
    'footpathRevision', '_lastFootpathDecaySec', 'recentHeroPromotions', 'recentBattleCasualties',
    'pendingSupplyDrops', '_lastCampaignPlanSec', '_lastAutoLogisticsSec', '_autoLogisticsCursor',
    '_lastSettlementSupplyAtSec', '_settlementSupplyCursor',
    '_freightPlanningCursor',
    'railCorridors', 'railCorridorVersion', 'airSorties', 'nextAirSortieId', 'supplyCrates',
    'nextSupplyCrateId', 'paratrooperDrops', 'nextParatrooperDropId', 'recentCrateCaptures',
    '_lastMissileSiloScanSec', '_lastAiParatroopSecByFaction', '_lastAiMissileSecByFaction',
    '_lastAiNavalSecByFaction', '_lastAirSortieSpawnSec',
    'vehicleEvacuations', 'ragdollEvents', 'nextRagdollEventId',
    'medicalSmoke', 'nextMedicalSmokeId',
];
const SIMULATION_MAPS = [
    'autonomyGoals',
    'autonomyGoalReceipts',
    'unitSightMemory',
    'suspendedWorkerJobs', 'deferredWorkSites', 'civicDecisions', 'civicWorkStands',
    'corpsById', '_unitPatrolPath', '_societyPathByUnit', '_threatenedSitesByFaction',
    'workMaterialOrdersByUnit', 'harvestLoads', 'receivingBays', 'cropRows', 'walkingTurns', 'constructionBoxes',
    'residentialVisits', 'supplyTrips', 'supplyShareCooldowns',
    'cargoHandlersBySite',
    'equipmentCrews',
    'impactRecoveryByUnit',
    'medicalWoundsByUnit', 'medicalResponders', 'medicalHospitals', 'humanCostByFaction', 'civilianRefuges',
    'groundRepairByVehicle', 'repairTechnicians', 'repairWorkshopStaff',
    'onSiteMaterialNeeds',
    '_aaVehicleMgAt', '_campaignPlanByFaction', 'transportFleetByFaction',
    '_airbaseCooldownBySiteId', '_airbaseLaunchReadyAtBySiteId', '_aaSiteCooldownBySiteId',
    '_missileSiloCooldownBySiteId', '_siteTurretAimById',
];
const SIMULATION_SETS = ['_detonatedLandmineIds', '_usedUnitNames', '_pioneerUnitSet'];
const PROJECTILE_STATE = [
    'activeCount', 'impactActiveCount', 'activeSlotCount', 'activeMissileCount',
    '_spawnCursor', '_impactCursor', '_nextProjId', '_nextImpactId',
];
const OPTIONAL_IMPACT_BUFFERS = { impPitch: 0, impMaterial: 0, impNormalYaw: NaN, impProjId: 0 };
const OPTIONAL_PROJECTILE_BUFFERS = {
    ricochetCount: 0,
    maxRicochets: 0,
    ricochetIgnoreSlot: -1,
    ricochetIgnoreUid: 0,
    lastBounceX: NaN,
    lastBounceY: NaN,
    lastBounceZ: NaN,
    lastArmorOutcome: 0,
};

function packBuffer(buffer) {
    const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return btoa(binary);
}

function unpackBuffer(encoded, buffer, length = buffer.length) {
    const byteLength = length * buffer.BYTES_PER_ELEMENT;
    if (encoded instanceof Uint8Array) {
        if (encoded.byteLength !== byteLength) throw new Error('仿真显示快照的缓冲区长度无效。');
        new Uint8Array(buffer.buffer, buffer.byteOffset, byteLength).set(encoded);
        return;
    }
    if (typeof encoded !== 'string' || encoded.length !== Math.ceil(byteLength / 3) * 4) {
        throw new Error('战场快照的缓冲区长度无效。');
    }
    const binary = atob(encoded);
    if (binary.length !== byteLength) {
        throw new Error('战场快照的缓冲区数据无效。');
    }
    const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, byteLength);
    for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
}

function copyFields(source, keys) {
    return Object.fromEntries(keys.map((key) => [key, source[key]]));
}

function restoreFields(target, source, keys) {
    for (const key of keys) {
        if (Object.hasOwn(source, key)) target[key] = source[key];
    }
}

function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
}

function getPoolBuffers(pool) {
    return Object.keys(pool).filter((key) => ArrayBuffer.isView(pool[key]) && key !== '_stepSlotsScratch');
}

function getLastUsedSlot(identifiers) {
    let length = identifiers.length;
    while (length > 0 && identifiers[length - 1] === 0) length -= 1;
    return length;
}

function packFootpath(wear) {
    const blocks = {};
    for (let offset = 0; offset < wear.length; offset += FOOTPATH_BLOCK_SIZE) {
        const block = wear.subarray(offset, offset + FOOTPATH_BLOCK_SIZE);
        if (block.some((value) => value !== 0)) blocks[offset] = packBuffer(block);
    }
    return blocks;
}

function restoreFootpath(saved, wear) {
    if (typeof saved === 'string') {
        unpackBuffer(saved, wear);
        return;
    }
    for (const [key, encoded] of Object.entries(saved)) {
        const offset = Number(key);
        if (!Number.isInteger(offset) || offset < 0 || offset >= wear.length || offset % FOOTPATH_BLOCK_SIZE !== 0) {
            throw new Error('战场快照的道路磨损区块无效。');
        }
        unpackBuffer(encoded, wear.subarray(offset, offset + FOOTPATH_BLOCK_SIZE));
    }
}

function packProjectilePool(pool, encode = packBuffer) {
    const projectileLength = getLastUsedSlot(pool.projId);
    const impactLength = getLastUsedSlot(pool.impId);
    const buffers = Object.fromEntries(getPoolBuffers(pool).map((key) => {
        const length = key.startsWith('imp') ? impactLength : projectileLength;
        return [key, encode(pool[key].subarray(0, length))];
    }));
    const launches = [];
    const effects = [];
    for (let i = 0; i < projectileLength; i++) {
        if (pool.alive[i] && pool.launches[i]) launches.push([i, pool.launches[i]]);
    }
    for (let i = 0; i < impactLength; i++) {
        if (pool.impAlive[i] && pool.impactLaunches[i]) effects.push([i, pool.impactLaunches[i]]);
    }
    return { projectileLength, impactLength, buffers, state: copyFields(pool, PROJECTILE_STATE), launches, effects };
}

function checkedLength(length, capacity) {
    if (!Number.isInteger(length) || length < 0 || length > capacity) {
        throw new Error('战场快照的槽位数量无效。');
    }
    return length;
}

function restoreProjectilePool(pool, saved) {
    const projectileLength = checkedLength(saved.projectileLength, pool.maxProjectiles);
    const impactLength = checkedLength(saved.impactLength, pool.maxImpacts);
    for (const key of getPoolBuffers(pool)) {
        const isImpactBuffer = key.startsWith('imp');
        const length = isImpactBuffer ? impactLength : projectileLength;
        if (isImpactBuffer && Object.hasOwn(OPTIONAL_IMPACT_BUFFERS, key) && saved.buffers[key] === undefined) {
            pool[key].fill(OPTIONAL_IMPACT_BUFFERS[key]);
            continue;
        }
        if (!isImpactBuffer && Object.hasOwn(OPTIONAL_PROJECTILE_BUFFERS, key) && saved.buffers[key] === undefined) {
            pool[key].fill(OPTIONAL_PROJECTILE_BUFFERS[key]);
            continue;
        }
        unpackBuffer(saved.buffers[key], pool[key], length);
    }
    restoreFields(pool, saved.state, PROJECTILE_STATE);
    pool.launches.fill(null);
    pool.impactLaunches.fill(null);
    const events = new Map();
    for (const [i, event] of saved.launches ?? []) {
        if (pool.projId[i] !== event.shotId || !pool.alive[i]) continue;
        pool.launches[i] = event;
        events.set(event.shotId, event);
    }
    for (const [i, event] of saved.effects ?? []) {
        if (pool.impAlive[i]) pool.impactLaunches[i] = events.get(event.shotId) ?? event;
    }
}

export function captureBattlefieldSnapshot(sim, { includePrivateHistory = true } = {}) {
    return captureBattlefieldState(sim, { includePrivateHistory });
}

function detachedBytes(buffer) {
    // Transfer a copy, never detach the running simulation's backing buffer.
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice();
}

export function captureBattlefieldPresentation(sim, { includeFootpath = true } = {}) {
    const frame = captureBattlefieldState(sim, { encode: detachedBytes, includeFootpath });
    const transfers = [...Object.values(frame.units), frame.factionEras, ...Object.values(frame.projectiles.buffers)]
        .map(bytes => bytes.buffer);
    return { frame, transfers };
}

function captureBattlefieldState(sim, { includePrivateHistory = true, encode = packBuffer, includeFootpath = true } = {}) {
    const unitLength = getLastUsedSlot(sim.unitUid);
    const state = copyJson({
        ...copyFields(sim, SIMULATION_STATE),
        lists: Object.fromEntries(UNIT_LISTS.map((key) => [key, sim[key].slice(0, unitLength)])),
        maps: Object.fromEntries(SIMULATION_MAPS.filter(key => includePrivateHistory || key !== 'humanCostByFaction')
            .map(key => [key, [...sim[key]]])),
        sets: Object.fromEntries(SIMULATION_SETS.map((key) => [key, [...sim[key]]])),
    });
    // Older version-1 readers still require this list. Occupancy is carried separately.
    state.lists._fieldCoverSlots = new Array(unitLength).fill(null);
    return {
        version: SNAPSHOT_VERSION,
        capacity: sim.capacity,
        seed: sim.seed,
        unitLength,
        state,
        coverAssignments: captureFieldCoverAssignments(sim, unitLength),
        units: Object.fromEntries(UNIT_BUFFERS.map((key) => [key, encode(sim[key].subarray(0, unitLength))])),
        factionEras: encode(sim._factionEraByIdx),
        footpath: includeFootpath ? packFootpath(sim.footpathWear) : null,
        projectiles: packProjectilePool(sim.projectiles, encode),
    };
}

export function hydrateBattlefieldSnapshot(sim, snapshot) {
    if (snapshot.version !== SNAPSHOT_VERSION || snapshot.capacity !== sim.capacity) {
        throw new Error('当前游戏无法打开该版本的战场快照。');
    }
    const unitLength = checkedLength(snapshot.unitLength, sim.capacity);
    const saved = copyJson(snapshot.state);
    restoreFields(sim, saved, SIMULATION_STATE);
    sim.supplyShares = saved.supplyShares ?? [];
    sim._supplyStops.clear();
    for (const key of SIMULATION_MAPS) sim[key] = new Map(saved.maps[key]);
    for (const key of SIMULATION_SETS) sim[key] = new Set(saved.sets[key]);
    sim.factionIdxById = new Map(sim.factionIds.map((id, index) => [id, index]));
    for (const key of UNIT_LISTS) {
        const list = saved.lists[key];
        if (!Array.isArray(list) || list.length !== unitLength) {
            throw new Error('战场快照的单位记录无效。');
        }
        for (let i = 0; i < unitLength; i += 1) sim[key][i] = list[i];
    }
    for (const key of UNIT_BUFFERS) {
        if (key === 'unitFuel' && snapshot.units[key] == null) {
            for (let i = 0; i < unitLength; i += 1) sim.unitFuel[i] = getVehicleFuelCapacity(sim.role[i], sim.unitEra[i]);
        } else if (OPTIONAL_UNIT_BUFFERS.has(key) && snapshot.units[key] == null) {
            sim[key].fill(0);
        } else unpackBuffer(snapshot.units[key], sim[key], unitLength);
    }
    for (let i = 0; i < unitLength; i++) {
        if (!sim.alive[i] || sim.role[i] !== BATTLEFIELD_ROLES.CAPTAIN) continue;
        const rifleman = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, sim.unitEra[i]);
        const healthRatio = Math.min(1, sim.hp[i] / Math.max(1, sim.maxHp[i]));
        sim.role[i] = BATTLEFIELD_ROLES.RIFLEMAN;
        sim.hp[i] = rifleman.hp * healthRatio;
        sim.maxHp[i] = rifleman.hp;
        sim.ammo[i] = Math.min(sim.ammo[i], rifleman.maxAmmo);
        sim.maxAmmo[i] = rifleman.maxAmmo;
    }
    rebuildCargoHandlingIndex(sim);
    rebuildPassengerTransferIndex(sim);
    rebuildEquipmentCrewIndex(sim, saved.maps.tankCrews);
    unpackBuffer(snapshot.factionEras, sim._factionEraByIdx);
    if (snapshot.footpath != null) {
        sim.footpathWear.fill(0);
        restoreFootpath(snapshot.footpath, sim.footpathWear);
    }
    restoreProjectilePool(sim.projectiles, snapshot.projectiles);
}
