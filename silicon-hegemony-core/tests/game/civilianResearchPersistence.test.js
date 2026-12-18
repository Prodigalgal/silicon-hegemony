import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { advanceTechnologyResearch } from '../../src/game/technologySystem.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { buildSavePayload, buildSaveSummary, readSaveSlots } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave, setPaused } from '../../src/store/gameSlice.js';

const PLAYER = 'faction_1';
const CIVIC_TECH = 'modular_city_services';
const tick = (game, nowMs) => advanceTechnologyResearch(game, { nowMs, tickMs: 10_000 });

test('a civilian research tick is consumed once through authoritative admission and cold restore', (t) => {
    const engine = new RealtimeSimulationEngine();
    let game = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Local player', isHuman: true }, { name: 'Fixture town', isHuman: false },
    ], { pixelSandbox:true, startingEra:'modern', frontierFounding:false, regionCount:48,
        archetype:'coastal_rim', mapSeed:'LEGACY-ROTATION-AUDIT' }));
    const sessionId = game.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(game.battlefieldSessionId));
    game = engine.submitPlayerOperations(game, PLAYER, [{
        type: ACTION_TYPES.SANDBOX_SELECT_CIVILIAN_TECH, technology_id:CIVIC_TECH,
    }]);
    assert.equal(game.playerOperationFeedback.accepted,1);
    tick(game,10_000);
    const once=game.factions[PLAYER].technology.researching.progress;
    assert.ok(once > 0);
    tick(game,10_000);
    assert.equal(game.factions[PLAYER].technology.researching.progress,once);
    game.simulationTimeMs=10_000;
    const payload=JSON.parse(JSON.stringify(buildSavePayload({state:{game:{game}}})));
    disposeBattlefieldSimulation(sessionId);
    game=structuredClone(gameReducer(gameReducer(undefined,gameLoadedFromSave(payload)),setPaused(false)).game);
    assert.equal(game.factions[PLAYER].technology.researching.progress,once);
    assert.equal(tick(game,10_000).events.length,0);
    assert.equal(game.factions[PLAYER].technology.researching.progress,once);
    tick(game,20_000);
    assert.ok(game.factions[PLAYER].technology.researching.progress > once);
    let eventCount=0;
    for(let i=3;i<=80;i++){
        eventCount+=tick(game,i*10_000).events.length;
        eventCount+=tick(game,i*10_000).events.length;
    }
    assert.equal(eventCount,1);
    assert.ok(game.factions[PLAYER].technology.completed.includes(CIVIC_TECH));
    const completedAt = game.factions[PLAYER].technology.lastCompletedAtMs;
    game.simulationTimeMs = completedAt;
    game=engine.submitPlayerOperations(game,PLAYER,[{
        type: ACTION_TYPES.SANDBOX_SELECT_CIVILIAN_TECH, technology_id:'smart_grid',
    }]);
    assert.equal(game.playerOperationFeedback.accepted,1);
    tick(game,completedAt);
    assert.equal(game.factions[PLAYER].technology.researching.progress,0);
    tick(game,completedAt+10_000);
    assert.ok(game.factions[PLAYER].technology.researching.progress>0);
});

test('saved research badge uses canonical progress, not redundant stale legacy fields', () => {
    const game={factions:{[PLAYER]:{name:'Local player',id:PLAYER,isHuman:true,technology:{
        completed:['modular_city_services','modular_city_services','removed_prototype'],
        unlocked:['settlement_job_efficiency','settlement_job_efficiency'],
        researching:{technologyId:'smart_grid',progress:10},
        progressByTechnologyId:{smart_grid:47.5},
    }}}};
    const summary=buildSaveSummary(game);
    assert.equal(summary.technology.completed,1);
    assert.equal(summary.technology.unlocked,1);
    assert.equal(summary.technology.current.percent,50);
    const slot = { id:'slot_1', name:'Existing', summary:{ memo:'keep', technology:{ completed:3,current:{ percent:5 } } },
        payload:{ game } };
    const raw = JSON.stringify({ slots:{ slot_1:slot } });
    const legacy = { getItem:()=>raw, setItem:()=>assert.fail('summary upgrades must not rewrite the save') };
    assert.deepEqual(readSaveSlots(legacy).slot_1.summary,{ memo:'keep', technology:summary.technology });
});
