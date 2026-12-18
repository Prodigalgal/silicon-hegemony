import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, BoxGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { extractGeometryBundleFromObject3D } from '../../src/assets/gltfBundleLoader.js';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { TACTICAL_UNIT_ASSET_IDS as A } from '../../src/assets/artAssetContracts.js';
import { WebglUnitsLayer } from '../../src/map-webgl3d/webglUnitsLayer.js';
import {
    CLASSIC_INFANTRY_BINDINGS, createClassicInfantryTravelGeometry, createInfantrySquadBundle,
} from '../../src/map-webgl3d/models/detailedFormationModels.js';
import { createMissionFromCommandIntent, advanceTotalWarSandboxMissions } from '@silicon-hegemony/core/game/totalWarSandboxMissionSystem.js';
import { createInitialGameState, START_LOCATION_MODE } from '@silicon-hegemony/core/game/utils.js';
import { findLandHexPath } from '@silicon-hegemony/core/game/campaignMap/hexPathing.js';
import { resolveFormationAnchorPlane } from '@silicon-hegemony/core/strategic/strategicMapFlagsRenderer.js';
import {
    COMMAND_INTENT_TYPES as C, VEHICLE_ENTITY_TYPES as V, UNIT_ENTITY_TYPES as U,
    createEmptyTotalWarSandboxState, createWorldEntity, indexWorldEntities,
} from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';

const single = ['primary', 'secondary', 'accent'];
const visibleSlots = ['head', 'pack', 'leg'];
const ids = ['start', 'mid', 'end'];
const vec = new Vector3();
const stable = [];
for (const { x, z } of CLASSIC_INFANTRY_BINDINGS) {
    stable.push({ head: [x, .35, z], pack: [x, .27, z - .06], legs: [[x - .035, .16, z], [x + .035, .16, z]] });
}
const pivot = (key, i) => key === 'leg' ? stable[i >> 1].legs[i % 2] : stable[i][key];
const mtx = (mesh, i = 0) => { const matrix = new Matrix4(); mesh.getMatrixAt(i, matrix); return matrix; };

function prefs(t) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const dataset = { civicFxQuality: 'high' };
    Object.defineProperty(globalThis, 'document', { value: { documentElement: { dataset } }, configurable: true });
    t.after(() => saved ? Object.defineProperty(globalThis, 'document', saved) : delete globalThis.document);
    return dataset;
}

function region(id, [x0, y0, x1, y1]) {
    return { id, planeX: (x0 + x1) / 2, planeY: (y0 + y1) / 2,
        polygon: [[x0,y0],[x1,y0],[x1,y1],[x0,y1]] };
}

function world(shape, { pixelSandboxEnabled = false, type = U.INFANTRY, settings = {} } = {}) {
    const boxes = [[.18,.26,.36,.46], [.36,.26,.54,.46],
        shape === 'left' ? [.36,.46,.54,.66] : shape === 'right' ? [.36,.06,.54,.26] : [.54,.26,.72,.46]];
    const regionsById = Object.fromEntries(ids.map((id, i) => [id, region(id, boxes[i])]));
    const adjacencyById = { start: ['mid'], mid: ['start','end'], end: ['mid'] };
    const campaignMap = { regionsById, adjacencyById };
    const territories = Object.fromEntries(ids.map((id, i) => [id,{ id, owner: 'blue', latitude: 36 + i / 2, longitude: -45 + i, population: 1000 }]));
    const totalWarSandbox = createEmptyTotalWarSandboxState();
    const actor = createWorldEntity({ id: 'squad', type, territoryId: 'start', factionId: 'blue',
        position: { latitude: 36, longitude: -45, localX: .5, localY: .5 }, ...settings });
    totalWarSandbox.entities = indexWorldEntities([actor]);
    return { pixelSandboxEnabled, campaignMap, territories, totalWarSandbox,
        factions: { blue: { id: 'blue', isHuman: true, money: 10000, actionPoints: 20 } }, simulationTimeMs: 0 };
}

function send(state) {
    return createMissionFromCommandIntent(state, { type: C.MOVE, factionId: 'blue', sourceTerritories: ['start'],
        targetTerritory: 'end', entityPolicy: { entityIds: ['squad'], count: 1 } }, { nowMs: 0 });
}

