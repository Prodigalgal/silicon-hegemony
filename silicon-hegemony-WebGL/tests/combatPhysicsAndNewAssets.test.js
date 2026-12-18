import test from 'node:test';
import assert from 'node:assert/strict';

import {
    BATTLEFIELD_ROLES,
} from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import {
    PROJECTILE_KINDS,
    ProjectilePool,
} from '@silicon-hegemony/core/game/battlefield/projectilePool.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import {
    ArtAssetRegistry,
    SITE_ASSET_IDS,
    UNIT_ASSET_IDS,
} from '../src/assets/index.js';
import { computeProjectileWorldY } from '../src/map-webgl3d/webglProjectilesLayer.js';
import { WebglVoxelUnitsLayer } from '../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { WebglSandboxConvoysLayer } from '../src/map-webgl3d/webglSandboxConvoysLayer.js';

function assertBundleGeometryValid(bundle, label) {
    assert.ok(bundle && typeof bundle === 'object', `${label} bundle 不能为空`);
    const keys = Object.keys(bundle);
    assert.ok(keys.length > 0, `${label} 至少包含 1 个几何槽位`);
    for (const key of keys) {
        const geo = bundle[key];
        if (!geo || !geo.attributes?.position) continue;
        const pos = geo.attributes.position;
        assert.ok(pos.count > 0, `${label}.${key} 顶点数必须 > 0`);
        for (let i = 0; i < pos.array.length; i += 1) {
            assert.equal(Number.isFinite(pos.array[i]), true, `${label}.${key} 含 NaN/Infinity 顶点`);
        }
    }
}

test('WebGL 新资产解耦契约：11 套全新 3D 兵种/防空机枪阵地/防空导弹阵地/货运停车场资产通过独立注册与零 NaN 校验', () => {
    const registry = new ArtAssetRegistry();

    // 1. 3 座独立 3D 建筑模型必须映射至各自独立资产 ID（绝不混用）
    const samAssetId = registry.resolveSiteArchetype({ kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE }, 3)?.assetId;
    const aaMgAssetId = registry.resolveSiteArchetype({ kind: WORLD_SITE_KINDS.AA_MG_TURRET }, 3)?.assetId;
    const motorPoolAssetId = registry.resolveSiteArchetype({ kind: WORLD_SITE_KINDS.MOTOR_POOL }, 3)?.assetId;
    assert.equal(samAssetId, SITE_ASSET_IDS.AIR_DEFENSE_SAM);
    assert.equal(aaMgAssetId, SITE_ASSET_IDS.AA_MG_TURRET);
    assert.equal(motorPoolAssetId, SITE_ASSET_IDS.MOTOR_POOL);
    assert.notEqual(samAssetId, aaMgAssetId, '防空导弹阵地与防空机枪阵地必须拥有完全独立的 3D 建模资产');

    const newSiteAssetIds = [
        SITE_ASSET_IDS.AIR_DEFENSE_SAM,
        SITE_ASSET_IDS.AA_MG_TURRET,
        SITE_ASSET_IDS.MOTOR_POOL,
    ];
    for (const id of newSiteAssetIds) {
        assertBundleGeometryValid(registry.acquireGeometryBundle(id), id);
    }

    // 2. 8 套新增 3D 兵种资产（涵盖原始至现代全线 + 独立防空导弹车）
    const newUnitAssetIds = [
        UNIT_ASSET_IDS.ARCHER_ANCIENT,
        UNIT_ASSET_IDS.SNIPER_MODERN,
        UNIT_ASSET_IDS.CHARIOT_ANCIENT,
        UNIT_ASSET_IDS.IFV_MODERN,
        UNIT_ASSET_IDS.JAVELIN_ANCIENT,
        UNIT_ASSET_IDS.ROCKET_TROOPER_MODERN,
        UNIT_ASSET_IDS.SHIELDBEARER_ANCIENT,
        UNIT_ASSET_IDS.BREACHER_MODERN,
        UNIT_ASSET_IDS.SAM_VEHICLE_MODERN,
    ];
    for (const id of newUnitAssetIds) {
        assertBundleGeometryValid(registry.acquireGeometryBundle(id), id);
    }
});

