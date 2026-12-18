import test from 'node:test';
import assert from 'node:assert/strict';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { buildProceduralCampaignGameState } from '@silicon-hegemony/core/game/campaignMap/campaignGameInitializer.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import {
    createVoxelAaBundle,
    createVoxelArtilleryBundle,
    createVoxelCaptainBundle,
    createVoxelCivilianBundle,
    createVoxelMgTrooperBundle,
    createVoxelMilitiaBundle,
    createVoxelPioneerBundle,
    createVoxelRiflemanBundle,
    createVoxelTankBundle,
    createVoxelWorkerBundle,
} from '../src/map-webgl3d/webglVoxelGeometries.js';
import { WebglVoxelUnitsLayer } from '../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { WebglProjectilesLayer } from '../src/map-webgl3d/webglProjectilesLayer.js';
import { WebglVolumetricVfxLayer } from '../src/map-webgl3d/webglVolumetricVfxLayer.js';
import { WebglRibbonTrailsLayer } from '../src/map-webgl3d/webglRibbonTrailsLayer.js';
import { WebglSandboxConvoysLayer } from '../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { WebglWorldSitesLayer, getSiteDeterministicYaw } from '../src/map-webgl3d/webglWorldSitesLayer.js';
import { WebglFootpathLayer } from '../src/map-webgl3d/webglFootpathLayer.js';
import { computeAircraftFlightPose } from '../src/map-webgl3d/webglAircraftMotion.js';
import { IMPACT_KINDS } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';
import * as THREE from 'three';
import { buildContinuousPixelSandboxGeometry } from '../src/map-webgl3d/webglContinuousTerrainBuilder.js';
import { buildCivTerrainProps } from '../src/map-webgl3d/webglTerrainPropsBuilder.js';
import { worldToPlane } from '../src/map-webgl3d/webglSandtableLayout.js';
import { LIMB_IDS, evaluateVoxelLimbTransform } from '../src/assets/rigAssetCatalog.js';

test('a corps standard is attached to an existing soldier and transfers when the appointment changes', (t) => {
    const sim = new BattlefieldSimulation({ capacity: 16 });
    const factionId = 'blue';
    const squad = [BATTLEFIELD_ROLES.RIFLEMAN, BATTLEFIELD_ROLES.MG_TROOPER];
    const [captainIdx, successor] = squad.map((role, i) => sim.spawnUnit({
        factionId, role, eraIndex: 3, x: 0.51 - i * 0.015, y: 0.5, exactPosition: true,
    }));
    const corps = { id: 1, factionId, captainIdx, captainUid: sim.unitUid[captainIdx], state: 'advancing' };
    sim.corpsById.set(corps.id, corps);
    for (const i of [captainIdx, successor]) sim.corpsId[i] = corps.id;
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const params = { battlefieldSim: sim, factions: { blue: { color: '#38bdf8' } }, sampleSurfaceElev: () => 0.45 };
    const pole = layer.group.getObjectByName('corps-standard-poles');
    const flag = layer.group.getObjectByName('corps-standard-cloth');
    const position = new THREE.Vector3();
    const matrix = new THREE.Matrix4();
    const body = new THREE.Matrix4();
    function assertFlagOn(role) {
        assert.equal(pole.count, 1);
        assert.equal(flag.count, 1);
        pole.getMatrixAt(0, matrix);
        position.setFromMatrixPosition(matrix);
        const bucket = layer.getUnitBucket(role, 3);
        assert.equal(bucket.liveCount, 1);
        bucket.hullMesh.getMatrixAt(0, body);
        const rotation = new THREE.Matrix4().extractRotation(body);
        const expected = new THREE.Vector3(-0.18, 1.03, -0.26).multiplyScalar(metresToWorld(1))
            .applyMatrix4(rotation).add(new THREE.Vector3().setFromMatrixPosition(body));
        assert.ok(position.distanceTo(expected) < 1e-5);
    }
    layer.sync(params);
    assertFlagOn(squad[0]);
    sim.killUnit(captainIdx, -1);
    layer.sync(params);
    assert.equal(corps.captainIdx, successor);
    assert.equal(sim.role[successor], squad[1]);
    assertFlagOn(squad[1]);
});

test('WebGL Phase 1: builds all 7 3D voxel unit geometry bundles with valid vertex attributes', () => {
    const bundles = [
        createVoxelRiflemanBundle(),
        createVoxelMgTrooperBundle(),
        createVoxelTankBundle(),
        createVoxelArtilleryBundle(),
        createVoxelAaBundle(),
        createVoxelPioneerBundle(),
        createVoxelCaptainBundle(),
    ];
    bundles.forEach((b) => {
        assert.ok(b.hull.getAttribute('position').count > 0);
        assert.ok(b.accent.getAttribute('position').count > 0);
        assert.ok(b.dark.getAttribute('position').count > 0);
        b.hull.dispose();
        b.accent.dispose();
        b.dark.dispose();
    });
});

test('WebGL Phase 1: builds continuous organic terrain and renders 600+ voxel units via InstancedMesh', () => {
    const state = buildProceduralCampaignGameState(
        [
            { name: 'Red', isHuman: true },
            { name: 'Blue', isHuman: false },
            { name: 'Green', isHuman: false },
            { name: 'Gold', isHuman: false },
        ],
        { mapSeed: 'WEBGL-VOXEL-01', regionCount: 48, pixelSandbox: true },
        {},
        {},
    );

    const built = buildContinuousPixelSandboxGeometry(state.campaignMap);
    assert.ok(built.terrainGeom.getAttribute('position').count > 1000);
    assert.ok(built.coastGeom.getAttribute('position').count > 100);
    const hCenter = built.sampleBorderElev(0.5, 0.5);
    assert.equal(Number.isFinite(hCenter), true);

    const sim = new BattlefieldSimulation({ seed: 2026 });
    sim.seedInitialArmies(state);
    const fIds = Object.keys(state.factions);
    fIds.forEach((fid) => {
        const anchors = sim._collectFactionCityAnchors(state, fid);
        if (!anchors.length) return;
        for (let k = 0; k < 110; k += 1) {
            sim.spawnUnit({
                factionId: fid,
                role: k % 6 === 0 ? BATTLEFIELD_ROLES.TANK : BATTLEFIELD_ROLES.RIFLEMAN,
                x: anchors[0][0] + ((k % 9) - 4) * 0.0025,
                y: anchors[0][1] + (Math.floor(k / 9) - 4) * 0.0025,
                campaignMap: state.campaignMap,
            });
        }
    });
    assert.ok(sim.activeCount >= 600);

    const capId = Object.keys(state.territories).find((tid) => state.territories[tid].owner === 'faction_1' && state.territories[tid].is_capital);
    const capReg = state.campaignMap.regionsById[capId];
    sim.issueAssaultOrder(state, 'faction_1', Math.min(0.9, capReg.planeX + 0.05), Math.min(0.9, capReg.planeY + 0.03));
    sim.advance(0.15, state);

    const layer = new WebglVoxelUnitsLayer();
    const rendered = layer.sync({
        battlefieldSim: sim,
        factions: state.factions,
        sampleSurfaceElev: built.sampleBorderElev,
        detailScale: 1.0,
        elapsedSec: 1.25,
        enabled: true,
    });
    const embarked = sim.embarkedFerryId.reduce((count, carrier, index) => count + Number(carrier >= 0 && sim.alive[index]), 0);
    assert.ok(embarked > 0);
    assert.equal(rendered, sim.activeCount - embarked);
    assert.ok(layer.rallyRingMesh.count >= 1);

    layer.dispose();
    built.terrainGeom.dispose();
    built.borderGeom.dispose();
    built.coastGeom.dispose();
});

