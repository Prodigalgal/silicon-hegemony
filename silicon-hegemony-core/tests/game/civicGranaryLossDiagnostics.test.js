import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { executeAutonomyGoal, stepAutonomyGoals, stepStrategicWorldObjectives } from '../../src/game/battlefield/autonomy/autonomyGoals.js';
import { isActiveAutonomyGoal } from '../../src/game/battlefield/autonomy/autonomyGoalPolicy.js';
import { goalDeadlineAt } from '../../src/game/battlefield/autonomy/civicWorkPolicy.js';
import { ownsRegionPoint } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { acceptConstructionShipment } from '../../src/game/battlefield/logistics/constructionReceipt.js';
import { getSiteWorkCargo } from '../../src/game/battlefield/logistics/constructionCommitments.js';
import { getOperationalSettlementWarehouse, getSettlementCargoEndpoint, spendSettlementCargo } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { needsRationIntakeRecovery, isWorkingCivicIntakeSite } from '../../src/game/civilianRationIntakePolicy.js';
import { getCivicConstructionStatus } from '../../src/game/civicPrerequisites.js';
import { getFactionEraIndex } from '../../src/game/eraCatalog.js';
import { BUILDABLE_SITE_COST_MAP as COST } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint, damageWorldSite, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { createLocalRuleCommandDecision } from '../../src/ai/strategy/localCommandPlanner.js';
import { recommendTownMilling } from '../../src/ai/strategy/planning/civilianMillingPlanning.js';
import { availableCivicPlanningCash } from '../../src/ai/strategy/planning/civilianPriorityCoordination.js';

const F='faction_3', REGION='sector_023', DONOR='sector_022', COST_GRANARY=COST.granary;
const intakeKinds=new Set(['city','granary','supply_depot']);
const scope=goal=>goal?.kind==='build_structures'&&goal.siteKind==='granary'
    && (goal.regionIds??[goal.territoryId]).includes(REGION);
const inspectGoal=g=>({id:g.id,status:g.status,reason:g.reason,budget:g.moneyBudget,paid:g.moneyUsed,
    createdSec:g.createdAtSec,deadlineSec:goalDeadlineAt(g),liveSiteIds:[...g.siteIds]});

