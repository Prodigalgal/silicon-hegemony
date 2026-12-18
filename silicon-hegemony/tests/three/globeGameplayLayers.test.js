import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildActionAnimationDescriptors,
    buildCapitalMarkerDescriptors,
    buildGameplayIconDescriptors,
} from '../../src/three/globeGameplayLayers.js';

const vectorLength = (position) => Math.hypot(position[0], position[1], position[2]);

const maxPathRadius = (pathPositions) => {
    let maxRadius = 0;
    for (let index = 0; index < pathPositions.length; index += 3) {
        maxRadius = Math.max(
            maxRadius,
            Math.hypot(pathPositions[index], pathPositions[index + 1], pathPositions[index + 2]),
        );
    }

    return maxRadius;
};

test('buildCapitalMarkerDescriptors 会为有 owner 的首都生成球面 marker', () => {
    const markers = buildCapitalMarkerDescriptors(
        {
            Alpha: {
                id: 'Alpha',
                is_capital: true,
                owner: 'faction_1',
                server_node_level: 2,
            },
            Beta: {
                id: 'Beta',
                is_capital: false,
                owner: 'faction_2',
            },
            Gamma: {
                id: 'Gamma',
                is_capital: true,
                owner: null,
            },
        },
        {
            faction_1: { color: '#123456' },
        },
        {
            definitionsById: {
                Alpha: { longitude: 12, latitude: 34 },
                Beta: { longitude: 22, latitude: 44 },
                Gamma: { longitude: 32, latitude: 54 },
            },
        },
    );

    assert.equal(markers.length, 1);
    assert.equal(markers[0].territoryId, 'Alpha');
    assert.equal(markers[0].factionId, 'faction_1');
    assert.equal(markers[0].color, '#123456');
    assert.ok(markers[0].pixelSize > 14);
    assert.ok(markers[0].position.every(Number.isFinite));
});

test('buildCapitalMarkerDescriptors 会跳过没有有效经纬度的首都', () => {
    const markers = buildCapitalMarkerDescriptors(
        {
            Missing: {
                id: 'Missing',
                is_capital: true,
                owner: 'faction_1',
            },
        },
        {
            faction_1: { color: '#abcdef' },
        },
        { definitionsById: {} },
    );

    assert.equal(markers.length, 0);
});

test('buildCapitalMarkerDescriptors 会使用稳定排序和默认颜色', () => {
    const markers = buildCapitalMarkerDescriptors(
        {
            Beta: {
                id: 'Beta',
                is_capital: true,
                owner: 'faction_2',
            },
            Alpha: {
                id: 'Alpha',
                is_capital: true,
                owner: 'faction_1',
            },
        },
        {
            faction_1: { color: 'not-a-color' },
            faction_2: { color: '#654321' },
        },
        {
            definitionsById: {
                Alpha: { longitude: 0, latitude: 0 },
                Beta: { longitude: 10, latitude: 10 },
            },
        },
    );

    assert.deepEqual(markers.map((marker) => marker.territoryId), ['Alpha', 'Beta']);
    assert.equal(markers[0].color, '#dffbff');
    assert.equal(markers[1].color, '#654321');
});

test('buildActionAnimationDescriptors 会为移动和攻击生成行动路径', () => {
    const descriptors = buildActionAnimationDescriptors(
        [
            {
                factionId: 'faction_1',
                from: 'Alpha',
                key: 'turn-1-move',
                to: 'Beta',
                type: 'MOVE',
            },
            {
                factionId: 'faction_2',
                from: 'Gamma',
                key: 'turn-1-attack',
                to: 'Alpha',
                type: 'ATTACK',
            },
        ],
        {},
        {
            faction_1: { color: '#123456' },
            faction_2: { color: '#654321' },
        },
        {
            definitionsById: {
                Alpha: { longitude: 0, latitude: 0 },
                Beta: { longitude: 10, latitude: 12 },
                Gamma: { longitude: -20, latitude: 3 },
            },
        },
        { pathSegments: 12 },
    );

    assert.deepEqual(descriptors.map((descriptor) => descriptor.id), ['turn-1-attack', 'turn-1-move']);
    assert.equal(descriptors[0].kind, 'attackPath');
    assert.equal(descriptors[0].color, '#ff4d6d');
    assert.equal(descriptors[0].effectKind, 'attack');
    assert.equal(descriptors[0].targetEffect, 'impact');
    assert.equal(descriptors[1].kind, 'movePath');
    assert.equal(descriptors[1].color, '#8bd3ff');
    assert.equal(descriptors[1].effectKind, 'move');
    assert.equal(descriptors[1].pathPositions.length, 13 * 3);
    assert.ok(descriptors[1].fromPosition.every(Number.isFinite));
    assert.ok(descriptors[1].targetPosition.every(Number.isFinite));
});

