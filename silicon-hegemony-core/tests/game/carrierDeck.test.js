import test from 'node:test';
import assert from 'node:assert/strict';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { planeDistanceMetres } from '../../src/game/battlefield/navigation/planarCourse.js';
import { toPixelModeledUnit } from '../../src/game/formations/pixelFormationRules.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getStrategicRunwayRemaining } from '../../src/game/missions/airNaval/airMissionMotion.js';
import { buildAirfieldParkingRoster, restoreAirfieldParking } from '../../src/game/missions/airNaval/airfieldParking.js';
import { CARRIER_DECK, deckReservations, resolveCarrierDeck, deckStand } from '../../src/game/missions/airNaval/carrierDeck.js';
import { planPhysicalNavalMission } from '../../src/game/missions/airNaval/navalMissionMotion.js';
import { FLIGHT_PHASES as P, sampleFormationFlight } from '../../src/game/missions/airNaval/flightTimeline.js';
import { advanceTotalWarSandboxMissions, cancelMission, createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import { COMMAND_INTENT_TYPES, createEmptyTotalWarSandboxState, createWorldEntity, indexWorldEntities,
    normalizeTotalWarSandboxState, VEHICLE_ENTITY_TYPES as TYPE } from '../../src/game/totalWarSandboxSchema.js';

const point = (p) => [p.planeX, p.planeY];
const phase = (plan, name) => plan.itinerary.find((stage) => stage.phase === name);
const at = (plan, name, fraction) => {
    const stage = phase(plan, name);
    return sampleFormationFlight(plan, stage.startSec + fraction * stage.durationSec);
};

function fixture(count = 1) {
    const home = { id: 'home', planeX: 0.28, planeY: 0.48, polygon: [[0.12, 0.29], [0.4, 0.29], [0.4, 0.68], [0.12, 0.68]] };
    const port = { id: 'port', planeX: 0.48, planeY: 0.36, polygon: [[0.41, 0.26], [0.56, 0.26], [0.56, 0.4], [0.41, 0.4]] };
    const target = { id: 'target', planeX: 0.73, planeY: 0.49, polygon: [[0.67, 0.39], [0.78, 0.39], [0.78, 0.6], [0.67, 0.6]] };
    const campaignMap = { regionsById: { home, port, target }, adjacencyById: {} };
    const airfield = { id: 'field', kind: WORLD_SITE_KINDS.AIRBASE, regionId: 'home', ownerFactionId: 'blue',
        status: 'operational', planeX: 0.27, planeY: 0.41, runway: { x: 0.28, y: 0.48, yaw: 0, length: metresToWorld(340),
            width: metresToWorld(27), apron: { size: 'light', bays: 6, side: 1 } } };
    const physical = (id, type, territoryId) => toPixelModeledUnit(createWorldEntity({ id, type, factionId: 'blue', territoryId }));
    const ship = physical('carrier', TYPE.CARRIER, 'port');
    ship.spatial = { planeX: 0.5, planeY: 0.56, yaw: 0.63 };
    const jets = Array.from({ length: count }, (_, i) => physical('jet' + i, TYPE.CARRIER_FIGHTER, 'home'));
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.entities = indexWorldEntities([ship, ...jets, physical('regular', TYPE.FIGHTER_AIRCRAFT, 'home')]);
    const state = { pixelSandboxEnabled: true, campaignMap, totalWarSandbox: sandbox, worldSites: { byId: { field: airfield } },
        territories: { home: { ...home, owner: 'blue', airbases: 1 }, port: { ...port, owner: 'blue', naval_bases: 1 },
            target: { ...target, owner: 'red' } }, factions: { blue: { id: 'blue', isHuman: true, money: 20000, actionPoints: 45 },
                red: { id: 'red', name: 'Red', money: 2000, actionPoints: 10 } } };
    restoreAirfieldParking(state);
    return state;
}

function order(state, stationId, ids = ['jet0']) {
    return createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AIR_SORTIE, factionId: 'blue', sourceTerritories: [stationId === 'carrier' ? 'home' : 'port'],
        targetTerritory: stationId === 'carrier' ? 'port' : stationId === 'field' ? 'home' : 'target',
        airMission: stationId ? 'transfer' : 'air_superiority', airStationId: stationId,
        durationMs: 1500, entityPolicy: { count: ids.length, entityIds: ids },
    }, { nowMs: state.simulationTimeMs ?? 1000 });
}

function start(state, result) {
    assert.ok(result.ok, result.errors?.join(' '));
    state.simulationTimeMs = result.mission.metadata.prepareUntilMs;
    advanceTotalWarSandboxMissions(state, 0, { nowMs: state.simulationTimeMs });
    return result.mission.metadata.airFlightPlansById.jet0;
}

function advance(state, order, seconds = order.mission.metadata.durationMs / 1000 + 1) {
    state.simulationTimeMs += seconds * 1000;
    advanceTotalWarSandboxMissions(state, seconds * 1000, { nowMs: state.simulationTimeMs });
    return state.totalWarSandbox.missions.byId[order.mission.id];
}

