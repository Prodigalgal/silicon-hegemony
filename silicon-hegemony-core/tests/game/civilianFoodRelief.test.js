import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { findContinuousLandPath } from '../../src/game/battlefield/continuousPathfinding.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { assessCivilianFoodRelief, civicRationPickupPenalty } from '../../src/game/battlefield/logistics/civilianFoodRelief.js';
import { dispatchSettlementSupplyOrder, stepAutonomousSettlementSupply } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { stepRoadSettlementShipment } from '../../src/game/battlefield/logistics/roadShipmentRecovery.js';
import { chooseCivicWarehouseHandoff } from '../../src/game/battlefield/logistics/civicWarehouseHandoff.js';
import { getSurfaceConvoyBodyScale } from '../../src/game/battlefield/battlefieldVehicleBounds.js';
import { getOperationalSettlementWarehouse } from '../../src/game/battlefield/logistics/settlementCargo.js';

const FACTION = 'faction_1';
const MILL = { type: 'food_processing', slots: 3 };
const SUMMARY = { demand: { food: 6 }, productionLines: { lines: [MILL] } };

test('a powered mill can turn limited supplementary grain into food; unpowered stock or incoming cargo cannot masquerade as rations', () => {
    const settlement = { id: 'town', factionId: FACTION, storage: { food: 0, grain: 0, power: 4 } };
    const state = { factions: { [FACTION]: { startingEra: 'silicon' } } };
    const base = assessCivilianFoodRelief(state, settlement, SUMMARY);
    assert.deepEqual([base.emergency, base.foodOrder, base.grainOrder], [true, 12, 12]);
    const promised = assessCivilianFoodRelief(state, settlement, SUMMARY,
        [{ cargo: { food: 9 }, etaSec: 110 }, { cargo: { grain: 4 }, etaSec: 120 }]);
    assert.deepEqual([promised.foodOrder, promised.grainOrder], [0, 0]);
    const off = { ...settlement, storage: { food: 0, grain: 20, power: 0 } };
    assert.deepEqual([assessCivilianFoodRelief(state, off, SUMMARY).foodOrder,
        assessCivilianFoodRelief(state, off, SUMMARY).grainOrder], [12, 0]);
    assert.equal(assessCivilianFoodRelief(state, settlement, { ...SUMMARY, productionLines: { lines: [] } }).grainOrder, 0);
    assert.equal(assessCivilianFoodRelief(state, settlement, SUMMARY, [], {}).grainOrder, 0, 'last-cycle mill cannot substitute for a removed plant');
});

