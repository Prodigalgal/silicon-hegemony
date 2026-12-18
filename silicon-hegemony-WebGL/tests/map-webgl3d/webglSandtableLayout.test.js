import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCampaignMap } from '@silicon-hegemony/core/game/campaignMap/campaignMapGenerator.js';
import {
    SANDTABLE_DEPTH,
    SANDTABLE_WIDTH,
    SEA_LEVEL_Y,
    getTerrainElevation,
    planeToWorld,
    worldToPlane,
} from '../../src/map-webgl3d/webglSandtableLayout.js';
import { buildSandtableWorldGeometry } from '../../src/map-webgl3d/webglTerrainBuilder.js';
import { CAMERA_PRESETS, WebglSandtableCamera } from '../../src/map-webgl3d/WebglSandtableCamera.js';
import { WebglIndicatorsManager } from '../../src/map-webgl3d/webglIndicatorsLayer.js';
import { WebglCombatVfxManager } from '../../src/map-webgl3d/webglCombatVfxLayer.js';
import { getStrategicTheme } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';

test('planeToWorld and worldToPlane round-trip across table bounds', () => {
    const samples = [
        [0, 0, 1.2],
        [0.5, 0.5, 0.65],
        [1, 1, 2.4],
        [0.37, 0.72, 0.9],
    ];
    for (const [px, py, elev] of samples) {
        const [wx, wy, wz] = planeToWorld(px, py, elev);
        assert.equal(wy, elev);
        assert.ok(Math.abs(wx) <= SANDTABLE_WIDTH * 0.5 + 1e-6);
        assert.ok(Math.abs(wz) <= SANDTABLE_DEPTH * 0.5 + 1e-6);
        const [rx, ry] = worldToPlane(wx, wz);
        assert.ok(Math.abs(rx - px) < 1e-6);
        assert.ok(Math.abs(ry - py) < 1e-6);
    }
});

test('getTerrainElevation ranks mountains above plains and scales dense world', () => {
    const m = getTerrainElevation({ id: 'reg_a', terrain: 'MOUNTAINS', hubTier: 3 });
    const p = getTerrainElevation({ id: 'reg_a', terrain: 'PLAINS', hubTier: 1 });
    const s = getTerrainElevation({ id: 'reg_a', terrain: 'SWAMP', hubTier: 1 });
    assert.ok(m > p);
    assert.ok(p > s);
    assert.ok(s > SEA_LEVEL_Y);

    const mDense = getTerrainElevation({ id: 'reg_a', terrain: 'MOUNTAINS', hubTier: 3 }, { isDenseWorld: true });
    assert.ok(mDense < m && mDense > SEA_LEVEL_Y);
});

test('buildSandtableWorldGeometry merges polygons into single valid 3D mesh buffers', () => {
    const campaignMap = generateCampaignMap({
        seed: 'WEBGL-TEST-3D',
        regionCount: 48,
        archetype: 'archipelago',
    });
    const built = buildSandtableWorldGeometry(campaignMap);
    assert.equal(built.regionIds.length, campaignMap.regionCount);
    assert.equal(built.isDenseWorld, false);

    const posAttr = built.terrainGeom.getAttribute('position');
    const regAttr = built.terrainGeom.getAttribute('aRegionIndex');
    const centerAttr = built.terrainGeom.getAttribute('aCenterPlane');
    const kindAttr = built.terrainGeom.getAttribute('aTerrainKind');
    assert.ok(posAttr.count > 100);
    assert.equal(posAttr.count, regAttr.count);
    assert.equal(posAttr.count, centerAttr.count);
    assert.equal(posAttr.count, kindAttr.count);

    for (let i = 0; i < posAttr.count; i += 1) {
        assert.ok(Number.isFinite(posAttr.getX(i)));
        assert.ok(Number.isFinite(posAttr.getY(i)));
        assert.ok(Number.isFinite(posAttr.getZ(i)));
    }
    assert.ok(built.borderGeom.getAttribute('position').count > 0);
});

