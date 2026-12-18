import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState, START_LOCATION_MODE } from '@silicon-hegemony/core/game/utils.js';
import { getStrategicTheme, STRATEGIC_MAP_THEMES } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { buildTacticalTileWorldGeometry } from '../../src/map-webgl3d/webglTileTerrainBuilder.js';
import { WebglTileBorderEngine } from '../../src/map-webgl3d/webglTileBorderLayer.js';
import { WebglFrontlineLayer } from '../../src/map-webgl3d/webglFrontlineLayer.js';
import { TerritoryGpuStateTexture } from '../../src/map-webgl3d/webglTerritoryShader.js';
import { RAIL_FLOW_STATUS, WebglRailFlowLayer, classifyHexRailCorridorStatus } from '../../src/map-webgl3d/webglRailFlowLayer.js';
import { WebglIndicatorsManager } from '../../src/map-webgl3d/webglIndicatorsLayer.js';
import { MAX_ZOOM_PERCENT, MIN_ZOOM_PERCENT, WebglSandtableCamera } from '../../src/map-webgl3d/WebglSandtableCamera.js';
import { WebglDynamicFrontlineEngine } from '../../src/map-webgl3d/webglDynamicFrontlineEngine.js';
import { WebglRailTrainLayer } from '../../src/map-webgl3d/webglRailTrainLayer.js';
import { dispatchRailSupplyTrain } from '@silicon-hegemony/core/game/tactical/tacticalRailLogistics.js';

