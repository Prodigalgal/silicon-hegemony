import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { getMedicalVoiceSpatial, primeMedicalVoices, playMedicalVoice } from '../../src/services/medicalVoiceAudio.js';
import { makeMedicalVoice } from '../../scripts/medicalVoiceSynthesis.mjs';

test('all three generated files are short distinct mono PCM with no clipping', () => {
    const bodies=[];
    for (const [kind,name] of [['carePain','pain'],['careCall','call'],['careReply','reply']]) {
        const { samples,sampleRate }=makeMedicalVoice(kind,1);
        const file=readFileSync(new URL('../../public/audio/medical/'+name+'.wav',import.meta.url));
        assert.equal(file.toString('ascii',0,4),'RIFF');
        assert.equal(file.readUInt16LE(22),1);
        assert.equal(file.readUInt32LE(24),sampleRate);
        assert.equal(file.length,44+samples.length*2);
        const pcm=Array.from(samples,(sample,i)=>[Math.round(sample*32767),file.readInt16LE(44+2*i)]);
        assert.ok(pcm.every(([value,actual])=>value===actual && Math.abs(actual)<22000));
        assert.ok(pcm.some(([value])=>Math.abs(value)>16000));
        assert.ok(samples.length/sampleRate<.7);
        bodies.push(file.length);
    }
    assert.equal(new Set(bodies).size,3);
});

test('real sample path budgets two active voices and changes gain, stereo and low-pass with space', async () => {
    const nodes=[];
    const node=(type)=>{ const n={ testKind:type,connect(){},disconnect(){},start(){n.started=true},gain:{},frequency:{},pan:{},playbackRate:{} }; nodes.push(n); return n; };
    const context={ destination:{},decodeAudioData:async()=>({duration:.47}),createBufferSource:()=>node('source'),createBiquadFilter:()=>node('filter'),
        createGain:()=>node('gain'),createStereoPanner:()=>node('pan') };
    const urls=[];
    const fetcher=async url=>{ urls.push(url);return {ok:true,arrayBuffer:async()=>new ArrayBuffer(1)}; };
    const p=primeMedicalVoices(context,fetcher);
    assert.equal(primeMedicalVoices(context,fetcher),p);
    await p;
    assert.equal(urls.length,3);
    const sound={kind:'careReply',x:1,y:0,z:1,seed:52};
    const camera={position:{x:0,y:0,z:0},matrixWorld:{elements:[1,0,0]}};
    const clean=getMedicalVoiceSpatial(sound,camera), closed=getMedicalVoiceSpatial({...sound,occlusion:1},camera);
    assert.ok(clean.gain>closed.gain && clean.cutoff>closed.cutoff && clean.pan>0);
    assert.equal(getMedicalVoiceSpatial({...sound,x:11},camera),null);
    assert.equal(playMedicalVoice(context,.35,sound,camera),true);
    assert.equal(playMedicalVoice(context,.35,{...sound,occlusion:1},camera),true);
    assert.equal(playMedicalVoice(context,.35,sound,camera),false);
    const voices=nodes.filter(n=>n.testKind==='source');
    assert.equal(voices.length,2);
    assert.ok(voices.every(n=>n.started && n.buffer.duration===.47));
    voices[0].onended();
    assert.equal(playMedicalVoice(context,.35,sound,camera),true);
    assert.ok(nodes.filter(n=>n.testKind==='filter')[0].frequency.value>nodes.filter(n=>n.testKind==='filter')[1].frequency.value);
});

test('failed preload uses the existing local feedback without repeated downloads or stale playback', async () => {
    let requested=0, fallback=0;
    const context={decodeAudioData(){throw Error('should not decode an absent clip')}};
    await primeMedicalVoices(context,async()=>{requested++;return {ok:false};});
    await primeMedicalVoices(context,async()=>{requested++;return {ok:false};});
    const camera={position:{x:0,y:0,z:0}};
    const event={kind:'carePain',x:.1,y:.1,z:.1,seed:8};
    const old=()=>{fallback++;return true;};
    assert.equal(playMedicalVoice(context,.35,event,camera,old),true);
    assert.equal(playMedicalVoice(context,.35,{...event,x:20},camera,old),false);
    assert.equal(requested,3);
    assert.equal(fallback,1);
});
