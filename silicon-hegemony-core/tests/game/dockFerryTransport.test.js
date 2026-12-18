import test from 'node:test';
import { RESOURCE_TYPES as SKU, divideAmmunitionBudget } from '../../src/game/economyResourceCatalog.js';
import { resolveEraIndex } from '../../src/game/eras/eraIndex.js';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getSurfaceConvoyBodyScale } from '../../src/game/battlefield/battlefieldVehicleBounds.js';
import { stepAutonomousSettlementSupply } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { describeEquipmentCrew } from '../../src/game/battlefield/simulation/equipmentCrew.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { createSettlement, indexSettlements } from '../../src/game/totalWarSandboxSchema.js';
import {
    SANDTABLE_WORLD_H,
    SANDTABLE_WORLD_W,
    WORLD_SITE_KINDS,
} from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { getSiteFootprint, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import {
    SOVEREIGNTY_NEUTRAL_SLOT,
    SOVEREIGNTY_SEA_SLOT,
    getBaseMapRaster,
} from '../../src/game/sovereignty/sovereigntyRaster.js';
import {
    commitOwnerGridEdits,
    decodeOwnerGrid,
    getSlotForFaction,
} from '../../src/game/sovereignty/sovereigntyField.js';
import {
    computeWaterfrontFacingYaw,
    findContinuousLandPath,
    findContinuousSeaPath,
    findNearestLandingShorePoint,
    isSeaPlanePoint,
    isPassablePlanePoint,
} from '../../src/game/battlefield/continuousPathfinding.js';
import {
    applyConvoyCombatDamage,
    dispatchSandboxPioneerCity,
    dispatchSandboxSupplyConvoy,
    getFactionVehicleAvailability,
    findDockToIslandSeaRoute,
    launchTroopFerry,
    queueTransportVehicleBuild,
} from '../../src/game/battlefield/sandboxLogistics.js';
import {
    assessFactionStrategicSituation,
    findCoastalOwnedBuildSpot,
} from '../../src/game/battlefield/sandboxStrategicAi.js';

test('渡船跳板中途读档，乘员从原位置继续登船和离船', () => {
    const { state, sim } = createTwoIslandSandbox('FERRY-PASSENGER-SNAPSHOT');
    const dock = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1', kind: WORLD_SITE_KINDS.NAVAL_BASE, planeX: 0.415, planeY: 0.50, immediateOperational: true,
    });
    assert.ok(dock.ok);
    assert.ok(queueTransportVehicleBuild(sim, state, 'faction_1', 'sea', {
        count: 1, immediate: true, chargeCost: false,
    }).ok);
    const route = findDockToIslandSeaRoute(state, 'faction_1', 0.410, 0.50, 0.650, 0.50);
    assert.ok(route.ok);
    const unit = sim.spawnUnit({ role: BATTLEFIELD_ROLES.PIONEER, factionId: 'faction_1', x: 0.410, y: 0.50, eraIndex: 0 });
    const launch = launchTroopFerry(sim, state, {
        factionId: 'faction_1', originDock: dock.site, unitIndices: [unit],
        seaWaypoints: route.seaWaypoints, landingShorePt: route.landingShorePt,
    });
    assert.ok(launch.ok);
    for (let frame = 0; frame < 1200 && sim.passengerTransfersByUnit.get(unit)?.phase !== 'cross'; frame += 1) {
        sim._fixedStep(0.05, state);
    }
    assert.equal(sim.passengerTransfersByUnit.get(unit)?.phase, 'cross');
    assert.equal(sim.embarkedFerryId[unit], -1);
    for (let step = 0; step < 4; step += 1) sim._fixedStep(0.05, state);

    const restored = new BattlefieldSimulation({ capacity: sim.capacity, seed: sim.seed });
    hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
    const ferry = restored.convoys.find((convoy) => convoy.id === launch.ferry.id);
    assert.equal(restored.x[unit], sim.x[unit]);
    assert.equal(restored.y[unit], sim.y[unit]);
    assert.equal(restored.passengerTransfersByUnit.get(unit)?.ramp, ferry.passengerTransfer.ramp);
    let sawOnboard = false;
    let sawWalkAshore = false;
    for (let frame = 0; frame < 2600 && ferry.status !== 'returning'; frame += 1) {
        restored._fixedStep(0.05, state);
        sawOnboard ||= ferry.status === 'enroute' && restored.embarkedFerryId[unit] === ferry.id;
        sawWalkAshore ||= ferry.status === 'disembarking' && restored.passengerTransfersByUnit.get(unit)?.phase === 'cross'
            && restored.embarkedFerryId[unit] === -1;
    }
    assert.ok(sawOnboard && sawWalkAshore);
    assert.equal(ferry.status, 'returning');
    assert.equal(restored.passengerTransfersByUnit.has(unit), false);
    assert.ok(restored.x[unit] > 0.5 && isPassablePlanePoint(state.campaignMap, restored.x[unit], restored.y[unit]));
});

/**
 * 构建一个 100% 确定性的「东西双岛 + 中央蓝海海峡」像素沙盒测试地图：
 * - 西岛：[0.10 .. 0.42] × [0.22 .. 0.78]（faction_1 首都位于 (0.28, 0.50)，东海岸在 x ≈ 0.42）
 * - 中央海峡：[0.42 .. 0.58] × [0.00 .. 1.00]（彻底隔离两岛，陆路 A* 绝不可达！）
 * - 东岛：[0.58 .. 0.90] × [0.22 .. 0.78]（无主荒野 + 东岛西海岸在 x ≈ 0.58）
 */