test('buildTacticalTileWorldGeometry 与 WebglTileBorderEngine 为路线 A 生成无缝微地块网格与分类矢量国界战线', () => {
    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true },
        { name: 'Red Empire', isHuman: false },
        { name: 'Green Pact', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'WEBGL-ROUTE-A-1',
        regionCount: 36,
        archetype: 'continental',
    });

    const map = state.campaignMap;
    assert.ok(map.tileCount >= 180, `expected fine tactical tiles, got ${map.tileCount}`);

    const built = buildTacticalTileWorldGeometry(map);
    assert.equal(map.tileShape, 'hex');
    assert.equal(built.tileIds.length, map.tileCount);
    assert.ok(built.terrainGeom.getAttribute('position').count > map.tileCount * 6);
    assert.ok(built.terrainGeom.getAttribute('aRegionIndex').count === built.terrainGeom.getAttribute('position').count);
    assert.ok(built.tileSeamGeom.getAttribute('position').count > 0, 'expected subtle intra-state tile seam geometry');
    assert.ok(built.borderGeom.getAttribute('position').count > 0, 'expected macro state border geometry');
    assert.ok(built.coastGeom.getAttribute('position').count > 0, 'expected coastline geometry');

    // 验证高度采样器对所有微地块与真实矢量边界中点均返回有限值
    for (let i = 0; i < Math.min(20, built.tileIds.length); i += 1) {
        const tid = built.tileIds[i];
        assert.ok(Number.isFinite(built.tileElevById[tid]));
    }
    for (let i = 0; i < Math.min(20, map.tileBorders.length); i += 1) {
        const b = map.tileBorders[i];
        const mx = (b.a[0] + b.b[0]) * 0.5;
        const my = (b.a[1] + b.b[1]) * 0.5;
        assert.ok(Number.isFinite(built.sampleBorderElev(mx, my)));
    }

    // 构造一对交战敌对相邻格并验证矢量战线引擎正确分类为 active_combat / war_standoff / neutral_national
    const f1Tiles = map.tileIds.filter((tid) => state.tacticalTiles.ownerByTileId[tid] === 'faction_1');
    const borderPair = map.tileBorders.find((b) => {
        const oa = state.tacticalTiles.ownerByTileId[b.leftId];
        const ob = state.tacticalTiles.ownerByTileId[b.rightId];
        return (oa === 'faction_1' && ob && ob !== 'faction_1') || (ob === 'faction_1' && oa && oa !== 'faction_1');
    }) || map.tileBorders.find((b) => {
        const oa = state.tacticalTiles.ownerByTileId[b.leftId];
        const ob = state.tacticalTiles.ownerByTileId[b.rightId];
        return (oa === 'faction_1' && !ob) || (ob === 'faction_1' && !oa);
    });
    assert.ok(f1Tiles.length > 0 && borderPair, 'expected faction_1 frontier border');

    const enemyTileId = state.tacticalTiles.ownerByTileId[borderPair.leftId] === 'faction_1'
        ? borderPair.rightId
        : borderPair.leftId;
    const friendlyTileId = enemyTileId === borderPair.leftId ? borderPair.rightId : borderPair.leftId;
    state.tacticalTiles.ownerByTileId[enemyTileId] = 'faction_2';
    state.tacticalTiles.combatByTileId[enemyTileId] = {
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        sourceTileIds: [friendlyTileId],
        progress: 0.42,
        momentum: 0.35,
    };
    state.tacticalTiles.revision = 99;

    const borderEngine = new WebglTileBorderEngine(map, built.tileElevById, built.sampleBorderElev);
    borderEngine.sync({
        tacticalTiles: state.tacticalTiles,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        diplomaticTies: { faction_1: { faction_2: { type: 'WAR' } } },
        coalitionTarget: null,
    });

    assert.ok(borderEngine.activeFrontLines.length > 0, 'expected stitched active_combat ribbon');
    assert.ok(borderEngine.staticHostileLines.length > 0, 'expected stitched static border ribbons');
    assert.ok(borderEngine.revision >= 1, 'expected borderEngine revision bump on sync');
    assert.equal(
        borderEngine.getAllFrontlineCurves().length,
        borderEngine.activeFrontLines.length + borderEngine.staticHostileLines.length,
    );
    assert.equal(borderEngine.activeFrontLines[0].borderStyle, 'active_combat');
    const staticStyles = new Set(borderEngine.staticHostileLines.map((s) => s.borderStyle));
    assert.ok(
        staticStyles.has('neutral_national') || staticStyles.has('peace_national') || staticStyles.has('war_standoff'),
        `expected frontier/border ribbons, got ${[...staticStyles].join(',')}`,
    );

    // 回归防线：验证 WebglFrontlineLayer 与无光栅 regionGrid 的 WebglTileBorderEngine 联合同步不会抛出空指针异常，且真实发射战线丝带
    const frontlineLayer = new WebglFrontlineLayer();
    const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);
    const renderedRibbons = frontlineLayer.sync({
        fieldEngine: borderEngine,
        regionElevById: built.tileElevById,
        theme,
        elapsedSec: 0.5,
        detailScale: 1,
        mapMode: 'POLITICAL',
    });
    assert.ok(renderedRibbons > 0, `expected WebglFrontlineLayer to render tactical ribbons, got ${renderedRibbons}`);
    frontlineLayer.dispose();

    // 验证 GPU 状态纹理可在路线 A 模式下为每个微地块写入主权与交火进度
    const stateTex = new TerritoryGpuStateTexture(built.tileIds, { isTacticalTileMode: true });
    stateTex.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        mapMode: 'POLITICAL',
        hoveredTileId: enemyTileId,
    });
    const enemyIdx = built.tileIds.indexOf(enemyTileId);
    const r0Alpha = stateTex.data[enemyIdx * 4 + 3];
    const r1Alpha = stateTex.data[(stateTex.texWidth + enemyIdx) * 4 + 3];
    assert.equal(r0Alpha, 255, 'owned tile should have solid owner flag in row 0');
    assert.ok(r1Alpha > 80, `active combat tile should encode progress in row 1 alpha, got ${r1Alpha}`);

    built.terrainGeom.dispose();
    built.tileSeamGeom.dispose();
    built.borderGeom.dispose();
    built.coastGeom.dispose();
    stateTex.dispose();
});

