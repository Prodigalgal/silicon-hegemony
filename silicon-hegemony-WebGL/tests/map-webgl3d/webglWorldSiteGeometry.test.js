import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { getSiteFootprint, siteFootprintDistance } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { planeToWorld, worldToPlane } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { WebglWorldSitesLayer } from '../../src/map-webgl3d/webglWorldSitesLayer.js';
import { handleCanvasClick } from '../../src/map-webgl3d/webglSandtableInput.js';

test('实体建筑点击打开详情，建造模式下同一点击执行翻新', () => {
    const site = { id: 'warehouse', kind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, planeX: 0.51, planeY: 0.52,
        ownerFactionId: 'red', regionId: 'region', status: 'operational' };
    const selected = [];
    const builds = [];
    const runtime = {
        state: { humanFactionId: 'red' },
        isPixelSandboxMesh: true,
        isTacticalTileMesh: false,
        cameraCtrl: { camera: {} },
        raycaster: { setFromCamera() {} },
        worldSitesLayer: { pickSite: () => site },
        pickPlaneAtScreen: () => [0.5, 0.5],
        pickFlagAtScreen: () => null,
        pickRegionAtScreen: () => site.regionId,
        callbacks: { onSiteSelect: (id) => selected.push(id), onBuildAtPoint: (order) => builds.push(order) },
    };
    assert.equal(handleCanvasClick(runtime, 50, 50), true);
    assert.deepEqual(selected, [site.id]);
    runtime.state.armedBuildSiteKind = site.kind;
    assert.equal(handleCanvasClick(runtime, 50, 50), true);
    assert.deepEqual(selected, [site.id]);
    assert.deepEqual(builds, [{ kind: site.kind, planeX: site.planeX, planeY: site.planeY, regionId: site.regionId }]);
});

test('4.4 米草屋与 0.9 × 1.95 米门洞在真实模型尺寸上开合，施工只逐段出现', () => {
    const layer = new WebglWorldSitesLayer();
    const site = { id: 'res:metric', ownerFactionId: 'red', kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
        level: 1, status: 'operational', planeX: 0.5, planeY: 0.5, modelYaw: 0, hp: 200, maxHp: 200 };
    const matrix = new THREE.Matrix4();
    const campaignMap = { seed: 'metric-residential-fixture', regionsById: {} };
    const factions = { red: { era: { index: 0 } } };
    const sampleSurfaceElev = () => 0.75;
    const sync = (revision) => layer.sync({ campaignMap, factions, sampleSurfaceElev, worldSites: { revision, byId: { [site.id]: site } } });
    try {
        sync(1);
        const model = layer._assetBuckets.get('site.residential.ancient').naturalMesh;
        model.geometry.computeBoundingBox();
        model.getMatrixAt(0, matrix);
        const worldTop = new THREE.Vector3(0, model.geometry.boundingBox.max.y, 0).applyMatrix4(matrix).y;
        assert.ok(Math.abs(worldTop - 0.75 - metresToWorld(4.4)) < 0.0001);
        layer._doorMesh.getMatrixAt(0, matrix);
        assert.ok(Math.abs(matrix.elements[0] - metresToWorld(0.90)) < 0.00001);
        assert.ok(Math.abs(matrix.elements[5] - metresToWorld(1.95)) < 0.00001);
        const closed = matrix.clone();
        const openVisit = { siteId: site.id, doorOpen: 1, phase: 'enter' };
        layer.animate({ elapsedSec: 10, dt: 0.05, isPaused: false, battlefieldSim: { residentialVisits: new Map([[1, openVisit]]) } });
        layer._doorMesh.getMatrixAt(0, matrix);
        assert.ok(Math.abs(matrix.elements[8]) > 0.001);
        assert.deepEqual(matrix.elements.slice(12, 15), closed.elements.slice(12, 15));

        site.status = 'constructing';
        site.buildProgress = 0.35;
        sync(2);
        model.getMatrixAt(0, matrix);
        const unscaledTop = new THREE.Vector3(0, model.geometry.boundingBox.max.y, 0).applyMatrix4(matrix).y;
        assert.ok(Math.abs(unscaledTop - worldTop) < 1e-6);
        assert.ok(Math.abs(model.geometry.getAttribute('aConstructionCutoff').getX(0) - 0.52 * 0.35) < 1e-6);

        site.level = 2;
        site.modelExpansion = 1;
        sync(3);
        model.getMatrixAt(0, matrix);
        const resized = getSiteFootprint(site, { campaignMap, eraIndex: 0 });
        assert.ok(Math.abs(matrix.elements[0] - resized.scale) < 1e-6);
        assert.ok(Math.abs(matrix.elements[5] - resized.scaleY) < 1e-6);
        const expandedTop = new THREE.Vector3(0, model.geometry.boundingBox.max.y, 0).applyMatrix4(matrix).y;
        assert.ok(Math.abs(expandedTop - 0.75 - metresToWorld(4.4 * 1.075)) < 1e-6);
        site.status = 'operational';
        sync(4);
        layer._doorMesh.getMatrixAt(0, matrix);
        assert.ok(Math.abs(matrix.elements[0] - metresToWorld(0.90 * 1.10)) < 1e-6);
        assert.ok(Math.abs(matrix.elements[5] - metresToWorld(1.95 * 1.075)) < 1e-6);
    } finally {
        layer.dispose();
    }
});