test('paused unit rendering refreshes positions and terrain elevation after sandbox edits', () => {
    const sim = new BattlefieldSimulation({ seed: 73 });
    const idx = sim.spawnUnit({ factionId: 'blue', x: 0.5, y: 0.5, eraIndex: 3 });
    const layer = new WebglVoxelUnitsLayer();
    const params = { battlefieldSim: sim, factions: { blue: { color: '#38bdf8' } }, isPaused: true, sampleSurfaceElev: () => 0.65 };
    const position = () => {
        const matrix = new THREE.Matrix4();
        layer.buckets[BATTLEFIELD_ROLES.RIFLEMAN].hullMesh.getMatrixAt(0, matrix);
        return new THREE.Vector3().setFromMatrixPosition(matrix);
    };
    try {
        assert.equal(layer.sync(params), 1);
        layer.sync(params);
        const before = position();
        sim.moveUnitForSandbox(idx, 0.54, 0.5);
        sim.refreshAfterSandboxEdit({ factions: params.factions });
        assert.equal(layer.sync(params), 1);
        const moved = position();
        assert.ok(moved.x > before.x + 1);
        assert.equal(sim.stepCount, 0);
        layer.sync({ ...params, sampleSurfaceElev: () => 1.65 });
        assert.ok(position().y > moved.y + 0.9);
        const added = sim.spawnUnit({ factionId: 'blue', role: BATTLEFIELD_ROLES.ARTILLERY, x: 0.52, y: 0.5, eraIndex: 1 });
        sim.refreshAfterSandboxEdit({ factions: params.factions });
        assert.equal(layer.sync(params), 2);
        assert.equal(layer.ancientBuckets[BATTLEFIELD_ROLES.ARTILLERY].hullMesh.count, 1);
        assert.equal(layer._spawnAge[added], 1);
    } finally {
        layer.dispose();
    }
});

test('WebGL Phase 2: renders live physical projectiles, artillery blasts, resupply rings, and cargo-scaled tri-modal convoys', () => {
    const state = buildProceduralCampaignGameState(
        [
            { name: 'Red', isHuman: true },
            { name: 'Blue', isHuman: false },
        ],
        { mapSeed: 'WEBGL-PHASE2-FX-01', regionCount: 36, pixelSandbox: true },
        {},
        {},
    );
    const sim = new BattlefieldSimulation({ seed: 202609 });
    sim.seedInitialArmies(state);

    // Fire 1 rifle tracer, 1 tank AP shell, 1 parabolic artillery shell + 2 impacts (blast + resupply)
    sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        factionIdx: 0,
        startX: 0.42,
        startY: 0.45,
        targetX: 0.46,
        targetY: 0.46,
    });
    sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.TANK,
        factionIdx: 0,
        startX: 0.42,
        startY: 0.46,
        targetX: 0.47,
        targetY: 0.46,
    });
    sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARTILLERY,
        factionIdx: 0,
        startX: 0.40,
        startY: 0.45,
        targetX: 0.48,
        targetY: 0.47,
    });
    sim.projectiles.spawnImpact({
        kind: IMPACT_KINDS.ARTILLERY_BLAST,
        factionIdx: 0,
        x: 0.48,
        y: 0.47,
        duration: 0.8,
        radius: 0.018,
    });
    sim.projectiles.spawnImpact({
        kind: IMPACT_KINDS.RESUPPLY,
        factionIdx: 0,
        x: 0.41,
        y: 0.45,
        duration: 0.9,
        radius: 0.015,
    });

    const projLayer = new WebglProjectilesLayer();
    const renderedProj = projLayer.sync({
        battlefieldSim: sim,
        sampleSurfaceElev: () => 0.4,
        enabled: true,
    });
    assert.equal(renderedProj, 3);
    assert.equal(projLayer.tracerMesh.count, 1);
    assert.equal(projLayer.shellMesh.count, 2);
    assert.ok(projLayer.renderedImpacts >= 2);
    assert.equal(projLayer.ringMesh, undefined, 'circular ringMesh must be completely removed');
    projLayer.dispose();

    // Seed 3 convoys (road truck, rail train with cargoScale=2.0, air cargo plane with cargoScale=1.6)
    sim.convoys = [
        { id: 1, factionId: 'faction_1', mode: 'road', cargoScale: 1.0, x: 0.42, y: 0.45, yaw: 0.4 },
        { id: 2, factionId: 'faction_1', mode: 'rail', cargoScale: 2.0, x: 0.44, y: 0.46, yaw: 0.8 },
        { id: 3, factionId: 'faction_2', mode: 'air', cargoScale: 1.6, x: 0.52, y: 0.48, yaw: -0.6 },
    ];
    const convoyLayer = new WebglSandboxConvoysLayer();
    const renderedConvoys = convoyLayer.sync({
        battlefieldSim: sim,
        factions: state.factions,
        sampleSurfaceElev: () => 0.4,
        elapsedSec: 1.5,
        enabled: true,
    });
    assert.equal(renderedConvoys, 3);
    assert.equal(convoyLayer.truckMesh.count, 1);
    assert.equal(convoyLayer.trainMesh.count, 1);
    assert.equal(convoyLayer.planeMesh.count, 1);
    convoyLayer.dispose();
});