function clock(state, milliseconds) {
    const diff = milliseconds - state.simulationTimeMs;
    state.simulationTimeMs = milliseconds;
    advanceTotalWarSandboxMissions(state, diff, { nowMs: milliseconds });
}

function render(layer, state, opts = {}) {
    return layer.sync({ campaignMap: state.campaignMap, territories: state.territories, factions: state.factions,
        sandbox: state.totalWarSandbox, onlySpecialized: state.pixelSandboxEnabled, humanFactionId: 'blue',
        elapsedSec: state.simulationTimeMs / 1000, dt: .08, isPaused: false, ...opts });
}

function fromVertices(geometry, matrix, action) {
    const pos = geometry.getAttribute('position');
    const index = geometry.index;
    for (let i = 0; i < (index?.count ?? pos.count); i++) {
        const j = index ? index.getX(i) : i;
        action(vec.fromBufferAttribute(pos, j).applyMatrix4(matrix), j);
    }
}

function originalEnvelope(bucket) {
    const box = new Box3();
    for (const key of single) {
        bucket[key].geometry.computeBoundingBox();
        box.union(bucket[key].geometry.boundingBox);
    }
    return box.expandByScalar(2e-6);
}

function readPose(layer) { return layer._poseByUnitId.get('squad')?.classicInfantryCursor?.sample; }

function restEquals(high, low, family) {
    const a = high.buckets[family], b = low.buckets[family];
    for (const key of single) {
        assert.equal(a[key].count,b[key].count);
        if (a[key].count) assert.deepEqual(mtx(a[key]).elements, mtx(b[key]).elements, 'unchanged ' + key);
    }
    assert.equal(a.classicInfantryRig?.count ?? 0,0);
}

test('the replacement preserves the original static surfaces and figure bindings', () => {
    const old = createInfantrySquadBundle(), split = createClassicInfantryTravelGeometry();
    const neutral = new Matrix4();
    function vertices(geometries) {
        const flat = [];
        for (const [geometry, matrix] of geometries) fromVertices(geometry, matrix, p => {
            const k = p.toArray().map(n => Math.round(n * 1e5)).join('/');
            flat.push(k);
        });
        return flat.sort();
    }
    assert.deepEqual(vertices([[old.secondary, neutral]]), vertices([
        [split.secondary, neutral],
        ...stable.flatMap(({ legs }) => legs.map(point => [split.leg, new Matrix4().makeTranslation(...point)])),
    ]));
    assert.deepEqual(vertices([[old.accent, neutral]]), vertices([
        [split.accent, neutral],
        ...stable.flatMap(({ head, pack }) => [[split.head,new Matrix4().makeTranslation(...head)],
            [split.pack,new Matrix4().makeTranslation(...pack)]]),
    ]));
    for (const geo of [...Object.values(old), ...Object.values(split)]) geo.dispose();
});

function assessParts(bucket, bounds) {
    const rig = bucket.classicInfantryRig;
    assert.equal(rig.count, 1);
    const oldRoot = mtx(bucket.primary, 0), inverse = oldRoot.clone().invert();
    const sample = { moved: new Map(), draw: [], signature: [] };
    let bottom = Infinity;
    for (const slot of ['secondary','accent',...visibleSlots]) {
        const piece = rig.parts[slot];
        for (let i = 0; i < piece.count; i++) {
            const matrix = mtx(piece, i).premultiply(inverse);
            let distanceSq = 0;
            const bind = visibleSlots.includes(slot) ? new Vector3(...pivot(slot, i)) : new Vector3();
            const position = piece.geometry.getAttribute('position');
            const draw = new Mesh(piece.geometry, piece.material);
            draw.matrixWorld.copy(matrix);
            sample.draw.push(draw);

            fromVertices(piece.geometry, matrix, (vertex, index) => {
                bottom = Math.min(bottom, vertex.y);
                assert(bounds.containsPoint(vertex), 'pose extends beyond original body: ' + slot + ' ' + vertex.toArray());
                const resting = new Vector3().fromBufferAttribute(position, index).add(bind);
                distanceSq = Math.max(distanceSq, vertex.distanceToSquared(resting));
            });

            if (!visibleSlots.includes(slot)) {
                assert(distanceSq < 1e-12, 'rigid root section is not animated');
                continue;
            }
            const offsetMatrix = matrix.clone().setPosition(new Vector3().setFromMatrixPosition(matrix).sub(bind));
            const e = offsetMatrix.elements;
            sample.signature.push(e[0] - 1, e[1], e[2], e[4], e[5] - 1, e[6], e[8], e[9], e[10] - 1, 6 * e[12], 6 * e[13], 6 * e[14]);
            if (distanceSq > .003 ** 2) sample.moved.set(slot + i, draw);
        }
    }
    assert(bottom >= bounds.min.y);
    return sample;
}

