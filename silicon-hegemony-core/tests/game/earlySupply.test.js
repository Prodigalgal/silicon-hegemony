import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { BATTLEFIELD_ROLES as R } from '../../src/game/battlefield/battlefieldCatalog.js';
import { supplyUnitsAtHub } from '../../src/game/battlefield/logistics/unitFieldSupplies.js';
import { siteFootprintDistance, getSiteFootprintWorkPoint } from '../../src/game/sovereignty/worldSiteGeometry.js';

const factionId = 'faction_1';
function setup(t, startingEra = 'classical') {
    const state = buildProceduralCampaignGameState([{ name: 'A' }, { name: 'B' }], {
        mapSeed: 'VALLEY-207', startingEra, pixelSandbox: true, frontierFounding: true,
    });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    // Keep the real map and settlement. Only the test units may draw from its stock.
    const sim = new BattlefieldSimulation({ seed: 2026 });
    sim.registerFaction(factionId);
    const city = Object.values(state.worldSites.byId).find(s => s.ownerFactionId === factionId && s.kind === 'city');
    const town = () => Object.values(state.totalWarSandbox.settlements.byId).find(s => s.factionId === factionId);
    const tick = () => {
        advanceEconomySimulation(state, { battlefield: sim });
        return state.totalWarSandbox.economy.bySettlementId[town().id];
    };
    sim._syncSiteSpatialCache(state);
    const fp = sim._siteIndex.footprintsById.get(city.id);
    function spawn(role, x = city.planeX + 0.009, y = city.planeY) {
        const i = sim.spawnUnit({ factionId, role, x, y, state, exactPosition: true });
        assert.ok(i >= 0);
        sim.ammo[i] = 0;
        return i;
    }
    return { state, sim, city, town, tick, spawn, fp };
}

for (const era of ['primitive', 'classical', 'industrial']) {
    test(era + ' settlement supply respects era, operational sites, material commitments and reserve cap', t => {
        const { state, town, city, tick } = setup(t, era);
        town().storage.ammunition = 0;
        const summary = (stock, sites = { city: 1 }, committed) => calculateSettlementProductionLineSummary(
            state, town(), state.territories[city.regionId], { ...town().storage, ...stock }, sites, committed,
        ).production.ammunition;
        assert.equal(summary({}, { barracks: 1 }), 0);
        const before = town().storage.wood;
        const result = tick();
        if (era === 'industrial') {
            assert.equal(result.production.ammunition, 0);
            return;
        }
        assert.ok(result.production.ammunition > 0 && town().storage.wood < before);
        assert.equal(result.production.ammunition, town().storage.ammunition);
        assert.ok(summary({}, { city: 1, barracks: 1 }) > summary({}));
        assert.equal(summary({ ammunition: 48 }), 0);
        assert.equal(summary({ wood: 0, logs: 0 }), 0);
        assert.equal(summary({}, { city: 1 }, { wood: before, logs: 100 }), 0);
        const fallback = summary({ wood: 0, metal: 0, logs: 5 });
        assert.ok(fallback > 0 && fallback < summary({}));
    });
}

for (const role of [R.ARCHER, R.ROCKET_TROOPER, R.MG_TROOPER]) {
    test('empty classical ranged role ' + role + ' walks back, waits, collects in batches and resumes after save', t => {
        const { sim, state, spawn, town, tick, fp } = setup(t);
        const i = spawn(role);
        const home = [sim.homeX[i], sim.homeY[i], sim.orderMode[i]];
        town().storage.ammunition = 0;
        const advance = () => sim._fixedStep(0.05, state);
        const phase = () => sim.supplyTrips.get(i)?.phase;
        advance();
        assert.equal(phase(), 'returning');
        const snapshot = captureBattlefieldSnapshot(sim);
        sim.supplyTrips.clear();
        hydrateBattlefieldSnapshot(sim, snapshot);
        assert.equal(phase(), 'returning');
        for (let s = 0; s < 800 && phase() !== 'waiting'; s++) advance();
        assert.equal(phase(), 'waiting');
        assert.equal(sim.ammo[i], 0);
        assert.ok(siteFootprintDistance(fp, sim.x[i], sim.y[i]) * 16 < 3);
        for (let j = 0; j < 3; j++) tick();
        const stock = town().storage.ammunition;
        for (let s = 0; s < 220 && sim.ammo[i] < sim.maxAmmo[i]; s++) {
            const count = sim.ammo[i];
            advance();
            assert.ok(sim.ammo[i] - count <= 4);
        }
        assert.ok(sim.maxAmmo[i] > 0);
        assert.equal(sim.ammo[i], sim.maxAmmo[i]);
        assert.ok(Math.abs(stock - town().storage.ammunition - 0.22 * sim.ammo[i]) < 1e-6);
        advance();
        assert.equal(phase(), undefined);
        assert.deepEqual([sim.homeX[i], sim.homeY[i], sim.orderMode[i]], home);
        delete snapshot.state.maps.supplyTrips;
        hydrateBattlefieldSnapshot(sim, snapshot);
        assert.equal(sim.supplyTrips.size, 0);
    });
}

