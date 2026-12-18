import test from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ACTION_TIMING } from '@silicon-hegemony/core/game/battlefield/humanActionTiming.js';
import { takeMedicalAudioCues } from '../../src/map-webgl3d/units/medicalAudioCues.js';

test('medical cues are scoped, deduplicated, bounded and never replay expired care', () => {
    const bounds = { minPx: 0.1, minPy: 0.1, maxPx: 0.6, maxPy: 0.6 };
    const sim = { simTimeSec: 8.4, alive: [1,1,1,1,1], unitUid: [10,20,30,40,50], factionIdx: [0,1,0,0,0],
        x: [.2,.2,.9,.3,.45], y: [.2,.2,.2,.3,.45], factionIds: ['a','b'],
        medicalWoundsByUnit: new Map([hid(0,10,8),hid(1,20,8),hid(2,30,8),hid(3,40,5),hid(4,50,8)]) };
    const seen = new Map();
    assert.deepEqual(takeMedicalAudioCues(sim,'a',bounds,seen,1).map(v=>v.uid), [10]);
    assert.deepEqual(takeMedicalAudioCues(sim,'a',bounds,seen,1).map(v=>v.uid), [50]);
    assert.deepEqual(takeMedicalAudioCues(sim,'a',bounds,seen), []);
    sim.simTimeSec = 10;
    assert.deepEqual(takeMedicalAudioCues(sim,'b',bounds,seen), []);
});
function hid(i, uid, sinceSec) { return [i, { uid, aidRequest: { sinceSec } }]; }

test('the assigned responder is the reply source, current uid and visibility still gate it', () => {
    const sim = { simTimeSec: 10, alive: [1,1,1], unitUid: [51,52,53],
        factionIdx: [0,0,1], factionIds: ['blue','gray'], x:[.25,.4,.45], y:[.28,.3,.29],
        medicalWoundsByUnit: new Map([[0,{ uid:51, bleedPerSec:1, lastTraumaAt:9.8, aidRequest:{sinceSec:9.8} }]]),
        medicalResponders: new Map([[1,{ uid:52, job:{ phase:'treat', patient:0, patientUid:51, untilSec:9.9+HUMAN_ACTION_TIMING.fieldAid } }],
            [2,{ uid:53, job:{phase:'treat',patient:0,patientUid:51,untilSec:9.9+HUMAN_ACTION_TIMING.fieldAid} }]]) };
    const bounds = { minPx:0,minPy:0,maxPx:.6,maxPy:.8 };
    const seen = new Map();
    const cues = takeMedicalAudioCues(sim,'blue',bounds,seen);
    assert.deepEqual(cues.map(({kind,uid,x}) => [kind,uid,x]), [['careReply',52,.4],['careCall',51,.25]]);
    assert.deepEqual(takeMedicalAudioCues(sim,'blue',bounds,seen),[]);
    sim.unitUid[1]=152; // Same slot, not the original caregiver.
    const patientOnly=takeMedicalAudioCues(sim,'blue',bounds,new Map());
    assert.deepEqual(patientOnly.map(({uid})=>uid),[51]);
});

test('the same hidden residential occupant is silent, but old room claims cannot mute a different person',()=>{
    const sim={simTimeSec:10,alive:[1],unitUid:[7],x:[.2],y:[.2],factionIdx:[0],factionIds:['blue'],
        medicalWoundsByUnit:new Map([[0,{uid:7,aidRequest:{sinceSec:9.8}}]]),
        residentialVisits:new Map([[0,{unitUid:7,phase:'inside'}]])};
    const bounds={minPx:0,minPy:0,maxPx:1,maxPy:1};
    assert.deepEqual(takeMedicalAudioCues(sim,'blue',bounds,new Map()),[]);
    sim.residentialVisits.get(0).unitUid=9;
    assert.deepEqual(takeMedicalAudioCues(sim,'blue',bounds,new Map()).map(cue=>cue.uid),[7]);
});

test('civil passenger offload is silent while waiting; its actual ramp sounds once and only locally', () => {
    const bounds={minPx:0,minPy:0,maxPx:1,maxPy:1};
    const seen=new Map();
    const car={purpose:'medical_evacuation',medicalStage:'hold_exit',medicalOffload:{tried:[]},
        medicalCrew:{medic:0,medicUid:112},passengerTransfer:{ramp:{deployment:0}},stageAt:4};
    const sim={simTimeSec:4.2,alive:[1],unitUid:[112],x:[.5],y:[.5],factionIdx:[0],
        factionIds:['harbor'],embarkedFerryId:[2],convoys:[car]};
    assert.deepEqual(takeMedicalAudioCues(sim,'harbor',bounds,seen),[]);
    car.medicalStage='unloading';
    assert.deepEqual(takeMedicalAudioCues(sim,'harbor',bounds,seen),[]);
    car.passengerTransfer.ramp.deployment=.3;
    assert.deepEqual(takeMedicalAudioCues(sim,'other',bounds,seen),[]);
    assert.deepEqual(takeMedicalAudioCues(sim,'harbor',{...bounds,maxPx:.3},seen),[]);
    assert.deepEqual(takeMedicalAudioCues(sim,'harbor',bounds,seen),[{kind:'careRamp',uid:112,x:.5,y:.5,low:true}]);
    assert.deepEqual(takeMedicalAudioCues(sim,'harbor',bounds,seen),[]);
    sim.simTimeSec=5;
    assert.deepEqual(takeMedicalAudioCues(sim,'harbor',bounds,new Map()),[]);
});
