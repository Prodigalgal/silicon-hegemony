import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { getFactionVehicleAvailability, queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { stepOutboundConvoy } from '../../src/game/battlefield/logistics/convoyTransit.js';
import { stepWaitingAndReturningConvoys } from '../../src/game/battlefield/logistics/convoyReturns.js';
import { flushPendingSocietyMutations } from '../../src/game/battlefield/society/societyMutations.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { getSiteFootprint, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { getRoadConvoyClearance } from '../../src/game/battlefield/battlefieldVehicleBounds.js';

import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES as SKU } from '../../src/game/economyResourceCatalog.js';
import { ammunitionTotal, setFieldPayload } from '../../src/game/battlefield/logistics/fieldAmmunition.js';

const fid = 'faction_1';
const dt = 0.05;

function stop(t, ammoResource = null) {
    const state = buildProceduralCampaignGameState([{ name: 'A', isHuman: false }, { name: 'B', isHuman: true }], {
        mapSeed: 'VALLEY-207', startingEra: 'modern', pixelSandbox: true, frontierFounding: true,
    });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sim = new BattlefieldSimulation({ capacity: 32, seed: 123 });
    sim.seeded = true;
    sim._lastSocietyConvertSec = 600;
    const own = Object.values(state.worldSites.byId).filter(s => s.ownerFactionId === fid);
    const city = own.find(s => s.kind === 'city');
    const pool = own.find(s => s.kind === 'motor_pool');
    const storage = () => getSettlementCargoEndpoint(state, city.regionId).settlement.storage;
    const stock = () => ammunitionTotal(storage());
    const beforeBins = Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(kind => [kind, storage()[kind]]));
    const before = stock();
    const spawn = (role, x, y) => sim.spawnUnit({ factionId: fid, role, x, y, state, exactPosition: true, campaignMap: state.campaignMap });
    spawn(ROLE.CIVILIAN, pool.planeX + 0.005, pool.planeY);
    spawn(ROLE.WORKER, city.planeX + 0.008, city.planeY);
    assert.ok(queueTransportVehicleBuild(sim, state, fid, 'road', { immediate: true, chargeCost: false }).ok);
    const target = findNonOverlappingSiteSpot(state, { factionId: fid, kind: 'barracks',
        desiredX: city.planeX - 0.043, desiredY: city.planeY + 0.011, maxRingWorld: 10.5, existingSites: own });
    assert.ok(target);
    const result = constructWorldSiteAtPoint(state, { factionId: fid, kind: 'barracks', planeX: target[0], planeY: target[1] });
    assert.ok(result.ok, result.error);
    const { site } = result;
    const { convoy: c } = sim.dispatchSupplyConvoy(state, fid, { mode: 'road', purpose: 'supply',
        ammoResource, targetX: site.planeX, targetY: site.planeY });
    const available = () => getFactionVehicleAvailability(sim, fid, 'road').available;
    assert.equal(available(), 0);
    assert.equal(before - stock(), c.fieldCargo.amount);
    for (let s = 0; !c.pickupOpen && s < 120 / dt; s++) sim._fixedStep(dt, state);
    assert.equal(c.status, 'unloading');
    assert.equal(c.pickupOpen, true);
    const fp = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: 3 });
    assert.ok(siteFootprintDistance(fp, c.x, c.y) >= getRoadConvoyClearance(c));
    return { sim, state, spawn, c, stock, before, beforeBins, storage, available, pool };
}

test('road supply stops at the curb, waits for visits, never fills units remotely and physically returns empty', t => {
    const { sim, state, c, spawn, stock, before, available } = stop(t);
    const [x, y, payload] = [c.x, c.y, c.ammoPayload];
    const u = spawn(ROLE.RIFLEMAN, x + 0.015, y);
    sim.ammo[u] = 0;
    sim._rebuildSpatialHash();
    for (let visit = 0; visit < 3; visit++) {
        sim.simTimeSec += 70;
        if (visit === 0) c.lastApproachAtSec = sim.simTimeSec;
        if (visit === 1) c.lastPickupAtSec = sim.simTimeSec;
        stepOutboundConvoy(c, sim, state, dt, 0, false);
        assert.equal(c.pickupOpen, true);
        assert.deepEqual([c.x, c.y, c.ammoPayload, sim.ammo[u]], [x, y, payload, 0]);
    }
    setFieldPayload(c, {});
    sim._fixedStep(dt, state);
    assert.equal(c.status, 'returning');
    assert.equal(c.pickupOpen, false);
    assert.equal(available(), 0);
    for (let s = 0; sim.convoys.includes(c) && s < 100 / dt; s++) sim._fixedStep(dt, state);
    assert.ok(!sim.convoys.includes(c));
    assert.ok(Math.hypot(x - c.x, y - c.y) > 0.01);
    assert.equal(available(), 1);
    assert.equal(stock(), before - c.fieldCargo.amount);
});

test('a timed-out stop retains its cargo through garage loss and settles exactly once after parking', t => {
    const { sim, state, c, spawn, stock, before, beforeBins, storage, available, pool } = stop(t, SKU.BULLET_AMMUNITION);
    const parkedAt = [c.x, c.y];
    assert.deepEqual(Object.keys(c.fieldCargo.cargo), [SKU.BULLET_AMMUNITION]);
    const u = spawn(ROLE.RIFLEMAN, c.x + 0.01, c.y + 0.008);
    const initialPayload = c.ammoPayload;
    sim.ammo[u] = 0;
    let approached = false;
    for (let s = 0; s < 60 / dt && sim.ammo[u] < sim.maxAmmo[u]; s++) {
        sim._fixedStep(dt, state);
        if (sim.supplyTrips.get(u)?.convoyId === c.id && !sim.ammo[u]) approached = true;
        assert.equal(c.ammoPayload + sim.ammo[u], initialPayload);
        assert.deepEqual([c.x, c.y], parkedAt);
    }
    assert.ok(approached);
    assert.equal(sim.ammo[u], sim.maxAmmo[u]);
    assert.ok(c.lastPickupAtSec > c.pickupOpenedAtSec);
    sim.simTimeSec += 91;
    pool.status = 'ruined';
    sim._fixedStep(dt, state);
    assert.equal(c.pickupOpen, false);
    assert.equal(c.status, 'returning');
    assert.ok(sim.convoys.includes(c));
    assert.equal(stock(), before - c.fieldCargo.amount);
    pool.status = 'operational';
    for (let s = 0; !c.returnCargoPending && s < 100 / dt; s++) {
        sim.simTimeSec += dt;
        c.gateProgress = 0;
        stepWaitingAndReturningConvoys(c, dt, sim, sim.convoys.indexOf(c), state, true);
    }
    assert.ok(c.returnCargoPending);
    assert.ok(Math.hypot(parkedAt[0] - c.x, parkedAt[1] - c.y) > 0.01);
    assert.equal(stock(), before - c.fieldCargo.amount);
    sim.pendingSocietyMutations.push({ type: 'return_field_cargo', convoyId: c.id });
    flushPendingSocietyMutations(sim, state);
    assert.equal(stock(), before - sim.maxAmmo[u] / 8);
    for (const kind of AMMUNITION_RESOURCE_TYPES) {
        assert.equal(storage()[kind], beforeBins[kind] - (kind === SKU.BULLET_AMMUNITION ? sim.maxAmmo[u] / 8 : 0));
    }
    assert.equal(available(), 1);
});
