import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../../silicon-hegemony-core/src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import { queueTransportVehicleBuild } from '../../../silicon-hegemony-core/src/game/battlefield/transportFleet.js';
import { dispatchSettlementSupplyOrder } from '../../../silicon-hegemony-core/src/game/battlefield/logistics/settlementSupplyOrders.js';
import { planeDistanceMetres } from '../../../silicon-hegemony-core/src/game/battlefield/navigation/planarCourse.js';

// Move the seeded paid cargo under the ordinary Core first, so the in-game
// browser only has to exercise the normal rolling phase. No trails or arrivals are seeded.
export function makeCivicFreightTrailFixture() {
    const engine=new RealtimeSimulationEngine(),fid='faction_1';
    let state=engine.initializeState(buildProceduralCampaignGameState([{name:'Orchard',isHuman:true},{name:'Haven',isHuman:false}],{
        pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    }));
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    Object.assign(state.totalWarSandbox.settlements.byId['settlement:sector_001'].storage,{food:150,fuel:24});
    state.totalWarSandbox.settlements.byId['settlement:sector_002'].storage.food=15;
    assert.ok(queueTransportVehicleBuild(sim,state,fid,'road',{immediate:true,chargeCost:false,count:1}).ok);
    const delivery=dispatchSettlementSupplyOrder(sim,state,fid,{originTerritory:'sector_001',targetTerritory:'sector_002',
        resource:'food',amount:7,transportMode:'road',keepReserve:false});
    assert.ok(delivery.ok,delivery.error);
    const c=delivery.convoy;
    let startedAt=null;
    for(let i=0;i<420;i++){
        state=engine.advanceSimulation(state,250);
        if(c.status!=='enroute')continue;
        startedAt??=[c.x,c.y];
        if(planeDistanceMetres(startedAt,[c.x,c.y])>=4)break;
    }
    assert.ok(startedAt && c.status==='enroute' && c.shipment.cargo.food===7 &&
        planeDistanceMetres(startedAt,[c.x,c.y])>=4,JSON.stringify({status:c.status,clock:state.simulationTimeMs,startedAt}));
    return { state,sim,convoyId:c.id,point:[c.x,c.y],dispose:()=>disposeBattlefieldSimulation(state.battlefieldSessionId) };
}