test('六角格铁路流光按 tilePath 逐格检测切断，且移动/突击/补给 3D 箭头严格沿相邻六边形步进', () => {
    const state = createInitialGameState([
        { name: 'Hex Blue', isHuman: true },
        { name: 'Hex Red', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'WEBGL-HEX-RAIL-ARROW',
        regionCount: 36,
        archetype: 'continental',
    });
    const map = state.campaignMap;
    const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);

    // 1. 验证铁路走廊严格具备陆地相邻 tilePath，且中段任意六角格被敌军夺取即变为 SEVERED
    const rail = map.rails.find((r) => Array.isArray(r.tilePath) && r.tilePath.length >= 3);
    assert.ok(rail, 'expected at least one multi-hex rail corridor');
    rail.tilePath.forEach((tid) => {
        state.tacticalTiles.ownerByTileId[tid] = 'faction_1';
    });
    state.territories[rail.fromId].owner = 'faction_1';
    state.territories[rail.fromId].is_supplied = true;
    state.territories[rail.toId].owner = 'faction_1';
    state.territories[rail.toId].is_supplied = true;

    const healthyStatus = classifyHexRailCorridorStatus(rail, state.territories, state.tacticalTiles);
    assert.equal(healthyStatus.status, RAIL_FLOW_STATUS.FLOWING);

    // 敌军截断铁路中段单块六角格
    const midTile = rail.tilePath[Math.floor(rail.tilePath.length / 2)];
    state.tacticalTiles.ownerByTileId[midTile] = 'faction_2';
    const cutStatus = classifyHexRailCorridorStatus(rail, state.territories, state.tacticalTiles);
    assert.equal(cutStatus.status, RAIL_FLOW_STATUS.SEVERED, 'capturing a mid-corridor hex must sever rail flow');

    const railLayer = new WebglRailFlowLayer();
    const segCount = railLayer.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        theme,
        elapsedSec: 1.0,
        enabled: true,
    });
    assert.equal(segCount, state.tacticalTiles.railEdges.length);
    railLayer.dispose();

    // 2. 验证 MOVE_TO_TILE / ASSAULT_TILE 箭头均产出严格相邻的六角格路径 routeIds（动态铁路模式下 SUPPLY_CONVOY 由实体专列渲染不再画绿线）
    const mgr = new WebglIndicatorsManager();
    const startTile = rail.tilePath[0];
    const endTile = rail.tilePath[rail.tilePath.length - 1];
    const adjTarget = (map.tileAdjacencyById[endTile] || []).find((nb) => nb !== rail.tilePath[rail.tilePath.length - 2]) || endTile;
    const count = mgr.sync({
        campaignMap: map,
        factions: state.factions,
        territories: state.territories,
        tacticalTiles: state.tacticalTiles,
        sandbox: {
            entities: { byId: {} },
            missions: {
                byId: {
                    m_move: {
                        id: 'm_move',
                        type: 'MOVE_TO_TILE',
                        status: 'running',
                        factionId: 'faction_1',
                        sourceTerritoryIds: [rail.fromId],
                        targetTerritoryId: rail.toId,
                        assignedEntityIds: ['u1'],
                        metadata: {
                            originTileId: startTile,
                            targetTileId: endTile,
                            unitPathsById: { u1: rail.tilePath },
                        },
                    },
                    m_assault: {
                        id: 'm_assault',
                        type: 'ASSAULT_TILE',
                        status: 'running',
                        factionId: 'faction_1',
                        sourceTerritoryIds: [rail.fromId],
                        targetTerritoryId: map.tilesById[adjTarget].stateId,
                        assignedEntityIds: ['u2'],
                        metadata: {
                            originTileId: startTile,
                            targetTileId: adjTarget,
                            unitPathsById: { u2: rail.tilePath },
                        },
                    },
                    m_supply: {
                        id: 'm_supply',
                        type: 'SUPPLY_CONVOY',
                        status: 'running',
                        factionId: 'faction_1',
                        sourceTerritoryIds: [rail.fromId],
                        targetTerritoryId: rail.toId,
                    },
                },
            },
        },
        theme,
        elapsedSec: 1.0,
    });
    assert.equal(count, 2, 'dynamic rail mode renders MOVE/ASSAULT arrows and replaces green SUPPLY_CONVOY arrows with 3D rail trains');
    const summary = mgr.getDebugSummary();
    summary.arrows.forEach((arrow) => {
        assert.equal(arrow.isGroundedPath, true, `arrow ${arrow.id} must be grounded hex path`);
        assert.ok(Array.isArray(arrow.routeIds) && arrow.routeIds.length >= 2, `arrow ${arrow.id} must have hex routeIds`);
        for (let i = 0; i < arrow.routeIds.length - 1; i += 1) {
            assert.ok(
                (map.tileAdjacencyById[arrow.routeIds[i]] || []).includes(arrow.routeIds[i + 1]),
                `arrow ${arrow.id} step ${arrow.routeIds[i]} -> ${arrow.routeIds[i + 1]} must be adjacent hexes`,
            );
        }
    });
    mgr.dispose();
});