test('WebGL 真实弹道防弯折数学不变量：子弹跨海湾低水域飞行时 3D 高度恒定零下沉，仅遇更高山坡时安全抬升', () => {
    const pool = new ProjectilePool();
    const pIdx = pool.fireForUnit({
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        factionIdx: 0,
        startX: 0.20,
        startY: 0.50,
        targetX: 0.40,
        targetY: 0.50,
        unitEra: 3,
        hitRate: 1.0,
    });
    assert.ok(pIdx >= 0);

    // 模拟地形高程函数：x in [0.25, 0.35] 为低海湾水面 (0.08)，两侧为陆地 (0.68)，x >= 0.45 为高山 (1.35)
    const sampleElev = (x) => {
        if (x >= 0.25 && x <= 0.35) return 0.08;
        if (x >= 0.45) return 1.35;
        return 0.68;
    };

    const yOverOriginLand = computeProjectileWorldY(pool, pIdx, 0.22, 0.50, 0.002, sampleElev);
    const yOverBayWater = computeProjectileWorldY(pool, pIdx, 0.30, 0.50, 0.002, sampleElev);
    const yOverDestLand = computeProjectileWorldY(pool, pIdx, 0.38, 0.50, 0.002, sampleElev);
    const yOverTallHill = computeProjectileWorldY(pool, pIdx, 0.48, 0.50, 0.002, sampleElev);

    assert.equal(yOverBayWater, yOverOriginLand, '子弹飞越海湾水面时 3D 高度必须与陆地起射高度完全一致，绝不可下沉折弯！');
    assert.equal(yOverDestLand, yOverOriginLand, '飞越对岸陆地时仍保持同一绝对平直高度！');
    assert.ok(yOverTallHill >= 1.35 + 0.05, '飞越更高山脊时仍保持地表安全净空，不穿入山体');
});

test('WebGL 新兵种 15 角色槽位渲染与 3D 伞兵降落伞/盘旋空投渲染全链路无报错', () => {
    const registry = new ArtAssetRegistry();

    // 1. 15 角色全开槽位渲染验证
    const unitsLayer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    const count = 15;
    const fakeSim = {
        capacity: count,
        activeCount: count,
        aliveListLen: count,
        aliveIndices: Int32Array.from({ length: count }, (_, i) => i),
        alive: Uint8Array.from({ length: count }, () => 1),
        role: Uint8Array.from({ length: count }, (_, i) => i),
        factionIdx: Uint8Array.from({ length: count }, () => 0),
        factionIds: ['faction_1'],
        unitEra: Uint8Array.from({ length: count }, (_, i) => (i % 2 === 0 ? 0 : 3)),
        x: Float32Array.from({ length: count }, (_, i) => 0.25 + i * 0.01),
        y: Float32Array.from({ length: count }, () => 0.45),
        prevX: Float32Array.from({ length: count }, (_, i) => 0.25 + i * 0.01),
        prevY: Float32Array.from({ length: count }, () => 0.45),
        vx: Float32Array.from({ length: count }, () => 0.002),
        vy: Float32Array.from({ length: count }, () => 0),
        yaw: Float32Array.from({ length: count }, () => 0.4),
        prevYaw: Float32Array.from({ length: count }, () => 0.4),
        turretYaw: Float32Array.from({ length: count }, () => 0.8),
        prevTurretYaw: Float32Array.from({ length: count }, () => 0.8),
        stridePhase: Float32Array.from({ length: count }, () => 1.2),
        fireRecoil: Float32Array.from({ length: count }, () => 0.3),
        hp: Float32Array.from({ length: count }, () => 100),
        maxHp: Float32Array.from({ length: count }, () => 100),
        veteranRank: Uint8Array.from({ length: count }, () => 2),
        embarkedFerryId: Int32Array.from({ length: count }, () => -1),
        carryKind: Uint8Array.from({ length: count }, () => 0),
        taskState: Uint8Array.from({ length: count }, () => 0),
        suppressedSec: Float32Array.from({ length: count }, () => 0),
        corpsId: Int32Array.from({ length: count }, () => -1),
        simTimeSec: 12.5,
        stepAccumSec: 0.025,
    };
    const factions = { faction_1: { color: '#38bdf8' } };
    unitsLayer.sync({
        battlefieldSim: fakeSim,
        factions,
        sampleSurfaceElev: () => 0.68,
        elapsedSec: 12.5,
        renderDt: 0.016,
    });
    assert.ok(unitsLayer.renderedCount >= 15, `全部 15 类兵种应成功渲染，actual=${unitsLayer.renderedCount}`);

    // 2. 伞兵降落伞 + 盘旋空投运输机 + 停车场返程货车渲染验证
    const convoysLayer = new WebglSandboxConvoysLayer({ assetRegistry: registry });
    const convoySim = {
        convoys: [
            {
                id: 1,
                factionId: 'faction_1',
                mode: 'air',
                eraIndex: 3,
                airMissionType: 'paratroop_drop',
                status: 'orbit_drop',
                x: 0.42,
                y: 0.48,
                prevX: 0.418,
                prevY: 0.48,
                z: 0.032,
                prevZ: 0.032,
                yaw: 0.9,
                prevYaw: 0.85,
                pitch: 0,
                roll: 0.35,
                cargoScale: 1.4,
            },
            {
                id: 2,
                factionId: 'faction_1',
                mode: 'road',
                eraIndex: 3,
                status: 'returning',
                x: 0.35,
                y: 0.46,
                prevX: 0.349,
                prevY: 0.46,
                z: 0,
                prevZ: 0,
                yaw: 1.5,
                prevYaw: 1.5,
                cargoScale: 1.0,
            },
        ],
        paratrooperDrops: [
            {
                id: 101,
                factionId: 'faction_1',
                x: 0.42,
                y: 0.48,
                z: 0.022,
                ageSec: 1.1,
                swayPhase: 0.6,
            },
            {
                id: 102,
                factionId: 'faction_1',
                x: 0.424,
                y: 0.482,
                z: 0.015,
                ageSec: 1.8,
                swayPhase: 2.1,
            },
        ],
        simTimeSec: 12.5,
        stepAccumSec: 0.025,
    };
    convoysLayer.sync({
        battlefieldSim: convoySim,
        factions,
        sampleSurfaceElev: () => 0.68,
        elapsedSec: 12.5,
        renderDt: 0.016,
    });
    assert.ok(convoysLayer.renderedCount >= 2, `空投盘旋机与停车场返程货车均应可见渲染，actual=${convoysLayer.renderedCount}`);
    assert.equal(convoysLayer.renderedParatrooperDrops, 2, '应统计渲染 2 名空中开伞伞兵');
    assert.equal(convoysLayer.supplyChuteMesh.count, 2, '应渲染 2 顶 3D 伞兵降落伞顶棚');
    assert.equal(convoysLayer.paratrooperHullMesh.count, 2, '应渲染 2 名悬挂于伞下的 3D 伞兵实体');
});

