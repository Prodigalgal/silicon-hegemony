// Presentation events are inferred from successive, UID-guarded authoritative
// observations. A stationary body in an unchanged flat scene does not invent a
// new manoeuvre at the end of an animation. Optional fields are never fabricated.
const finite=Number.isFinite, sign=(v,t)=>(v>t?1:v< -t?-1:0);
const deltaAngle=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
export function observation(s,t,p={}) {
    const dx=finite(s.worldX)&&finite(p.x)?s.worldX-p.x:0;
    const dz=finite(s.worldZ)&&finite(p.z)?s.worldZ-p.z:0;
    const d=Math.hypot(dx,dz),dt=t-p.t,advance=finite(dt)&&dt>0&&dt<1.5;
    // Supplied speed is a normalized presentation speed, not a guessed velocity.
    const speed=finite(s.speed)?Math.max(0,s.speed):(advance&&d>0?Math.min(3,d/dt):s.moving?1:0);
    const turn=finite(s.turnRate)?s.turnRate:(advance&&finite(p.yaw)&&finite(s.yaw)?deltaAngle(p.yaw,s.yaw)/dt:0);
    const grade=finite(s.grade)?s.grade:(advance&&d>.002&&finite(s.height)&&finite(p.y)?(s.height-p.y)/d:0);
    const bank=finite(s.bank)?s.bank:0;
    const accel=advance?sign((speed-p.speed)/dt,.22):0;
    const turnBand=sign(turn,.10)*(Math.abs(turn)>.6?2:1);
    const gradeBand=sign(grade,.055)*(Math.abs(grade)>.16?2:1);
    const bankBand=sign(bank,.055);
    const reverse=s.reversing===true, moving=s.moving===true, protection=s.protectedPose ? (s.guard || 'busy') : '';
    let event=null;
    if(!advance){
        if(!finite(p.t)) event=moving?'joinTravel':'rest';
    }else if(!protection){
        if(p.guard) event=p.guard==='dock'?'departDock':p.guard==='carry'?'releaseLoad':p.guard==='work'?'finishWork':'regain';
        else if(s.load!=null && p.load!=null && s.load!==p.load)event=s.load>p.load?'takeLoad':'releaseLoad';
        else if(s.phase!=null && p.phase!=null && s.phase!==p.phase)event='phaseChange';
        else if(s.peer!=null && s.peer!==p.peer && s.peer>=0)event='peer';
        else if(s.fatigue!=null && s.fatigue>=.65 && !(p.fatigue>=.65))event='tired';
        else if(moving!==p.moving)event=(s.grounded && Math.abs(grade)>.10)?(moving?'hillStart':'hillStop')
            :(moving?(t-(p.stopAt??t)>3?'longStart':'start'):(p.speed>.82?'hardStop':'stop'));
        else if(s.grounded && moving && Math.abs(grade)>.10 && turnBand!==0 && p.turnBand===0)event=grade>0?'uphillTurn':'downhillTurn';
        else if(s.grounded && moving && Math.abs(grade)>.10 && bankBand!==0 && p.bankBand===0) event='crossGrade';
        else if(moving && speed>1.35 && p.speed<=1.35)event='run';
        else if(moving && speed<1.05 && p.speed>=1.05)event='leaveRun';
        else if(moving && reverse!==p.reverse)event=reverse?'reverse':'forward';
        else if(gradeBand!==p.gradeBand && (moving || s.afloat)){
            if (p.gradeBand>0 && gradeBand<=0)event='crest';
            else if(p.gradeBand<0 && gradeBand>=0)event='dip';
            else if(gradeBand>0)event=gradeBand===2?'steepUp':'up';
            else if(gradeBand<0)event=gradeBand===-2?'steepDown':'down';
        }else if(bankBand!==p.bankBand && (moving||s.afloat))event=bankBand>0?'bankRight':bankBand<0?'bankLeft':'level';
        else if(turnBand!==p.turnBand){
            if(p.turnBand*turnBand<0)event='counterturn';
            else if(turnBand===0)event='straighten';
            else if(!moving)event=turnBand<0?'pivotLeft':'pivot';
            else event=Math.abs(turnBand)===2?'tightTurn':turnBand>0?'turnRight':'turnLeft';
        }else if(accel!==p.accel && moving){
            if(accel>0)event='accelerate';
            else if(accel<0)event=(speed-p.speed)/dt < -1.6?'hardBrake':'brake';
            else if(p.accel!==0)event='steady';
        }
    }
    if(!moving && (p.moving || !finite(p.stopAt)))p.stopAt=t;
    p.t=t;p.speed=speed;p.x=s.worldX;p.z=s.worldZ;p.y=s.height;p.yaw=s.yaw;
    p.accel=accel;p.turnBand=turnBand;p.gradeBand=gradeBand;p.bankBand=bankBand;p.reverse=reverse;p.moving=moving;
    p.load=s.load;p.phase=s.phase;p.peer=s.peer;p.fatigue=s.fatigue;p.guard=protection;
    return event;
}
// Each entry indexes a specific authored action (not a reskinned repeated clip).
// Some conditions are intentionally unavailable to some rigs / modes.
const road={longStart:23,hardStop:0,run:21,leaveRun:22,pivotLeft:1,hardBrake:17,start:11,stop:5,accelerate:10,brake:17,steady:19,turnLeft:9,turnRight:16,tightTurn:13,counterturn:14,
 straighten:18,pivot:1,reverse:4,forward:11,up:11,steepUp:7,down:12,steepDown:24,crest:7,dip:8,
 bankLeft:14,bankRight:20,level:25,releaseLoad:0,takeLoad:4,departDock:23,finishWork:5,regain:2,phaseChange:3};
