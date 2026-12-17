import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState, START_LOCATION_MODE } from '@silicon-hegemony/core/game/utils.js';
import { getStrategicTheme, STRATEGIC_MAP_THEMES } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { FORMATION_BRANCHES } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import {
    createAirDefenseBundle,
    createAirbaseBundle,
    createArtilleryUnitBundle,
    createCapitalCitadelBundle,
    createCargoPlaneBundle,
    createCargoWagonBundle,
    createCivilianFactoryBundle,
    createFortificationBundle,
    createFuelTankerBundle,
    createInfantrySquadBundle,
    createJetFighterBundle,
    createLocomotiveBundle,
    createMilitaryFactoryBundle,
    createMissileSiloBundle,
    createMunitionsBoxcarBundle,
    createNavalBaseBundle,
    createRailStationBundle,
    createServerNodeBundle,
    createSupplyDepotBundle,
    createSupportTruckBundle,
    createTankUnitBundle,
    createUrbanDistrictBundle,
    createWarshipBundle,
} from '../../src/map-webgl3d/webglDetailedGeometries.js';
import { buildTacticalTileWorldGeometry } from '../../src/map-webgl3d/webglTileTerrainBuilder.js';
import { WebglDynamicFrontlineEngine } from '../../src/map-webgl3d/webglDynamicFrontlineEngine.js';
import { WebglRailFlowLayer } from '../../src/map-webgl3d/webglRailFlowLayer.js';
import { WebglRailTrainLayer } from '../../src/map-webgl3d/webglRailTrainLayer.js';
import { WebglStructuresManager } from '../../src/map-webgl3d/webglStructuresLayer.js';
import { WebglUnitsLayer, classifyUnitModelBucket } from '../../src/map-webgl3d/webglUnitsLayer.js';
import { isImpassableObstacleTile } from '@silicon-hegemony/core/game/tactical/tacticalTileState.js';
import * as THREE from 'three';

test('webglDetailedGeometries 所有 23 套精致多部件建筑/列车/运输机/军队 3D 几何簇均包含有效顶点与有限法线', () => {
    const factories = [
        ['CapitalCitadel', createCapitalCitadelBundle],
        ['CivilianFactory', createCivilianFactoryBundle],
        ['MilitaryFactory', createMilitaryFactoryBundle],
        ['ServerNode', createServerNodeBundle],
        ['SupplyDepot', createSupplyDepotBundle],
        ['Fortification', createFortificationBundle],
        ['AirDefense', createAirDefenseBundle],
        ['Airbase', createAirbaseBundle],
        ['NavalBase', createNavalBaseBundle],
        ['MissileSilo', createMissileSiloBundle],
        ['UrbanDistrict', createUrbanDistrictBundle],
        ['RailStation', createRailStationBundle],
        ['Locomotive', createLocomotiveBundle],
        ['MunitionsBoxcar', createMunitionsBoxcarBundle],
        ['FuelTanker', createFuelTankerBundle],
        ['CargoWagon', createCargoWagonBundle],
        ['TankUnit', createTankUnitBundle],
        ['InfantrySquad', createInfantrySquadBundle],
        ['ArtilleryUnit', createArtilleryUnitBundle],
        ['SupportTruck', createSupportTruckBundle],
        ['JetFighter', createJetFighterBundle],
        ['Warship', createWarshipBundle],
        ['CargoPlane', createCargoPlaneBundle],
    ];

    factories.forEach(([name, fn]) => {
        const bundle = fn();
        assert.ok(bundle && bundle.primary && bundle.secondary && bundle.accent, `${name} should return 3 geometry layers`);
        for (const layerKey of ['primary', 'secondary', 'accent']) {
            const g = bundle[layerKey];
            const pos = g.getAttribute('position');
            const norm = g.getAttribute('normal');
            assert.ok(pos && pos.count >= 12, `${name}.${layerKey} must have non-trivial geometry (got ${pos?.count || 0})`);
            assert.ok(norm && norm.count === pos.count, `${name}.${layerKey} normals must match positions`);
            for (let i = 0; i < Math.min(pos.array.length, 60); i += 1) {
                assert.ok(Number.isFinite(pos.array[i]), `${name}.${layerKey} position[${i}] must be finite`);
                assert.ok(Number.isFinite(norm.array[i]), `${name}.${layerKey} normal[${i}] must be finite`);
            }
            g.dispose();
        }
    });
});

