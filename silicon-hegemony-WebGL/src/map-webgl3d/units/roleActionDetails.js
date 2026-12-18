import { observation, scoreForObservation } from '../../assets/animation/actionDetails/motionSignals.js';
export { readPresentationProfile as readDetailProfile } from '../ambientPresentation.js';
import { resolveDetailActions } from '../../assets/animation/actionDetails/catalog.js';
import { getScore, sampleScore } from '../../assets/animation/actionDetails/scores.js';
export { resolveDetailActions };

function salt(id) {
    if (Number.isSafeInteger(id)) return Math.imul(id, 2654435761) >>> 0;
    const text = String(id), n = text.length;
    let h = 2166136261;
    for (let i=0;i<n;i++) h = Math.imul(h ^ text.charCodeAt(i),16777619);
    return h >>> 0;
}
function channelZero(out) {
    out.pitch=out.roll=out.gazeYaw=out.gazePitch=out.limb=out.arm=0;
    return out;
}

export function createDetailCursor() {
    return { uid:null, palette:null, since:-1, lastTime:-1, cue:null, id:null, seed:0, progress:0, gain:0, ramp:0,
        input:{}, pose:channelZero({}), residual:channelZero({}) };
}

// snap = {palette, moving, protectedPose, reducedMotion, simplified}. Time must
// be the local simulation clock, never wall time. Cursor belongs to a *render*
// instance, validates uid/clock and never writes to the Worker or saved state.
export function selectDetailAction(snap, uid, time, prev = createDetailCursor()) {
    const palette = snap.palette;
    const reset = prev.uid !== uid || prev.palette !== palette || time < prev.lastTime || time-prev.lastTime>1.5;
    if (!palette || !Number.isFinite(time) || time < 0 || uid == null) {
        prev.uid=null; prev.id=null; prev.cue=null; return null;
    }
    if (reset) {
        prev.uid=uid; prev.palette=palette; prev.seed=salt(uid); prev.cue=null; prev.id=null; prev.input={};
        channelZero(prev.pose); channelZero(prev.residual);
    }
    const sameTick = prev.input.t===time;
    const signal = sameTick ? null : observation(snap,time,prev.input);
    prev.lastTime=time;
    if (snap.protectedPose || snap.reducedMotion || snap.simplified) {
        prev.cue=null; prev.id=null; channelZero(prev.pose); channelZero(prev.residual); return null;
    }
    const clip=(signal==='steady' && prev.id && time-prev.since<.38)?null:scoreForObservation(palette,signal);
    if (clip) {
        Object.assign(prev.residual,prev.pose);
        prev.cue=signal; prev.id=clip.id; prev.since=time;
        prev.duration=(clip.cue==='travel'?.93:1.36)+(prev.seed%11)*.013;
    }
    if (!prev.id) return null;
    const age=time-prev.since;
    if (age>=prev.duration) {
        prev.id=null;channelZero(prev.pose);channelZero(prev.residual);return null;
    }
    prev.progress=Math.max(0,age/prev.duration);
    prev.gain=Math.min(1,Math.max(0,age/.14));
    prev.ramp=Math.max(0,1-age/.14);
    return prev;
}

export function sampleDetailPose(id, progress, channelsOut={}) {
    const detail=getScore(id);
    return detail?sampleScore(detail,progress,channelsOut):channelZero(channelsOut);
}

export function sampleActorDetail(snapshot, uid, time, cursor) {
    const sel=selectDetailAction(snapshot,uid,time,cursor);
    if (!sel) return null;
    const p=sel.pose, old=sel.residual;
    if (sel.gain===0 && sel.ramp===0) {channelZero(p); return null;}
    sampleDetailPose(sel.id,sel.progress,p);
    const gain=sel.gain, ramp=sel.ramp, palette=sel.palette;
    p.pitch=p.pitch*gain*palette.pitch+old.pitch*ramp;
    p.roll=p.roll*gain*palette.roll+old.roll*ramp;
    p.gazeYaw=p.gazeYaw*gain*.72+old.gazeYaw*ramp;
    p.gazePitch=p.gazePitch*gain*.5+old.gazePitch*ramp;
    p.limb=p.limb*gain;
    return p;
}
