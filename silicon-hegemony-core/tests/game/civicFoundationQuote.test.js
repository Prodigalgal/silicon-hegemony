import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { offsetInPlane } from '../../src/game/battlefield/navigation/planarCourse.js';
import { getBaseMapRaster, planeToGrid, withSandboxTerrainEdits, SOVEREIGNTY_CHUNK_W, SOVEREIGNTY_CHUNK_H, SOVEREIGNTY_CHUNKS_X } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { commitOwnerGridEdits, decodeOwnerGrid, getSlotForFaction } from '../../src/game/sovereignty/sovereigntyCodec.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { getSitePlacementFootprints } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { WORLD_SITE_KINDS as SITE } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { CIVIC_PLACEMENT_WAIT_MS, CIVIC_SITE_TYPES, previewCivicSite } from '../../src/engine/realtime/civilSandboxPlacement.js';

const OWNER = 'faction_1';
const TOOL = { kind: 'building', targetFactionId: OWNER, buildingType: SITE.GRANARY, placementMode: 'challenge' };
function fixture(t) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(buildProceduralCampaignGameState([{ name: 'Civic', isHuman: true }, { name: 'Neighbor', isHuman: false }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: true, regionCount: 44,
        archetype: 'continental', mapSeed: 'MOTOR-POOL-LOOP-01',
    }));
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.factions[OWNER].money = 5_000;
    return { state, engine, click(s, at, params = {}) {
        return engine.applySandboxInjection(s, { ...TOOL, ...params, planeX: at[0], planeY: at[1] });
    } };
}
function candidate(state, accept = () => true, tool = TOOL) {
    const homes = Object.values(state.worldSites.byId).filter(s => s.ownerFactionId === OWNER && s.kind === SITE.CITY);
    for (const home of homes) {
        for (const distance of [36, 52, 64, 80, 104]) {
            for (let i = 0; i < 24; i++) {
                const point = offsetInPlane([home.planeX, home.planeY], i * Math.PI / 12, distance);
                const quote = previewCivicSite(state, tool, OWNER, point);
                if (quote.ok && accept(quote, point)) return { quote, point };
            }
        }
    }
    assert.fail('No appropriate real civic site proposal on deterministic terrain');
}
const actions = state => ({
    money: state.factions[OWNER].money,
    cooldown: state.factions[OWNER].sandboxCivilPlacementReadyAtMs ?? null,
    siteIds: Object.keys(state.worldSites.byId).sort(),
});

test('fresh civic foundation keeps quoted anchor and model, and entering an old facility never buys an upgrade', t => {
    const { state, click } = fixture(t);
    const { quote, point } = candidate(state);
    const timeOnly = { ...state, simulationTimeMs: 200 };
    assert.deepEqual(previewCivicSite(timeOnly, TOOL, OWNER, point), quote);
    assert.ok(quote.footprints.every(polygon => polygon.length >= 3));
    const placed = click(state, point, { civicQuoteKey: quote.quoteKey });
    const feedback = placed.lastSandboxFeedback;
    assert.equal(feedback.ok, true, JSON.stringify(feedback));
    assert.equal(feedback.siteId, quote.siteId);
    assert.deepEqual(feedback.anchor, quote.point);
    assert.equal(feedback.cost, quote.cost);
    const site = placed.worldSites.byId[feedback.siteId];
    assert.deepEqual([site.planeX, site.planeY, site.status, site.level], [...quote.point, 'constructing', 1]);
    assert.equal(getSitePlacementFootprints(site, { campaignMap: placed.campaignMap, eraIndex: site.eraTier }).length, quote.footprints.length);
    const later = { ...placed, simulationTimeMs: CIVIC_PLACEMENT_WAIT_MS };
    const duplicates = click(later, quote.point);
    assert.equal(duplicates.lastSandboxFeedback.reason, 'construction_pending');
    assert.deepEqual(actions(duplicates), actions(later));

    const opened = { ...later, worldSites: { ...later.worldSites, byId: { ...later.worldSites.byId,
        [site.id]: { ...site, status: 'operational', hp: site.maxHp, buildProgress: 1 } } } };
    assert.equal(previewCivicSite(opened, TOOL, OWNER, quote.point).reason, 'site_exists');
    const existing = click(opened, quote.point);
    assert.equal(existing.lastSandboxFeedback.reason, 'site_exists');
    assert.equal(existing.worldSites.byId[site.id].level, 1);
    assert.deepEqual(actions(existing), actions(opened));
});