test('WebglUnitsLayer 精准映射全部 6 类兵种微缩 3D 模型、支持工兵车与战争迷雾裁切', () => {
    assert.equal(classifyUnitModelBucket({ metadata: { branch: FORMATION_BRANCHES.INFANTRY_DIVISION } }), 'infantry');
    assert.equal(classifyUnitModelBucket({ metadata: { branch: FORMATION_BRANCHES.ARMORED_DIVISION } }), 'armor');
    assert.equal(classifyUnitModelBucket({ metadata: { branch: FORMATION_BRANCHES.ARTILLERY_BRIGADE } }), 'artillery');
    assert.equal(classifyUnitModelBucket({ metadata: { branch: FORMATION_BRANCHES.MISSILE_BRIGADE } }), 'artillery');
    assert.equal(classifyUnitModelBucket({ metadata: { branch: FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE } }), 'support');
    assert.equal(classifyUnitModelBucket({ metadata: { branch: FORMATION_BRANCHES.LOGISTICS_CORPS } }), 'support');
    assert.equal(classifyUnitModelBucket({ metadata: { branch: FORMATION_BRANCHES.FIGHTER_WING } }), 'aircraft');
    assert.equal(classifyUnitModelBucket({ metadata: { branch: FORMATION_BRANCHES.STRIKE_WING } }), 'aircraft');
    assert.equal(classifyUnitModelBucket({ metadata: { branch: FORMATION_BRANCHES.NAVAL_FLEET } }), 'naval');

    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true },
        { name: 'Red Empire', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'WEBGL-3D-UNITS-TEST',
        pixelSandbox: false,
        regionCount: 30,
        archetype: 'continental',
    });
    const map = state.campaignMap;
    const built = buildTacticalTileWorldGeometry(map);

    // 注入一名正在行军的工兵开拓队，验证同步渲染进 support 桶
    const f1TileId = map.tileIds.find((tid) => state.tacticalTiles.ownerByTileId[tid] === 'faction_1');
    const adjTid = (map.tileAdjacencyById[f1TileId] || [])[0] || f1TileId;
    state.tacticalTiles.pioneers = [{
        id: 'pio_test_1',
        factionId: 'faction_1',
        status: 'marching',
        routeTileIds: [f1TileId, adjTid],
        currentTileId: f1TileId,
        targetTileId: adjTid,
        stepIndex: 0,
        stepProgress: 0.4,
    }];

    const unitsLayer = new WebglUnitsLayer();
    const totalRendered = unitsLayer.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        regionElevById: built.regionElevById,
        tileElevById: built.tileElevById,
        humanFactionId: 'faction_1',
        elapsedSec: 1.0,
        dt: 0.016,
        enabled: true,
    });
    assert.ok(totalRendered >= 3, `expected >= 3 live 3D unit models (formations + pioneer), got ${totalRendered}`);
    assert.ok(unitsLayer.buckets.support.count >= 1, 'pioneer should render as 3D support engineering truck');

    // 验证战争迷雾只保留己方与可见格部队，隐匿迷雾中的敌方部队
    const fogRendered = unitsLayer.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        regionElevById: built.regionElevById,
        tileElevById: built.tileElevById,
        visibleTileIds: new Set([f1TileId]),
        humanFactionId: 'faction_1',
        elapsedSec: 1.05,
        dt: 0.016,
        enabled: true,
    });
    assert.ok(fogRendered < totalRendered, `fog of war should hide unseen enemy 3D units (${fogRendered} < ${totalRendered})`);

    unitsLayer.dispose();
    built.terrainGeom.dispose();
    built.tileSeamGeom.dispose();
    built.borderGeom.dispose();
    built.coastGeom.dispose();
});