function createTwoIslandSandbox(seed = 'TWO-ISLAND-FERRY-01', startingEra = ERA_IDS.PRIMITIVE, sameOwner = false) {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { name: '海疆部族', isHuman: true },
            { name: '远岛部族', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: seed,
            archetype: 'archipelago',
            regionCount: 36,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra,
        },
    );
    // 将 campaignMap 精确设置为东西双岛 + 中央蓝海海峡，让底层地理栅格、陆路/海路 A* 与主权系统全部自然构建！
    const westPoly = [[0.10, 0.22], [0.42, 0.22], [0.42, 0.78], [0.10, 0.78]];
    const eastPoly = [[0.58, 0.22], [0.90, 0.22], [0.90, 0.78], [0.58, 0.78]];
    raw.campaignMap = {
        ...raw.campaignMap,
        tilesById: null,
        tileIds: [],
        regionIds: ['r_west', 'r_east'],
        regionsById: {
            r_west: {
                id: 'r_west',
                name: '西岛平原',
                terrain: 'PLAINS',
                planeX: 0.26,
                planeY: 0.50,
                polygon: westPoly,
                neighbors: [],
                seaNeighbors: ['r_east'],
            },
            r_east: {
                id: 'r_east',
                name: '东岛平原',
                terrain: 'PLAINS',
                planeX: 0.74,
                planeY: 0.50,
                polygon: eastPoly,
                neighbors: [],
                seaNeighbors: ['r_west'],
            },
        },
        territoriesById: undefined,
    };
    raw.territories = {
        r_west: {
            id: 'r_west',
            name: '西岛平原',
            owner: 'faction_1',
            terrain: 'PLAINS',
            neighbors: [],
            seaNeighbors: ['r_east'],
            economy: 120,
            population: 120000,
            resources: { food: 100, minerals: 100, fuel: 100, rareEarths: 50 },
        },
        r_east: {
            id: 'r_east',
            name: '东岛平原',
            owner: sameOwner ? 'faction_1' : 'faction_2',
            terrain: 'PLAINS',
            neighbors: [],
            seaNeighbors: ['r_west'],
            economy: 120,
            population: 120000,
            resources: { food: 100, minerals: 100, fuel: 100, rareEarths: 50 },
        },
    };

    const state = engine.initializeState(raw);
    state.totalWarSandbox.settlements = indexSettlements(['r_west', 'r_east'].map((territoryId, index) => createSettlement({
        id: `settlement:${territoryId}`, factionId: sameOwner ? 'faction_1' : `faction_${index + 1}`, territoryId,
        storage: { food: 120, wood: 60, metal: 30, stone: 30, ...divideAmmunitionBudget(60, resolveEraIndex(startingEra)), industrial_materials: 80 },
    })));
    const raster = getBaseMapRaster(state.campaignMap);
    // 清掉随机山脉脊线，确保两岛平原完全开阔、海峡完全纯净
    if (raster.mountainMask) raster.mountainMask.fill(0);
    raster.mountainDist?.fill(255);
    const RW = raster.width;
    const RH = raster.height;
    const field = state.sovereigntyField;
    const ownerGrid = decodeOwnerGrid(field);
    const slotF1 = getSlotForFaction(field, 'faction_1');
    const slotF2 = getSlotForFaction(field, 'faction_2');
    const dirtyChunks = new Set();
    for (let gy = 0; gy < RH; gy += 1) {
        for (let gx = 0; gx < RW; gx += 1) {
            const px = (gx + 0.5) / RW;
            const idx = gy * RW + gx;
            if (raster.regionGrid[idx] === 0) {
                ownerGrid[idx] = slotF1;
            } else if (raster.regionGrid[idx] === 1) {
                ownerGrid[idx] = sameOwner ? slotF1 : (px >= 0.72 ? slotF2 : SOVEREIGNTY_NEUTRAL_SLOT);
            } else {
                ownerGrid[idx] = SOVEREIGNTY_SEA_SLOT;
            }
        }
    }
    for (let c = 0; c < 150; c += 1) dirtyChunks.add(c);
    commitOwnerGridEdits(state, ownerGrid, dirtyChunks);

    // 清理旧建筑并在西岛 (0.28, 0.50) 建立 faction_1 首都，在东岛 (0.78, 0.50) 建立 faction_2 首都
    state.worldSites.byId = {};
    state.worldSites.byId['site:west_cap'] = {
        id: 'site:west_cap',
        kind: WORLD_SITE_KINDS.CITY,
        isMainCity: true,
        isCapital: true,
        name: '西岛部落营',
        enName: 'West Capital',
        planeX: 0.28,
        planeY: 0.50,
        ownerFactionId: 'faction_1',
        regionId: 'r_west',
        level: 1,
        population: 120000,
        status: 'operational',
        hp: 600,
        maxHp: 600,
    };
    state.worldSites.byId['site:east_cap'] = {
        id: 'site:east_cap',
        kind: WORLD_SITE_KINDS.CITY,
        isMainCity: true,
        isCapital: true,
        name: '东岛部落营',
        enName: 'East Capital',
        planeX: sameOwner ? 0.635 : 0.78,
        planeY: 0.50,
        ownerFactionId: sameOwner ? 'faction_1' : 'faction_2',
        regionId: 'r_east',
        level: 1,
        population: 120000,
        status: 'operational',
        hp: 600,
        maxHp: 600,
    };
    state.worldSites.revision += 1;
    state.factions.faction_1.money = 3000;
    state.factions.faction_2.money = 2000;

    // 重新生成 BattlefieldSimulation 以匹配双岛栅格（确保新 navGrid 与新 seaNavGrid 基于塑形后的双岛！）
    delete state._battlefieldSim;
    const sim = ensureBattlefieldSimulation(state, { forceRebuild: true });
    // 清掉旧游兵，按需在西岛精确投放一批作战士兵、工人与群众
    for (let i = 0; i < sim.capacity; i += 1) {
        if (sim.alive[i]) sim.killUnit(i);
    }
    sim.corpsById.clear();
    sim.convoys = [];
    sim.pioneerMissions = [];

    for (let k = 0; k < 10; k += 1) {
        sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: 0.34 + (k % 3) * 0.008,
            y: 0.48 + Math.floor(k / 3) * 0.008,
            campaignMap: state.campaignMap,
            eraIndex: 0,
        });
    }
    for (let k = 0; k < 4; k += 1) {
        sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.WORKER,
            x: 0.32 + k * 0.005,
            y: 0.52,
            campaignMap: state.campaignMap,
            eraIndex: 0,
        });
    }
    state.battlefieldSummary = sim.buildSummarySnapshot();
    return { engine, state, sim };
}