test('WebglSandtableCamera clamps tilt pitch, supports topdown preset and screen projection', () => {
    const cam = new WebglSandtableCamera(16 / 9);
    assert.equal(cam.preset, CAMERA_PRESETS.SANDTABLE);
    assert.ok(cam.getPitchDeg() >= 30 && cam.getPitchDeg() <= 36);

    cam.setPreset(CAMERA_PRESETS.TOPDOWN);
    for (let i = 0; i < 120; i += 1) cam.step(0.03);
    assert.equal(cam.preset, CAMERA_PRESETS.TOPDOWN);
    assert.ok(cam.getPitchDeg() <= 7, `expected topdown pitch <= 7, got ${cam.getPitchDeg()}`);

    // Clamping upper tilt
    cam.tiltByDeg(200);
    for (let i = 0; i < 120; i += 1) cam.step(0.03);
    assert.ok(cam.getPitchDeg() <= 56 && cam.getPitchDeg() >= 52);

    cam.resetView();
    for (let i = 0; i < 120; i += 1) cam.step(0.03);
    const centerPlane = cam.raycastPlane(0, 0);
    assert.ok(centerPlane);
    assert.ok(Math.abs(centerPlane[0] - 0.5) < 0.08);
    assert.ok(Math.abs(centerPlane[1] - 0.5) < 0.08);

    const screenCenter = cam.projectWorldToScreen(0, 0.55, 0, 1440, 900);
    assert.equal(screenCenter.visible, true);
    assert.ok(Math.abs(screenCenter.x - 720) < 35);
    assert.ok(Math.abs(screenCenter.y - 450) < 35);
});

test('WebglIndicatorsManager filters out CONSTRUCT_BUILDING, neutral missions, and self-loops', () => {
    const campaignMap = generateCampaignMap({
        seed: 'WEBGL-INDICATORS-TEST',
        regionCount: 24,
        archetype: 'continental',
    });
    const ids = campaignMap.regionIds;
    const regA = ids[0];
    const regB = campaignMap.adjacencyById[regA]?.[0] || ids[1];
    const mgr = new WebglIndicatorsManager();
    const theme = getStrategicTheme('paper_staff');

    const count = mgr.sync({
        campaignMap,
        factions: { faction_1: { id: 'faction_1', color: '#e11d48' } },
        sandbox: {
            missions: {
                byId: {
                    m_build: { id: 'm_build', type: 'CONSTRUCT_BUILDING', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [regA], targetTerritoryId: regA },
                    m_neutral: { id: 'm_neutral', type: 'ASSAULT_TERRITORY', status: 'running', factionId: null, sourceTerritoryIds: [regA], targetTerritoryId: regB },
                    m_self: { id: 'm_self', type: 'MOVE_TO_TERRITORY', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [regA], targetTerritoryId: regA },
                    m_recon_nosrc: { id: 'm_recon_nosrc', type: 'RECON', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [], targetTerritoryId: regB },
                    m_assault: { id: 'm_assault', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [regA], targetTerritoryId: regB },
                    m_recon: { id: 'm_recon', type: 'RECON', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [regA], targetTerritoryId: regB },
                },
            },
        },
        theme,
        elapsedSec: 1.0,
    });

    const summary = mgr.getDebugSummary();
    assert.equal(count, 2);
    assert.deepEqual(
        summary.arrows.map((a) => a.id),
        ['m_assault', 'm_recon'],
    );
    mgr.dispose();
});

