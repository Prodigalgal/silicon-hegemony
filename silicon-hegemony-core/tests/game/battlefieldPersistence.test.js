import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { IMPACT_MATERIALS, IMPACT_SURFACES } from '../../src/game/battlefield/projectilePool.js';
import {
    disposeBattlefieldSimulation,
    getBattlefieldSimulation,
    snapshotBattlefieldForState,
} from '../../src/game/battlefield/battlefieldRegistry.js';
import { humanCareSnapshot, recordHumanCareCost } from '../../src/game/battlefield/simulation/humanCostLedger.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { computeGameStateDelta } from '../../src/services/client/gameStateDelta.js';
import { buildOnlineGameState } from '../../src/services/client/online/onlineGameSync.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave, remoteDeltasApplied, remoteStateSynced } from '../../src/store/gameSlice.js';

function createGame(engine, mapSeed) {
    return engine.initializeState(createInitialGameState([
        { name: 'Host', isHuman: true },
        { name: 'Guest', isHuman: true },
    ], { startMode: 'PROCEDURAL_CAMPAIGN', regionCount: 48, mapSeed, startingEra: ERA_IDS.ANCIENT }));
}

function acrossWire(value) {
    return JSON.parse(JSON.stringify(value));
}

test('战场存档隔离旧实例，并恢复新单位、在途弹道与道路磨损', () => {
    const game = createGame(new RealtimeSimulationEngine(), 'BATTLEFIELD-SAVE');
    const sim = getBattlefieldSimulation(game.battlefieldSessionId);
    const city = Object.values(game.worldSites.byId).find((site) => site.ownerFactionId === 'faction_1');
    const index = sim.spawnUnit({
        factionId: 'faction_1', role: BATTLEFIELD_ROLES.ARTILLERY, eraIndex: 1,
        x: city.planeX, y: city.planeY, campaignMap: game.campaignMap,
    });
    assert.ok(index >= 0);
    const uid = sim.unitUid[index];
    const savedX = sim.x[index];
    const projectile = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARTILLERY, factionIdx: sim.factionIdx[index], attackerIdx: index,
        startX: savedX, startY: sim.y[index], targetX: savedX + 0.06, targetY: sim.y[index], unitEra: 1,
    });
    assert.ok(projectile >= 0);
    const impact = sim.projectiles.spawnImpact({
        x: savedX, y: sim.y[index], surface: IMPACT_SURFACES.STRUCTURE, material: IMPACT_MATERIALS.WOOD, normalYaw: -0.75,
    });
    sim.footpathWear[1234] = 12;
    sim.footpathRevision += 1;
    const saved = acrossWire(buildSavePayload({ state: { game: { game } } }));
    sim.moveUnitForSandbox(index, savedX + 0.015, sim.y[index]);

    const warm = gameReducer(undefined, gameLoadedFromSave(saved)).game;
    assert.notEqual(warm.battlefieldSessionId, game.battlefieldSessionId);
    assert.equal(getBattlefieldSimulation(warm.battlefieldSessionId).x[index], savedX);
    assert.notEqual(sim.x[index], savedX);
    disposeBattlefieldSimulation(game.battlefieldSessionId);
    disposeBattlefieldSimulation(warm.battlefieldSessionId);

    const cold = gameReducer(undefined, gameLoadedFromSave(saved)).game;
    const restored = getBattlefieldSimulation(cold.battlefieldSessionId);
    assert.equal(restored.findUnitIdxByUid(uid), index);
    assert.equal(restored.projectiles.alive[projectile], 1);
    assert.equal(restored.projectiles.impMaterial[impact], IMPACT_MATERIALS.WOOD);
    assert.equal(restored.projectiles.impNormalYaw[impact], -0.75);
    assert.equal(restored.footpathWear[1234], 12);
    assert.deepEqual(snapshotBattlefieldForState(cold), saved.battlefield);
    disposeBattlefieldSimulation(cold.battlefieldSessionId);

    delete saved.battlefield.projectiles.buffers.impMaterial;
    delete saved.battlefield.projectiles.buffers.impNormalYaw;
    const older = gameReducer(undefined, gameLoadedFromSave(saved)).game;
    const olderPool = getBattlefieldSimulation(older.battlefieldSessionId).projectiles;
    assert.equal(olderPool.impAlive[impact], 1);
    assert.equal(olderPool.impMaterial[impact], IMPACT_MATERIALS.UNSPECIFIED);
    assert.ok(Number.isNaN(olderPool.impNormalYaw[impact]));
    disposeBattlefieldSimulation(older.battlefieldSessionId);
});