test('缺粮自动调度按两座实控码头出库，渡船等齐两名水手再发货', () => {
    const { state, sim } = createTwoIslandSandbox('CREWED-SEA-FREIGHT', ERA_IDS.PRIMITIVE, true);
    const owner = 'faction_1';
    state.factions[owner].industryResearchIds = ['prim_star_navigation'];
    const build = (kind, planeX, planeY) => constructWorldSiteAtPoint(state, {
        factionId: owner, kind, planeX, planeY, chargeCost: false, immediateOperational: true,
    });
    const west = build(WORLD_SITE_KINDS.NAVAL_BASE, 0.415, 0.50);
    const eastShore = findCoastalOwnedBuildSpot(state, owner, 0.615, 0.50) || [0.585, 0.50];
    const east = build(WORLD_SITE_KINDS.NAVAL_BASE, ...eastShore);
    const yard = build(WORLD_SITE_KINDS.SHIPYARD, 0.39, 0.54);
    for (const result of [west, east, yard]) assert.equal(result.ok, true, result.error);
    const getStock = (id) => state.totalWarSandbox.settlements.byId[`settlement:${id}`].storage;
    for (let unit = 0; unit < sim.capacity; unit += 1) {
        if (sim.alive[unit]) sim.killUnit(unit);
    }
    getStock('r_east').food = 0;
    assert.ok(queueTransportVehicleBuild(sim, state, owner, 'sea', { count: 1 }).ok);
    for (let i = 0; i < 160; i += 1) sim._fixedStep(0.05, state);
    const before = getStock('r_west').food;
    stepAutonomousSettlementSupply(sim, state);
    const convoy = sim.convoys.find((entry) => entry.shipment?.targetTerritory === 'r_east');
    assert.ok(convoy);
    assert.equal(convoy.mode, 'sea');
    assert.equal(convoy.shipment.originSiteId, west.site.id);
    assert.equal(convoy.targetSiteId, east.site.id);
    // Forecast-based food supply requests the 12-unit minimum when demand is 0 rather than a fixed vessel load.
    assert.deepEqual(convoy.shipment.cargo, { food: 12 });
    assert.equal(getStock('r_west').food, before - 12);
    const parked = [convoy.x, convoy.y];
    for (let i = 0; i < 100; i += 1) sim._fixedStep(0.05, state);
    assert.deepEqual([convoy.x, convoy.y], parked);
    assert.equal(describeEquipmentCrew(sim, convoy.crewKey)?.required, 2);
    assert.equal(describeEquipmentCrew(sim, convoy.crewKey)?.aboard, 0);
    for (let i = 0; i < 2; i += 1) {
        assert.ok(sim.spawnUnit({ factionId: owner, role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 0,
            x: west.site.planeX - 0.01, y: west.site.planeY + i * 0.002, exactPosition: true }) >= 0);
    }
    for (let i = 0; i < 4200 && !convoy.payloadDelivered; i += 1) sim._fixedStep(0.05, state);
    assert.equal(convoy.payloadDelivered, true);
    assert.equal(getStock('r_east').food, 12);
    assert.equal(describeEquipmentCrew(sim, convoy.crewKey)?.aboard, 2);
});

test('码头栈桥和陆地锚点指向同一座可升级的站点', () => {
    const { state } = createTwoIslandSandbox('FERRY-FOOTPRINT-UPGRADE', ERA_IDS.MODERN);
    const params = {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.NAVAL_BASE,
        immediateOperational: true,
        chargeCost: false,
    };
    const creation = constructWorldSiteAtPoint(state, { ...params, planeX: 0.418, planeY: 0.5 });
    assert.equal(creation.ok, true, creation.error);
    const dock = creation.site;
    const footprint = getSiteFootprint(dock, { campaignMap: state.campaignMap });
    assert.ok(siteFootprintDistance(footprint, dock.planeX, dock.planeY) > 0.01);
    const upgradedByAnchor = constructWorldSiteAtPoint(state, { ...params, planeX: dock.planeX, planeY: dock.planeY });
    assert.equal(upgradedByAnchor.ok, true, upgradedByAnchor.error);
    assert.equal(upgradedByAnchor.site.id, dock.id);
    assert.equal(upgradedByAnchor.site.level, 2);

    const pierX = dock.planeX + 0.85 * footprint.cos / SANDTABLE_WORLD_W;
    const pierY = dock.planeY - 0.85 * footprint.sin / SANDTABLE_WORLD_H;
    assert.equal(isSeaPlanePoint(state.campaignMap, pierX, pierY), true);
    assert.equal(siteFootprintDistance(footprint, pierX, pierY), 0);
    const upgradedByPier = constructWorldSiteAtPoint(state, { ...params, planeX: pierX, planeY: pierY });
    assert.equal(upgradedByPier.ok, true, upgradedByPier.error);
    assert.equal(upgradedByPier.site.id, dock.id);
    assert.equal(upgradedByPier.site.level, 3);
});

