import test from 'node:test';
import assert from 'node:assert/strict';
import {
    FrontlineFieldEngine,
    sampleSectorProfile,
    smoothPolylineChaikin,
    stitchDirectedSegments,
} from '../../src/map-webgl3d/webglFrontlineField.js';
import { WebglFrontlineLayer } from '../../src/map-webgl3d/webglFrontlineLayer.js';
import { TEX_ROWS, TerritoryGpuStateTexture } from '../../src/map-webgl3d/webglTerritoryShader.js';
import { getStrategicTheme, STRATEGIC_MAP_THEMES } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';

function makeCrescentMap() {
    // 构造月牙/U形省份（类似内蒙古/甘肃）：
    // 西翼 [0.18..0.32, 0.30..0.72]，北弧 [0.18..0.82, 0.25..0.40]，东翼 [0.68..0.82, 0.30..0.72]
    // 攻方源省 src_west 仅在最左侧 [0.05..0.18, 0.40..0.72] 与西翼接壤；
    // 另一支夹击源省 src_east 仅在最右侧 [0.82..0.95, 0.40..0.72] 与东翼接壤。
    const crescentPoly = [
        [0.18, 0.72],
        [0.18, 0.25],
        [0.82, 0.25],
        [0.82, 0.72],
        [0.68, 0.72],
        [0.68, 0.40],
        [0.32, 0.40],
        [0.32, 0.72],
    ];
    const srcWestPoly = [
        [0.05, 0.40],
        [0.18, 0.40],
        [0.18, 0.72],
        [0.05, 0.72],
    ];
    const srcEastPoly = [
        [0.82, 0.40],
        [0.95, 0.40],
        [0.95, 0.72],
        [0.82, 0.72],
    ];
    return {
        regionsById: {
            src_west: { id: 'src_west', planeX: 0.115, planeY: 0.56, terrain: 'PLAINS', polygon: srcWestPoly },
            target_u: { id: 'target_u', planeX: 0.50, planeY: 0.38, terrain: 'PLAINS', polygon: crescentPoly },
            src_east: { id: 'src_east', planeX: 0.885, planeY: 0.56, terrain: 'PLAINS', polygon: srcEastPoly },
        },
    };
}

test('FrontlineFieldEngine 沿真实接壤边界做测地推进，U形/月牙省份绝不在无关远角穿帮', () => {
    const campaignMap = makeCrescentMap();
    const regionIds = ['src_west', 'target_u', 'src_east'];
    const elevs = { src_west: 0.65, target_u: 0.72, src_east: 0.65 };
    const engine = new FrontlineFieldEngine(campaignMap, regionIds, elevs, { width: 160, height: 100 });

    const field = engine.getOrComputeAdvanceField(1, [0]);
    assert.ok(field, 'advance field should be computed');

    const readAdvanceAtPlane = (px, py) => {
        const gx = Math.floor(px * engine.width);
        const gy = Math.floor(py * engine.height);
        const lx = gx - field.x0;
        const ly = gy - field.y0;
        return field.advance[ly * field.bw + lx];
    };

    const nearWestBorder = readAdvanceAtPlane(0.21, 0.58);
    const northArchMid = readAdvanceAtPlane(0.50, 0.32);
    const farEastWing = readAdvanceAtPlane(0.75, 0.62);

    assert.ok(nearWestBorder < 0.18, `接壤西翼推进顺位应非常靠前，实际 ${nearWestBorder}`);
    assert.ok(northArchMid > nearWestBorder + 0.15, `北弧中段顺位应晚于西翼，实际 ${northArchMid}`);
    assert.ok(farEastWing > 0.72, `无关远端东翼绝不能在进攻初期被侵蚀，实际 ${farEastWing}`);

    // 双方向夹击（西翼 + 东翼同时进攻）：东西两翼均应处于最先被突破区，而北弧正中最后被合围
    const pincerField = engine.getOrComputeAdvanceField(1, [0, 2]);
    const readPincer = (px, py) => {
        const gx = Math.floor(px * engine.width);
        const gy = Math.floor(py * engine.height);
        return pincerField.advance[(gy - pincerField.y0) * pincerField.bw + (gx - pincerField.x0)];
    };
    const pWest = readPincer(0.21, 0.58);
    const pEast = readPincer(0.79, 0.58);
    const pMid = readPincer(0.50, 0.32);
    assert.ok(pWest < 0.25 && pEast < 0.25, `双线夹击下东西接壤边应同步推进，实际 west=${pWest}, east=${pEast}`);
    assert.ok(pMid > pWest + 0.35 && pMid > pEast + 0.35, `合围中心北弧中段应晚于两侧突击锋线，实际 mid=${pMid}`);
});

test('FrontlineFieldEngine 提取 Marching Squares 平滑战线、静态红蓝对峙边界并驱动 3D 双轨丝带网格', () => {
    const campaignMap = makeCrescentMap();
    const regionIds = ['src_west', 'target_u', 'src_east'];
    const elevs = { src_west: 0.65, target_u: 0.72, src_east: 0.65 };
    const engine = new FrontlineFieldEngine(campaignMap, regionIds, elevs, { width: 160, height: 100 });

    const territories = {
        src_west: { id: 'src_west', owner: 'faction_1' },
        target_u: { id: 'target_u', owner: 'faction_2' },
        src_east: { id: 'src_east', owner: 'faction_1' },
    };
    const factions = {
        faction_1: { id: 'faction_1', color: '#dc2626' },
        faction_2: { id: 'faction_2', color: '#2563eb' },
    };
    const sandbox = {
        occupation: {
            byTerritoryId: {
                target_u: {
                    contested: true,
                    progressByFactionId: { faction_1: 0.32 },
                    frontSourceByFactionId: { faction_1: 'src_west' },
                    cohesion: 0.62,
                    frontMomentum: 0.45,
                    frontTrend: 'advancing',
                },
            },
        },
        missions: { byId: {} },
    };

    engine.sync({ territories, factions, sandbox, motionState: null, elapsedSec: 1.2 });

    // 1. 活跃交火战线曲线 + 采样点 + 紧凑气泡锚点均应生成
    assert.ok(engine.activeFrontCurves.length >= 1, 'should extract active combat frontline curve');
    const meta = engine.activeFrontMetaByTerritoryId.get('target_u');
    assert.ok(meta && meta.anchorPlane, 'active front metadata should expose anchorPlane');
    assert.ok(meta.samplePoints.length >= 2, 'active front should emit combat sample points along real curve');

    // 2. 东侧 src_east (红) 与 target_u (蓝) 虽未发起进攻但已接壤，应自动生成静态红蓝对峙战线
    assert.ok(engine.staticHostileLines.length >= 1, 'should auto-extract static hostile standoff border between red & blue');

    // 3. 3D 贴地双轨战线丝带层应成功生成有效几何（无 NaN）
    const layer = new WebglFrontlineLayer();
    const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);
    const rendered = layer.sync({
        fieldEngine: engine,
        regionElevById: elevs,
        theme,
        elapsedSec: 1.2,
        detailScale: 1.5,
        mapMode: 'POLITICAL',
    });
    assert.ok(rendered >= 2, `expected >= 2 ribbons (active + standoff), got ${rendered}`);
    assert.ok(layer.geometry.drawRange.count >= 12, 'ribbon index draw range should be populated');

    const pos = layer.geometry.attributes.position.array;
    for (let i = 0; i < Math.min(300, layer.geometry.drawRange.count); i += 1) {
        const idx = layer.geometry.index.array[i] * 3;
        assert.ok(Number.isFinite(pos[idx]) && Number.isFinite(pos[idx + 1]) && Number.isFinite(pos[idx + 2]));
    }

    layer.dispose();
    engine.dispose();
});

