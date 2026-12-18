import test from 'node:test';
import assert from 'node:assert/strict';
import { AIRCRAFT_MOTION_PROFILES as AIR } from '../../src/game/formations/physicalFormationProfiles.js';
import { summarizePhysicalStrategicUnit, toPixelModeledUnit } from '../../src/game/formations/pixelFormationRules.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { planeDistanceMetres } from '../../src/game/battlefield/navigation/planarCourse.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { attachEquipmentCrew, stepEquipmentCrews } from '../../src/game/battlefield/simulation/equipmentCrew.js';
import { getAirMissionPose, getStrategicRunwayRemaining } from '../../src/game/missions/airNaval/airMissionMotion.js';
import { buildFixedWingFlight, buildHelicopterFlight, minimumAirfieldRunwayMetres } from '../../src/game/missions/airNaval/formationFlightPlans.js';
import { FLIGHT_PHASES as PHASE, sampleFormationFlight } from '../../src/game/missions/airNaval/flightTimeline.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getAirfieldApronFootprint, getAirfieldRunwayFootprint, getSiteFootprint,
    segmentSiteFootprintHit, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { buildAirfieldParkingRoster, restoreAirfieldParking } from '../../src/game/missions/airNaval/airfieldParking.js';
import { findAirfieldApron, planWorldSiteRunways } from '../../src/game/sovereignty/sites/airfieldPlacement.js';
import { getSiteConstructionPlan } from '../../src/game/sovereignty/siteConstructionProfiles.js';
import { advanceTotalWarSandboxMissions, cancelMission, createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import { COMMAND_INTENT_TYPES, createEmptyTotalWarSandboxState, createWorldEntity, indexWorldEntities,
    MISSION_STATUSES, normalizeTotalWarSandboxState, VEHICLE_ENTITY_TYPES as TYPE } from '../../src/game/totalWarSandboxSchema.js';

const home = { id: 'home', planeX: 0.27, planeY: 0.52, polygon: [[0.12, 0.31], [0.43, 0.31], [0.43, 0.72], [0.12, 0.72]] };
const target = { id: 'target', planeX: 0.59, planeY: 0.55, polygon: [[0.44, 0.35], [0.74, 0.35], [0.74, 0.70], [0.44, 0.70]] };
const campaignMap = { regionsById: { home, target }, adjacencyById: {} };
const airfield = (length) => ({ id: 'airfield', kind: WORLD_SITE_KINDS.AIRBASE, status: 'operational', ownerFactionId: 'blue',
    regionId: 'home', planeX: 0.29, planeY: 0.45, runway: { x: 0.27, y: 0.52, yaw: 0, length: metresToWorld(length), width: metresToWorld(28) } });
const station = [target.planeX, target.planeY];
const pointOf = ({ planeX, planeY }) => [planeX, planeY];
const stage = (plan, phase) => plan.itinerary.find((entry) => entry.phase === phase);

function assertContinuous(plan) {
    for (const { startSec, phase } of plan.itinerary.slice(1)) {
        const before = sampleFormationFlight(plan, startSec - 0.0001);
        const after = sampleFormationFlight(plan, startSec + 0.0001);
        assert.ok(planeDistanceMetres(pointOf(before), pointOf(after)) < 0.015, phase);
        assert.ok(Math.abs(before.altitudeMetres - after.altitudeMetres) < 0.005, phase);
        assert.ok(Math.abs(Math.sin((before.yaw - after.yaw) / 2)) < 0.0001, phase);
        assert.ok(Math.abs(before.speedMetres - after.speedMetres) < 0.005, phase);
        assert.ok(Math.abs(before.pitch - after.pitch) < 0.005, phase);
    }
    const parked = sampleFormationFlight(plan, plan.totalSec);
    assert.deepEqual(pointOf(parked), pointOf(plan.stand));
    assert.equal(parked.yaw, plan.stand.yaw);
    assert.equal(parked.altitudeMetres, 0);
    assert.equal(parked.speedMetres, 0);
    assert.equal(parked.phase, PHASE.PARKED);
}

test('fixed-wing flight follows the runway, rotates, banks, flares and brakes according to each airframe', () => {
    assert.ok(buildFixedWingFlight(airfield(240), campaignMap, station, AIR[TYPE.FIGHTER_AIRCRAFT]));
    assert.equal(buildFixedWingFlight(airfield(240), campaignMap, station, AIR[TYPE.BOMBER_AIRCRAFT]), null);
    for (const type of [TYPE.FIGHTER_AIRCRAFT, TYPE.BOMBER_AIRCRAFT]) {
        const profile = AIR[type];
        const plan = buildFixedWingFlight(airfield(420), campaignMap, station, profile);
        assert.ok(plan, type);
        const roll = stage(plan, PHASE.TAKEOFF_ROLL);
        const rotation = sampleFormationFlight(plan, roll.durationSec * 0.98);
        assert.equal(rotation.altitudeMetres, 0);
        assert.equal(rotation.gear, 0);
        assert.ok(rotation.pitch < -0.06 && rotation.speedMetres > profile.stallSpeed);
        const overhead = sampleFormationFlight(plan, plan.onStationSec);
        assert.ok(planeDistanceMetres(pointOf(overhead), station) < 0.001);
        assert.equal(overhead.gear, 1);
        const landing = stage(plan, PHASE.ROLLOUT);
        assert.equal(sampleFormationFlight(plan, landing.startSec).speedMetres, profile.approachSpeed);
        assert.ok(sampleFormationFlight(plan, landing.startSec + landing.durationSec * 0.95).speedMetres < 2.1);
        const earlier = sampleFormationFlight(plan, plan.totalSec - 0.0001);
        assert.ok(planeDistanceMetres(pointOf(earlier), pointOf(plan.stand)) < 0.001);
        assert.ok(Math.abs(Math.sin((earlier.yaw - plan.stand.yaw) / 2)) < 1e-6);
        assertContinuous(plan);
        let banked = false;
        for (let i = 0.05; i < plan.totalSec; i += 0.095) {
            const pose = sampleFormationFlight(plan, i);
            assert.ok(Math.abs(pose.bank) <= profile.maxBank + 1e-6);
            assert.ok(pose.verticalSpeed <= profile.climbRate + 1e-6 && pose.verticalSpeed >= -profile.sinkRate - 1e-6);
            if (!pose.onGround) assert.ok(pose.speedMetres >= profile.stallSpeed);
            if (Math.abs(pose.bank) > 0.20) banked = true;
        }
        assert.ok(banked);
    }
});

test('helicopter spins up on the pad, climbs and lands vertically and turns while hovering at the station', () => {
    const plan = buildHelicopterFlight(campaignMap, { planeX: 0.31, planeY: 0.50, yaw: 0.13 }, station, AIR[TYPE.HELICOPTER]);
    assert.ok(plan);
    const mid = (phase) => {
        const { startSec, durationSec } = stage(plan, phase);
        return sampleFormationFlight(plan, startSec + durationSec * 0.5);
    };
    const spool = mid(PHASE.SPOOL), climb = mid(PHASE.VERTICAL_TAKEOFF);
    const hover = mid(PHASE.HOVER), landing = mid(PHASE.VERTICAL_LANDING), shutdown = mid(PHASE.SHUTDOWN);
    assert.ok(spool.rotorSpeed > 0 && spool.rotorSpeed < climb.rotorSpeed);
    assert.equal(spool.altitudeMetres, 0);
    assert.ok(climb.verticalSpeed > 0 && climb.speedMetres === 0);
    assert.deepEqual(pointOf(climb), pointOf(plan.stand));
    assert.deepEqual(pointOf(hover), station);
    assert.equal(hover.speedMetres, 0);
    assert.ok(landing.verticalSpeed < 0 && landing.speedMetres === 0);
    assert.deepEqual(pointOf(landing), pointOf(plan.stand));
    assert.ok(shutdown.rotorSpeed < landing.rotorSpeed && shutdown.altitudeMetres === 0);
    assertContinuous(plan);
});

test('a pilot detours around the airfield building before climbing into the cockpit', () => {
    const sim = new BattlefieldSimulation({ seed: 32 });
    const building = { ...airfield(240), planeX: 0.27, planeY: 0.52, modelYaw: 0 };
    const state = { campaignMap, worldSites: { byId: { airfield: building } }, factions: { blue: { id: 'blue', era: { index: 3 } } } };
    const footprint = getSiteFootprint(building, { campaignMap, eraIndex: 3 });
    const start = [0.247, 0.52];
    const cockpit = [0.293, 0.52];
    assert.ok(segmentSiteFootprintHit(footprint, ...start, ...cockpit) < 1);
    const index = sim.spawnUnit({ role: BATTLEFIELD_ROLES.RIFLEMAN, factionId: 'blue', eraIndex: 3,
        x: start[0], y: start[1], exactPosition: true, campaignMap });
    assert.ok(index >= 0);
    sim._rebuildSpatialHash();
    sim._syncSiteSpatialCache(state);
    const crew = attachEquipmentCrew(sim, 'fighter', { stations: ['pilot'], enclosed: true }, {
        factionIdx: sim.factionIdx[index], anchor: { x: cockpit[0], y: cockpit[1], yaw: 0 }, entry: cockpit, musterRadius: 200,
    });
    for (let i = 0; i < 600 && crew.members[0]?.phase !== 'seated'; i += 1) {
        sim.simTimeSec += 0.1;
        const from = [sim.x[index], sim.y[index]];
        stepEquipmentCrews(sim, state, 0.1);
        if (crew.members[0]?.phase === 'approach') {
            assert.equal(segmentSiteFootprintHit(footprint, ...from, sim.x[index], sim.y[index]), Infinity);
        }
    }
    assert.equal(crew.members[0]?.phase, 'seated');
});

function sortieFixture(type, length, count = 1) {
    const unitIds = Array.from({ length: count }, (_, i) => `air-${i}`);
    const units = unitIds.map((id) => toPixelModeledUnit(createWorldEntity({ id, type, territoryId: 'home', factionId: 'blue' })));
    const totalWarSandbox = createEmptyTotalWarSandboxState();
    totalWarSandbox.entities = indexWorldEntities(units);
    const state = { pixelSandboxEnabled: true, campaignMap, totalWarSandbox, worldSites: { byId: { airfield: airfield(length) } },
        territories: { home: { ...home, owner: 'blue', airbases: 1 }, target: { ...target, owner: 'red' } },
        factions: { blue: { id: 'blue', name: 'Blue', isHuman: true, money: 5000, actionPoints: 10 },
            red: { id: 'red', name: 'Red', money: 2000, actionPoints: 10 } } };
    const issue = (ids) => createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AIR_SORTIE, factionId: 'blue', sourceTerritories: ['home'], targetTerritory: 'target',
        airMission: 'air_superiority', durationMs: 1500, entityPolicy: { entityIds: ids },
    }, { nowMs: 1000 });
    return { state, unitIds, issue };
}