test('WebglIndicatorsManager assigns distinct styles and actors per mission and spatial operation', () => {
    const campaignMap = generateCampaignMap({
        seed: 'WEBGL-DISTINCT-STYLES',
        regionCount: 24,
        archetype: 'continental',
    });
    const [regA, regB, regC, regD] = campaignMap.regionIds;
    const mgr = new WebglIndicatorsManager();
    const theme = getStrategicTheme('paper_staff');

    const count = mgr.sync({
        campaignMap,
        factions: {
            faction_1: { id: 'faction_1', color: '#dc2626' },
            faction_2: { id: 'faction_2', color: '#2563eb' },
        },
        territories: {
            [regA]: { id: regA, owner: 'faction_1', isCapital: true },
            [regB]: { id: regB, owner: 'faction_2', isCapital: true },
        },
        sandbox: {
            missions: {
                byId: {
                    m_assault: { id: 'm_assault', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [regA], targetTerritoryId: regB },
                    m_move: { id: 'm_move', type: 'MOVE_TO_TERRITORY', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [regA], targetTerritoryId: regC },
                    m_supply: { id: 'm_supply', type: 'SUPPLY_CONVOY', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [regA], targetTerritoryId: regD },
                    m_recon: { id: 'm_recon', type: 'RECON', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [regB], targetTerritoryId: regC },
                    m_strike: { id: 'm_strike', type: 'STRATEGIC_STRIKE', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [regA], targetTerritoryId: regB },
                },
            },
        },
        operations: {
            op_cyber: {
                id: 'op_cyber',
                factionId: 'faction_1',
                type: 'CYBER_ATTACK_BLACKOUT',
                status: 'running',
                action: { target_territory_id: regB },
            },
            op_diplo: {
                id: 'op_diplo',
                factionId: 'faction_1',
                type: 'PROPOSE_TRADE_AGREEMENT',
                status: 'running',
                action: { to_faction_id: 'faction_2' },
            },
        },
        theme,
        elapsedSec: 1.5,
    });

    const summary = mgr.getDebugSummary();
    assert.equal(count, 7);
    const byId = Object.fromEntries(summary.arrows.map((a) => [a.id, a]));
    assert.equal(byId.m_assault.mode, 0);
    assert.equal(byId.m_move.mode, 1);
    assert.equal(byId.m_supply.mode, 2);
    assert.equal(byId.m_supply.actorKind, 'convoy');
    assert.equal(byId.m_recon.mode, 3);
    assert.equal(byId.m_recon.actorKind, 'radar');
    assert.equal(byId.m_strike.mode, 4);
    assert.equal(byId.m_strike.actorKind, 'missile');
    assert.equal(byId.op_cyber.mode, 5);
    assert.equal(byId.op_cyber.actorKind, 'packet');
    assert.equal(byId.op_diplo.mode, 6);
    assert.equal(byId.op_diplo.actorKind, 'diplomacy');
    assert.ok(summary.actorCount >= 5);
    mgr.dispose();
});

