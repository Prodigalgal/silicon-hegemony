import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { collectRoadCargoWarehouses } from '../../src/game/battlefield/logistics/roadCargoWarehouses.js';
import { getOperationalSettlementWarehouse } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { ownsRegionPoint } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { liveFreightArrivals } from '../../src/game/battlefield/logistics/civicFreightForecast.js';

const owner='faction_1', origin='sector_001', destination='sector_002';
const amount=8, fuel=60, openingFood=100;
function fixture(withAlternate) {
    const engine=new RealtimeSimulationEngine();
    const raw=buildProceduralCampaignGameState([{name:'Orchard',isHuman:false},{name:'Harbor',isHuman:true}],{
        pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    });
    raw.battlefieldSessionId='civilian-disabled-receiver-control';
    raw.turnSeed=1250206;
    let state=engine.initializeState(raw);
    const session=state.battlefieldSessionId, sim=getBattlefieldSimulation(session);
    const town=id=>state.totalWarSandbox.settlements.byId['settlement:'+id];
    const from='site:city:'+origin, to='site:city:'+destination;
    const site=id=>state.worldSites.byId[id];
    function close(){disposeBattlefieldSimulation(session);}
    try {
        state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
        state.realtime.lastEconomyTickMs=600_000;
        sim._lastAutoLogisticsSec=sim._lastSocietyConvertSec=sim._lastSettlementSupplyAtSec=600;
        assert.ok(getOperationalSettlementWarehouse(state,from,owner,{territoryId:origin}));
        assert.ok(getOperationalSettlementWarehouse(state,to,owner,{territoryId:destination}));
        // Isolate this district's receiving choices; preserve other districts' original authority.
        for(const alt of collectRoadCargoWarehouses(state,owner,{territoryId:destination,resource:'food'})){
            if(alt.site.id!==to)alt.site.decommission=true;
        }
        const current=()=>collectRoadCargoWarehouses(state,owner,{territoryId:destination,resource:'food'}).map(x=>x.site.id);
        assert.deepEqual(current(),[to]);
        let alternate;
        if(withAlternate){
            const [x,y]=findNonOverlappingSiteSpot(state,{kind:'granary',factionId:owner,
                desiredX:site(to).planeX+.022,desiredY:site(to).planeY+.014,existingSites:Object.values(state.worldSites.byId),
                maxRingWorld:8,acceptSpot:(x,y)=>ownsRegionPoint(state,owner,destination,x,y)})??[];
            assert.ok(Number.isFinite(x)&&Number.isFinite(y),'controlled receiving yard');
            const result=constructWorldSiteAtPoint(state,{kind:'granary',factionId:owner,planeX:x,planeY:y,
                chargeCost:false,immediateOperational:true});
            assert.ok(result.ok,result.error);
            alternate=result.site.id;
            assert.deepEqual(new Set(current()),new Set([to,alternate]));
        }
        Object.assign(town(origin).storage,{food:openingFood,grain:0,fuel,power:4});
        Object.assign(town(destination).storage,{food:0,grain:0,power:4});
        assert.ok(queueTransportVehicleBuild(sim,state,owner,'road',{immediate:true,chargeCost:false,count:2}).ok);
        const tick=()=>{state=engine.advanceSimulation(state,250);};
        const dispatch=()=>{
            const res=dispatchSettlementSupplyOrder(sim,state,owner,{originTerritory:origin,targetTerritory:destination,
                transportMode:'road',resource:'food',amount,receivingSiteId:to});
            assert.ok(res.ok,JSON.stringify(res));
            assert.equal(res.convoy.targetSiteId,to);
            assert.deepEqual(res.convoy.shipment.cargo,{food:amount});
            return res.convoy;
        };
        const receipts=convoy=>(sim.settlementShipmentHistory[owner]??[]).filter(r=>r.convoyId===convoy.id);
        const until=(condition,convoy,beforeTick=()=>{})=>{
            for(let i=0;i<1200&&!condition();i++){
                beforeTick();
                tick();
            }
            assert.ok(condition(),JSON.stringify({sec:sim.simTimeSec,phase:convoy.status,
                receiver:convoy.targetSiteId,recovery:convoy.shipmentRecovery,
                apron:convoy.cargoHandling?.civicApronBlocked,receipts:receipts(convoy)}));
        };
        return {sim,from,to,alternate,site,town,dispatch,receipts,until,close,tick,get state(){return state;}};
    } catch(err){close();throw err;}
}

function firstDelivery(scene,disable) {
    const {sim,to,site,town,dispatch,receipts,until}=scene;
    const fuelBefore=town(origin).storage.fuel;
    const convoy=dispatch();
    assert.equal(town(origin).storage.food,openingFood-amount);
    assert.equal(town(origin).storage.fuel,fuelBefore-1,'one ordinary departure charge');
    assert.equal(town(destination).storage.food,0,'reservation is not custody');
    until(()=>convoy.status==='enroute',convoy);
    assert.equal(receipts(convoy).length,0);
    const changedAt=sim.simTimeSec;
    const pendingBefore=liveFreightArrivals(scene.state,convoy)[0]?.site.id??null;
    if(disable)site(to).disabled=true;
    const pendingAfter=liveFreightArrivals(scene.state,convoy)[0]?.site.id??null;
    let fuelBeforeSettlement;
    until(()=>receipts(convoy).length>0,convoy,()=>{fuelBeforeSettlement=town(origin).storage.fuel;});
    const fuelAfterSettlement=town(origin).storage.fuel;
    return {convoy,receipt:receipts(convoy)[0],changedAt,pendingBefore,pendingAfter,fuelBeforeSettlement,fuelAfterSettlement};
}

