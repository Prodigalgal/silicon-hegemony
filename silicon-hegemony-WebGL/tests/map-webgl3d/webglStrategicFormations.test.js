import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { isSeaPlanePoint } from '@silicon-hegemony/core/game/battlefield/continuousPathfinding.js';
import { toPixelModeledUnit } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { createWorldEntity, indexWorldEntities, MISSION_TYPES, VEHICLE_ENTITY_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { WebglUnitsLayer } from '../../src/map-webgl3d/webglUnitsLayer.js';
import { resolveSpecializedFormationAnchor } from '../../src/map-webgl3d/webglStrategicFormationMotion.js';
import { AIRCRAFT_MOTION_PROFILES, SHIP_MOTION_PROFILES } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';
import { buildNavalVoyage, sampleNavalVoyage } from '@silicon-hegemony/core/game/missions/airNaval/navalVoyage.js';
import { buildFixedWingFlight, buildHelicopterFlight } from '@silicon-hegemony/core/game/missions/airNaval/formationFlightPlans.js';
import { sampleFormationFlight } from '@silicon-hegemony/core/game/missions/airNaval/flightTimeline.js';
import { METRES_PER_WORLD_UNIT, metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { SEA_LEVEL_Y } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { buildSiteGroundworks } from '../../src/map-webgl3d/sites/webglSiteGroundworks.js';

function region(id, x0, y0, x1, y1) {
    return {
        id,
        planeX: (x0 + x1) / 2,
        planeY: (y0 + y1) / 2,
        polygon: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
    };
}

const campaignMap = {
    regionsById: {
        home: region('home', 0.08, 0.42, 0.22, 0.58),
        island: region('island', 0.43, 0.26, 0.57, 0.74),
        target: region('target', 0.80, 0.42, 0.94, 0.58),
    },
};

function formation(type, planeX, planeY, factionId = 'blue', territoryId = 'home') {
    return { ...toPixelModeledUnit(createWorldEntity({ id: `${factionId}:${type}`, factionId, territoryId, type })), spatial: { planeX, planeY } };
}

test('像素沙盘绘制空海与战略实体，按实际模型选中并隐藏旧陆军编制', () => {
    const {
        STRATEGIC_SHIP, DESTROYER, SUBMARINE, CARRIER, ANTI_SUBMARINE_SHIP, HELICOPTER, MOBILE_MISSILE_LAUNCHER, TANK,
        FIGHTER_AIRCRAFT, BOMBER_AIRCRAFT, WARSHIP,
    } = VEHICLE_ENTITY_TYPES;
    const own = [STRATEGIC_SHIP, DESTROYER, SUBMARINE, CARRIER, ANTI_SUBMARINE_SHIP]
        .map((type, index) => formation(type, 0.27 + 0.085 * index, 0.83));
    own.push(formation(HELICOPTER, 0.12, 0.48), formation(MOBILE_MISSILE_LAUNCHER, 0.19, 0.53));
    own.push(formation(FIGHTER_AIRCRAFT, 0.14, 0.44), formation(BOMBER_AIRCRAFT, 0.19, 0.44), formation(WARSHIP, 0.70, 0.83));
    const hidden = formation(DESTROYER, 0.65, 0.83, 'red', 'island');
    const tank = formation(TANK, 0.16, 0.51);
    const layer = new WebglUnitsLayer();
    const sync = (visibleTerritoryIds) => layer.sync({
        campaignMap,
        sandbox: { entities: indexWorldEntities([...own, hidden, tank]) },
        factions: { blue: { color: '#306BCB' }, red: { color: '#AA403B' } },
        humanFactionId: 'blue',
        visibleTileIds: new Set(),
        visibleTerritoryIds,
        onlySpecialized: true,
        isPaused: true,
    });
    const ray = new THREE.Raycaster();
    const pick = (pose) => {
        ray.set(new THREE.Vector3(pose.wx, pose.wy + 10, pose.wz), new THREE.Vector3(0, -1, 0));
        return layer.pickFormation(ray);
    };

    try {
        assert.equal(sync(new Set(['home'])), own.length);
        assert.deepEqual(layer.renderedFormationIds, new Set(own.map((unit) => unit.id)));
        const meshes = new Set();
        for (const unit of own) {
            assert.equal(pick(layer.getSmoothedUnitWorldPos(unit.id))?.id, unit.id);
            const primary = layer.buckets[unit.type].primary.geometry;
            assert.ok(primary.getAttribute('position').count > 24);
            if (unit.type !== FIGHTER_AIRCRAFT && unit.type !== BOMBER_AIRCRAFT && unit.type !== WARSHIP) meshes.add(primary);
        }
        assert.equal(meshes.size, 7);
        const hullLength = (type) => {
            const geometry = layer.buckets[type].primary.geometry;
            geometry.computeBoundingBox();
            return geometry.boundingBox.max.z - geometry.boundingBox.min.z;
        };
        assert.ok(hullLength(CARRIER) > hullLength(STRATEGIC_SHIP));
        assert.ok(hullLength(STRATEGIC_SHIP) > hullLength(DESTROYER));
        assert.ok(hullLength(DESTROYER) > hullLength(ANTI_SUBMARINE_SHIP));

        assert.equal(sync(new Set(['home', 'island'])), own.length + 1);
        const revealedPosition = layer.getSmoothedUnitWorldPos(hidden.id);
        assert.equal(pick(revealedPosition)?.id, hidden.id);
        assert.equal(sync(new Set(['home'])), own.length);
        assert.equal(pick(revealedPosition), null);
    } finally {
        layer.dispose();
    }
});

test('舰船的去程和返程沿海面绕过岛屿，直升机按任务进度出击与返航', () => {
    const ship = formation(VEHICLE_ENTITY_TYPES.DESTROYER, 0.28, 0.50);
    const routeCache = new Map();
    const mission = { type: MISSION_TYPES.NAVAL_OPERATION, status: 'running', targetTerritoryId: 'target' };
    const atProgress = (progress) => resolveSpecializedFormationAnchor(ship, 'naval', campaignMap, { ...mission, progress }, routeCache);
    assert.equal(isSeaPlanePoint(campaignMap, 0.50, 0.50), false);
    assert.ok(atProgress(0.50).planeX > 0.75);
    for (let step = 0; step <= 40; step += 1) {
        const pose = atProgress(step / 40);
        assert.ok(isSeaPlanePoint(campaignMap, pose.planeX, pose.planeY), `progress ${step / 40}`);
    }
    for (let step = 1; step < 300; step += 1) {
        const pose = atProgress(step / 300);
        const next = atProgress((step + 0.1) / 300);
        const dx = next.planeX - pose.planeX;
        const dy = next.planeY - pose.planeY;
        assert.ok(dx * pose.frontNormalPlane[0] + dy * pose.frontNormalPlane[1] > 0,
            `the bow should follow the path at progress ${step / 300}`);
    }
    assert.ok(Math.abs(atProgress(0).planeX - atProgress(1).planeX) < 1e-6);
    assert.ok(Math.abs(atProgress(0).planeY - atProgress(1).planeY) < 1e-6);

    const helicopter = formation(VEHICLE_ENTITY_TYPES.HELICOPTER, 0.15, 0.50);
    const airborne = (progress) => resolveSpecializedFormationAnchor(helicopter, 'aircraft', campaignMap, {
        ...mission, type: MISSION_TYPES.AIR_SORTIE, progress,
    }, routeCache);
    assert.equal(airborne(0).planeX, helicopter.spatial.planeX);
    assert.equal(airborne(0.5).planeX, campaignMap.regionsById.target.planeX);
    assert.ok(Math.abs(airborne(1).planeX - helicopter.spatial.planeX) < 1e-6);
});

test('all naval meshes sit at their declared draft and advancing voyages turn the actual propeller meshes', () => {
    const units = Object.keys(SHIP_MOTION_PROFILES).map((type) => formation(type, 0.28, 0.50));
    const courses = Object.fromEntries(units.map((ship) => [ship.id,
        buildNavalVoyage(campaignMap, [0.28, 0.50], [0.87, 0.50], SHIP_MOTION_PROFILES[ship.type])]));
    const layer = new WebglUnitsLayer();
    const root = new THREE.Matrix4();
    const propeller = new THREE.Matrix4();
    const frame = (progress) => {
        const mission = { id: 'naval', type: MISSION_TYPES.NAVAL_OPERATION, status: 'running', targetTerritoryId: 'target',
            progress, assignedEntityIds: units.map((ship) => ship.id), metadata: { navalVoyagesById: courses } };
        return layer.sync({ campaignMap, sandbox: { entities: indexWorldEntities(units), missions: { byId: { naval: mission } } },
            humanFactionId: 'blue', onlySpecialized: true, isPaused: true });
    };
    try {
        assert.equal(frame(0), units.length);
        const neutralScrews = new Map();
        for (const ship of units) {
            assert.ok(courses[ship.id]);
            const bucket = layer.buckets[ship.type];
            bucket.primary.getMatrixAt(0, root);
            const keel = new THREE.Vector3(0, -bucket.metric.groundOffset / bucket.metric.scale.y, 0).applyMatrix4(root);
            const trueDraft = (SEA_LEVEL_Y - keel.y) * METRES_PER_WORLD_UNIT;
            assert.ok(Math.abs(trueDraft - SHIP_MOTION_PROFILES[ship.type].draft) < 0.45, ship.type);
            bucket.portPropeller.getMatrixAt(0, propeller);
            neutralScrews.set(ship.id, propeller.clone().premultiply(root.invert()));
        }
        assert.equal(frame(0.36), units.length);
        for (const ship of units) {
            const bucket = layer.buckets[ship.type];
            bucket.primary.getMatrixAt(0, root);
            bucket.portPropeller.getMatrixAt(0, propeller);
            propeller.premultiply(root.clone().invert());
            const pose = layer.getSmoothedUnitPlane(ship.id);
            const planned = sampleNavalVoyage(courses[ship.id], 0.36, SHIP_MOTION_PROFILES[ship.type]);
            assert.ok(Math.hypot(pose.planeX - planned.planeX, pose.planeY - planned.planeY) < 1e-7);
            assert.ok(neutralScrews.get(ship.id).elements.some((entry, i) => Math.abs(entry - propeller.elements[i]) > 0.04));
            if (ship.type === VEHICLE_ENTITY_TYPES.SUBMARINE) {
                const keel = new THREE.Vector3(0, -bucket.metric.groundOffset / bucket.metric.scale.y, 0).applyMatrix4(root);
                assert.ok(keel.y < SEA_LEVEL_Y - metresToWorld(14));
            }
        }
    } finally {
        layer.dispose();
    }
});

test('aircraft meshes follow physical phases, rotating their wheels at ground contact and retracting the gear aloft', () => {
    const map = { regionsById: { home: region('home', 0.12, 0.31, 0.43, 0.72),
        target: region('target', 0.44, 0.35, 0.74, 0.70) } };
    const { BOMBER_AIRCRAFT, HELICOPTER } = VEHICLE_ENTITY_TYPES;
    const bomber = formation(BOMBER_AIRCRAFT, 0.27, 0.52);
    const helicopter = formation(HELICOPTER, 0.31, 0.50);
    const runway = { id: 'airport', kind: WORLD_SITE_KINDS.AIRBASE, status: 'operational', ownerFactionId: 'blue', regionId: 'home',
        planeX: 0.29, planeY: 0.45, runway: { x: 0.27, y: 0.52, yaw: 0, length: metresToWorld(420), width: metresToWorld(28) } };
    const target = [map.regionsById.target.planeX, map.regionsById.target.planeY];
    const fixed = buildFixedWingFlight(runway, map, target, AIRCRAFT_MOTION_PROFILES[BOMBER_AIRCRAFT]);
    const vertical = buildHelicopterFlight(map, { ...helicopter.spatial, yaw: -0.4 }, target, AIRCRAFT_MOTION_PROFILES[HELICOPTER]);
    assert.ok(fixed && vertical);
    const layer = new WebglUnitsLayer();
    const current = (ent, plan, time, paused = true) => {
        const mission = { id: ent.id, type: MISSION_TYPES.AIR_SORTIE, status: 'running', targetTerritoryId: 'target',
            progress: time / plan.totalSec, assignedEntityIds: [ent.id],
            metadata: { durationMs: plan.totalSec * 1000, airFlightPlansById: { [ent.id]: { ...plan, launchAfterSec: 0 } } } };
        return layer.sync({ campaignMap: map, worldSites: { byId: { airport: runway }, revision: 1 },
            sandbox: { entities: indexWorldEntities([ent]), missions: { byId: { [ent.id]: mission } } },
            humanFactionId: 'blue', onlySpecialized: true, isPaused: paused,
            sampleSurfaceElev: (x) => x < 0.4 ? 0.8 : 2.5 });
    };
    const root = new THREE.Matrix4(), part = new THREE.Matrix4();
    try {
        assert.equal(current(bomber, fixed, fixed.itinerary[0].durationSec * 0.97), 1);
        const bucket = layer.buckets[BOMBER_AIRCRAFT];
        bucket.landingGear.getMatrixAt(0, part);
        const [y, z] = bucket.landingGear.geometry.userData.mainWheelContact;
        const contact = new THREE.Vector3(0, y, z).applyMatrix4(part);
        assert.ok(Math.abs(contact.y - 0.804) < 1e-5, 'rotation keeps the main wheels touching the strip');
        assert.ok(bucket.landingGear.userData.wheels.getX(0) > 10, 'takeoff roll turns the tires');
        assert.equal(current(bomber, fixed, fixed.onStationSec), 1);
        bucket.primary.getMatrixAt(0, root);
        bucket.landingGear.getMatrixAt(0, part);
        part.premultiply(root.clone().invert());
        assert.ok(part.elements[13] > 0.1, 'gear moves into the fuselage in flight');
        assert.ok(Math.abs(root.elements[13] - (0.804 + bucket.metric.groundOffset
            + metresToWorld(sampleFormationFlight(fixed, fixed.onStationSec).altitudeMetres))) < 1e-5);
        bucket.leftBayDoor.getMatrixAt(0, part);
        const left = part.clone().premultiply(root.clone().invert());
        bucket.rightBayDoor.getMatrixAt(0, part);
        const right = part.clone().premultiply(root.clone().invert());
        assert.ok(left.elements[1] < -0.5 && right.elements[1] > 0.5, 'the two bay doors hinge independently');

        assert.equal(current(helicopter, vertical, 0), 1);
        const rotorBucket = layer.buckets[HELICOPTER];
        const rotor = rotorBucket.articulated;
        rotorBucket.primary.getMatrixAt(0, root);
        rotor.getMatrixAt(0, part);
        const stoppedRotor = part.clone().premultiply(root.clone().invert());
        const climb = vertical.itinerary[1];
        assert.equal(current(helicopter, vertical, climb.startSec + climb.durationSec * 0.5, false), 1);
        rotorBucket.primary.getMatrixAt(0, root);
        rotor.getMatrixAt(0, part);
        part.premultiply(root.clone().invert());
        assert.ok(Math.abs(stoppedRotor.elements[2] - part.elements[2]) > 0.05);
        const position = layer.getSmoothedUnitPlane(helicopter.id);
        assert.ok(Math.hypot(position.planeX - helicopter.spatial.planeX, position.planeY - helicopter.spatial.planeY) < 1e-7);
    } finally {
        layer.dispose();
    }
});

test('two fixed wings render at their own numbered stands and the taxiing model tracks the graded apron', () => {
    const map = { regionsById: { home: region('home', 0.12, 0.28, 0.43, 0.75), target: region('target', 0.44, 0.35, 0.74, 0.70) } };
    const fighter = formation(VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT, 0.27, 0.52);
    const other = { ...fighter, id: 'blue:second-fighter' };
    const airport = { id: 'airport', kind: WORLD_SITE_KINDS.AIRBASE, status: 'operational', ownerFactionId: 'blue', regionId: 'home',
        planeX: 0.29, planeY: 0.45, runway: { x: 0.27, y: 0.52, yaw: 0, length: metresToWorld(240), width: metresToWorld(28),
            apron: { size: 'light', bays: 2, side: -1 } } };
    const worldSites = { byId: { airport }, structureRevision: 1 };
    const target = [map.regionsById.target.planeX, map.regionsById.target.planeY];
    const plan = buildFixedWingFlight(airport, map, target, AIRCRAFT_MOTION_PROFILES.fighter_aircraft, 1);
    assert.ok(plan);
    const groundworks = buildSiteGroundworks({ campaignMap: map, worldSites }, {
        sampleBorderElev: (x) => 0.72 + Math.abs(x - 0.25), sampleRawGround: () => 0.74,
        sampleFootprintPeak: () => 1.39, sampleSurfaceNormal: (_x, _y, out) => out,
    });
    const layer = new WebglUnitsLayer();
    const sandbox = { entities: indexWorldEntities([fighter, other]) };
    const render = () => layer.sync({ campaignMap: map, sandbox, worldSites, humanFactionId: 'blue',
        onlySpecialized: true, isPaused: true, sampleSurfaceElev: groundworks.sampleElev });
    const matrix = new THREE.Matrix4();
    const plane = (unit) => layer.getSmoothedUnitPlane(unit.id);
    try {
        assert.equal(render(), 2);
        const idle = plane(fighter), waiting = plane(other);
        assert.ok(Math.hypot(waiting.planeX - idle.planeX, waiting.planeY - idle.planeY) > 0.009);
        const time = plan.itinerary[0].durationSec / 2;
        const mission = { id: 'sortie', type: MISSION_TYPES.AIR_SORTIE, status: 'running', targetTerritoryId: 'target',
            assignedEntityIds: [fighter.id], progress: time / plan.totalSec,
            metadata: { airFlightPlansById: { [fighter.id]: { ...plan, launchAfterSec: 0 } }, durationMs: plan.totalSec * 1000 } };
        sandbox.missions = { byId: { sortie: mission } };
        assert.equal(render(), 2);
        const moving = plane(fighter);
        const planned = sampleFormationFlight(plan, time);
        assert.ok(Math.hypot(moving.planeX - planned.planeX, moving.planeY - planned.planeY) < 1e-8);
        assert.deepEqual(plane(other), waiting);
        const gear = layer.buckets.fighter_aircraft.landingGear;
        gear.getMatrixAt(0, matrix);
        const [y, z] = gear.geometry.userData.mainWheelContact;
        const contact = new THREE.Vector3(0, y, z).applyMatrix4(matrix);
        assert.ok(Math.abs(contact.y - (groundworks.sampleElev(moving.planeX, moving.planeY) + 0.004)) < 1e-6);
        assert.ok(gear.userData.wheels.getX(0) > 10);
    } finally {
        layer.dispose();
        groundworks.mesh.geometry.dispose();
        groundworks.mesh.material.dispose();
    }
});