// Controlled causal isolate, not a reconstruction of the long browser run:
// the synthetic materials depart from a real donor ledger and hit the normal
// receipt gate; no drive, worker time or autonomous battle is synthesized.
function prepareLoss(t) {
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState(
        ['Observer','Harbor','Valley','Heights'].map((name,i)=>({name,isHuman:i===0,aiExecutionMode:'local_rules'})),
        {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,mapSeed:'CIVIC-INTAKE-AUDIT-02'}));
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    assert.ok(sim);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:true,llmStrategyEnabled:false};
    const sites=()=>Object.values(state.worldSites.byId);
    const site=id=>state.worldSites.byId[id];
    const town=(region=REGION)=>getSettlementCargoEndpoint(state,region)?.settlement;
    const row=()=>state.totalWarSandbox.economy.bySettlementId[town()?.id];
    const ownSites=()=>sites().filter(s=>s.regionId===REGION&&s.ownerFactionId===F);
    const active=()=>[...sim.autonomyGoals.values()].filter(g=>g.factionId===F&&isActiveAutonomyGoal(g));
    const projects=()=>ownSites().filter(s=>s.kind==='granary'&&s.status==='constructing');
    const legalIntakes=()=>ownSites().filter(s=>intakeKinds.has(s.kind)&&isWorkingCivicIntakeSite(s)
        && getOperationalSettlementWarehouse(state,s.id,F,{territoryId:REGION}));
    const propose=()=>{
        state.battlefieldSummary=sim.buildSummarySnapshot();
        return createLocalRuleCommandDecision(F,state);
    };
    const submit=choice=>{
        state=engine.submitAiDecision(state,F,{...choice,proposals:[],researchSelection:null},{source:'local_rule',recordLocalCivicReview:true});
    };
    const cash=()=>state.factions[F].money;
    const at=seconds=>{sim.simTimeSec=seconds;state.simulationTimeMs=seconds*1000;};
    const step=seconds=>{at(seconds);stepStrategicWorldObjectives(sim,state);};

    assert.equal(state.territories[REGION].owner,F);
    for(const id of state.totalWarSandbox.settlements.byFactionId[F])
        state.totalWarSandbox.settlements.byId[id].storage.food=95;
    state.factions[F].money=3000;
    Object.assign(town().storage,{food:0,grain:0,power:40,industrial_materials:50,wood:0,masonry:0});
    Object.assign(town(DONOR).storage,{food:100,masonry:70,wood:80,fuel:60});
    const city=site('site:city:'+REGION);
    const xy=findNonOverlappingSiteSpot(state,{kind:'residential_block',factionId:F,existingSites:sites(),
        desiredX:city.planeX,desiredY:city.planeY,maxRingWorld:13,allowOccupyFarmland:false,
        acceptSpot:(x,y)=>ownsRegionPoint(state,F,REGION,x,y)});
    assert.ok(xy);
    const house=constructWorldSiteAtPoint(state,{kind:'residential_block',factionId:F,planeX:xy[0],planeY:xy[1],
        nowMs:1000,chargeCost:false,immediateOperational:true,
        placement:{regionId:REGION,onlyNew:true,allowOccupyFarmland:false,maxRingWorld:0}});
    assert.ok(house.ok,house.error);
    at(128);
    assert.equal(damageWorldSite(state,city.id,city.hp+1).destroyed,true);
    assert.equal(state.territories[REGION].owner,F,'placed house retains actual regional authority');
    at(170);
    advanceEconomySimulation(state,{nowMs:170000,battlefield:sim});
    assert.ok(row()?.civilianProvision.food.unmet>0);
    assert.equal(needsRationIntakeRecovery(state,F,REGION,town(),row(),ownSites()),true);
    assert.deepEqual(legalIntakes(),[]);
    at(173.5);
    const opening=propose();
    assert.ok(opening.commandIntents.some(scope),JSON.stringify(opening.commandIntents));
    submit(opening);
    const goal=active().find(scope);
    assert.ok(goal);
    const recorded=Object.values(state.aiDecisionRecords).find(record=>record.civicReview?.goalId===goal.id);
    assert.equal(recorded?.source,'local_rule');
    assert.equal(recorded?.civicReview.status,'accepted');
    assert.ok(recorded.accepted.some(({goalId})=>goalId===goal.id));
    assert.equal(goal.createdAtSec,173.5);
    assert.equal(goal.issuer,'ai');
    assert.equal(goal.source,'agent');
    assert.equal(goal.deadlineSeconds,900);
    assert.equal(goal.moneyBudget,COST_GRANARY);
    assert.equal(goal.moneyUsed,0);
    const cashBefore=cash();
    step(173.5);
    const [original]=projects();
    assert.ok(original);
    assert.equal(original.civilPlan.goalId,goal.id);
    assert.equal(cash(),cashBefore-COST_GRANARY);
    assert.equal(goal.moneyUsed,COST_GRANARY);
    assert.deepEqual(legalIntakes(),[]);
    const required=original.materialsRequired;
    assert.equal(required,3);

    at(256);
    const cargo=Object.fromEntries(Object.entries(getSiteWorkCargo(original)).map(([kind,count])=>[kind,required*count]));
    const donor=getSettlementCargoEndpoint(state,DONOR);
    assert.ok(donor&&spendSettlementCargo(state,donor,cargo),'debit this batch from a real same-owner donor');
    const shipment={constructionSiteId:original.id,targetTerritory:REGION,batches:required,siteKind:original.kind,
        projectStart:original.builtAtMs,siteX:original.planeX,siteY:original.planeY,cargo,civicIntakeMaterialRelief:true,
        reserved:true,pickedUp:true};
    const unloading={mode:'road',status:'unloading',factionId:F,targetSiteId:original.id,
        cargoHandling:{siteId:original.id,operation:'unloading',phase:'complete'}};
    assert.equal(acceptConstructionShipment(state,unloading,shipment,original.id,sim),true);
    assert.equal(site(original.id).materialsDelivered,required);
    assert.equal(acceptConstructionShipment(state,unloading,shipment,original.id,sim),false,'same batch is not accepted twice');
    assert.equal(site(original.id).status,'constructing');
    assert.ok(site(original.id).constructionLaborSeconds>2,'two seconds after materials arrive is not a normal commissioning window');
    assert.deepEqual(legalIntakes(),[]);
    at(258);
    assert.equal(damageWorldSite(state,original.id,site(original.id).hp+1).destroyed,true);
    assert.equal(site(original.id).status,'ruined');
    assert.equal(acceptConstructionShipment(state,unloading,shipment,original.id,sim),false);

    at(260);
    advanceEconomySimulation(state,{nowMs:260000,battlefield:sim});
    step(260);
    assert.equal(state.territories[REGION].owner,F);
    assert.equal(town().factionId,F);
    assert.equal(row().factionId,F);
    const ration=row().civilianProvision.food;
    assert.ok(ration.requested>0&&ration.used<ration.requested&&ration.unmet>0,ration);
    assert.equal(isWorkingCivicIntakeSite(site(house.site.id)),true);
    assert.deepEqual(legalIntakes(),[]);
    assert.equal(needsRationIntakeRecovery(state,F,REGION,town(),row(),ownSites()),true);
    assert.equal(getCivicConstructionStatus(state,F,'granary',getFactionEraIndex(state.factions[F]),REGION).ready,true);
    assert.equal(availableCivicPlanningCash(state,F,active())>=COST_GRANARY,true,'actual uncommitted cash is not the original limit');
    assert.deepEqual(inspectGoal(goal),{id:goal.id,status:'blocked',reason:'construction_budget_exhausted',
        budget:COST_GRANARY,paid:COST_GRANARY,createdSec:173.5,deadlineSec:1073.5,liveSiteIds:[]});
    assert.deepEqual(projects(),[]);
    assert.equal(recommendTownMilling(state,F,[])?.territoryId,REGION,'with no duplicate commitment this district is still eligible');
    assert.ok(!scope(recommendTownMilling(state,F,active())));
    assert.ok(!propose().commandIntents.some(scope),'regular local planner does not issue a duplicate');
    const order={type:'AUTONOMY_GOAL',kind:'build_structures',territoryId:REGION,siteKind:'granary',count:1,priority:3};
    const execute=(input,faction=F,actor=goal.issuer)=>executeAutonomyGoal(sim,state,faction,input,{actor});
    const duplicate=execute(order);
    assert.equal(duplicate.ok,false);
    assert.match(duplicate.error,/已有同类或冲突目标/);
    assert.equal(site(original.id).status,'ruined');
    t.diagnostic(JSON.stringify({simSec:sim.simTimeSec,goal:inspectGoal(goal),ration,
        operatingHome:true,legalReceivingSites:legalIntakes().length,availableCash:availableCivicPlanningCash(state,F,active()),
        materialBatches:required,constructionLaborSeconds:original.constructionLaborSeconds}));
    return {sim,state,goal,originalId:original.id,cash,site,projects,active,at,step,propose,submit,execute,order,legalIntakes};
}

