import test from 'node:test';
import assert from 'node:assert/strict';
import { findContinuousSeaPath } from '../../src/game/battlefield/navigation/continuousAStar.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { SHIP_MOTION_PROFILES } from '../../src/game/formations/physicalFormationProfiles.js';
import { summarizeTerritoryPhysicalUnits, toPixelModeledUnit } from '../../src/game/formations/pixelFormationRules.js';
import { buildNavalVoyage, navalHullFits, sampleNavalVoyage } from '../../src/game/missions/airNaval/navalVoyage.js';
import { getNavalMissionPose } from '../../src/game/missions/airNaval/navalMissionMotion.js';
import { advanceTotalWarSandboxMissions, cancelMission, createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import { COMMAND_INTENT_TYPES, createEmptyTotalWarSandboxState, createWorldEntity, indexWorldEntities,
    normalizeTotalWarSandboxState, MISSION_STATUSES, VEHICLE_ENTITY_TYPES } from '../../src/game/totalWarSandboxSchema.js';

function region(id, x0, y0, x1, y1) {
    return { id, planeX: (x0 + x1) / 2, planeY: (y0 + y1) / 2, isCoast: true,
        polygon: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] };
}

test('all six hulls conduct a radius-limited round trip around land with a continuous heading and hull clearance', () => {
    const map = { regionsById: { home: region('home', 0.08, 0.42, 0.22, 0.58),
        island: region('island', 0.43, 0.26, 0.57, 0.74), target: region('target', 0.80, 0.42, 0.94, 0.58) } };
    const raster = getBaseMapRaster(map);
    const durations = new Set();
    for (const [type, profile] of Object.entries(SHIP_MOTION_PROFILES)) {
        const course = buildNavalVoyage(map, [0.28, 0.5], [0.87, 0.50], profile);
        assert.ok(course, `${type} needs a navigable route including the turn back`);
        durations.add(Math.round(course.totalSec));
        const start = sampleNavalVoyage(course, 0, profile);
        const end = sampleNavalVoyage(course, 1, profile);
        assert.ok(Math.hypot(start.planeX - end.planeX, start.planeY - end.planeY) < 1e-8);
        assert.ok(Math.abs(Math.cos(end.yaw - start.yaw) + 1) < 1e-6);
        assert.equal(start.speedMetres, 0);
        assert.equal(end.speedMetres, 0);
        const steps = Math.ceil(course.totalSec * 1.5);
        let previous = start;
        for (let i = 1; i <= steps; i += 1) {
            const pose = sampleNavalVoyage(course, i / steps, profile);
            assert.ok(navalHullFits(raster, pose, profile), `${type} hull touches shore at ${i}/${steps}`);
            assert.ok(pose.speedMetres <= profile.cruise + 1e-6);
            assert.ok(Math.abs(pose.turnRate) <= pose.speedMetres / profile.turnRadius + 1e-6);
            const allowedRotation = profile.turningSpeed / profile.turnRadius * (course.totalSec / steps);
            const rotation = Math.atan2(Math.sin(pose.yaw - previous.yaw), Math.cos(pose.yaw - previous.yaw));
            assert.ok(Math.abs(rotation) <= allowedRotation + 1e-6, `${type} cannot snap its heading between samples`);
            previous = pose;
        }
        const station = sampleNavalVoyage(course, course.onStationSec / course.totalSec, profile);
        assert.ok(station.planeX > 0.76);
        assert.equal(station.depthMetres, profile.diveDepth);
        assert.equal(end.depthMetres, 0);
    }
    assert.equal(durations.size, 6);
});

test('clearance-aware routing rejects a carrier-width path through a narrow channel', () => {
    const map = { regionsById: { top: region('top', 0.35, 0, 0.66, 0.49),
        bottom: region('bottom', 0.35, 0.51, 0.66, 1) } };
    assert.equal(findContinuousSeaPath(map, 0.25, 0.50, 0.75, 0.50, { clearanceMetres: 4 }).ok, true);
    assert.equal(findContinuousSeaPath(map, 0.25, 0.50, 0.75, 0.50, { clearanceMetres: 32 }).ok, false);
});