test('WebGL Polish: units are 50% miniature scale and double-buffer interpolate smoothly across sub-steps', () => {
    const state = buildProceduralCampaignGameState(
        [
            { name: 'Red', isHuman: true },
            { name: 'Blue', isHuman: false },
        ],
        { mapSeed: 'WEBGL-SMOOTH-60FPS-01', regionCount: 36, pixelSandbox: true },
        {},
        {},
    );
    const sim = new BattlefieldSimulation({ seed: 202612 });
    const uIdx = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.TANK,
        x: 0.45,
        y: 0.45,
        campaignMap: state.campaignMap,
    });
    assert.ok(uIdx >= 0);

    // Simulate one fixed step and verify prev -> curr double-buffer interpolation moves monotonically across alpha=0..0.5..0.95
    sim.prevX[uIdx] = 0.45;
    sim.prevY[uIdx] = 0.45;
    sim.x[uIdx] = 0.46;
    sim.y[uIdx] = 0.455;
    sim.vx[uIdx] = 0.02;
    sim.vy[uIdx] = 0.01;
    sim.prevYaw[uIdx] = 0.1;
    sim.yaw[uIdx] = 0.5;
    sim.prevStridePhase[uIdx] = 0.0;
    sim.stridePhase[uIdx] = 1.2;

    const layer = new WebglVoxelUnitsLayer();
    const bucket = layer.buckets[BATTLEFIELD_ROLES.TANK];
    assert.ok(bucket.cfg.baseScale <= 0.5, `expected 50% reduced tank baseScale <= 0.5, got ${bucket.cfg.baseScale}`);
    assert.ok(layer.buckets[BATTLEFIELD_ROLES.RIFLEMAN].cfg.baseScale <= 0.4, 'expected 50% reduced rifleman scale');

    const sampleWorldX = (accSec) => {
        sim.accumulatorSec = accSec;
        layer.sync({
            battlefieldSim: sim,
            factions: state.factions,
            sampleSurfaceElev: () => 0.4,
            detailScale: 1.0,
            elapsedSec: 1.0,
            enabled: true,
        });
        return bucket.hullMesh.instanceMatrix.array[12];
    };

    const x0 = sampleWorldX(0.0);
    const xMid = sampleWorldX(0.025);
    const xEnd = sampleWorldX(0.049);
    assert.ok(xMid > x0 && xEnd > xMid, `expected monotonic sub-step interpolation: ${x0} < ${xMid} < ${xEnd}`);

    // Verify advanceRenderFrame marks render-loop ownership cleanly
    sim.advanceRenderFrame(0.016, state);
    assert.equal(sim.isDrivenByRenderLoop(), true);

    layer.dispose();
});

test('WebGL Living Society: renders all 10 voxel roles (incl. remodeled Pioneer, Worker, Civilian, Militia), carried crates, decoupled render animation & 6 new warehouse/farm buildings', () => {
    const bundles = [
        createVoxelRiflemanBundle(),
        createVoxelMgTrooperBundle(),
        createVoxelTankBundle(),
        createVoxelArtilleryBundle(),
        createVoxelAaBundle(),
        createVoxelPioneerBundle(),
        createVoxelCaptainBundle(),
        createVoxelWorkerBundle(),
        createVoxelCivilianBundle(),
        createVoxelMilitiaBundle(),
    ];
    bundles.forEach((b) => {
        assert.ok(b.hull.getAttribute('position').count > 0);
        assert.ok(b.accent.getAttribute('position').count > 0);
        assert.ok(b.dark.getAttribute('position').count > 0);
        b.hull.dispose();
        b.accent.dispose();
        b.dark.dispose();
    });

    const state = buildProceduralCampaignGameState(
        [
            { name: 'Red', isHuman: true },
            { name: 'Blue', isHuman: false },
        ],
        { mapSeed: 'WEBGL-SOCIETY-10ROLES', regionCount: 36, pixelSandbox: true },
        {},
        {},
    );
    const sim = new BattlefieldSimulation({ seed: 202655 });
    const wIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.WORKER, x: 0.45, y: 0.45, campaignMap: state.campaignMap });
    const cIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.CIVILIAN, x: 0.46, y: 0.45, campaignMap: state.campaignMap });
    const mIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.MILITIA, x: 0.47, y: 0.45, campaignMap: state.campaignMap });
    sim.carryKind[wIdx] = CARRY_KINDS.MATERIALS;
    sim.carryKind[cIdx] = CARRY_KINDS.GRAIN;
    sim.vx[wIdx] = 0.015;

    const unitLayer = new WebglVoxelUnitsLayer();
    const phaseBefore = unitLayer._animPhase[wIdx];
    const rendered = unitLayer.sync({
        battlefieldSim: sim,
        factions: state.factions,
        sampleSurfaceElev: () => 0.4,
        detailScale: 1.0,
        elapsedSec: 1.0,
        renderDt: 0.016,
        isPaused: false,
        simulationSpeed: 1,
        enabled: true,
    });
    assert.equal(rendered, 3);
    assert.equal(unitLayer.renderedCargoCrates, 2, 'expected both worker crate and farmer grain sack to render');
    assert.ok(unitLayer._animPhase[wIdx] > phaseBefore, 'expected decoupled render-rate animation phase to advance independently of physics');
    assert.ok(mIdx >= 0);
    unitLayer.dispose();

    // Verify all new buildings (incl. residential_block, reclaimed farmland, constructing scaffolding, damaged alert & ruined rubble) render cleanly
    const sitesLayer = new WebglWorldSitesLayer();
    const worldSites = {
        revision: 99,
        byId: {
            cCap: { id: 'cCap', kind: WORLD_SITE_KINDS.CITY, ownerFactionId: 'faction_1', isCapital: true, planeX: 0.40, planeY: 0.44, status: 'operational', hp: 600, maxHp: 600 },
            cTown: { id: 'cTown', kind: WORLD_SITE_KINDS.CITY, ownerFactionId: 'faction_1', isCapital: false, planeX: 0.41, planeY: 0.46, status: 'operational', hp: 600, maxHp: 600 },
            cWild: { id: 'cWild', kind: WORLD_SITE_KINDS.CITY, ownerFactionId: null, isCapital: false, planeX: 0.42, planeY: 0.48, status: 'operational', hp: 600, maxHp: 600 },
            s1: { id: 's1', kind: WORLD_SITE_KINDS.FARMSTEAD, ownerFactionId: 'faction_1', planeX: 0.42, planeY: 0.44, status: 'operational', hp: 180, maxHp: 180 },
            s2: { id: 's2', kind: WORLD_SITE_KINDS.GRANARY, ownerFactionId: 'faction_1', planeX: 0.44, planeY: 0.44, status: 'operational', hp: 240, maxHp: 240 },
            s3: { id: 's3', kind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, ownerFactionId: 'faction_1', planeX: 0.46, planeY: 0.44, status: 'constructing', buildProgress: 0.45, hp: 120, maxHp: 280 },
            s4: { id: 's4', kind: WORLD_SITE_KINDS.AMMO_DEPOT, ownerFactionId: 'faction_1', planeX: 0.48, planeY: 0.44, status: 'operational', hp: 110, maxHp: 260 },
            s5: { id: 's5', kind: WORLD_SITE_KINDS.FUEL_DEPOT, ownerFactionId: 'faction_1', planeX: 0.50, planeY: 0.44, status: 'operational', hp: 240, maxHp: 240 },
            s6: { id: 's6', kind: WORLD_SITE_KINDS.BARRACKS, ownerFactionId: 'faction_1', planeX: 0.52, planeY: 0.44, status: 'operational', hp: 320, maxHp: 320 },
            s7: { id: 's7', kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, ownerFactionId: 'faction_1', planeX: 0.54, planeY: 0.44, status: 'operational', hp: 220, maxHp: 220 },
            s8: { id: 's8', kind: WORLD_SITE_KINDS.FARMLAND, ownerFactionId: 'faction_1', planeX: 0.56, planeY: 0.44, status: 'operational', hp: 100, maxHp: 100 },
            s9: { id: 's9', kind: WORLD_SITE_KINDS.MILITARY_FACTORY, ownerFactionId: null, formerOwnerFactionId: 'faction_2', planeX: 0.58, planeY: 0.44, status: 'ruined', hp: 0, maxHp: 340 },
        },
    };
    sitesLayer.sync({
        campaignMap: state.campaignMap,
        worldSites,
        factions: state.factions,
        sampleSurfaceElev: () => 0.4,
        theme: { key: 'paper_staff' },
    });
    sitesLayer.animate({ elapsedSec: 2.5, isPaused: false });
    assert.ok(sitesLayer.staticGroup.children.length >= 16, `expected multi-part meshes + residential + farmland + ruin rubble, got ${sitesLayer.staticGroup.children.length}`);
    assert.ok(sitesLayer._beaconMesh.count >= 2, 'expected animated beacons for damaged & ruined sites');
    assert.ok(sitesLayer._smolderSmokeMesh.count >= 3, 'expected smoldering battle smoke on damaged/ruined sites');
    assert.ok(sitesLayer._constructSparkMesh.count >= 3, 'expected construction sparks on building site');
    sitesLayer.dispose();
});