test('granary loss diagnostic: a paid goal stays blocked until expiry even with legal civil need and cash',t=>{
    const f=prepareLoss(t);
    const before=f.cash();
    const expiry=goalDeadlineAt(f.goal);
    f.step(expiry-0.05);
    assert.equal(f.goal.status,'blocked');
    assert.ok(f.active().includes(f.goal));
    f.at(expiry);
    // Give the authority its normal staggered goal update, without a long live run.
    for(let i=0;i<5;i++){f.sim.stepCount++;stepAutonomyGoals(f.sim,f.state,0.05);}
    assert.equal(f.goal.status,'failed');
    assert.equal(f.goal.reason,'deadline_reached');
    assert.equal(f.goal.moneyUsed,COST_GRANARY);
    assert.equal(f.cash(),before);
    assert.equal(f.site(f.originalId).status,'ruined');
});

test('the same issuer can raise a spent budget, but only actual cash pays a fresh footprint',t=>{
    const f=prepareLoss(t);
    const {goal}=f;
    const change={operation:'set',goalId:goal.id,expectedRevision:goal.revision,moneyBudget:COST_GRANARY*2};
    assert.equal(f.execute(change,'faction_2').ok,false,'foreign actor has no authority');
    assert.equal(f.execute(change,F,'endpoint').ok,false,'another issuer cannot take over');
    assert.equal(f.execute({...change,territoryId:DONOR}).ok,false,'budget amendment cannot broaden territorial authority');
    assert.equal(f.execute({...change,expectedRevision:goal.revision+1}).ok,false,'revision guards apply');
    assert.equal(f.execute({...change,moneyBudget:goal.moneyUsed-1}).ok,false,'spent cash cannot be erased');
    const before=f.cash();
    assert.equal(f.execute(change).ok,true);
    assert.equal(f.cash(),before,'adjusting a cap is not a deposit or payment');
    assert.equal(goal.moneyUsed,COST_GRANARY);
    f.state.factions[F].reservedMoney=before-COST_GRANARY+1;
    f.step(264);
    assert.equal(goal.reason,'waiting_construction_funds','an increased cap never bypasses actual cash');
    assert.deepEqual(f.projects(),[]);
    f.state.factions[F].reservedMoney=0;
    f.step(268);
    const [replacement]=f.projects();
    assert.ok(replacement&&replacement.id!==f.originalId);
    assert.equal(replacement.civilPlan.goalId,goal.id);
    assert.equal(f.cash(),before-COST_GRANARY);
    assert.equal(goal.moneyUsed,COST_GRANARY*2);
    assert.equal(f.site(f.originalId).status,'ruined');
    assert.deepEqual(f.legalIntakes(),[],'new paid construction is not an operating warehouse');
    f.step(272);
    assert.equal(f.projects().length,1,'subsequent objective updates do not open duplicate work');
});