test('buildActionAnimationDescriptors 会为目标型行动生成脉冲 descriptor', () => {
    const descriptors = buildActionAnimationDescriptors(
        [
            {
                factionId: 'faction_1',
                key: 'turn-1-build',
                target: 'Alpha',
                type: 'BUILD_FACTORY',
            },
        ],
        {},
        {
            faction_1: { color: '#123456' },
        },
        {
            definitionsById: {
                Alpha: { longitude: 30, latitude: 40 },
            },
        },
    );

    assert.equal(descriptors.length, 1);
    assert.equal(descriptors[0].kind, 'targetPulse');
    assert.equal(descriptors[0].effectKind, 'build');
    assert.equal(descriptors[0].targetEffect, 'construct');
    assert.equal(descriptors[0].targetTerritoryId, 'Alpha');
    assert.equal(descriptors[0].fromPosition, null);
    assert.equal(descriptors[0].pathPositions, null);
});

test('buildActionAnimationDescriptors 会区分侦察、间谍和攻击动画类型', () => {
    const descriptors = buildActionAnimationDescriptors(
        [
            {
                factionId: 'faction_1',
                from: 'Alpha',
                key: 'scout-beta',
                target: 'Beta',
                type: 'SCOUT',
            },
            {
                factionId: 'faction_1',
                from: 'Alpha',
                key: 'spy-gamma',
                target: 'Gamma',
                type: 'ESPIONAGE',
            },
            {
                factionId: 'faction_1',
                from: 'Alpha',
                key: 'attack-beta',
                to: 'Beta',
                type: 'ATTACK',
            },
        ],
        {},
        {
            faction_1: { color: '#123456' },
        },
        {
            definitionsById: {
                Alpha: { longitude: 0, latitude: 0 },
                Beta: { longitude: 10, latitude: 10 },
                Gamma: { longitude: 20, latitude: 20 },
            },
        },
        { pathSegments: 12 },
    );
    const byId = Object.fromEntries(descriptors.map((descriptor) => [descriptor.id, descriptor]));

    assert.equal(byId['attack-beta'].effectKind, 'attack');
    assert.equal(byId['scout-beta'].effectKind, 'scout');
    assert.equal(byId['scout-beta'].targetEffect, 'scan');
    assert.equal(byId['spy-gamma'].effectKind, 'espionage');
    assert.equal(byId['spy-gamma'].pathStyle, 'dashed');
    assert.ok(byId['spy-gamma'].pathPositions.length < byId['scout-beta'].pathPositions.length);
});

test('buildActionAnimationDescriptors 会跳过无法定位的行动事件', () => {
    const descriptors = buildActionAnimationDescriptors(
        [
            {
                factionId: 'faction_1',
                from: 'MissingFrom',
                key: 'turn-1-invalid-path',
                to: 'MissingTo',
                type: 'MOVE',
            },
            {
                factionId: 'faction_1',
                key: 'turn-1-invalid-target',
                target: 'MissingTarget',
                type: 'BUILD_FACTORY',
            },
        ],
        {},
        {
            faction_1: { color: '#123456' },
        },
        { definitionsById: {} },
    );

    assert.equal(descriptors.length, 0);
});

