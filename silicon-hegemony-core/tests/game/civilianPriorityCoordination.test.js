import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { recommendStrategicObjectives } from '../../src/ai/strategy/planning/strategicObjectiveRecommendations.js';
import { withSandboxTerrainEdits, SOVEREIGNTY_W, SOVEREIGNTY_H } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { createLocalRuleCommandDecision } from '../../src/ai/strategy/localCommandPlanner.js';
import { chooseCoordinatedCivicStep, projectedCivicFreight, rankCivicGoals } from '../../src/ai/strategy/planning/civilianPriorityCoordination.js';
import { TECHNOLOGY_IDS as T } from '../../src/game/technologyCatalog.js';
import { buildOnlineGameState } from '../../src/services/client/online/onlineGameSync.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
const factionId='faction_2';

function setup(t) {
    const engine=new RealtimeSimulationEngine();
    const state=engine.initializeState(buildProceduralCampaignGameState([{name:'North',isHuman:true},{name:'South',isHuman:false}],{
        pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    }));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    const cities=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===factionId);
    assert.ok(cities.length>=2);
    const [city,donor]=cities;
    const settlements=state.totalWarSandbox.settlements;
    const id=settlements.byTerritoryId[city.regionId], source=settlements.byTerritoryId[donor.regionId];
    for (const sid of settlements.byFactionId[factionId]) {
        settlements.byId[sid].storage.food=25;
        state.totalWarSandbox.economy.bySettlementId[sid]={factionId,demand:{food:0},production:{},shortages:{}};
    }
    const shortage=(amount=0)=>{
        settlements.byId[id].storage.food=amount;
        settlements.byId[source].storage.food=90;
        state.totalWarSandbox.economy.bySettlementId[id]={
            factionId,demand:{food:8,power:10},production:{power:4},shortages:{food:{severity:1},power:{severity:.6,amount:6}},
        };
    };
    shortage();
    state.factions[factionId].money=1000;
    state.battlefieldSummary=sim.buildSummarySnapshot();
    return {engine,state,sim,city,donor,id,source,settlements,shortage};
}

test('actual no-endpoint local AI admits just one ration goal before research and never duplicates the pending commitment',t=>{
    const {engine,state,sim,city}=setup(t);
    state.worldSites.byId.damagedHome={...city,id:'damagedHome',kind:'residential_block',status:'ruined',hp:0};
    const decision=createLocalRuleCommandDecision(factionId,state);
    assert.equal(decision.commandIntents.length,1,JSON.stringify(decision.commandIntents));
    assert.equal(decision.commandIntents[0].kind,'restore_settlement');
    assert.equal(decision.commandIntents[0].territoryId,city.regionId);
    assert.equal(decision.researchSelection,null);
    const accepted=engine.submitAiDecision(state,factionId,{...decision,proposals:[]},{source:'local_rules'});
    assert.equal([...sim.autonomyGoals.values()].filter(g=>g.territoryId===city.regionId&&g.kind==='restore_settlement').length,1,
        JSON.stringify(Object.values(accepted.aiDecisionRecords).slice(-1)));
    const second=createLocalRuleCommandDecision(factionId,accepted);
    assert.ok(!second.commandIntents.some(g=>g.kind==='restore_settlement'&&g.territoryId===city.regionId));
    assert.ok(second.commandIntents.filter(g=>g.type==='AUTONOMY_GOAL').length<=1);
});

test('civic funding respects pending commitments, ignores foreign jobs, and picks one action deterministically',t=>{
    const {state,city,donor,source,settlements}=setup(t);
    const option=(siteKind,p=3)=>({type:'AUTONOMY_GOAL',kind:'build_structures',territoryId:city.regionId,siteKind,count:1,priority:p});
    const candidates=[option('power_plant'),option('hospital'),option('residential_block')];
    const g={status:'active',factionId,territoryId:city.regionId,kind:'build_structures',siteKind:'granary',moneyBudget:900,moneyUsed:0};
    assert.equal(rankCivicGoals(state,factionId,candidates,[g],new Map()).length,0);
    g.factionId='faction_1';
    const ranked=rankCivicGoals(state,factionId,candidates,[g],new Map());
    assert.equal(ranked[0].goal.siteKind,'hospital');
    const faction=state.factions[factionId];
    const research={technologyId:T.SMART_GRID,score:1};
    assert.equal(chooseCoordinatedCivicStep(ranked,research,faction).researchSelection,null);
    assert.equal(chooseCoordinatedCivicStep([],research,faction).researchSelection,T.SMART_GRID);
    faction.technology.researching={technologyId:T.MODULAR_CITY_SERVICES};
    assert.equal(chooseCoordinatedCivicStep([],research,faction).researchSelection,null);
    // Scarce source inventory cannot fill two different pending destinations.
    const order={type:'AUTONOMY_GOAL',kind:'restore_settlement',territoryId:city.regionId,foodTarget:16,priority:3};
    for(const id of settlements.byFactionId[factionId]) { if(id!==source)settlements.byId[id].storage.food=0; }
    const regional={kind:'stockpile_target',resourceType:'food',stockTarget:200,territoryId:donor.regionId,status:'active',factionId};
    assert.equal(rankCivicGoals(state,factionId,[order],[regional],new Map()).length,0);
    assert.equal(rankCivicGoals(state,factionId,[order],[],new Map()).length,1);
});