test('六角格选中高亮、按微地块分色的补给/军事视图、共享铁路边去重与相机自动适配均准确生效', () => {
    const state = createInitialGameState([
        { name: 'Hex Blue', isHuman: true },
        { name: 'Hex Red', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'WEBGL-HEX-POLISH-VIEW',
        regionCount: 36,
        archetype: 'continental',
    });
    const map = state.campaignMap;
    const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);

    // 1. selectedTileId 在 GPU 状态纹理 row2.r 写入精确选中标志（不误染同省其他微地块）
    const f1State = Object.values(map.regionsById).find((r) => (r.tileIds?.length || 0) >= 2 && state.territories[r.id]?.owner === 'faction_1');
    assert.ok(f1State);
    const chosenTileId = f1State.tileIds[0];
    const siblingTileId = f1State.tileIds[1];
    const stateTex = new TerritoryGpuStateTexture(map.tileIds, { isTacticalTileMode: true });
    stateTex.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        mapMode: 'POLITICAL',
        selectedTerritoryId: f1State.id,
        selectedTileId: chosenTileId,
    });
    const chosenIdx = map.tileIds.indexOf(chosenTileId);
    const siblingIdx = map.tileIds.indexOf(siblingTileId);
    const r3Offset = stateTex.texWidth * 3;
    assert.equal(stateTex.data[(r3Offset + chosenIdx) * 4 + 3] & 1, 1, 'selectedTileId must set selected bit in row3.a');
    assert.equal(stateTex.data[(r3Offset + siblingIdx) * 4 + 3] & 1, 0, 'sibling hex in same state should not have selected bit set');

    // 2. MILITARY 视图下有工事或驻军的微地块与无驻军微地块颜色产生区分
    state.tacticalTiles.fortByTileId[chosenTileId] = 3;
    state.tacticalTiles.structureRevision = (state.tacticalTiles.structureRevision || 0) + 1;
    stateTex.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        mapMode: 'MILITARY',
        selectedTerritoryId: f1State.id,
        selectedTileId: chosenTileId,
    });
    const milR3 = stateTex.data[(r3Offset + chosenIdx) * 4];
    const milG3 = stateTex.data[(r3Offset + chosenIdx) * 4 + 1];
    assert.ok(milR3 + milG3 > 0, 'MILITARY map mode should tint fortified hex in row3');
    stateTex.dispose();

    // 3. WebglRailFlowLayer 仅绘制动态建成的铁路边且去重、带道岔枢纽圆盘
    const railLayer = new WebglRailFlowLayer();
    const validCorridors = railLayer.sync({
        campaignMap: map,
        territories: state.territories,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        tacticalTiles: state.tacticalTiles,
        theme,
        elapsedSec: 0.5,
        enabled: true,
    });
    assert.equal(validCorridors, state.tacticalTiles.railEdges.length);
    if (state.tacticalTiles.railEdges.length > 0) {
        assert.equal(railLayer.hexEdgeRecords.length, state.tacticalTiles.railEdges.length, 'rail layer must deduplicate built dynamic rail edges');
        assert.ok(railLayer.hubNodesMesh, 'rail junctions/hubs should render turnout node discs');
    }
    railLayer.dispose();

    // 4. WebglSandtableCamera.fitMapBounds 对紧凑岛国自动拉近并居中，resetView 保留该最佳视角
    const cam = new WebglSandtableCamera(16 / 10);
    cam.fitMapBounds(0.35, 0.65, 0.35, 0.65, { immediate: true });
    assert.ok(cam.distance < 100, `compact map should auto-zoom closer than 100, got ${cam.distance}`);
    const fittedDist = cam.distance;
    cam.zoomByPercent(-30);
    cam.resetView();
    assert.equal(cam.destDistance, fittedDist, 'resetView should return to map-fitted distance');

    // 5. WebglSandtableCamera 放大/缩小真实倍率与上下限严格对齐（不再卡死 500% 却继续拉近）
    const zoomCam = new WebglSandtableCamera(16 / 10);
    assert.equal(zoomCam.getZoomPercent(), 100);
    for (let i = 0; i < 40; i += 1) {
        zoomCam.zoomByPercent(12);
    }
    for (let i = 0; i < 80; i += 1) {
        zoomCam.step(0.05);
    }
    assert.equal(zoomCam.getZoomPercent(), MAX_ZOOM_PERCENT, 'max zoom display must match the camera limit');
    assert.equal(zoomCam.isAtMaxZoom(), true, 'camera must report atMaxZoom once reaching MAX_ZOOM_PERCENT');
    const clampedMinDist = zoomCam.destDistance;
    assert.ok(Math.abs(clampedMinDist - 152 / 64) < 0.001, 'a larger map preserves the close inspection distance');
    assert.equal(zoomCam.zoomByPercent(12), false, 'clicking + beyond max zoom must be rejected');
    assert.equal(zoomCam.zoomAtNdc(1.2, 0.1, -0.1), false, 'wheel zoom-in beyond max zoom must be rejected');
    assert.equal(zoomCam.destDistance, clampedMinDist, 'destDistance must not decrease past MAX_ZOOM_PERCENT');

    // 在上限处点一次 - 应立即回落，不存在“空点多次才开始变小”的死区
    assert.equal(zoomCam.zoomByPercent(-12), true, 'single zoom-out from max zoom must take effect immediately');
    assert.equal(zoomCam.isAtMaxZoom(), false, 'atMaxZoom must clear immediately after zooming out once');
    for (let i = 0; i < 80; i += 1) {
        zoomCam.step(0.05);
    }
    assert.ok(zoomCam.getZoomPercent() < MAX_ZOOM_PERCENT, `expected zoom < ${MAX_ZOOM_PERCENT} after one -, got ${zoomCam.getZoomPercent()}`);

    // 缩小到下限也必须严格对齐 MIN_ZOOM_PERCENT 且禁止继续缩小
    const zoomSteps = Math.ceil(Math.log(MAX_ZOOM_PERCENT / MIN_ZOOM_PERCENT) / Math.log(1.12));
    for (let i = 0; i < zoomSteps; i += 1) {
        zoomCam.zoomByPercent(-12);
    }
    for (let i = 0; i < 80; i += 1) {
        zoomCam.step(0.05);
    }
    assert.equal(zoomCam.getZoomPercent(), MIN_ZOOM_PERCENT, 'min zoom display must match MIN_ZOOM_PERCENT');
    assert.equal(zoomCam.isAtMinZoom(), true, 'camera must report atMinZoom once reaching MIN_ZOOM_PERCENT');
    assert.equal(zoomCam.zoomByPercent(-12), false, 'clicking - beyond min zoom must be rejected');
});

