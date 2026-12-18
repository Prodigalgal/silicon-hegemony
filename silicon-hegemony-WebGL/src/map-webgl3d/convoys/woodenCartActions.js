import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { boxesOnBed } from '@silicon-hegemony/core/game/battlefield/logistics/cartFreight.js';
import { isCivicWarehouseRoadJob } from '@silicon-hegemony/core/game/battlefield/logistics/civicWarehouseHandoff.js';
import { METRES_PER_WORLD_UNIT as M, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { roadContactPlane } from './roadSupport.js';
import { planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';

const CIVIC_RENDER_SCOPE = Object.freeze({ pixelSandboxEnabled: true });
const clip = (id, seconds, knots) => ({ id, seconds, knots: [[0, 0, 0, 0, 0], ...knots, [1, 0, 0, 0, 0]] });
// Artwork only: [progress, neck pitch, yaw, roll, tail lift]. The stock shafts, gait,
// wheel/ground contact, operator hands and cargo bed are never animation channels here.
const clips = {
    start: clip('lean-into-the-first-pull', 1.13, [[.18,.15,.04,-.04,.12],[.42,.091,-.06,.031,.32],[.67,-.055,-.022,-.017,.11],[.86,.023,.018,.01,-.06]]),
    settle: clip('relax-out-of-the-pull', 1.19, [[.18,-.13,.051,.048,-.14],[.37,-.063,.082,-.038,-.06],[.59,.069,-.049,.028,.14],[.83,-.018,-.02,-.016,.05]]),
    renew: clip('regather-after-the-pace-drops', 1.24, [[.16,.095,-.067,.027,.044],[.40,-.065,.02,-.039,.29],[.62,.081,.063,.049,.13],[.84,-.022,-.011,-.012,-.09]]),
    left: clip('cast-the-nose-around-the-inner-edge', 1.28, [[.20,.045,.18,.065,.04],[.43,.091,.126,.049,.21],[.68,-.04,.076,-.035,.30],[.85,-.014,-.033,-.009,.08]]),
    right: clip('brace-the-neck-against-the-outside-turn', 1.25, [[.16,-.061,-.074,-.034,.17],[.35,.037,-.183,-.068,-.12],[.58,.059,-.131,.021,.09],[.83,-.026,.036,.016,.24]]),
    hold: clip('hold-a-curved-lane-through-the-shoulder', 1.15, [[.23,.11,-.092,.046,-.11],[.42,.06,-.04,.018,.14],[.60,-.062,.08,-.038,.29],[.82,.018,.03,.021,.04]]),
    align: clip('check-the-nose-after-the-bend', 1.13, [[.16,.034,.10,-.072,.15],[.40,-.09,-.083,.04,-.03],[.59,.042,.07,-.016,.19],[.82,-.03,-.027,.02,.06]]),
    distantBay: clip('sight-the-receiving-way-in', 1.29, [[.17,-.092,.058,.036,.086],[.41,-.146,-.026,-.052,.021],[.65,-.048,-.064,.04,.19],[.83,.047,.025,-.014,-.079]]),
    brake: clip('tuck-the-neck-under-a-live-slowdown', 1.17, [[.14,.05,-.079,.032,-.15],[.39,.166,.07,-.057,-.21],[.64,-.062,.038,.045,.13],[.84,.023,-.022,.011,.047]]),
    work: clip('brief-neck-release-under-sustained-work', 1.52, [[.18,.057,.022,-.06,.085],[.39,.116,.067,.054,-.19],[.62,-.08,-.06,-.04,-.10],[.83,-.027,.031,.015,.13]]),
    climb: clip('lower-the-muzzle-into-a-real-rise', 1.28, [[.16,.13,.028,.021,.075],[.40,.151,-.042,-.034,-.058],[.61,-.03,-.068,.051,.15],[.82,-.049,.024,-.015,.21]]),
    fall: clip('lift-and-check-on-a-real-descent', 1.37, [[.20,-.135,-.05,-.035,.25],[.43,-.069,.076,.041,.08],[.66,.098,.036,-.047,-.11],[.85,.015,-.031,.011,.077]]),
    crest: clip('look-up-after-clearing-a-rise', 1.18, [[.15,.048,-.052,.045,-.06],[.37,-.17,.04,-.026,.15],[.62,-.05,.073,.024,.24],[.85,.033,-.027,-.017,.012]]),
    trough: clip('lift-the-chin-out-of-a-grade-trough', 1.16, [[.20,-.064,.084,-.045,.19],[.40,.105,.034,.051,.08],[.61,-.08,-.071,-.02,-.13],[.80,.037,.025,.013,.06]]),
    crossfall: clip('balance-the-poll-over-a-sloped-edge', 1.29, [[.15,.034,-.064,.095,-.06],[.36,-.103,-.009,.062,.20],[.61,.067,.072,-.07,.24],[.82,.025,-.024,.018,-.057]]),
    edgeRecovery: clip('level-the-head-after-sloping-road', 1.21, [[.16,-.055,.038,-.087,.04],[.37,.056,-.091,.052,-.12],[.59,.028,.052,.054,.22],[.81,-.027,.022,-.02,.095]]),
};
const ambient = [
    clip('relax-the-poll-in-a-steady-trot', 1.65, [[.18,.12,.013,-.028,-.11],[.39,.064,-.071,.042,-.19],[.61,-.045,.04,.061,.12],[.82,.025,.018,-.016,.038]]),
    clip('brief-roadside-glance-then-forward', 1.86, [[.16,-.046,.137,.041,.025],[.38,.046,.18,.072,.115],[.66,.081,-.037,-.041,.23],[.82,-.028,-.044,.018,-.06]]),
    clip('a-short-pair-of-tail-flicks', 1.41, [[.15,.037,-.033,.02,.29],[.31,-.041,.037,-.015,-.13],[.52,.021,.05,.036,.35],[.73,.027,-.061,-.024,-.08],[.89,-.017,.015,.01,.103]]),
    clip('lift-the-muzzle-and-swallow', 1.73, [[.19,-.12,-.036,.022,.14],[.42,-.16,.067,-.061,.04],[.61,.085,.08,-.028,-.15],[.79,.057,-.045,.04,.11]]),
    clip('tilt-the-poll-and-release-the-tail', 1.99, [[.17,.032,-.061,-.081,-.1],[.40,-.084,-.149,.039,.23],[.64,.066,.031,-.069,.16],[.85,-.017,.028,.024,-.061]]),
    clip('check-ahead-with-a-two-part-head-settle', 1.56, [[.12,.078,.075,-.034,.045],[.33,-.113,-.042,.054,.21],[.52,.102,.019,.027,-.19],[.72,-.06,.041,-.038,.051],[.86,.031,-.021,.016,.09]]),
];
const smooth = n => {const p=Math.max(0,Math.min(1,n));return p*p*(3-2*p);};
const signed = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const distanceMetres = (x, y) => Math.hypot(x*W, y*H)*M;
const reset = c => {
    c.clip = null; c.cue = null; c.time = NaN; c.motionAt = NaN; c.steadyAt = NaN;
    c.turnAt = Infinity; c.ambientIndex = 0;
    c.raw?.fill(0); c.last?.fill(0);
};

function choose(c, s) {
    const { speed, accel, turn, grade, bank, distance, originDistance, load, time } = s;
    if (!Number.isFinite(c.time)) {
        if (speed > .12 && speed < .27 && originDistance < 2.5 && distance > 18)
            return [clips.start, 'first measured moving stride after the loaded gate closes'];
        return null;
    }
    if (Math.abs(turn) > .22 && Math.abs(c.turn) <= .22) {
        return turn > 0 ? [clips.left, 'observed road turn begins on one side'] : [clips.right, 'observed road turn begins on the other side'];
    }
    if (Math.abs(turn) >= .28 && time >= c.turnAt + .61 && c.time < c.turnAt + .61)
        return [clips.hold, 'continues around the same real bend'];
    if (speed > .44 && Math.abs(turn) < .077 && Math.abs(c.turn) >= .077)
        return [clips.align, 'straightens after measurable yaw change'];
    if (speed > .52 && accel < -.35 && c.accel >= -.35)
        return [clips.brake, 'braking while continuing to advance'];
    if (distance <= 18 && c.distance > 18)
        return [clips.distantBay, 'first entry into the receiving-site approach while still underway'];
    if (speed > 1.1 && accel > .24 && c.accel <= .24 && time - c.motionAt > 4)
        return [clips.renew, 'increases pace again after the first pull'];
    if (speed > 1.4 && accel < .17 && c.accel >= .17 && accel >= 0)
        return [clips.settle, 'actual positive acceleration falls away at pace'];
    if (load > .10 && c.load <= .10 && speed > 1.45)
        return [clips.work, 'measured draft fatigue accumulates under real travel'];
    if (grade > .053 && c.grade <= .053)
        return [clips.climb, 'contact plane enters a measurable uphill grade'];
    if (grade < -.053 && c.grade >= -.053)
        return [clips.fall, 'contact plane enters a measurable downhill grade'];
    if (Math.abs(grade) <= .025 && c.grade > .025)
        return [clips.crest, 'uphill contact grade actually eases'];
    if (Math.abs(grade) <= .025 && c.grade < -.025)
        return [clips.trough, 'downhill contact grade actually eases'];
    if (Math.abs(bank) > .055 && Math.abs(c.bank) <= .055)
        return [clips.crossfall, 'wheels actually enter a crossfall'];
    if (Math.abs(bank) < .028 && Math.abs(c.bank) >= .028)
        return [clips.edgeRecovery, 'wheel contact crossfall genuinely levels out'];
    return null;
}

export function sampleWoodenCartDetail(cursor, convoy, time, { blocked, sampleSurfaceElev, scale }) {
    const { id, x, y, yaw, prevX, prevY, prevYaw, cargoHandling, shipment, waypoints } = convoy;
    const phase = cargoHandling?.phase;
    const first = waypoints?.[0], last = waypoints?.at(-1);
    const dx = (x-prevX)*W*M, dy = (y-prevY)*H*M;
    const travelled = Math.hypot(dx,dy);
    const speed = (Math.sin(yaw)*dx + Math.cos(yaw)*dy) / BATTLEFIELD_STEP_DT;
    if (blocked || id == null || !convoy.factionId || (convoy.eraIndex !== 0 && convoy.eraIndex !== 1)
        || convoy.status !== 'enroute' || convoy.evading || convoy.payloadDelivered
        || !shipment?.originSiteId || !shipment.targetSettlementId || convoy.medicalStretcherTransfer
        || convoy.passengerTransfer || (convoy.gateProgress??0)>0 || (convoy.prevGateProgress??0)>0
        || (phase && phase!=='complete') || !isCivicWarehouseRoadJob(CIVIC_RENDER_SCOPE, convoy) || !boxesOnBed(convoy)
        || !last || ![time,speed,yaw,prevYaw,last[0],last[1]].every(Number.isFinite) || travelled>.38 || speed<.12) {
        reset(cursor);
        return null;
    }
    if (cursor.uid !== id || cursor.origin !== shipment.originSiteId || cursor.recipient !== shipment.targetSettlementId
        || !Number.isFinite(cursor.time) || time < cursor.time || time - cursor.time > .32) {
        reset(cursor);
        Object.assign(cursor,{uid:id,origin:shipment.originSiteId,recipient:shipment.targetSettlementId,
            motionAt:time,raw:cursor.raw??[0,0,0,0],last:cursor.last??[0,0,0,0]});
    }
    if (cursor.time !== time) {
        const turn = signed(yaw-prevYaw) / BATTLEFIELD_STEP_DT;
        const accel = Number.isFinite(cursor.time) ? (speed - cursor.speed) / (time-cursor.time) : 0;
        const distance = distanceMetres(last[0]-x,last[1]-y), load = convoy.draftFatigue ?? 0;
        const originDistance = first ? distanceMetres(first[0]-x,first[1]-y) : Infinity;
        const contact = sampleSurfaceElev ? roadContactPlane(sampleSurfaceElev,planeXToWorldX(x),planeYToWorldZ(y),
            yaw,scale,'cart',sampleSurfaceElev(x,y)) : null;
        const grade = -(contact?.pitch??0), bank = contact?.roll??0;
        let next = choose(cursor,{speed,accel,turn,grade,bank,distance,originDistance,load,time});
        const steady = speed > 1.55 && Math.abs(accel) < .16 && Math.abs(turn) < .058 && distance > 22
            && Math.abs(grade) < .042 && Math.abs(bank) < .046;
        if (steady) {
            if (!Number.isFinite(cursor.steadyAt)) cursor.steadyAt=time;
            if (!next && time-cursor.steadyAt > 2.5 && (!cursor.clip || time-cursor.since>cursor.clip.seconds+.58))
                next=[ambient[cursor.ambientIndex++%ambient.length],'ambient: a genuinely even moving trot'];
        } else cursor.steadyAt=NaN;
        if(next){
            // The vectors stay small JavaScript arrays; do not allocate during a frame.
            for(let i=0;i<4;i++)cursor.last[i]=cursor.raw[i];
            [cursor.clip,cursor.cue]=next;
            cursor.since=time;
        }
        if(Math.abs(turn)<.28)cursor.turnAt=Infinity;
        else if(!Number.isFinite(cursor.turnAt))cursor.turnAt=time;
        Object.assign(cursor,{speed,accel,turn,grade,bank,distance,load,time});
    }
    if(!cursor.clip)return null;
    const elapsed=time-cursor.since, progress=elapsed/cursor.clip.seconds;
    if(progress>=1){cursor.raw.fill(0);return null;}
    const keys=cursor.clip.knots;
    let k=1;while(k<keys.length-1 && progress>keys[k][0])k++;
    const from=keys[k-1],to=keys[k], w=smooth((progress-from[0])/(to[0]-from[0])),carry=1-smooth(elapsed/.15);
    const fade=smooth((speed-.12)/.30)*smooth((cursor.distance-.8)/2.3);
    for(let i=0;i<4;i++)cursor.raw[i]=(from[i+1]+(to[i+1]-from[i+1])*w+carry*cursor.last[i])*fade;
    return cursor.raw;
}
