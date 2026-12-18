import test from 'node:test';
import assert from 'node:assert/strict';
import { Color, Matrix4 } from 'three';
import { WebglUnitsLayer } from '../../src/map-webgl3d/webglUnitsLayer.js';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { TACTICAL_UNIT_ASSET_IDS as ASSET } from '../../src/assets/artAssetContracts.js';

const id = 'carrier-a', type = 'heavy_event_carrier';
const home = { id: 'home', planeX: 0.5, planeY: 0.5, bounds: { minX: .42, minY: .42, maxX: .58, maxY: .58 } };
const world = {
    campaignMap: { regionsById: { home }, adjacencyById: { home: [] } },
    territories: { home: { owner: 'blue' } }, factions: { blue: { color: '#285fac' } },
    humanFactionId: 'blue', onlySpecialized: true, regionElevById: { home: 0 }, isPaused: true,
};
const unit = { id, type, category: 'vehicle', factionId: 'blue', territoryId: 'home', state: 'idle',
    hp: 260, maxHp: 260, spatial: { planeX: .51, planeY: .50 },
    metadata: { formationBranch: type, physicalUnit: true, gameUsesLeft: 1, gameChargeVersion: 0, producedAtMs: 1000 } };

function frame(layer, ent = unit, options = {}) {
    return layer.sync({ ...world, ...options, sandbox: {
        entities: { byId: { [id]: ent } }, missions: { byId: {} },
    } });
}
function matrix(layer, part = 'primary') {
    const result = new Matrix4();
    layer.buckets[type][part].getMatrixAt(0, result);
    return result;
}
function useTier(t) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const dataset = { civicFxQuality: 'high' };
    Object.defineProperty(globalThis, 'document', { value: { documentElement: { dataset } }, configurable: true });
    t.after(() => { if (prior) Object.defineProperty(globalThis, 'document', prior); else delete globalThis.document; });
    return dataset;
}

test('the marker disappears on use, reappears on refill, and does not replay after a cold load', (t) => {
    useTier(t);
    const layer = new WebglUnitsLayer({ assetRegistry: new ArtAssetRegistry() });
    const sim = { simTimeSec: 0 };
    const sync = (ent, options = {}) => frame(layer, ent, { battlefieldSim: sim, ...options });
    try {
        const tint = () => { const c = new Color(); layer.buckets[type].primary.getColorAt(0, c); return c.toArray(); };
        assert.equal(sync(unit), 1);
        const model = layer.buckets[type];
        assert.equal(model.assetId, ASSET.BOARD_EVENT_CARRIER);
        assert.equal(model.accent.geometry.userData.isBoardCounter, true);
        const before = matrix(layer);
        assert.ok(matrix(layer, 'accent').determinant() > 0);
        const spent = { ...unit, metadata: { ...unit.metadata, gameUsesLeft: 0, gameChargeVersion: 1 } };
        const preTint = tint();
        assert.equal(sync(spent, { isPaused: false, dt: 0.05 }), 1);
        assert.notDeepEqual(tint(), preTint, 'one local confirmation on the real 1→0 transition');
        assert.equal(matrix(layer, 'accent').determinant(), 0);
        assert.deepEqual(matrix(layer).elements, before.elements);
        assert.ok(matrix(layer, 'secondary').determinant() > 0);
        for (let i = 0; i < 16; ++i) sync(spent, { isPaused: false, dt: 0.06 });
        assert.deepEqual(tint(), preTint, 'no repeat cue after expiry');

        const refilled = { ...unit, metadata: { ...unit.metadata, gameChargeVersion: 2 } };
        sync(refilled, { isPaused: false });
        assert.ok(matrix(layer, 'accent').determinant() > 0, 'refill shows the same single counter again');
        assert.deepEqual(matrix(layer).elements, before.elements);
        assert.deepEqual(tint(), preTint, 'refill is not a use cue');
        const anotherSave = { ...spent, metadata: { ...spent.metadata, gameChargeVersion: 3 } };
        assert.equal(sync(anotherSave, { isPaused: false, battlefieldSim: { simTimeSec: 0 } }), 1);
        assert.equal(matrix(layer, 'accent').determinant(), 0);
        assert.deepEqual(tint(), preTint, 'same UID from a new loader session does not replay consumption');
        assert.equal(sync(spent, { humanFactionId: 'other', visibleTileIds: new Set(), visibleTerritoryIds: new Set() }), 0);
    } finally {
        layer.dispose();
    }
});

test('measured travel adds a cosmetic chassis accent, but not while stationary or in reduced motion', (t) => {
    const preferences = useTier(t);
    const high = new WebglUnitsLayer({ assetRegistry: new ArtAssetRegistry() });
    const quiet = new WebglUnitsLayer({ assetRegistry: new ArtAssetRegistry() });
    const sim = { simTimeSec: 0 };
    const options = { isPaused: false, dt: .05, battlefieldSim: sim };
    const pose = () => high._poseByUnitId.get(id);
    const draw = (entity) => {
        preferences.reducedMotion = 'false';
        frame(high, entity, options);
        preferences.reducedMotion = 'true';
        frame(quiet, entity, options);
    };
    try {
        for (let step = 0; step <= 20; ++step) {
            sim.simTimeSec = step * .05;
            draw(unit);
            assert.equal(pose().shownDetailId, null, 'unchanged parked poses must not manufacture a cue');
            assert.deepEqual(matrix(high).elements, matrix(quiet).elements);
        }
        const samples = new Set();
        let checkedPause = false;
        for (let step = 1; step <= 80; ++step) {
            sim.simTimeSec = 1 + step * .05;
            const moved = { ...unit, spatial: { planeX: .51 + Math.min(18, step) * .0004, planeY: .50 } };
            draw(moved);
            assert.equal(quiet._poseByUnitId.get(id).shownDetailId, null, 'reduced motion may not add secondary movement');
            const highMatrix = matrix(high), lowMatrix = matrix(quiet);
            assert.deepEqual(highMatrix.elements.slice(12), lowMatrix.elements.slice(12), 'both occupy the same map point');
            if (pose().shownDetailId && highMatrix.elements.slice(0, 12).some((v, index) => Math.abs(v - lowMatrix.elements[index]) > 1e-6)) {
                samples.add(pose().shownDetailCue);
                if (!checkedPause) {
                    preferences.reducedMotion = 'false';
                    frame(high, moved, { ...options, isPaused: true });
                    assert.deepEqual(matrix(high).elements, highMatrix.elements, 'pausing freezes the current display pose');
                    checkedPause = true;
                }
            }
        }
        assert.ok(samples.has('start'), 'real spatial snapshots should trigger a visible start accent');
        assert.ok(samples.has('stop') || samples.has('hardStop'), 'coming to a halt should trigger a visible settle');
        assert.ok(checkedPause);
        t.diagnostic('observed render cues: ' + Array.from(samples).join(', '));
    } finally {
        high.dispose();
        quiet.dispose();
    }
});
