import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { findContinuousLandPath, hasClearLineOnRaster, isRasterPointPassable } from '../../src/game/battlefield/continuousPathfinding.js';
import { offsetInPlane, planeDistanceMetres } from '../../src/game/battlefield/navigation/planarCourse.js';
import { findReusableCorpsTerrainRoute, getCorpsRouteGroup, terrainRouteMetrics, yieldAtSharedPassage } from '../../src/game/battlefield/navigation/sharedCorpsRoutes.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { executeAutonomyGoal } from '../../src/game/battlefield/autonomy/autonomyGoals.js';
import { createFourFactionSandboxState } from './battlefieldSandboxFixtures.js';

function mountainRoute() {
    const state = createFourFactionSandboxState('ASTAR-DETOUR-88');
    const raster = getBaseMapRaster(state.campaignMap);
    for (let gy = 10; gy < raster.height - 10; gy += 3) {
        for (let gx = 10; gx < raster.width - 10; gx += 3) {
            if (!raster.mountainMask[gy * raster.width + gx]) continue;
            const start = [(gx - 9 + 0.5) / raster.width, (gy + 0.5) / raster.height];
            const end = [(gx + 9 + 0.5) / raster.width, (gy + 0.5) / raster.height];
            if (![start, end].every(([x, y]) => isRasterPointPassable(raster, x, y))
                || hasClearLineOnRaster(raster, ...start, ...end, 0)) continue;
            const path = findContinuousLandPath(state.campaignMap, ...start, ...end);
            if (path.ok && path.waypoints.length >= 3
                && hasClearLineOnRaster(raster, ...start, ...path.waypoints[1], 0.82)) return { state, raster, start, end };
        }
    }
    assert.fail('Expected a usable mountain detour');
}

function setup(size, start, end, disabled = false) {
    const sim = new BattlefieldSimulation({ seed: 3967 });
    sim._disableSharedCorpsRoutes = disabled;
    for (let i = 0; i < size; i++) {
        const id = Math.floor(i / 50);
        const factionId = `faction_${id % 4 + 1}`;
        if (!sim.corpsById.has(id)) sim.corpsById.set(id, { id, factionId, state: 'advancing', waypoints: [start, end], waypointIdx: 1 });
        const [x, y] = offsetInPlane(start, i * 2.4, (i % 13) * 0.16);
        const index = sim.spawnUnit({ factionId, role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3, x, y,
            exactPosition: true, ignoreFactionLimit: true });
        assert.ok(index >= 0);
        sim.corpsId[index] = id;
        sim.orderMode[index] = UNIT_ORDER_MODES.CORPS_MARCH;
    }
    return sim;
}

test('followers share a mountain detour with independent cursors, a checked final leg and a fresh mission route', () => {
    const { state, raster, start, end } = mountainRoute();
    const sim = setup(3, start, end);
    const firstPoint = sim._steerViaUnitPath(state.campaignMap, 0, ...start, ...end, false, raster);
    assert.notDeepEqual(firstPoint, end);
    sim._steerViaUnitPath(state.campaignMap, 1, ...start, ...end, false, raster);
    const group = getCorpsRouteGroup(sim, 1);
    assert.equal(terrainRouteMetrics(sim).searches, 1);
    assert.equal(terrainRouteMetrics(sim).shared, 1);
    assert.equal(sim._unitPatrolPath.get(1).shared, true);
    assert.notEqual(sim._unitPatrolPath.get(0), sim._unitPatrolPath.get(1));

    const changed = offsetInPlane(end, 0.5, 0.15);
    const shifted = findReusableCorpsTerrainRoute(group, raster, ...start, ...changed, 1);
    assert.ok(shifted);
    assert.deepEqual(shifted.waypoints.at(-2), group.records[0].path.at(-1));
    assert.deepEqual(shifted.waypoints.at(-1), changed);
    assert.equal(findReusableCorpsTerrainRoute(group, raster, ...start, ...changed, 6.1), null);
    sim.corpsById.get(0).waypoints[1] = changed;
    assert.equal(getCorpsRouteGroup(sim, 1).records.length, 0);
});

test('a one-cell passage briefly holds a following unit, then releases it', () => {
    const width = 400, height = 400;
    const regionGrid = new Int16Array(width * height).fill(-1);
    regionGrid.fill(1, 200 * width, 201 * width);
    const raster = { width, height, regionGrid };
    const start = [0.44, 200.5 / height], entry = [0.45, 200.5 / height], end = [0.46, 200.5 / height];
    const sim = setup(2, start, end);
    const group = getCorpsRouteGroup(sim, 0);
    const route = { shared: true, idx: 1, waypoints: [start, entry, end] };
    assert.equal(yieldAtSharedPassage(group, sim, raster, 0, ...entry, route), false);
    assert.equal(yieldAtSharedPassage(group, sim, raster, 1, ...entry, route), true);
    sim.simTimeSec += 0.22;
    assert.equal(yieldAtSharedPassage(group, sim, raster, 1, ...entry, route), false);
    assert.equal(terrainRouteMetrics(sim).chokeWaits, 1);
});