function startSortie() {
    const campaignMap = { regionsById: { home: region('home', 0.18, 0.47, 0.26, 0.58),
        island: region('island', 0.39, 0.34, 0.52, 0.66), target: region('target', 0.58, 0.47, 0.69, 0.58) }, adjacencyById: {} };
    const totalWarSandbox = createEmptyTotalWarSandboxState();
    const ship = toPixelModeledUnit(createWorldEntity({
        id: 'ship', type: VEHICLE_ENTITY_TYPES.DESTROYER, territoryId: 'home', factionId: 'blue',
    }));
    ship.spatial = { planeX: 0.28, planeY: 0.51 };
    totalWarSandbox.entities = indexWorldEntities([ship]);
    const state = {
        campaignMap, totalWarSandbox, pixelSandboxEnabled: true,
        territories: { home: { id: 'home', owner: 'blue', isCoast: true, naval_bases: 1 },
            target: { id: 'target', owner: 'red', isCoast: true, fort_level: 1 } },
        factions: { blue: { id: 'blue', name: '蓝', isHuman: true, money: 10000, actionPoints: 10 },
            red: { id: 'red', name: '红', money: 10000, actionPoints: 10 } },
    };
    const order = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.NAVAL_OP, factionId: 'blue', sourceTerritories: ['home'], targetTerritory: 'target',
        navalMission: 'sea_control', durationMs: 1500, entityPolicy: { entityIds: ['ship'] },
    }, { nowMs: 1000 });
    assert.ok(order.ok, JSON.stringify(order.errors));
    assert.ok(order.mission.metadata.durationMs > 200000, 'explicit orders respect the speed limit of a physical hull');
    advanceTotalWarSandboxMissions(state, 1500, { nowMs: 2500 });
    return { state, id: order.mission.id };
}

test('a physical naval order resolves contact once on station and keeps the vessel assigned through return and save-load', () => {
    const { state, id } = startSortie();
    const snapshot = normalizeTotalWarSandboxState(JSON.parse(JSON.stringify(state.totalWarSandbox)));
    state.totalWarSandbox = snapshot;
    const metadata = snapshot.missions.byId[id].metadata;
    const contactMs = Math.ceil(metadata.durationMs * metadata.navalContactProgress);
    const advance = (deltaMs, nowMs) => advanceTotalWarSandboxMissions(state, deltaMs, { nowMs });
    advance(contactMs - 100, 2400 + contactMs);
    assert.equal(state.totalWarSandbox.combatEvents.recent.length, 0);
    advance(200, 2600 + contactMs);
    assert.equal(state.totalWarSandbox.combatEvents.recent.length, 1);
    const underway = state.totalWarSandbox.missions.byId[id];
    assert.equal(underway.status, MISSION_STATUSES.RUNNING);
    const ship = state.totalWarSandbox.entities.byId.ship;
    assert.equal(ship.missionId, id);
    const readModel = summarizeTerritoryPhysicalUnits(state.totalWarSandbox, 'home').find(({ id: unitId }) => unitId === ship.id);
    assert.ok(readModel.speedMetresPerSec > 0 && readModel.hull.draftMetres > 0);
    assert.equal(readModel.spatial.planeX, getNavalMissionPose(ship, underway).planeX);
    const arrival = getNavalMissionPose(ship, underway, 1);
    advance(metadata.durationMs, 2600 + contactMs + metadata.durationMs);
    assert.equal(state.totalWarSandbox.missions.byId[id].status, MISSION_STATUSES.COMPLETED);
    assert.equal(state.totalWarSandbox.combatEvents.recent.length, 1);
    assert.equal(state.totalWarSandbox.entities.byId.ship.missionId, null);
    assert.equal(state.totalWarSandbox.entities.byId.ship.spatial.planeX, arrival.planeX);
});

test('a recalled vessel turns from its current position and returns without starting the cancelled action', () => {
    const { state, id } = startSortie();
    advanceTotalWarSandboxMissions(state, 21100, { nowMs: 23600 });
    const ship = state.totalWarSandbox.entities.byId.ship;
    const original = state.totalWarSandbox.missions.byId[id];
    const before = getNavalMissionPose(ship, original);
    const recall = cancelMission(state, id, 'recall');
    assert.ok(recall.ok && recall.mission.metadata.navalRecallRevision);
    assert.ok(recall.mission.metadata.durationMs < original.metadata.durationMs);
    const after = getNavalMissionPose(ship, recall.mission);
    assert.ok(Math.hypot(before.planeX - after.planeX, before.planeY - after.planeY) < 1e-8);
    assert.ok(Math.abs(before.yaw - after.yaw) < 1e-6);
    assert.ok(Math.abs(before.speedMetres - after.speedMetres) < 1e-4);
    assert.equal(state.totalWarSandbox.entities.byId.ship.missionId, id);
    advanceTotalWarSandboxMissions(state, recall.mission.metadata.durationMs + 1, { nowMs: 300000 });
    assert.equal(state.totalWarSandbox.missions.byId[id].status, MISSION_STATUSES.CANCELLED);
    assert.equal(state.totalWarSandbox.combatEvents.recent.length, 0);
    assert.equal(state.totalWarSandbox.entities.byId.ship.missionId, null);
});