function checkReceipt(scene,result,{status,site,delivered=0,returned=0}) {
    const {receipt,convoy}=result;
    for(let i=0;i<12;i++)scene.tick();
    assert.deepEqual(scene.receipts(convoy),[receipt],'physical completion settles the original load only once');
    assert.equal(receipt.mode,'road');
    assert.equal(receipt.originTerritory,origin);
    assert.equal(receipt.targetTerritory,destination);
    assert.equal(receipt.status,status);
    assert.equal(receipt.arrivalSiteId,site);
    assert.deepEqual(receipt.deliveredCargo,delivered?{food:delivered}:{});
    assert.deepEqual(receipt.returnedCargo,returned?{food:returned}:{});
    assert.deepEqual(receipt.lostCargo,{});
    assert.equal(delivered+returned,amount);
    assert.ok(receipt.settledAtSec>result.changedAt,'real elapsed route after warehouse change');
    assert.ok(result.fuelAfterSettlement<=result.fuelBeforeSettlement,'settlement does not refund used departure fuel');
}

test('loaded rations return once if the only receiver closes, and arrive after the receiver genuinely reopens', t=>{
    const scene=fixture(false);
    t.after(scene.close);
    const closed=firstDelivery(scene,true);
    checkReceipt(scene,closed,{status:'returned',site:scene.from,returned:amount});
    assert.equal(closed.receipt.reason,'destination_unavailable');
    assert.equal(closed.receipt.returnTerritory,origin);
    assert.equal(closed.pendingBefore,scene.to);
    assert.equal(closed.pendingAfter,null);
    assert.equal(scene.site(scene.to).disabled,true);
    assert.equal(scene.town(origin).storage.food,openingFood);
    assert.equal(scene.town(destination).storage.food,0);

    // Let the truck park and the existing returned-route cooldown expire.
    // The reopened receiver gets one explicit normal order, no retry loop.
    scene.until(()=>scene.sim.simTimeSec>=closed.receipt.settledAtSec+13
        && !scene.sim.convoys.some(c=>c.id===closed.convoy.id&&c.shipmentRecovery),closed.convoy);
    assert.equal(scene.town(destination).storage.food,0);
    scene.site(scene.to).disabled=false;
    const reopened=firstDelivery(scene,false);
    checkReceipt(scene,reopened,{status:'delivered',site:scene.to,delivered:amount});
    assert.equal(reopened.pendingBefore,scene.to);
    assert.equal(reopened.pendingAfter,scene.to);
    assert.equal(scene.town(origin).storage.food,openingFood-amount);
    assert.equal(scene.town(destination).storage.food,amount);
    // An actual economy pass consumes only inventory, not the original quote.
    advanceEconomySimulation(scene.state,{nowMs:scene.state.simulationTimeMs,battlefield:scene.sim});
    const row=scene.state.totalWarSandbox.economy.bySettlementId[scene.town(destination).id];
    assert.ok(row.civilianProvision.food.requested>0);
    assert.equal(row.civilianProvision.food.unmet,0);
    assert.equal(row.civilianProvision.food.requested,row.civilianProvision.food.used);
    assert.equal(row.stockpileBefore.food,amount);
    t.diagnostic(JSON.stringify({closedAt:closed.changedAt,returnedAt:closed.receipt.settledAtSec,
        reopenedDeliveryAt:reopened.receipt.settledAtSec,rations:row.civilianProvision.food}));
});

test('already-loaded food redirects to a real enabled receiver, not to the disabled original endpoint', t=>{
    const scene=fixture(true);
    t.after(scene.close);
    assert.ok(getOperationalSettlementWarehouse(scene.state,scene.alternate,owner,{territoryId:destination}));
    const arrived=firstDelivery(scene,true);
    checkReceipt(scene,arrived,{status:'delivered',site:scene.alternate,delivered:amount});
    assert.equal(scene.site(scene.to).disabled,true);
    assert.equal(arrived.pendingAfter,null);
    assert.equal(scene.town(origin).storage.food,openingFood-amount);
    assert.equal(scene.town(destination).storage.food,amount);
    t.diagnostic(JSON.stringify({disabled:scene.to,enabled:scene.alternate,load:arrived.convoy.id,
        changedAt:arrived.changedAt,receivedAt:arrived.receipt.settledAtSec}));
});

test('only road ration quotes exclude the disabled receiver, without reserving a truck or touching inventory',t=>{
    const scene=fixture(false);
    t.after(scene.close);
    const quote=resource=>dispatchSettlementSupplyOrder(scene.sim,scene.state,owner,{originTerritory:origin,targetTerritory:destination,
        transportMode:'road',amount,resource,receivingSiteId:scene.to,routeQuote:true});
    assert.equal(quote('food').ok,true);
    const convoys=scene.sim.convoys.length;
    scene.site(scene.to).disabled=true;
    assert.equal(quote('food').reason,'no_receiving_site');
    assert.equal(quote('grain').reason,'no_receiving_site');
    assert.equal(quote('medicine').ok,true,'other deliveries keep their existing admission policy');
    assert.deepEqual([scene.town(origin).storage.food,scene.town(origin).storage.fuel,scene.town(destination).storage.food],
        [openingFood,fuel,0]);
    assert.equal(scene.sim.convoys.length,convoys);
});