test('WebGL Aircraft & Animation Overhaul: takeoff pitches nose UP, landing pitches nose DOWN, aircraft keeps physical scale, explosions & unit recoil use exact YXZ matrices', () => {
    // 1. 验证三段精致飞机起降数学姿态（起飞抬头 -> 巡航 -> 降落拉平）
    const pTake1 = computeAircraftFlightPose({ progress: 0.04, groundY: 0.4, cruiseAlt: 2.4, baseScale: 1.0 });
    const pTake2 = computeAircraftFlightPose({ progress: 0.14, groundY: 0.4, cruiseAlt: 2.4, baseScale: 1.0 });
    const pTake3 = computeAircraftFlightPose({ progress: 0.26, groundY: 0.4, cruiseAlt: 2.4, baseScale: 1.0 });
    const pCruise = computeAircraftFlightPose({ progress: 0.50, groundY: 0.4, cruiseAlt: 2.4, baseScale: 1.0 });
    const pLand1 = computeAircraftFlightPose({ progress: 0.76, groundY: 0.4, cruiseAlt: 2.4, baseScale: 1.0 });
    const pLand2 = computeAircraftFlightPose({ progress: 0.86, groundY: 0.4, cruiseAlt: 2.4, baseScale: 1.0 });
    const pLand3 = computeAircraftFlightPose({ progress: 0.96, groundY: 0.4, cruiseAlt: 2.4, baseScale: 1.0 });

    assert.ok(pTake1.pitchX < 0 && pTake2.pitchX < -0.20, `takeoff must pitch nose UP (pitchX < 0), got ${pTake2.pitchX}`);
    assert.deepEqual([pTake1, pTake2, pTake3].map((pose) => pose.scale), [1, 1, 1]);
    assert.ok(pTake1.altitudeY < pTake2.altitudeY && pTake2.altitudeY < pCruise.altitudeY, 'takeoff altitude must climb monotonically');
    assert.ok(Math.abs(pCruise.pitchX) < 0.05, 'cruise pitch should be nearly level');
    assert.ok(pLand1.pitchX > 0 && pLand2.pitchX > 0.18, `landing must pitch nose DOWN (pitchX > 0), got ${pLand2.pitchX}`);
    assert.deepEqual([pLand1, pLand2, pLand3, pCruise].map((pose) => pose.scale), [1, 1, 1, 1]);
    assert.ok(pCruise.altitudeY > pLand2.altitudeY && pLand2.altitudeY > pLand3.altitudeY, 'landing altitude must descend monotonically');

    // 2. 验证 3D 矩阵实际朝向（东西向 yaw = PI/2 时，机头 +Z 列 Y 分量 m[9] 起飞 > 0、降落 < 0，绝不发生 XYZ 轴向翻滚！）
    const convoyLayer = new WebglSandboxConvoysLayer();
    const fakeSim = {
        accumulatorSec: 0,
        convoys: [
            {
                id: 101,
                factionId: 'faction_1',
                mode: 'air',
                status: 'enroute',
                cargoScale: 1.2,
                originX: 0.2,
                originY: 0.5,
                targetX: 0.8,
                targetY: 0.5,
                x: 0.28, // progress ≈ 0.133 (起飞爬升段)
                y: 0.5,
                yaw: Math.PI * 0.5,
            },
            {
                id: 102,
                factionId: 'faction_1',
                mode: 'air',
                status: 'enroute',
                cargoScale: 1.2,
                originX: 0.2,
                originY: 0.5,
                targetX: 0.8,
                targetY: 0.5,
                x: 0.72, // progress ≈ 0.867 (进近降落段)
                y: 0.5,
                yaw: Math.PI * 0.5,
            },
        ],
    };
    convoyLayer.sync({
        battlefieldSim: fakeSim,
        factions: { faction_1: { color: '#dc2626' } },
        sampleSurfaceElev: () => 0.4,
        elapsedSec: 1.2,
        enabled: true,
    });
    assert.equal(convoyLayer.planeMesh.count, 2);
    assert.equal(convoyLayer.planeShadowMesh.count, 2);
    assert.ok(convoyLayer.planeContrailMesh.count > 0, 'expected wingtip contrails');

    const pArr = convoyLayer.planeMesh.instanceMatrix.array;
    const takeoffNoseY = pArr[9]; // plane 0, col 2 (local +Z) world Y component
    const landingNoseY = pArr[16 + 9]; // plane 1, col 2 (local +Z) world Y component
    assert.ok(takeoffNoseY > 0.08, `expected takeoff plane nose +Z to point UP (+Y), got ${takeoffNoseY}`);
    assert.ok(landingNoseY < -0.08, `expected landing plane nose +Z to point DOWN (-Y), got ${landingNoseY}`);
    convoyLayer.dispose();

    // 3. 验证爆炸多层特效（核心火球 + 滚烟云团 + 抛物火星 + 冲击波环）与炮弹烟迹
    const state = buildProceduralCampaignGameState(
        [{ name: 'Red', isHuman: true }, { name: 'Blue', isHuman: false }],
        { mapSeed: 'WEBGL-VFX-OVERHAUL-01', regionCount: 32, pixelSandbox: true },
        {},
        {},
    );
    const sim = new BattlefieldSimulation({ seed: 202699 });
    const artyIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.ARTILLERY, x: 0.45, y: 0.45, campaignMap: state.campaignMap });
    sim.yaw[artyIdx] = Math.PI * 0.5;
    sim.prevYaw[artyIdx] = Math.PI * 0.5;
    sim.fireRecoil[artyIdx] = 0.85;

    const unitLayer = new WebglVoxelUnitsLayer();
    unitLayer.sync({
        battlefieldSim: sim,
        factions: state.factions,
        sampleSurfaceElev: () => 0.4,
        detailScale: 1.0,
        elapsedSec: 1.0,
        renderDt: 0.016,
        enabled: true,
    });
    const artyBucket = unitLayer.buckets[BATTLEFIELD_ROLES.ARTILLERY];
    // Recoil belongs to the barrel joint. Cabin details share the chassis matrix.
    assert.deepEqual(artyBucket.accentMesh.instanceMatrix.array.slice(0, 16), artyBucket.hullMesh.instanceMatrix.array.slice(0, 16));
    const geo = artyBucket.accentMesh.geometry;
    const index = geo.getAttribute('aLimbMeta').array.findIndex((value, i) => i % 4 === 0 && value === LIMB_IDS.BARREL) / 4;
    assert.ok(index >= 0);
    const vertex = (key) => {
        const attr = geo.getAttribute(key);
        return attr.array.slice(index * attr.itemSize, (index + 1) * attr.itemSize);
    };
    const transform = (controls) => evaluateVoxelLimbTransform(vertex('position'), vertex('aLimbPivot'), vertex('aLimbMeta'),
        artyBucket.animStateAttr.array, 1, { joint: vertex('aLimbJoint'), rig: artyBucket.rigStateAttr.array, controls });
    assert.ok(transform(artyBucket.rigControlsAttr.array)[2] < transform([0, 0])[2], 'gun recoils along the local barrel axis');
    assert.ok(artyBucket.hullMesh.instanceMatrix.array[9] > 0.01, 'expected artillery chassis nose to pitch UP on recoil under YXZ matrix');
    unitLayer.dispose();

    const pIdx = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARTILLERY,
        factionIdx: 0,
        startX: 0.42,
        startY: 0.45,
        targetX: 0.52,
        targetY: 0.46,
    });
    sim.projectiles.ageSec[pIdx] = 0.25;
    const blastIdx = sim.projectiles.spawnImpact({
        kind: IMPACT_KINDS.ARTILLERY_BLAST,
        factionIdx: 0,
        x: 0.52,
        y: 0.46,
        duration: 0.65,
        radius: 0.014,
    });
    sim.projectiles.impAge[blastIdx] = 0.18;
    const projLayer = new WebglProjectilesLayer();
    const volLayer = new WebglVolumetricVfxLayer();
    const ribLayer = new WebglRibbonTrailsLayer();
    projLayer.sync({
        battlefieldSim: sim,
        volumetricVfx: volLayer,
        ribbonTrails: ribLayer,
        sampleSurfaceElev: () => 0.4,
        enabled: true,
    });
    sim.projectiles.x[pIdx] += 0.005;
    ribLayer.syncAndStep({ battlefieldSim: sim, sampleSurfaceElev: () => 0.4, dt: 0.016 });
    sim.projectiles.x[pIdx] += 0.005;
    ribLayer.syncAndStep({ battlefieldSim: sim, sampleSurfaceElev: () => 0.4, dt: 0.016 });
    volLayer.step(0.016, 1.0, false);
    assert.ok(ribLayer.renderedRibbons >= 1, 'expected continuous 3D projectile ribbon trail');
    assert.ok(volLayer.volumetricSmokeMesh.count >= 2, 'expected multi-lobe volumetric blast smoke plume');
    assert.ok(ribLayer.renderedDebris >= 8 && ribLayer.renderedSparks >= 12, 'expected physical ballistic debris and stretched spark needles');
    projLayer.dispose();
    volLayer.dispose();
    ribLayer.dispose();
});