test('WebglIndicatorsManager renders MOVE_TO_TERRITORY around enemy territory as a flat grounded pathfinding route arrow', () => {
    const campaignMap = {
        regionIds: ['A', 'B', 'C', 'D', 'E'],
        adjacencyById: {
            A: ['B', 'D'],
            B: ['A', 'C'],
            C: ['B', 'E'],
            D: ['A', 'E'],
            E: ['D', 'C'],
        },
        regionsById: {
            A: { id: 'A', planeX: 0.15, planeY: 0.50, terrain: 'PLAINS' },
            B: { id: 'B', planeX: 0.50, planeY: 0.50, terrain: 'PLAINS' },
            C: { id: 'C', planeX: 0.85, planeY: 0.50, terrain: 'PLAINS' },
            D: { id: 'D', planeX: 0.35, planeY: 0.18, terrain: 'PLAINS' },
            E: { id: 'E', planeX: 0.65, planeY: 0.18, terrain: 'PLAINS' },
        },
    };
    const territories = {
        A: { id: 'A', owner: 'faction_1' },
        B: { id: 'B', owner: 'faction_2' },
        C: { id: 'C', owner: 'faction_1' },
        D: { id: 'D', owner: 'faction_1' },
        E: { id: 'E', owner: 'faction_1' },
    };
    const regionElevById = { A: 0.68, B: 0.68, C: 0.68, D: 0.68, E: 0.68 };
    const mgr = new WebglIndicatorsManager();
    const theme = getStrategicTheme('paper_staff');

    const count = mgr.sync({
        campaignMap,
        regionElevById,
        territories,
        factions: {
            faction_1: { id: 'faction_1', color: '#2563eb' },
            faction_2: { id: 'faction_2', color: '#dc2626' },
        },
        sandbox: {
            missions: {
                byId: {
                    m_detour: {
                        id: 'm_detour',
                        type: 'MOVE_TO_TERRITORY',
                        status: 'running',
                        factionId: 'faction_1',
                        sourceTerritoryIds: ['A'],
                        targetTerritoryId: 'C',
                    },
                },
            },
        },
        theme,
        elapsedSec: 1.0,
    });

    assert.equal(count, 1);
    const arrowInfo = mgr.getDebugSummary().arrows[0];
    assert.equal(arrowInfo.isGroundedPath, true, 'MOVE indicator must use grounded pathfinding route arrow');
    assert.deepEqual(arrowInfo.routeIds, ['A', 'D', 'E', 'C'], 'MOVE route must detour around enemy territory B');

    // 验证生成的贴地路线网格：零垂直 3D 墙体 (aWall 全为 0)，所有顶点紧贴地表高度 (0.68 + 0.085)，且路径几何绕经北侧 D/E 远离敌占区 B
    const routeMesh = mgr.group.children.find((child) => child.isMesh && child.geometry?.attributes?.aWall);
    assert.ok(routeMesh, 'grounded pathfinding ribbon mesh should be present');
    const walls = routeMesh.geometry.attributes.aWall.array;
    for (let i = 0; i < walls.length; i += 1) {
        assert.equal(walls[i], 0, 'grounded pathfinding arrow must have zero 3D vertical bevel walls');
    }
    const pos = routeMesh.geometry.attributes.position.array;
    const [bWx, , bWz] = planeToWorld(0.50, 0.50, 0);
    let maxY = -Infinity;
    let minDistToEnemyB = Infinity;
    for (let i = 0; i < pos.length; i += 3) {
        if (pos[i + 1] > maxY) maxY = pos[i + 1];
        const distB = Math.hypot(pos[i] - bWx, pos[i + 2] - bWz);
        if (distB < minDistToEnemyB) minDistToEnemyB = distB;
    }
    assert.ok(maxY < 0.85, `pathfinding arrow must hug ground elevation instead of floating in air (maxY=${maxY})`);
    assert.ok(minDistToEnemyB > 6.0, `detour route geometry must steer clear of enemy territory B (minDist=${minDistToEnemyB})`);
    mgr.dispose();
});

test('WebglSandtableCamera trauma shake offsets camera pose, decays to zero, and respects disable toggle', () => {
    const cam = new WebglSandtableCamera(16 / 9);
    const restX = cam.camera.position.x;
    const restZ = cam.camera.position.z;

    cam.addTrauma(0.8);
    assert.ok(cam.trauma > 0.7);
    const stillActive = cam.step(0.016);
    assert.equal(stillActive, true);
    const shakeDelta = Math.hypot(cam.camera.position.x - restX, cam.camera.position.z - restZ);
    assert.ok(shakeDelta > 0.05, `expected camera shake delta > 0.05, got ${shakeDelta}`);

    for (let i = 0; i < 40; i++) {
        cam.step(0.025);
    }
    assert.equal(cam.trauma, 0);
    assert.ok(Math.abs(cam.camera.position.x - restX) < 1e-4);
    assert.ok(Math.abs(cam.camera.position.z - restZ) < 1e-4);

    cam.setShakeEnabled(false);
    cam.addTrauma(0.9);
    assert.equal(cam.trauma, 0);
    cam.step(0.016);
    assert.ok(Math.abs(cam.camera.position.x - restX) < 1e-4);
    assert.ok(Math.abs(cam.camera.position.z - restZ) < 1e-4);
});

