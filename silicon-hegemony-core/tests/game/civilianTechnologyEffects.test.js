import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { CIVILIAN_TECH_IDS, TECHNOLOGY_IDS as T } from '../../src/game/technologyCatalog.js';
import { CIVILIAN_TECH_EFFECTS, civilianFoodMedicineCrisisBuffer } from '../../src/game/civilianTechnologyEffects.js';
import { advanceTechnologyResearch, calculateResearchOutput } from '../../src/game/technologySystem.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { createActiveCrisisState } from '../../src/game/crisisCatalog.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { stepConvoyFuel } from '../../src/game/battlefield/logistics/unitFieldSupplies.js';
import { hasClearLandLine } from '../../src/game/battlefield/continuousPathfinding.js';
import gameReducer, { gameLoadedFromSave, setPaused } from '../../src/store/gameSlice.js';

let serial=0;
const fid='faction_1';
function setup(t){
    const engine=new RealtimeSimulationEngine();
    const raw=buildProceduralCampaignGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}],{
        pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    });
    raw.battlefieldSessionId='civic-tech-effects-'+(++serial);
    const state=engine.initializeState(raw);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const own=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===fid);
    const link=(a,b)=>state.campaignMap.adjacencyById[a.regionId]?.includes(b.regionId)
        &&hasClearLandLine(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,0);
    const source=own.find(a=>own.some(b=>link(a,b)));
    const target=own.find(b=>link(source,b));
    const choose=(s,id)=>engine.submitPlayerOperations(s,fid,[{type:A.SANDBOX_SELECT_CIVILIAN_TECH,technology_id:id}]);
    const complete=(s,id)=>{
        const selected=choose(s,id);
        assert.equal(selected.playerOperationFeedback.accepted,1);
        let events=[];
        for(let n=1;n<=60&&selected.factions[fid].technology.researching;n++){
            events.push(...advanceTechnologyResearch(selected,{tickMs:10000,nowMs:n*10000}).events);
        }
        assert.ok(events.some(e=>e.technologyId===id));
        assert.ok(selected.factions[fid].technology.completed.includes(id));
        return selected;
    };
    return {state,source,target,choose,complete};
}
const town=(state,site)=>{const x=state.totalWarSandbox.settlements;return x.byId[x.byTerritoryId[site.regionId]];};
function cold(state,t){
    const raw=JSON.parse(JSON.stringify(buildSavePayload({state:{game:{game:state}}})));
    const loaded=gameReducer(gameReducer(undefined,gameLoadedFromSave(raw)),setPaused(false)).game;
    t.after(()=>disposeBattlefieldSimulation(loaded.battlefieldSessionId));
    return loaded;
}

test('civic graph publishes only the six admitted nodes and stays locked to real research prerequisites',t=>{
    const {state,choose,complete}=setup(t);
    assert.deepEqual(Object.keys(CIVILIAN_TECH_EFFECTS).sort(),[...CIVILIAN_TECH_IDS].sort());
    assert.ok(Object.values(CIVILIAN_TECH_EFFECTS).every(rows=>rows.length&&rows.every(x=>x.key.length)));
    assert.equal(choose(state,T.AUTOMATED_LOGISTICS).playerOperationFeedback.accepted,0);
    assert.equal(choose(state,T.SEMICONDUCTOR_FABRICATION).playerOperationFeedback.accepted,0);
    const assisted=complete(state,T.AI_COMMAND_ASSIST);
    const base=calculateResearchOutput(state,fid),actual=calculateResearchOutput(assisted,fid);
    assert.ok(actual>base*1.14,JSON.stringify({base,actual}));
    const researching=choose(assisted,T.SEMICONDUCTOR_FABRICATION);
    assert.equal(researching.playerOperationFeedback.accepted,1);
    assert.equal(choose(researching,T.SMART_GRID).playerOperationFeedback.accepted,0);
    assert.equal(cold(researching,t).factions[fid].technology.researching.technologyId,T.SEMICONDUCTOR_FABRICATION);
    t.diagnostic('research assistance next rate '+base+' → '+actual);
});