test('1. 海路寻路、码头朝海自动偏航与未建/未完工码头严格拦截跨岛运输', () => {
    const { state, sim } = createTwoIslandSandbox('FERRY-GATE-01', ERA_IDS.PRIMITIVE);

    // 确认东西两岛之间被蓝海彻底隔断，陆路 A* 绝不可通行
    assert.equal(isSeaPlanePoint(state.campaignMap, 0.50, 0.50), true, '海峡中点必须为海域');
    assert.equal(isSeaPlanePoint(state.campaignMap, 0.28, 0.50), false, '西岛首都必须为陆地');
    const landCheck = findContinuousLandPath(state.campaignMap, 0.28, 0.50, 0.64, 0.50);
    assert.equal(landCheck.ok, false, '双岛间陆路 A* 必须不可达');

    // 海路 A* 严格沿水域通行，绝不穿越陆地
    const seaRoute = findContinuousSeaPath(state.campaignMap, 0.435, 0.50, 0.565, 0.50);
    assert.equal(seaRoute.ok, true, '海峡两岸近海点必须海路连通');
    for (const [wx, wy] of seaRoute.waypoints) {
        assert.equal(isSeaPlanePoint(state.campaignMap, wx, wy), true, `海路航点 (${wx.toFixed(3)},${wy.toFixed(3)}) 必须严格位于海域`);
    }

    // 码头朝海偏航校验：西岛东海岸 (0.415, 0.50) 面向东海 (+X)，waterYaw 应接近 0
    const yaw = computeWaterfrontFacingYaw(state.campaignMap, 0.415, 0.50);
    assert.ok(Math.abs(yaw) < 0.35, `西岛东岸码头应朝东 (+X) 伸向大海，实际 yaw=${yaw.toFixed(3)}`);

    // 滩头登陆搜索：从东岛内陆 (0.64, 0.50) 应自动找到东岛西岸滩头与近海点
    const landing = findNearestLandingShorePoint(state.campaignMap, 0.64, 0.50, 0.435, 0.50);
    assert.ok(landing && landing.seaPath?.waypoints?.length >= 2, '应自动搜到彼岸滩头登陆点与海路航线');
    assert.ok(landing.shorePoint[0] >= 0.57 && landing.shorePoint[0] <= 0.64, `滩头应落在东岛西岸，实际 landX=${landing.shorePoint[0]}`);

    // —— 严格前置校验 A：未建任何码头时，跨岛进攻/工兵跨岛拓城/海运物资全部拒绝并提示建码头 ——
    const assaultNoDock = sim.issueAssaultOrder(state, 'faction_1', 0.64, 0.50);
    assert.equal(assaultNoDock.ok, false, '未建码头时跨岛进攻必须被拒绝');
    assert.match(assaultNoDock.error, /码头/);

    const pioneerNoDock = dispatchSandboxPioneerCity(sim, state, 'faction_1', 0.64, 0.50);
    assert.equal(pioneerNoDock.ok, false, '未建码头时工兵跨岛拓城必须被拒绝');
    assert.match(pioneerNoDock.error, /码头/);

    const supplyNoDock = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        targetX: 0.64,
        targetY: 0.50,
        mode: 'sea',
    });
    assert.equal(supplyNoDock.ok, false, '未建码头时海运轮渡必须被拒绝');
    assert.match(supplyNoDock.error, /码头/);

    // —— 严格前置校验 B：仅规划了「施工中」码头（尚未完工）时，跨岛运输依然被拒绝！ ——
    const dockRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.NAVAL_BASE,
        planeX: 0.415,
        planeY: 0.50,
        immediateOperational: false,
    });
    assert.equal(dockRes.ok, true, 'Era 0 玩家应在己方海岸成功规划原始独木舟渡口');
    assert.equal(dockRes.site.status, 'constructing');
    assert.ok(Number.isFinite(dockRes.site.waterYaw), '新建码头应缓存朝海偏航角 waterYaw');

    const assaultBuildingDock = sim.issueAssaultOrder(state, 'faction_1', 0.64, 0.50);
    assert.equal(assaultBuildingDock.ok, false, '码头尚未完工前绝不允许发船渡海');
    assert.match(assaultBuildingDock.error, /码头/);
});