test('same-source cancellation releases the commitment, not cash, and normal AI may pay once for a new goal',t=>{
    const f=prepareLoss(t);
    const old=f.goal, before=f.cash();
    assert.equal(f.execute({operation:'cancel',goalId:old.id,expectedRevision:old.revision}).ok,true);
    assert.equal(old.status,'cancelled');
    assert.equal(old.moneyUsed,COST_GRANARY);
    assert.equal(f.cash(),before);
    assert.equal(f.execute({operation:'set',goalId:old.id,expectedRevision:old.revision,moneyBudget:COST_GRANARY*2}).ok,false,
        'cancelled goals cannot be revived by a budget command');
    const choice=f.propose();
    assert.ok(choice.commandIntents.some(scope),JSON.stringify(choice.commandIntents));
    f.submit(choice);
    const [next]=f.active().filter(scope);
    assert.ok(next&&next.id!==old.id);
    assert.equal(f.execute(f.order).ok,false,'the replacement commitment prevents duplicate admission');
    f.step(264);
    f.step(268);
    assert.equal(f.projects().length,1);
    assert.notEqual(f.projects()[0].id,f.originalId);
    assert.equal(f.projects()[0].civilPlan.goalId,next.id);
    assert.equal(next.moneyUsed,COST_GRANARY);
    assert.equal(f.cash(),before-COST_GRANARY);
    assert.equal(f.site(f.originalId).status,'ruined');
});