test('WebGL Distinct Civilians vs Workers & Immediate Visible Construction Pad', () => {
    const unitLayer = new WebglVoxelUnitsLayer();
    const workerBucket = unitLayer.buckets[BATTLEFIELD_ROLES.WORKER];
    const civilianBucket = unitLayer.buckets[BATTLEFIELD_ROLES.CIVILIAN];
    const pioneerBucket = unitLayer.buckets[BATTLEFIELD_ROLES.PIONEER];
    assert.ok(workerBucket && civilianBucket && pioneerBucket);

    // 工人必须保留亮黄色安全帽，平民严禁黄色头顶（采用暖肤/深棕发与淡蓝衬衣区分），工兵采用亮青色工程护目镜！
    assert.equal(workerBucket.cfg.accentHex, 0xfde047, 'Worker must wear bright yellow safety hard hat');
    assert.notEqual(civilianBucket.cfg.accentHex, 0xfde047, 'Civilian must NOT share Worker yellow hard hat');
    assert.notEqual(civilianBucket.cfg.accentHex, 0xfacc15, 'Civilian must NOT wear yellow straw hat that mimics Worker');
    assert.notEqual(workerBucket.cfg.darkHex, civilianBucket.cfg.darkHex, 'Worker & Civilian must have distinct secondary colors');
    assert.equal(pioneerBucket.cfg.accentHex, 0x38bdf8, 'Pioneer must carry bright cyan engineering visor accent');
    unitLayer.dispose();
});

test('WebGL Living World: Suppressed Crouch Pose, Captain Whistle Shockwave Ring & GPU Footpath Wear Texture', () => {
    const state = buildProceduralCampaignGameState(
        [{ name: 'Red', isHuman: true }, { name: 'Blue', isHuman: false }],
        { mapSeed: 'WEBGL-LIVING-MICROAI-01', regionCount: 32, pixelSandbox: true },
        {},
        {},
    );
    const sim = new BattlefieldSimulation({ seed: 202691 });
    const standingIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: 0.45, y: 0.45, campaignMap: state.campaignMap });
    const proneIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: 0.46, y: 0.45, campaignMap: state.campaignMap });
    const capIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.CAPTAIN, x: 0.47, y: 0.45, campaignMap: state.campaignMap });
    sim.suppression[standingIdx] = 0.0;
    sim.suppression[proneIdx] = 0.92;
    sim.captainWhistleAge[capIdx] = 0.35;

    const unitLayer = new WebglVoxelUnitsLayer();
    // 连续同步数帧让平滑插值到位
    for (let f = 0; f < 10; f += 1) {
        unitLayer.sync({
            battlefieldSim: sim,
            factions: state.factions,
            sampleSurfaceElev: () => 0.4,
            detailScale: 1.0,
            elapsedSec: 1.0 + f * 0.05,
            renderDt: 0.05,
            enabled: true,
        });
    }
    const rifleBucket = unitLayer.buckets[BATTLEFIELD_ROLES.RIFLEMAN];
    const arr = rifleBucket.hullMesh.instanceMatrix.array;
    const scaleYStanding = Math.hypot(arr[4], arr[5], arr[6]);
    const scaleYProne = Math.hypot(arr[16 + 4], arr[16 + 5], arr[16 + 6]);
    assert.ok(Math.abs(scaleYProne - scaleYStanding) < 1e-5, 'crouching must preserve body proportions');
    assert.ok(
        arr[13] - arr[16 + 13] > metresToWorld(0.32) && rifleBucket.leftFootAttr.getY(1) > 1,
        'expected heavily suppressed rifleman to lower the pelvis and bend the knees',
    );
    assert.ok(unitLayer.rallyRingMesh.count >= 1, 'expected whistling Captain to emit expanding golden whistle shockwave ring');
    unitLayer.dispose();

    // 验证 GPU 自然踩踏土路纹理同步与节流
    const fpLayer = new WebglFootpathLayer();
    sim.footpathWear[75 * 240 + 120] = 200;
    sim.footpathRevision = 1;
    assert.equal(fpLayer.sync(sim, 0.5), true, 'expected first footpath sync to upload texture');
    assert.ok(fpLayer.texData[(75 * 240 + 120) * 4] > 40, 'expected blurred footpath texel > 40');
    assert.equal(fpLayer.sync(sim, 0.8), false, 'expected unchanged revision to skip upload');
    sim.footpathRevision = 2;
    assert.equal(fpLayer.sync(sim, 1.0), false, 'expected <1.2s throttle to hold upload');
    assert.equal(fpLayer.sync(sim, 2.0), true, 'expected >=1.2s after revision change to upload');
    fpLayer.dispose();
});

