import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { BATTLEFIELD_ROLES as R } from '../../src/game/battlefield/battlefieldCatalog.js';
import { supplyUnitsAtHub, unitAmmoCost } from '../../src/game/battlefield/logistics/unitFieldSupplies.js';
import { siteFootprintDistance, getSiteFootprintWorkPoint } from '../../src/game/sovereignty/worldSiteGeometry.js';

import { unitAmmunitionResource, ammunitionTotal } from '../../src/game/battlefield/logistics/fieldAmmunition.js';
import { AMMUNITION_RESOURCE_TYPES as BINS, RESOURCE_TYPES as SKU } from '../../src/game/economyResourceCatalog.js';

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
    function spawn(role, x = city.planeX + 0.009, y = city.planeY, eraIndex) {
        const i = sim.spawnUnit({ factionId, role, x, y, state, eraIndex, exactPosition: true });
        assert.ok(i >= 0);
        sim.ammo[i] = 0;
        return i;
    }
    const emptyBins = () => BINS.forEach(kind => { town().storage[kind] = 0; });
    return { state, sim, city, town, tick, spawn, fp, emptyBins };
}

for (const era of ['primitive', 'classical', 'industrial']) {
    test(era + ' settlement supply respects era, operational sites, material commitments and reserve cap', t => {
        const { state, town, city, tick, spawn, emptyBins } = setup(t, era);
        spawn(R.WORKER);
        emptyBins();
        const summary = (stock, sites = { city: 1 }, committed) => ammunitionTotal(calculateSettlementProductionLineSummary(
            state, town(), state.territories[city.regionId], { ...town().storage, ...stock }, sites, committed,
        ).production);
        assert.equal(summary({}, { barracks: 1 }), 0);
        const before = town().storage.wood;
        const result = tick();
        if (era === 'industrial') {
            assert.equal(ammunitionTotal(result.production), 0);
            return;
        }
        assert.ok(result.production[SKU.ARROW_AMMUNITION] > 0 && town().storage.wood < before);
        assert.equal(ammunitionTotal(result.production), ammunitionTotal(town().storage));
        assert.ok(summary({}, { city: 1, barracks: 1 }) > summary({}));
        assert.equal(summary(Object.fromEntries(BINS.map(kind => [kind, 48]))), 0);
        assert.equal(summary({ wood: 0, logs: 0 }), 0);
        assert.equal(summary({}, { city: 1 }, { wood: before, logs: 100 }), 0);
        const fallback = summary({ wood: 0, metal: 0, logs: 5 });
        assert.ok(fallback > 0 && fallback < summary({}));
    });
}

for (const role of [R.ARCHER, R.ROCKET_TROOPER, R.MG_TROOPER]) {
    test('empty classical ranged role ' + role + ' walks back, waits, collects in batches and resumes after save', t => {
        const { sim, state, spawn, town, tick, fp, emptyBins } = setup(t);
        const kind = unitAmmunitionResource(role, 1);
        const i = spawn(role);
        const home = [sim.homeX[i], sim.homeY[i], sim.orderMode[i]];
        emptyBins();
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
        for (let j = 0; town().storage[kind] < sim.maxAmmo[i] * 0.22 && j < 25; j++) tick();
        const stock = town().storage[kind];
        for (let s = 0; s < 220 && sim.ammo[i] < sim.maxAmmo[i]; s++) {
            const count = sim.ammo[i];
            advance();
            assert.ok(sim.ammo[i] - count <= 4);
        }
        assert.ok(sim.maxAmmo[i] > 0);
        assert.equal(sim.ammo[i], sim.maxAmmo[i]);
        assert.ok(Math.abs(stock - town().storage[kind] - 0.22 * sim.ammo[i]) < 1e-6);
        advance();
        assert.equal(phase(), undefined);
        assert.deepEqual([sim.homeX[i], sim.homeY[i], sim.orderMode[i]], home);
        delete snapshot.state.maps.supplyTrips;
        hydrateBattlefieldSnapshot(sim, snapshot);
        assert.equal(sim.supplyTrips.size, 0);
    });
}

test('nine empty units stay through multiple small deliveries without losing or duplicating stock', t => {
    const { sim, city, state, spawn, town, tick, emptyBins } = setup(t);
    const roles = [R.ARCHER, R.MG_TROOPER, R.ROCKET_TROOPER];
    const group = Array.from({ length: 9 }, (_, k) => {
        const angle = k * 2 * Math.PI / 9;
        return spawn(roles[k % 3], city.planeX + 0.012 * Math.cos(angle), city.planeY + 0.019 * Math.sin(angle));
    });
    emptyBins();
    const produced = Object.fromEntries(BINS.map(kind => [kind, 0]));
    for (let j = 1; j <= 4200; j++) {
        if (j % 80 === 0) {
            const amounts = tick().production;
            for (const kind of BINS) produced[kind] += amounts[kind] ?? 0;
        }
        sim._fixedStep(0.05, state);
        if (group.every(i => sim.ammo[i] === sim.maxAmmo[i])) break;
    }
    assert.deepEqual(group.map(i => sim.ammo[i]), group.map(i => sim.maxAmmo[i]));
    for (const kind of BINS) {
        const issued = group.reduce((n,i) => n + (unitAmmunitionResource(sim.role[i],sim.unitEra[i]) === kind ? sim.ammo[i] : 0), 0);
        assert.ok(Math.abs(produced[kind] - town().storage[kind] - issued * 0.22) < 1e-6, kind);
    }
});