test('2. 码头完工后全链路实景跨岛轮渡：士兵登船渡海登陆 + 工兵渡海拓建东岛主城 + 跨岛海运物资 + AI 自动选址建码头', () => {
    const { state, sim } = createTwoIslandSandbox('FERRY-FULL-01', ERA_IDS.PRIMITIVE);

    // 验证 AI 战略大脑在海岛地图自动探测海岸并规划码头
    const coastalSpot = findCoastalOwnedBuildSpot(state, 'faction_1', 0.28, 0.50);
    assert.ok(coastalSpot, 'AI 应自动探测到西岛东海岸合法码头坐标');
    const sit = assessFactionStrategicSituation(state, 'faction_1', sim.buildSummarySnapshot(), sim);
    assert.ok(
        sit.bottlenecks.some((b) => b.kind === WORLD_SITE_KINDS.NAVAL_BASE),
        '海岛地图战略瓶颈中 AI 应主动推荐建造码头以开通跨岛轮渡',
    );

    // 在西岛东海岸建成并完工 1 座码头
    const dockRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.NAVAL_BASE,
        planeX: 0.415,
        planeY: 0.50,
        immediateOperational: true,
    });
    assert.equal(dockRes.ok, true);
    assert.equal(dockRes.site.status, 'operational');

    // 先在已完工码头建造 2 艘独木帆船（无船绝不可渡海！）
    const buildBoatRes = queueTransportVehicleBuild(sim, state, 'faction_1', 'sea', {
        count: 2,
        immediate: true,
        chargeCost: false,
    });
    assert.equal(buildBoatRes.ok, true, '应在完工码头顺利造出 2 艘渡船');

    // === A. 士兵军团跨岛轮渡全流程：集结赴码头 -> 登船(embarkedFerryId>=0) -> 渡船跨海 -> 彼岸下船向内陆推进 -> 空船返航母港 ===
    const assaultRes = sim.issueAssaultOrder(state, 'faction_1', 0.65, 0.50, {
        forceRatio: 0.85,
    });
    assert.equal(assaultRes.ok, true, `完工码头后跨岛进攻应成功批准，实际=${assaultRes.error}`);
    const corps = sim.corpsById.get(assaultRes.corpsId) || assaultRes.corps;
    assert.ok(corps && corps.ferryPlan, '跨岛军团应持有 ferryPlan 渡海规划');

    let sawTroopFerryOnWater = false;
    let sawEmbarkedSoldiers = false;
    let sawFerryReturning = false;
    let landedOnEastIsland = false;

    const ferryStepSec = 0.15;
    const troopLandingDeadlineSec = 300;
    for (let step = 0; step < troopLandingDeadlineSec / ferryStepSec; step += 1) {
        sim._fixedStep(ferryStepSec, state);
        const troopFerry = sim.convoys.find((c) => c.mode === 'sea' && c.purpose === 'ferry_troops');
        if (troopFerry && troopFerry.status === 'enroute') {
            if (isSeaPlanePoint(state.campaignMap, troopFerry.x, troopFerry.y)) {
                sawTroopFerryOnWater = true;
            }
            if (troopFerry.carriedUnitIndices.some((u) => sim.embarkedFerryId[u] === troopFerry.id)) {
                sawEmbarkedSoldiers = true;
            }
        }
        if (sim.convoys.some((c) => c.mode === 'sea' && c.status === 'returning')) {
            sawFerryReturning = true;
        }
        if (
            corps.ferryPlan?.phase === 'landed'
            && sim.alive[corps.captainIdx]
            && sim.embarkedFerryId[corps.captainIdx] < 0
            && sim.x[corps.captainIdx] >= 0.57
        ) {
            landedOnEastIsland = true;
            if (sawFerryReturning) break;
        }
    }
    assert.equal(sawTroopFerryOnWater, true, '士兵军团必须乘坐可见渡船沿蓝海海峡航行');
    assert.equal(sawEmbarkedSoldiers, true, '航渡期间士兵必须登船隐藏于船舱（embarkedFerryId >= 0）');
    assert.equal(landedOnEastIsland, true, '渡船抵岸后军团长与士兵必须真实下船踏上东岛陆地');
    assert.equal(sawFerryReturning, true, '卸兵完成后空载轮渡应自动返航原码头');

    // === B. 工兵乘轮渡跨海到东岛荒野拓建新主城 ===
    state.factions.faction_1.industryResearchIds = ['prim_unit_pioneer'];
    const pioRes = dispatchSandboxPioneerCity(sim, state, 'faction_1', 0.64, 0.36);
    assert.equal(pioRes.ok, true, `完工码头后工兵跨岛拓城应批准，实际=${pioRes.error}`);
    assert.equal(pioRes.viaFerry, true);
    let sawPioneerFerry = false;
    let foundedEastCity = null;
    const pioneerFoundingDeadlineSec = 620;
    for (let step = 0; step < pioneerFoundingDeadlineSec / ferryStepSec; step += 1) {
        sim._fixedStep(ferryStepSec, state);
        if (sim.convoys.some((c) => c.mode === 'sea' && c.purpose === 'ferry_pioneer')) {
            sawPioneerFerry = true;
        }
        foundedEastCity = Object.values(state.worldSites.byId).find(
            (s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY && s.planeX >= 0.57,
        );
        if (foundedEastCity) break;
    }
    assert.equal(sawPioneerFerry, true, '工兵跨岛拓城必须乘坐 ferry_pioneer 轮渡渡海');
    assert.ok(foundedEastCity, '工兵渡海登陆东岛后应成功落成东岛新主城并建立据点');

    // === C. 跨岛物资轮渡运输（mode: 'auto' 陆路不通自动切换 sea 轮渡，跨海卸货并返航） ===
    const cargoRes = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        targetX: foundedEastCity.planeX,
        targetY: foundedEastCity.planeY,
        mode: 'auto',
        purpose: 'transfer',
        cargoKind: 'grain',
        cargoScale: 1.2,
    });
    assert.equal(cargoRes.ok, true, `跨岛物资 auto 调度应自动切换 sea 轮渡，实际=${cargoRes.error}`);
    assert.equal(cargoRes.convoy.mode, 'sea', '跨岛运输应自动选用 sea 轮渡模式');
    const cargoFerryId = cargoRes.convoy.id;
    let cargoSailedSea = false;
    let cargoDeliveredAndReturned = false;
    for (let step = 0; step < 500; step += 1) {
        sim._fixedStep(0.15, state);
        const cv = sim.convoys.find((c) => c.id === cargoFerryId);
        if (cv && isSeaPlanePoint(state.campaignMap, cv.x, cv.y)) {
            cargoSailedSea = true;
        }
        if (cv && cv.status === 'returning') {
            cargoDeliveredAndReturned = true;
            break;
        }
        if (!cv && cargoSailedSea) {
            cargoDeliveredAndReturned = true;
            break;
        }
    }
    assert.equal(cargoSailedSea, true, '跨岛物资轮渡应沿蓝海海峡航行');
    assert.equal(cargoDeliveredAndReturned, true, '物资轮渡抵岸卸货后应自动返航');
});

test('海运补给在岸上领取，返航后将余货归还同一仓库', () => {
    const { state, sim } = createTwoIslandSandbox('FERRY-FIELD-SUPPLY');
    const fid = 'faction_1';
    const dock = constructWorldSiteAtPoint(state, {
        factionId: fid, kind: WORLD_SITE_KINDS.NAVAL_BASE, planeX: 0.415, planeY: 0.50, immediateOperational: true,
    });
    assert.ok(dock.ok, dock.error);
    assert.ok(queueTransportVehicleBuild(sim, state, fid, 'sea', { count: 1, immediate: true, chargeCost: false }).ok);
    const stock = () => getSettlementCargoEndpoint(state, 'r_west').settlement.storage[SKU.ARROW_AMMUNITION];
    const before = stock();
    const result = dispatchSandboxSupplyConvoy(sim, state, fid, { targetX: 0.625, targetY: 0.50, mode: 'sea', cargoScale: 0.5, ammoResource: SKU.ARROW_AMMUNITION });
    assert.ok(result.ok, result.error);
    const c = result.convoy;
    const onboard = c.ammoPayload;
    const [x, y] = c.landingShorePt;
    const u = sim.spawnUnit({ factionId: fid, role: BATTLEFIELD_ROLES.ARCHER, x: x + 0.007, y, exactPosition: true, state });
    assert.ok(u >= 0);
    sim.ammo[u] = 0;
    for (let step = 0; step < 4000 && !c.pickupOpen; step++) {
        sim._fixedStep(0.05, state);
        assert.equal(sim.ammo[u], 0);
    }
    assert.ok(c.pickupOpen);
    assert.ok(isSeaPlanePoint(state.campaignMap, c.x, c.y));
    assert.ok(isPassablePlanePoint(state.campaignMap, c.pickupX, c.pickupY));
    const parkedAt = [c.x, c.y];
    for (let step = 0; step < 1400 && sim.ammo[u] < sim.maxAmmo[u]; step++) {
        sim._fixedStep(0.05, state);
        assert.deepEqual([c.x, c.y], parkedAt);
        assert.equal(sim.ammo[u] + c.ammoPayload, onboard);
    }
    assert.equal(sim.ammo[u], sim.maxAmmo[u]);
    sim.simTimeSec += 91;
    for (let step = 0; step < 4000 && sim.convoys.includes(c); step++) sim._fixedStep(0.05, state);
    assert.ok(!sim.convoys.includes(c));
    assert.equal(stock(), before - sim.ammo[u] / 8);
});