function continuous(plan) {
    for (const { startSec, phase: name } of plan.itinerary.slice(1)) {
        const before = sampleFormationFlight(plan, startSec - 0.0001);
        const after = sampleFormationFlight(plan, startSec + 0.0001);
        assert.ok(planeDistanceMetres(point(before), point(after)) < 0.015, name);
        for (const key of ['altitudeMetres', 'speedMetres', 'pitch', 'hook', 'wingFold', 'gear']) {
            assert.ok(Math.abs(before[key] - after[key]) < 0.005, name + ' ' + key);
        }
        assert.ok(Math.abs(Math.sin((before.yaw - after.yaw) / 2)) < 0.0001, name + ' heading');
    }
    const end = sampleFormationFlight(plan, plan.totalSec - 0.00001);
    assert.ok(planeDistanceMetres(point(end), point(plan.endStand ?? plan.stand)) < 0.005);
}

test('airfield to carrier, actual deck sortie and shore return preserve one airframe and award control only at the objective', () => {
    const state = fixture();
    const inbound = order(state, 'carrier');
    const embark = start(state, inbound);
    continuous(embark);
    assert.equal(embark.endStand.deckBay, 1);
    assert.ok(at(embark, P.FINAL, 0.95).hook > 0.99);
    assert.ok(at(embark, P.ROLLOUT, 0.98).hook < 0.1);
    assert.ok(Math.abs(at(embark, P.FOLD, 0.5).wingFold - 0.5) < 1e-5);
    assert.equal(at(embark, P.TAXI_IN, 0.8).wingFold, 1);
    assert.match(planPhysicalNavalMission(state, ['carrier'], 'target').error, /甲板/);
    advance(state, inbound, phase(embark, P.FINAL).startSec + 0.1);
    assert.equal(getStrategicRunwayRemaining(state, 'field'), 0);
    assert.ok(getStrategicRunwayRemaining(state, 'carrier') > 0);
    assert.equal(cancelMission(state, inbound.mission.id).ok, false);
    const landed = advance(state, inbound);
    assert.equal(landed.status, 'completed');
    assert.ok(!landed.metadata.battleReport && !state.totalWarSandbox.theaterControl?.airByTerritoryId?.port);
    state.totalWarSandbox = normalizeTotalWarSandboxState(JSON.parse(JSON.stringify(state.totalWarSandbox)));
    restoreAirfieldParking(state);
    const jet = state.totalWarSandbox.entities.byId.jet0;
    assert.equal(jet.spatial.carrierId, 'carrier');
    assert.equal(jet.spatial.airfieldId, undefined);
    assert.equal(jet.territoryId, 'port');
    assert.equal(jet.metadata.representedCount, 1);
    const sortie = order(state, null);
    const plan = start(state, sortie);
    continuous(plan);
    assert.equal(at(plan, P.LINE_UP, 0.8).wingFold, 1);
    assert.equal(at(plan, P.TAKEOFF_ROLL, 0.1).wingFold, 0);
    assert.equal(at(plan, P.OUTBOUND, 0.6).gear, 1);
    advance(state, sortie, plan.onStationSec - 0.01);
    assert.ok(!state.totalWarSandbox.theaterControl?.airByTerritoryId?.target);
    advance(state, sortie, 0.02);
    assert.equal(state.totalWarSandbox.theaterControl.airByTerritoryId.target.mission, 'air_superiority');
    assert.equal(advance(state, sortie).status, 'completed');
    assert.equal(state.totalWarSandbox.entities.byId.jet0.spatial.deckBay, 1);
    const outbound = order(state, 'field');
    const returning = start(state, outbound);
    continuous(returning);
    assert.equal(at(returning, P.FINAL, 0.9).hook, 0);
    assert.equal(advance(state, outbound).status, 'completed');
    const back = state.totalWarSandbox.entities.byId.jet0;
    assert.equal(back.spatial.carrierId, undefined);
    assert.equal(back.spatial.airfieldId, 'field');
    assert.equal(back.territoryId, 'home');
    assert.equal(deckReservations(state.totalWarSandbox, 'carrier').bays.size, 0);
});

