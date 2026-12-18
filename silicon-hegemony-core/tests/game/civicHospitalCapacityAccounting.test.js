import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { humanCareSnapshot, regionalMedicalPriority } from '../../src/game/battlefield/simulation/humanCostLedger.js';
import { operationalHospital } from '../../src/game/battlefield/simulation/medicalAdmissionCommitments.js';
import { recommendStrategicObjectives } from '../../src/ai/strategy/planning/strategicObjectiveRecommendations.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave, setPaused } from '../../src/store/gameSlice.js';

const owner = 'faction_1';

function coldCareDistrict(t, clinicFlags, waiting) {
    const engine = new RealtimeSimulationEngine();
    const start = createInitialGameState([{ name: 'Town', isHuman: true }, { name: 'Partner', isHuman: false }], {
        startMode: 'PROCEDURAL_CAMPAIGN', mapSeed: 'MOTOR-POOL-LOOP-01', archetype: 'continental',
        regionCount: 44, startingEra: 'modern', frontierFounding: true, pixelSandbox: true,
    });
    start.battlefieldSessionId = 'bf_civic_capacity_fixture';
    start.turnSeed = 405021;
    let state = engine.initializeState(start);
    const initialSession = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(initialSession));
    const sim = getBattlefieldSimulation(initialSession);
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    const city = Object.values(state.worldSites.byId).find(s => s.kind === 'city' && s.ownerFactionId === owner);
    assert.ok(city);
    const district = city.regionId;
    const town = state.totalWarSandbox.settlements.byId['settlement:' + district];
    Object.assign(town.storage, { medicine: 0, food: 64 });
    const ids = clinicFlags.map((flags, n) => {
        const pos = findNonOverlappingSiteSpot(state, { factionId: owner, kind: 'hospital',
            desiredX: city.planeX + (n ? -.025 : .025), desiredY: city.planeY + .01,
            existingSites: state.worldSites.byId, startRingWorld: .1, maxRingWorld: 6, ringStepWorld: .25,
            acceptSpot: (x,y) => querySovereigntyAtPlane(state,x,y).regionId === district });
        assert.ok(pos, 'valid hospital site');
        const result = constructWorldSiteAtPoint(state, { factionId: owner, kind: 'hospital',
            planeX: pos[0], planeY: pos[1], chargeCost: false, immediateOperational: true });
        assert.equal(result.ok, true, result.error);
        assert.equal(result.site.regionId, district);
        Object.assign(result.site, flags);
        return result.site.id;
    });
    // Synthetic cold-save input. Do not submit a personal aid order in strategic mode.
    for (let n = 0; n < waiting; n++) {
        const i = sim.spawnUnit({ factionId: owner, role: ROLE.CIVILIAN, x: city.planeX, y: city.planeY,
            campaignMap: state.campaignMap, exactPosition: true, ignoreFactionLimit: true });
        assert.ok(i >= 0);
        sim.medicalWoundsByUnit.set(i, { uid: sim.unitUid[i], requested: true, stabilized: true,
            fieldKit: 0, bleedPerSec: 0, requestSec: 0 });
    }
    const slot = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: state } } })));
    disposeBattlefieldSimulation(initialSession);
    state = gameReducer(gameReducer(undefined, gameLoadedFromSave(slot)), setPaused(false)).game;
    const restoredSession = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(restoredSession));
    state = engine.advanceSimulation(state, 50);
    const loaded = getBattlefieldSimulation(restoredSession);
    assert.ok(loaded.simTimeSec > 0, 'authority advanced the restored game');
    const snapshot = humanCareSnapshot(loaded,state,owner,district);
    assert.equal(snapshot.aid.waiting + snapshot.aid.waitingAdmission, waiting, 'original care queue');
    const clinic = snapshot.clinics[district];
    const recommendations = recommendStrategicObjectives(state,owner,{}, { homelandThreats: [], ownTotals: {} });
    const medicine = recommendations.find(g => g.territoryId === district && g.resourceType === 'medicine');
    const hospital = recommendations.find(g => g.territoryId === district && g.siteKind === 'hospital');
    const active = ids.filter(id => operationalHospital(state.worldSites.byId[id])).length;
    assert.equal(clinic.medicine, 0);
    assert.equal(clinic.food, 64);
    return { active, clinic, supply: regionalMedicalPriority(loaded,state,owner), medicine, hospital };
}

for (const flags of [{ disabled: true }, { operational: false }]) {
    test('offline clinic reports no capacity or medicine target after a cold load: ' + Object.keys(flags)[0], t => {
        const { active, clinic, supply, medicine, hospital } = coldCareDistrict(t,[flags],2);
        assert.equal(active, 0);
        assert.deepEqual([clinic.open, clinic.beds], [0,0]);
        assert.equal(supply, null);
        assert.equal(medicine, undefined);
        assert.equal(hospital?.count,1, 'existing two-person queue rule still applies');
    });
}

test('a working clinic alone still supplies real beds and medicine priority', t => {
    const { active, clinic, supply, medicine, hospital } = coldCareDistrict(t,[{}],2);
    assert.equal(active, 1);
    assert.deepEqual([clinic.open,clinic.beds],[1,3]);
    assert.equal(supply.stockTarget,6);
    assert.deepEqual([medicine.priority,medicine.stockTarget],[3,6]);
    assert.equal(hospital,undefined);
});

test('a closed neighbor does not increase an operating clinic’s capacity or delivery target', t => {
    const { active, clinic, supply, medicine, hospital } = coldCareDistrict(t,[{}, {disabled:true}],4);
    assert.equal(active, 1);
    assert.deepEqual([clinic.open,clinic.beds],[1,3]);
    assert.equal(supply.stockTarget,8);
    assert.deepEqual([medicine.priority,medicine.stockTarget],[3,8]);
    assert.equal(hospital,undefined);
});

test('a temporary closure with only one request does not satisfy the rebuild threshold', t => {
    const { clinic, medicine, hospital } = coldCareDistrict(t,[{disabled:true}],1);
    assert.equal(clinic.open,0);
    assert.equal(medicine,undefined);
    assert.equal(hospital,undefined);
});