function assertSiteModelFootprints(includeKind = () => true) {
    const registry = new ArtAssetRegistry();
    const layer = new WebglWorldSitesLayer({ assetRegistry: registry });
    try {
        const visited = new Set();
        const catalog = registry.getSiteArchetypeSpecs().filter(({ siteKind }) => includeKind(siteKind));
        const variants = catalog.map((rule) => ({
            kind: rule.siteKind,
            isCapital: rule.isCapital ?? false,
            eraIndex: rule.minEra,
            hasRunway: rule.hasRunway,
            assetId: rule.assetId,
            status: 'operational',
        }));
        const ruinAssetId = registry.getRuinAssetSpec().assetId;
        const expected = new Set(catalog.map(({ assetId }) => assetId));
        if (includeKind(WORLD_SITE_KINDS.CITY)) {
            expected.add(ruinAssetId);
            variants.push({ kind: WORLD_SITE_KINDS.CITY, eraIndex: 1, assetId: ruinAssetId, status: 'ruined' });
        }
        assert.ok(expected.size, 'no registered building models selected');
        const matrix = new THREE.Matrix4();
        const point = new THREE.Vector3();
        for (const [index, { kind, isCapital, eraIndex, assetId, status, hasRunway }] of variants.entries()) {
            const site = {
                id: `test-site-${index}`,
                kind,
                isCapital,
                level: index % 4 + 1,
                status,
                ownerFactionId: 'test',
                planeX: 0.47,
                planeY: 0.54,
                waterYaw: Math.PI / 3,
                ...(hasRunway ? { runway: { x: 0.5, y: 0.5, yaw: 0, length: 15, width: 1.75 } } : {}),
            };
            const campaignMap = { seed: 'site-outline', regionsById: {}, regionCount: index % 2 === 0 ? 56 : 280 };
            layer.sync({
                campaignMap,
                worldSites: { revision: index + 1, byId: { [site.id]: site } },
                factions: { test: { era: { index: eraIndex } } },
                sampleSurfaceElev: () => 0.75,
            });
            const mesh = layer._assetBuckets.get(assetId)?.naturalMesh;
            assert.ok(mesh?.visible && mesh.count === 1, assetId);
            mesh.getMatrixAt(0, matrix);
            const footprint = getSiteFootprint(site, { campaignMap, eraIndex });
            if (kind === WORLD_SITE_KINDS.AIRBASE) {
                mesh.geometry.computeBoundingBox();
                const dimensions = mesh.geometry.boundingBox.getSize(new THREE.Vector3())
                    .multiply(new THREE.Vector3().setFromMatrixScale(matrix));
                assert.ok(Math.abs(dimensions.x - metresToWorld(17.6)) < 1e-6, assetId);
                assert.ok(Math.abs(dimensions.y - metresToWorld(4)) < metresToWorld(0.01), assetId);
            }
            const positions = mesh.geometry.getAttribute('position');
            const projections = [];
            for (let vertex = 0; vertex < positions.count; vertex += 1) {
                point.fromBufferAttribute(positions, vertex).applyMatrix4(matrix);
                const [x, y] = worldToPlane(point.x, point.z);
                assert.ok(siteFootprintDistance(footprint, x, y) < 0.00003, assetId);
                projections.push([point.x, point.z]);
            }
            const [centerX, , centerZ] = planeToWorld(footprint.x, footprint.y);
            for (const corner of footprint.shape.corners) {
                const x = centerX + (footprint.cos * corner.x + footprint.sin * corner.z) * footprint.scale;
                const z = centerZ + (-footprint.sin * corner.x + footprint.cos * corner.z) * footprint.scale;
                assert.ok(projections.some(([px, pz]) => Math.hypot(px - x, pz - z) < 0.00003), assetId);
            }
            visited.add(assetId);
        }
        assert.deepEqual(visited, expected, 'every unique registered model, including the city ruin, must reach the geometry checks');
        return { variants: variants.length, assets: visited.size };
    } finally {
        layer.dispose();
        registry.dispose();
    }
}