const rayViews = [
    new Vector3(-.85,.47,.76), new Vector3(.87,.47,.72),
    new Vector3(-.7,.45,-.72), new Vector3(.78,.45,-.68),
    new Vector3(.10,.75,.43), new Vector3(-.40,.71,-.13),
].map(v => v.normalize());

function rayVisible(sample, primary, model) {
    const moved = [];
    for (const [key, mesh] of sample.moved) {
        mesh.geometry.computeBoundingBox();
        const b = mesh.geometry.boundingBox;
        const center = b.getCenter(new Vector3());
        const y = b.max.y - b.min.y;
        const anchors = [center, center.clone().add(new Vector3(0,y*.23,0)), center.clone().add(new Vector3(0,-y*.30,0))];
        if (anchors.some(point => {
            point.applyMatrix4(mesh.matrixWorld);
            return rayViews.some(direction => {
                const ray = new Raycaster(point.clone().addScaledVector(direction, 2), direction.clone().negate());
                const hit = ray.intersectObjects([primary,...model], false)[0];
                return hit?.object === mesh;
            });
        })) moved.push(key);
    }
    return moved;
}

function memorize(results, chosen, sample, visible) {
    if (sample.moved.size < 2) return;
    const id = chosen.score.id;
    const info = results.get(id) ?? { cue: chosen.score.cue, visible: new Set(), candidates: [null,null,null] };
    for (const key of visible) info.visible.add(key);
    const landmarks = [.23,.52,.79];
    for (let i = 0; i < landmarks.length; i++) {
        const d = Math.abs(chosen.phase - landmarks[i]);
        if (!info.candidates[i] || d < info.candidates[i].d) info.candidates[i] = { d, array: chosen.reflected ? reflected(sample.signature) : sample.signature };
    }
    results.set(id, info);
}

function normalized(values) {
    const length = Math.hypot(...values);
    assert(length > .05);
    return values.map(value => value / length);
}

// Reflect anatomy as well as axes, not just sign. The paired movements must
// differ even after normalizing away intensity and mirroring the figures.
function reflected(track) {
    const partners = [0,2,1,3,5,4,7,6,11,10,9,8];
    const signs = [1,-1,-1,-1,1,1,-1,1,1,-1,1,1];
    const result = [];
    for (let j = 0; j < track.length; j += 12 * 12) {
        partners.forEach(i => signs.forEach((sign,k) => result.push(track[j + i*12+k] * sign)));
    }
    return result;
}