test('stitchDirectedSegments 与 smoothPolylineChaikin 可正确拼接并平滑战线折线', () => {
    const segs = [
        { ax: 0.2, ay: 0.2, bx: 0.3, by: 0.2 },
        { ax: 0.3, ay: 0.2, bx: 0.3, by: 0.3 },
        { ax: 0.3, ay: 0.3, bx: 0.4, by: 0.3 },
    ];
    const chains = stitchDirectedSegments(segs);
    assert.equal(chains.length, 1);
    assert.equal(chains[0].points.length, 4);
    const smoothed = smoothPolylineChaikin(chains[0].points, { closed: false, iterations: 2 });
    assert.ok(smoothed.length > chains[0].points.length);
    assert.deepEqual(smoothed[0], [0.2, 0.2]);
    assert.deepEqual(smoothed[smoothed.length - 1], [0.4, 0.3]);
});

test('FrontlineFieldEngine 支持多战段非均衡突出部采样并导出 curveSamples 供前线兵牌精确锚定', () => {
    const campaignMap = makeCrescentMap();
    const regionIds = ['src_west', 'target_u', 'src_east'];
    const elevs = { src_west: 0.65, target_u: 0.72, src_east: 0.65 };
    const engine = new FrontlineFieldEngine(campaignMap, regionIds, elevs, { width: 160, height: 100 });

    const profile = [0.14, 0.56, 0.28, 0.16, 0.12];
    assert.ok(sampleSectorProfile(profile, 0.25) > sampleSectorProfile(profile, 0.95) + 0.3);

    const territories = {
        src_west: { id: 'src_west', owner: 'faction_1' },
        target_u: { id: 'target_u', owner: 'faction_2' },
        src_east: { id: 'src_east', owner: 'faction_1' },
    };
    const factions = {
        faction_1: { id: 'faction_1', color: '#06b6d4' },
        faction_2: { id: 'faction_2', color: '#dc2626' },
    };
    const sandbox = {
        occupation: {
            byTerritoryId: {
                target_u: {
                    contested: true,
                    progressByFactionId: { faction_1: 0.26 },
                    frontSourceByFactionId: { faction_1: 'src_west' },
                    frontSectorsByFactionId: { faction_1: profile },
                    frontSectorAssignmentsByFactionId: {
                        faction_1: {
                            attackerSectorByEntityId: { armor_1: 1, inf_1: 4 },
                            defenderSectorByEntityId: { def_1: 2 },
                        },
                    },
                    cohesion: 0.68,
                    frontMomentum: 0.5,
                    frontTrend: 'advancing',
                },
            },
        },
        missions: { byId: {} },
    };

    engine.sync({ territories, factions, sandbox, motionState: null, elapsedSec: 2.0 });
    const meta = engine.activeFrontMetaByTerritoryId.get('target_u');
    assert.ok(meta && Array.isArray(meta.curveSamples) && meta.curveSamples.length >= 4, 'curveSamples should be exported for sector flag placement');
    assert.deepEqual(meta.sectorAssignments?.attackerSectorByEntityId, { armor_1: 1, inf_1: 4 });
    engine.dispose();
});

