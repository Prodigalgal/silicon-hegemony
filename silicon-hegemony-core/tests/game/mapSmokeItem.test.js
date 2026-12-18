import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { projectVisibleMapRegions } from '../../src/game/mapRegionVisibility.js';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { advanceTechnologyResearch, selectResearchTechnology } from '../../src/game/technologySystem.js';
import { activeMapSmoke, getMapSmokeItemView, useMapSmokeItem, MAP_SMOKE_DURATION_MS, MAP_SMOKE_RECHARGE_MS } from '../../src/game/mapSmokeItem.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave } from '../../src/store/gameSlice.js';
import { areGameMapViewModelsEqual, buildGameMapViewSignature, selectDisplayedGameMapViewModel } from '../../src/store/renderSnapshotSelectors.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';

const P = 'faction_1', TECH = 'smoke_projection';
function newGame(era, {peerHuman=false,mapSeed='MAP-SMOKE-ITEM'}={}) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Player', isHuman: true }, { name: 'Other', isHuman: peerHuman },
    ], { pixelSandbox:true, startingEra:era, frontierFounding:false, regionCount:48,
        archetype:'coastal_rim', mapSeed }));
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

test('same-source save branches invalidate the actual map selector for a different region and timer', t => {
    const { engine, state } = newGame('modern');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.factions[P].technology.completed = [TECH]; // legal already researched start for this selector probe
    const [a,b] = Object.values(state.territories).filter(r => r.owner === P).map(r => r.id);
    assert(a && b && a !== b);
    const select = game => selectDisplayedGameMapViewModel({game:{game}});

    const makeBranch = (territory_id, atMs) => {
        const game = structuredClone(state);
        game.simulationTimeMs = atMs;
        const placed = engine.submitPlayerOperations(game,P,[{
            type:A.SANDBOX_USE_SMOKE_ITEM, territory_id, expectedRevision:0,
        }]);
        assert.equal(placed.playerOperationFeedback.accepted,1);
        assert.equal(placed.factions[P].mapSmokeItem.revision,1);
        return { ...placed, simulationTimeMs:2_000 }; // isolate signature of same observed frame
    };
    const left=makeBranch(a,500), right=makeBranch(b,500), later=makeBranch(a,1500);
    const leftView=select(left);
    assert.equal(areGameMapViewModelsEqual(leftView,select(right)),false, 'location must survive the same-revision branch');
    assert.equal(areGameMapViewModelsEqual(leftView,select(later)),false, 'timer must survive the same-revision branch');
    const justBefore = {...left,simulationTimeMs:500+MAP_SMOKE_DURATION_MS-1};
    const expired = {...left,simulationTimeMs:500+MAP_SMOKE_DURATION_MS};
    assert.equal(areGameMapViewModelsEqual(leftView,select(justBefore)),true, 'a still smoke effect does not invalidate each tick');
    assert.equal(areGameMapViewModelsEqual(leftView,select(expired)),false);
    const empty = structuredClone(expired);
    delete empty.factions[P].mapSmokeItem;
    assert.equal(areGameMapViewModelsEqual(select(expired),select(empty)),true, 'inactive charge/metadata do not render');
});