test('边缘海岸六边形严格保持标准正六边形、和平国界严密贴合六角共享边且立体铁路生成物理双钢轨', () => {
    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true },
        { name: 'Red Empire', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'WEBGL-STD-HEX-COAST',
        regionCount: 30,
        archetype: 'archipelago',
    });
    const map = state.campaignMap;
    const built = buildTacticalTileWorldGeometry(map);

    // 1. 验证每个海岸六角格在 terrainGeom 中的外环顶点与原始标准正六边形 100% 吻合（绝无海岸平滑畸变）
    const planeAttr = built.terrainGeom.getAttribute('aPlanePos');
    const regIdxAttr = built.terrainGeom.getAttribute('aRegionIndex');
    const coastalIdx = map.tileIds.findIndex((tid) => map.tilesById[tid]?.isCoast);
    assert.ok(coastalIdx >= 0, 'archipelago map must contain coastal hex tiles');
    const coastalTile = map.tilesById[map.tileIds[coastalIdx]];
    const origVerts = coastalTile.polygon;
    const geomVerts = [];
    for (let i = 0; i < regIdxAttr.count; i += 1) {
        if (Math.round(regIdxAttr.getX(i)) === coastalIdx) {
            geomVerts.push([planeAttr.getX(i), planeAttr.getY(i)]);
        }
    }
    origVerts.forEach(([ox, oy], vi) => {
        const matched = geomVerts.some(([gx, gy]) => Math.hypot(gx - ox, gy - oy) < 1e-5);
        assert.equal(matched, true, `coastal hex vertex #${vi} must stay exact regular hexagon corner without relaxation distortion`);
    });

    // 2. 验证非交火和平国界精确沿六角共享边发射（curveKey 前缀 hex_sta:）
    const dynEngine = new WebglDynamicFrontlineEngine(map, built.tileElevById, built.sampleBorderElev);
    dynEngine.sync({
        tacticalTiles: state.tacticalTiles,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        elapsedSec: 0.5,
    });
    assert.ok(dynEngine.staticHostileLines.length > 0, 'peaceful frontier should emit static border chains');
    assert.ok(
        dynEngine.staticHostileLines.every((c) => c.curveKey.startsWith('hex_sta:')),
        'non-combat national/frontier borders must lock strictly onto exact hex edges',
    );
    dynEngine.dispose();

    // 3. 验证立体 3D 铁路构建出梯形路基 + 独立物理双钢轨 (steelRailsMesh)
    const railLayer = new WebglRailFlowLayer();
    const segs = railLayer.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        regionElevById: built.regionElevById,
        tileElevById: built.tileElevById,
        sampleSurfaceElev: built.sampleBorderElev,
        theme: getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF),
        elapsedSec: 1.0,
        enabled: true,
    });
    if (segs > 0) {
        assert.ok(railLayer.steelRailsMesh, '3D railway layer must build physical raised twin steel rails mesh');
        assert.ok(railLayer.steelRailsMesh.geometry.getAttribute('position').count > 0);
    }
    railLayer.dispose();

    built.terrainGeom.dispose();
    built.tileSeamGeom.dispose();
    built.borderGeom.dispose();
    built.coastGeom.dispose();
});