test('3. 车辆平滑制动停在建筑轮廓外，等搬运工卸货才结算', () => {
    const { state, sim } = createTwoIslandSandbox('SMOOTH-BRAKE-CURBSIDE-01', ERA_IDS.PRIMITIVE);
    const cap = Object.values(state.worldSites.byId).find(
        (s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    assert.ok(cap);

    // 先建一座车马驿站（停车场），再造 1 辆木车并从西岛南侧向主城派发补给车队
    state.worldSites.byId['site:west_motor_pool_brake'] = {
        id: 'site:west_motor_pool_brake',
        kind: WORLD_SITE_KINDS.MOTOR_POOL,
        name: '西岛车马驿站',
        enName: 'West Cart Yard',
        planeX: cap.planeX - 0.06,
        planeY: cap.planeY + 0.06,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 260,
        maxHp: 260,
    };
    assert.equal(queueTransportVehicleBuild(sim, state, 'faction_1', 'road', { count: 1, immediate: true, chargeCost: false }).ok, true);
    const res = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: cap.planeX - 0.06,
        originY: cap.planeY + 0.06,
        targetX: cap.planeX,
        targetY: cap.planeY,
        targetSiteId: cap.id,
        mode: 'road',
        purpose: 'transfer',
        cargoKind: 'grain',
    });
    assert.equal(res.ok, true, `路运车队应发车成功，实际=${res.error}`);
    const cv = res.convoy;

    const dt = 0.05;
    const cruiseStepDist = cv.speed * dt;
    let maxStepDist = 0;
    let lastMovingStepDist = cruiseStepDist;
    let unloadingHoldSteps = 0;
    let noseClearance = null;
    let sawCarriedCrate = false;
    const footprint = getSiteFootprint(cap, { campaignMap: state.campaignMap, eraIndex: 0 });
    let prevX = cv.x;
    let prevY = cv.y;

    // The 254 m route alone takes over 80 s even at the unloaded 3.1 m/s limit.
    // Allow for acceleration, stopping, the walk around the vehicle and release.
    for (let step = 0; step < 165 / dt; step += 1) {
        sim._fixedStep(dt, state);
        const stillAlive = sim.convoys.includes(cv);
        if (!stillAlive) break;
        const stepMove = Math.hypot(cv.x - prevX, cv.y - prevY);
        if (cv.status === 'enroute') {
            if (stepMove > maxStepDist) maxStepDist = stepMove;
            if (stepMove > 1e-6) lastMovingStepDist = stepMove;
        } else if (cv.status === 'unloading') {
            unloadingHoldSteps += 1;
            if (noseClearance === null) {
                const nose = 1.348 * getSurfaceConvoyBodyScale(cv);
                noseClearance = siteFootprintDistance(footprint, cv.x + Math.sin(cv.yaw) * nose / SANDTABLE_WORLD_W,
                    cv.y + Math.cos(cv.yaw) * nose / SANDTABLE_WORLD_H);
            }
            assert.equal(cv.moveSpeedRatio, 0, '停靠卸货期间 moveSpeedRatio 必须归零以停止车轮与马腿摆动');
            if (cv.cargoHandling?.phase === 'carryCargo') {
                assert.equal(cv.payloadDelivered, false);
                sawCarriedCrate = true;
            }
        }
        prevX = cv.x;
        prevY = cv.y;
    }

    assert.ok(
        maxStepDist <= cruiseStepDist * 1.12,
        `绝不可在终点前突然加速瞬移：maxStep=${maxStepDist.toFixed(6)} > 1.12*cruise=${(cruiseStepDist * 1.12).toFixed(6)}`,
    );
    assert.ok(
        lastMovingStepDist < cruiseStepDist * 0.78,
        `进入制动区应明显柔和减速：finalStep=${lastMovingStepDist.toFixed(6)} vs cruise=${cruiseStepDist.toFixed(6)}`,
    );
    assert.notEqual(noseClearance, null, '木车应在时限内进入卸货状态');
    assert.ok(noseClearance > 0.02, '车头应停在主城实际轮廓外');
    assert.ok(unloadingHoldSteps * dt >= 4, `停靠门前需留足取放和搬运时间，实际=${unloadingHoldSteps * dt}s`);
    assert.equal(sawCarriedCrate, true, '工人应从停靠车辆搬走实物货箱');
});