test('real same-owner classic MOVE shows distinct head, pack and foot traces without changing the old root', t => {
    const settings = prefs(t);
    const assets = new ArtAssetRegistry();
    const qualified = new Map();
    const breakdown = [];
    for (const turn of ['straight','left','right']) {
        const state = world(turn);
        const order = send(state);
        assert(order.ok, order.errors?.join(' '));
        assert.deepEqual(order.mission.metadata.routeTerritoryIds, ids);
        const high = new WebglUnitsLayer({ assetRegistry: assets }), low = new WebglUnitsLayer({ assetRegistry: assets });
        const infantry = high.buckets.infantry;
        const bounds = originalEnvelope(infantry), primary = new Mesh(infantry.primary.geometry, infantry.primary.material);
        const reach = new Set();
        const glances = new Set();
        let quietFrames = 0;
        let completed = false;
        let moving = 0;
        for (let frame = 0; frame < 270; frame++) {
            clock(state, frame * 80);
            const mission = state.totalWarSandbox.missions.byId[order.mission.id];
            settings.civicFxQuality = 'high'; assert.equal(render(high, state), 1);
            settings.civicFxQuality = 'low'; assert.equal(render(low, state), 1);
            assert.equal(low.buckets.infantry.classicInfantryRig, undefined, 'no extra draw work is allocated on low');
            assert.deepEqual(high.getSmoothedUnitWorldPos('squad'), low.getSmoothedUnitWorldPos('squad'), 'old marker position');
            assert.deepEqual(mtx(infantry.primary).elements, mtx(low.buckets.infantry.primary).elements, 'same ground-root pose');
            const chosen = readPose(high);
            if (!chosen) {
                quietFrames++;
                restEquals(high, low, 'infantry');
            } else {
                assert.equal(mission.status,'running');
                assert(high._poseByUnitId.get('squad').isPhysicallyMoving);
                assert.notEqual(infantry.classicInfantryRig,undefined);
                moving++;
                const detail = assessParts(infantry,bounds);
                if (chosen.score.id === 'glance-into-bend') {
                    const along = mtx(infantry.classicInfantryRig.parts.head).premultiply(mtx(infantry.primary).invert());
                    const delta = along.elements[12] - pivot('head',0)[0];
                    if (Math.abs(delta) > .004) glances.add(Math.sign(delta));
                }
                const seen = rayVisible(detail,primary,detail.draw);
                if (seen.length && detail.moved.size >= 2) {
                    reach.add(chosen.score.id);
                    memorize(qualified,chosen,detail,seen);
                }
            }
            if (mission.status === 'completed') { completed = true; break; }
        }
        assert(completed);
        assert.equal(state.totalWarSandbox.entities.byId.squad.territoryId,'end');
        assert(quietFrames > 8 && moving > 80);
        assert.deepEqual([...glances],turn === 'left' ? [-1] : turn === 'right' ? [1] : [], 'a head looks into a real bend');
        breakdown.push({ turn, durationMs: order.mission.metadata.durationMs, observed: reach.size, activeFrames: moving, quietFrames });
        high.dispose(); low.dispose();
    }
    assert(qualified.size >= 20, JSON.stringify(breakdown));
    const phases = {};
    const traces = [];
    for (const [id, info] of qualified) {
        assert(info.visible.size >= 2, id + ' one visible limb is not sufficient');
        assert(info.candidates.every(Boolean));
        assert(Math.max(...info.candidates.map(v => v.d)) < .23, id + ' lacks convincing temporal samples');
        phases[info.cue] = (phases[info.cue] ?? 0) + 1;
        traces.push({ id, signature: normalized(info.candidates.flatMap(v => v.array)) });
    }
    assert.deepEqual(phases, { departure: 4, steady: 8, arrival: 5, bend: 7 });
    for (let i = 0; i < traces.length; i++) {
        const {id, signature} = traces[i];
        for (const second of traces.slice(i + 1)) {
            for (const other of [second.signature, reflected(second.signature)]) {
                const distance = Math.hypot(...signature.map((v,k) => v-other[k]));
                assert(distance > .12, id + ' must not duplicate or mirror ' + second.id);
            }
        }
    }
    t.diagnostic(JSON.stringify({ breakdown, phases }));
});

