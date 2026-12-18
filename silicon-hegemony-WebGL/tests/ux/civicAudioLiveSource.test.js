import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCivicAudioObserverProjection, makeLocalCivicAudioSource } from '../../src/map-webgl3d/civicAudioLiveSource.js';

test('new authoritative civic events can reach audio with an unchanged visual snapshot', () => {
    const visual={pixelSandboxEnabled:true, battlefieldSessionId:'test', worldSites:{}, territories:{}, battlefieldSummary:{}, worldEvents:[]};
    let root={game:{game:{...visual,simulationTimeMs:900}}};
    const read=makeLocalCivicAudioSource(()=>root);
    const project=makeCivicAudioObserverProjection();
    const before=read(), beforeProjection=project(visual,before);
    assert.equal(read(),before);
    assert.equal(project(visual,before),beforeProjection);
    const event={id:'actual-faction-research'};
    root={...root,game:{game:{...root.game.game,worldEvents:[event]}}};
    const changed=read(), after=project(visual,changed);
    assert.notEqual(changed,before);
    assert.notEqual(after,beforeProjection);
    assert.deepEqual(after.worldEvents,[event]);
    assert.equal(after.worldSites,visual.worldSites);
    assert.equal(after.simulationTimeMs,900);
    assert.equal(project({...visual,battlefieldSessionId:'previous-save'},changed),null);
    root={...root,history:{viewingTurn:0,snapshots:[{}]}};
    assert.equal(read(),null);
    root={...root,history:null,room:{isOnline:true}};
    assert.equal(read(),null);
});