test('4. 丧尸 3D 独立解耦体素资产、16 兵种含丧尸渲染与单兵选中金色 4 角选框验证', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const registry = new ArtAssetRegistry();

    const zombieBundle = registry.acquireGeometryBundle(UNIT_ASSET_IDS.ZOMBIE_HORDE);
    assertBundleGeometryValid(zombieBundle, 'unit.zombie_horde');

    const unitsLayer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    const count = 16;
    const roles = Array.from({ length: count }, (_, idx) => idx);
    const fakeSim = {
        capacity: count,
        activeCount: count,
        aliveListLen: count,
        aliveIndices: Int32Array.from({ length: count }, (_, idx) => idx),
        alive: Uint8Array.from({ length: count }, () => 1),
        role: Uint8Array.from(roles),
        unitEra: Uint8Array.from({ length: count }, () => 3),
        factionIdx: Uint8Array.from({ length: count }, (_, idx) => (idx === 15 ? 1 : 0)),
        factionIds: ['faction_1', 'zombie_horde'],
        x: Float32Array.from({ length: count }, (_, idx) => 0.30 + idx * 0.014),
        y: Float32Array.from({ length: count }, () => 0.45),
        prevX: Float32Array.from({ length: count }, (_, idx) => 0.30 + idx * 0.014),
        prevY: Float32Array.from({ length: count }, () => 0.45),
        vx: new Float32Array(count),
        vy: new Float32Array(count),
        yaw: new Float32Array(count),
        prevYaw: new Float32Array(count),
        turretYaw: new Float32Array(count),
        prevTurretYaw: new Float32Array(count),
        stridePhase: new Float32Array(count),
        prevStridePhase: new Float32Array(count),
        hp: Float32Array.from({ length: count }, () => 340),
        maxHp: Float32Array.from({ length: count }, () => 340),
        embarkedFerryId: Int32Array.from({ length: count }, () => -1),
        corpsId: Int32Array.from({ length: count }, () => -1),
        simTimeSec: 15.0,
        stepAccumSec: 0.025,
    };
    unitsLayer.sync({
        battlefieldSim: fakeSim,
        factions: { faction_1: { color: '#38bdf8' } },
        sampleSurfaceElev: () => 0.68,
        selectedUnitIdx: 15,
        elapsedSec: 15.0,
        renderDt: 0.016,
    });
    assert.equal(unitsLayer.renderedCount, 16, '含丧尸（role 15）在内的全部 16 类单位应完整渲染');
    assert.ok(unitsLayer.rallyRingMesh.count >= 1, '选中单个单位时应渲染金色 4 角 RTS 战术选框高亮');

    // 验证已移除补给线/合围断补残留文案且已新增 UnitDetailPanel
    const bridgeSrc = fs.readFileSync(path.resolve(rootDir, 'src/components/MapRuntimeWebgl3dBridge.jsx'), 'utf8');
    const corpsSrc = fs.readFileSync(path.resolve(rootDir, 'src/components/hud/CorpsDetailPanel.jsx'), 'utf8');
    const unitPanelSrc = fs.readFileSync(path.resolve(rootDir, 'src/components/hud/UnitDetailPanel.jsx'), 'utf8');
    assert.equal(bridgeSrc.includes('补给线:'), false, 'MapRuntimeWebgl3dBridge 不得残留“补给线:”文案');
    assert.equal(corpsSrc.includes('合围断补'), false, 'CorpsDetailPanel 不得残留“合围断补”文案');
    assert.ok(unitPanelSrc.includes('data-testid="unit-detail-panel"'), '必须存在左侧单兵详细属性面板 UnitDetailPanel');
});