test('a newly flooded foundation cell invalidates the old quote even while its original click and anchor remain dry', t => {
    const { state, click } = fixture(t);
    const raster = getBaseMapRaster(state.campaignMap);
    const cell = point => {
        const [x,y] = planeToGrid(...point, raster.width, raster.height);
        return y * raster.width + x;
    };
    let floodedCell;
    const { quote, point } = candidate(state, (candidateQuote, at) => {
        const [ax, ay] = candidateQuote.point;
        const occupied = candidateQuote.footprints.flat().map(([x,y])=>cell([ax+(x-ax)*.88,ay+(y-ay)*.88]));
        floodedCell = occupied.find(idx => idx !== cell(candidateQuote.point) && idx !== cell(at) && raster.regionGrid[idx] >= 0);
        return floodedCell !== undefined;
    });
    const regionId = querySovereigntyAtPlane(state, ...quote.point).regionId;
    const wetMap=withSandboxTerrainEdits(state.campaignMap, {
        ...(state.campaignMap.sandboxTerrainByCell ?? {}), [floodedCell]: { kind: 'water', regionId },
    });
    const changed = { ...state, campaignMap: wetMap };
    assert.equal(getBaseMapRaster(wetMap).regionGrid[floodedCell], -1);
    const rejected = click(changed, point, { civicQuoteKey: quote.quoteKey });
    assert.equal(rejected.lastSandboxFeedback.reason, 'stale_quote', JSON.stringify(rejected.lastSandboxFeedback));
    assert.deepEqual(actions(rejected), actions(changed));
    const nextQuote = previewCivicSite(changed, TOOL, OWNER, point);
    if (nextQuote.ok) assert.notDeepEqual(nextQuote.point, quote.point, 'cannot pave a partial edge over water');
});

test('a newly occupied farm footprint never gets bulldozed by a stale or refreshed civic quote', t => {
    const { state, click } = fixture(t);
    const { quote, point } = candidate(state);
    const [planeX, planeY] = quote.point;
    const fieldId = 'quote-test-working-field';
    const farmland = { id: fieldId, kind: SITE.FARMLAND, level: 1, status: 'operational',
        ownerFactionId: OWNER, planeX, planeY, regionId: querySovereigntyAtPlane(state, ...quote.point).regionId, hp: 100 };
    const occupied = { ...state, worldSites: { ...state.worldSites, structureRevision: state.worldSites.structureRevision + 1,
        byId: { ...state.worldSites.byId, [fieldId]: farmland } } };
    const rejected = click(occupied, point, { civicQuoteKey: quote.quoteKey });
    assert.equal(rejected.lastSandboxFeedback.reason, 'stale_quote');
    assert.deepEqual(actions(rejected), actions(occupied));
    const refreshed = previewCivicSite(occupied, TOOL, OWNER, point);
    if (refreshed.ok) {
        assert.notDeepEqual(refreshed.point, quote.point);
        const built = click(occupied, point, { civicQuoteKey: refreshed.quoteKey });
        assert.equal(built.lastSandboxFeedback.ok, true, JSON.stringify(built.lastSandboxFeedback));
        assert.deepEqual(built.lastSandboxFeedback.anchor, refreshed.point);
        assert.deepEqual(built.worldSites.byId[fieldId], farmland);
    }
});

test('approved center land does not authorize the facility to overhang another owner’s ground', t => {
    const { state, click } = fixture(t);
    const field = state.sovereigntyField;
    const grid = decodeOwnerGrid(field);
    const slot = getSlotForFaction(field, OWNER);
    const cell = point => {
        const [x,y]=planeToGrid(...point,field.width,field.height);
        return y * field.width + x;
    };
    let target;
    const { quote, point } = candidate(state, (q, at) => {
        const [ax, ay] = q.point;
        target = q.footprints.flat().map(([x,y])=>cell([ax+(x-ax)*.91, ay+(y-ay)*.91]))
            .find(idx => idx !== cell(q.point) && idx !== cell(at) && grid[idx] === slot);
        return target !== undefined;
    });
    const neighbor = 'faction_2';
    const other = getSlotForFaction(field, neighbor);
    assert.ok(other > 0);
    const transferredGrid = grid.slice();
    transferredGrid[target] = other;
    const changed = { ...state };
    const x = target % field.width, y = Math.floor(target / field.width);
    const chunk = Math.floor(y / SOVEREIGNTY_CHUNK_H) * SOVEREIGNTY_CHUNKS_X + Math.floor(x / SOVEREIGNTY_CHUNK_W);
    commitOwnerGridEdits(changed, transferredGrid, new Set([chunk]));
    assert.equal(querySovereigntyAtPlane(changed, ...point).ownerFactionId, OWNER);
    assert.equal(querySovereigntyAtPlane(changed, ...quote.point).ownerFactionId, OWNER);
    assert.equal(querySovereigntyAtPlane(changed, (x+.5)/field.width, (y+.5)/field.height).ownerFactionId, neighbor);
    const rejected = click(changed, point, { civicQuoteKey: quote.quoteKey });
    assert.equal(rejected.lastSandboxFeedback.reason, 'stale_quote');
    assert.deepEqual(actions(rejected), actions(changed));
    const next = previewCivicSite(changed, TOOL, OWNER, point);
    if (next.ok) assert.notDeepEqual(next.point, quote.point);
});

test('every existing paid civic site category can still start normal material-backed construction', t => {
    for (const kind of CIVIC_SITE_TYPES) {
        const { state, click } = fixture(t);
        const tool = { ...TOOL, buildingType: kind };
        const { quote, point } = candidate(state, () => true, tool);
        const placed = click(state, point, { buildingType: kind, civicQuoteKey: quote.quoteKey });
        const feedback = placed.lastSandboxFeedback;
        assert.equal(feedback.ok, true, JSON.stringify({ kind, feedback }));
        assert.equal(feedback.cost, quote.cost);
        const site = placed.worldSites.byId[feedback.siteId];
        assert.equal(site.kind, kind);
        assert.equal(site.status, 'constructing');
        assert.ok(site.materialsRequired > 0);
        assert.deepEqual([site.planeX, site.planeY], quote.point);
    }
});