test('pause, reduced detail, non-own routes, actual mode and camp retain the original selection and rendering', t => {
    const settings = prefs(t);
    const state = world('left');
    const order = send(state);
    assert(order.ok);
    const high = new WebglUnitsLayer(), low = new WebglUnitsLayer();
    t.after(() => { high.dispose(); low.dispose(); });
    for (let frame = 1; frame < 100; frame++) {
        clock(state, frame * 80);
        settings.civicFxQuality = 'low'; render(low,state);
        settings.civicFxQuality = 'high'; render(high,state);
        if (readPose(high)) break;
    }
    const info = readPose(high);
    assert(info);
    const bucket = high.buckets.infantry, rigs = bucket.classicInfantryRig;
    const lastRoot = mtx(bucket.primary).elements.slice();
    const parts = Object.fromEntries(visibleSlots.map(key => [key, rigs.parts[key].instanceMatrix.array.slice()]));
    assert.equal(render(high,state,{ isPaused: true, elapsedSec: 1234 }),1,'real pause');
    assert.strictEqual(readPose(high),info);
    assert.deepEqual(mtx(bucket.primary).elements,lastRoot);
    for (const key of visibleSlots) assert.deepEqual(rigs.parts[key].instanceMatrix.array,parts[key]);

    const above = new Vector3().setFromMatrixPosition(mtx(bucket.primary)).add(new Vector3(0,2,0));
    const ray = new Raycaster(above,new Vector3(0,-1,0));
    settings.civicFxQuality = 'low'; render(low,state,{ isPaused: true, elapsedSec: 1234 });
    // Classic groups use the map's existing strategic hit target, not the
    // specialized model picker. No new visible piece intercepts either lookup.
    assert.equal(high.pickFormation(ray),low.pickFormation(ray));
    for (const piece of Object.values(rigs.parts)) assert.deepEqual(ray.intersectObject(piece),[]);

    let now = state.simulationTimeMs;
    function quiet(next) {
        now += 80;
        clock(state, now);
        settings.civicFxQuality = 'low'; render(low,state);
        settings.civicFxQuality = 'high'; assert.equal(next(),1);
        assert.equal(readPose(high),null);
        restEquals(high,low,'infantry');
    }
    quiet(() => render(high,state,{ humanFactionId: null }));
    settings.reducedMotion = 'true';
    quiet(() => render(high,state));
    delete settings.reducedMotion;
    // The renderer can receive an ownership update before the next mission tick.
    // Keep the Core journey real and running while validating the visual guard.
    quiet(() => render(high,state,{ territories: { ...state.territories, mid: { ...state.territories.mid, owner: 'red' } } }));
    assert.equal(state.totalWarSandbox.missions.byId[order.mission.id].status,'running');
    settings.civicFxQuality = 'low'; assert.equal(render(high,state,{ isPaused: true }),1);
    assert.equal(readPose(high),null);
    assert.equal(rigs.count,0);
    settings.civicFxQuality = 'high'; assert.equal(render(high,state,{ onlySpecialized: true }),0);
    assert.equal(render(low,state,{ onlySpecialized: true }),0);
    assert.equal(rigs.count,0);
    assert.equal(render(high,state,{ enabled: false }),0);
    clock(state, 24000);
    settings.civicFxQuality = 'low'; render(low,state);
    settings.civicFxQuality = 'high'; render(high,state);
    restEquals(high,low,'infantry');
    assert.equal(state.totalWarSandbox.missions.byId[order.mission.id].status,'completed');

    const retire = world('left',{ pixelSandboxEnabled: true });
    assert.equal(send(retire).ok,false,'same action is not smuggled into the pixel mode');
    assert.equal(render(high,retire),0);
    const other = world('right',{ type: V.SUPPLY_TRUCK });
    assert(send(other).ok);
    clock(other,80);
    clock(other,3700);
    assert.equal(render(high,other),1);
    assert.equal(high.buckets.support.assetId,A.SUPPORT);
    assert.equal(high.buckets.support.classicInfantryRig,undefined,'another ordinary ground bucket stays old');
});

test('replacing the display asset does not reuse the old travel bindings', t => {
    prefs(t);
    const registry = new ArtAssetRegistry(), layer = new WebglUnitsLayer({ assetRegistry: registry });
    t.after(() => { layer.dispose(); registry.dispose(); });
    const state = world('straight');
    assert(send(state).ok);
    for (let frame = 1; frame < 100; frame++) {
        clock(state, frame * 80);
        render(layer,state);
        if (readPose(layer)) break;
    }
    const old = layer.buckets.infantry.classicInfantryRig;
    assert(old?.count > 0);
    const unknown = createInfantrySquadBundle();
    delete unknown.primary.userData.classicInfantryTravel;
    assert(registry.registerRuntimeBundleOverride(A.INFANTRY,unknown));
    assert(Object.values(old.parts).every(piece => piece.parent === null), 'retired visual submeshes leave the scene');
    assert.equal(render(layer,state),1);
    assert.equal(layer.buckets.infantry.classicInfantryRig,undefined);
    assert.equal(readPose(layer),null);
    const bucket = layer.buckets.infantry;
    assert.deepEqual(mtx(bucket.primary).elements,mtx(bucket.secondary).elements);
    assert.deepEqual(mtx(bucket.primary).elements,mtx(bucket.accent).elements);
});

