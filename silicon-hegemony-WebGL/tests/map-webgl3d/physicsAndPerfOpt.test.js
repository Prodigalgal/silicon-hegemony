import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';

import { createInitialGameState } from '@silicon-hegemony/core/game/utils.js';
import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { damageWorldSite } from '@silicon-hegemony/core/game/sovereignty/worldSites.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { IMPACT_KINDS, ProjectilePool } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';
import { ERA_IDS } from '@silicon-hegemony/core/game/eraCatalog.js';

import { WebglProjectilesLayer } from '../../src/map-webgl3d/webglProjectilesLayer.js';
import { WebglVolumetricVfxLayer } from '../../src/map-webgl3d/webglVolumetricVfxLayer.js';
import { WebglGpuParticlesLayer } from '../../src/map-webgl3d/webglGpuParticlesLayer.js';
import { WebglRibbonTrailsLayer } from '../../src/map-webgl3d/webglRibbonTrailsLayer.js';
import { buildContinuousPixelSandboxGeometry } from '../../src/map-webgl3d/webglContinuousTerrainBuilder.js';
import { WebglWorldSitesLayer } from '../../src/map-webgl3d/webglWorldSitesLayer.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { worldToPlane } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { ArtAssetRegistry } from '../../src/assets/artAssetRegistry.js';

test('近战攻击特效尺度克制：贴合微缩士兵体型，杜绝超大号夸张光效', () => {
    const pool = new ProjectilePool();
    const sim = { projectiles: pool, _factionEraByIdx: new Uint8Array([1, 1, 1, 1]) };
    const projLayer = new WebglProjectilesLayer();
    const volLayer = new WebglVolumetricVfxLayer();
    const gpuLayer = new WebglGpuParticlesLayer();
    const ribbonLayer = new WebglRibbonTrailsLayer();
    try {
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_CLASH, factionIdx: 0, x: 0.4, y: 0.4, yaw: 0.5, duration: 0.24, radius: 0.0044 });
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_SPEAR_THRUST, factionIdx: 0, x: 0.41, y: 0.4, yaw: 1.0, duration: 0.22, radius: 0.004 });
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_SHIELD_BASH, factionIdx: 0, x: 0.42, y: 0.4, yaw: 0.3, duration: 0.26, radius: 0.0046 });
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_ZOMBIE_BITE, factionIdx: 0, x: 0.43, y: 0.4, yaw: 1.8, duration: 0.24, radius: 0.0044 });
        projLayer.sync({
            battlefieldSim: sim,
            elapsedSec: 0.02,
            volumetricVfx: volLayer,
            gpuParticles: gpuLayer,
            ribbonTrails: ribbonLayer,
        });

        assert.equal(volLayer.slashArcs.length, 1);
        assert.ok(volLayer.slashArcs[0].scale <= 0.32, `步兵弯月刀光 scale 应克制在 <=0.32，当前=${volLayer.slashArcs[0].scale}`);
        assert.ok(volLayer.slashArcs[0].life <= 0.18, `步兵刀光时长应利落短促 <=0.18s，当前=${volLayer.slashArcs[0].life}`);

        const spear = volLayer.spearThrusts.find((s) => s.mode === 0);
        assert.ok(spear && spear.scaleZ <= 0.45, `长矛直刺矛芒长度应贴合体型 <=0.45，当前=${spear?.scaleZ}`);

        assert.equal(volLayer.shieldWaves.length, 1);
        assert.ok(volLayer.shieldWaves[0].scale <= 0.36, `盾击冲击波尺度应贴合盾面 <=0.36，当前=${volLayer.shieldWaves[0].scale}`);

        const zombieClaw = volLayer.spearThrusts.find((s) => s.mode === 3);
        assert.ok(zombieClaw && zombieClaw.scaleZ <= 0.35, `丧尸毒爪尺度应紧凑 <=0.35，当前=${zombieClaw?.scaleZ}`);
    } finally {
        projLayer.dispose();
        volLayer.dispose();
        gpuLayer.dispose();
        ribbonLayer.dispose();
    }
});