test('内置建筑的全部时代与废墟资产，实例投影轮廓与共享占地一致', (t) => {
    const { variants, assets } = assertSiteModelFootprints();
    t.diagnostic(variants+' catalog variants, '+assets+' unique building models including ruins');
});

test('普通民用建筑各时代与废墟轮廓动态覆盖', (t) => {
    const ordinary = new Set([
        WORLD_SITE_KINDS.CITY, WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, WORLD_SITE_KINDS.HOSPITAL,
        WORLD_SITE_KINDS.GRANARY, WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, WORLD_SITE_KINDS.FARMSTEAD,
        WORLD_SITE_KINDS.SAWMILL, WORLD_SITE_KINDS.QUARRY, WORLD_SITE_KINDS.SMELTER,
        WORLD_SITE_KINDS.MASONRY_KILN, WORLD_SITE_KINDS.MACHINE_WORKS, WORLD_SITE_KINDS.CIVILIAN_FACTORY,
        WORLD_SITE_KINDS.POWER_PLANT, WORLD_SITE_KINDS.REFINERY, WORLD_SITE_KINDS.REPAIR_WORKSHOP,
    ].filter(Boolean));
    const { variants, assets } = assertSiteModelFootprints(kind => ordinary.has(kind));
    t.diagnostic(variants+' catalog variants, '+assets+' unique ordinary civic models including ruins');
});

test('斜视射线命中码头的实际栈桥，旁边海面不产生站点选择', () => {
    const layer = new WebglWorldSitesLayer();
    try {
        const dock = {
            id: 'dock-picked',
            kind: WORLD_SITE_KINDS.NAVAL_BASE,
            ownerFactionId: 'test',
            level: 2,
            planeX: 0.5,
            planeY: 0.5,
            waterYaw: Math.PI / 2,
            status: 'operational',
        };
        layer.sync({
            campaignMap: { seed: 'dock-pick', regionCount: 55, regionsById: {} },
            worldSites: { revision: 1, byId: { [dock.id]: dock } },
            factions: { test: { era: { index: 3 } } },
            sampleSurfaceElev: () => 0.7,
        });
        const raycaster = new THREE.Raycaster(
            new THREE.Vector3(4, 8, -0.72),
            new THREE.Vector3(-4, -7.15, 0).normalize(),
        );
        assert.equal(layer.pickSite(raycaster), dock);
        raycaster.ray.origin.z = -1.6;
        assert.equal(layer.pickSite(raycaster), null);
    } finally {
        layer.dispose();
    }
});