function drainToClassicDetail(layer, state) {
    assert(send(state).ok);
    for (let frame = 1; frame < 100; frame++) {
        clock(state, frame * 80);
        render(layer, state);
        if (readPose(layer)) return;
    }
    assert.fail('the original, operative procedural display must show a detail before swapping it');
}

test('real partial glTF importer preserves authored slots even when primary has the complete old binding', async t => {
    prefs(t);
    const registry = new ArtAssetRegistry(), layer = new WebglUnitsLayer({ assetRegistry: registry });
    t.after(() => { layer.dispose(); registry.dispose(); });
    const state = world('left');
    drainToClassicDetail(layer, state);
    const old = layer.buckets.infantry.classicInfantryRig;
    const fallback = registry.acquireGeometryBundle(A.INFANTRY);
    const scene = new Group();
    const material = new MeshBasicMaterial();
    const named = ['secondary','accent'];
    for (let i = 0; i < named.length; i++) {
        const mesh = new Mesh(new BoxGeometry(.13 + i * .12, .11, .2), material);
        mesh.name = 'slot_' + named[i];
        mesh.position.set(.2 - i * .3, .42 + .11 * i, -.14);
        scene.add(mesh);
    }
    const combined = extractGeometryBundleFromObject3D(scene, 'vehicle_tri', { assetId: A.INFANTRY, fallbackBundle: fallback });
    t.after(() => {
        material.dispose();
        for (const mesh of scene.children) mesh.geometry.dispose();
        for (const geometry of [...Object.values(fallback), ...Object.values(combined)]) geometry.dispose();
    });
    assert.equal(combined.primary.userData.classicInfantryTravel,true,'the stock primary was cloned by the real importer');
    assert.deepEqual(combined.primary.attributes.position.array,fallback.primary.attributes.position.array);
    for (const slot of named) {
        assert.notDeepEqual(combined[slot].attributes.position.array,fallback[slot].attributes.position.array,'authored ' + slot);
    }
    assert(registry.registerRuntimeBundleOverride(A.INFANTRY,combined,{ source: 'gltf' }));
    assert(Object.values(old.parts).every(piece => piece.parent === null),'no stale alternate meshes remain');
    let motionFrames = 0;
    for (let frame = 1; frame <= 16; frame++) {
        clock(state,state.simulationTimeMs + 80);
        assert.equal(render(layer,state),1);
        const actor = state.totalWarSandbox.entities.byId.squad;
        assert.equal(actor.territoryId,'start');
        if (layer._poseByUnitId.get('squad').isPhysicallyMoving) motionFrames++;
        const bucket = layer.buckets.infantry;
        const root = mtx(bucket.primary);
        const hidden = named.filter(slot => Math.abs(mtx(bucket[slot]).determinant()) < 1e-8);
        assert.deepEqual(hidden,[],'the live route must not hide authored vertices');
        for (const slot of named) {
            assert.equal(bucket[slot].count,1);
            assert.deepEqual(bucket[slot].geometry.attributes.position.array,combined[slot].attributes.position.array);
            assert.deepEqual(mtx(bucket[slot]).elements,root.elements);
        }
        assert.equal(bucket.classicInfantryRig,undefined);
        assert.equal(readPose(layer),null);
    }
    assert(motionFrames >= 8,'negative check observes genuine movement, not idle');

    await registry.applyManifestPatch({assets:{[A.INFANTRY]:{source:'procedural'}}},{loadExternalModels:false});
    assert(registry.usesBuiltInGeometry(A.INFANTRY),'restoring the original factory must requalify the whole bundle');
    let stockMotionReturned = false;
    for (let i = 0; i < 20; i++) {
        clock(state,state.simulationTimeMs + 80);
        render(layer,state);
        if (readPose(layer)) { stockMotionReturned = true; break; }
    }
    assert(stockMotionReturned && layer.buckets.infantry.classicInfantryRig?.count === 1);
});