test('buildGameplayIconDescriptors 会生成军力、工业、防御、补给、赛博图标', () => {
    const descriptors = buildGameplayIconDescriptors(
        {
            Army: {
                id: 'Army',
                owner: 'faction_1',
                army: { regulars: 42000, militia: 2000 },
                is_supplied: true,
            },
            Industry: {
                id: 'Industry',
                owner: 'faction_1',
                army: { regulars: 0, militia: 0 },
                factories: 2,
                civilian_factories: 1,
                is_supplied: true,
            },
            Defense: {
                id: 'Defense',
                owner: 'faction_2',
                army: { regulars: 0, militia: 0 },
                fort_level: 2,
                is_supplied: true,
            },
            Supply: {
                id: 'Supply',
                owner: 'faction_2',
                army: { regulars: 1000, militia: 0 },
                has_supply_shortage: true,
                is_supplied: false,
            },
            Cyber: {
                id: 'Cyber',
                owner: 'faction_1',
                army: { regulars: 0, militia: 0 },
                server_node_level: 2,
                is_supplied: true,
            },
        },
        {
            faction_1: { color: '#123456' },
            faction_2: { color: '#654321' },
        },
        {
            definitionsById: {
                Army: { longitude: 0, latitude: 0 },
                Industry: { longitude: 10, latitude: 10 },
                Defense: { longitude: 20, latitude: 20 },
                Supply: { longitude: 30, latitude: 30 },
                Cyber: { longitude: 40, latitude: 40 },
            },
        },
        { maxIcons: 10 },
    );

    assert.deepEqual(
        descriptors.map((descriptor) => descriptor.iconKind).sort(),
        ['cyber', 'defense', 'industry', 'military', 'supply'],
    );
    assert.ok(descriptors.every((descriptor) => descriptor.position.every(Number.isFinite)));
    assert.ok(descriptors.every((descriptor) => Number.isFinite(descriptor.iconKindCode)));
});

test('buildGameplayIconDescriptors 不会为健康单首都生成补给告警图标', () => {
    const descriptors = buildGameplayIconDescriptors(
        {
            Capital: {
                id: 'Capital',
                owner: 'faction_1',
                army: { regulars: 25000, militia: 0 },
                has_supply_shortage: false,
                is_capital: true,
                is_supplied: true,
            },
        },
        {
            faction_1: { color: '#123456' },
        },
        {
            definitionsById: {
                Capital: { longitude: 0, latitude: 0 },
            },
        },
        { maxIcons: 10 },
    );

    assert.equal(descriptors.some((descriptor) => descriptor.iconKind === 'supply'), false);
});

test('buildGameplayIconDescriptors 会按地图模式优先选择同一领土的主图标', () => {
    const territories = {
        Mixed: {
            id: 'Mixed',
            owner: 'faction_1',
            army: { regulars: 42000, militia: 0 },
            factories: 2,
            server_node_level: 3,
            is_supplied: true,
        },
    };
    const catalog = {
        definitionsById: {
            Mixed: { longitude: 0, latitude: 0 },
        },
    };

    const political = buildGameplayIconDescriptors(territories, {}, catalog, { mapMode: 'POLITICAL' });
    const cyber = buildGameplayIconDescriptors(territories, {}, catalog, { mapMode: 'CYBER' });

    assert.equal(political[0].iconKind, 'military');
    assert.equal(cyber[0].iconKind, 'cyber');
});

test('buildGameplayIconDescriptors 会跳过无法定位的领土并限制数量', () => {
    const descriptors = buildGameplayIconDescriptors(
        {
            Missing: {
                id: 'Missing',
                army: { regulars: 36000, militia: 0 },
            },
            Supply: {
                id: 'Supply',
                owner: 'faction_1',
                army: { regulars: 1000, militia: 0 },
                has_supply_shortage: true,
            },
            Army: {
                id: 'Army',
                owner: 'faction_1',
                army: { regulars: 36000, militia: 0 },
            },
        },
        {},
        {
            definitionsById: {
                Supply: { longitude: 10, latitude: 10 },
                Army: { longitude: 20, latitude: 20 },
            },
        },
        { maxIcons: 1 },
    );

    assert.equal(descriptors.length, 1);
    assert.equal(descriptors[0].territoryId, 'Supply');
    assert.equal(descriptors[0].iconKind, 'supply');
});

test('buildGameplayIconDescriptors 会按类型限制密集图标数量', () => {
    const territories = {
        A: { id: 'A', army: { regulars: 50000, militia: 0 } },
        B: { id: 'B', army: { regulars: 49000, militia: 0 } },
        C: { id: 'C', army: { regulars: 48000, militia: 0 } },
    };
    const catalog = {
        definitionsById: {
            A: { longitude: 0, latitude: 0 },
            B: { longitude: 10, latitude: 10 },
            C: { longitude: 20, latitude: 20 },
        },
    };

    const descriptors = buildGameplayIconDescriptors(territories, {}, catalog, {
        kindLimits: { military: 1 },
        maxIcons: 10,
    });

    assert.equal(descriptors.length, 1);
    assert.equal(descriptors[0].territoryId, 'A');
});