test('WebGL WorldSites Stability: deleting/adding sites preserves exact deterministic orientation & reuses pooled InstancedMeshes in place (no flicker)', () => {
    const state = buildProceduralCampaignGameState(
        [{ name: 'Red', isHuman: true }, { name: 'Blue', isHuman: false }],
        { mapSeed: 'WEBGL-SITES-STABILITY-01', regionCount: 32, pixelSandbox: true },
        {},
        {},
    );
    const sitesLayer = new WebglWorldSitesLayer();
    const readMat16 = (mesh, idx) => Array.from(mesh.instanceMatrix.array.slice(idx * 16, idx * 16 + 16));

    const worldSites = {
        revision: 1,
        byId: {
            'site:city:0001': { id: 'site:city:0001', kind: WORLD_SITE_KINDS.CITY, ownerFactionId: 'faction_1', isCapital: true, planeX: 0.40, planeY: 0.44, status: 'operational', hp: 600, maxHp: 600 },
            'site:farmland:0001': { id: 'site:farmland:0001', kind: WORLD_SITE_KINDS.FARMLAND, ownerFactionId: 'faction_1', planeX: 0.42, planeY: 0.44, status: 'operational', hp: 100, maxHp: 100 },
            'site:farmland:0002': { id: 'site:farmland:0002', kind: WORLD_SITE_KINDS.FARMLAND, ownerFactionId: 'faction_1', planeX: 0.44, planeY: 0.44, status: 'operational', hp: 100, maxHp: 100 },
            'site:farmland:0003': { id: 'site:farmland:0003', kind: WORLD_SITE_KINDS.FARMLAND, ownerFactionId: 'faction_1', planeX: 0.46, planeY: 0.44, status: 'operational', hp: 100, maxHp: 100 },
            'site:farmland:0004': { id: 'site:farmland:0004', kind: WORLD_SITE_KINDS.FARMLAND, ownerFactionId: 'faction_1', planeX: 0.48, planeY: 0.44, status: 'operational', hp: 100, maxHp: 100 },
            'site:farmstead:0001': { id: 'site:farmstead:0001', kind: WORLD_SITE_KINDS.FARMSTEAD, ownerFactionId: 'faction_1', planeX: 0.50, planeY: 0.44, status: 'operational', hp: 180, maxHp: 180 },
            'site:farmstead:0002': { id: 'site:farmstead:0002', kind: WORLD_SITE_KINDS.FARMSTEAD, ownerFactionId: 'faction_1', planeX: 0.52, planeY: 0.44, status: 'operational', hp: 180, maxHp: 180 },
            'site:motor_pool:0001': { id: 'site:motor_pool:0001', kind: WORLD_SITE_KINDS.MOTOR_POOL, ownerFactionId: 'faction_1', planeX: 0.54, planeY: 0.44, status: 'operational', hp: 260, maxHp: 260 },
        },
    };
    const syncOpts = {
        campaignMap: state.campaignMap,
        worldSites,
        factions: state.factions,
        sampleSurfaceElev: () => 0.4,
        theme: { key: 'paper_staff' },
    };

    sitesLayer.sync(syncOpts);

    // Every static InstancedMesh must disable frustum culling to avoid origin-sphere pop-out flicker
    assert.ok(sitesLayer.staticGroup.children.length > 0);
    for (const child of sitesLayer.staticGroup.children) {
        assert.equal(child.frustumCulled, false, 'every pooled site InstancedMesh must set frustumCulled = false');
    }

    const farmlandRule = sitesLayer.assetRegistry.resolveSiteArchetype(worldSites.byId['site:farmland:0002'], 3);
    const farmsteadRule = sitesLayer.assetRegistry.resolveSiteArchetype(worldSites.byId['site:farmstead:0002'], 3);
    const farmlandBucketBefore = sitesLayer._assetBuckets.get(farmlandRule.assetId);
    const farmsteadBucketBefore = sitesLayer._assetBuckets.get(farmsteadRule.assetId);
    assert.ok(farmlandBucketBefore?.naturalMesh && farmsteadBucketBefore?.naturalMesh);

    const farmlandNatRef = farmlandBucketBefore.naturalMesh;
    const farmsteadNatRef = farmsteadBucketBefore.naturalMesh;
    const farmsteadAccRef = farmsteadBucketBefore.accentMesh;
    const aoMeshRef = sitesLayer._aoMesh;

    const f2MatBefore = readMat16(farmlandNatRef, 1);
    const f3MatBefore = readMat16(farmlandNatRef, 2);
    const f4MatBefore = readMat16(farmlandNatRef, 3);
    const farm2MatBefore = readMat16(farmsteadNatRef, 1);

    // Displace the earliest farmland, ruin the earliest farmstead, and insert a new motor pool (mimicking live build)
    delete worldSites.byId['site:farmland:0001'];
    worldSites.byId['site:farmstead:0001'].status = 'ruined';
    worldSites.byId['site:motor_pool:0002'] = {
        id: 'site:motor_pool:0002',
        kind: WORLD_SITE_KINDS.MOTOR_POOL,
        ownerFactionId: 'faction_1',
        planeX: 0.42,
        planeY: 0.44,
        status: 'constructing',
        buildProgress: 0.2,
        hp: 80,
        maxHp: 260,
    };
    worldSites.revision = 2;
    sitesLayer.sync(syncOpts);

    // 1. Pooled InstancedMesh object references must be reused strictly in place (zero destroy/rebuild flicker!)
    assert.strictEqual(sitesLayer._assetBuckets.get(farmlandRule.assetId).naturalMesh, farmlandNatRef, 'farmland InstancedMesh must be reused in place across revisions');
    assert.strictEqual(sitesLayer._assetBuckets.get(farmsteadRule.assetId).naturalMesh, farmsteadNatRef, 'farmstead InstancedMesh must be reused in place across revisions');
    assert.strictEqual(sitesLayer._assetBuckets.get(farmsteadRule.assetId).accentMesh, farmsteadAccRef, 'farmstead accent InstancedMesh must be reused in place');
    assert.strictEqual(sitesLayer._aoMesh, aoMeshRef, 'shared site AO InstancedMesh must be reused in place');

    // 2. Remaining farmlands (shifted from indices 1,2,3 -> 0,1,2) and farmstead2 (1 -> 0) must keep bit-for-bit identical transform matrices!
    const assertMatEqual = (actual, expected, label) => {
        for (let k = 0; k < 16; k += 1) {
            assert.ok(
                Math.abs(actual[k] - expected[k]) < 1e-6,
                `${label} matrix[${k}] drifted: before=${expected[k]} after=${actual[k]}`,
            );
        }
    };
    assert.equal(farmlandNatRef.count, 3);
    assertMatEqual(readMat16(farmlandNatRef, 0), f2MatBefore, 'farmland:0002');
    assertMatEqual(readMat16(farmlandNatRef, 1), f3MatBefore, 'farmland:0003');
    assertMatEqual(readMat16(farmlandNatRef, 2), f4MatBefore, 'farmland:0004');
    assertMatEqual(readMat16(farmsteadNatRef, 0), farm2MatBefore, 'farmstead:0002');

    // 3. Windmill blade anchor rotation must stay locked to farmstead:0002 deterministic yaw
    assert.equal(sitesLayer._windmillAnchors.length, 1);
    assert.equal(
        sitesLayer._windmillAnchors[0].rotY,
        getSiteDeterministicYaw(worldSites.byId['site:farmstead:0002'], state.campaignMap),
        'windmill blade rotY must match deterministic site yaw',
    );

    // 4. Emptying a category hides the pooled mesh (count=0, visible=false) without disposing it, and restoring reuses the exact same mesh
    delete worldSites.byId['site:farmland:0002'];
    delete worldSites.byId['site:farmland:0003'];
    delete worldSites.byId['site:farmland:0004'];
    worldSites.revision = 3;
    sitesLayer.sync(syncOpts);
    assert.equal(farmlandNatRef.count, 0);
    assert.equal(farmlandNatRef.visible, false);

    worldSites.byId['site:farmland:0002'] = { id: 'site:farmland:0002', kind: WORLD_SITE_KINDS.FARMLAND, ownerFactionId: 'faction_1', planeX: 0.44, planeY: 0.44, status: 'operational', hp: 100, maxHp: 100 };
    worldSites.revision = 4;
    sitesLayer.sync(syncOpts);
    assert.strictEqual(sitesLayer._assetBuckets.get(farmlandRule.assetId).naturalMesh, farmlandNatRef);
    assert.equal(farmlandNatRef.count, 1);
    assert.equal(farmlandNatRef.visible, true);
    assertMatEqual(readMat16(farmlandNatRef, 0), f2MatBefore, 'farmland:0002 restored');

    sitesLayer.dispose();
});