test('BUG 5B (WebGL): 防空机枪塔/防空导弹阵地/导弹发射井炮塔实时水平转向且炮管/发射架随射击仰角上下俯仰', () => {
    const layer = new WebglWorldSitesLayer();
    try {
        const aaMg = {
            id: 'site:anim_aa_mg',
            kind: WORLD_SITE_KINDS.AA_MG_TURRET,
            ownerFactionId: 'f1',
            level: 1,
            planeX: 0.42,
            planeY: 0.50,
            status: 'operational',
        };
        const sam = {
            id: 'site:anim_sam',
            kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
            ownerFactionId: 'f1',
            level: 1,
            planeX: 0.50,
            planeY: 0.50,
            status: 'operational',
        };
        const silo = {
            id: 'site:anim_silo',
            kind: WORLD_SITE_KINDS.MISSILE_SILO,
            ownerFactionId: 'f1',
            level: 1,
            planeX: 0.58,
            planeY: 0.50,
            status: 'operational',
        };
        layer.sync({
            campaignMap: { seed: 'turret-anim', regionCount: 55, regionsById: {} },
            worldSites: { revision: 1, byId: { [aaMg.id]: aaMg, [sam.id]: sam, [silo.id]: silo } },
            factions: { f1: { era: { index: 3 } } },
            sampleSurfaceElev: () => 0.7,
        });

        const aimMap = new Map([
            [aaMg.id, { yaw: 1.2, pitch: 0.92, lastFireSec: 10.0, targetKind: 'air' }],
            [sam.id, { yaw: -0.9, pitch: 0.85, lastFireSec: 10.0, targetKind: 'air' }],
            [silo.id, { yaw: 2.1, pitch: 1.05, lastFireSec: 10.0, targetKind: 'ballistic' }],
        ]);
        const mockSim = { simTimeSec: 10.05, _siteTurretAimById: aimMap };

        // 推进多帧使阻尼跟踪完全收敛至对空高仰角目标
        for (let f = 0; f < 30; f += 1) {
            layer.animate({ elapsedSec: 10 + f * 0.05, dt: 0.05, isPaused: false, battlefieldSim: mockSim });
        }

        assert.equal(layer._aaMgTurretMesh.count, 1);
        assert.equal(layer._aaMgBarrelMesh.count, 1);
        assert.equal(layer._samTurretMesh.count, 1);
        assert.equal(layer._samPodMesh.count, 1);
        assert.equal(layer._siloTurretMesh.count, 1);
        assert.equal(layer._siloLauncherMesh.count, 1);
        assert.equal(layer._siloAccessMesh.count, 1);
        mockSim.simTimeSec = 10.45;
        layer.animate({ elapsedSec: 10.45, dt: 0.05, isPaused: false, battlefieldSim: mockSim });
        const hatchOpen = new THREE.Matrix4();
        layer._siloAccessMesh.getMatrixAt(0, hatchOpen);

        const extractBarrelForward = (instMesh) => {
            const m = new THREE.Matrix4();
            const pos = new THREE.Vector3();
            const quat = new THREE.Quaternion();
            const scl = new THREE.Vector3();
            instMesh.getMatrixAt(0, m);
            m.decompose(pos, quat, scl);
            return new THREE.Vector3(0, 0, 1).applyQuaternion(quat).normalize();
        };

        const aaAirFwd = extractBarrelForward(layer._aaMgBarrelMesh);
        const samAirFwd = extractBarrelForward(layer._samPodMesh);
        const siloAirFwd = extractBarrelForward(layer._siloLauncherMesh);
        // 对空/弹道发射时，炮管与发射架局部 +Z 前向向量必须明显抬起（y > 0.60）且水平方位对准 yaw
        assert.ok(aaAirFwd.y > 0.65, `防空机枪对空仰射炮管应抬头，actual fwdY=${aaAirFwd.y.toFixed(3)}`);
        assert.ok(samAirFwd.y > 0.60, `防空导弹对空仰射发射箱应抬头，actual fwdY=${samAirFwd.y.toFixed(3)}`);
        assert.ok(siloAirFwd.y > 0.72, `导弹发射井发射架应高仰起竖，actual fwdY=${siloAirFwd.y.toFixed(3)}`);
        assert.ok(Math.abs(Math.atan2(aaAirFwd.x, aaAirFwd.z) - 1.2) < 0.12, '防空机枪炮塔水平转向应对准射击方位');

        // 切换防空机枪塔至对地平射（新方位 yaw = -1.6，低仰角 pitch = -0.05）
        aimMap.set(aaMg.id, { yaw: -1.6, pitch: -0.05, lastFireSec: 12.0, targetKind: 'ground' });
        mockSim.simTimeSec = 12.05;
        for (let f = 0; f < 35; f += 1) {
            layer.animate({ elapsedSec: 12 + f * 0.05, dt: 0.05, isPaused: false, battlefieldSim: mockSim });
        }
        const aaGroundFwd = extractBarrelForward(layer._aaMgBarrelMesh);
        const hatchClosed = new THREE.Matrix4();
        layer._siloAccessMesh.getMatrixAt(0, hatchClosed);
        assert.ok(new THREE.Vector3().setFromMatrixPosition(hatchOpen)
            .distanceTo(new THREE.Vector3().setFromMatrixPosition(hatchClosed)) > 0.05);
        assert.ok(aaGroundFwd.y < 0.05, `防空机枪转入对地射击时炮管必须压低至水平/俯射，actual fwdY=${aaGroundFwd.y.toFixed(3)}`);
        assert.ok(Math.abs(Math.atan2(aaGroundFwd.x, aaGroundFwd.z) - (-1.6)) < 0.15, '防空机枪转入对地目标时炮塔应平滑转向新方位');
    } finally {
        layer.dispose();
    }
});
