import test from 'node:test';
import assert from 'node:assert/strict';

const builds=[];
function param(value=0){
    return {value,cancelScheduledValues(){},setValueAtTime(next){this.value=next;},
        linearRampToValueAtTime(next){this.value=next;},exponentialRampToValueAtTime(next){this.value=next;}};
}
function node(type){
    return {type,next:null,connect(next){this.next=next;},disconnect(){this.next=null;}};
}
class Context {
    constructor(){
        this.state='suspended';
        this.currentTime=2;
        this.oscillators=[];
        this.masterPath=[];
        this.destination=node('destination');
        this.resumeCalls=0;
        builds.push(this);
    }
    resume(){this.resumeCalls++;return new Promise(resolve=>{
        this.completeResume=()=>{this.state='running';resolve();};
    });}
    createGain(){
        const gain={...node('gain'),gain:param(1)};
        this.masterPath.push(gain);
        return gain;
    }
    createDynamicsCompressor(){
        return {...node('limiter'),threshold:param(),knee:param(),ratio:param(),attack:param(),release:param()};
    }
    createOscillator(){
        const osc={...node('osc'),frequency:param(),starts:[],stops:[],start(t){this.starts.push(t);},stop(t){this.stops.push(t);}};
        this.oscillators.push(osc);
        return osc;
    }
}

test('world cue has no pre-gesture backlog, live master mute stops the scheduled voices, and the burst stays bounded',async t=>{
    const saved=new Map();
    globalThis.window={AudioContext:Context,localStorage:{getItem:key=>saved.get(key),setItem:(key,v)=>saved.set(key,v)}};
    t.after(()=>{delete globalThis.window;});
    const {tacticalAudio}=await import('../src/services/tacticalAudio.js?civicRegression=master');
    assert.equal(tacticalAudio.playCivicCue('construction'),false);
    assert.equal(builds.length,0,'a world event never unlocks autoplay itself');
    assert.equal(tacticalAudio.playClick(),false,'first real UI gesture primes audio');
    const [ctx]=builds;
    assert.equal(ctx.resumeCalls,1);
    assert.equal(tacticalAudio.playCivicCue('delivery'),false);
    assert.equal(ctx.oscillators.length,0);
    ctx.completeResume();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(ctx.oscillators.length,1,'resume only plays the fresh UI tone, not earlier world events');
    const master=ctx.masterPath.find(n=>n.next===ctx.destination);
    assert.equal(master.gain.value,.35);
    assert.equal(ctx.oscillators[0].next.next.next,master,'the real graph has one common destination gain');
    assert.equal(tacticalAudio.playCivicCue('construction'),true);
    tacticalAudio.setVolume(.21);
    assert.equal(master.gain.value,.21,'existing voices also change volume');
    tacticalAudio.setMuted(true);
    assert.equal(master.gain.value,0);
    assert.equal(ctx.oscillators[0].stops.at(-1),ctx.currentTime);
    assert.equal(ctx.oscillators[1].stops.at(-1),ctx.currentTime);
    assert.equal(tacticalAudio.playCivicDenial(),false);
    tacticalAudio.setMuted(false);
    assert.equal(master.gain.value,.21);
    assert.equal(ctx.oscillators.length,2,'unmute itself plays no old cue');
    for(let i=0;i<22;i++)tacticalAudio.playClick();
    assert.equal(ctx.oscillators.length,10,'eight concurrent new voices maximum');
    assert.deepEqual(JSON.parse(saved.get('SH_AUDIO_PREFS_V1')),{muted:false,volume:.21});
});
