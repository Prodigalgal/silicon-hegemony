import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { movementSpeedMetres } from '@silicon-hegemony/core/game/battlefield/unitLocomotion.js';
import { METRES_PER_WORLD_UNIT as M, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as D } from '@silicon-hegemony/core/game/physicalScale.js';
import { sampleForwardSlopePitch } from './roadSupport.js';
import { planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';

const civicLoads = new Set(['medicine','food','grain','wood','logs','stone','masonry','ore','metal','industrial_materials','machine_parts','chips']);
const K = (id, span, beats) => ({ id, span, beats:[[0,0,0,0,0,0],...beats,[1,0,0,0,0,0]] });
// Slides (outer link shoe and buffer sleeve) and articulated shapes (lamp visor pitch/yaw and cab shade).
// Format: normalized time plus 5 additive art channels. Wheels, old doors, steam and chassis aren't tracks.
const authored = {
    draw:K('take-up-the-buffer',1.60,[[.16,.59,.88,-.12,.07,.18],[.38,.86,.61,.21,-.15,-.08],[.62,-.44,-.18,.55,.23,.30],[.82,.13,.28,-.18,.14,.07]]),
    coast:K('settle-after-building-pace',1.44,[[.19,-.55,.37,.19,.36,.56],[.43,.23,-.61,-.48,.16,.24],[.61,.54,-.28,-.17,-.47,-.11],[.80,-.17,.24,.21,.07,.15]]),
    bendPreview:K('set-the-visor-before-the-bend',1.37,[[.14,-.22,.20,.42,.14,.38],[.36,.17,.51,.74,.33,-.11],[.55,.39,-.15,-.16,.61,.48],[.81,-.12,.16,.15,-.26,.11]]),
    curveLeft:K('inside-visor-sweep',1.42,[[.18,.37,-.22,-.35,.62,.25],[.42,.63,.46,-.12,.80,-.33],[.62,-.36,.18,.58,-.24,.16],[.85,.10,-.15,.16,.29,.12]]),
    curveRight:K('fold-the-outside-cab-shade',1.28,[[.15,-.33,.12,.28,-.34,.51],[.39,-.19,.55,-.43,-.73,.74],[.61,.53,-.28,-.17,-.51,.31],[.82,.14,.10,.18,.22,-.10]]),
    followCurve:K('linked-stance-through-a-long-bend',1.37,[[.21,.42,.49,.10,-.25,-.49],[.44,.67,.20,.26,.39,.17],[.63,.18,-.36,-.47,.24,.48],[.80,-.27,-.15,.13,-.12,-.21]]),
    straighten:K('unwind-the-cab-shade',1.40,[[.17,-.23,.31,-.48,.32,-.41],[.37,.43,-.25,.55,-.18,.66],[.61,.18,.26,.37,-.55,.22],[.83,-.10,.13,-.25,.12,-.15]]),
    counter:K('settle-through-the-return-of-an-s-bend',1.29,[[.14,.45,-.40,.44,.62,.62],[.32,-.26,.58,-.46,-.35,.26],[.51,.50,.20,.21,-.67,-.38],[.77,-.11,-.18,.39,.22,-.10]]),
    bendBrake:K('short-brace-under-curve-braking',1.49,[[.17,.45,.75,.18,-.24,.07],[.43,-.20,.41,-.64,.37,-.26],[.64,.31,-.32,.32,.29,.52],[.83,-.15,.14,.09,-.21,.24]]),
    recover:K('ease-open-after-the-curve',1.49,[[.18,-.44,.19,-.37,-.52,.13],[.39,.32,.44,.59,.37,.57],[.64,.18,-.41,.14,.66,-.26],[.81,-.18,.14,-.18,.11,.22]]),
    apron:K('set-the-cab-for-the-station-approach',1.61,[[.19,.08,.42,.52,-.21,.38],[.41,.43,.66,.18,.34,.75],[.64,-.16,-.22,-.42,.48,.24],[.83,-.23,.16,.12,-.11,-.05]]),
    berthBrake:K('absorb-the-long-arrival-slowdown',1.54,[[.14,-.31,.44,-.34,.20,.24],[.39,-.53,.79,.55,-.23,-.30],[.61,.40,.48,.32,-.40,.52],[.84,.15,-.21,-.12,.04,.21]]),
    creep:K('raise-the-shade-while-creeping-in',1.03,[[.15,.27,.68,.44,.35,-.58],[.35,-.29,.53,.21,-.44,-.31],[.56,.41,.34,-.34,.21,.55],[.78,-.14,-.23,.12,-.11,.19]]),
    rise:K('dip-the-visor-on-a-real-rise',1.42,[[.16,.50,.21,.59,.14,.41],[.38,.32,-.08,.79,-.27,.16],[.59,-.42,-.30,-.17,.50,-.34],[.81,.13,.30,-.25,.11,.14]]),
    fall:K('let-the-buffer-float-on-a-descent',1.46,[[.18,-.38,.51,-.45,-.12,.42],[.39,.14,.75,.14,-.41,.17],[.63,.57,.25,.44,.39,-.33],[.82,-.11,-.21,-.22,.16,.20]]),
    crest:K('lift-the-visor-over-the-crest',1.38,[[.16,.22,-.55,-.62,.26,.67],[.39,.54,.32,-.35,.51,.24],[.63,-.16,.45,.54,-.28,-.21],[.85,.17,-.16,-.12,.13,.24]]),
    hollow:K('take-up-the-shade-after-a-hollow',1.43,[[.17,-.21,.35,.25,-.37,-.38],[.36,.56,-.21,-.58,.21,.54],[.58,.27,.64,.47,.52,.26],[.81,-.21,.14,.17,-.16,-.20]]),
};
const steady = [
    K('a-visor-check-on-the-open-line',1.77,[[.14,.19,.24,.46,.37,.03],[.36,.46,-.17,.64,.51,.14],[.59,-.21,.32,-.32,.13,.26],[.84,-.12,.10,.17,-.23,-.17]]),
    K('soft-double-dip-of-the-window-shade',1.81,[[.15,-.32,.06,-.17,.45,.71],[.33,.17,.46,.26,-.29,-.21],[.49,.39,.17,-.31,.12,.58],[.71,-.13,-.21,.15,.48,-.16],[.86,.09,.13,-.09,-.12,.26]]),
    K('settle-the-buffer-without-looking-away',1.70,[[.19,.45,.61,.08,-.10,.22],[.42,-.46,.31,.25,.13,-.22],[.66,.36,-.45,-.28,.26,.11],[.83,.14,.20,.05,-.18,.11]]),
    K('brief-visor-glance-and-recentre',1.87,[[.17,-.21,.28,-.42,-.62,.31],[.42,.35,-.14,.25,-.31,-.12],[.63,.13,.30,.56,.44,.42],[.84,-.08,-.18,-.09,.17,-.19]]),
    K('outer-link-cuff-settles',1.68,[[.20,.55,.36,.36,-.19,-.22],[.40,.18,-.32,-.21,-.49,.29],[.60,-.41,.27,.16,.36,.24],[.83,.18,-.13,.23,-.16,-.12]]),
    K('shade-returns-as-the-visor-levels',1.96,[[.16,-.35,-.20,-.30,.42,-.48],[.38,.16,.45,-.45,.23,.32],[.61,.24,-.26,.42,-.30,.61],[.84,-.13,.18,.16,.16,.25]]),
    K('low-buffer-and-cab-counterpoint',1.73,[[.14,.20,.37,-.21,.21,.52],[.34,.40,-.41,.35,.37,-.17],[.53,-.26,.62,.26,-.40,.14],[.69,.14,.35,-.44,.15,.46],[.85,-.10,-.17,.18,.09,-.13]]),
];

const turnAngle = n => Math.atan2(Math.sin(n),Math.cos(n));
const distance = (x,y,pt) => Math.hypot((pt[0]-x)*W,(pt[1]-y)*D)*M;
const yawOn = (a,b) => Math.atan2((b[0]-a[0])*W,(b[1]-a[1])*D);
const smooth = n => { const v=Math.max(0,Math.min(1,n));return v*v*(3-2*v); };
function isRoutineCargo(cargo) {
    const entries=Object.entries(cargo??{});
    return entries.length>0 && entries.every(([name,amount])=>civicLoads.has(name)&&Number.isFinite(amount)&&amount>0);
}
export function isCivicRailDetailMotion(c) {
    const ship=c?.shipment;
    return c?.id!=null && c.mode==='rail' && [2,3,4].includes(c.eraIndex) && c.status==='enroute'
        && c.purpose==='transfer' && !!c.corridorId && !!c.factionId && ship?.targetFactionId===c.factionId
        && !!ship.originSiteId && !!ship.targetSettlementId && !ship.constructionSiteId
        && !ship.relayReservation && !ship.relayIntermediate && !ship.relayFinal
        && !c.evading && !c.payloadDelivered && !c.shipmentRecovery && !c.medicalStretcherTransfer && !c.passengerTransfer
        && !((c.prevGateProgress??0)>0 || (c.gateProgress??0)>0)
        && (!c.cargoHandling?.phase || c.cargoHandling.phase==='complete') && isRoutineCargo(ship.cargo);
}

function reset(h) {
    h.time=NaN;h.clip=null;h.cue=null;h.stableAt=NaN;h.motionAt=NaN;h.steadyIndex=0;
    h.turnStarted=Infinity;h.lastDir=0;h.lastCurved=-Infinity;h.brakedAt=-Infinity;
    h.raw?.fill(0);h.old?.fill(0);
}

function choose(h,s) {
    const {time,speed,accel,turn,grade,arrive,headToBend,travel,finalLeg}=s;
    if (!Number.isFinite(h.time)) return speed < .62 && travel < .7
        ? [authored.draw,'first measured roll from the sealed departure'] : null;
    const crossTurn=Math.abs(turn)>.042 && Math.abs(h.turn)<=.042;
    if (crossTurn) {
        if(h.lastDir && Math.sign(turn)!==h.lastDir && time-h.lastCurved<2.6)
            return [authored.counter,'recorded heading reverses its change between two successive curves'];
        return turn>0 ? [authored.curveLeft,'heading actually turns one way']
            : [authored.curveRight,'heading actually turns the other way'];
    }
    if (Math.abs(turn)>.040 && time>=h.turnStarted+.52 && h.time<h.turnStarted+.52)
        return [authored.followCurve,'a real change in heading persists'];
    if (Math.abs(turn)<.015 && Math.abs(h.turn)>=.015)
        return [authored.straighten,'the measured heading starts straightening'];
    if (headToBend<8 && h.headToBend>=8 && arrive>33)
        return [authored.bendPreview,'rolling toward a genuinely non-collinear upcoming rail point'];
    if (arrive<=48 && h.arrive>48)
        return [authored.apron,'first enters the measurable station approach before stopping'];
    if (accel<-.30 && h.accel>=-.30 && speed>1.4)
        return finalLeg?[authored.berthBrake,'actual deceleration on the final station leg']
            :[authored.bendBrake,'actual deceleration between intermediate points'];
    if (speed<1.12 && h.speed>=1.12 && arrive<32)
        return [authored.creep,'still advancing below the approach speed band'];
    if (accel>.27 && h.accel<=.27 && time-h.motionAt>5 && time-h.brakedAt<9 && arrive>38)
        return [authored.recover,'pace actually picks up again after an in-line slowdown'];
    if (speed>2.1 && accel<.17 && accel>=-.04 && h.accel>=.17)
        return [authored.coast,'positive acceleration eases into a measured stable speed'];
    if (grade>.044 && h.grade<=.044)return [authored.rise,'visible rail grade tips uphill'];
    if (grade<-.044 && h.grade>=-.044)return [authored.fall,'visible rail grade tips downhill'];
    if (Math.abs(grade)<.018 && h.grade>=.018)return [authored.crest,'positive grade truly eases'];
    if (Math.abs(grade)<.018 && h.grade<=-.018)return [authored.hollow,'negative grade truly eases'];
    return null;
}

export function sampleCivicRailDetail(h,c,time,{blocked,sampleSurfaceElev,scale}) {
    const moved=((c.railTravel??NaN)-(c.prevRailTravel??NaN))*M;
    const actualStep=Math.hypot((c.x-c.prevX)*W,(c.y-c.prevY)*D)*M;
    const v=movementSpeedMetres(c.vx,c.vy);
    const goal=c.waypoints?.at(-1);
    if (blocked || !isCivicRailDetailMotion(c) || ![time,moved,actualStep,v,c.yaw,c.prevYaw,goal?.[0],goal?.[1]].every(Number.isFinite)
        || moved<.003 || actualStep<.003 || actualStep>.5*M || Math.abs(moved-actualStep)>.11 || v<.16) {
        reset(h);
        return null;
    }
    if(h.uid!==c.id||h.line!==c.corridorId||h.destination!==c.shipment.targetSettlementId
        ||!Number.isFinite(h.time)||time<h.time||time-h.time>.39){
        reset(h);
        Object.assign(h,{uid:c.id,line:c.corridorId,destination:c.shipment.targetSettlementId,motionAt:time,raw:h.raw??[0,0,0,0,0],old:h.old??[0,0,0,0,0]});
    }
    if(h.time!==time){
        const turn=turnAngle(c.yaw-c.prevYaw)/BATTLEFIELD_STEP_DT;
        const accel=Number.isFinite(h.time)?(v-h.speed)/(time-h.time):0, arrive=distance(c.x,c.y,goal);
        const k=c.waypointIdx, a=c.waypoints[k-1], b=c.waypoints[k], d=c.waypoints[k+1];
        const headToBend=a&&b&&d&&Math.abs(turnAngle(yawOn(b,d)-yawOn(a,b)))>.053?distance(c.x,c.y,b):Infinity;
        const grade=sampleSurfaceElev?-sampleForwardSlopePitch(sampleSurfaceElev,planeXToWorldX(c.x),planeYToWorldZ(c.y),c.yaw,.34*scale):0;
        let next=choose(h,{time,speed:v,accel,turn,grade,arrive,headToBend,travel:c.railTravel,finalLeg:k===c.waypoints.length-1});
        const genuinelySteady=v>2.6 && Math.abs(accel)<.14 && Math.abs(turn)<.020 && Math.abs(grade)<.031 && arrive>58;
        if(genuinelySteady){
            if(!Number.isFinite(h.stableAt))h.stableAt=time;
            if(!next&&time-h.stableAt>2.4&&(!h.clip||time-h.since>h.clip.span+.58))
                next=[steady[h.steadyIndex++%steady.length],'ambient: genuinely steady moving on level rails'];
        }else h.stableAt=NaN;
        if(next){
            for(let i=0;i<5;i++)h.old[i]=h.raw[i];
            [h.clip,h.cue]=next;h.since=time;
        }
        if(Math.abs(turn)<.040)h.turnStarted=Infinity;
        else if(!Number.isFinite(h.turnStarted))h.turnStarted=time;
        if(Math.abs(turn)>.03){h.lastDir=Math.sign(turn);h.lastCurved=time;}
        if(accel<-.30)h.brakedAt=time;
        Object.assign(h,{time,speed:v,accel,turn,grade,arrive,headToBend});
    }
    if(!h.clip)return h.raw;
    const elapsed=time-h.since, progress=elapsed/h.clip.span;
    if(progress>=1){h.raw.fill(0);return h.raw;}
    const keys=h.clip.beats;
    let index=1;while(index<keys.length-1&&progress>keys[index][0])index++;
    const a=keys[index-1],b=keys[index];
    const weight=smooth((progress-a[0])/(b[0]-a[0])), carry=1-smooth(elapsed/.16),fade=smooth((v-.16)/.37);
    for(let j=0;j<5;j++)h.raw[j]=(a[j+1]+(b[j+1]-a[j+1])*weight+h.old[j]*carry)*fade;
    return h.raw;
}
