import assert from 'node:assert/strict';
import test from 'node:test';
import { makeCivicFreightTrailObserver, needsCivicTrailUpload } from '../src/map-webgl3d/civicFreightTrailPolicy.js';

const sample=(x=.5,fields={})=>({id:1,x,y:.5,factionId:'orchard',mode:'road',purpose:'transfer',status:'enroute',
    shipment:{cargo:{food:4}},...fields});
const bounds={minPx:.4,maxPx:.6,minPy:.4,maxPy:.6};
function observe(){
    const read=makeCivicFreightTrailObserver();
    return (tick,convoys=[sample()],overrides={})=>read({
        convoys,stateKey:'loaded-control',factionId:'orchard',tickMs:tick,paused:false,bounds,
        visibility:new Set(['west','east']),profile:{slots:4,motion:true},
        regionOf:x=>x<.501?'west':'east',civicOwner:()=>true,...overrides,
    });
}

test('only actual physical friendly road freight produces a finite recent trail, never a plan',()=>{
    const run=observe();
    const excluded=[
        sample(.5,{id:2,factionId:'other'}),
        sample(.5,{id:3,shipment:null}),
        sample(.5,{id:4,shipment:{cargo:{abstractUnsupportedSupply:9}}}),
        sample(.5,{id:5,mode:'rail'}),
        sample(.5,{id:6,shipmentRecovery:{reason:'warehouse_unavailable'}}),
    ];
    const start=run(0,[sample(),...excluded]);
    assert.equal(start.roads,1);
    assert.equal(start.segments.length,0);
    assert.equal(run(250,[sample(),...excluded]).segments.length,0);
    const moving=run(500,[sample(.5006),...excluded]);
    assert.equal(moving.segments.length,1);
    assert.equal(moving.segments[0].a.x,.5);
    assert.equal(moving.segments[0].b.x,.5006);
    assert.ok(moving.segments[0].opacity[1]>moving.segments[0].opacity[0]);
    assert.equal(run(700,[sample(.5006,{status:'unloading'})]).segments.length,0);
});

test('pause freezes actual trail clock; reduced/off, fog, history, and very large leaps cannot reveal old paths',()=>{
    const run=observe();
    run(0);
    const move=run(250,[sample(.5005)]);
    const stop=run(500,[sample(.5005)],{paused:true});
    assert.equal(stop.clock,250);
    assert.deepEqual(stop.segments,move.segments);
    assert.equal(run(800,[sample(.53)],{visibility:new Set(['west'])}).segments.length,0);
    run(900);
    assert.equal(run(1100,[sample(.53)]).segments.length,0);
    assert.equal(run(1800,[sample(.5306)],{profile:{motion:false,slots:2}}).enabled,false);
    assert.equal(run(1950,[sample(.5307)]).segments.length,0,'do not replay the accumulated disabled period');
    run(2100,[sample(.5315)]);
    assert.equal(run(2300,[sample(.532)],{stateKey:'another-save'}).segments.length,0);
    assert.equal(run(2200,[sample(.5315)],{stateKey:'another-save'}).segments.length,0);
});

test('a segment loses visibility as soon as either endpoint loses legal access; quality limits the active trucks',()=>{
    const run=observe();
    const fleet=dx=>Array.from({length:16},(_,i)=>sample(.5007+dx,{id:i,y:.501+i*.003}));
    assert.equal(run(0,fleet(0),{profile:{motion:true,slots:2}}).roads,2);
    const across=run(200,fleet(.0007),{profile:{motion:true,slots:2}});
    assert.equal(across.segments.length,2);
    const hidden=run(210,fleet(.0007),{visibility:new Set(['east']),profile:{motion:true,slots:2}});
    assert.equal(hidden.segments.length,0,'cannot leak the west portion of a currently visible truck path');
    const notOwn=run(400,fleet(.001),{civicOwner:()=>false});
    assert.equal(notOwn.roads,0);
});

test('no GPU upload for a frozen duplicate frame; geometry/opacity, count and edited ground are dirty',()=>{
    const segments=[{a:{x:.5,y:.5},b:{x:.5006,y:.5},opacity:[.30,.62]}];
    assert.equal(needsCivicTrailUpload(null,segments,3,3),true);
    assert.equal(needsCivicTrailUpload(segments,structuredClone(segments),3,3),false);
    assert.equal(needsCivicTrailUpload(segments,[],3,3),true);
    assert.equal(needsCivicTrailUpload(segments,segments,3,4),true);
    const edited=structuredClone(segments);
    edited[0].opacity[1]=.5;
    assert.equal(needsCivicTrailUpload(segments,edited,3,3),true);
    edited[0].opacity[1]=segments[0].opacity[1];
    edited[0].b.x=.5011;
    assert.equal(needsCivicTrailUpload(segments,edited,3,3),true);
});
