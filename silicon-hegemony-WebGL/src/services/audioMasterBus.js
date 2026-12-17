// Shared output routing only. Every source keeps its existing event semantics.
const buses=new WeakMap();

function busFor(context) {
    let bus=buses.get(context);
    if(bus)return bus;
    const level=context.createGain();
    const limiter=context.createDynamicsCompressor?.();
    if(limiter){
        limiter.threshold.value=-12;
        limiter.knee.value=8;
        limiter.ratio.value=5;
        limiter.attack.value=.004;
        limiter.release.value=.085;
        limiter.connect(level);
    }
    level.connect(context.destination);
    bus={input:limiter??level,level};
    buses.set(context,bus);
    return bus;
}

export function getAudioMasterOutput(context) {return busFor(context).input;}

export function setAudioMasterGain(context,volume) {
    const gain=busFor(context).level.gain;
    const next=Math.min(1,Math.max(0,Number.isFinite(volume)?volume:0));
    gain.cancelScheduledValues(context.currentTime);
    // Mute acts on samples already in flight, not just on the next event.
    gain.setValueAtTime(next,context.currentTime);
}
