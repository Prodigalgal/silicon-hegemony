import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { extractGeometryBundleFromObject3D } from '../../src/assets/gltfBundleLoader.js';
import { toPixelModeledUnit } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { createWorldEntity, indexWorldEntities } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { AIRCRAFT_MOTION_PROFILES, SHIP_MOTION_PROFILES } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';
import { CARRIER_DECK, deckStand } from '@silicon-hegemony/core/game/missions/airNaval/carrierDeck.js';
import { buildNavalVoyage } from '@silicon-hegemony/core/game/missions/airNaval/navalVoyage.js';
import { planPhysicalAirMission } from '@silicon-hegemony/core/game/missions/airNaval/airMissionMotion.js';
import { WebglUnitsLayer } from '../../src/map-webgl3d/webglUnitsLayer.js';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';

const map = { regionsById: {
    home: { id: 'home', planeX: 0.22, planeY: 0.45, polygon: [[0.14, 0.32], [0.28, 0.32], [0.28, 0.58], [0.14, 0.58]] },
    target: { id: 'target', planeX: 0.64, planeY: 0.47, polygon: [[0.62, 0.41], [0.66, 0.41], [0.66, 0.55], [0.62, 0.55]] },
} };
const aircraft = AIRCRAFT_MOTION_PROFILES.carrier_fighter;
const ship = SHIP_MOTION_PROFILES.carrier;
const asUnit = (type) => toPixelModeledUnit(createWorldEntity({ id: type, type, territoryId: 'home', factionId: 'blue' }));
const deckY = ship.draft + CARRIER_DECK.height;

function setup(t) {
    const carrier = asUnit('carrier');
    carrier.spatial = { planeX: 0.41, planeY: 0.51, yaw: 0.4 };
    const fighter = asUnit('carrier_fighter');
    fighter.spatial = deckStand({ id: carrier.id, ...carrier.spatial }, 3);
    const sandbox = { entities: indexWorldEntities([fighter, carrier]), missions: { byId: {} } };
    const assetRegistry = new ArtAssetRegistry();
    const layer = new WebglUnitsLayer({ assetRegistry });
    t.after(() => layer.dispose());
    t.after(() => assetRegistry.dispose());
    const state = { campaignMap: map, totalWarSandbox: sandbox, pixelSandboxEnabled: true, worldSites: { byId: {} } };
    const sync = (isPaused = true) => {
        assert.equal(layer.sync({ campaignMap: map, sandbox, worldSites: state.worldSites, onlySpecialized: true,
            factions: { blue: { color: '#008888' } }, humanFactionId: 'blue', sampleSurfaceElev: () => 1.75, isPaused, dt: 0.04 }), 2);
        return layer.buckets.carrier_fighter;
    };
    return { layer, state, sandbox, carrier, fighter, sync };
}

function matrix(mesh) {
    const result = new THREE.Matrix4();
    mesh.getMatrixAt(0, result);
    return result;
}

function assertClose(actual, expected, delta = 0.01) {
    assert.ok(Math.abs(actual - expected) < delta, actual + ' expected ' + expected);
}

function checkSpot(layer, bucket) {
    const frame = matrix(layer.buckets.carrier.primary).invert();
    const local = frame.clone().multiply(matrix(bucket.landingGear));
    const [bottom, mainZ, noseZ] = bucket.landingGear.geometry.userData.mainWheelContact;
    for (const [x, z] of [[-1.09, mainZ], [1.09, mainZ], [0, noseZ]]) {
        const tyre = new THREE.Vector3(x, bottom, z).applyMatrix4(local);
        assertClose(tyre.x, CARRIER_DECK.parkingX - x);
        assertClose(tyre.y, deckY + 0.004 * METRES_PER_WORLD_UNIT);
        assertClose(tyre.z, CARRIER_DECK.stands[2] - z);
    }
}

