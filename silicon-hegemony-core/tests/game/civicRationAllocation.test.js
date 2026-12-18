import test from 'node:test';
import assert from 'node:assert/strict';
import { indexLivingRations } from '../../src/game/sandboxRations.js';
import { BATTLEFIELD_ROLES as R,ROLE_KEY_BY_CODE } from '../../src/game/battlefield/battlefieldCatalog.js';

test('actual refuge and hospital assignment transfer civilian rations to the receiving settlement without double-counting',()=>{
    const st={pixelSandboxEnabled:true,territories:{A:{id:'A',owner:'f'},B:{id:'B',owner:'f'}},
        worldSites:{byId:{home:{regionId:'A',ownerFactionId:'f',status:'operational'},safe:{regionId:'B',ownerFactionId:'f',status:'operational'}}},
        battlefieldSummary:{factionTotals:{f:{[ROLE_KEY_BY_CODE[R.CIVILIAN]]:3}}},
        totalWarSandbox:{settlements:{byTerritoryId:{A:'a',B:'b'},byId:{a:{id:'a',territoryId:'A',population:50},
            b:{id:'b',territoryId:'B',population:50}}}}};
    const sim={aliveListLen:3,aliveIndices:[0,1,2],alive:[1,1,1],role:[R.CIVILIAN,R.CIVILIAN,R.CIVILIAN],
        factionIds:['f'],factionIdx:[0,0,0],unitUid:[10,11,12],homeSiteId:['home','home','home'],
        civilianRefuges:new Map([[1,{uid:11,siteId:'safe',factionId:'f'}]]),
        medicalWoundsByUnit:new Map([[2,{uid:12,inHospital:'safe'}]])};
    const demand=indexLivingRations(st,sim);
    assert.equal(demand.get('a'),.075);
    assert.equal(demand.get('b'),.15);
    assert.ok(Math.abs([...indexLivingRations(st).values()].reduce((a,b)=>a+b)-[...demand.values()].reduce((a,b)=>a+b))<1e-8);
    sim.medicalWoundsByUnit.get(2).uid=999;
    assert.equal(indexLivingRations(st,sim).get('a'),.15);
});