test('联机首帧、增量和房主接管恢复同一份单位与刷地状态', () => {
    const engine = new RealtimeSimulationEngine();
    const host = createGame(engine, 'BATTLEFIELD-SYNC');
    const initial = buildOnlineGameState(host);
    const raster = getBaseMapRaster(host.campaignMap);
    const cell = raster.regionGrid.findIndex((region, index) => region >= 0 && !raster.mountainMask[index]
        && raster.seaDist[index] >= 4 && index % raster.width > 10);
    assert.ok(cell >= 0);
    const edited = engine.applySandboxInjection(host, {
        kind: 'world_edit', action: 'paint_terrain', terrainKind: 'forest', radius: 1.5,
        planeX: ((cell % raster.width) + 0.5) / raster.width,
        planeY: (Math.floor(cell / raster.width) + 0.5) / raster.height,
    });
    const next = buildOnlineGameState(engine.advanceSimulation(edited, 1000));
    const delta = acrossWire(computeGameStateDelta(initial, next));
    assert.ok(delta.campaignMap && delta.battlefieldSnapshot);
    disposeBattlefieldSimulation(host.battlefieldSessionId);

    const guest = gameReducer(undefined, remoteStateSynced({ game: acrossWire(initial) }));
    assert.ok(getBattlefieldSimulation(guest.game.battlefieldSessionId).activeCount > 0);
    const patched = gameReducer(guest, remoteDeltasApplied({ delta })).game;
    const replica = getBattlefieldSimulation(patched.battlefieldSessionId);
    assert.equal(replica.advanceRenderFrame(0.1, patched), 0);
    assert.deepEqual(snapshotBattlefieldForState(patched, { includePrivateHistory: false }), next.battlefieldSnapshot);
    assert.deepEqual(patched.campaignMap.sandboxTerrainByCell, next.campaignMap.sandboxTerrainByCell);

    const resumed = gameReducer(undefined, remoteStateSynced({
        game: acrossWire(initial), trailingDeltas: [{ delta }], authoritative: true,
    })).game;
    const newHost = getBattlefieldSimulation(resumed.battlefieldSessionId);
    assert.deepEqual(resumed.campaignMap.sandboxTerrainByCell, next.campaignMap.sandboxTerrainByCell);
    assert.deepEqual(snapshotBattlefieldForState(resumed, { includePrivateHistory: false }), next.battlefieldSnapshot);
    assert.ok(newHost.advance(0.1, resumed, { deferStateWrites: true }) > 0);
    disposeBattlefieldSimulation(resumed.battlefieldSessionId);
});