test('地形法线 O(1) 零分配采样 + 建筑纯掉血零重建契约', () => {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { name: '蓝穹联邦', isHuman: true },
            { name: '赤铁帝国', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: 'WEBGL-PHYS-PERF-01',
            archetype: 'continental',
            regionCount: 36,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra: ERA_IDS.MODERN,
        },
    );
    const state = engine.initializeState(raw);
    const sim = new BattlefieldSimulation({ seed: 777 });
    sim.seedInitialArmies(state);

    const terrain = buildContinuousPixelSandboxGeometry(state.campaignMap);
    const registry = new ArtAssetRegistry();
    const sitesLayer = new WebglWorldSitesLayer({ assetRegistry: registry });
    try {
        // 1. 验证 sampleSurfaceNormal 零分配单位法线（输出为 [nx, ny, nz] 三元数组）
        assert.equal(typeof terrain.sampleSurfaceNormal, 'function', '地形构建结果必须导出 sampleSurfaceNormal');
        const reusableOut = [0, 1, 0];
        let slopedCount = 0;
        for (let k = 0; k < 25; k += 1) {
            const px = 0.1 + (k % 5) * 0.2;
            const py = 0.1 + Math.floor(k / 5) * 0.2;
            const ret = terrain.sampleSurfaceNormal(px, py, reusableOut);
            assert.strictEqual(ret, reusableOut, 'sampleSurfaceNormal 必须原地写入并复用调用方 out 数组');
            const len = Math.hypot(ret[0], ret[1], ret[2]);
            assert.ok(Math.abs(len - 1) < 1e-3, `法线必须是单位向量，实际长度=${len}`);
            assert.ok(ret[1] > 0.25, `地表法线必须朝上(ny > 0.25)，当前=${ret[1]}`);
            if (ret[1] < 0.9999) slopedCount += 1;
        }
        assert.ok(slopedCount > 0, '地形法线采样应在丘陵/坡地返回真实倾斜法线');

        // 2. 验证建筑纯掉血时 WebglWorldSitesLayer 完全跳过全量重建（0 次 sampleSurfaceElev 调用！）
        let elevCalls = 0;
        const trackedElev = (px, py) => {
            elevCalls += 1;
            return terrain.sampleBorderElev(px, py);
        };
        const city = Object.values(state.worldSites.byId).find((s) => s && s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId);
        const enemyFid = Object.keys(state.factions).find((id) => id !== city.ownerFactionId);
        assert.ok(city);

        // 先触发一次首次掉血并完成初始同步
        damageWorldSite(state, city.id, 10, { attackerFactionId: enemyFid });
        sitesLayer.sync({
            campaignMap: state.campaignMap,
            worldSites: state.worldSites,
            factions: state.factions,
            battlefieldSim: sim,
            sampleSurfaceElev: trackedElev,
            elapsedSec: 0.1,
            renderDt: 0.016,
            isPaused: false,
        });
        assert.ok(elevCalls > 0, '首次同步应采样建筑高度');
        const callsAfterInit = elevCalls;

        // 连续 10 帧仅建筑小额掉血（structureRevision 不变），应零全量重建、零高度重采样！
        for (let f = 1; f <= 10; f += 1) {
            damageWorldSite(state, city.id, 1, { attackerFactionId: enemyFid });
            sitesLayer.sync({
                campaignMap: state.campaignMap,
                worldSites: state.worldSites,
                factions: state.factions,
                battlefieldSim: sim,
                sampleSurfaceElev: trackedElev,
                elapsedSec: 0.1 + f * 0.016,
                renderDt: 0.016,
                isPaused: false,
            });
        }
        assert.equal(elevCalls, callsAfterInit, '纯掉血帧必须 O(1) 跳过静态建筑全量重建，sampleSurfaceElev 调用增量必须为 0');
    } finally {
        sitesLayer.dispose();
        terrain.geometry?.dispose?.();
    }
});

test('列车弯道铰接物理：车厢沿铁路折线航点自然弯折，不再直挺伸出弯道外侧', () => {
    const layer = new WebglSandboxConvoysLayer();
    try {
        // 构造 L 型 90 度铁路弯道：从西向东到拐角 (0.46, 0.50)，再向南行进至 (0.46, 0.56)
        // 机车刚过拐角到达 (0.46, 0.508)，朝正南 (+Y, yaw = PI/2)；末尾第 3 节车厢应拐在西侧水平轨道上！
        const curvedTrain = {
            id: 99,
            mode: 'rail',
            factionId: 'red',
            status: 'enroute',
            eraIndex: 3,
            x: 0.46,
            y: 0.508,
            yaw: Math.PI / 2,
            cargoScale: 2.2,
            waypoints: [
                [0.38, 0.50],
                [0.46, 0.50],
                [0.46, 0.58],
            ],
            waypointIdx: 2,
        };
        layer.sync({
            battlefieldSim: { convoys: [curvedTrain], airSorties: [] },
            factions: { red: { color: '#ef4444' } },
            sampleSurfaceElev: () => 0.70,
            elapsedSec: 1.0,
            enabled: true,
        });
        assert.equal(layer.wagonMesh.count, 3, '应渲染 3 节后挂车厢');
        const rearMat = new Matrix4();
        layer.wagonMesh.getMatrixAt(2, rearMat);
        const rearWorldPos = new Vector3().setFromMatrixPosition(rearMat);
        const [rearPlaneX, rearPlaneY] = worldToPlane(rearWorldPos.x, rearWorldPos.z);

        assert.ok(rearPlaneX < 0.456, `末节车厢应沿弯道拐向西侧轨道(x < 0.456)，实际 x=${rearPlaneX.toFixed(4)}`);
        assert.ok(Math.abs(rearPlaneY - 0.50) < 0.006, `末节车厢应贴合西段水平轨道(y ≈ 0.50)，实际 y=${rearPlaneY.toFixed(4)}`);
    } finally {
        layer.dispose();
    }
});