test('WebglCombatVfxManager.triggerTerritoryPulse creates localized shockwave ring and sparks without touching camera', () => {
    const campaign = generateCampaignMap({ seed: 'LOCAL-PULSE-CHECK', regionCount: 24, archetype: 'continental' });
    const firstRegion = Object.values(campaign.regionsById)[0];
    const vfx = new WebglCombatVfxManager();

    const ok = vfx.triggerTerritoryPulse({
        territoryId: firstRegion.id,
        regionsById: campaign.regionsById,
        color: '#38d9f5',
        kind: 'occupation_changed',
        elapsedSec: 2.5,
    });
    assert.equal(ok, true);
    assert.equal(vfx.shockwaveRings.size, 1);
    assert.equal(vfx.particles.filter((p) => p.active).length, 10);

    const missing = vfx.triggerTerritoryPulse({
        territoryId: 'NON_EXISTENT',
        regionsById: campaign.regionsById,
    });
    assert.equal(missing, false);
    vfx.dispose();
});

test('buildSandtableWorldGeometry welds shared MOUNTAINS-PLAINS seam vertices to identical heights with no internal skirts', () => {
    const seamMap = {
        borders: [
            {
                leftId: 'reg_mtn',
                rightId: 'reg_pln',
                a: [0.5, 0.25],
                b: [0.5, 0.75],
            },
        ],
        regionsById: {
            reg_mtn: {
                id: 'reg_mtn',
                terrain: 'MOUNTAINS',
                isCoast: false,
                hubTier: 1,
                planeX: 0.35,
                planeY: 0.5,
                polygon: [[0.2, 0.25], [0.5, 0.25], [0.5, 0.75], [0.2, 0.75]],
            },
            reg_pln: {
                id: 'reg_pln',
                terrain: 'PLAINS',
                isCoast: false,
                hubTier: 1,
                planeX: 0.65,
                planeY: 0.5,
                polygon: [[0.5, 0.25], [0.8, 0.25], [0.8, 0.75], [0.5, 0.75]],
            },
        },
    };
    const built = buildSandtableWorldGeometry(seamMap);
    const pos = built.terrainGeom.getAttribute('position');
    const norm = built.terrainGeom.getAttribute('normal');
    const regAttr = built.terrainGeom.getAttribute('aRegionIndex');
    const planeAttr = built.terrainGeom.getAttribute('aPlanePos');

    const mtnHeights = [];
    const plnHeights = [];
    let internalSkirtCount = 0;
    for (let i = 0; i < pos.count; i += 1) {
        const px = planeAttr.getX(i);
        const py = planeAttr.getY(i);
        const wy = pos.getY(i);
        const nx = norm.getX(i);
        const ny = norm.getY(i);
        const rIdx = regAttr.getX(i);
        const onSeam = Math.abs(px - 0.5) < 1e-4 && (Math.abs(py - 0.25) < 1e-4 || Math.abs(py - 0.75) < 1e-4);
        if (onSeam) {
            if (Math.abs(ny) < 1e-4 && Math.abs(nx) > 0.8) internalSkirtCount += 1;
            else if (Math.abs(ny) > 0.4 && rIdx === 0) mtnHeights.push(wy);
            else if (Math.abs(ny) > 0.4 && rIdx === 1) plnHeights.push(wy);
        }
        if (Math.abs(ny) > 1e-3) {
            assert.ok(ny >= 0.479, `top/bevel smooth normal y must stay >= 0.48, got ${ny}`);
        }
    }

    assert.equal(internalSkirtCount, 0, 'shared interior seam edge must emit zero vertical cliff skirts');
    assert.ok(mtnHeights.length > 0 && plnHeights.length > 0);
    mtnHeights.forEach((yM) => {
        plnHeights.forEach((yP) => {
            assert.ok(Math.abs(yM - yP) < 1e-5, `welded shared seam vertex height mismatch: ${yM} vs ${yP}`);
        });
    });
    assert.ok(Array.isArray(built.sharedBorderArcs) && built.sharedBorderArcs.length === 1);
    assert.ok(typeof built.sampleBorderElev === 'function' && Number.isFinite(built.sampleBorderElev(0.5, 0.5)));
});