if (process.env.AUTONOMY_BENCHMARK === '1') {
    test('mountain detour pathfinding benchmark at 1x and 4x', (t) => {
        const { state, raster, start, end } = mountainRoute();
        const rows = [];
        for (const size of [500, 1200, 1800]) {
            for (const speed of [1, 4]) {
                let original;
                for (const disabled of [true, false]) {
                    const sim = setup(size, start, end, disabled);
                    const samples = [];
                    for (let frame = 0; frame < 48; frame++) {
                        const begin = performance.now();
                        for (let tick = 0; tick < speed; tick++) {
                            sim.simTimeSec += 0.05;
                            sim._stepAstarBudget = 12;
                            for (let unit = 0; unit < size; unit++) {
                                const x = sim.x[unit], y = sim.y[unit];
                                const point = sim._steerViaUnitPath(state.campaignMap, unit, x, y, ...end, false, raster);
                                const distance = planeDistanceMetres([x, y], point);
                                const fraction = distance > 0 ? Math.min(0.12 / distance, 1) : 0;
                                sim.x[unit] += (point[0] - x) * fraction;
                                sim.y[unit] += (point[1] - y) * fraction;
                            }
                        }
                        samples.push(performance.now() - begin);
                    }
                    for (let i = 0; i < size; i++) assert.ok(isRasterPointPassable(raster, sim.x[i], sim.y[i]));
                    samples.sort((a, b) => a - b);
                    const metrics = { ...terrainRouteMetrics(sim), p95BatchMs: Number(samples[45].toFixed(2)) };
                    if (disabled) original = metrics;
                    else {
                        assert.ok(metrics.shared > 0 && metrics.searches < original.searches);
                        rows.push({ size, speed, original, sharedRoutes: metrics });
                    }
                }
            }
        }
        for (const row of rows) t.diagnostic(JSON.stringify(row));
    });

    function mixedScenario(size, withGoals) {
        const state = createFourFactionSandboxState('AUTONOMY-FIXEDSTEP-21');
        const sim = new BattlefieldSimulation({ seed: 314159 });
        sim.seeded = true;
        const capitals = Object.entries(state.territories).filter(([, territory]) => territory.is_capital);
        const roles = [BATTLEFIELD_ROLES.CIVILIAN, BATTLEFIELD_ROLES.WORKER, BATTLEFIELD_ROLES.RIFLEMAN, BATTLEFIELD_ROLES.MILITIA];
        for (let i = 0; i < size; i++) {
            const [id, capital] = capitals[i % capitals.length];
            const center = state.campaignMap.regionsById[id];
            const [x, y] = offsetInPlane([center.planeX, center.planeY], i * 2.4, 30 + (i * 17) % 290);
            const unit = sim.spawnUnit({ factionId: capital.owner, role: roles[Math.floor(i / capitals.length) % roles.length],
                eraIndex: 3, x, y, campaignMap: state.campaignMap, ignoreFactionLimit: true });
            assert.ok(unit >= 0);
        }
        if (withGoals) {
            const [capitalId, { owner }] = capitals[0];
            const raster = getBaseMapRaster(state.campaignMap);
            let order;
            for (let i = 0; i < size; i++) {
                if (sim.role[i] !== BATTLEFIELD_ROLES.RIFLEMAN || sim.factionIds[sim.factionIdx[i]] !== owner) continue;
                const from = [sim.x[i], sim.y[i]];
                const to = offsetInPlane(from, 12, 1);
                if (!hasClearLineOnRaster(raster, ...from, ...to, 0)) continue;
                order = executeAutonomyGoal(sim, state, owner, { kind: 'hold_line', from, to, holdSeconds: 80 });
                if (order.ok) break;
            }
            assert.ok(order?.ok);
            assert.ok(executeAutonomyGoal(sim, state, owner, {
                kind: 'restore_settlement', territoryId: capitalId, foodTarget: 500,
            }).ok);
        }
        return { state, sim };
    }

    test('mixed civilian and military fixed-step CPU benchmark at 1x and 4x', (t) => {
        for (const size of [500, 1200, 1800]) {
            for (const speed of [1, 4]) {
                for (const withGoals of [false, true]) {
                    const { state, sim } = mixedScenario(size, withGoals);
                    for (let warmup = 0; warmup < 24; warmup++) sim._fixedStep(0.05, state);
                    if (withGoals) {
                        const goal = sim.autonomyGoals.get('goal_1');
                        assert.ok(goal.corpsId != null, JSON.stringify(goal));
                        assert.ok(goal.attempts[0].atSec <= 0.25);
                    }
                    const samples = [];
                    for (let frame = 0; frame < 60; frame++) {
                        const begin = performance.now();
                        for (let tick = 0; tick < speed; tick++) sim._fixedStep(0.05, state);
                        samples.push(performance.now() - begin);
                    }
                    samples.sort((a, b) => a - b);
                    t.diagnostic(JSON.stringify({ size, speed, withGoals, alive: sim.activeCount,
                        p50BatchMs: Number(samples[29].toFixed(2)), p95BatchMs: Number(samples[56].toFixed(2)) }));
                }
            }
        }
    });
}
