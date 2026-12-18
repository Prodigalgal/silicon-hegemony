import test from 'node:test';
import assert from 'node:assert/strict';
import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { isRoleUnlockedForEra } from '@silicon-hegemony/core/game/eraCatalog.js';
import { getDefaultArtAssetRegistry } from '../../src/assets/index.js';
import { CONVOY_ASSET_IDS as C, TACTICAL_UNIT_ASSET_IDS as T } from '../../src/assets/artAssetContracts.js';
import { DETAIL_PALETTES } from '../../src/assets/animation/actionDetails/catalog.js';
import { createDetailCursor, sampleActorDetail, sampleDetailPose, resolveDetailActions } from '../../src/map-webgl3d/units/roleActionDetails.js';

const axes=['pitch','roll','gazeYaw','gazePitch','limb'];
function signature(clip,rootOnly=false) {
    const out={}, vals=[];
    for (let n=0; n<=24; ++n) {
        sampleDetailPose(clip.id,n/24,out);
        for (const key of (rootOnly?axes.slice(0,2):axes)) vals.push(out[key]);
    }
    const max=Math.max(...vals.map(Math.abs));
    assert.ok(max>0.15,clip.id+' has no readable pose');
    // Mirrors and uniform amplitude changes do not count as independent scores.
    const sign=Math.sign(vals.find(x=>Math.abs(x)>.03));
    return vals.map(x=>Math.round(50*x*sign/max)).join(',');
}


test('every live palette offers at least 20 visually different tracks with neutral endpoints',()=>{
    for(const p of Object.values(DETAIL_PALETTES)){
        assert.ok(p.clips.length>=20,p.name);

        assert.equal(new Set(p.clips.map(d=>signature(d,true))).size,p.clips.length,p.name+' root-only poses');
        for(const d of p.clips){
            assert.ok(Number.isInteger(d.arm));
            for(const t of [0,1]) for(const k of axes) assert.equal(sampleDetailPose(d.id,t)[k],0,d.id);
        }
    }
});

test('actual live registry covers every unlocked role and era, each formation, powered convoy and civic skin', t=>{
    const registry=getDefaultArtAssetRegistry(), counts=[];
    let combo=0, cells=0;
    for(let era=0;era<5;era++){
        let n=0;
        for(const role of Object.values(R)){
            if(!isRoleUnlockedForEra(role,era))continue;
            const a=registry.resolveUnitArchetype(role,era);
            const rig=registry.getUnitRigProfile(a.rigProfileId);
            const p=resolveDetailActions({entityKind:'ground',role,era,rigProfileId:a.rigProfileId,isVehicle:!!rig.isVehicle,isMounted:!!rig.isMounted});
            assert.ok(p?.clips.length>=20,a.assetId);
            cells+=p.clips.length; n++; combo++;
        }
        counts.push(n);
    }
    assert.deepEqual(counts,[13,16,19,20,20]);
    const formationAssets=Object.values(T);
    for(const assetId of formationAssets) assert.ok(resolveDetailActions({entityKind:'formation',assetId})?.clips.length>=20,assetId);
    assert.equal(resolveDetailActions({entityKind:'formation',assetId:T.BOARD_EVENT_CARRIER}),DETAIL_PALETTES.road);
    const notPowered=[C.AIRDROP_CRATE,C.CARGO_WAGON,C.FUEL_TANKER,C.MUNITIONS_BOXCAR];
    for(const assetId of Object.values(C)){
        const p=resolveDetailActions({entityKind:'convoy',assetId});
        if(notPowered.includes(assetId)){assert.equal(p,null);continue;}
        assert.ok(p.travel.length>=20,assetId+' continually moving service');
    }
    for(const era of [0,2,3,4]) assert.ok(resolveDetailActions({entityKind:'shuttle',era}).travel.length>=20);
    assert.equal(resolveDetailActions({entityKind:'unknown'}),null);
    t.diagnostic(combo+' bound ground combinations / '+cells+' authored role-era repertoire cells; '+formationAssets.length+' bound formation palettes, 7 self-propelled convoy and 4 shuttle variants. Not audited runtime action counts.');
});

test('unchanged flat cruise is not a synthetic bump, load shift or idle gesture clock',()=>{
    const c=createDetailCursor(),snap={palette:DETAIL_PALETTES.road,moving:true,speed:.6,grade:0,bank:0,yaw:0,load:0};
    for(let n=0;n<440;n++)assert.equal(sampleActorDetail(snap,88,n*.1,c),null);
    snap.speed=.9;
    sampleActorDetail(snap,88,44,c);assert.equal(c.cue,'accelerate');
    const count=c.input.t;sampleActorDetail(snap,88,44,c);assert.equal(c.input.t,count);
    snap.protectedPose=true;snap.guard='carry';snap.speed=0;
    assert.equal(sampleActorDetail(snap,88,44.1,c),null);
    snap.protectedPose=false;sampleActorDetail(snap,88,44.2,c);assert.equal(c.cue,'releaseLoad');
    for(const flag of ['reducedMotion','simplified']) assert.equal(sampleActorDetail({...snap,[flag]:true},88,44.3,c),null);
    sampleActorDetail({...snap,moving:false},91,30,c);assert.equal(c.id,null);
    assert.equal(sampleActorDetail(snap,91,-1,c),null);
});