test('FrontlineFieldEngine 在 A1->C1 且 C2->A2（以及 A1->C1 且 A2->C2）四省相邻交战时合成为同一条连续战区战线，绝不按单场战斗切碎', () => {
    const campaignMap = {
        regionsById: {
            A1: { id: 'A1', planeX: 0.30, planeY: 0.30, terrain: 'PLAINS', polygon: [[0.10, 0.10], [0.50, 0.10], [0.50, 0.50], [0.10, 0.50]] },
            C1: { id: 'C1', planeX: 0.70, planeY: 0.30, terrain: 'PLAINS', polygon: [[0.50, 0.10], [0.90, 0.10], [0.90, 0.50], [0.50, 0.50]] },
            A2: { id: 'A2', planeX: 0.30, planeY: 0.70, terrain: 'PLAINS', polygon: [[0.10, 0.50], [0.50, 0.50], [0.50, 0.90], [0.10, 0.90]] },
            C2: { id: 'C2', planeX: 0.70, planeY: 0.70, terrain: 'PLAINS', polygon: [[0.50, 0.50], [0.90, 0.50], [0.90, 0.90], [0.50, 0.90]] },
        },
    };
    const regionIds = ['A1', 'C1', 'A2', 'C2'];
    const elevs = { A1: 0.68, C1: 0.68, A2: 0.68, C2: 0.68 };
    const engine = new FrontlineFieldEngine(campaignMap, regionIds, elevs, { width: 160, height: 160 });

    const territories = {
        A1: { id: 'A1', owner: 'faction_A' },
        C1: { id: 'C1', owner: 'faction_C' },
        A2: { id: 'A2', owner: 'faction_A' },
        C2: { id: 'C2', owner: 'faction_C' },
    };
    const factions = {
        faction_A: { id: 'faction_A', color: '#dc2626' },
        faction_C: { id: 'faction_C', color: '#2563eb' },
    };

    // 场景 1：A1 进攻 C1 (推进 35%)，同时 C2 反攻 A2 (推进 35%) —— 必须合成唯一一条连续 S 形战线！
    const sandboxCounter = {
        occupation: {
            byTerritoryId: {
                C1: {
                    contested: true,
                    progressByFactionId: { faction_A: 0.35 },
                    frontSourceByFactionId: { faction_A: 'A1' },
                    cohesion: 0.65,
                    frontMomentum: 0.42,
                    frontTrend: 'advancing',
                },
                A2: {
                    contested: true,
                    progressByFactionId: { faction_C: 0.35 },
                    frontSourceByFactionId: { faction_C: 'C2' },
                    cohesion: 0.60,
                    frontMomentum: 0.38,
                    frontTrend: 'advancing',
                },
            },
        },
        missions: {
            byId: {
                m1: { id: 'm1', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_A', sourceTerritoryIds: ['A1'], targetTerritoryId: 'C1', progress: 0.5 },
                m2: { id: 'm2', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_C', sourceTerritoryIds: ['C2'], targetTerritoryId: 'A2', progress: 0.5 },
            },
        },
    };

    engine.sync({ territories, factions, sandbox: sandboxCounter, motionState: null });
    assert.equal(engine.activeFrontCurves.length, 1, 'A1->C1 与 C2->A2 相邻双向交战应拼接为唯一一条连续战区战线');
    assert.equal(engine.staticHostileLines.length, 0, '四省交战区内部不应残留割裂的静态边界碎片');
    const unifiedPts = engine.activeFrontCurves[0].points;
    const minY = Math.min(...unifiedPts.map((p) => p[1]));
    const maxY = Math.max(...unifiedPts.map((p) => p[1]));
    assert.ok(minY < 0.25 && maxY > 0.75, `统一战线必须从北段 C1 (minY=${minY}) 连续贯穿至南段 A2 (maxY=${maxY})`);

    // 且 C1 与 A2 的法线应各自严格从本省进攻方指向防守方（C1 法线指向 +X 守方 C，A2 法线指向 -X 守方 A）
    const metaC1 = engine.activeFrontMetaByTerritoryId.get('C1');
    const metaA2 = engine.activeFrontMetaByTerritoryId.get('A2');
    assert.ok(metaC1?.anchorNormal?.[0] > 0.5, `C1 法线应指向东侧守方 C，实际 ${metaC1?.anchorNormal}`);
    assert.ok(metaA2?.anchorNormal?.[0] < -0.5, `A2 法线应指向西侧守方 A，实际 ${metaA2?.anchorNormal}`);

    // 场景 2：A1 进攻 C1 (42%) 且 A2 进攻 C2 (24%) —— 同向并肩突击同样合成唯一一条连续战线
    const sandboxParallel = {
        occupation: {
            byTerritoryId: {
                C1: {
                    contested: true,
                    progressByFactionId: { faction_A: 0.42 },
                    frontSourceByFactionId: { faction_A: 'A1' },
                    cohesion: 0.58,
                    frontMomentum: 0.48,
                    frontTrend: 'advancing',
                },
                C2: {
                    contested: true,
                    progressByFactionId: { faction_A: 0.24 },
                    frontSourceByFactionId: { faction_A: 'A2' },
                    cohesion: 0.72,
                    frontMomentum: 0.30,
                    frontTrend: 'advancing',
                },
            },
        },
        missions: {
            byId: {
                m1: { id: 'm1', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_A', sourceTerritoryIds: ['A1'], targetTerritoryId: 'C1', progress: 0.5 },
                m2: { id: 'm2', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_A', sourceTerritoryIds: ['A2'], targetTerritoryId: 'C2', progress: 0.5 },
            },
        },
    };
    engine.sync({ territories, factions, sandbox: sandboxParallel, motionState: null });
    assert.equal(engine.activeFrontCurves.length, 1, 'A1->C1 与 A2->C2 并肩进攻应拼接为唯一一条连续战区战线');
    engine.dispose();
});

test('FrontlineFieldEngine 正确递增 revision、节流 95ms 内连续推进并立即响应战区拓扑变更', () => {
    const campaignMap = makeCrescentMap();
    const regionIds = ['src_west', 'target_u', 'src_east'];
    const elevs = { src_west: 0.65, target_u: 0.72, src_east: 0.65 };
    const engine = new FrontlineFieldEngine(campaignMap, regionIds, elevs, { width: 160, height: 100 });
    const layer = new WebglFrontlineLayer();
    const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);

    const territories = {
        src_west: { id: 'src_west', owner: 'faction_1' },
        target_u: { id: 'target_u', owner: 'faction_2' },
        src_east: { id: 'src_east', owner: 'faction_2' },
    };
    const factions = {
        faction_1: { id: 'faction_1', color: '#dc2626' },
        faction_2: { id: 'faction_2', color: '#2563eb' },
    };

    const makeSandbox = (ratio, sourceId = 'src_west', isCombat = true) => ({
        occupation: {
            byTerritoryId: {
                target_u: {
                    contested: true,
                    progressByFactionId: { faction_1: ratio },
                    frontSourceByFactionId: { faction_1: sourceId },
                    cohesion: 0.65,
                    frontMomentum: 0.4,
                    frontTrend: 'advancing',
                },
            },
        },
        missions: {
            byId: isCombat
                ? { m1: { id: 'm1', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_1', sourceTerritoryIds: [sourceId], targetTerritoryId: 'target_u' } }
                : {},
        },
    });

    // 1. 首帧重建 revision = 1
    engine.sync({ territories, factions, sandbox: makeSandbox(0.25), motionState: null, elapsedSec: 1.0 });
    assert.equal(engine.revision, 1);

    // 2. 50ms 后同拓扑下战线小幅前推，应被 95ms 连续节流跳过，revision 不变
    engine.sync({ territories, factions, sandbox: makeSandbox(0.32), motionState: null, elapsedSec: 1.05 });
    assert.equal(engine.revision, 1, 'should throttle pure progress update within 95ms');

    // 3. 110ms 后（>= 95ms）触发重建，revision 递增到 2
    engine.sync({ territories, factions, sandbox: makeSandbox(0.40), motionState: null, elapsedSec: 1.11 });
    assert.equal(engine.revision, 2, 'should rebuild after 95ms window');

    // 4. 紧接着即使在 16ms 内，只要拓扑结构变化（增派 src_east 夹击），必须立即重建（revision = 3）
    engine.sync({ territories, factions, sandbox: makeSandbox(0.41, 'src_east'), motionState: null, elapsedSec: 1.126 });
    assert.equal(engine.revision, 3, 'topology change must bypass throttle immediately');

    // 5. WebglFrontlineLayer 渐入完成后，同 revision + 同 zoom 下应命中几何缓存并返回稳定丝带数
    let count = 0;
    for (let t = 1.15; t <= 1.65; t += 0.05) {
        count = layer.sync({
            fieldEngine: engine,
            regionElevById: elevs,
            theme,
            elapsedSec: t,
            detailScale: 1.5,
            mapMode: 'POLITICAL',
        });
    }
    assert.ok(count >= 1, 'frontline layer should retain ribbons after fade-in finishes');
    const cachedCount = layer.sync({
        fieldEngine: engine,
        regionElevById: elevs,
        theme,
        elapsedSec: 1.70,
        detailScale: 1.5,
        mapMode: 'POLITICAL',
    });
    assert.equal(cachedCount, count);

    layer.dispose();
    engine.dispose();
});

test('FrontlineFieldEngine 对 Voronoi 矢量 borders 输出分级静态国界且支持中立领土双攻方同时染色与独立曲线', () => {
    const campaignMap = {
        borders: [
            { leftId: 'west', rightId: 'mid', a: [0.35, 0.2], b: [0.35, 0.8] },
            { leftId: 'mid', rightId: 'east', a: [0.65, 0.2], b: [0.65, 0.8] },
        ],
        regionsById: {
            west: { id: 'west', planeX: 0.2, planeY: 0.5, terrain: 'PLAINS', polygon: [[0.05, 0.2], [0.35, 0.2], [0.35, 0.8], [0.05, 0.8]] },
            mid: { id: 'mid', planeX: 0.5, planeY: 0.5, terrain: 'PLAINS', polygon: [[0.35, 0.2], [0.65, 0.2], [0.65, 0.8], [0.35, 0.8]] },
            east: { id: 'east', planeX: 0.8, planeY: 0.5, terrain: 'PLAINS', polygon: [[0.65, 0.2], [0.95, 0.2], [0.95, 0.8], [0.65, 0.8]] },
        },
    };
    const engine = new FrontlineFieldEngine(campaignMap, ['west', 'mid', 'east'], { west: 0.64, mid: 0.64, east: 0.64 }, { width: 160, height: 100 });
    const factions = {
        faction_1: { id: 'faction_1', color: '#f97316' },
        faction_2: { id: 'faction_2', color: '#8b5cf6' },
    };

    // 1. 和平阶段：west (f1) 与 mid (neutral)、mid 与 east (f2) 应输出干净 2 点矢量国界，且 west vs east 若接壤呈 peace_national
    engine.sync({
        territories: {
            west: { id: 'west', owner: 'faction_1' },
            mid: { id: 'mid', owner: null },
            east: { id: 'east', owner: 'faction_2' },
        },
        factions,
        sandbox: { occupation: { byTerritoryId: {} }, missions: { byId: {} }, diplomacy: { relations: {} } },
        motionState: null,
        elapsedSec: 1.0,
    });
    assert.equal(engine.staticHostileLines.length, 2);
    engine.staticHostileLines.forEach((line) => {
        assert.equal(line.borderStyle, 'neutral_national');
        assert.equal(line.points.length, 2, 'Voronoi shared border should emit unpixelated 2-point vector border line');
    });

    // 2. 双攻方同时向中立 mid 推进：两者元信息均保留、两条曲线均抽出、且 B 通道写入次攻方像素
    const dualMotion = {
        frontsByKey: new Map([
            ['mid|faction_1', { territoryId: 'mid', invaderId: 'faction_1', sourceTerritoryId: 'west', ratio: 0.30, visualRatio: 0.30, hasActiveCombat: true, cohesion: 0.8 }],
            ['mid|faction_2', { territoryId: 'mid', invaderId: 'faction_2', sourceTerritoryId: 'east', ratio: 0.26, visualRatio: 0.26, hasActiveCombat: true, cohesion: 0.8 }],
        ]),
    };
    engine.sync({
        territories: {
            west: { id: 'west', owner: 'faction_1' },
            mid: { id: 'mid', owner: null },
            east: { id: 'east', owner: 'faction_2' },
        },
        factions,
        sandbox: {
            occupation: {
                byTerritoryId: {
                    mid: {
                        contested: true,
                        progressByFactionId: { faction_1: 0.30, faction_2: 0.26 },
                        frontSourceByFactionId: { faction_1: 'west', faction_2: 'east' },
                    },
                },
            },
            missions: {
                byId: {
                    m1: { id: 'm1', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_1', sourceTerritoryIds: ['west'], targetTerritoryId: 'mid' },
                    m2: { id: 'm2', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_2', sourceTerritoryIds: ['east'], targetTerritoryId: 'mid' },
                },
            },
            diplomacy: { relations: {} },
        },
        motionState: dualMotion,
        elapsedSec: 2.0,
    });

    assert.ok(engine.activeFrontMetaByTerritoryId.has('mid|faction_1'));
    assert.ok(engine.activeFrontMetaByTerritoryId.has('mid|faction_2'));
    assert.ok(engine.activeFrontMetaByTerritoryId.get('mid|faction_1').anchorPlane[0] < 0.5);
    assert.ok(engine.activeFrontMetaByTerritoryId.get('mid|faction_2').anchorPlane[0] > 0.5);
    assert.ok(engine.activeFrontCurves.length >= 2, `dual neutral scramble should extract curves for both invaders, got ${engine.activeFrontCurves.length}`);

    let hasPrimary = false;
    let hasSecondary = false;
    for (let i = 0; i < engine.fieldData.length; i += 4) {
        if (engine.fieldData[i + 1] === 255) {
            if (engine.fieldData[i + 2] === 0) hasPrimary = true;
            if (engine.fieldData[i + 2] >= 80) hasSecondary = true;
        }
    }
    assert.equal(hasPrimary, true);
    assert.equal(hasSecondary, true, 'secondary invader pixels must be tagged in fieldData B channel');
    engine.dispose();
});

test('FrontlineFieldEngine 对非接壤两栖登陆严格从临海滩头外缘起笔推进，且短活跃丝带保持平滑无折角坍缩', () => {
    // 构造场景：invader_port 在最东端，隔着 inland_shield 对西端的沿海岛/半岛 beach_target 发起跨海登陆；
    // beach_target 的东界与 inland_shield 陆邻，其余西/南/北三面均临海。
    const campaignMap = {
        regionsById: {
            beach_target: {
                id: 'beach_target',
                planeX: 0.30,
                planeY: 0.50,
                terrain: 'PLAINS',
                isCoast: true,
                polygon: [[0.18, 0.30], [0.42, 0.30], [0.42, 0.70], [0.18, 0.70]],
            },
            inland_shield: {
                id: 'inland_shield',
                planeX: 0.54,
                planeY: 0.50,
                terrain: 'PLAINS',
                isCoast: false,
                polygon: [[0.42, 0.30], [0.66, 0.30], [0.66, 0.70], [0.42, 0.70]],
            },
            invader_port: {
                id: 'invader_port',
                planeX: 0.85,
                planeY: 0.50,
                terrain: 'PLAINS',
                isCoast: true,
                polygon: [[0.78, 0.30], [0.95, 0.30], [0.95, 0.70], [0.78, 0.70]],
            },
        },
    };
    const regionIds = ['beach_target', 'inland_shield', 'invader_port'];
    const elevs = { beach_target: 0.64, inland_shield: 0.66, invader_port: 0.64 };
    const engine = new FrontlineFieldEngine(campaignMap, regionIds, elevs, { width: 160, height: 100 });

    const field = engine.getOrComputeAdvanceField(0, [2]);
    assert.ok(field, 'amphibious target advance field should build');

    const readAdv = (px, py) => {
        const gx = Math.floor(px * engine.width);
        const gy = Math.floor(py * engine.height);
        return field.advance[(gy - field.y0) * field.bw + (gx - field.x0)];
    };

    // 东侧紧邻 inland_shield 的边界不是临海像素，尽管直线离 invader_port 最近也绝不能被选作两栖滩头！
    const eastInlandEdge = readAdv(0.405, 0.50);
    const northCoastMin = Math.min(readAdv(0.36, 0.315), readAdv(0.30, 0.315), readAdv(0.24, 0.315));
    const southCoastMin = Math.min(readAdv(0.36, 0.685), readAdv(0.30, 0.685), readAdv(0.24, 0.685));
    const oceanBeachhead = Math.min(northCoastMin, southCoastMin, readAdv(0.20, 0.50));
    assert.ok(oceanBeachhead < 0.14, `amphibious beachhead must seed on ocean coast, got min=${oceanBeachhead}`);
    assert.ok(eastInlandEdge > oceanBeachhead + 0.25, `inland neighbor border must not seed beachhead (inlandEdge=${eastInlandEdge}, beachhead=${oceanBeachhead})`);

    // 同时验证早期短弧/急弯战线渲染几何全部有限、无 NaN
    engine.sync({
        territories: {
            beach_target: { id: 'beach_target', owner: null },
            inland_shield: { id: 'inland_shield', owner: 'faction_2' },
            invader_port: { id: 'invader_port', owner: 'faction_1' },
        },
        factions: {
            faction_1: { id: 'faction_1', color: '#dc2626' },
            faction_2: { id: 'faction_2', color: '#2563eb' },
        },
        sandbox: {
            occupation: {
                byTerritoryId: {
                    beach_target: {
                        contested: true,
                        progressByFactionId: { faction_1: 0.14 },
                        frontSourceByFactionId: { faction_1: 'invader_port' },
                        frontSectorsByFactionId: { faction_1: [0.04, 0.12, 0.26, 0.12, 0.04] },
                        cohesion: 0.72,
                        frontMomentum: 0.45,
                        frontTrend: 'advancing',
                    },
                },
            },
            missions: {
                byId: {
                    m_amph: { id: 'm_amph', type: 'AMPHIBIOUS_ASSAULT', status: 'running', factionId: 'faction_1', sourceTerritoryIds: ['invader_port'], targetTerritoryId: 'beach_target' },
                },
            },
        },
        motionState: null,
        elapsedSec: 1.2,
    });

    const layer = new WebglFrontlineLayer();
    const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);
    const rendered = layer.sync({
        fieldEngine: engine,
        regionElevById: elevs,
        theme,
        elapsedSec: 1.5,
        detailScale: 1.2,
        mapMode: 'POLITICAL',
    });
    assert.ok(rendered >= 1);
    const pos = layer.geometry.attributes.position.array;
    for (let i = 0; i < Math.min(300, layer.geometry.drawRange.count); i += 1) {
        const idx = layer.geometry.index.array[i] * 3;
        assert.ok(Number.isFinite(pos[idx]) && Number.isFinite(pos[idx + 1]) && Number.isFinite(pos[idx + 2]));
    }
    layer.dispose();
    engine.dispose();
});

test('FrontlineFieldEngine 对同一对邻省互攻 (A->B 且 B->A) 折叠为唯一单条战线，彻底消除双平行夹心战线', () => {
    const campaignMap = {
        regionsById: {
            Pingkou: { id: 'Pingkou', planeX: 0.30, planeY: 0.50, terrain: 'PLAINS', polygon: [[0.10, 0.15], [0.50, 0.15], [0.50, 0.85], [0.10, 0.85]] },
            Jipu: { id: 'Jipu', planeX: 0.70, planeY: 0.50, terrain: 'PLAINS', polygon: [[0.50, 0.15], [0.90, 0.15], [0.90, 0.85], [0.50, 0.85]] },
        },
    };
    const engine = new FrontlineFieldEngine(campaignMap, ['Pingkou', 'Jipu'], { Pingkou: 0.68, Jipu: 0.68 }, { width: 160, height: 140 });
    const territories = {
        Pingkou: { id: 'Pingkou', owner: 'faction_purple' },
        Jipu: { id: 'Jipu', owner: 'faction_orange' },
    };
    const factions = {
        faction_purple: { id: 'faction_purple', color: '#8b5cf6' },
        faction_orange: { id: 'faction_orange', color: '#f97316' },
    };

    // 场景 1：紫方攻入冀浦 25%，同时橙方对攻平口产生 8% 反向条带 -> 必须折叠为 1 条净战线，绝不画 2 条平行战线
    engine.sync({
        territories,
        factions,
        sandbox: {
            occupation: {
                byTerritoryId: {
                    Jipu: {
                        contested: true,
                        progressByFactionId: { faction_purple: 0.25 },
                        frontSourceByFactionId: { faction_purple: 'Pingkou' },
                        cohesion: 0.70,
                        frontMomentum: 0.45,
                        frontTrend: 'advancing',
                    },
                    Pingkou: {
                        contested: true,
                        progressByFactionId: { faction_orange: 0.08 },
                        frontSourceByFactionId: { faction_orange: 'Jipu' },
                        cohesion: 0.90,
                        frontMomentum: 0.25,
                        frontTrend: 'advancing',
                    },
                },
            },
            missions: {
                byId: {
                    m1: { id: 'm1', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_purple', sourceTerritoryIds: ['Pingkou'], targetTerritoryId: 'Jipu', progress: 0.5 },
                    m2: { id: 'm2', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_orange', sourceTerritoryIds: ['Jipu'], targetTerritoryId: 'Pingkou', progress: 0.3 },
                },
            },
        },
        motionState: null,
        elapsedSec: 1.0,
    });

    assert.equal(engine.activeFrontCurves.length, 1, 'reciprocal A<->B attack must collapse into exactly 1 frontline curve');
    assert.equal(engine.staticHostileLines.length, 0, 'collapsed active A<->B front must not leave a duplicate static border');
    assert.ok(engine.activeFrontMetaByTerritoryId.has('Jipu'), 'stronger salient in Jipu should remain primary');
    assert.equal(engine.activeFrontMetaByTerritoryId.has('Pingkou'), false, 'weaker reciprocal salient in Pingkou must be suppressed');

    // 场景 2：双方势均力敌（均 10%）对撞 -> 净推进抵消，交由唯一静态交战边界绘制 1 条干净省界战线
    engine.sync({
        territories,
        factions,
        sandbox: {
            occupation: {
                byTerritoryId: {
                    Jipu: {
                        contested: true,
                        progressByFactionId: { faction_purple: 0.10 },
                        frontSourceByFactionId: { faction_purple: 'Pingkou' },
                        cohesion: 0.85,
                    },
                    Pingkou: {
                        contested: true,
                        progressByFactionId: { faction_orange: 0.10 },
                        frontSourceByFactionId: { faction_orange: 'Jipu' },
                        cohesion: 0.85,
                    },
                },
            },
            missions: { byId: {} },
        },
        motionState: null,
        elapsedSec: 2.0,
    });

    assert.equal(engine.activeFrontCurves.length, 0, 'perfectly tied A<->B salients should cancel cleanly');
    assert.equal(engine.getAllFrontlineCurves().length, 1, 'tied A<->B border should still render exactly 1 shared border line');
    engine.dispose();
});

test('FrontlineFieldEngine + TerritoryGpuStateTexture 支持四面八方围攻与 4 阵营同时围殴独立染色与战线提取', () => {
    const campaignMap = {
        regionsById: {
            center: { id: 'center', planeX: 0.50, planeY: 0.50, terrain: 'PLAINS', polygon: [[0.35, 0.35], [0.65, 0.35], [0.65, 0.65], [0.35, 0.65]] },
            north: { id: 'north', planeX: 0.50, planeY: 0.20, terrain: 'PLAINS', polygon: [[0.35, 0.05], [0.65, 0.05], [0.65, 0.35], [0.35, 0.35]] },
            south: { id: 'south', planeX: 0.50, planeY: 0.80, terrain: 'PLAINS', polygon: [[0.35, 0.65], [0.65, 0.65], [0.65, 0.95], [0.35, 0.95]] },
            west: { id: 'west', planeX: 0.20, planeY: 0.50, terrain: 'PLAINS', polygon: [[0.05, 0.35], [0.35, 0.35], [0.35, 0.65], [0.05, 0.65]] },
            east: { id: 'east', planeX: 0.80, planeY: 0.50, terrain: 'PLAINS', polygon: [[0.65, 0.35], [0.95, 0.35], [0.95, 0.65], [0.65, 0.65]] },
        },
    };
    const regionIds = ['center', 'north', 'south', 'west', 'east'];
    const elevs = { center: 0.68, north: 0.68, south: 0.68, west: 0.68, east: 0.68 };
    const engine = new FrontlineFieldEngine(campaignMap, regionIds, elevs, { width: 160, height: 160 });
    const gpuTex = new TerritoryGpuStateTexture(regionIds);
    assert.equal(TEX_ROWS, 8);

    const factions = {
        f_def: { id: 'f_def', color: '#64748b' },
        f_north: { id: 'f_north', color: '#dc2626' },
        f_south: { id: 'f_south', color: '#2563eb' },
        f_west: { id: 'f_west', color: '#059669' },
        f_east: { id: 'f_east', color: '#d97706' },
    };

    // 1. 四面围攻（同一进攻方从 north/south/west/east 四面包围 center）
    const siegeTerritories = {
        center: { id: 'center', owner: 'f_def' },
        north: { id: 'north', owner: 'f_north' },
        south: { id: 'south', owner: 'f_north' },
        west: { id: 'west', owner: 'f_north' },
        east: { id: 'east', owner: 'f_north' },
    };
    const siegeSandbox = {
        occupation: {
            byTerritoryId: {
                center: {
                    contested: true,
                    progressByFactionId: { f_north: 0.38 },
                    frontSourceByFactionId: { f_north: 'north' },
                    frontSourcesByFactionId: { f_north: ['north', 'south', 'west', 'east'] },
                    frontSectorsByFactionId: { f_north: [0.46, 0.32, 0.44, 0.30, 0.40] },
                    cohesion: 0.45,
                    frontMomentum: 0.5,
                    frontTrend: 'advancing',
                },
            },
        },
        missions: {
            byId: {
                mN: { id: 'mN', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_north', sourceTerritoryIds: ['north'], targetTerritoryId: 'center', progress: 0.4 },
                mS: { id: 'mS', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_north', sourceTerritoryIds: ['south'], targetTerritoryId: 'center', progress: 0.4 },
                mW: { id: 'mW', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_north', sourceTerritoryIds: ['west'], targetTerritoryId: 'center', progress: 0.4 },
                mE: { id: 'mE', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_north', sourceTerritoryIds: ['east'], targetTerritoryId: 'center', progress: 0.4 },
            },
        },
    };
    engine.sync({ territories: siegeTerritories, factions, sandbox: siegeSandbox, motionState: null, elapsedSec: 1.0 });
    assert.ok(engine.activeFrontCurves.length >= 1, '360-degree siege must extract active encircling frontline curves');

    // 2. 4 个不同阵营同时围殴同一省份 center -> 4 方各自保留独立槽位 (0/1/2/3) 与独立战线
    const dogpileTerritories = {
        center: { id: 'center', owner: 'f_def' },
        north: { id: 'north', owner: 'f_north' },
        south: { id: 'south', owner: 'f_south' },
        west: { id: 'west', owner: 'f_west' },
        east: { id: 'east', owner: 'f_east' },
    };
    const dogpileSandbox = {
        occupation: {
            byTerritoryId: {
                center: {
                    contested: true,
                    progressByFactionId: { f_north: 0.22, f_south: 0.20, f_west: 0.18, f_east: 0.16 },
                    frontSourceByFactionId: { f_north: 'north', f_south: 'south', f_west: 'west', f_east: 'east' },
                    frontSourcesByFactionId: { f_north: ['north'], f_south: ['south'], f_west: ['west'], f_east: ['east'] },
                    cohesion: 0.50,
                    frontMomentum: 0.35,
                    frontTrend: 'advancing',
                },
            },
        },
        missions: {
            byId: {
                m1: { id: 'm1', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_north', sourceTerritoryIds: ['north'], targetTerritoryId: 'center', progress: 0.4 },
                m2: { id: 'm2', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_south', sourceTerritoryIds: ['south'], targetTerritoryId: 'center', progress: 0.4 },
                m3: { id: 'm3', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_west', sourceTerritoryIds: ['west'], targetTerritoryId: 'center', progress: 0.4 },
                m4: { id: 'm4', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_east', sourceTerritoryIds: ['east'], targetTerritoryId: 'center', progress: 0.4 },
            },
        },
    };
    engine.sync({ territories: dogpileTerritories, factions, sandbox: dogpileSandbox, motionState: null, elapsedSec: 2.0 });
    gpuTex.sync({ campaignMap, territories: dogpileTerritories, factions, sandbox: dogpileSandbox, motionState: null, elapsedSec: 2.0 });

    assert.ok(engine.activeFrontMetaByTerritoryId.has('center|f_north'));
    assert.ok(engine.activeFrontMetaByTerritoryId.has('center|f_south'));
    assert.ok(engine.activeFrontMetaByTerritoryId.has('center|f_west'));
    assert.ok(engine.activeFrontMetaByTerritoryId.has('center|f_east'));
    assert.ok(engine.activeFrontCurves.length >= 4, `expected >= 4 distinct dogpile front curves, got ${engine.activeFrontCurves.length}`);

    // 验证 GPU 状态纹理 Row 1 / Row 5 / Row 6 / Row 7 全部写入 4 个攻方占领比 (>0)
    const stride = gpuTex.texWidth * 4;
    assert.ok(gpuTex.data[stride * 1 + 3] > 0, 'Row 1 (invader 0) ratio should be > 0');
    assert.ok(gpuTex.data[stride * 5 + 3] > 0, 'Row 5 (invader 1) ratio should be > 0');
    assert.ok(gpuTex.data[stride * 6 + 3] > 0, 'Row 6 (invader 2) ratio should be > 0');
    assert.ok(gpuTex.data[stride * 7 + 3] > 0, 'Row 7 (invader 3) ratio should be > 0');

    // 验证 WebglFrontlineLayer.sync 保留全部 4 路独立丝带（绝不因 territoryId:curveIndex 键碰撞互相覆盖！）
    const dogpileLayer = new WebglFrontlineLayer();
    const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);
    const renderedDogpile = dogpileLayer.sync({
        fieldEngine: engine,
        regionElevById: elevs,
        theme,
        elapsedSec: 2.0,
        detailScale: 1.4,
        mapMode: 'POLITICAL',
    });
    assert.ok(renderedDogpile >= 4, `WebglFrontlineLayer must render all >= 4 dogpile ribbons without key collision, got ${renderedDogpile}`);

    dogpileLayer.dispose();
    gpuTex.dispose();
    engine.dispose();
});

test('FrontlineFieldEngine + WebglFrontlineLayer 修复中立双雄漏画蓝方战线BUG、合并相邻中立连续战线并支持和平分治实色边界', () => {
    const campaignMap = {
        regionsById: {
            north_green: { id: 'north_green', planeX: 0.30, planeY: 0.18, terrain: 'PLAINS', polygon: [[0.08, 0.06], [0.54, 0.06], [0.54, 0.30], [0.08, 0.30]] },
            fengpu: { id: 'fengpu', planeX: 0.72, planeY: 0.36, terrain: 'PLAINS', polygon: [[0.54, 0.06], [0.92, 0.06], [0.92, 0.56], [0.54, 0.56]] },
            jinkou: { id: 'jinkou', planeX: 0.20, planeY: 0.52, terrain: 'PLAINS', polygon: [[0.08, 0.30], [0.32, 0.30], [0.32, 0.72], [0.08, 0.72]] },
            shuotun: { id: 'shuotun', planeX: 0.43, planeY: 0.52, terrain: 'PLAINS', polygon: [[0.32, 0.30], [0.54, 0.30], [0.54, 0.72], [0.32, 0.72]] },
            fengpu_south: { id: 'fengpu_south', planeX: 0.72, planeY: 0.74, terrain: 'PLAINS', polygon: [[0.54, 0.56], [0.92, 0.56], [0.92, 0.92], [0.54, 0.92]] },
            south_blue: { id: 'south_blue', planeX: 0.31, planeY: 0.84, terrain: 'PLAINS', polygon: [[0.08, 0.72], [0.54, 0.72], [0.54, 0.92], [0.08, 0.92]] },
        },
        adjacencyById: {
            north_green: ['jinkou', 'shuotun', 'fengpu'],
            fengpu: ['north_green', 'shuotun', 'fengpu_south'],
            jinkou: ['north_green', 'shuotun', 'south_blue'],
            shuotun: ['north_green', 'jinkou', 'fengpu', 'fengpu_south', 'south_blue'],
            fengpu_south: ['fengpu', 'shuotun', 'south_blue'],
            south_blue: ['jinkou', 'shuotun', 'fengpu_south'],
        },
    };
    const regionIds = ['north_green', 'fengpu', 'jinkou', 'shuotun', 'fengpu_south', 'south_blue'];
    const elevs = { north_green: 0.65, fengpu: 0.65, jinkou: 0.65, shuotun: 0.65, fengpu_south: 0.65, south_blue: 0.65 };
    const engine = new FrontlineFieldEngine(campaignMap, regionIds, elevs, { width: 180, height: 140 });
    const layer = new WebglFrontlineLayer();
    const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);
    const factions = {
        f_green: { id: 'f_green', color: '#16a34a' },
        f_blue: { id: 'f_blue', color: '#2563eb' },
    };

    // 场景 1（复刻截图 1）：绿方同时进攻相邻中立省 jinkou + shuotun + fengpu_south（且已拥有 fengpu）-> 合成统一连续战线！
    const tMerge = {
        north_green: { id: 'north_green', owner: 'f_green' },
        fengpu: { id: 'fengpu', owner: 'f_green' },
        jinkou: { id: 'jinkou', owner: null },
        shuotun: { id: 'shuotun', owner: null },
        fengpu_south: { id: 'fengpu_south', owner: null },
        south_blue: { id: 'south_blue', owner: null },
    };
    const sbMerge = {
        occupation: {
            byTerritoryId: {
                jinkou: { contested: true, progressByFactionId: { f_green: 0.35 }, frontSourceByFactionId: { f_green: 'north_green' }, frontMomentum: 0.4 },
                shuotun: { contested: true, progressByFactionId: { f_green: 0.35 }, frontSourceByFactionId: { f_green: 'north_green' }, frontMomentum: 0.4 },
                fengpu_south: { contested: true, progressByFactionId: { f_green: 0.32 }, frontSourceByFactionId: { f_green: 'fengpu' }, frontMomentum: 0.4 },
            },
        },
        missions: {
            byId: {
                m1: { id: 'm1', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_green', sourceTerritoryIds: ['north_green'], targetTerritoryId: 'jinkou' },
                m2: { id: 'm2', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_green', sourceTerritoryIds: ['north_green'], targetTerritoryId: 'shuotun' },
                m3: { id: 'm3', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_green', sourceTerritoryIds: ['fengpu'], targetTerritoryId: 'fengpu_south' },
            },
        },
    };
    engine.sync({ territories: tMerge, factions, sandbox: sbMerge, motionState: null, elapsedSec: 1.0 });
    const greenNeutralCurves = engine.activeFrontCurves.filter((c) => c.pairKey === 'f_green|__neutral__');
    assert.equal(greenNeutralCurves.length, 1, `同势力相邻中立推进(含凤浦桥接)应合并为唯一连续战线，实得 ${greenNeutralCurves.length} 条`);
    assert.deepEqual(greenNeutralCurves[0].defenderRgb, [0, 0, 0], '中立右侧应采用 [0,0,0] 哨兵，绝不向白地吐假蓝边');

    // 场景 2（复刻截图 2 津城）：绿方从北、蓝方从南同时争夺中立省 shuotun（右侧留白、双方未宣战）
    const tScramble = {
        north_green: { id: 'north_green', owner: 'f_green' },
        fengpu: { id: 'fengpu', owner: null },
        jinkou: { id: 'jinkou', owner: null },
        shuotun: { id: 'shuotun', owner: null },
        fengpu_south: { id: 'fengpu_south', owner: null },
        south_blue: { id: 'south_blue', owner: 'f_blue' },
    };
    const sbScramble = {
        diplomacy: { relations: {} },
        occupation: {
            byTerritoryId: {
                shuotun: {
                    contested: true,
                    progressByFactionId: { f_green: 0.44, f_blue: 0.44 },
                    frontSourceByFactionId: { f_green: 'north_green', f_blue: 'south_blue' },
                    frontSectorsByFactionId: {
                        // 津城形态：西侧绿蓝两军已深入接触汇合，东侧保留未占领中立白角
                        f_green: [0.64, 0.58, 0.48, 0.30, 0.20],
                        f_blue: [0.20, 0.30, 0.48, 0.58, 0.64],
                    },
                    frontMomentum: 0.35,
                },
            },
        },
        missions: {
            byId: {
                mg: { id: 'mg', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_green', sourceTerritoryIds: ['north_green'], targetTerritoryId: 'shuotun' },
                mb: { id: 'mb', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'f_blue', sourceTerritoryIds: ['south_blue'], targetTerritoryId: 'shuotun' },
            },
        },
    };
    engine.sync({ territories: tScramble, factions, sandbox: sbScramble, motionState: null, elapsedSec: 2.0 });
    const hasGreenNeutral = engine.activeFrontCurves.some((c) => c.pairKey === 'f_green|__neutral__');
    const hasBlueNeutral = engine.activeFrontCurves.some((c) => c.pairKey === 'f_blue|__neutral__');
    const hasGreenBlueSeam = engine.activeFrontCurves.some((c) => c.pairKey === 'f_blue|f_green');
    assert.equal(hasGreenNeutral, true, '必须生成绿方对中立前沿战线');
    assert.equal(hasBlueNeutral, true, '必须生成蓝方对中立前沿战线（彻底修复津城蓝方战线缺失BUG）');
    assert.equal(hasGreenBlueSeam, true, '必须生成绿蓝双色内部接缝界线');
    const seamCurve = engine.activeFrontCurves.find((c) => c.pairKey === 'f_blue|f_green');
    assert.equal(seamCurve.isActiveCombat, false, '未宣战双雄接缝线应渲染为和平双色国界，无交火火花');
    const renderedScramble = layer.sync({
        fieldEngine: engine,
        regionElevById: elevs,
        theme,
        elapsedSec: 2.0,
        detailScale: 1.4,
        mapMode: 'POLITICAL',
    });
    assert.ok(renderedScramble >= 3, `WebglFrontlineLayer 应同时渲染绿-中立、蓝-中立、绿-蓝全部丝带，实得 ${renderedScramble}`);

    // 场景 3：和平分治完成后（绿 58% / 蓝 42%），写入实色标记 A=0、绘制绿蓝和平分治线，且蓝方南界无缝融入蓝方本土
    const tPart = {
        ...tScramble,
        shuotun: { id: 'shuotun', owner: 'f_green', partitionByFactionId: { f_green: 0.58, f_blue: 0.42 } },
    };
    const sbPart = {
        diplomacy: { relations: {} },
        occupation: {
            byTerritoryId: {
                shuotun: {
                    status: 'partitioned',
                    contested: false,
                    progressByFactionId: { f_green: 0.58, f_blue: 0.42 },
                    partitionSharesByFactionId: { f_green: 0.58, f_blue: 0.42 },
                    frontSourceByFactionId: { f_green: 'north_green', f_blue: 'south_blue' },
                },
            },
        },
        missions: { byId: {} },
    };
    engine.sync({ territories: tPart, factions, sandbox: sbPart, motionState: null, elapsedSec: 3.0 });
    const partBorder = engine.activeFrontCurves.find((c) => c.pairKey === 'f_blue|f_green');
    assert.ok(partBorder, '和平分治省必须保留绿蓝和平分界国界线');
    assert.equal(partBorder.borderModeVal, 0.25, '和平分治边界应使用 peace_national 模式');
    // 校验分治像素写入了实色标记 A=0（无交战斜纹）
    let foundSolidPartPixel = false;
    for (let i = 0; i < engine.fieldData.length; i += 4) {
        if (engine.fieldData[i + 1] === 255 && engine.fieldData[i + 3] === 0) {
            foundSolidPartPixel = true;
            break;
        }
    }
    assert.equal(foundSolidPartPixel, true, '和平分治省像素应写入 A=0 纯净实色标记（不画战争斜纹）');

    layer.dispose();
    engine.dispose();
});
