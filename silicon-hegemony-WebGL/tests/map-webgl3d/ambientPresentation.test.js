import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene } from 'three';
import { AmbientPresentation, readPresentationProfile } from '../../src/map-webgl3d/ambientPresentation.js';
import { civicFxProfile } from '../../src/map-webgl3d/civicFeedbackPolicy.js';

const VISIBLE={minPx:.4,minPy:.4,maxPx:.6,maxPy:.6};
const anchors=[{wx:.5,wy:.4,wz:.45,scale:1, yStart:.6,civicAmbient:true,regionId:'visible'},
    {wx:.6,wy:.4,wz:.55,scale:1,yStart:.6,civicAmbient:true,regionId:'hidden'},
    {wx:400,wy:.4,wz:500,scale:1,yStart:.6,civicAmbient:true,regionId:'visible'},
    {wx:.7,wy:.4,wz:.6,scale:1,yStart:.6,civicAmbient:false,regionId:'other'}];

test('ambient quality separates finite counts, actual point mask texture, duration and screen density from Core state',t=>{
    const scene=new Scene(), layer=new AmbientPresentation(scene);
    t.after(()=>layer.dispose());
    const state=Object.freeze({simStep:1243,clock:7300});
    const visibility=new Set(['visible']);
    const settings=q=>({profile:civicFxProfile(q),bounds:VISIBLE,chimneyAnchors:anchors,dt:.025,cameraDistance:12,dpr:3,visibility,state});
    const run=q=>{
        const values=[];
        for(let n=0;n<300;n++) values.push(layer.step(settings(q)));
        return Math.max(...values);
    };
    assert.equal(run('off'),0);
    assert.equal(run('low'),0);
    assert.equal(scene.children.length,0);
    const medium=run('medium');
    assert.ok(medium>=10 && medium<=24);
    assert.equal(layer.mask.image.width,16);
    assert.equal(layer.cloud.material.uniforms.uDpr.value,1.25);
    assert.ok(layer.live.every(v=>v.regionId==='visible' && v.life===1.7));
    const high=run('high');
    assert.ok(high>=35 && high<=72);
    assert.equal(layer.mask.image.width,64);
    assert.equal(layer.cloud.material.uniforms.uDpr.value,1.75);
    assert.ok(layer.live.some(v=>!v.regionId));
    assert.ok(layer.live.filter(v=>v.regionId).every(v=>v.regionId==='visible' && v.life===3.4));
    assert.deepEqual(state,{simStep:1243,clock:7300});
    assert.equal(scene.children.length,1);
    assert.equal(layer.step({...settings('high'),cameraDistance:69}),0);
    assert.equal(layer.cloud.visible,false);
    run('high');
    const before=layer.live.map(p=>p.age);
    layer.step({...settings('high'),paused:true});
    assert.deepEqual(layer.live.map(p=>p.age),before);
    layer.step({...settings('high'),visibility:new Set()});
    assert.ok(layer.live.every(p=>!p.regionId), 'losing visibility immediately culls chimney points');
    assert.equal(layer.step(settings('off')),0);
    assert.equal(scene.children.length,0);
    assert.equal(layer.mask,null);
    t.diagnostic('medium/high actual peak '+ medium +'/'+high+' points; 16/64 px masks, 1.7/3.4 s maximum lifetime');
});

test('reduced-motion and constrained-device fallbacks retain civic markings without animated ambient nodes',()=>{
    const host=(quality,reduced,cores,coarse)=>({
        document:{documentElement:{dataset:{civicFxQuality:quality,reducedMotion:String(reduced)}}},
        navigator:{hardwareConcurrency:cores},matchMedia:()=>({matches:coarse}),
    });
    for(const h of [host('high',true,12,false),host('high',false,4,false),host('high',false,12,true)]) {
        const p=readPresentationProfile(h);
        assert.deepEqual([p.slots,p.airborne,p.motion],[2,0,false]);
    }
    assert.equal(readPresentationProfile(host('off',true,4,true)).slots,0);
    assert.equal(readPresentationProfile(host('high',false,12,false)).airborne,72);
});