test('globe gameplay descriptors 支持按国家聚焦范围过滤领土', () => {
    const territories = {
        Alpha: {
            id: 'Alpha',
            is_capital: true,
            owner: 'faction_1',
            army: { regulars: 50000, militia: 0 },
            factories: 2,
            is_supplied: true,
        },
        Bravo: {
            id: 'Bravo',
            owner: 'faction_2',
            army: { regulars: 42000, militia: 0 },
            is_supplied: true,
        },
        Outside: {
            id: 'Outside',
            is_capital: true,
            owner: 'faction_3',
            army: { regulars: 52000, militia: 0 },
            factories: 3,
            is_supplied: true,
        },
    };
    const factions = {
        faction_1: { color: '#123456' },
        faction_2: { color: '#654321' },
        faction_3: { color: '#abcdef' },
    };
    const catalog = {
        definitionsById: {
            Alpha: { longitude: 0, latitude: 0 },
            Bravo: { longitude: 10, latitude: 10 },
            Outside: { longitude: 40, latitude: 40 },
        },
    };
    const allowedTerritoryIds = ['Alpha', 'Bravo'];

    const markers = buildCapitalMarkerDescriptors(territories, factions, catalog, { allowedTerritoryIds });
    const icons = buildGameplayIconDescriptors(territories, factions, catalog, { allowedTerritoryIds, maxIcons: 10 });
    const animations = buildActionAnimationDescriptors(
        [
            {
                factionId: 'faction_1',
                key: 'inside-attack',
                from: 'Alpha',
                to: 'Bravo',
                type: 'ATTACK',
            },
            {
                factionId: 'faction_1',
                key: 'outside-scout',
                target: 'Outside',
                type: 'SCOUT',
            },
        ],
        territories,
        factions,
        catalog,
        { allowedTerritoryIds },
    );

    assert.deepEqual(markers.map((marker) => marker.territoryId), ['Alpha']);
    assert.ok(icons.every((icon) => allowedTerritoryIds.includes(icon.territoryId)));
    assert.deepEqual(animations.map((animation) => animation.id), ['inside-attack']);
});

test('buildGameplayIconDescriptors 优先使用外部稳定锚点', () => {
    const descriptors = buildGameplayIconDescriptors(
        {
            Anchored: {
                id: 'Anchored',
                army: { regulars: 50000, militia: 0 },
            },
        },
        {},
        {
            definitionsById: {
                Anchored: { longitude: 0, latitude: 0 },
            },
        },
        {
            anchorsByTerritoryId: new Map([
                ['Anchored', [0, 1, 0]],
            ]),
        },
    );

    assert.equal(descriptors.length, 1);
    assert.ok(Math.abs(descriptors[0].position[0]) < 0.000001);
    assert.ok(Math.abs(descriptors[0].position[1] - 1.018) < 0.000001);
    assert.ok(Math.abs(descriptors[0].position[2]) < 0.000001);
});

test('WORLD 默认玩法 overlay 贴近地图面并只保留轻微行动弧线', () => {
    const anchorsByTerritoryId = new Map([
        ['Capital', [0, 1, 0]],
        ['Target', [1, 0, 0]],
    ]);
    const territories = {
        Capital: {
            id: 'Capital',
            is_capital: true,
            owner: 'faction_1',
            army: { regulars: 50000, militia: 0 },
        },
        Target: {
            id: 'Target',
            owner: 'faction_2',
            army: { regulars: 42000, militia: 0 },
        },
    };
    const factions = {
        faction_1: { color: '#123456' },
        faction_2: { color: '#654321' },
    };
    const catalog = {
        definitionsById: {
            Capital: { longitude: 0, latitude: 0 },
            Target: { longitude: 10, latitude: 10 },
        },
    };

    const markers = buildCapitalMarkerDescriptors(territories, factions, catalog, { anchorsByTerritoryId });
    const icons = buildGameplayIconDescriptors(territories, factions, catalog, {
        anchorsByTerritoryId,
        maxIcons: 10,
    });
    const actions = buildActionAnimationDescriptors(
        [
            {
                factionId: 'faction_1',
                from: 'Capital',
                key: 'world-move',
                to: 'Target',
                type: 'MOVE',
            },
        ],
        territories,
        factions,
        catalog,
        { anchorsByTerritoryId, pathSegments: 8 },
    );

    assert.equal(markers.length, 1);
    assert.ok(Math.abs(vectorLength(markers[0].position) - 1.018) < 0.000001);
    assert.ok(icons.length > 0);
    assert.ok(icons.every((icon) => Math.abs(vectorLength(icon.position) - 1.018) < 0.000001));
    assert.equal(actions.length, 1);
    assert.ok(Math.abs(vectorLength(actions[0].fromPosition) - 1.018) < 0.000001);
    assert.ok(Math.abs(vectorLength(actions[0].targetPosition) - 1.018) < 0.000001);
    assert.ok(maxPathRadius(actions[0].pathPositions) <= 1.037);
    assert.ok(maxPathRadius(actions[0].pathPositions) > 1.03);
});