const air={longStart:20,hardStop:2,run:12,leaveRun:23,pivotLeft:4,hardBrake:14,start:6,stop:1,accelerate:12,brake:14,steady:19,turnLeft:7,turnRight:9,tightTurn:16,counterturn:10,straighten:13,
 pivot:4,up:21,steepUp:12,down:11,steepDown:22,crest:18,dip:20,bankLeft:8,bankRight:15,level:24,
 releaseLoad:1,takeLoad:5,departDock:6,finishWork:4,regain:3,phaseChange:17};
const sea={longStart:21,hardStop:5,run:16,leaveRun:23,pivotLeft:0,hardBrake:14,start:12,stop:1,accelerate:16,brake:14,steady:19,turnLeft:9,turnRight:14,tightTurn:13,counterturn:12,straighten:8,
 pivot:0,up:6,steepUp:18,down:11,steepDown:22,crest:16,dip:10,bankLeft:9,bankRight:7,level:24,
 releaseLoad:0,takeLoad:3,departDock:5,finishWork:3,regain:2,phaseChange:17};
const human={longStart:25,hardStop:24,run:21,leaveRun:22,pivotLeft:26,hardBrake:20,rest:3,joinTravel:19,start:19,stop:6,accelerate:14,brake:10,steady:19,turnLeft:11,turnRight:18,tightTurn:12,
 counterturn:17,straighten:19,pivot:2,reverse:11,forward:19,up:15,steepUp:15,down:10,steepDown:12,crest:13,dip:5,
 bankLeft:17,bankRight:15,level:23,releaseLoad:8,takeLoad:14,departDock:18,finishWork:3,regain:0,
 phaseChange:1,peer:4,tired:6};
const infected={longStart:11,hardStop:4,run:17,leaveRun:10,pivotLeft:5,hardBrake:7,rest:0,joinTravel:10,start:17,stop:6,accelerate:11,brake:10,steady:13,turnLeft:15,turnRight:16,tightTurn:14,
 counterturn:19,straighten:10,pivot:1,reverse:11,forward:10,up:14,steepUp:13,down:18,steepDown:11,crest:8,dip:9,
 bankLeft:2,bankRight:12,level:4,releaseLoad:0,takeLoad:2,departDock:17,finishWork:4,regain:7,phaseChange:3,peer:1,tired:8};
export function scoreForObservation(p,event) {
    if (!event) return null;
    const name=p.name, group=name==='air'?air:name==='sea'?sea:name==='undead'?infected
        :name==='road'||name==='mounted'||name==='rail'?road:human;
    // The nonhuman portfolios have no decorative "wake up and move" action
    // when created in a static pose. Wait for measured motion.
    const terrain=['hillStop','hillStart','uphillTurn','downhillTurn','crossGrade'].indexOf(event);
    const specialist=group===human && p.clips.length>32;
    const i=terrain>=0?(group===human?27+terrain:group===infected?20+terrain:group===road?26+terrain:null)
        :specialist&&event==='phaseChange'?p.clips.length-2:specialist&&event==='regain'?p.clips.length-1:group[event];
    return i==null?null:p.clips[i]??null;
}