test('modern militia and regular infantry use the same bullet stock without spending other families', t => {
    const { sim, state, spawn, town } = setup(t, 'modern');
    const militia = spawn(R.MILITIA), regular = spawn(R.RIFLEMAN);
    const stock = town().storage[SKU.BULLET_AMMUNITION];
    const otherBins = () => BINS.filter(kind => kind !== SKU.BULLET_AMMUNITION).map(kind => town().storage[kind]);
    const untouched = otherBins();
    for (let j = 0; j < 900; j++) {
        sim._fixedStep(0.05, state);
        if (sim.ammo[militia] === sim.maxAmmo[militia] && sim.ammo[regular] === sim.maxAmmo[regular]) break;
    }
    assert.equal(sim.ammo[militia], sim.maxAmmo[militia]);
    assert.equal(sim.ammo[regular], sim.maxAmmo[regular]);
    assert.deepEqual(otherBins(), untouched);
    const spent = stock - town().storage[SKU.BULLET_AMMUNITION];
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
    town().storage[SKU.ARROW_AMMUNITION] = 1.10;
    town().storage[SKU.JAVELIN_AMMUNITION] = 0;
    // A nearby javelin recipient cannot use the arrows even if the other unit is stale.
    city.ownerFactionId = 'faction_2';
    collect();
    assert.equal(town().storage[SKU.ARROW_AMMUNITION], 1.10);
    city.ownerFactionId = factionId;
    units[1].uid++;
    collect();
    assert.deepEqual([sim.ammo[far], sim.ammo[first], sim.ammo[second]], [0, 0, 0]);
    town().storage[SKU.JAVELIN_AMMUNITION] = 0.22 * 4;
    collect();
    assert.deepEqual([sim.ammo[far], sim.ammo[first], sim.ammo[second]], [0, 0, 4]);
    assert.equal(town().storage[SKU.ARROW_AMMUNITION], 1.10);
    units[1].uid--;
    collect();
    collect();
    assert.deepEqual([sim.ammo[far], sim.ammo[first], sim.ammo[second]], [0, 5, 4]);
    assert.ok(town().storage[SKU.ARROW_AMMUNITION] >= 0 && town().storage[SKU.ARROW_AMMUNITION] < 1e-6);
    assert.ok(town().storage[SKU.JAVELIN_AMMUNITION] < 1e-6);
});

test('an owned town issues only the selected family to each of seven co-located inventory holders', t => {
    const { sim, city, state, spawn, town, fp, emptyBins } = setup(t, 'modern');
    const bay = getSiteFootprintWorkPoint(fp, 0, 0.07);
    const examples = [[R.ARCHER, 0, SKU.ARROW_AMMUNITION], [R.ROCKET_TROOPER, 1, SKU.JAVELIN_AMMUNITION],
        [R.ARTILLERY, 1, SKU.STONE_AMMUNITION], [R.MILITIA, 2, SKU.PELLET_AMMUNITION],
        [R.RIFLEMAN, 3, SKU.BULLET_AMMUNITION], [R.TANK, 3, SKU.SHELL_AMMUNITION], [R.ROCKET_TROOPER, 3, SKU.MISSILE_AMMUNITION]];
    const recipients = examples.map(([role, age]) => spawn(role, ...bay, age));
    const units = recipients.map(index => ({index, uid:sim.unitUid[index]}));
    const collect = () => supplyUnitsAtHub(sim, state, {siteId:city.id, units});
    const parts = town().storage[SKU.MACHINE_PARTS];
    emptyBins();
    for (let i=0; i<examples.length; i++) {
        const [role, age, kind] = examples[i];
        assert.equal(sim.unitEra[recipients[i]],age);
        assert.ok(sim.maxAmmo[recipients[i]] > 2);
        const before = recipients.map(index => sim.ammo[index]);
        town().storage[kind] = 2 * unitAmmoCost(role);
        collect();
        assert.deepEqual(recipients.map(index => sim.ammo[index]),before.map((n,k) => n + (k===i ? 2 : 0)),kind);
        assert.equal(ammunitionTotal(town().storage),0,kind);
    }
    assert.equal(town().storage[SKU.MACHINE_PARTS],parts);
});