test('air orders enforce physical runway length, resolve once over the target and hold assignment until landing after reload', () => {
    const short = sortieFixture(TYPE.BOMBER_AIRCRAFT, 240);
    const beforeMoney = short.state.factions.blue.money;
    const denied = short.issue(short.unitIds);
    assert.equal(denied.ok, false);
    assert.match(denied.errors.join(' '), new RegExp(`${minimumAirfieldRunwayMetres(AIR[TYPE.BOMBER_AIRCRAFT])} 米`));
    assert.equal(short.state.factions.blue.money, beforeMoney);

    const { state, issue, unitIds: [unitId] } = sortieFixture(TYPE.FIGHTER_AIRCRAFT, 240);
    const order = issue([unitId]);
    assert.ok(order.ok, order.errors?.join(' '));
    const { id, metadata } = order.mission;
    const plan = metadata.airFlightPlansById[unitId];
    const contactMs = (plan.launchAfterSec + plan.onStationSec) * 1000;
    assert.ok(metadata.durationMs >= plan.totalSec * 1000);
    advanceTotalWarSandboxMissions(state, 0, { nowMs: 2000 });
    assert.ok(getStrategicRunwayRemaining(state, 'airfield') > 0);
    advanceTotalWarSandboxMissions(state, contactMs - 20, { nowMs: 1980 + contactMs });
    assert.equal(state.totalWarSandbox.combatEvents.recent.length, 0);
    state.totalWarSandbox = normalizeTotalWarSandboxState(JSON.parse(JSON.stringify(state.totalWarSandbox)));
    advanceTotalWarSandboxMissions(state, 40, { nowMs: 2020 + contactMs });
    const active = state.totalWarSandbox.missions.byId[id];
    const unit = state.totalWarSandbox.entities.byId[unitId];
    assert.equal(active.status, MISSION_STATUSES.RUNNING);
    assert.equal(unit.missionId, id);
    assert.equal(active.metadata.battleReport.completedAtMs, null);
    assert.equal(state.totalWarSandbox.combatEvents.recent.length, 1);
    const telemetry = summarizePhysicalStrategicUnit(unit, active);
    assert.equal(telemetry.flightPhase, PHASE.INBOUND);
    assert.equal(telemetry.speedMetresPerSec, plan.profile.cruise);
    advanceTotalWarSandboxMissions(state, metadata.durationMs, { nowMs: 2020 + contactMs + metadata.durationMs });
    const completed = state.totalWarSandbox.missions.byId[id];
    assert.equal(completed.status, MISSION_STATUSES.COMPLETED);
    assert.equal(state.totalWarSandbox.combatEvents.recent.length, 1);
    assert.deepEqual(state.totalWarSandbox.entities.byId[unitId].spatial, { ...plan.stand, airfieldId: 'airfield' });
    assert.equal(state.totalWarSandbox.entities.byId[unitId].missionId, null);
});

