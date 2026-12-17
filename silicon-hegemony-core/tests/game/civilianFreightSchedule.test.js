import test from 'node:test';
import assert from 'node:assert/strict';
import { foodDispatchAdvice, freightGoalCoverage, summarizeCivicFreight } from '../../src/game/battlefield/logistics/civilianFreightSchedule.js';

test('a medicine goal never suppresses food in the same town; coverage unions actual goal resources', () => {
    const targets = [{kind:'stockpile_target',territoryId:'a',resourceType:'medicine'},
        {kind:'stockpile_target',territoryId:'a',resourceType:'wood'}];
    assert.deepEqual([...freightGoalCoverage(targets).get('a')],['medicine','wood']);
    assert.deepEqual([...freightGoalCoverage([...targets,{kind:'restore_settlement',territoryId:'a'}]).get('a')],['medicine','wood','food']);
});

test('a delayed ration load permits just one emergency faster mode, timely deliveries prevent duplicate requests', () => {
    const town = {storage:{food:2}};
    const summary = {production:{food:0},demand:{food:4}};
    const late = {amount:9,etaSec:99,mode:'road'};
    const early = {amount:9,etaSec:1,mode:'rail'};
    assert.equal(foodDispatchAdvice(town,summary,[early],12).fast,false);
    assert.equal(foodDispatchAdvice(town,summary,[early],12).unmet,0);
    assert.equal(foodDispatchAdvice(town,summary,[late],12).fast,true);
    assert.equal(foodDispatchAdvice(town,summary,[late],12).unmet,10);
    assert.equal(foodDispatchAdvice(town,summary,[late,late],12).unmet,0);
});

test('freight ledger separates waiting and in transit and does not expose another faction shipment', () => {
    const base = {mode:'road',x:.2,y:.3,status:'enroute',shipment:{targetTerritory:'a',cargo:{food:4},originSiteId:'source'}};
    const sim = {convoys:[{...base,id:3,factionId:'a'},{...base,id:4,factionId:'b'},{...base,id:5,factionId:'a',shipmentCapacityWait:true}]};
    const state = {territories:{a:{owner:'a'}}};
    assert.deepEqual(summarizeCivicFreight(sim,state,'a','a').map(v=>[v.id,v.status,v.etaSec]),[[3,'in_transit',12],[5,'waiting_warehouse_capacity',null]]);
    assert.deepEqual(summarizeCivicFreight(sim,state,'b','a'),[]);
    assert.deepEqual(summarizeCivicFreight({...sim,isRemoteReplica:true},state,'a','a'),[]);
});
