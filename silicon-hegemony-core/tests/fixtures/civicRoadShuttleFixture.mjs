import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getCivicShuttleRoute } from '../../src/game/battlefield/logistics/civicRoadShuttle.js';
import { findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { ownsRegionPoint } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { hasClearLandLine } from '../../src/game/battlefield/continuousPathfinding.js';
import { planeDistanceMetres, offsetInPlane } from '../../src/game/battlefield/navigation/planarCourse.js';
import { routeHeading } from '../../src/game/battlefield/navigation/routeGeometry.js';
import { LIMB_INJURY } from '../../src/game/battlefield/simulation/medicalWounds.js';

const F='faction_1';
export function openCivicRoadShuttleFixture(startingEra,assisted,{sessionId}={}) {
    const engine=new RealtimeSimulationEngine();
    const initial=createInitialGameState([{name:'Civic',isHuman:true},{name:'River'}],{
        startMode:'PROCEDURAL_CAMPAIGN',pixelSandbox:true,startingEra,frontierFounding:false,
        regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    });
    // The map seed pins geography; the session ID also seeds starting resident positions.
    if(sessionId)initial.battlefieldSessionId=sessionId;
    const state=engine.initializeState(initial);
    const sim=ensureBattlefieldSimulation(state),era=state.factions[F].era.index;
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    const cities=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===F);
    const from=cities.find(a=>cities.some(b=>a!==b&&planeDistanceMetres([a.planeX,a.planeY],[b.planeX,b.planeY])<280
        &&hasClearLandLine(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,0)));
    const to=from&&cities.find(b=>from!==b&&planeDistanceMetres([from.planeX,from.planeY],[b.planeX,b.planeY])<280
        &&hasClearLandLine(state.campaignMap,from.planeX,from.planeY,b.planeX,b.planeY,0));
    assert.ok(to);
    const parking=(id,city,near)=>{
        const guess=offsetInPlane([city.planeX,city.planeY],routeHeading(city.planeX,city.planeY,near.planeX,near.planeY),10);
        const point=findNonOverlappingSiteSpot(state,{kind:'motor_pool',factionId:F,desiredX:guess[0],desiredY:guess[1],maxRingWorld:15,
            acceptSpot:(x,y)=>ownsRegionPoint(state,F,city.regionId,x,y),existingSites:Object.values(state.worldSites.byId)});
        assert.ok(point);
        return state.worldSites.byId[id]={id,kind:'motor_pool',ownerFactionId:F,regionId:city.regionId,
            planeX:point[0],planeY:point[1],hp:100,maxHp:100,level:1,eraTier:era,status:'operational',buildProgress:1};
    };
    const origin=parking('shuttle-test-origin',from,to),dest=parking('shuttle-test-destination',to,from);
    state.worldSites.structureRevision++;
    const route=getCivicShuttleRoute(state,origin,dest,era);
    assert.ok(route);
    const {ramp}=route;
    const passenger=(offset)=>{
        const [x,y]=offsetInPlane(ramp.shore,ramp.yaw,offset);
        const i=sim.spawnUnit({factionId:F,role:ROLE.CIVILIAN,x,y,exactPosition:true,campaignMap:state.campaignMap,ignoreFactionLimit:true});
        assert.ok(i>=0);
        assert.equal(sim.taskState[i],0);
        return i;
    };
    const rider=passenger(1.25), companion=passenger(2.15);
    if(assisted)sim.medicalWoundsByUnit.set(rider,{uid:sim.unitUid[rider],rehabilitated:true,missingLimbs:LIMB_INJURY.LEFT_LEG});
    const cupboard=()=>state.totalWarSandbox.settlements.byId['settlement:'+origin.regionId].storage;
    cupboard().fuel=12;
    return {sim,state,rider,companion,origin,dest,cupboard,era,route,dispose:()=>disposeBattlefieldSimulation(state.battlefieldSessionId)};
}