test('sorties sharing a runway queue their departures and a recall keeps the next aircraft grounded', () => {
    const { state, issue, unitIds } = sortieFixture(TYPE.FIGHTER_AIRCRAFT, 420, 2);
    state.worldSites.byId.airfield.runway.apron = { bays: 2, side: 1, size: 'light' };
    restoreAirfieldParking(state);
    assert.deepEqual(unitIds.map((unitId) => state.totalWarSandbox.entities.byId[unitId].spatial.airfieldParkingBay), [1, 2]);
    const order = issue(unitIds);
    assert.ok(order.ok, order.errors?.join(' '));
    const { id, metadata } = order.mission;
    const [first, second] = unitIds.map((unitId) => metadata.airFlightPlansById[unitId]);
    assert.ok(second.launchAfterSec > stage(first, PHASE.OUTBOUND).startSec);
    advanceTotalWarSandboxMissions(state, 0, { nowMs: 2000 });
    advanceTotalWarSandboxMissions(state, 1500, { nowMs: 3500 });
    const unit = state.totalWarSandbox.entities.byId[unitIds[0]];
    const before = getAirMissionPose(unit, state.totalWarSandbox.missions.byId[id]);
    assert.equal(before.phase, PHASE.TAXI_OUT);
    assert.equal(getAirMissionPose({ id: unitIds[1] }, state.totalWarSandbox.missions.byId[id]).phase, PHASE.WAITING_FOR_CLEARANCE);
    const recall = cancelMission(state, id);
    assert.ok(recall.ok && recall.mission.metadata.airRecall);
    const after = getAirMissionPose(unit, recall.mission);
    assert.equal(after.phase, before.phase);
    assert.ok(planeDistanceMetres(pointOf(before), pointOf(after)) < 0.001);
    assert.ok(Math.abs(after.yaw - before.yaw) < 1e-6 && Math.abs(after.speedMetres - before.speedMetres) < 0.001);
    const returning = recall.mission.metadata.airFlightPlansById[unit.id];
    assert.ok(returning.groundRecall);
    assert.ok(returning.itinerary.every(({ onGround }) => onGround));
    assertContinuous(returning);
    assert.equal(getAirMissionPose({ id: unitIds[1] }, recall.mission, 0.85).phase, PHASE.PARKED);
    advanceTotalWarSandboxMissions(state, metadata.durationMs, { nowMs: 3500 + metadata.durationMs });
    assert.equal(state.totalWarSandbox.missions.byId[id].status, MISSION_STATUSES.CANCELLED);
    assert.equal(state.totalWarSandbox.combatEvents.recent.length, 0);
    assert.equal(state.totalWarSandbox.entities.byId[unit.id].spatial.planeX, first.stand.planeX);
    assert.equal(state.totalWarSandbox.entities.byId[unit.id].spatial.airfieldParkingBay, 1);
});

