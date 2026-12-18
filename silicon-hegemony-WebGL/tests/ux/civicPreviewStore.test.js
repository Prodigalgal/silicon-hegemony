import { civicClickPlacement } from '../../src/map-webgl3d/civilPlacementPreview.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { civicPreviewReason,getCivicPreview,getEmptyCivicPreview,publishCivicPreview,subscribeCivicPreview }
    from '../../src/map-webgl3d/civicPreviewStore.js';

test('paid quote presentation publishes only stable price/clearance fields, not placement authority',()=>{
    publishCivicPreview(null);
    let pulses=0;
    const release=subscribeCivicPreview(()=>pulses++);
    const quote={toolKey:'unit:19',type:'place_unit',valid:true,reason:null,count:2,requested:3,cost:480,
        input:[.2,.3],spots:[[.2,.3],[.21,.3]],quoteKey:'internal authority'};
    publishCivicPreview(quote);
    publishCivicPreview({...quote,input:[.24,.3],quoteKey:'different authority'});
    assert.equal(pulses,1);
    assert.deepEqual(Object.keys(getCivicPreview()),['toolKey','type','valid','reason','cost','count','requested','materialsRequired']);
    assert.equal(getCivicPreview().cost,480);
    assert.equal(getCivicPreview().requested,3);
    assert.equal(getEmptyCivicPreview(),null);
    publishCivicPreview({...quote,valid:false,reason:'cooldown',cost:null,count:0});
    assert.equal(pulses,2);
    assert.equal(getCivicPreview().reason,'cooldown');
    release();
    publishCivicPreview(null);
    assert.equal(pulses,2);
});

test('re-evaluation and footprint clearance report bilingual actionable text',()=>{
    assert.match(civicPreviewReason('clearance',false),/间距/);
    assert.match(civicPreviewReason('site_exists',true),/new site/);
    assert.match(civicPreviewReason('stale_quote',true),/new preview/);
    assert.equal(civicPreviewReason('unsafe_raw_message',false),null);
});


test('the same desktop screen pixel submits the visible raw coordinate and the visible approval key',()=>{
    const runtime={state:{humanFactionId:'player',sandboxEditTool:{toolKey:'unit:18',unitRole:18,placementMode:'challenge'},
        data:{pixelSandboxEnabled:true,factions:{player:{isHuman:true}}}},
        civicPlacementPreview:{toolKey:'unit:18',type:'place_unit',input:[.3,.4],anchor:[.31,.42],screen:[29.75,100],
            quoteKey:'shown-key'}};
    assert.deepEqual(civicClickPlacement(runtime,[.31,.41],null,[30,100],'mouse'),{input:[.3,.4],quoteKey:'shown-key'});
    assert.equal(civicClickPlacement(runtime,null,null,[30,100],'mouse'),null);
});