test('generated classic hex voyages never show a bend opposite the visible root turn', t => {
    const settings = prefs(t);
    const owner = 'faction_1', from = 'sector_012', to = 'sector_022';
    const results = [];
    const stepMs = 1000 / 60;
    for (const [src, dest, conflictFrame] of [[from,to,479],[to,from,884]]) {
        const state = createInitialGameState([{name:'Sample',isHuman:true},{name:'Neighbour',isHuman:false}], {
            startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
            mapSeed: 'CLASSIC-TRAVEL-04', regionCount: 24, archetype: 'coastal_rim',
            pixelSandbox: false, frontierFounding: false,
        });
        const { campaignMap, territories, factions, tacticalTiles, totalWarSandbox: sandbox } = state;
        const actor = Object.values(sandbox.entities.byId)
            .find(entity => entity.factionId === owner && entity.territoryId === src && entity.type === U.INFANTRY);
        assert(actor && territories[dest]?.owner === owner);
        const order = createMissionFromCommandIntent(state,{ type: C.MOVE, factionId: owner, sourceTerritories: [src],
            targetTerritory: dest, entityPolicy: { entityIds: [actor.id], count: 1 } }, {nowMs: 0});
        assert(order.ok,order.errors?.join(' '));
        const firstTile = actor.tileId || campaignMap.regionsById[src].hubTileId;
        const endTile = campaignMap.regionsById[dest].hubTileId;
        const track = findLandHexPath(campaignMap,firstTile,endTile, {
            allowedPredicate: id => id === firstTile || id === endTile || tacticalTiles.ownerByTileId[id] === owner,
            preferRail: true, maxSteps: 64,
        });
        assert.equal(track?.length,5, 'the order follows the real hex detour');
        const high = new WebglUnitsLayer(), low = new WebglUnitsLayer();
        t.after(() => { high.dispose(); low.dispose(); });
        const counts = { hex: 0, bends: 0, aligned: 0, seen: new Set(), opposite: [], atConflict: null };
        for (let step = 0; step < 1600; step++) {
            const time = step * stepMs;
            clock(state,time);
            const mission = sandbox.missions.byId[order.mission.id];
            const input = { campaignMap, territories, sandbox, tacticalTiles, factions,
                humanFactionId: owner, elapsedSec: time / 1000, dt: stepMs / 1000 };
            const anchor = resolveFormationAnchorPlane(sandbox.entities.byId[actor.id],input);
            settings.civicFxQuality = 'high';
            const rendered = high.sync(input);
            settings.civicFxQuality = 'low';
            assert.equal(low.sync(input),rendered);
            assert.deepEqual(high.getSmoothedUnitWorldPos(actor.id),low.getSmoothedUnitWorldPos(actor.id),'display root is unchanged');
            if (anchor?.anchorTileId && mission.status === 'running') counts.hex++;
            const pose = high._poseByUnitId.get(actor.id);
            const sample = pose?.classicInfantryCursor?.sample;
            if (step === conflictFrame) counts.atConflict = {
                step, anchor: anchor?.anchorTileId, rootTurn: pose?.turnRate, progress: mission.progress,
                shown: sample?.score.id ?? null,
            };
            if (sample) {
                counts.seen.add(sample.score.id);
                if (sample.score.cue === 'bend') {
                    counts.bends++;
                    const direction = (sample.reflected ? -1 : 1) * pose.turnRate;
                    if (direction < -.32) counts.opposite.push([step,sample.score.id,direction]);
                    if (direction > .32) counts.aligned++;
                }
            }
            if (mission.status === 'completed') break;
        }
        assert.equal(sandbox.entities.byId[actor.id].territoryId,dest);
        assert(counts.hex >= 300);
        assert(counts.bends > 7 && counts.aligned > 3,'do not disable the whole bend family');
        assert(counts.atConflict?.anchor && Math.abs(counts.atConflict.rootTurn) > .32,'known disagreement was actually observed');
        results.push({ src,dest, ...counts });
    }
    t.diagnostic(JSON.stringify(results.map(({seen,opposite,...row}) => ({
        ...row, observed: seen.size, opposite: opposite.length, firstOpposite: opposite[0] ?? null,
    }))));
    for (const counts of results) {
        assert.deepEqual(counts.opposite,[],'no real bend sample may contradict a strong local turn');
        assert.equal(counts.atConflict.shown,null,'the reported real detour frame must preserve the old display');
    }
});