test('map key omits hidden marks and responds to fog and viewer changes without serializing their identity', () => {
    const Q = 'neighbor';
    const regionsById = {
        home:{planeX:0.2,planeY:0.45},
        secluded_a:{planeX:0.7,planeY:0.45},
        secluded_b:{planeX:0.9,planeY:0.45},
    };
    const territories = {
        home:{id:'home',owner:P}, secluded_a:{id:'secluded_a',owner:Q}, secluded_b:{id:'secluded_b',owner:Q},
    };
    const base = { pixelSandboxEnabled:true, simulationTimeMs:2_000, campaignMap:{regionsById}, territories,
        factions:{[P]:{id:P,isHuman:true},[Q]:{id:Q,isHuman:true}} };
    const make = (territoryId,usedAtMs) => ({
        ...base,factions:{...base.factions,[Q]:{...base.factions[Q],mapSmokeItem:{territoryId, usedAtMs, revision:1}}},
    });
    const a = make('secluded_a', 129), b = make('secluded_b', 735);
    const show = (game, fogOfWarEnabled, myFactionId) => selectDisplayedGameMapViewModel({
        game:{game}, ui:{fogOfWarEnabled}, room:{isOnline:true,myFactionId},
    });
    const hidden = show(a,true,P);
    assert.equal(areGameMapViewModelsEqual(hidden,show(b,true,P)),true);
    assert.equal(areGameMapViewModelsEqual(hidden,show(base,true,P)),true);
    assert.doesNotMatch(hidden.signature,/secluded_[ab]|\b129\b|\b735\b/);
    assert.equal(areGameMapViewModelsEqual(hidden,show(a,false,P)),false);
    assert.equal(areGameMapViewModelsEqual(hidden,show(a,true,Q)),false);
    const scouted = {...a,factions:{...a.factions,[P]:{...base.factions[P],scouted_territories:['secluded_a']}}};
    assert.equal(areGameMapViewModelsEqual(hidden,show(scouted,true,P)),false);
});

function mapSmokeViewGame(t, usedAtMs, nowMs) {
    const {state} = newGame('modern',{peerHuman:true,mapSeed:'MAP-FILTER-QA'});
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.simulationTimeMs=nowMs;
    state.diplomaticTies={};
    state.coalitionTarget=null;
    const peer='faction_2', viewer=state.factions[P];
    const visible=projectVisibleMapRegions(state,viewer).visibleTerritoryIds;
    const location=Object.values(state.territories).find(r=>r.owner===peer && !visible.has(r.id))?.id;
    assert(location,'fixture must contain a peer region visible only after sharing');
    state.factions[peer].mapSmokeItem={territoryId:location,usedAtMs,revision:1};
    return {state,peer,location};
}

function selectWithFog(game) {
    return selectDisplayedGameMapViewModel({game:{game},ui:{fogOfWarEnabled:true},room:{isOnline:true,myFactionId:P}});
}

test('paused map recomputes when military alliance or shared coalition visibility changes', t => {
    const {state:base,peer,location}=mapSmokeViewGame(t,100,100);
    const marker=JSON.stringify([location,100]);
    const allied={...base,diplomaticTies:{[P]:{[peer]:{type:'MILITARY_ALLIANCE'}}}};
    const afterAlliance={...allied,diplomaticTies:{}};
    const coalition={...base,coalitionTarget:'other',diplomaticTies:{
        [P]:{other:{type:'COALITION_WAR'}},[peer]:{other:{type:'COALITION_WAR'}},
    }};
    const afterCoalition={...coalition,coalitionTarget:null};
    for (const [shared,hidden] of [[allied,afterAlliance],[coalition,afterCoalition]]) {
        assert(projectVisibleMapRegions(shared,shared.factions[P]).visibleTerritoryIds.has(location));
        assert(!projectVisibleMapRegions(hidden,hidden.factions[P]).visibleTerritoryIds.has(location));
        const before=selectWithFog(shared), after=selectWithFog(hidden);
        assert(before.signature.includes(marker));
        assert(!after.signature.includes(marker),'paused draw should stop reusing the old diplomatic inputs');
        assert.equal(areGameMapViewModelsEqual(before,after),false);
        assert.equal(after.data,hidden);
        assert.equal(after.data.simulationTimeMs,before.data.simulationTimeMs);
        assert.equal(after.data.factions,before.data.factions);
    }
});

test('an expired mark cannot trigger expensive paused-view recomputation on diplomacy-only changes', t => {
    const {state:base,peer,location}=mapSmokeViewGame(t,100,100+MAP_SMOKE_DURATION_MS);
    // Both changes would affect a live mark. With an expired slot the normal cached result is reused.
    const next={...base,diplomaticTies:{[P]:{[peer]:{type:'MILITARY_ALLIANCE'}}},coalitionTarget:'other'};
    const previous=selectWithFog(base);
    assert(!previous.signature.includes(JSON.stringify([location,100])));
    assert.equal(selectWithFog(next),previous);
});