test('a live aircraft and ship can change motion, parent hinges or geometry independently while parked', async t => {
    const { layer, sync } = setup(t);
    const registry = layer.assetRegistry;
    const fighter = sync(), carrier = layer.buckets.carrier;
    const id = fighter.assetId, mesh = fighter.primary, count = layer.group.children.length;
    const original = matrix(fighter.portWing);
    const patch = changes => registry.applyManifestPatch({ unitPresentation: { [id]: changes } });
    await registry.applyManifestPatch({ unitPresentation: {
        [id]: { animation: { aileron: 0.6 } },
        [carrier.assetId]: { animation: { heave: 0.38, roll: 0.055 } },
    } });
    const motion = sync(false);
    assert.equal(motion.primary, mesh);
    assert.equal(carrier.motion.heave, 0.38);
    assert.equal(motion.motion.aileron, 0.6);
    checkSpot(layer, motion);
    await patch({ mounts: { portWing: { amount: -1.25 } } });
    const rebound = sync();
    assert.equal(rebound.primary, mesh);
    assert.equal(rebound.leftControl.userData.vehiclePart.parent.amount, -1.25);
    assert.notEqual(rebound.rightControl.userData.vehiclePart.parent.amount, -1.25);
    assert.notDeepEqual(matrix(rebound.portWing).elements, original.elements);
    checkSpot(layer, rebound);
    const revision = registry.revision;
    await assert.rejects(patch({ mounts: { drive: { pivot: [0, 0, 0] } } }), /no articulated slot/);
    await assert.rejects(patch({ animation: { heave: 0.1 } }), /formation motion/);
    assert.equal(registry.revision, revision);
    const replacement = registry.acquireGeometryBundle(id);
    const part = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.3));
    part.name = 'slot_portWing';
    const imported = extractGeometryBundleFromObject3D(part, 'vehicle_tri', { assetId: id, fallbackBundle: replacement });
    assert.equal(imported.portWing.userData.vehiclePart.channel, 'foldWing');
    for (const g of Object.values(imported)) g.dispose();
    part.geometry.dispose();
    part.material.dispose();
    let disposed = 0;
    mesh.geometry.addEventListener('dispose', () => disposed++);
    registry.registerRuntimeBundleOverride(id, replacement);
    for (const g of Object.values(replacement)) g.dispose();
    const swapped = sync();
    assert.equal(disposed, 1);
    assert.notEqual(swapped.primary, mesh);
    assert.equal(layer.buckets.carrier, carrier);
    assert.equal(swapped.leftControl.userData.vehiclePart.parent.amount, -1.25);
    checkSpot(layer, swapped);
    await registry.applyManifestPatch({ unitPresentation: { [id]: null }, assets: { [id]: { source: 'procedural' } } });
    const restored = sync();
    assert.equal(restored.leftControl.geometry.userData.vehiclePart.parent.amount, -Math.PI / 2);
    assert.equal(restored.motion.aileron, 0.8);
    assert.equal(layer.group.children.length, count);
    checkSpot(layer, restored);
});

test('the visible deck, three tyre contacts and folded wing hinges stay aligned through heel, heave, turn and pause', (t) => {
    const { layer, carrier, sandbox, sync } = setup(t);
    const bucket = sync();
    checkSpot(layer, bucket);
    const bounds = new THREE.Box3();
    for (const part of ['primary', 'portWing', 'starboardWing', 'leftControl', 'rightControl']) {
        const mesh = bucket[part];
        const relative = matrix(layer.buckets.carrier.primary).invert().multiply(matrix(mesh));
        bounds.union(mesh.geometry.boundingBox.clone().applyMatrix4(relative));
    }
    assertClose(bounds.max.x - bounds.min.x, aircraft.foldedSpan, 0.2);
    assert.ok(bounds.max.y > deckY + 4.3);
    const route = buildNavalVoyage(map, [carrier.spatial.planeX, carrier.spatial.planeY], [0.75, 0.76], ship);
    assert.ok(route);
    carrier.missionId = 'sail';
    const voyage = { id: 'sail', status: 'running', assignedEntityIds: [carrier.id], type: 'NAVAL_OPERATION', targetTerritoryId: 'target',
        metadata: { navalVoyagesById: { [carrier.id]: route }, durationMs: route.totalSec * 1000 } };
    sandbox.missions.byId.sail = voyage;
    for (let step = 0; step <= 32; step++) {
        voyage.progress = step / 32;
        checkSpot(layer, sync(step % 4 === 0));
    }
    const stable = matrix(sync().primary);
    assert.deepEqual(matrix(sync().primary).elements, stable.elements);
});

test('wing panels and the arresting hook rotate on their own pivots, with clearance on deck and no duplicate aircraft', (t) => {
    const { layer, fighter, state, sandbox, sync } = setup(t);
    const result = planPhysicalAirMission(state, [fighter.id], 'target');
    assert.ok(result?.flights, result?.error);
    const plan = result.flights[fighter.id];
    fighter.missionId = 'flight';
    const mission = { id: 'flight', type: 'AIR_SORTIE', status: 'running', targetTerritoryId: 'target',
        assignedEntityIds: [fighter.id], metadata: { durationMs: plan.totalSec * 1000, airFlightPlansById: result.flights } };
    sandbox.missions.byId.flight = mission;
    const pose = (phase, fraction, slot) => {
        const stage = plan.itinerary.find((item) => item.phase === phase);
        mission.progress = (stage.startSec + fraction * stage.durationSec) / plan.totalSec;
        const bucket = sync();
        return matrix(bucket.primary).invert().multiply(matrix(bucket[slot]));
    };
    const wingUp = pose('taxi_out', 0.4, 'starboardWing');
    const halfway = pose('unfold_wings', 0.5, 'starboardWing');
    const wingOpen = pose('takeoff_roll', 0.6, 'starboardWing');
    assertClose(wingUp.elements[0], 0);
    assertClose(halfway.elements[0], Math.SQRT1_2);
    assertClose(wingOpen.elements[0], 1);
    const opening = new THREE.Vector3(6.6, 2.1, -2.4);
    assert.ok(opening.clone().applyMatrix4(wingUp).y > 4.4);
    const hook = new THREE.Vector3(0, 1.34, -8.28);
    assert.ok(hook.clone().applyMatrix4(pose('final', 0.9, 'tailHook')).y < 0.21);
    assertClose(hook.clone().applyMatrix4(pose('fold_wings', 0.9, 'tailHook')).y, 1.34);
    checkSpot(layer, syncAtEnd());
    function syncAtEnd() {
        mission.progress = 1;
        return sync();
    }
});
