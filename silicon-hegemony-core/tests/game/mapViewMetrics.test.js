import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildMapViewMetric,
    getMapViewLegend,
    getTerritorySupplyDemand,
    resolveMapViewColor,
} from '../../src/game/mapViewMetrics.js';

test('buildMapViewMetric 为经济视图生成稳定热度指标', () => {
    const metric = buildMapViewMetric({
        id: 'Industrial',
        money_yield: 210,
        factories: 2,
        civilian_factories: 1,
        supply_depots: 2,
    }, {}, 'ECONOMIC');

    assert.equal(metric.value, 485);
    assert.equal(metric.labelKey, 'map.metric.economic.high');
    assert.equal(metric.color, 0xffd166);
});

test('buildMapViewMetric 为军事视图计入正规军、民兵和防御工事', () => {
    const metric = buildMapViewMetric({
        id: 'Front',
        army: { regulars: 30000, militia: 20000 },
        fort_level: 2,
    }, {}, 'MILITARY');

    assert.equal(metric.value, 50000);
    assert.equal(metric.labelKey, 'map.metric.military.medium');
});

test('buildMapViewMetric 为补给视图显示供需差额', () => {
    const territory = {
        id: 'Depot',
        army: { regulars: 10000, militia: 5000 },
        supply: 30,
        has_supply_shortage: false,
    };
    const supply = getTerritorySupplyDemand(territory);
    const metric = buildMapViewMetric(territory, {}, 'SUPPLY');

    assert.equal(Math.round(supply.demand), 20);
    assert.equal(metric.valueLabel, '+10');
    assert.equal(metric.labelKey, 'map.metric.supply.stable');
});

test('buildMapViewMetric 为赛博视图区分停电和节点等级', () => {
    const blackout = buildMapViewMetric({ id: 'Node', server_node_level: 3, is_blackout: true }, {}, 'CYBER');
    const node = buildMapViewMetric({ id: 'Node', server_node_level: 3 }, {}, 'CYBER');

    assert.equal(blackout.labelKey, 'map.metric.cyber.blackout');
    assert.equal(node.labelKey, 'map.metric.cyber.node3');
});

test('resolveMapViewColor 保留政治视图势力颜色与选中高亮', () => {
    const territory = { id: 'Alpha', owner: 'faction_1' };
    const factions = { faction_1: { id: 'faction_1', color: '#123456', name: 'Faction One' } };

    assert.equal(resolveMapViewColor(territory, factions, 'POLITICAL', false), 0x123456);
    assert.equal(resolveMapViewColor(territory, factions, 'POLITICAL', true), 0xffd700);
    assert.ok(getMapViewLegend('ECONOMIC').length >= 5);
});