test('4. 一端码头规则：无码头岛屿严禁装货发船，目的地无码头仅可单向滩头卸货空船返航；双端皆有码头才可双向通商与回程带货', () => {
    const { state, sim } = createTwoIslandSandbox('ONEWAY-VS-TWOWAY-DOCK-01', ERA_IDS.PRIMITIVE);
    state.factions.faction_1.money = 3000;

    // 仅在西岛建 1 座码头，东岛先建主城但不建码头
    const westDock = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.NAVAL_BASE,
        planeX: 0.415,
        planeY: 0.50,
        immediateOperational: true,
    });
    assert.equal(westDock.ok, true);
    state.worldSites.byId['site:east_outpost'] = {
        id: 'site:east_outpost',
        kind: WORLD_SITE_KINDS.CITY,
        isMainCity: true,
        name: '东岛前哨城',
        enName: 'East Outpost',
        planeX: 0.65,
        planeY: 0.50,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 500,
        maxHp: 500,
    };
    // 给东岛画归属权以便稍后修建东岛码头
    const grid = decodeOwnerGrid(state.sovereigntyField);
    const f1Slot = getSlotForFaction(state.sovereigntyField, 'faction_1');
    const raster = getBaseMapRaster(state.campaignMap);
    const dirtyChunks = new Set();
    for (let gy = 45; gy <= 105; gy += 1) {
        for (let gx = Math.floor(0.56 * raster.width); gx <= Math.floor(0.70 * raster.width); gx += 1) {
            const idx = gy * raster.width + gx;
            if (raster.regionGrid[idx] >= 0) {
                grid[idx] = f1Slot;
            }
        }
    }
    for (let c = 0; c < 150; c += 1) dirtyChunks.add(c);
    commitOwnerGridEdits(state, grid, dirtyChunks);

    assert.equal(queueTransportVehicleBuild(sim, state, 'faction_1', 'sea', { count: 2, immediate: true, chargeCost: false }).ok, true);

    // A. 无码头的东岛 → 西岛：严禁在无码头端装货发船！
    const eastOutbound = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: 0.65,
        originY: 0.50,
        targetX: 0.28,
        targetY: 0.50,
        mode: 'sea',
        purpose: 'transfer',
    });
    assert.equal(eastOutbound.ok, false, '无码头岛屿绝不允许上货发船');
    assert.match(eastOutbound.error, /无已完工码头|不能上货发船/);

    // B. 西岛（有码头）→ 东岛（无码头）双向贸易：必须拒绝（彼岸无码头不能上货返程！）
    const oneWayTrade = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: 0.28,
        originY: 0.50,
        targetX: 0.65,
        targetY: 0.50,
        mode: 'sea',
        purpose: 'trade',
    });
    assert.equal(oneWayTrade.ok, false, '目的地无码头时不能开展需彼岸装货的双向跨海贸易');
    assert.match(oneWayTrade.error, /无已完工码头|单向卸货/);

    // C. 西岛（有码头）→ 东岛（无码头）单向运货：允许，但 destHasDock=false、unidirectionalUnloadOnly=true，且返程空船！
    const oneWayTransfer = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: 0.28,
        originY: 0.50,
        targetX: 0.65,
        targetY: 0.50,
        mode: 'sea',
        purpose: 'transfer',
    });
    assert.equal(oneWayTransfer.ok, true, `单端有码头应允许单向滩头卸货，实际=${oneWayTransfer.error}`);
    assert.equal(oneWayTransfer.convoy.destHasDock, false);
    assert.equal(oneWayTransfer.convoy.unidirectionalUnloadOnly, true);
    let sawEmptyReturn = false;
    for (let s = 0; s < 90 / 0.15; s += 1) {
        sim._fixedStep(0.15, state);
        if (oneWayTransfer.convoy.status === 'returning') {
            assert.equal(oneWayTransfer.convoy.carryingReturnCargo, false, '目的地无码头时返程必须空船（不可装回程货）');
            sawEmptyReturn = true;
            break;
        }
    }
    assert.equal(sawEmptyReturn, true, '单向滩头卸货完成后应空船返航');
    sim.convoys = [];

    // D. 在东岛海岸修建并完工第二座码头后：东岛解锁发船，且西→东双向运货返程带货并抵港二次创收！
    const eastCoastSpot = findCoastalOwnedBuildSpot(state, 'faction_1', 0.65, 0.50) || [0.585, 0.50];
    const eastDock = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.NAVAL_BASE,
        planeX: eastCoastSpot[0],
        planeY: eastCoastSpot[1],
        immediateOperational: true,
    });
    assert.equal(eastDock.ok, true, `东岛应顺利修建沿海码头，实际=${eastDock.error}`);

    const eastNowCanLaunch = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: 0.65,
        originY: 0.50,
        targetX: 0.28,
        targetY: 0.50,
        mode: 'sea',
        purpose: 'transfer',
    });
    assert.equal(eastNowCanLaunch.ok, true, '东岛建好码头后应立即解锁装货发船');
    assert.equal(eastNowCanLaunch.convoy.destHasDock, true);
    assert.equal(eastNowCanLaunch.convoy.unidirectionalUnloadOnly, false);

    let sawBackhaulCarry = false;
    let incomeBeforeReturnArrive = null;
    const ferryStepSec = 0.15;
    const backhaulDeadlineSec = 150;
    for (let s = 0; s < backhaulDeadlineSec / ferryStepSec; s += 1) {
        sim._fixedStep(ferryStepSec, state);
        if (eastNowCanLaunch.convoy.status === 'returning' && !sawBackhaulCarry) {
            assert.equal(eastNowCanLaunch.convoy.carryingReturnCargo, true, '双端皆有码头时返程应在彼岸装运回程货');
            sawBackhaulCarry = true;
            incomeBeforeReturnArrive = sim.societyStats.faction_1?.gdpGenerated ?? 0;
        }
        if (sawBackhaulCarry && !sim.convoys.includes(eastNowCanLaunch.convoy)) {
            break;
        }
    }
    assert.equal(sawBackhaulCarry, true, '双港货船应进入双港回程带货状态');
    assert.ok(
        (sim.societyStats.faction_1?.gdpGenerated ?? 0) - incomeBeforeReturnArrive >= 34,
        '双港回程带货抵母港码头后应交付回程贸易创收',
    );
    assert.equal(sim.convoys.includes(eastNowCanLaunch.convoy), false);
    assert.equal(eastNowCanLaunch.convoy.cargoHandling.phase, 'complete');
});

