import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { advanceTechnologyResearch, selectResearchTechnology } from '../../src/game/technologySystem.js';
import { activeMapSmoke, getMapSmokeItemView, useMapSmokeItem, MAP_SMOKE_DURATION_MS, MAP_SMOKE_RECHARGE_MS } from '../../src/game/mapSmokeItem.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave } from '../../src/store/gameSlice.js';
import { buildGameMapViewSignature } from '../../src/store/renderSnapshotSelectors.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';

const P = 'faction_1', TECH = 'smoke_projection';
function newGame(era) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Player', isHuman: true }, { name: 'Other' },
    ], { pixelSandbox:true, startingEra:era, frontierFounding:false, regionCount:48,
        archetype:'coastal_rim', mapSeed:'MAP-SMOKE-ITEM' }));
    return { engine, state };
}

test('an era alone, another project, untrusted action switches or a foreign region cannot spend a smoke charge', t => {
    const { engine, state } = newGame('industrial');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const own = Object.values(state.territories).find(r => r.owner === P).id;
    const input = { type:A.SANDBOX_USE_SMOKE_ITEM, territory_id:own, expectedRevision:0 };
    const f = state.factions[P];
    const unchanged = (game) => {
        const next = game.factions[P];
        assert.equal(next.money, f.money);
        assert.equal(next.actionPoints, f.actionPoints);
        assert.equal(next.mapSmokeItem, undefined);
        assert.equal(game.playerOperationFeedback.accepted, 0);
    };
    assert.equal(selectResearchTechnology(f, TECH, { state }).reason, 'era_locked');
    unchanged(engine.submitPlayerOperations(state,P,[{ type:A.RESEARCH_TECHNOLOGY, technology_id:TECH }]));
    f.technology = { completed:[TECH] };
    assert.equal(getMapSmokeItemView(state,P,own).reason, 'era');
    unchanged(engine.submitPlayerOperations(state,P,[input]));
    f.era.index = 3;
    f.technology = { completed:[], unlocked:['map_smoke_item'], progressByTechnologyId:{ [TECH]:90 } };
    assert.equal(getMapSmokeItemView(state,P,own).reason, 'research');
    unchanged(engine.submitPlayerOperations(state,P,[input]));
    f.technology.completed = [TECH];
    unchanged(engine.submitPlayerOperations(state,P,[{ ...input, bypass:true }]));
    const foreign = Object.values(state.territories).find(r => r.owner !== P).id;
    unchanged(engine.submitPlayerOperations(state,P,[{ ...input, territory_id:foreign }]));
    assert.equal(useMapSmokeItem(state,P,{territoryId:own, expectedRevision:1}).reason,'map_smoke.stale');
});

test('normal research order earns the item, normal use obscures one map center and cold load keeps expiry and charge', t => {
    const { engine, state } = newGame('modern');
    let game = state;
    t.after(() => disposeBattlefieldSimulation(game.battlefieldSessionId));
    const own = Object.values(game.territories).find(r => r.owner === P).id;
    const use = (g, revision) => engine.submitPlayerOperations(g,P,[{
        type:A.SANDBOX_USE_SMOKE_ITEM, territory_id:own, expectedRevision:revision,
    }]);
    game = engine.submitPlayerOperations(game,P,[{ type:A.RESEARCH_TECHNOLOGY, technology_id:TECH }]);
    assert.equal(game.playerOperationFeedback.accepted,1,JSON.stringify(game.playerOperationFeedback));
    // Enter the ordinary operation executor, then advance real research cycles.
    for (let i=0; i<12 && game.factions[P].technology?.researching?.technologyId!==TECH; i++)
        game = engine.advanceSimulation(game,1000);
    assert.equal(game.factions[P].technology?.researching?.technologyId,TECH);
    assert.equal(getMapSmokeItemView(game,P,own).reason,'researching');
    for(let i=0; i<80 && !game.factions[P].technology?.completed.includes(TECH); i++){
        game.simulationTimeMs += 10_000;
        advanceTechnologyResearch(game,{nowMs:game.simulationTimeMs,tickMs:10_000});
    }
    assert(getMapSmokeItemView(game,P,own).ready);
    const money = game.factions[P].money, ap = game.factions[P].actionPoints;
    const before = buildGameMapViewSignature(game);
    game = use(game,0);
    assert.equal(game.playerOperationFeedback.accepted,1,JSON.stringify(game.playerOperationFeedback));
    assert.equal(game.factions[P].money,money);
    assert.equal(game.factions[P].actionPoints,ap);
    const start = game.simulationTimeMs;
    const mark = activeMapSmoke(game.factions[P],start);
    assert.equal(mark.territoryId,own);
    assert.notEqual(before,buildGameMapViewSignature(game));
    assert.equal(use(game,0).playerOperationFeedback.rejected,1);
    game.simulationTimeMs += 2_000;
    const payload=JSON.parse(JSON.stringify(buildSavePayload({state:{game:{game}}})));
    disposeBattlefieldSimulation(game.battlefieldSessionId);
    game=structuredClone(gameReducer(undefined,gameLoadedFromSave(payload)).game);
    assert.deepEqual(activeMapSmoke(game.factions[P],game.simulationTimeMs),mark);
    assert.equal(getMapSmokeItemView(game,P,own).remainingMs,MAP_SMOKE_RECHARGE_MS-2000);
    assert.equal(activeMapSmoke(game.factions[P], start+MAP_SMOKE_DURATION_MS),null);
    game.simulationTimeMs = start+MAP_SMOKE_RECHARGE_MS;
    assert.equal(use(game,0).playerOperationFeedback.rejected,1);
    assert.equal(use(game,1).factions[P].mapSmokeItem.revision,2);
});
