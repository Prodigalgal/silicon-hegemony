import test from 'node:test';
import assert from 'node:assert/strict';
import { civicFreightLedger,civicFreightSchematic } from '../../src/components/hud/civicFreightLedger.js';
const fid='us';
const state={pixelSandboxEnabled:true,factions:{us:{isHuman:true}},territories:{a:{owner:fid},b:{owner:fid},c:{owner:fid},x:{owner:'foreign'}},
    worldSites:{byId:Object.fromEntries(['a','b','c','x'].map(id=>[id,{id,regionId:id,ownerFactionId:id==='x'?'foreign':fid}]))}};
const shipment={originTerritory:'a',originSiteId:'a',receivingSiteId:'b',targetTerritory:'b',targetFactionId:fid,cargo:{food:9},
    circuitLeg:0,circuitNext:{targetTerritory:'c',receivingSiteId:'c',targetFactionId:fid,cargo:{food:6}}};
const car={id:17,mode:'road',purpose:'transfer',factionId:fid,status:'loading',shipment};

test('planned second stop and loading are separate manifests, not stock credits',()=>{
    const records=civicFreightLedger({convoys:[car]},state,fid,'a');
    assert.deepEqual(records.map(row=>[row.id,row.status,row.cargo.food]),[['17:0','loading',9],['17:1','awaiting_second_stop',6]]);
    assert.equal(records[0].delivered,undefined);
    assert.equal(records[1].etaSec,null);
    assert.deepEqual(civicFreightSchematic(records[1],state,fid),
        {id:'17:1',factionId:fid,from:'b',to:'c',waiting:true,returned:false});
});

test('receipts distinguish intake, actual return and loss, and prevent duplicate debit display',()=>{
    const receipts={settlementShipmentHistory:{[fid]:[
        {convoyId:17,circuitLeg:1,mode:'road',originSiteId:'a',originTerritory:'a',targetTerritory:'c',status:'returned',
            reason:'destination_full',arrivalSiteId:'b',returnTerritory:'b',returnedCargo:{food:6}},
        {convoyId:17,circuitLeg:0,mode:'road',originSiteId:'a',originTerritory:'a',targetTerritory:'b',
            status:'delivered',arrivalSiteId:'b',deliveredCargo:{food:9}},
    ]}};
    const records=civicFreightLedger({...receipts,convoys:[car]},state,fid,'a');
    assert.equal(records.length,2);
    assert.deepEqual(records[0].delivered,{});
    assert.deepEqual(records[0].returned,{food:6});
    assert.equal(records[0].reason,'destination_full');
    assert.equal(records[0].returnSiteId,'b');
    assert.equal(records[0].approachSiteId,'b');
    assert.equal(civicFreightSchematic(records[0],state,fid),null);
    assert.deepEqual(records[1].delivered,{food:9});
    assert.deepEqual(records[1].lost,{});
});
test('pauses and reassignment use real runtime reasons; foreign or mixed payloads are not exposed',()=>{
    const sim={convoys:[
        {...car,shipmentCapacityWait:{untilSec:20}},
        {...car,id:18,factionId:'foreign'},
        {...car,id:19,shipment:{...shipment,targetTerritory:'x',circuitNext:null}},
        {...car,id:20,shipment:{...shipment,circuitNext:null,cargo:{food:3,ammunition:5}}},
        {...car,id:21,shipment:{...shipment,circuitNext:null},shipmentRecovery:{siteId:'c',reason:'route_blocked'}},
    ]};
    const rows=civicFreightLedger(sim,state,fid,'a');
    assert.deepEqual(rows.map(row=>row.id),['17:0','17:1','21:0']);
    assert.equal(rows[0].status,'waiting_warehouse_capacity');
    assert.equal(rows[0].reason,'destination_full');
    assert.equal(rows[2].status,'returning_cargo');
    assert.equal(rows[2].reason,'route_blocked');
    assert.equal(civicFreightSchematic(rows[2],state,fid).to,'c');
    assert.deepEqual(civicFreightLedger({...sim,isRemoteReplica:true},state,fid,'a'),[]);
});