test('four deck spots reserve against concurrent transfers, with reversible taxi and no crew or type bypass', () => {
    const state = fixture(5);
    assert.equal(order(state, 'carrier', ['regular']).ok, false);
    state.battlefieldSummary = { strategicCrews: { carrier: { aboard: 9, required: 10 } } };
    assert.equal(order(state, 'carrier').ok, false);
    state.battlefieldSummary.strategicCrews = { jet0: { aboard: 0, required: 1 } };
    assert.equal(order(state, 'carrier').ok, false);
    state.battlefieldSummary.strategicCrews = {};
    const inbound = order(state, 'carrier', ['jet0', 'jet1', 'jet2', 'jet3']);
    const plan = start(state, inbound);
    const slots = Object.values(inbound.mission.metadata.airFlightPlansById);
    assert.deepEqual(slots.map((entry) => entry.endStand.deckBay), [1, 2, 3, 4]);
    assert.equal(deckReservations(state.totalWarSandbox, 'carrier').bays.size, CARRIER_DECK.stands.length);
    for (const entry of slots) continuous(entry);
    for (let i = 1; i < slots.length; i++) {
        assert.ok(slots[i].launchAfterSec + phase(slots[i], P.FINAL).startSec > slots[i-1].launchAfterSec + slots[i-1].totalSec);
    }
    const before = state.factions.blue.money;
    assert.match(order(state, 'carrier', ['jet4']).errors.join(' '), /已满/);
    assert.equal(before, state.factions.blue.money);
    advance(state, inbound, phase(plan, P.TAXI_OUT).durationSec / 2);
    assert.ok(cancelMission(state, inbound.mission.id).ok);
    assert.equal(advance(state, inbound).status, 'cancelled');
    assert.equal(deckReservations(state.totalWarSandbox, 'carrier').bays.size, 0);
    const aircraft = state.totalWarSandbox.entities.byId.jet0;
    assert.equal(aircraft.spatial.airfieldId, 'field');
    const deck = resolveCarrierDeck(state.campaignMap, state.totalWarSandbox, 'carrier', 'blue');
    assert.ok(deck && !deckStand(deck, 5));
    const roster = buildAirfieldParkingRoster(state.campaignMap, state.worldSites, state.totalWarSandbox);
    assert.equal(roster.get('jet0').site.id, 'field');
});

function sink(state) {
    const ship = state.totalWarSandbox.entities.byId.carrier;
    ship.hp = 0;
    ship.state = 'dead';
}

test('losing a ship cancels queued transfers and removes aircraft still on its deck', () => {
    const state = fixture(2);
    const inbound = order(state, 'carrier');
    start(state, inbound);
    advance(state, inbound);
    const second = order(state, 'carrier', ['jet1']);
    start(state, second);
    sink(state);
    assert.equal(advance(state, second).status, 'failed');
    const { jet0, jet1 } = state.totalWarSandbox.entities.byId;
    assert.equal(jet0.hp, 0);
    assert.equal(jet0.state, 'dead');
    assert.equal(jet1.spatial.airfieldId, 'field');
    assert.equal(jet1.missionId, null);
    assert.equal(jet1.hp, jet1.maxHp);
});

test('a fighter already in flight diverts continuously when the deck is lost and retains its reserved landing across reload', () => {
    const state = fixture();
    const inbound = order(state, 'carrier');
    start(state, inbound);
    advance(state, inbound);
    const sortie = order(state, null);
    const plan = start(state, sortie);
    const cursor = phase(plan, P.OUTBOUND).startSec + 5.73;
    advance(state, sortie, cursor);
    const original = sampleFormationFlight(plan, cursor);
    sink(state);
    const recovered = advance(state, sortie, 0);
    const diverted = recovered.metadata.airFlightPlansById.jet0;
    assert.ok(diverted.diverted);
    const next = sampleFormationFlight(diverted, 0.000001);
    assert.ok(planeDistanceMetres(point(original), point(next)) < 0.001);
    for (const key of ['yaw', 'speedMetres', 'altitudeMetres', 'pitch', 'bank']) {
        assertCloseAngleOrValue(original[key], next[key], key);
    }
    state.totalWarSandbox = normalizeTotalWarSandboxState(JSON.parse(JSON.stringify(state.totalWarSandbox)));
    const end = advance(state, sortie, recovered.metadata.durationMs / 1000 + 1);
    assert.equal(end.status, 'failed');
    assert.ok(!state.totalWarSandbox.theaterControl?.airByTerritoryId?.target);
    const aircraft = state.totalWarSandbox.entities.byId.jet0;
    assert.ok(aircraft.hp > 0);
    assert.equal(aircraft.spatial.airfieldId, 'field');
    assert.equal(aircraft.territoryId, 'home');
    assert.equal(aircraft.missionId, null);
});

function assertCloseAngleOrValue(first, second, key) {
    const delta = key === 'yaw' ? Math.sin((first - second) / 2) : first - second;
    assert.ok(Math.abs(delta) < 0.002, key + ' ' + first + ', ' + second);
}

test('an aircraft cannot silently reappear on a captured airfield or a sunk carrier', () => {
    const state = fixture();
    const inbound = order(state, 'carrier');
    const plan = start(state, inbound);
    advance(state, inbound, phase(plan, P.OUTBOUND).startSec + 6);
    state.worldSites.byId.field.ownerFactionId = 'red';
    sink(state);
    assert.equal(advance(state, inbound, 1).status, 'failed');
    const unit = state.totalWarSandbox.entities.byId.jet0;
    assert.equal(unit.hp, 0);
    assert.equal(unit.missionId, null);
    assert.match(unit.metadata.lossReason, /备用机位/);
});