test('WebGL Boulder Impact VFX: renders stone debris and earth dust shockwave with ZERO melee slash arc or fireball', () => {
    const sim = new BattlefieldSimulation({ seed: 202695 });
    const impIdx = sim.projectiles.spawnImpact({
        kind: IMPACT_KINDS.BOULDER_IMPACT,
        factionIdx: 0,
        x: 0.50,
        y: 0.48,
        z: 0.004,
        duration: 0.54,
        radius: 0.0064,
    });
    assert.ok(impIdx >= 0);

    const projLayer = new WebglProjectilesLayer();
    const volLayer = new WebglVolumetricVfxLayer();
    const ribLayer = new WebglRibbonTrailsLayer();
    projLayer.sync({
        battlefieldSim: sim,
        volumetricVfx: volLayer,
        ribbonTrails: ribLayer,
        sampleSurfaceElev: () => 0.4,
        enabled: true,
    });
    ribLayer.syncAndStep({ battlefieldSim: sim, sampleSurfaceElev: () => 0.4, dt: 0.016 });
    volLayer.step(0.016, 1.0, false);

    assert.equal(volLayer.slashArcs.length, 0, 'boulder impact must NEVER spawn melee slash arc (刀光)');
    assert.equal(volLayer.fireballs.length, 0, 'boulder impact must NEVER spawn fiery explosion fireball');
    assert.ok(volLayer.dustSkirts.length >= 1, 'boulder impact must spawn ground earth dust shockwave skirt');
    assert.ok(volLayer.smokeVolumes.length >= 3, 'boulder impact must spawn billowing earth/stone dust plumes');
    assert.equal(volLayer.smokeVolumes[0].style, 2, 'boulder dust plume must use earthy stone dust shader style (2)');
    assert.ok(projLayer.impactModels.buckets.rock.mesh.count >= 8, 'boulder impact must spawn modeled stone fragments');
    assert.equal(projLayer.impactModels.buckets.crack.mesh.count, 1, 'boulder impact must leave an irregular fracture');
    assert.ok(projLayer.impactModels.buckets.rock.items.some((fragment) => fragment.body), 'visible stone fragments use rigid-body motion');
    assert.equal(ribLayer.renderedDebris, 0, 'the same bounce should render one rock instance');
    assert.equal(ribLayer.renderedSparks, 0, 'boulder impact must not emit fiery sparks');

    projLayer.dispose();
    volLayer.dispose();
    ribLayer.dispose();
});

test('WebGL Convoy Scale Proportions: wooden horse cart and support truck stay strictly smaller than train locomotive', () => {
    const convoyLayer = new WebglSandboxConvoysLayer();
    const fakeSim = {
        accumulatorSec: 0,
        convoys: [
            { id: 1, factionId: 'faction_1', mode: 'road', eraIndex: 0, status: 'enroute', cargoScale: 1.0, x: 0.45, y: 0.45, yaw: 0 },
            { id: 2, factionId: 'faction_1', mode: 'road', eraIndex: 3, status: 'enroute', cargoScale: 1.0, x: 0.48, y: 0.45, yaw: 0 },
            { id: 3, factionId: 'faction_1', mode: 'rail', eraIndex: 3, status: 'enroute', cargoScale: 1.0, x: 0.51, y: 0.45, yaw: 0 },
        ],
    };
    convoyLayer.sync({
        battlefieldSim: fakeSim,
        factions: { faction_1: { color: '#dc2626' } },
        sampleSurfaceElev: () => 0.4,
        elapsedSec: 1.0,
        enabled: true,
    });
    assert.equal(convoyLayer.cartMesh.count, 1);
    assert.equal(convoyLayer.truckMesh.count, 1);
    assert.equal(convoyLayer.trainMesh.count, 1);

    const scaleOf = (mesh) => {
        const a = mesh.instanceMatrix.array;
        return Math.hypot(a[0], a[1], a[2]);
    };
    const worldSizeOf = (meshes, sc) => {
        let minX = Infinity; let maxX = -Infinity;
        let minY = Infinity; let maxY = -Infinity;
        let minZ = Infinity; let maxZ = -Infinity;
        for (const m of meshes) {
            m.geometry.computeBoundingBox();
            const bb = m.geometry.boundingBox;
            if (bb.min.x < minX) minX = bb.min.x;
            if (bb.max.x > maxX) maxX = bb.max.x;
            if (bb.min.y < minY) minY = bb.min.y;
            if (bb.max.y > maxY) maxY = bb.max.y;
            if (bb.min.z < minZ) minZ = bb.min.z;
            if (bb.max.z > maxZ) maxZ = bb.max.z;
        }
        return { x: (maxX - minX) * sc, y: (maxY - minY) * sc, z: (maxZ - minZ) * sc };
    };

    const cartSz = worldSizeOf([convoyLayer.cartMesh, convoyLayer.cartTrimMesh, convoyLayer.cartAccentMesh], scaleOf(convoyLayer.cartMesh));
    const truckSz = worldSizeOf([convoyLayer.truckMesh, convoyLayer.truckTrimMesh, convoyLayer.truckAccentMesh], scaleOf(convoyLayer.truckMesh));
    const locoSz = worldSizeOf([convoyLayer.trainMesh, convoyLayer.trainTrimMesh, convoyLayer.trainAccentMesh], scaleOf(convoyLayer.trainMesh));

    assert.ok(cartSz.x < locoSz.x && cartSz.y < locoSz.y && cartSz.z < locoSz.z, `wooden cart ${JSON.stringify(cartSz)} must be strictly smaller than locomotive ${JSON.stringify(locoSz)}`);
    assert.ok(truckSz.x < locoSz.x && truckSz.y < locoSz.y && truckSz.z < locoSz.z, `support truck ${JSON.stringify(truckSz)} must be strictly smaller than locomotive ${JSON.stringify(locoSz)}`);
    convoyLayer.dispose();
});