function fixture(t) {
    const engine = new RealtimeSimulationEngine();
    const raw = buildProceduralCampaignGameState([{ name: 'Orchard', isHuman: false }, { name: 'Harbor', isHuman: true }], {
        pixelSandbox: true, startingEra: 'silicon', frontierFounding: false, regionCount: 48,
        archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    raw.battlefieldSessionId = 'civilian-relief:' + t.name;
    let state = engine.initializeState(raw);
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    state.realtime.lastEconomyTickMs = 600_000;
    sim._lastAutoLogisticsSec = sim._lastSocietyConvertSec = 600;
    const owned = Object.values(state.worldSites.byId).filter(site => site.kind === 'city' && site.ownerFactionId === FACTION);
    const from=owned.find(site=>site.regionId==='sector_001') ?? owned[0];
    const to=owned.find(site=>site.regionId==='sector_002') ?? owned.find(site=>site!==from
        && findContinuousLandPath(state.campaignMap,from.planeX,from.planeY,site.planeX,site.planeY).ok);
    assert.ok(to);
    assert.ok(getOperationalSettlementWarehouse(state, to.id, FACTION, { territoryId: to.regionId }));
    const rows = () => state.totalWarSandbox.settlements.byId;
    const town = site => rows()['settlement:' + site.regionId];
    for (const site of owned) Object.assign(town(site).storage, { food: 75, grain: 0, fuel: 0, power: 4 });
    Object.assign(town(from).storage, { food: 100, fuel: 5, grain: 40 });
    Object.assign(town(to).storage, { food: 0, grain: 0 });
    state.totalWarSandbox.economy.bySettlementId[town(to).id] = structuredClone(SUMMARY);
    assert.ok(queueTransportVehicleBuild(sim, state, FACTION, 'road', { immediate: true, chargeCost: false, count: 2 }).ok);
    return { sim, from, to, town, get state() { return state; }, tick(ms = 250) {
        state = engine.advanceSimulation(state, ms);
        return state;
    } };
}

test('a real autonomous food shipment starts before ordinary requests, arrives once and preserves donor stock accounting', t => {
    const f = fixture(t);
    for (let steps = 0; steps < 40 && !f.sim.convoys.some(c => c.shipment?.dispatchReason === 'civic_prepared_food_relief'); steps++) f.tick();
    const convoy = f.sim.convoys.find(c => c.shipment?.dispatchReason === 'civic_prepared_food_relief');
    assert.ok(convoy, JSON.stringify(f.sim.convoys.map(c => c.shipment)));
    assert.deepEqual(convoy.shipment.cargo, { food: 12 });
    assert.equal(f.town(f.from).storage.food, 88);
    assert.equal(f.town(f.to).storage.food, 0, 'not inventory until the actual depot accepts cargo');
    assert.equal(f.town(f.from).storage.fuel, 4);
    const receipts=()=>f.sim.settlementShipmentHistory[FACTION]?.filter(row=>row.targetTerritory===f.to.regionId)??[];
    for (let steps = 0; steps < 1000 && !receipts().some(row=>row.convoyId===convoy.id); steps++) f.tick();
    assert.deepEqual(receipts().map(row => [row.status, row.deliveredCargo.food]), [['delivered',12]],
        JSON.stringify({ s: f.sim.simTimeSec, convoy: { status: convoy.status, x: convoy.x, y: convoy.y }, receipts: receipts() }));
    assert.equal(f.town(f.to).storage.food,12);
    assert.equal(f.town(f.from).storage.food,88);
});

test('reserve-protected prepared food cannot be stripped; a powered town instead receives a bounded grain dispatch', t => {
    const f=fixture(t);
    for(const id of f.state.totalWarSandbox.settlements.byFactionId[FACTION]) {
        f.state.totalWarSandbox.settlements.byId[id].storage.food=24;
    }
    f.town(f.to).storage.food=0;
    const {sim}=f;
    sim.simTimeSec=1;
    stepAutonomousSettlementSupply(sim,f.state);
    const c=sim.convoys.find(c=>c.shipment?.dispatchReason==='civic_mill_grain_relief');
    assert.ok(c, JSON.stringify(sim.convoys.map(c=>c.shipment)));
    const units=c.shipment.cargo.grain;
    assert.ok(units >= 1 && units <= 12);
    assert.equal(f.town(f.from).storage.grain,40-units);
    assert.equal(f.town(f.from).storage.food,24);
    assert.equal(f.town(f.to).storage.grain,0);
    const firstReceipt = () => (sim.settlementShipmentHistory[FACTION] ?? []).find(row => row.convoyId === c.id);
    for (let steps = 0; steps < 1000 && !firstReceipt(); steps++) f.tick();
    assert.equal(firstReceipt()?.deliveredCargo.grain, units);
    assert.equal(f.town(f.to).storage.grain, units);
    advanceEconomySimulation(f.state, { battlefield: sim });
    const mill = f.state.totalWarSandbox.economy.bySettlementId[f.town(f.to).id].productionLines.lines
        .find(line => line.type === 'food_processing');
    assert.ok(mill.inputConsumed.grain > 0 && mill.output.food > 0,
        JSON.stringify({ computed: mill, actualReceipt: firstReceipt() }));
});

test('rerunning the planner while a legitimate food order is en route never buys the same rations twice', t => {
    const f = fixture(t);
    f.sim.simTimeSec = 1;
    stepAutonomousSettlementSupply(f.sim, f.state);
    const relief = () => f.sim.convoys.filter(c => c.shipment?.dispatchReason === 'civic_prepared_food_relief'
        && c.shipment.targetTerritory === f.to.regionId);
    assert.equal(relief().length, 1);
    f.sim.simTimeSec = 2.6;
    stepAutonomousSettlementSupply(f.sim, f.state);
    f.sim.simTimeSec = 4.2;
    stepAutonomousSettlementSupply(f.sim, f.state);
    assert.equal(relief().length, 1);
    assert.equal(f.town(f.from).storage.food, 88);
    assert.equal(f.town(f.from).storage.fuel, 4);
});

test('dense same-seed granary pickup reaches a real apron, loads and serves the deprived town without teleporting', t => {
    const engine = new RealtimeSimulationEngine();
    const fid = 'faction_2';
    const game = engine.initializeState(buildProceduralCampaignGameState(
        ['Observer', 'Wood Bay', 'Springfields', 'Coast'].map((name, index) => ({ name, isHuman: index === 0 })),
        { pixelSandbox: true,startingEra:'silicon',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT' }));
    const sim = getBattlefieldSimulation(game.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(game.battlefieldSessionId));
    let state = game;
    state.aiControls = { worldAutonomyEnabled:false, localFactionPlannerEnabled:false,llmStrategyEnabled:false };
    state.realtime.lastEconomyTickMs = 600_000;
    sim._lastAutoLogisticsSec = sim._lastSocietyConvertSec = sim._lastSettlementSupplyAtSec = 600;
    const byTerritory=id=>state.totalWarSandbox.settlements.byId['settlement:'+id];
    const granary=state.worldSites.byId['site:granary:0057'];
    const city=state.worldSites.byId['site:city:sector_041'];
    assert.equal(granary.regionId,'sector_047');
    assert.equal(granary.ownerFactionId,fid);
    for (const [i,kind] of ['forestry_camp','sawmill','quarry','masonry_kiln','farmstead'].entries()) {
        const j=i+1, id='pickup-fixture:'+kind;
        state.worldSites.byId[id] = { ...city,id,kind,isCapital:false,
            planeX:city.planeX+Math.cos(j*2.4)*.0016*j,planeY:city.planeY+Math.sin(j*2.4)*.0016*j,
            hp:120,maxHp:120,level:1,eraTier:4,status:'operational' };
    }
    state.worldSites.structureRevision++;
    byTerritory(granary.regionId).storage.food=125; byTerritory(granary.regionId).storage.fuel=9;
    byTerritory('sector_042').storage.food=0;
    assert.ok(queueTransportVehicleBuild(sim,state,fid,'road',{immediate:true,chargeCost:false,count:3}).ok);
    const created=dispatchSettlementSupplyOrder(sim,state,fid,{originTerritory:granary.regionId,originSiteId:granary.id,
        targetTerritory:'sector_042',resource:'food',amount:12,transportMode:'road',keepReserve:true});
    assert.ok(created.ok,created.error);
    const truck=created.convoy, seen=new Set(), steps=[];
    assert.equal(truck.status,'pickup');
    assert.equal(byTerritory('sector_042').storage.food,0);
    for(let j=0;j<5000;j++){
        state=engine.advanceSimulation(state,50); seen.add(truck.status);
        if(truck.cargoHandling?.operation==='loading') steps.push(truck.cargoHandling.phase);
        const receipt=(sim.settlementShipmentHistory[fid]??[]).find(row=>row.convoyId===truck.id);
        if(!receipt)continue;
        assert.equal(receipt.status,'delivered');
        assert.deepEqual(receipt.deliveredCargo,{food:12});
        assert.equal(receipt.targetTerritory,'sector_042');
        assert.equal(byTerritory('sector_042').storage.food,12);
        assert.ok(seen.has('pickup')&&seen.has('loading')&&seen.has('enroute')&&seen.has('unloading'));
        assert.ok(steps.length>0);
        t.diagnostic('dense 047→042 actual delivery @ '+receipt.settledAtMs+' ms, warehouse '+granary.id);
        return;
    }
    assert.fail(JSON.stringify({seen:[...seen],status:truck.status,at:[truck.x,truck.y],selected:truck._civilCircuitCurb,steps:steps.slice(-5)}));
});

test('a measured long haul starts a second physical food load before the first rations run out', t => {
    const f=fixture(t);
    const receipts=()=>(f.sim.settlementShipmentHistory[FACTION]??[]).filter(row=>row.targetTerritory===f.to.regionId && row.status==='delivered');
    for(let i=0;i<1200&&!receipts().length;i++) f.tick();
    assert.equal(receipts().length,1);
    assert.equal(receipts()[0].deliveredCargo.food,12);
    assert.ok(receipts()[0].travelSec>20);
    assert.equal(f.town(f.to).storage.food,12);
    const next=()=>f.sim.convoys.find(c=>c.shipment?.dispatchReason==='civic_food_lead_restock');
    for(let i=0;i<40&&!next();i++) f.tick();
    assert.ok(next(),'known actual lead time should trigger before this city has only one cycle of rations');
    assert.equal(f.town(f.to).storage.food,12);
    const nextId=next().id;
    for(let i=0;i<1200&&!receipts().some(x=>x.convoyId===nextId);i++) f.tick();
    const second=receipts().find(x=>x.convoyId===nextId);
    assert.ok(second?.deliveredCargo.food>=1,JSON.stringify(receipts()));
    assert.ok(f.town(f.from).storage.food>=24);
    const actual=receipts();
    assert.equal(new Set(actual.map(x=>x.convoyId)).size,actual.length);
    assert.equal(f.town(f.to).storage.food,actual.reduce((sum,row)=>sum+(row.deliveredCargo.food??0),0));
    assert.ok(f.town(f.to).storage.food<=48);
    t.diagnostic('prior lead '+receipts().at(-1).travelSec+'s, second physical receipt '+second.deliveredCargo.food+' at '+second.settledAtMs+'ms');
});

test('warehouse admission times out only before the first cargo is touched and refunds stock once, not fuel', t => {
    const f=fixture(t);
    const dispatched=dispatchSettlementSupplyOrder(f.sim,f.state,FACTION,{originTerritory:f.from.regionId,
        targetTerritory:f.to.regionId,resource:'food',amount:8,transportMode:'road',keepReserve:true});
    assert.ok(dispatched.ok);
    const truck=dispatched.convoy, index=()=>f.sim.convoys.indexOf(truck);
    truck.status='loading';
    truck.cargoHandling={siteId:truck.shipment.originSiteId,operation:'loading',phase:'waiting',moved:0};
    f.sim.simTimeSec=8;
    assert.equal(stepRoadSettlementShipment(f.sim,f.state,truck,index(),false),false);
    f.sim.simTimeSec=81;
    truck.cargoHandling.phase='carryCargo';
    assert.equal(stepRoadSettlementShipment(f.sim,f.state,truck,index(),false),false,'a touched load may finish');
    truck.cargoHandling.phase='waiting';
    assert.equal(stepRoadSettlementShipment(f.sim,f.state,truck,index(),false),false);
    f.sim.simTimeSec=152.99;
    assert.equal(stepRoadSettlementShipment(f.sim,f.state,truck,index(),false),false);
    f.sim.simTimeSec=153;
    assert.equal(stepRoadSettlementShipment(f.sim,f.state,truck,index(),false),true);
    assert.equal(f.town(f.from).storage.food,100);
    assert.equal(f.town(f.from).storage.fuel,4);
    assert.equal(f.town(f.to).storage.food,0);
    const rows=(f.sim.settlementShipmentHistory[FACTION]??[]).filter(x=>x.convoyId===truck.id);
    assert.equal(rows.length,1);
    assert.deepEqual([rows[0].reason,rows[0].status,rows[0].returnedCargo.food,rows[0].deliveredCargo.food],
       ['pickup_handler_stalled','returned',8,undefined]);
});

test('repeated returned ration pickups lower the whole blocked donor town in route priority until a real success',()=>{
    const returned=(originSiteId,settledAtSec)=>({mode:'road',originTerritory:'sector_013',targetTerritory:'sector_015',
        originSiteId,settledAtSec,status:'returned',reason:'pickup_handler_stalled',returnedCargo:{food:16}});
    const trace=[returned('a',298),returned('b',330),returned('a',560)];
    const local={sourceTerritory:'sector_013',siteId:'new-apron',targetTerritory:'sector_015',nowSec:600};
    assert.ok(civicRationPickupPenalty(trace,local)>70);
    assert.equal(civicRationPickupPenalty(trace,{...local,sourceTerritory:'sector_020'}),0);
    assert.equal(civicRationPickupPenalty(trace,{...local,nowSec:1100}),0);
    trace.push({mode:'road',originTerritory:'sector_013',targetTerritory:'sector_015',originSiteId:'new-apron',
        status:'delivered',settledAtSec:590,deliveredCargo:{food:12}});
    assert.equal(civicRationPickupPenalty(trace,local),0);
    assert.ok(civicRationPickupPenalty(trace,{...local,siteId:'b'})>70,'actual recovery belongs to the successful apron');
});
test('civilian relief switches to a reachable donor after repeated warehouse failures and credits only arrival',t=>{
    const ids=['sector_013','sector_020','sector_015'];
    const faction='faction_3';
    const create=(caseName)=>{
        const init=buildProceduralCampaignGameState(
            ['Observer','Wood Bay','Civic Relief','Coast'].map((name,i)=>({name,isHuman:i===0})),
            {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
                archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'});
        init.battlefieldSessionId='civilian-donor-priority:'+caseName;
        const engine=new RealtimeSimulationEngine();
        let game=engine.initializeState(init);
        const sim=getBattlefieldSimulation(game.battlefieldSessionId);
        t.after(()=>disposeBattlefieldSimulation(game.battlefieldSessionId));
        game.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
        game.realtime.lastEconomyTickMs=600_000;
        sim.simTimeSec=600;
        sim._lastAutoLogisticsSec=sim._lastSocietyConvertSec=sim._lastSettlementSupplyAtSec=600;
        const node=id=>game.totalWarSandbox.settlements.byId['settlement:'+id];
        for(const key of game.totalWarSandbox.settlements.byFactionId[faction])
            Object.assign(game.totalWarSandbox.settlements.byId[key].storage,{food:0,fuel:0});
        for(const id of ids.slice(0,2)){
            assert.equal(game.territories[id].owner,faction);
            Object.assign(node(id).storage,{food:100,fuel:6});
        }
        assert.equal(game.territories[ids[2]].owner,faction);
        assert.ok(queueTransportVehicleBuild(sim,game,faction,'road',{immediate:true,chargeCost:false,count:3}).ok);
        return {sim,node,get game(){return game;},advance(){game=engine.advanceSimulation(game,50);}};
    };
    const order=(scenario)=>dispatchSettlementSupplyOrder(scenario.sim,scenario.game,faction,{
        targetTerritory:ids[2],resource:'food',amount:12,transportMode:'road',keepReserve:true,
        foodForecast:{relief:'civic_prepared_food_relief',nextEtaSec:Infinity,inboundModes:new Set()},
    });
    const base=create('no-history');
    const pick=order(base);
    assert.ok(pick.ok,pick.error);
    const faster=pick.convoy.shipment.originTerritory;
    const alternate=ids.slice(0,2).find(id=>id!==faster);
    const after=create('actual-return');
    after.sim.settlementShipmentHistory[faction]=[410,466,520,552].map((settledAtSec,i)=>({
        id:800+i,status:'returned',reason:'pickup_handler_stalled',mode:'road',
        originTerritory:faster,originSiteId:'other-apron-'+i,targetTerritory:ids[2],settledAtSec,
        returnedCargo:{food:16},
    }));
    const chosen=order(after);
    assert.ok(chosen.ok,chosen.error);
    assert.equal(chosen.convoy.shipment.originTerritory,alternate);
    assert.equal(after.node(faster).storage.food,100);
    assert.equal(after.node(alternate).storage.food,88);
    assert.equal(after.node(ids[2]).storage.food,0,'a new reservation is not a delivered ration');
    let receipt;
    for(let step=0;step<4500&&!receipt;step++){
        after.advance();
        receipt=(after.sim.settlementShipmentHistory[faction]??[]).find(r=>r.convoyId===chosen.convoy.id);
    }
    assert.equal(receipt?.status,'delivered',JSON.stringify(receipt));
    assert.deepEqual(receipt.deliveredCargo,{food:12});
    assert.equal(after.node(ids[2]).storage.food,12);
});
test('a blocked coal handler releases the real warehouse berth before the next ration load spends anything',t=>{
    const f=fixture(t);
    f.town(f.from).storage.coal=38;
    const beforeCoal=f.town(f.from).storage.coal, destinationCoal=f.town(f.to).storage.coal;
    const cmd={originSiteId:f.from.id,originTerritory:f.from.regionId,targetTerritory:f.to.regionId,transportMode:'road'};
    const coal=dispatchSettlementSupplyOrder(f.sim,f.state,FACTION,{...cmd,resource:'coal',amount:5});
    assert.ok(coal.ok,coal.error);
    assert.equal(f.town(f.from).storage.coal,beforeCoal-5);
    const food=f.town(f.from).storage.food, fuel=f.town(f.from).storage.fuel;
    const ration={...cmd,resource:'food',amount:12,foodForecast:{
        relief:'civic_prepared_food_relief',nextEtaSec:Infinity,inboundModes:new Set(),
    }};
    const waits=dispatchSettlementSupplyOrder(f.sim,f.state,FACTION,ration);
    assert.equal(waits.ok,false);
    assert.equal(waits.reason,'waiting_civic_loading_berth');
    assert.equal(f.town(f.from).storage.food,food);
    assert.equal(f.town(f.from).storage.fuel,fuel);
    const truck=coal.convoy;
    truck.status='loading';
    truck.cargoHandling={siteId:f.from.id,operation:'loading',phase:'waiting',moved:0,
        civicApronBlocked:'no_walkable_terminal_pose'};
    f.sim.simTimeSec=1;
    const tick=()=>stepRoadSettlementShipment(f.sim,f.state,truck,f.sim.convoys.indexOf(truck),false);
    assert.equal(tick(),false);
    f.sim.simTimeSec=38;
    assert.equal(tick(),true);
    assert.equal(f.town(f.from).storage.coal,beforeCoal);
    assert.equal(f.town(f.to).storage.coal,destinationCoal);
    const released=(f.sim.settlementShipmentHistory[FACTION]??[]).find(r=>r.convoyId===truck.id);
    assert.deepEqual(released.returnedCargo,{coal:5});
    assert.equal(released.reason,'pickup_handler_stalled');
    const next=dispatchSettlementSupplyOrder(f.sim,f.state,FACTION,ration);
    assert.ok(next.ok,next.error);
    assert.equal(f.town(f.from).storage.food,food-12);
    assert.equal(f.town(f.to).storage.food,0,'the berth admission cannot create new inventory');
});

test('a city centre is not a handoff; the civic selector finds a real perimeter and gate on the traced yard',t=>{
    const raw=buildProceduralCampaignGameState(
        ['Observer','Wood Bay','Civic Relief','Coast'].map((name,i)=>({name,isHuman:i===0})),
        {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
            archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'});
    const game=new RealtimeSimulationEngine().initializeState(raw);
    t.after(()=>disposeBattlefieldSimulation(game.battlefieldSessionId));
    const site=game.worldSites.byId['site:city:sector_013'];
    assert.ok(site);
    const car={mode:'road',purpose:'transfer',eraIndex:4,x:.05686613595448724,y:.4072674348366156,yaw:2.96680598134972};
    const invalid={dock:[site.planeX,site.planeY],deck:[car.x,car.y],
        vehicle:[car.x,car.y],accessYaw:car.yaw,support:'tailgate',scale:getSurfaceConvoyBodyScale(car)};
    const plan=chooseCivicWarehouseHandoff(game,car,site,{operation:'loading'},invalid);
    assert.ok(plan);
    assert.notDeepEqual(plan.points.dock,invalid.dock);
    assert.notDeepEqual(plan.points.deck,invalid.deck);
    const staffed=chooseCivicWarehouseHandoff(game,car,site,{operation:'loading'},invalid,plan.points.dock);
    assert.ok(staffed?.walk?.length);
    assert.deepEqual(staffed.walk.at(-1),staffed.points.dock);
});