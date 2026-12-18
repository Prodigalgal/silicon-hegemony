import test from 'node:test';
import assert from 'node:assert/strict';
import { Color, Matrix4 } from 'three';
import { WebglUnitsLayer } from '../../src/map-webgl3d/webglUnitsLayer.js';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { TACTICAL_UNIT_ASSET_IDS as ASSET } from '../../src/assets/artAssetContracts.js';

test('map displays the manufactured game piece, removes only its visible charge, and still respects fog', () => {
    const layer = new WebglUnitsLayer({ assetRegistry: new ArtAssetRegistry() });
    try {
        const id = 'carrier-a', type = 'heavy_event_carrier';
        const home = { id: 'home', planeX: 0.5, planeY: 0.5, bounds: { minX: .42, minY: .42, maxX: .58, maxY: .58 } };
        const world = {
            campaignMap: { regionsById: { home }, adjacencyById: { home: [] } },
            territories: { home: { owner: 'blue' } }, factions: { blue: { color: '#285fac' } },
            humanFactionId: 'blue', onlySpecialized: true, regionElevById: { home: 0 }, isPaused: true,
        };
        const unit = { id, type, category: 'vehicle', factionId: 'blue', territoryId: 'home', state: 'idle', hp: 260,
            maxHp: 260, spatial: { planeX: .51, planeY: .50 },
            metadata: { formationBranch: type, physicalUnit: true, gameUsesLeft: 1 } };
        const sync = (ent, overrides = {}) => layer.sync({ ...world, ...overrides, sandbox: {
            entities: { byId: { [id]: ent } }, missions: { byId: {} },
        } });
        const matrix = (part) => { const m = new Matrix4(); layer.buckets[type][part].getMatrixAt(0, m); return m; };
        const tint = () => { const c = new Color(); layer.buckets[type].primary.getColorAt(0, c); return c.toArray(); };
        assert.equal(sync(unit), 1);
        const model = layer.buckets[type];
        assert.equal(model.assetId, ASSET.BOARD_EVENT_CARRIER);
        assert.equal(model.accent.geometry.userData.isBoardCounter, true);
        const before = matrix('primary');
        assert.ok(matrix('accent').determinant() > 0);
        const spent = { ...unit, metadata: { ...unit.metadata, gameUsesLeft: 0 } };
        const preTint = tint();
        assert.equal(sync(spent, { isPaused: false, dt: 0.05 }), 1);
        assert.notDeepEqual(tint(), preTint, 'one local confirmation on the real 1→0 transition');
        assert.equal(matrix('accent').determinant(), 0);
        assert.deepEqual(matrix('primary').elements, before.elements);
        assert.ok(matrix('secondary').determinant() > 0);
        for (let i = 0; i < 16; ++i) sync(spent, { isPaused: false, dt: 0.06 });
        assert.deepEqual(tint(), preTint, 'no repeat cue after expiry, or when loading a spent unit');
        assert.equal(sync(spent, { humanFactionId: 'other', visibleTileIds: new Set(), visibleTerritoryIds: new Set() }), 0);
    } finally {
        layer.dispose();
    }
});