test('physical second-stop freight counts by ETA but recovered cargo and foreign recipients do not',t=>{
    const {state,sim,city,donor,id,source,shortage}=setup(t);
    shortage(10);
    state.totalWarSandbox.economy.bySettlementId[id].demand.food=3;
    // Same point isolates handling delay from the roads measured by the existing circuit tests.
    state.worldSites.byId.first={...donor,id:'first',planeX:city.planeX,planeY:city.planeY};
    const freight={id:150,mode:'road',eraIndex:3,status:'enroute',factionId,x:city.planeX,y:city.planeY,
        shipment:{receivingSiteId:'first',targetSettlementId:source,targetTerritory:donor.regionId,cargo:{food:3},
            circuitNext:{receivingSiteId:city.id,targetSettlementId:id,targetTerritory:city.regionId,cargo:{food:14}}}};
    sim.convoys.push(freight);
    const forecast=()=>projectedCivicFreight(sim,state,factionId);
    const inbound=forecast();
    assert.equal(inbound.get(id+':food')[0].amount,14);
    assert.ok(inbound.get(id+':food')[0].etaSec>inbound.get(source+':food')[0].etaSec);
    const closeToEmpty={type:'AUTONOMY_GOAL',kind:'restore_settlement',territoryId:city.regionId,foodTarget:16,priority:3};
    assert.equal(rankCivicGoals(state,factionId,[closeToEmpty],[],inbound).length,0);
    state.totalWarSandbox.economy.bySettlementId[id].demand.food=8;
    assert.equal(rankCivicGoals(state,factionId,[closeToEmpty],[],inbound).length,1);
    state.totalWarSandbox.economy.bySettlementId[id].demand.food=3;
    freight.shipmentRecovery=true;
    assert.equal(rankCivicGoals(state,factionId,[closeToEmpty],[],forecast()).length,1);
    freight.shipmentRecovery=false;
    const originalMap=state.campaignMap;
    const ix=Math.floor(city.planeX*SOVEREIGNTY_W),iy=Math.floor(city.planeY*SOVEREIGNTY_H);
    const flooded={};
    for(let y=-4;y<=4;y++) for(let x=-4;x<=4;x++) flooded[(iy+y)*SOVEREIGNTY_W+ix+x]={kind:'water'};
    state.campaignMap=withSandboxTerrainEdits(originalMap,flooded);
    assert.ok(!forecast().has(id+':food'),'A flooded physical second leg must not hide the destination shortage');
    state.campaignMap=originalMap;
    city.ownerFactionId='faction_1';
    assert.ok(!forecast().has(id+':food'));
});


test('civilian frontier planning does not repeatedly propose an existing city',t=>{
    const {state,city}=setup(t);
    const options={homelandThreats:[],ownTotals:{},expansion:true,suggestedCitySpot:[city.planeX,city.planeY]};
    const picks=()=>recommendStrategicObjectives(state,factionId,{autonomyGoals:[]},options)
        .filter(g=>g.kind==='found_settlement');
    assert.equal(picks().length,0);
    city.status='constructing';
    assert.equal(picks().length,0);
    // An actual ruined hub still allows the normal settlement authority path.
    city.status='ruined';
    assert.equal(picks()[0]?.territoryId,city.regionId);
});

test('local Worker keeps the authoritative civil goal commitment when the public summary is stale', t=>{
    const {engine,state,sim,city}=setup(t);
    const proposal=createLocalRuleCommandDecision(factionId,state).commandIntents
        .find(g=>g.kind==='restore_settlement'&&g.territoryId===city.regionId);
    assert.ok(proposal);
    const game=engine.submitAiDecision(state,factionId,{commandIntents:[proposal],proposals:[]},{source:'local_rules'});
    assert.ok([...sim.autonomyGoals.values()].some(goal=>goal.territoryId===city.regionId&&goal.kind==='restore_settlement'));
    const ranked=()=>{
        let next;
        recommendStrategicObjectives(game,factionId,{autonomyGoals:[]},{
            homelandThreats:[],ownTotals:{},collectCivicRanking:rows=>{next=rows;},
        });
        return next;
    };
    sim.isRemoteReplica=true;
    sim.isLocalWorkerReplica=false;
    assert.ok(ranked().some(x=>x.goal.kind==='restore_settlement'&&x.goal.territoryId===city.regionId),
        'an ordinary remote viewer never substitutes its replica for a permitted summary');
    sim.isLocalWorkerReplica=true;
    assert.ok(!ranked().some(x=>x.goal.kind==='restore_settlement'&&x.goal.territoryId===city.regionId));
});

test('trusted local review is derived from the actual civilian receipt and excluded from room state', t=>{
    const {engine,state,city}=setup(t);
    const original=createLocalRuleCommandDecision(factionId,state);
    const proposal=original.commandIntents.find(g=>g.kind==='restore_settlement'&&g.territoryId===city.regionId);
    assert.ok(proposal);
    const live=engine.submitAiDecision(state,factionId,
        {commandIntents:[proposal],proposals:[],reasoningSummary:'raw internal summary'},
        {source:'local_rule',recordLocalCivicReview:true});
    const record=Object.values(live.aiDecisionRecords).at(-1);
    assert.deepEqual(Object.keys(record.civicReview).sort(),['goalId','kind','reasonCode','status']);
    assert.equal(record.civicReview.kind,'restore_settlement');
    assert.equal(record.civicReview.status,'accepted');
    assert.equal(record.civicReview.reasonCode,'food_supply');
    assert.equal(record.civicReview.goalId,record.accepted.find(a=>a.goalId)?.goalId);
    const id=record.id;
    assert.deepEqual(buildSavePayload({state:{game:{game:live}}}).game.aiDecisionRecords[id].civicReview,record.civicReview);
    assert.ok(!Object.hasOwn(buildOnlineGameState(live).aiDecisionRecords[id],'civicReview'));
    assert.ok(live.aiDecisionRecords[id].civicReview);
    const ordinary=engine.submitAiDecision(live,factionId,{proposals:[]},{source:'local_rule'});
    assert.ok(!Object.hasOwn(Object.values(ordinary.aiDecisionRecords).at(-1),'civicReview'));
});