test('3D 工兵沿路线行进，三栖物流按货量改变编组并保持卡车和飞机的实体尺寸', () => {
    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true },
        { name: 'Red Empire', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'WEBGL-TRIMODAL-PIONEER-FIX',
        regionCount: 30,
        archetype: 'continental',
    });
    const map = state.campaignMap;
    const built = buildTacticalTileWorldGeometry(map);

    // 构造 4 格路径验证工兵 3D 位置持续朝目标推进（绝不会在 step 1->2 或 founding 时跳回 route[0]！）
    const adj = map.tileAdjacencyById || {};
    const t0 = map.tileIds.find((tid) => state.tacticalTiles.ownerByTileId[tid] === 'faction_1');
    const route = [t0];
    const vis = new Set([t0]);
    while (route.length < 4) {
        const nb = (adj[route[route.length - 1]] || []).find((x) => !vis.has(x) && !isImpassableObstacleTile(map.tilesById[x]));
        if (!nb) break;
        vis.add(nb);
        route.push(nb);
    }
    assert.equal(route.length, 4);

    // 清空其他实体以精准读取 support 桶索引 0 的工兵世界坐标
    state.totalWarSandbox.entities.byId = {};
    const unitsLayer = new WebglUnitsLayer();
    const readPioneerWorldPos = () => {
        const mat = new THREE.Matrix4();
        unitsLayer.buckets.support.primary.getMatrixAt(0, mat);
        const pos = new THREE.Vector3();
        pos.setFromMatrixPosition(mat);
        return pos;
    };

    const targetTile = map.tilesById[route[3]];
    const originTile = map.tilesById[route[0]];
    state.tacticalTiles.pioneers = [{
        id: 'pio_mono_1',
        factionId: 'faction_1',
        status: 'marching',
        routeTileIds: route,
        currentTileId: route[0],
        targetTileId: route[3],
        currentStepIndex: 0,
        stepProgress: 0.2,
    }];
    const syncPio = (elapsedSec, dt = 0.05, isPaused = false) => unitsLayer.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        regionElevById: built.regionElevById,
        tileElevById: built.tileElevById,
        humanFactionId: 'faction_1',
        elapsedSec,
        dt,
        isPaused,
        simulationSpeed: 1,
        enabled: true,
    });

    syncPio(1.0, 0.016, false);
    const posStep0 = readPioneerWorldPos();

    // 推进到第 2 格：单帧绝不瞬移，经连续平滑动画稳定驶抵 route[2] 且绝不折返 route[0]
    state.tacticalTiles.pioneers[0].currentStepIndex = 2;
    state.tacticalTiles.pioneers[0].currentTileId = route[2];
    state.tacticalTiles.pioneers[0].stepProgress = 0.2;
    syncPio(1.016, 0.016, false);
    const posAfterOneFrame = readPioneerWorldPos();
    assert.ok(posAfterOneFrame.distanceTo(posStep0) > 0 && posAfterOneFrame.distanceTo(posStep0) < 1.2, 'single 16ms frame must glide smoothly instead of teleporting');

    // 暂停态下模型必须原地静止
    syncPio(1.5, 0.05, true);
    const posWhilePaused = readPioneerWorldPos();
    assert.ok(posWhilePaused.distanceTo(posAfterOneFrame) < 1e-4, 'unit must stay frozen while simulation is paused');

    for (let f = 0; f < 45; f += 1) {
        syncPio(1.6 + f * 0.05, 0.05, false);
    }
    const posStep2 = readPioneerWorldPos();
    assert.ok(posStep2.distanceTo(posStep0) > 1.0, 'pioneer must advance smoothly to route[2] using currentStepIndex instead of snapping back to route[0]');

    // 进入建省施工阶段，经平滑动画驶抵并锁定在终点 route[3]
    state.tacticalTiles.pioneers[0].status = 'founding';
    state.tacticalTiles.pioneers[0].currentStepIndex = 3;
    state.tacticalTiles.pioneers[0].currentTileId = route[3];
    state.tacticalTiles.pioneers[0].stepProgress = 0;
    state.tacticalTiles.pioneers[0].buildProgress = 0.5;
    for (let f = 0; f < 45; f += 1) {
        syncPio(4.0 + f * 0.05, 0.05, false);
    }
    const posFounding = readPioneerWorldPos();
    assert.ok(
        posFounding.distanceTo(posStep0) > posStep2.distanceTo(posStep0) * 0.6 || originTile.id === targetTile.id,
        'founding pioneer must stay locked at target tile instead of returning to origin',
    );
    unitsLayer.dispose();

    // 运量改变车列和车队的编组，卡车和飞机的尺寸保持恒定。
    const trainLayer = new WebglRailTrainLayer();
    const syncTrains = (railTrains) => {
        state.tacticalTiles.railTrains = railTrains;
        return trainLayer.sync({
            campaignMap: map,
            tacticalTiles: state.tacticalTiles,
            factions: state.factions,
            regionElevById: built.regionElevById,
            tileElevById: built.tileElevById,
            sampleSurfaceElev: built.sampleBorderElev,
            elapsedSec: 1.5,
            dt: 0.016,
            isPaused: false,
            simulationSpeed: 1,
            enabled: true,
        });
    };
    const readScaleNorm = (instMesh, idx) => {
        const m = new THREE.Matrix4();
        const p = new THREE.Vector3();
        const q = new THREE.Quaternion();
        const s = new THREE.Vector3();
        instMesh.getMatrixAt(idx, m);
        m.decompose(p, q, s);
        return s.x;
    };

    // 轻载组 vs 重载组对比
    syncTrains([
        { id: 'r_light', factionId: 'faction_1', transportMode: 'rail', routeTileIds: route, currentStepIndex: 1, stepProgress: 0.5, cargo: { supply: 80, ammunition: 12, fuel: 10, food: 10 } },
        { id: 't_light', factionId: 'faction_1', transportMode: 'road', routeTileIds: route, currentStepIndex: 1, stepProgress: 0.4, cargo: { supply: 70, ammunition: 10, fuel: 10, food: 8 } },
        { id: 'a_light', factionId: 'faction_1', transportMode: 'air', routeTileIds: [route[0], route[3]], flightDistanceTiles: 3, currentStepIndex: 0, stepProgress: 0.5, cargo: { supply: 80, ammunition: 12, fuel: 10, food: 10 } },
    ]);
    const lightRailCars = trainLayer.ammoCarMesh.count + trainLayer.fuelCarMesh.count + trainLayer.foodCarMesh.count;
    const lightTruckCount = trainLayer.roadTruckMesh.count;
    const lightTruckScale = readScaleNorm(trainLayer.roadTruckMesh, 0);
    const lightPlaneScale = readScaleNorm(trainLayer.airPlaneMesh, 0);
    assert.equal(trainLayer.activeRailCount, 1);
    assert.equal(trainLayer.activeRoadCount, 1);
    assert.equal(trainLayer.activeAirCount, 1);
    assert.equal(trainLayer.airShadowMesh.count, 1);

    syncTrains([
        { id: 'r_heavy', factionId: 'faction_1', transportMode: 'rail', routeTileIds: route, currentStepIndex: 1, stepProgress: 0.5, cargo: { supply: 420, ammunition: 80, fuel: 70, food: 65 } },
        { id: 't_heavy', factionId: 'faction_1', transportMode: 'road', routeTileIds: route, currentStepIndex: 1, stepProgress: 0.4, cargo: { supply: 260, ammunition: 45, fuel: 40, food: 38 } },
        { id: 'a_heavy', factionId: 'faction_1', transportMode: 'air', routeTileIds: [route[0], route[3]], flightDistanceTiles: 3, currentStepIndex: 0, stepProgress: 0.5, cargo: { supply: 320, ammunition: 60, fuel: 55, food: 50 } },
    ]);
    const heavyRailCars = trainLayer.ammoCarMesh.count + trainLayer.fuelCarMesh.count + trainLayer.foodCarMesh.count;
    const heavyTruckCount = trainLayer.roadTruckMesh.count;
    const heavyTruckScale = readScaleNorm(trainLayer.roadTruckMesh, 0);
    const heavyPlaneScale = readScaleNorm(trainLayer.airPlaneMesh, 0);

    assert.ok(heavyRailCars > lightRailCars + 2, `heavy rail train (${heavyRailCars} cars) must be longer than light rail train (${lightRailCars} cars)`);
    assert.ok(heavyTruckCount > lightTruckCount, `heavy road convoy (${heavyTruckCount} trucks) must have more trucks than light (${lightTruckCount})`);
    assert.ok(lightTruckScale > 0 && Math.abs(heavyTruckScale - lightTruckScale) < 1e-6);
    assert.ok(lightPlaneScale > 0 && Math.abs(heavyPlaneScale - lightPlaneScale) < 1e-6);

    trainLayer.dispose();
    built.terrainGeom.dispose();
    built.tileSeamGeom.dispose();
    built.borderGeom.dispose();
    built.coastGeom.dispose();
});

