import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleVehicleShockPose } from '../../src/map-webgl3d/units/shockwavePose.js';
import { spawnProjectileImpactEffects } from '../../src/map-webgl3d/webglProjectileImpactEffects.js';
import { spawnBoulderImpact, spawnVolumetricExplosion, spawnMissileImpactBlast } from '../../src/map-webgl3d/volumetric/volumetricImpactEffects.js';
import { MAX_DUST_SKIRTS } from '../../src/map-webgl3d/volumetric/volumetricEffectResources.js';
import { PROJECTILE_KINDS as P, IMPACT_KINDS as I, IMPACT_SURFACES as S } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';

test('vehicle pose follows the simulation clock and identity; reduced motion preserves landing timing',()=>{
    const e={kind:'vehicle-wave',uid:3,tier:'flip',side:-1,startedSec:2,untilSec:3};
    for(const t of [1,3,4,NaN]) assert.equal(sampleVehicleShockPose(e,3,t),null);
    assert.equal(sampleVehicleShockPose(e,4,2.5),null);assert.equal(sampleVehicleShockPose({...e,kind:undefined},3,2.5),null);
    const p=sampleVehicleShockPose(e,3,2.5);assert.equal(p.roll,-Math.PI);assert.ok(p.lift>1);assert.equal(p.travel,.5);
    assert.deepEqual(sampleVehicleShockPose(e,3,2.5),p);assert.equal(sampleVehicleShockPose(e,3,2).lift,0);
    const reduced=sampleVehicleShockPose(e,3,2.5,true);assert.equal(reduced.travel,p.travel);assert.equal(reduced.lift,0);assert.ok(Math.abs(reduced.roll)<0.1);
    const h=sampleVehicleShockPose({...e,tier:'hop'},3,2.5),r=sampleVehicleShockPose({...e,tier:'rock'},3,2.5);
    assert.ok(p.lift>h.lift && h.lift>r.lift);assert.equal(sampleVehicleShockPose({...e,tier:'bad'},3,2.5),null);
});
test('actor contact anchors one pooled expanding wave on the ground; no duplicate burst or elevated circle',()=>{
    function run(kind,impact,quality='medium',reduced=false,surface=S.VEHICLE,n=1){
        const layer={_spawnStamp:0, fireballs:[],smokeVolumes:[],dustSkirts:[]};
        const volume={};
        for(const [fn,method] of [[spawnBoulderImpact,'spawnBoulderImpact'],[spawnVolumetricExplosion,'spawnVolumetricExplosion'],[spawnMissileImpactBlast,'spawnMissileImpactBlast']]) volume[method]=(...a)=>fn(layer,...a);
        for(let i=0;i<n;i++) spawnProjectileImpactEffects({impactKind:impact,projectileKind:kind,surface,
            wx:5,wz:8,groundY:1,contactY:3,worldRad:.2,models:{spawn(){}},volumetricVfx:volume,random:()=>.5,vfxQuality:quality,reducedMotion:reduced});
        return layer;
    }
    for(const [kind,impact] of [[P.BOULDER,I.BOULDER_IMPACT],[P.ARTILLERY_SHELL,I.ARTILLERY_BLAST],[P.DRONE_MISSILE,I.MISSILE_HIT]]) {
        const l=run(kind,impact);assert.equal(l.dustSkirts.length,1);
        const d=l.dustSkirts[0];assert.ok(d.startR<d.endR && d.y>1 && d.y<1.1);
        assert.equal(run(kind,impact,'off').dustSkirts.length,0);assert.equal(run(kind,impact,'high',true).dustSkirts.length,0);
        assert.equal(run(kind,impact,'low').dustSkirts.length,0);
    }
    assert.equal(run(P.ARTILLERY_SHELL,I.ARTILLERY_BLAST,'medium',false,S.VEHICLE,MAX_DUST_SKIRTS+3).dustSkirts.length,MAX_DUST_SKIRTS);
    assert.equal(run(P.ARTILLERY_SHELL,I.ARMOR_RICOCHET).dustSkirts.length,0);
});
