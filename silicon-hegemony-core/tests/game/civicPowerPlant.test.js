import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { hasClearLandLine } from '../../src/game/battlefield/continuousPathfinding.js';
import { forecastCivilianGridImports } from '../../src/game/civilianPowerGrid.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { planCivilianPowerFallback } from '../../src/ai/strategy/planning/civilianPowerPlanning.js';
import { recommendStrategicObjectives } from '../../src/ai/strategy/planning/strategicObjectiveRecommendations.js';
import { stepConstructionObjective } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';

const fid='faction_1';
const kind='power_plant';
const lineType='civic_power_plant';

function setup(t) {
    const engine=new RealtimeSimulationEngine();
    const state=engine.initializeState(buildProceduralCampaignGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}],{
        pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    }));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const own=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===fid);
    const connected=(a,b)=>state.campaignMap.adjacencyById[a.regionId]?.includes(b.regionId)
        && hasClearLandLine(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,0);
    const source=own.find(a=>own.some(b=>connected(a,b)));
    const city=own.find(b=>connected(source,b));
    assert.ok(source&&city);
    const byCity=(s,c)=> {
        const all=s.totalWarSandbox.settlements;
        return all.byId[all.byTerritoryId[c.regionId]];
    };
    state.factions[fid].money=10_000;
    state.factions[fid].technology.completed=[];
    return {engine,state,source,city,byCity};
}

function addPlant(state,city,id,overrides={}) {
    return state.worldSites.byId[id]={...city,kind,id,level:1,eraTier:2,status:'operational',hp:100,...overrides};
}

function cycle(state,city,byCity,nowMs,stock,battlefield=null) {
    const town=byCity(state,city);
    town.storage={food:24,medicine:24,metal:80,masonry:80,wood:80,power:0,...stock};
    advanceEconomySimulation(state,{nowMs,battlefield});
    return state.totalWarSandbox.economy.bySettlementId[town.id];
}

test('individual civic plants consume real coal or fuel, prioritize plants and preserve paused dispatch in save',t=>{
    const {state,engine,city,byCity}=setup(t);
    const a=addPlant(state,city,'a-physical-plant');
    const b=addPlant(state,city,'b-physical-plant');
    const apply=(s,p,mode,expectedRevision=0)=>engine.submitPlayerOperations(s,fid,[
        {type:A.SANDBOX_SET_CIVIL_FACTORY_MODE,site_id:p.id,mode,expectedRevision},
    ]);
    const priority=apply(state,b,'priority');
    assert.equal(priority.playerOperationFeedback.accepted,1);
    assert.equal(apply(priority,b,'paused',0).playerOperationFeedback.accepted,0);
    const burning=cycle(priority,city,byCity,10_000,{coal:0.85});
    const line=burning.productionLines.lines.find(x=>x.type===lineType);
    const plants=burning.productionLines.factoryAssignments;
    assert.equal(line.inputConsumed.coal,.85);
    assert.equal(line.inputConsumed.fuel,0);
    assert.ok(plants[b.id].output>plants[a.id].output,JSON.stringify(plants));
    assert.equal(Number((plants[b.id].output+plants[a.id].output).toFixed(3)),line.output.power);
    const paused=apply(priority,b,'paused',1);
    const liquid=cycle(paused,city,byCity,20_000,{fuel:1,industrial_materials:1});
    const liquidLine=liquid.productionLines.lines.find(x=>x.type===lineType);
    assert.ok(liquidLine.inputConsumed.fuel>0);
    assert.equal(liquidLine.inputConsumed.coal,0);
    assert.ok(liquid.productionLines.factoryAssignments[a.id].output>0);
    assert.equal(liquid.productionLines.factoryAssignments[b.id].output,0);
    assert.deepEqual(buildSavePayload({state:{game:{game:paused}},language:'zh'}).game.worldSites.byId[b.id].civilDispatch,{mode:'paused',revision:2});
    const dry=cycle(paused,city,byCity,30_000,{});
    assert.equal(dry.productionLines.lines.find(x=>x.type===lineType).output.power,0);
    const gate=paused.worldSites.byId[a.id];
    gate.eraTier=1;
    assert.equal(apply(paused,a,'paused').playerOperationFeedback.accepted,0);
    gate.eraTier=2;gate.ownerFactionId='faction_2';
    assert.equal(apply(paused,a,'paused').playerOperationFeedback.accepted,0);
    assert.ok(!cycle(paused,city,byCity,40_000,{coal:10}).productionLines.lines.some(x=>x.type===lineType));
    t.diagnostic('coal-limited priority plant output '+plants[b.id].output+'; the other plant '+plants[a.id].output+'; paused station output 0');
});

function installShortage(state,city,source,byCity) {
    const town=byCity(state,city), donor=byCity(state,source);
    town.storage={...town.storage,coal:12,power:0,masonry:45,metal:45,wood:45};
    donor.storage.power=40;
    const economy=state.totalWarSandbox.economy;
    economy.bySettlementId[town.id]={factionId:fid,demand:{power:10},production:{power:0},shortages:{power:{severity:.4,amount:4}}};
    economy.bySettlementId[donor.id]={factionId:fid,demand:{power:2},production:{power:4},shortages:{}};
    return {town,donor,economy};
}