test('5. 所有交通工具均为需建造的有限实体物资：开局0辆禁发、工期完工交付、在途占用与战损全毁彻底停运 + 残编军团自动归建', () => {
    const { state, sim } = createTwoIslandSandbox('FINITE-VEHICLE-FLEET-01', ERA_IDS.PRIMITIVE);
    state.factions.faction_1.money = 1200;

    // 1. 开局 4 类交通工具全部为 0，未经建造直接发车/发船必须拒绝！
    for (const m of ['road', 'rail', 'sea', 'air']) {
        const av = getFactionVehicleAvailability(sim, 'faction_1', m);
        assert.equal(av.total, 0, `开局 ${m} 载具保有量应为 0`);
    }
    const noCartRes = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        targetX: 0.30,
        targetY: 0.50,
        mode: 'road',
    });
    assert.equal(noCartRes.ok, false, '未建造木车时必须拒绝公路发运');
    assert.equal(noCartRes.reason, 'no_vehicles_built');

    // 2. 建成码头后下单建造 1 艘渡船（扣真实资金 + 经历真实建造工期，非瞬时白嫖！）
    const dockRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.NAVAL_BASE,
        planeX: 0.415,
        planeY: 0.50,
        immediateOperational: true,
    });
    assert.equal(dockRes.ok, true);
    const missingShipyard = queueTransportVehicleBuild(sim, state, 'faction_1', 'sea', { count: 1 });
    assert.match(missingShipyard.error, /造船厂/);
    state.factions.faction_1.industryResearchIds = ['prim_star_navigation'];
    const shipyard = constructWorldSiteAtPoint(state, { factionId: 'faction_1', kind: WORLD_SITE_KINDS.SHIPYARD,
        planeX: 0.39, planeY: 0.54, immediateOperational: true, chargeCost: false });
    assert.equal(shipyard.ok, true, shipyard.error);
    const moneyBefore = state.factions.faction_1.money;
    const queueRes = queueTransportVehicleBuild(sim, state, 'faction_1', 'sea', { count: 1, chargeCost: true });
    assert.equal(queueRes.ok, true, `合格船厂应接受生产订单，实际=${queueRes.error}`);
    assert.ok(state.factions.faction_1.money < moneyBefore, '建造渡船必须真实扣除国库资金');
    assert.equal(getFactionVehicleAvailability(sim, 'faction_1', 'sea').total, 0, '建造未完工前保有量仍为 0');
    assert.equal(getFactionVehicleAvailability(sim, 'faction_1', 'sea').building, 1);

    // 建造中尝试发船应提示正在建造中
    const buildingLaunch = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: 0.28,
        originY: 0.50,
        targetX: 0.65,
        targetY: 0.50,
        mode: 'sea',
    });
    assert.equal(buildingLaunch.ok, false);
    assert.equal(buildingLaunch.reason, 'vehicles_building');

    // 推进模拟直到造船工期完工交付
    for (let s = 0; s < 120; s += 1) {
        sim._fixedStep(0.1, state);
        if (getFactionVehicleAvailability(sim, 'faction_1', 'sea').total >= 1) break;
    }
    const afterBuilt = getFactionVehicleAvailability(sim, 'faction_1', 'sea');
    assert.equal(afterBuilt.total, 1, '工期结束应正式交付 1 艘实体渡船');
    assert.equal(afterBuilt.available, 1);
    assert.equal(afterBuilt.building, 0);

    // 3. 派出这 1 艘渡船后，在途占用 available=0，此时试图再派第 2 艘必须被拒绝（all_vehicles_busy）！
    const firstShip = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: 0.28,
        originY: 0.50,
        targetX: 0.65,
        targetY: 0.50,
        mode: 'sea',
    });
    assert.equal(firstShip.ok, true);
    assert.equal(getFactionVehicleAvailability(sim, 'faction_1', 'sea').inUse, 1);
    assert.equal(getFactionVehicleAvailability(sim, 'faction_1', 'sea').available, 0);

    const secondShipBusy = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: 0.28,
        originY: 0.50,
        targetX: 0.65,
        targetY: 0.50,
        mode: 'sea',
    });
    assert.equal(secondShipBusy.ok, false, '唯一渡船在途时绝不允许凭空再发第 2 艘');
    assert.equal(secondShipBusy.reason, 'all_vehicles_busy');

    // 4. 在战火中击毁该唯一渡船 -> 保有量永久归零（total=0, destroyed=1），后续一切发船请求彻底停摆直至重建！
    const hitRes = applyConvoyCombatDamage(sim, firstShip.convoy, 9999);
    assert.equal(hitRes.destroyed, true);
    const afterSunk = getFactionVehicleAvailability(sim, 'faction_1', 'sea');
    assert.equal(afterSunk.total, 0, '击毁全部渡船后保有量必须永久归零');
    assert.equal(afterSunk.destroyed, 1);

    const afterAllLost = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: 0.28,
        originY: 0.50,
        targetX: 0.65,
        targetY: 0.50,
        mode: 'sea',
    });
    assert.equal(afterAllLost.ok, false, '所有船只被击毁后必须彻底无可用载具');
    assert.equal(afterAllLost.reason, 'all_vehicles_destroyed');

    // 5. 残编军团（原 8 人被打残只剩 1 人）自动溶解归入国家兵池，绝不残留幽灵 1 人军团卡片刷屏！
    const landAssault = sim.issueAssaultOrder(state, 'faction_1', 0.34, 0.52, { forceRatio: 0.5 });
    assert.equal(landAssault.ok, true);
    const corps = sim.corpsById.get(landAssault.corpsId);
    assert.ok(corps);
    corps.initialUnitCount = 8;
    corps.unitCount = 1;
    sim._fixedStep(0.05, state);
    assert.equal(sim.corpsById.has(landAssault.corpsId), false, '被打残至 <=2 人的残编军团应自动解散归建，防止小气泡刷屏');
});