test('public snapshot boundary keeps legal terrain deltas and host takeover without local private history', t => {
    const engine = new RealtimeSimulationEngine();
    const host = createGame(engine, 'CIVIC-PRIVACY-WIRE');
    const session = host.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(session));
    const sim = getBattlefieldSimulation(session);
    const territory = Object.values(host.territories).find(row => row.owner === 'faction_1');
    assert.ok(territory);
    assert.ok(recordHumanCareCost(sim, 'faction_1', territory.id, { admissionFood: 7 }));
    host.aiDecisionRecords = { 'synthetic-civic-review': {
        id: 'synthetic-civic-review', factionId: 'faction_1', reasoningSummary: 'shared progress',
        civicReview: { reason: 'local-only-fixture' },
    } };
    const privateSaved = acrossWire(buildSavePayload({ state: { game: { game: host } } }));
    assert.equal(privateSaved.battlefield.state.maps.humanCostByFaction[0][1].totals.admissionFood, 7);
    assert.equal(privateSaved.game.aiDecisionRecords['synthetic-civic-review'].civicReview.reason, 'local-only-fixture');

    const initial = acrossWire(buildOnlineGameState(host));
    assert.equal(Object.hasOwn(initial.battlefieldSnapshot.state.maps, 'humanCostByFaction'), false);
    assert.equal(initial.aiDecisionRecords['synthetic-civic-review'].civicReview, undefined);
    assert.equal(initial.aiDecisionRecords['synthetic-civic-review'].reasoningSummary, 'shared progress');

    const raster = getBaseMapRaster(host.campaignMap);
    const cell = raster.regionGrid.findIndex((region, index) => region >= 0 && !raster.mountainMask[index]
        && raster.seaDist[index] >= 4 && index % raster.width > 10);
    assert.ok(cell >= 0);
    const changed = engine.applySandboxInjection(host, {
        kind: 'world_edit', action: 'paint_terrain', terrainKind: 'forest', radius: 1.5,
        planeX: ((cell % raster.width) + 0.5) / raster.width,
        planeY: (Math.floor(cell / raster.width) + 0.5) / raster.height,
    });
    assert.ok(changed.lastSandboxFeedback.ok);
    assert.ok(recordHumanCareCost(sim, 'faction_1', territory.id, { admissionFood: 5 }));
    const updated = acrossWire(buildOnlineGameState(changed));
    const delta = acrossWire(computeGameStateDelta(initial, updated));
    assert.ok(delta.campaignMap && delta.battlefieldSnapshot);
    assert.doesNotMatch(JSON.stringify(delta), /humanCostByFaction|civicReview|local-only-fixture/);

    disposeBattlefieldSimulation(session);
    const joined = gameReducer(undefined, remoteStateSynced({ game: initial }));
    const patched = gameReducer(joined, remoteDeltasApplied({ delta })).game;
    assert.deepEqual(patched.campaignMap.sandboxTerrainByCell, updated.campaignMap.sandboxTerrainByCell);
    assert.equal(getBattlefieldSimulation(session).humanCostByFaction.size, 0);
    assert.deepEqual(snapshotBattlefieldForState(patched, { includePrivateHistory: false }), updated.battlefieldSnapshot);

    const takenOver = gameReducer(undefined, remoteStateSynced({
        game: initial, trailingDeltas: [{ delta }], authoritative: true,
    })).game;
    assert.equal(getBattlefieldSimulation(session).humanCostByFaction.size, 0);
    assert.equal(takenOver.aiDecisionRecords['synthetic-civic-review'].civicReview, undefined);
    assert.deepEqual(buildOnlineGameState(takenOver).battlefieldSnapshot, updated.battlefieldSnapshot);
    t.diagnostic('private in-memory save: 7; private history and review absent from public join, delta and takeover; terrain preserved');
});

test('private local care projection respects the current owning faction and suppresses revoked district history', t => {
    const engine = new RealtimeSimulationEngine();
    const state = createGame(engine, 'CIVIC-PRIVACY-LOCAL');
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const own = Object.values(state.territories).find(row => row.owner === 'faction_1');
    const peer = Object.values(state.territories).find(row => row.owner === 'faction_2');
    assert.ok(own && peer);
    assert.ok(recordHumanCareCost(sim, 'faction_1', own.id, { admissionFood: 7 }));
    assert.ok(recordHumanCareCost(sim, 'faction_2', peer.id, { admissionFood: 23 }));
    assert.equal(humanCareSnapshot(sim, state, 'faction_1', own.id).admissionFood, 7);
    assert.equal(humanCareSnapshot(sim, state, 'faction_1', peer.id), null);
    assert.equal(humanCareSnapshot(sim, state, 'faction_1').regions[peer.id], undefined);

    const switched = { ...state, territories: { ...state.territories, [own.id]: { ...own, owner: 'faction_2' } } };
    assert.equal(humanCareSnapshot(sim, switched, 'faction_1', own.id), null);
    const ownerView = humanCareSnapshot(sim, switched, 'faction_1');
    assert.equal(ownerView.regions[own.id], undefined);
    assert.ok(ownerView.recent.every(row => row.territoryId !== own.id));
    assert.equal(humanCareSnapshot(sim, switched, 'faction_2', own.id).admissionFood, 0);
    assert.equal(sim.humanCostByFaction.get('faction_1').regions[own.id].admissionFood, 7);
    assert.equal(humanCareSnapshot({ ...sim, isRemoteReplica: true }, state, 'faction_1'), null);
});