test('所有可移动编队彻底零瞬移（跨 >10 单位仍平滑巡航前进）且主城建筑 main_city 实时生成 3D 地标', () => {
    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true },
        { name: 'Red Empire', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'WEBGL-ZERO-TELEPORT-MAIN-CITY',
        pixelSandbox: false,
        regionCount: 30,
        archetype: 'continental',
    });
    const map = state.campaignMap;
    const built = buildTacticalTileWorldGeometry(map);

    // 选取两个距离很远的陆地微地块，测试单位逻辑位移超过旧瞬移阈值 (>9 世界单位) 时仍逐帧平滑前进
    const passableTiles = Object.values(map.tilesById).filter((t) => !isImpassableObstacleTile(t));
    passableTiles.sort((a, b) => a.planeX - b.planeX);
    const leftTile = passableTiles[0];
    const rightTile = passableTiles[passableTiles.length - 1];
    const unit = Object.values(state.totalWarSandbox.entities.byId).find((e) => e.factionId === 'faction_1' && e.metadata?.isFormation);
    assert.ok(unit && leftTile && rightTile);
    state.totalWarSandbox.entities.byId = {
        [unit.id]: {
            ...unit,
            tileId: leftTile.id,
            territoryId: leftTile.stateId,
            missionId: null,
        },
    };
    state.tacticalTiles.pioneers = [];

    const unitsLayer = new WebglUnitsLayer();
    const runSync = (elapsedSec, dt = 0.016) => unitsLayer.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        regionElevById: built.regionElevById,
        tileElevById: built.tileElevById,
        sampleSurfaceElev: built.sampleBorderElev,
        humanFactionId: 'faction_1',
        elapsedSec,
        dt,
        isPaused: false,
        simulationSpeed: 1,
        enabled: true,
    });

    runSync(0.5, 0.016);
    const startPos = unitsLayer.getSmoothedUnitWorldPos(unit.id);
    assert.ok(startPos && Number.isFinite(startPos.wx));

    // 瞬间把目标切换到地图另一端 (> 20 世界单位外)
    state.totalWarSandbox.entities.byId[unit.id].tileId = rightTile.id;
    state.totalWarSandbox.entities.byId[unit.id].territoryId = rightTile.stateId;
    runSync(0.516, 0.016);
    const frame1Pos = unitsLayer.getSmoothedUnitWorldPos(unit.id);
    const step1 = Math.hypot(frame1Pos.wx - startPos.wx, frame1Pos.wz - startPos.wz);
    assert.ok(step1 > 0.005, 'unit must begin moving smoothly toward new target');
    assert.ok(step1 < 1.2, `unit must NEVER teleport across the map in one frame (step1=${step1.toFixed(3)})`);

    // 连续多帧稳定持续前进，且 2D 同步接口返回的 planeX 单调右移
    const plane1 = unitsLayer.getSmoothedUnitPlane(unit.id);
    for (let f = 0; f < 25; f += 1) {
        runSync(0.55 + f * 0.05, 0.05);
    }
    const plane2 = unitsLayer.getSmoothedUnitPlane(unit.id);
    assert.ok(plane2.planeX > plane1.planeX + 0.02, 'smoothed 2D/3D plane coordinate must progress continuously');
    unitsLayer.dispose();

    // 验证 WebglStructuresManager 为新开拓地块的 main_city 渲染独立 3D 主城模型
    const structMgr = new WebglStructuresManager();
    const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);
    state.tacticalTiles.buildingsByTileId = {
        [rightTile.id]: [{ kind: 'civilian_factory', level: 1 }],
    };
    state.tacticalTiles.structureRevision = 10;
    structMgr.sync({
        campaignMap: map,
        territories: state.territories,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        regionElevById: built.regionElevById,
        tileElevById: built.tileElevById,
        theme,
    });
    const baseMainCityMeshes = structMgr.group.children.filter((c) => c?.userData?.buildingKind === 'main_city');
    assert.equal(baseMainCityMeshes.length, 0, 'baseline without main_city must have 0 main_city meshes');

    state.tacticalTiles.buildingsByTileId = {
        [rightTile.id]: [{ kind: 'civilian_factory', level: 1 }],
        [leftTile.id]: [{ kind: 'main_city', level: 1 }],
    };
    state.tacticalTiles.structureRevision = 11;
    structMgr.sync({
        campaignMap: map,
        territories: state.territories,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        regionElevById: built.regionElevById,
        tileElevById: built.tileElevById,
        theme,
    });
    const afterMainCityMeshes = structMgr.group.children.filter((c) => c?.userData?.buildingKind === 'main_city');
    assert.equal(
        afterMainCityMeshes.length,
        3,
        `main_city must render 3 layered InstancedMesh meshes (primary/secondary/accent), got ${afterMainCityMeshes.length}`,
    );
    assert.equal(afterMainCityMeshes[0].count, 1, 'main_city mesh instance count must equal 1');

    structMgr.dispose();
    built.terrainGeom.dispose();
    built.tileSeamGeom.dispose();
    built.borderGeom.dispose();
    built.coastGeom.dispose();
});