test('nine empty units stay through multiple small deliveries without losing or duplicating stock', t => {
    const { sim, city, state, spawn, town, tick } = setup(t);
    const roles = [R.ARCHER, R.MG_TROOPER, R.ROCKET_TROOPER];
    const group = Array.from({ length: 9 }, (_, k) => {
        const angle = k * 2 * Math.PI / 9;
        return spawn(roles[k % 3], city.planeX + 0.012 * Math.cos(angle), city.planeY + 0.019 * Math.sin(angle));
    });
    town().storage.ammunition = 0;
    let produced = 0;
    for (let j = 1; j <= 4200; j++) {
        if (j % 200 === 0) produced += tick().production.ammunition;
        sim._fixedStep(0.05, state);
        if (group.every(i => sim.ammo[i] === sim.maxAmmo[i])) break;
    }
    assert.deepEqual(group.map(i => sim.ammo[i]), group.map(i => sim.maxAmmo[i]));
    const issued = group.reduce((total, i) => total + sim.ammo[i], 0);
    assert.ok(Math.abs(produced - town().storage.ammunition - issued * 0.22) < 1e-6);
});

test('modern militia and regular infantry use the same settlement stock', t => {
    const { sim, state, spawn, town } = setup(t, 'modern');
    const militia = spawn(R.MILITIA), regular = spawn(R.RIFLEMAN);
    const stock = town().storage.ammunition;
    for (let j = 0; j < 900; j++) {
        sim._fixedStep(0.05, state);
        if (sim.ammo[militia] === sim.maxAmmo[militia] && sim.ammo[regular] === sim.maxAmmo[regular]) break;
    }
    assert.equal(sim.ammo[militia], sim.maxAmmo[militia]);
    assert.equal(sim.ammo[regular], sim.maxAmmo[regular]);
    const spent = stock - town().storage.ammunition;
    const issued = sim.ammo[militia] + sim.ammo[regular];
    assert.ok(Math.abs(spent - 0.22 * issued) < 1e-6, `issued ${issued}, spent ${spent}`);
});

test('deferred pickups recheck contact, identity, ownership and shared inventory', t => {
    const { sim, city, state, spawn, town, fp } = setup(t);
    const far = spawn(R.ARCHER);
    const bay = getSiteFootprintWorkPoint(fp, 0, 0.07);
    const first = spawn(R.ARCHER, ...bay), second = spawn(R.ROCKET_TROOPER, ...bay);
    const units = [far, first, second].map(index => ({ index, uid: sim.unitUid[index] }));
    const collect = () => supplyUnitsAtHub(sim, state, { siteId: city.id, units });
    town().storage.ammunition = 1.10;
    city.ownerFactionId = 'faction_2';
    collect();
    assert.equal(town().storage.ammunition, 1.10);
    city.ownerFactionId = factionId;
    units[1].uid++;
    collect();
    assert.deepEqual([sim.ammo[far], sim.ammo[first], sim.ammo[second]], [0, 0, 4]);
    units[1].uid--;
    collect();
    collect();
    assert.deepEqual([sim.ammo[far], sim.ammo[first], sim.ammo[second]], [0, 1, 4]);
    assert.ok(town().storage.ammunition >= 0 && town().storage.ammunition < 1e-6);
});
