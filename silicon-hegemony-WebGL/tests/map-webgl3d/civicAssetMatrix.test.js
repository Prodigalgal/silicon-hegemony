import '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Scene } from 'three';
import { CIVIC_PRODUCTION_SITE_KINDS } from '@silicon-hegemony/core/game/civicFacilityAvailability.js';
import { SITE_ASSET_IDS as S, STRUCTURE_ASSET_IDS as STRUCTURE, UNIT_ASSET_IDS as U } from '../../src/assets/artAssetContracts.js';
import { getProceduralAssetEntry } from '../../src/assets/proceduralAssetPack.js';
import { createIndustrySiteBundle } from '../../src/map-webgl3d/models/industrySiteModels.js';
import { createCivicShuttleBody, disposeCivicShuttleDisplay, syncCivicShuttleDisplay } from '../../src/map-webgl3d/units/webglCivicShuttles.js';

import { applyCivicShuttleFrame, getDisplayedCivicShuttles, makeCivicShuttleFrame } from '../../src/services/civicShuttleReplica.js';

const fixed = Object.freeze({
    civilian_factory:[STRUCTURE.CIVILIAN_FACTORY],
    server_node:[S.SERVER_NODE], farmstead:[S.FARMSTEAD_ANCIENT,S.FARMSTEAD_SILICON],
    granary:[S.GRANARY_ANCIENT,S.GRANARY_MODERN], farmland:[S.FARMLAND],
});
function validateBundle(bundle,name) {
    assert.ok(bundle,name);
    const meshes=Object.values(bundle).filter(v=>v?.isBufferGeometry);
    assert.ok(meshes.length,name);
    for(const geometry of meshes){
        const xyz=geometry.getAttribute('position');
        assert.ok(xyz.count>=3&&xyz.array.every(Number.isFinite),name);
        geometry.computeBoundingBox();
        assert.ok(geometry.boundingBox.min.toArray().concat(geometry.boundingBox.max.toArray()).every(Number.isFinite),name);
    }
    return meshes;
}
test('16 civic production site kinds have geometry; the railway hall is separately included',()=>{
    for(const name of [...CIVIC_PRODUCTION_SITE_KINDS,'rail_works']){
        const slots=fixed[name];
        const direct=getProceduralAssetEntry('site.'+name);
        let list;
        try {list=slots?slots.map(id=>getProceduralAssetEntry(id)?.factory()):[direct?direct.factory():createIndustrySiteBundle(name)];}
        catch(error){throw new Error(name+': '+error.message,{cause:error});}
        for(const bundle of list)for(const g of validateBundle(bundle,name))g.dispose();
    }
});
test('13 registered civilian person models (4 workers, 4 residents, 5 care workers)',()=>{
    const ids=[...['PRIMITIVE','INDUSTRIAL','MODERN','SILICON'].flatMap(era=>[U['WORKER_'+era],U['CIVILIAN_'+era]]),
        ...['EARLY','CLASSICAL','INDUSTRIAL','MODERN','SILICON'].map(era=>U['MEDIC_'+era])];
    assert.equal(new Set(ids).size,13);
    for(const id of ids)for(const g of validateBundle(getProceduralAssetEntry(id)?.factory(),id))g.dispose();
});
test('four visibly distinct road shuttle bodies, with real deck transition, hold badge and removal',()=>{
    const variants=[0,1,2,3].map(createCivicShuttleBody);
    const hulls=variants.map((g,i)=>{validateBundle({g},i);return Array.from(g.getAttribute('position').array).join(',');});
    assert.equal(new Set(hulls).size,4);
    variants.forEach(g=>g.dispose());
    const runtime={scene:new Scene(),sampleSurfaceElev:()=>.65};
    const car=(eraIndex,factionId='faction_1')=>({eraIndex,factionId,mode:'road',x:.44,y:.53,yaw:.13,
        shuttlePhase:eraIndex===3?'hold_exit':'boarding',passengerTransfer:{ramp:{deck:[.44,.528],shore:[.44,.526],deckHeight:.22,width:.12,deployment:.3}}});
    const active=[car(1),car(2),car(3),car(4),car(4,'faction_2')];
    const sim={societyStats:{_civicShuttleService:{active,history:[]}}};
    assert.deepEqual(syncCivicShuttleDisplay(runtime,sim,'faction_1'),{cart:1,steam:1,road:1,silicon:1,ramps:4,holds:1});
    const first=new Matrix4(),next=new Matrix4();
    runtime._civicShuttleDisplay.ramp.getMatrixAt(0,first);
    active[0].passengerTransfer.ramp.deployment=.8;
    syncCivicShuttleDisplay(runtime,sim,'faction_1');
    runtime._civicShuttleDisplay.ramp.getMatrixAt(0,next);
    assert.notDeepEqual(first.elements,next.elements);
    assert.deepEqual(syncCivicShuttleDisplay(runtime,null,'faction_1'),{cart:0,steam:0,road:0,silicon:0,ramps:0,holds:0});
    disposeCivicShuttleDisplay(runtime);
    assert.equal(runtime.scene.children.length,0);
});
test('Worker pose frames interpolate and carry no passenger identity, route or private receipt',()=>{
    const car={id:42,factionId:'faction_1',mode:'road',eraIndex:3,x:.2,y:.4,yaw:Math.PI-.09,
        shuttlePhase:'driving',people:[{uid:'private-rider'}],waypoints:[[1,2]],requestId:'private-request'};
    const auth={societyStats:{_civicShuttleService:{active:[car],history:[{requestId:'private-history'}]}}};
    const mirror={isLocalWorkerReplica:true};
    const one=makeCivicShuttleFrame(auth);
    assert.doesNotMatch(JSON.stringify(one),/private-|waypoints|history/);
    applyCivicShuttleFrame(mirror,one,0,false);
    car.x=.3;car.yaw=-Math.PI+.11;
    applyCivicShuttleFrame(mirror,makeCivicShuttleFrame(auth),100,false);
    const partial=getDisplayedCivicShuttles(mirror,147.5)[0];
    assert.equal(partial.x,.25);
    assert.ok(Math.abs(partial.yaw-Math.PI)<.03);
    applyCivicShuttleFrame(mirror,makeCivicShuttleFrame(auth),200,true);
    assert.equal(getDisplayedCivicShuttles(mirror,200)[0].x,.3);
    applyCivicShuttleFrame(mirror,[],300,false);
    assert.deepEqual(getDisplayedCivicShuttles(mirror,300),[]);
});