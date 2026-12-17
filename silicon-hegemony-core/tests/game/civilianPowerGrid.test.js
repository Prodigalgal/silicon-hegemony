import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { hasClearLandLine } from '../../src/game/battlefield/continuousPathfinding.js';
import { dispatchCivilianGridPower } from '../../src/game/civilianPowerGrid.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { FREIGHT_RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';

function setup(t) {
    const engine=new RealtimeSimulationEngine();
    const state=engine.initializeState(buildProceduralCampaignGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}],{
        pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    }));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const own=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId==='faction_1');
    const from=own.find(a=>own.some(b=>state.campaignMap.adjacencyById[a.regionId]?.includes(b.regionId)
        &&hasClearLandLine(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,0)));
    assert.ok(from);
    const to=own.find(b=>state.campaignMap.adjacencyById[from.regionId]?.includes(b.regionId)
        &&hasClearLandLine(state.campaignMap,from.planeX,from.planeY,b.planeX,b.planeY,0));
    state.factions.faction_1.technology.completed=['smart_grid'];
    const town=s=>state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[s.regionId]];
    const a=town(from),b=town(to);
    a.storage.power=40;b.storage.power=0;
    state.totalWarSandbox.economy.bySettlementId[a.id]={demand:{power:7},production:{power:1}};
    state.totalWarSandbox.economy.bySettlementId[b.id]={demand:{power:13},production:{power:0}};
    return {state,a,b,to};
}

test('operational civilian power links conserve energy with line loss and stop at ownership or hub loss',t=>{
    const {state,a,b,to}=setup(t);
    const output=dispatchCivilianGridPower(state,1000);
    assert.ok(output.get(b.id)?.imported>0);
    assert.ok(a.storage.power>20);
    const spent=40-a.storage.power,got=b.storage.power;
    assert.equal(Number((spent-got).toFixed(3)),output.get(a.id).loss);
    assert.ok(spent<=12);
    assert.equal(dispatchCivilianGridPower(state,1000).size,0);
    assert.ok(!FREIGHT_RESOURCE_TYPES.includes('power'));
    to.status='ruined';to.hp=0;
    assert.equal(dispatchCivilianGridPower(state,2000).size,0);
    to.status='operational';to.hp=100;
    state.territories[to.regionId].owner='faction_2';
    assert.equal(dispatchCivilianGridPower(state,3000).size,0);
});

test('the actual economy uses imported energy before processing factories and records it only on the link tick',t=>{
    const {state,a,b}=setup(t);
    advanceEconomySimulation(state,{nowMs:10000});
    const output=state.totalWarSandbox.economy.bySettlementId;
    assert.ok(output[b.id].civilianGrid.imported>0);
    assert.ok(output[a.id].civilianGrid.exported>output[b.id].civilianGrid.imported);
    assert.equal(output[b.id].stockpileBefore.power,output[b.id].civilianGrid.imported);
});


test('an electric priority mill uses this cycle municipal generation rather than being starved by scheduling order',t=>{
    const {state,b,to}=setup(t);
    b.population=0;
    b.industry={civilian:0,power:1,data:0,chip:0};
    const stocks={power:0,ore:120,fuel:18,industrial_materials:80,food:40,medicine:40};
    const levels={city:1,smelter:12,civicFactories:{metal_smelting:[{id:'civil-mill',level:12,mode:'priority'}]}};
    const controlled=calculateSettlementProductionLineSummary(state,b,state.territories[to.regionId],stocks,levels);
    const generation=controlled.lines.find(x=>x.type==='power_grid');
    const mill=controlled.lines.find(x=>x.type==='metal_smelting');
    assert.ok(generation.output.power>0&&generation.inputConsumed.fuel>0);
    assert.ok(mill.inputConsumed.power>controlled.primaryProduction.power);
    assert.equal(mill.bottlenecks.some(x=>x.resourceType==='power'),false);
    assert.ok(controlled.factoryAssignments['civil-mill'].output>0);
});


test('closing stock below the next cycle deficit is not a shortage until actual available power is exhausted',t=>{
    const {state,b}=setup(t);
    state.factions.faction_1.technology.completed=[];
    b.population=0;
    b.industry={civilian:8,power:0};
    b.storage={...b.storage,power:30,fuel:0,coal:0,logs:0,industrial_materials:0,food:20};
    advanceEconomySimulation(state,{nowMs:10000});
    const first=state.totalWarSandbox.economy.bySettlementId[b.id];
    assert.ok(first.production.power<first.demand.power);
    assert.ok(first.stockpileAfter.power<first.demand.power-first.production.power);
    assert.equal(first.shortages.power,undefined);
    assert.ok(first.stockpileBefore.power+first.production.power>=first.demand.power);
    advanceEconomySimulation(state,{nowMs:20000});
    const next=state.totalWarSandbox.economy.bySettlementId[b.id];
    assert.ok(next.shortages.power?.amount>0);
    assert.ok(next.consumed.power<next.demand.power);
    assert.equal(next.stockpileAfter.power,0);
});