test('buildGameplayIconDescriptors 可为国家聚焦保留外部锚点原始半径', () => {
    const descriptors = buildGameplayIconDescriptors(
        {
            Anchored: {
                id: 'Anchored',
                army: { regulars: 50000, militia: 0 },
            },
        },
        {},
        {
            definitionsById: {
                Anchored: { longitude: 0, latitude: 0 },
            },
        },
        {
            anchorsByTerritoryId: new Map([
                ['Anchored', [0, 1.018, 0]],
            ]),
            preserveAnchorRadius: true,
        },
    );

    assert.equal(descriptors.length, 1);
    assert.ok(Math.abs(descriptors[0].position[0]) < 0.000001);
    assert.ok(Math.abs(descriptors[0].position[1] - 1.018) < 0.000001);
    assert.ok(Math.abs(descriptors[0].position[2]) < 0.000001);
});

test('buildCapitalMarkerDescriptors 和 buildActionAnimationDescriptors 共用外部锚点', () => {
    const anchorsByTerritoryId = {
        Capital: [0, 1, 0],
        Target: [1, 0, 0],
    };
    const catalog = {
        definitionsById: {
            Capital: { longitude: 0, latitude: 0 },
            Target: { longitude: 10, latitude: 10 },
        },
    };

    const markers = buildCapitalMarkerDescriptors(
        {
            Capital: {
                id: 'Capital',
                is_capital: true,
                owner: 'faction_1',
            },
        },
        { faction_1: { color: '#123456' } },
        catalog,
        { anchorsByTerritoryId },
    );
    const actions = buildActionAnimationDescriptors(
        [
            {
                factionId: 'faction_1',
                key: 'attack',
                target: 'Target',
                type: 'ATTACK',
            },
        ],
        {},
        { faction_1: { color: '#123456' } },
        catalog,
        { anchorsByTerritoryId },
    );

    assert.ok(Math.abs(markers[0].position[1] - 1.018) < 0.000001);
    assert.ok(Math.abs(actions[0].targetPosition[0] - 1.018) < 0.000001);
});

test('首都 marker 和行动端点可为国家聚焦保留外部锚点原始半径', () => {
    const anchorsByTerritoryId = {
        Capital: [0, 1.018, 0],
        Target: [1.018, 0, 0],
    };
    const catalog = {
        definitionsById: {
            Capital: { longitude: 0, latitude: 0 },
            Target: { longitude: 10, latitude: 10 },
        },
    };

    const markers = buildCapitalMarkerDescriptors(
        {
            Capital: {
                id: 'Capital',
                is_capital: true,
                owner: 'faction_1',
            },
        },
        { faction_1: { color: '#123456' } },
        catalog,
        { anchorsByTerritoryId, preserveAnchorRadius: true },
    );
    const actions = buildActionAnimationDescriptors(
        [
            {
                factionId: 'faction_1',
                from: 'Capital',
                key: 'move',
                to: 'Target',
                type: 'MOVE',
            },
        ],
        {},
        { faction_1: { color: '#123456' } },
        catalog,
        {
            anchorsByTerritoryId,
            preserveAnchorRadius: true,
            radius: 1.018,
            pathSegments: 8,
        },
    );

    assert.equal(markers.length, 1);
    assert.ok(Math.abs(markers[0].position[1] - 1.018) < 0.000001);
    assert.equal(actions.length, 1);
    assert.ok(Math.abs(actions[0].fromPosition[1] - 1.018) < 0.000001);
    assert.ok(Math.abs(actions[0].targetPosition[0] - 1.018) < 0.000001);
    assert.ok(Math.abs(actions[0].pathPositions[0]) < 0.000001);
    assert.ok(Math.abs(actions[0].pathPositions[1] - 1.018) < 0.000001);
    const lastOffset = actions[0].pathPositions.length - 3;
    assert.ok(Math.abs(actions[0].pathPositions[lastOffset] - 1.018) < 0.000001);
    assert.ok(Math.abs(actions[0].pathPositions[lastOffset + 1]) < 0.000001);
});