test('路线 1 WebglDynamicFrontlineEngine 统一渲染微地块与宏观进攻连续动态战线，且 WebglRailTrainLayer 驱动 3D 补给专列动画', () => {
    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true },
        { name: 'Red Empire', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'WEBGL-DYNAMIC-FRONTLINE-TRAIN',
        pixelSandbox: false,
        regionCount: 36,
        archetype: 'continental',
    });
    const map = state.campaignMap;
    const built = buildTacticalTileWorldGeometry(map);

    // 模拟截图中的场景：faction_1 对相邻中立省发起传统宏观 ASSAULT_TERRITORY (12%)，tacticalTiles.combatByTileId 为空
    const neutralBorderReg = Object.values(map.regionsById).find((reg) => (
        !state.territories[reg.id]?.owner
        && (reg.tileIds || []).some((tid) => (map.tileAdjacencyById[tid] || []).some((nb) => state.tacticalTiles.ownerByTileId[nb] === 'faction_1'))
    ));
    assert.ok(neutralBorderReg, 'expected a neutral border region adjacent to faction_1');
    state.totalWarSandbox.occupation.byTerritoryId[neutralBorderReg.id] = {
        territoryId: neutralBorderReg.id,
        controllerFactionId: null,
        status: 'contested',
        contested: true,
        progressByFactionId: { faction_1: 0.28 },
        frontTrend: 'advancing',
    };

    const engine = new WebglDynamicFrontlineEngine(map, built.tileElevById, built.sampleBorderElev);
    const updated = engine.sync({
        tacticalTiles: state.tacticalTiles,
        factions: state.factions,
        sandbox: state.totalWarSandbox,
        elapsedSec: 1.0,
    });
    assert.equal(updated, true);
    assert.ok(engine.activeFrontLines.length > 0, 'macro ASSAULT_TERRITORY must produce active dynamic curved frontlines');
    assert.ok(engine.staticHostileLines.length > 0, 'static national frontiers must produce smooth curved borders');
    const frontMeta = engine.activeFrontMetaByTerritoryId.get(`${neutralBorderReg.id}|faction_1`)
        || engine.activeFrontMetaByTerritoryId.get(neutralBorderReg.id);
    assert.ok(frontMeta && Array.isArray(frontMeta.curveSamples) && frontMeta.curveSamples.length >= 2, 'active frontline must export curveSamples so assaulting unit cards anchor strictly on the curved frontline');
    assert.ok(Array.isArray(frontMeta.anchorPlane) && frontMeta.anchorPlane.length === 2, 'active frontline must export anchorPlane for combat bubble');
    const nonZeroTex = engine.texData.some((v, idx) => (idx % 4 === 3) && v > 0);
    assert.equal(nonZeroTex, true, 'continuous 2x sovereignty texture must contain owned/advancing alpha pixels');
    engine.dispose();

    // 验证 3D 补给专列在已建成铁路上渲染机车与三节编组货厢，且在离散 1s 逻辑 tick 间隙保持 60fps 匀速徐徐前行不顿挫
    const f1RailTiles = Object.keys(state.tacticalTiles.railByTileId).filter((tid) => state.tacticalTiles.ownerByTileId[tid] === 'faction_1');
    assert.ok(f1RailTiles.length >= 2, 'faction_1 should start with at least a 2-tile starter railway');
    const dispatchRes = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: f1RailTiles[0],
        targetTileId: f1RailTiles[f1RailTiles.length - 1],
        nowMs: 1000,
    });
    assert.equal(dispatchRes.ok, true, `expected starter railway train dispatch to succeed: ${dispatchRes.error}`);

    const trainLayer = new WebglRailTrainLayer();
    const activeTrains = trainLayer.sync({
        campaignMap: map,
        tacticalTiles: state.tacticalTiles,
        factions: state.factions,
        regionElevById: built.regionElevById,
        tileElevById: built.tileElevById,
        sampleSurfaceElev: built.sampleBorderElev,
        elapsedSec: 1.0,
        dt: 0.016,
        isPaused: false,
        simulationSpeed: 1,
        enabled: true,
    });
    assert.equal(activeTrains, 1);
    assert.equal(trainLayer.locoMesh.count, 1);
    assert.equal(trainLayer.ammoCarMesh.count, 1);
    assert.equal(trainLayer.fuelCarMesh.count, 1);
    assert.equal(trainLayer.foodCarMesh.count, 1);

    // 连续 30 帧（0.48s）内不推演逻辑 tick，列车仍应保持稳定匀速推进而非停顿等待下一次 tick
    const motion = trainLayer._motionByTrainId.get(dispatchRes.train.id);
    assert.ok(motion);
    const arcSamples = [motion.visualArc];
    for (let f = 1; f <= 30; f += 1) {
        trainLayer.sync({
            campaignMap: map,
            tacticalTiles: state.tacticalTiles,
            factions: state.factions,
            regionElevById: built.regionElevById,
            tileElevById: built.tileElevById,
            sampleSurfaceElev: built.sampleBorderElev,
            elapsedSec: 1.0 + f * 0.016,
            dt: 0.016,
            isPaused: false,
            simulationSpeed: 1,
            enabled: true,
        });
        arcSamples.push(motion.visualArc);
    }
    const stepDeltas = [];
    for (let k = 1; k < arcSamples.length; k += 1) {
        stepDeltas.push(arcSamples[k] - arcSamples[k - 1]);
    }
    assert.ok(stepDeltas.every((d) => d > 0), 'train must glide smoothly every frame between discrete logic ticks without stalling');
    const maxD = Math.max(...stepDeltas);
    const minD = Math.min(...stepDeltas);
    assert.ok(maxD / Math.max(1e-6, minD) < 1.35, `train velocity between frames should stay steady (ratio=${(maxD / minD).toFixed(2)})`);

    // 暂停状态下列车应平稳静止在原位
    const arcBeforePause = motion.visualArc;
    trainLayer.sync({
        campaignMap: map,
        tacticalTiles: state.tacticalTiles,
        factions: state.factions,
        regionElevById: built.regionElevById,
        tileElevById: built.tileElevById,
        sampleSurfaceElev: built.sampleBorderElev,
        elapsedSec: 2.0,
        dt: 0.016,
        isPaused: true,
        simulationSpeed: 1,
        enabled: true,
    });
    assert.equal(motion.visualArc, arcBeforePause, 'paused game must freeze train cleanly in place');
    trainLayer.dispose();
});