test('no-grid local fallback offers one valid physical construction without instant generation or duplicate',t=>{
    const {state,engine,city,source,byCity}=setup(t);
    const {town,donor,economy}=installShortage(state,city,source,byCity);
    state.factions[fid].technology.completed=['smart_grid'];
    const prospective=forecastCivilianGridImports(state,fid).get(town.id);
    assert.ok(prospective>=4);
    assert.equal(donor.storage.power,40);
    assert.equal(town.storage.power,0);
    assert.equal(planCivilianPowerFallback(state,fid),null);
    donor.storage.power=0;
    const proposals=recommendStrategicObjectives(state,fid,{autonomyGoals:[]},{
        homelandThreats:[],ownTotals:{},primaryAnchor:null,
    });
    const {type,reason,...command}=proposals.find(x=>x.siteKind===kind);
    assert.equal(type,'AUTONOMY_GOAL');
    assert.match(reason,/电网无法补足/);
    assert.equal(command.territoryId,city.regionId);
    const result=engine.submitPlayerOperations(state,fid,[{type:A.SANDBOX_AUTONOMY_GOAL,...command}]);
    assert.equal(result.playerOperationFeedback.accepted,1,JSON.stringify(result.playerOperationFeedback));
    const sim=getBattlefieldSimulation(result.battlefieldSessionId);
    const goal=[...sim.autonomyGoals.values()].find(x=>x.siteKind===kind);
    assert.ok(goal);
    assert.equal(planCivilianPowerFallback(result,fid,[goal]),null);
    const construction=stepConstructionObjective(sim,result,goal);
    assert.deepEqual(construction,['active','building_underway']);
    assert.equal(goal.siteIds.length,1);
    assert.equal(result.worldSites.byId[goal.siteIds[0]].status,'constructing');
    assert.equal(planCivilianPowerFallback(result,fid),null);
    const during=cycle(result,city,byCity,10_000,{coal:9});
    assert.equal(during.productionLines.lines.find(x=>x.type===lineType),undefined);
    assert.equal(economy.bySettlementId[town.id].production.power,0);
    t.diagnostic('useful grid forecast '+prospective+' avoided construction; no-import fallback opened exactly one non-producing worksite');
});

test('fallback can prioritize unused running capacity but does not override an active power objective or pause',t=>{
    const {state,engine,city,source,byCity}=setup(t);
    const plant=addPlant(state,city,'operating-plant');
    const baseline=cycle(state,city,byCity,9_000,{coal:30});
    const {town,economy}=installShortage(state,city,source,byCity);
    const target=economy.bySettlementId[town.id];
    target.production.power=baseline.production.power;
    target.producedHistory=[{power:baseline.production.power}];
    target.demand.power=baseline.production.power+10;
    target.productionLines={lines:[{type:lineType,baseSlots:2,civilUtilizedSlots:.7,bottlenecks:[]}]};
    const command=planCivilianPowerFallback(state,fid);
    assert.equal(command.kind,'production_target');
    assert.equal(command.allowNewCapacity,false);
    assert.ok(command.targetOutput>0);
    const {reason,...fields}=command;
    const result=engine.submitPlayerOperations(state,fid,[{type:A.SANDBOX_AUTONOMY_GOAL,...fields}]);
    assert.equal(result.playerOperationFeedback.accepted,1,JSON.stringify(result.playerOperationFeedback));
    const sim=getBattlefieldSimulation(result.battlefieldSessionId);
    const goal=[...sim.autonomyGoals.values()].find(g=>g.kind==='production_target'&&g.resourceType==='power');
    assert.ok(goal);
    assert.equal(planCivilianPowerFallback(result,fid,[goal]),null);
    const boosted=cycle(result,city,byCity,10_000,{coal:30},sim);
    const prior=baseline.productionLines.lines.find(x=>x.type===lineType);
    const after=boosted.productionLines.lines.find(x=>x.type===lineType);
    assert.ok(after.output.power>prior.output.power,JSON.stringify({prior,after}));
    assert.ok(after.inputConsumed.coal>prior.inputConsumed.coal);
    assert.equal(Object.values(result.worldSites.byId).filter(s=>s.kind===kind && s.regionId===city.regionId).length,1);
    t.diagnostic('existing power objective increased actual plant output '+prior.output.power+' → '+after.output.power+' with added fuel');
    plant.civilDispatch={mode:'paused',revision:1};
    assert.equal(planCivilianPowerFallback(state,fid),null);
});


test('civic power fallback skips an unfunded high deficit and chooses affordable output elsewhere',t=>{
    const {state,city,source,byCity}=setup(t);
    const {town,donor,economy}=installShortage(state,city,source,byCity);
    economy.bySettlementId[town.id].shortages.power={severity:.8,amount:12};
    economy.bySettlementId[town.id].demand.power=15;
    donor.storage={...donor.storage,power:0,coal:30};
    economy.bySettlementId[donor.id]={factionId:fid,demand:{power:9},production:{power:0},
        shortages:{power:{amount:7,severity:.7}},productionLines:{lines:[{type:lineType,baseSlots:2,civilUtilizedSlots:.6,bottlenecks:[]}]}};
    addPlant(state,source,'spare-power-site');
    const pending={factionId:fid,kind:'build_structures',siteKind:'hospital',territoryId:source.regionId,
        status:'active',moneyBudget:9800,moneyUsed:0};
    const before=planCivilianPowerFallback(state,fid);
    assert.equal(before.kind,'build_structures');
    assert.equal(before.territoryId,city.regionId);
    const after=planCivilianPowerFallback(state,fid,[pending]);
    assert.equal(after.kind,'production_target');
    assert.equal(after.territoryId,source.regionId);
});