test('airfield grading and finite parking capacity keep two heavy airframes on distinct connected pavements', () => {
    const { state, issue, unitIds } = sortieFixture(TYPE.BOMBER_AIRCRAFT, 420, 3);
    const site = state.worldSites.byId.airfield;
    const proposed = findAirfieldApron(site, campaignMap, state.worldSites.byId, state.factions);
    assert.equal(proposed?.size, 'heavy');
    const oldRunway = site.runway;
    planWorldSiteRunways(state.worldSites, campaignMap, state.factions, { withAprons: true });
    assert.deepEqual({ ...site.runway, apron: undefined }, { ...oldRunway, apron: undefined });
    site.runway.apron.bays = 2;
    const stripOnly = getSiteConstructionPlan(site.kind, 3, { runway: oldRunway });
    const pavedApron = getSiteConstructionPlan(site.kind, 3, { runway: site.runway });
    assert.ok(pavedApron.constructionLaborSeconds > stripOnly.constructionLaborSeconds);
    assert.ok(pavedApron.materialsRequired > stripOnly.materialsRequired);
    restoreAirfieldParking(state);
    const sandbox = state.totalWarSandbox;
    const roster = buildAirfieldParkingRoster(campaignMap, state.worldSites, sandbox);
    const [first, second, overflow] = unitIds.map((id) => roster.get(id));
    assert.ok(planeDistanceMetres(pointOf(first.stand), pointOf(second.stand)) >= 65 - 0.001);
    assert.equal(overflow.canDepart, false);
    assert.match(issue([unitIds[2]]).errors[0], /机位/);
    const order = issue(unitIds.slice(0, 2));
    assert.ok(order.ok, order.errors?.join(' '));
    const runway = getAirfieldRunwayFootprint(site), apron = getAirfieldApronFootprint(site);
    for (const plan of Object.values(order.mission.metadata.airFlightPlansById)) {
        assertContinuous(plan);
        assert.equal(stage(plan, PHASE.TAXI_OUT).startSec, 0);
        const hold = stage(plan, PHASE.HOLD_SHORT);
        assert.equal(sampleFormationFlight(plan, hold.startSec + 0.5).speedMetres, 0);
        for (const phase of [PHASE.TAXI_OUT, PHASE.LINE_UP, PHASE.TAXI_IN]) {
            const { startSec, durationSec } = stage(plan, phase);
            for (let i = 0; i < 180; i += 1) {
                const pose = sampleFormationFlight(plan, startSec + (i + 0.25) / 180 * durationSec);
                assert.equal(pose.altitudeMetres, 0);
                assert.ok(pose.speedMetres <= plan.profile.taxi.cruise + 0.0001);
                assert.ok(Math.min(siteFootprintDistance(runway, ...pointOf(pose)), siteFootprintDistance(apron, ...pointOf(pose))) < 1e-7, phase);
                const neighbour = plan.stand.parkingBay === 1 ? second.stand : first.stand;
                const reserved = Math.hypot(plan.profile.dimensions[0], plan.profile.dimensions[2]);
                assert.ok(planeDistanceMetres(pointOf(pose), pointOf(neighbour)) >= reserved, phase);
            }
        }
    }
    const snapshot = normalizeTotalWarSandboxState(JSON.parse(JSON.stringify(sandbox)));
    state.totalWarSandbox = snapshot;
    restoreAirfieldParking(state);
    const resumed = state.totalWarSandbox.missions.byId[order.mission.id];
    assert.deepEqual(resumed.metadata.airFlightPlansById, order.mission.metadata.airFlightPlansById);
    const prepare = resumed.metadata.prepareUntilMs;
    advanceTotalWarSandboxMissions(state, 0, { nowMs: prepare });
    const arrivalMs = resumed.metadata.durationMs;
    advanceTotalWarSandboxMissions(state, arrivalMs, { nowMs: prepare + arrivalMs });
    assert.equal(state.totalWarSandbox.missions.byId[resumed.id].status, MISSION_STATUSES.COMPLETED);
    assert.deepEqual(unitIds.slice(0, 2).map((id) => state.totalWarSandbox.entities.byId[id].spatial.airfieldParkingBay), [1, 2]);
});