test('WebGL Unified Continuous Terrain & Mountains: uplifts mountains from terrain mesh with AO/shadows, removes cone mountains, and grounds every tree to exact terrain surface', () => {
    const state = buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true },
        { name: 'Red', isHuman: false },
    ], {
        seed: 'UNIFIED-MOUNTAIN-TERRAIN-TEST-01',
        regionCount: 40,
        archetype: 'continental',
        pixelSandboxEnabled: true,
    });

    const built = buildContinuousPixelSandboxGeometry(state.campaignMap);
    const posAttr = built.terrainGeom.getAttribute('position');
    const metaAttr = built.terrainGeom.getAttribute('aTerrainMeta');
    const planeAttr = built.terrainGeom.getAttribute('aPlanePos');
    assert.ok(posAttr && posAttr.count > 2000, 'unified terrain mesh must contain valid land vertices');
    assert.ok(metaAttr && metaAttr.count === posAttr.count, 'aTerrainMeta (AO, sunShadow, climateCold, foothill) must match vertex count');
    assert.equal(typeof built.sampleBorderElev, 'function');
    assert.equal(typeof built.sampleSurfaceSlope, 'function');

    let maxY = 0;
    let shadowedVerts = 0;
    let cavityVerts = 0;
    let maxSampleErr = 0;
    for (let i = 0; i < posAttr.count; i += 1) {
        const wy = posAttr.getY(i);
        if (wy > maxY) maxY = wy;
        const ao = metaAttr.getX(i);
        const sunVis = metaAttr.getY(i);
        const cold = metaAttr.getZ(i);
        assert.ok(Number.isFinite(ao) && ao >= 0.58 && ao <= 1.12, `AO out of range: ${ao}`);
        assert.ok(Number.isFinite(sunVis) && sunVis >= 0.18 && sunVis <= 1.01, `sunVis out of range: ${sunVis}`);
        assert.ok(Number.isFinite(cold) && cold >= 0 && cold <= 1, `climateCold out of range: ${cold}`);
        if (sunVis < 0.90) shadowedVerts += 1;
        if (ao < 0.94) cavityVerts += 1;

        if (i % 25 === 0 && wy > 0.18) {
            const px = planeAttr.getX(i);
            const py = planeAttr.getY(i);
            const sampled = built.sampleBorderElev(px, py);
            const err = Math.abs(sampled - wy);
            if (err > maxSampleErr) maxSampleErr = err;
        }
    }
    assert.ok(maxY > 2.4, `mountain ridges must rise natively from terrain mesh (>2.4), got maxY=${maxY.toFixed(2)}`);
    assert.ok(shadowedVerts > 50, `tall mountain ridges must cast directional terrain shadows, got shadowedVerts=${shadowedVerts}`);
    assert.ok(cavityVerts > 50, `valleys and mountain bases must receive soft cavity AO, got cavityVerts=${cavityVerts}`);
    assert.ok(maxSampleErr < 0.02, `exact triangle-matched sampleBorderElev must match terrain vertex Y, got maxErr=${maxSampleErr}`);

    // 确认像素沙盒模式下彻底不再生成独立山峰圆锥（仅保留贴合真实地形高度的森林）
    const propsGroup = new THREE.Group();
    buildCivTerrainProps({
        group: propsGroup,
        campaignMap: state.campaignMap,
        pixelSandboxEnabled: true,
        sampleSurfaceElev: built.sampleBorderElev,
        sampleSurfaceSlope: built.sampleSurfaceSlope,
        regions: Object.values(state.campaignMap.regionsById || {}),
        territories: state.territories,
        regionElevById: built.regionElevById,
        scaleMult: 0.88,
        maxHexOffset: 1.15,
        isDenseWorld: false,
        isDark: false,
    });
    let largeConeMeshes = 0;
    let trunkChecked = 0;
    const mat4 = new THREE.Matrix4();
    const vec3 = new THREE.Vector3();
    propsGroup.traverse((obj) => {
        if (!obj.isInstancedMesh) return;
        const g = obj.geometry;
        if (g?.type === 'ConeGeometry' && (g.parameters?.radius ?? 0) > 0.8) {
            largeConeMeshes += 1;
        }
        if (g?.type === 'CylinderGeometry' && (g.parameters?.radiusBottom ?? 0) <= 0.15) {
            for (let k = 0; k < Math.min(obj.count, 80); k += 1) {
                obj.getMatrixAt(k, mat4);
                vec3.setFromMatrixPosition(mat4);
                const [tpx, tpy] = worldToPlane(vec3.x, vec3.z);
                const surfY = built.sampleBorderElev(tpx, tpy);
                assert.ok(Math.abs((vec3.y + 0.06) - surfY) < 0.03, `tree ${k} must sit flush on sampled terrain (${vec3.y + 0.06} vs ${surfY})`);
                assert.ok(surfY <= 2.38, `tree ${k} must respect alpine treeline, got surfY=${surfY}`);
                trunkChecked += 1;
            }
        }
    });
    assert.equal(largeConeMeshes, 0, 'pixel sandbox mode must NEVER spawn standalone mountain cone models');
    assert.ok(trunkChecked > 10, `expected grounded forest trees to be verified, checked=${trunkChecked}`);

    built.terrainGeom.dispose();
    built.borderGeom.dispose();
    built.coastGeom.dispose();
});