test('stationary ambient particles upload no GPU attributes across 120 paused frames; cull and resume still upload compact data', t=>{
    const scene=new Scene(), layer=new AmbientPresentation(scene);
    t.after(()=>layer.dispose());
    const profile=civicFxProfile('high'), visibility=new Set(['visible']);
    const opts={profile,bounds:VISIBLE,chimneyAnchors:anchors,dt:.025,cameraDistance:12,dpr:3,visibility};
    for(let i=0;i<150;i++)layer.step(opts);
    const cloud=layer.cloud, pool=layer.live, box=layer.box;
    const attrs=Object.values(cloud.geometry.attributes);
    const versions=()=>attrs.map(a=>a.version);
    const initial=versions(), count=layer.live.length;
    assert.ok(count>=35 && attrs.length===4);
    assert.equal(layer.drawnPoints,0);
    cloud.onBeforeRender();
    assert.equal(layer.drawnPoints,count);
    for(let i=0;i<120;i++){
        assert.equal(layer.step({...opts,paused:true,dpr:1}),count);
        assert.equal(layer.drawnPoints,0);
        assert.equal(layer.live,pool);
        assert.equal(layer.box,box);
    }
    assert.deepEqual(versions(),initial);
    assert.equal(cloud.material.uniforms.uDpr.value,1,'DPR can update without uploading particle attributes');
    const stationary=layer.live.map(p=>p.age);
    visibility.delete('visible');
    const culled=layer.step({...opts,paused:true});
    assert.ok(culled>0 && culled<count);
    assert.ok(layer.live.every(p=>!p.regionId));
    assert.deepEqual(versions(),initial.map(v=>v+1));
    assert.ok(layer.live.every(p=>stationary.includes(p.age)));
    for(const attr of attrs) assert.deepEqual(attr.updateRanges,[{start:0,count:culled*attr.itemSize}]);
    assert.equal(cloud.geometry.drawRange.count,culled);
    cloud.onBeforeRender();
    assert.equal(layer.drawnPoints,culled);
    layer.step(opts);
    assert.deepEqual(versions(),initial.map(v=>v+2));
    assert.equal(layer.step({...opts,paused:true,cameraDistance:69}),0);
    assert.equal(cloud.visible,false);
    assert.equal(layer.drawnPoints,0);
    assert.equal(cloud.geometry.drawRange.count,0);
    t.diagnostic('120 stationary paused frames: 0 attribute uploads queued; one cull + one resume queue 4 each.');
});

test('quality cycling releases each actual Points mesh and all three resources once, with no Off allocations', t=>{
    const scene=new Scene(), layer=new AmbientPresentation(scene);
    t.after(()=>layer.dispose());
    const clouds=new Set(), disposeCounts={geometry:0,material:0,texture:0};
    const opts={bounds:VISIBLE,chimneyAnchors:anchors,dt:.025,cameraDistance:12,visibility:new Set(['visible'])};
    for(let i=0;i<24;i++){
        const active={...opts,profile:civicFxProfile(i%2===0?'high':'medium')};
        assert.ok(layer.step(active)>0);
        const cloud=layer.cloud;
        assert.equal(scene.children.length,1);
        assert.ok(!clouds.has(cloud));
        clouds.add(cloud);
        cloud.geometry.addEventListener('dispose',()=>disposeCounts.geometry++);
        cloud.material.addEventListener('dispose',()=>disposeCounts.material++);
        layer.mask.addEventListener('dispose',()=>disposeCounts.texture++);
        for(let frame=0;frame<4;frame++){
            assert.equal(layer.step({...opts,profile:civicFxProfile('off')}),0);
            assert.equal(layer.cloud,null);
            assert.equal(layer.mask,null);
            assert.equal(layer.drawnPoints,0);
            assert.equal(scene.children.length,0);
        }
        assert.deepEqual(disposeCounts,{geometry:i+1,material:i+1,texture:i+1});
    }
    layer.dispose();
    assert.deepEqual(disposeCounts,{geometry:24,material:24,texture:24});
    t.diagnostic('24 on→off cycles released all 72 resource instances exactly once (24 geometry, 24 material, 24 masks).');
});