test('full imported art and runtime stock clones recover only on explicit procedural restore', async t => {
    prefs(t);
    for (const kind of ['full glTF','runtime copy']) {
        const registry = new ArtAssetRegistry();
        const stock = registry.acquireGeometryBundle(A.INFANTRY);
        const stockPositions = Object.fromEntries(single.map(slot => [slot,stock[slot].attributes.position.array.slice()]));
        assert(registry.usesBuiltInGeometry(A.INFANTRY));
        let authored = stock;
        if (kind === 'full glTF') {
            const scene = new Group(), material = new MeshBasicMaterial();
            for (const [i, slot] of single.entries()) {
                const mesh = new Mesh(new BoxGeometry(.3 + i * .1, .1, .18),material);
                mesh.name = 'slot_' + slot;
                mesh.position.set(.14 * i, .22 + .13 * i, 0);
                scene.add(mesh);
            }
            authored = extractGeometryBundleFromObject3D(scene,'vehicle_tri',{ assetId: A.INFANTRY, fallbackBundle: stock });
            for (const slot of single) assert.notDeepEqual(authored[slot].attributes.position.array,stock[slot].attributes.position.array);
            for (const mesh of scene.children) mesh.geometry.dispose();
            material.dispose();
        } else {
            assert(single.every(slot => authored[slot].userData.classicInfantryTravel === true));
            // A legitimate runtime copy can retain all markers but supply its
            // own local art as well as any descriptive source label.
            authored.secondary.translate(.025,.05,.014);
        }
        assert(registry.registerRuntimeBundleOverride(A.INFANTRY,authored,{ source: kind === 'full glTF' ? 'gltf' : 'procedural' }));
        assert.equal(registry.usesBuiltInGeometry(A.INFANTRY),false);
        // Construct *after* registration to also cover a cold layer that never
        // heard the replace event.
        const layer = new WebglUnitsLayer({ assetRegistry: registry });
        t.after(() => {
            layer.dispose(); registry.dispose();
            for (const geometry of new Set([...Object.values(stock),...Object.values(authored)])) geometry.dispose();
        });
        const state = world('right');
        assert(send(state).ok);
        let framesInMotion = 0;
        for (let i = 0; i < 90; i++) {
            clock(state,i*80);
            assert.equal(render(layer,state),1);
            const bucket = layer.buckets.infantry;
            assert.equal(bucket.classicInfantryRig,undefined,kind);
            assert.equal(readPose(layer) ?? null,null);
            if (!layer._poseByUnitId.get('squad').isPhysicallyMoving) continue;
            framesInMotion++;
            const root = mtx(bucket.primary);
            for (const slot of single) {
                assert.deepEqual(bucket[slot].geometry.attributes.position.array,authored[slot].attributes.position.array,slot+' '+kind);
                assert.deepEqual(mtx(bucket[slot]).elements,root.elements);
            }
        }
        assert(framesInMotion > 60,kind + ' really moved');

        const stillAuthored = layer.buckets.infantry.secondary.geometry;
        await registry.applyManifestPatch({unitPresentation:{[A.INFANTRY]:{animation:{}}}},{loadExternalModels:false});
        assert.equal(registry.usesBuiltInGeometry(A.INFANTRY),false,kind+' ordinary presentation changes retain authorship');
        assert.strictEqual(layer.buckets.infantry.secondary.geometry,stillAuthored);
        await registry.applyManifestPatch({assets:{[A.INFANTRY]:{source:'procedural'}}},{loadExternalModels:false});
        assert(registry.usesBuiltInGeometry(A.INFANTRY),kind+' explicit restore must regenerate original stock art');
        for (const slot of single) assert.deepEqual(layer.buckets.infantry[slot].geometry.attributes.position.array,stockPositions[slot]);
        let resumed = 0;
        for (let i=0;i<60;i++) {
            clock(state,state.simulationTimeMs+80);
            assert.equal(render(layer,state),1);
            if (readPose(layer) && layer.buckets.infantry.classicInfantryRig?.count === 1) resumed++;
        }
        assert(resumed > 20,kind+' stock motion resumed on the still-running authorized order');
        t.diagnostic(JSON.stringify({kind,customMovingFrames:framesInMotion,restoredActionFrames:resumed}));
    }
});
