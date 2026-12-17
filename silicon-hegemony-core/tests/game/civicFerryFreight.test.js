import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { WORLD_SITE_KINDS as SITE } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { createSettlement, indexSettlements } from '../../src/game/totalWarSandboxSchema.js';
import { getBaseMapRaster, SOVEREIGNTY_SEA_SLOT } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { commitOwnerGridEdits, decodeOwnerGrid, getSlotForFaction } from '../../src/game/sovereignty/sovereigntyField.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';

const OWNER = 'faction_1', WEST = 'civic_west', EAST = 'civic_east';

function twoCivicIslands(t) {
    const raw = createInitialGameState([{ name: 'Twin Harbors', isHuman: true }, { name: 'Observer', isHuman: false }], {
        startMode: 'PROCEDURAL_CAMPAIGN', mapSeed: 'MEDICINE-FERRY-01', archetype: 'archipelago',
        regionCount: 36, frontierFounding: true, pixelSandbox: true, startingEra: ERA_IDS.PRIMITIVE,
    });
    const island = (id, name, x, left, right, neighbour) => ({
        id, name, planeX: x, planeY: .5, terrain: 'PLAINS', neighbors: [], seaNeighbors: [neighbour],
        polygon: [[left,.22],[right,.22],[right,.78],[left,.78]],
    });
    const regions = [island(WEST,'West Harbor',.28,.10,.42,EAST), island(EAST,'East Harbor',.635,.58,.90,WEST)];
    raw.campaignMap = { ...raw.campaignMap, tilesById:null, tileIds:[], territoriesById:undefined,
        regionIds:regions.map(region=>region.id), regionsById:Object.fromEntries(regions.map(region=>[region.id,region])) };
    raw.territories = Object.fromEntries(regions.map(({id,name,terrain,neighbors,seaNeighbors})=>[
        id,{id,name,terrain,neighbors,seaNeighbors,owner:OWNER,economy:100,population:120000,
            resources:{food:100,minerals:100,fuel:100,rareEarths:0}},
    ]));
    const state = new RealtimeSimulationEngine().initializeState(raw);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    state.factions[OWNER].industryResearchIds=['prim_star_navigation'];
    state.factions[OWNER].money=3000;
    state.totalWarSandbox.settlements=indexSettlements(regions.map(({id})=>createSettlement({
        id:'settlement:'+id,territoryId:id,factionId:OWNER,storage:{medicine:id===WEST?18:0,food:45,wood:80,stone:40,metal:30},
    })));
    const raster=getBaseMapRaster(state.campaignMap);
    raster.mountainMask?.fill(0);
    raster.mountainDist?.fill(255);
    const field=state.sovereigntyField, grid=decodeOwnerGrid(field), slot=getSlotForFaction(field,OWNER);
    for(let i=0;i<grid.length;i++)grid[i]=raster.regionGrid[i]===0 || raster.regionGrid[i]===1 ? slot : SOVEREIGNTY_SEA_SLOT;
    commitOwnerGridEdits(state,grid,new Set(Array.from({length:150},(_,i)=>i)));
    state.worldSites.byId=Object.fromEntries(regions.map(({id,planeX,planeY,name})=>{
        const siteId='site:civic-city:'+id;
        return [siteId,{id:siteId,kind:SITE.CITY,isMainCity:true,planeX,planeY,name,ownerFactionId:OWNER,
            regionId:id,level:1,population:120000,status:'operational',hp:600,maxHp:600}];
    }));
    state.worldSites.revision++;
    const stock=id=>state.totalWarSandbox.settlements.byId['settlement:'+id].storage;
    const port=(planeX,planeY)=>constructWorldSiteAtPoint(state,{factionId:OWNER,kind:SITE.NAVAL_BASE,
        planeX,planeY,chargeCost:false,immediateOperational:true});
    const departure=port(.415,.5), destination=port(.585,.5);
    for(const item of [departure,destination])assert.ok(item.ok,item.error);
    const sim=new BattlefieldSimulation({capacity:32,seed:447});
    sim._lastAutoLogisticsSec=100_000;
    sim._lastSocietyConvertSec=100_000;
    sim._civilianBirthAccumByFaction=Object.fromEntries(Object.keys(state.factions).map(id=>[id,-100_000]));
    return {state,sim,stock,departure:departure.site,destination:destination.site};
}

test('uncrewed civilian ferry actually crosses and credits a single medicine receipt at the receiving dock',t=>{
    const {state,sim,stock,departure,destination}=twoCivicIslands(t);
    const built=queueTransportVehicleBuild(sim,state,OWNER,'sea',{immediate:true,chargeCost:false});
    assert.ok(built.ok,built.error);
    const dispatched=dispatchSettlementSupplyOrder(sim,state,OWNER,{
        originTerritory:WEST,targetTerritory:EAST,transportMode:'sea',resource:'medicine',amount:5,keepReserve:false,
    });
    assert.ok(dispatched.ok,dispatched.error);
    const {convoy}=dispatched;
    assert.equal(convoy.mode,'sea');
    assert.equal(convoy.shipment.originSiteId,departure.id);
    assert.equal(convoy.targetSiteId,destination.id);
    assert.deepEqual(convoy.shipment.cargo,{medicine:5});
    assert.equal(sim.aliveListLen,0);
    assert.equal(convoy.crewKey,undefined);
    assert.equal(stock(WEST).medicine,13);
    assert.equal(stock(EAST).medicine,0);
    const departureX=convoy.x;
    const step=()=>{
        state.simulationTimeMs=Math.round((sim.simTimeSec+.05)*1000);
        sim._fixedStep(.05,state);
    };
    const observedWorkers=new Set();
    let farthestX=departureX, receipt;
    for(let i=0;i<4200 && !receipt;i++){
        step();
        for(let j=0;j<sim.aliveListLen;j++){
            const worker=sim.aliveIndices[j];
            assert.equal(sim.role[worker],ROLE.WORKER,'only civilian porters may appear in this fixture');
            assert.equal(sim.factionIds[sim.factionIdx[worker]],OWNER);
            observedWorkers.add(sim.unitUid[worker]);
        }
        assert.equal(convoy.carriedUnitCount ?? 0,0);
        farthestX=Math.max(farthestX,convoy.x);
        receipt=sim.settlementShipmentHistory[OWNER]?.find(row=>row.convoyId===convoy.id);
        if(!receipt)assert.equal(stock(EAST).medicine,0,'an in-transit promise is not warehouse stock');
    }
    assert.ok(farthestX>.55 && farthestX-departureX>.12,'the same ferry must physically reach the far shore');
    assert.equal(receipt?.status,'delivered');
    assert.ok(receipt.settledAtMs>0 && receipt.settledAtMs===state.simulationTimeMs);
    assert.equal(receipt.arrivalSiteId,destination.id);
    assert.deepEqual(receipt.deliveredCargo,{medicine:5});
    assert.deepEqual(receipt.returnedCargo,{});
    assert.deepEqual(receipt.lostCargo,{});
    for(let i=0;i<20;i++)step();
    assert.equal(sim.settlementShipmentHistory[OWNER].filter(row=>row.convoyId===convoy.id).length,1);
    assert.equal(stock(WEST).medicine+stock(EAST).medicine,18);
    assert.equal(stock(EAST).medicine,5);
    assert.equal(observedWorkers.size,2,'one civilian porter at each dock');
    assert.equal(convoy.carriedUnitCount ?? 0,0);
    t.diagnostic('Medicine 18→13 at origin, 0→5 at destination; two shore porters, zero passengers; one receipt at '+receipt.settledAtMs+' ms.');
});