test('completed automated logistics lowers real travel fuel on paid same-owner civic road cargo and survives a normal save',t=>{
    const setupTrip=(researched)=>{
        const {state,source,target,complete}=setup(t);
        let s=complete(state,T.SMART_GRID);
        if(researched)s=complete(s,T.AUTOMATED_LOGISTICS);
        const sim=getBattlefieldSimulation(s.battlefieldSessionId);
        town(s,source).storage.food=90;
        town(s,source).storage.fuel=8;
        town(s,target).storage.food=0;
        assert.ok(queueTransportVehicleBuild(sim,s,fid,'road',{immediate:true,chargeCost:false,count:1}).ok);
        const trip=dispatchSettlementSupplyOrder(sim,s,fid,{originTerritory:source.regionId,targetTerritory:target.regionId,
            amount:10,resource:'food',transportMode:'road',keepReserve:true});
        assert.ok(trip.ok,trip.error);
        assert.equal(town(s,source).storage.fuel,7);
        assert.equal(trip.convoy.shipment.departureFuel,1);
        assert.equal(trip.convoy.shipment.cargo.food,10);
        return {s,id:trip.convoy.id,sim};
    };
    const burn=({s,id,sim})=>{
        const truck=sim.convoys.find(v=>v.id===id);
        assert.equal(truck.fuel,1);
        truck.prevX=truck.x;truck.prevY=truck.y;truck.x+=.001;
        truck.status='enroute';
        stepConvoyFuel(sim,s,truck,1);
        return 1-truck.fuel;
    };
    const plain=setupTrip(false), better=setupTrip(true);
    const archived=cold(better.s,t);
    const after=burn({s:archived,id:better.id,sim:getBattlefieldSimulation(archived.battlefieldSessionId)});
    const before=burn(plain);
    const stationaryBurn=.00002;
    assert.ok(Math.abs((after-stationaryBurn)/(before-stationaryBurn)-.85)<1e-8);
    const foreign=setupTrip(true);
    foreign.sim.convoys.find(v=>v.id===foreign.id).shipment.targetFactionId='faction_2';
    assert.ok(Math.abs(burn(foreign)-before)<1e-9);
    t.diagnostic('same paid shipment: travel fuel factor 0.85, unchanged idle draw and one-unit depot debit');
});

test('civic crisis governance mitigates real own food and medicine penalties without removing the shock',t=>{
    const {state,target,complete}=setup(t);
    const strong=complete(state,T.CRISIS_DIPLOMACY);
    const base=structuredClone(state);
    const mild=structuredClone(cold(strong,t));
    const run=(s,c,tick)=>{
        s.simulationTimeMs=tick;
        s.activeCrisis=c?createActiveCrisisState(c,0):null;
        const b=town(s,target);
        b.storage={food:0,grain:60,medicine:0,power:50,industrial_materials:80,fuel:10};
        b.population=2_000_000;
        advanceEconomySimulation(s,{nowMs:tick});
        return s.totalWarSandbox.economy.bySettlementId[b.id];
    };
    const calm=run(base,null,10000);
    const shock=run(base,'HARVEST_RUST',20000);
    const governed=run(mild,'HARVEST_RUST',20000);
    const demand=x=>x.demand.food;
    assert.ok(demand(calm)<demand(governed)&&demand(governed)<demand(shock));
    assert.ok(governed.production.food>shock.production.food);
    assert.ok(governed.production.food<calm.production.food);
    assert.equal(governed.consumed.grain,shock.consumed.grain);
    const market=run(base,'MARKET_CRASH',30000);
    const marketGov=run(mild,'MARKET_CRASH',30000);
    assert.ok(marketGov.production.medicine>market.production.medicine);
    assert.equal(marketGov.production.power,market.production.power);
    assert.equal(civilianFoodMedicineCrisisBuffer(mild,fid,target.regionId),.14);
    const foreign=Object.values(mild.territories).find(t=>t.owner==='faction_2');
    assert.equal(civilianFoodMedicineCrisisBuffer(mild,fid,foreign.id),0);
    mild.activeCrisis.turns_left=0;
    assert.equal(civilianFoodMedicineCrisisBuffer(mild,fid,target.regionId),0);
    mild.activeCrisis=createActiveCrisisState('HARVEST_RUST',40_000);
    assert.equal(civilianFoodMedicineCrisisBuffer(mild,fid,target.regionId),0);
    t.diagnostic('harvest food demand calm/shock/governed '+[demand(calm),demand(shock),demand(governed)].join('/'));
    t.diagnostic('market medicine output before/after civic buffering '+market.production.medicine+'/'+marketGov.production.medicine);
});


test('completed modular civilian services changes settled grain and hospital medicine economy after loading',t=>{
    const {state,target,complete}=setup(t);
    const withServices=structuredClone(cold(complete(state,T.MODULAR_CITY_SERVICES),t));
    const run=s=>{
        const b=town(s,target);
        s.activeCrisis=createActiveCrisisState('CLIMATE_EXTREME',0);
        b.storage={food:0,grain:60,medicine:0,power:50,industrial_materials:80,fuel:10};
        b.population=2_000_000;
        advanceEconomySimulation(s,{nowMs:10_000});
        return s.totalWarSandbox.economy.bySettlementId[b.id];
    };
    const before=run(state),after=run(withServices);
    assert.ok(after.production.food>before.production.food,JSON.stringify({pre:before.production.food,post:after.production.food,grain:after.consumed.grain}));
    assert.ok(after.production.food<=after.consumed.grain);
    assert.equal(after.consumed.grain,before.consumed.grain);
    assert.ok(after.production.medicine>before.production.medicine);
    assert.ok(after.demand.medicine<before.demand.medicine);
    t.diagnostic('modular output food '+before.production.food+' → '+after.production.food+', medicine '+before.production.medicine+' → '+after.production.medicine);
});
