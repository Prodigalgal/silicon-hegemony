import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ensureBattlefieldSimulation,disposeBattlefieldSimulation } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import { getCivicConstructionForFaction } from '../../silicon-hegemony-core/src/game/civicPrerequisites.js';
import { buildOnlineGameState,handleHostRelayedPlayerOperations } from '../../silicon-hegemony-core/src/services/client/online/onlineGameSync.js';
import { computeGameStateDelta } from '../../silicon-hegemony-core/src/services/client/gameStateDelta.js';
import reducer,{_applySubmitPlayerOperations,remoteDeltasApplied,remoteStateSynced} from '../../silicon-hegemony-core/src/store/gameSlice.js';

const hostAddr=new URL(process.env.CIVIC_RELAY_URL??'http://127.0.0.1:5407');
assert.ok(['127.0.0.1','localhost'].includes(hostAddr.hostname));
assert.equal(hostAddr.protocol,'http:');
const wsUrl=new URL('/api/mp/ws',hostAddr); wsUrl.protocol='ws:';
const out=resolve(process.argv[2]??'.codex/civic-post-merge/relay-probe');
await mkdir(out,{recursive:true});
const output={transport:'Two native WebSocket network clients on an isolated loopback relay',events:[],pass:false};
const wait=(ms)=>new Promise(ok=>setTimeout(ok,ms));
let serial=0;
const token=()=>randomUUID().replaceAll('-','');
const team='faction_2',plantId='relay-fixture-machine',railTopic='ind_high_pressure_rail';
async function connect(name,id,pass){
    const s=new WebSocket(wsUrl);
    const inbox=[];
    s.addEventListener('message',event=>inbox.push(JSON.parse(event.data)));
    await new Promise((ok,fail)=>{
        s.addEventListener('open',ok,{once:true});s.addEventListener('error',fail,{once:true});
    });
    const send=(frame)=>s.send(JSON.stringify(frame));
    async function take(test,label){
        const end=Date.now()+8000;
        while(Date.now()<end){
            const i=inbox.findIndex(test);
            if(i!==-1)return inbox.splice(i,1)[0];
            await wait(20);
        }
        throw Error(label+' not observed; received '+inbox.map(x=>x.type+(x.error?':'+x.error:'')).slice(-16).join(','));
    }
    async function req(type,fields={}){
        const requestId='local-'+(++serial);
        send({type,requestId,...fields});
        const got=await take(t=>t.requestId===requestId&&(t.type==='action_ack'||t.type==='error'),type);
        assert.notEqual(got.ok,false,JSON.stringify({type,error:got.error}));
        return got;
    }
    send({type:'hello',playerId:id,playerName:name,playerToken:pass});
    const welcome=await take(m=>m.type==='welcome','welcome');
    return {name,id,s,send,take,req,version:welcome.serverInfo?.version};
}
const idA='civic-a-'+token().slice(0,10),idB='civic-b-'+token().slice(0,10),pa=token(),pb=token(),password=token();
const initial=new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{name:'Relay Town A',isHuman:true},{name:'Relay Town B',isHuman:true}],{
        pixelSandbox:true,frontierFounding:true,startingEra:'industrial',startMode:'PROCEDURAL_CAMPAIGN',
        mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
    }));
const city=Object.values(initial.worldSites.byId).find(s=>s.kind==='city'&&s.ownerFactionId===team);
const regionId=city.regionId;
const {byId}=initial.worldSites;
const site=(id,kind,extra={})=>({id,kind,ownerFactionId:team,regionId,planeX:city.planeX,planeY:city.planeY,
    status:'operational',buildProgress:1,hp:120,maxHp:120,level:1,eraTier:2,...extra});
byId[plantId]=site(plantId,'machine_works');
byId['relay-fixture-smelter']=site('relay-fixture-smelter','smelter');
initial.strategicCommandVersion=1;
initial.factions[team].industryResearchIds=[railTopic];
initial.worldSites.structureRevision++;
const sim=ensureBattlefieldSimulation(initial);
const sentinel='CLINIC-PRIVATE-FIXTURE';
sim.humanCostByFaction?.set(team,{tag:sentinel});
let a,b;
try{
    const res=await fetch(new URL('/api/mp/rooms',hostAddr),{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({playerId:idA,playerToken:pa,playerName:'Civic Relay A',name:'Isolated civic acceptance',
            isPublic:false,maxPlayers:2,factionCount:2,password,strategicCommandVersion:1,
            aiControls:{worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false}})});
    assert.ok(res.ok);
    const room=await res.json();
    a=await connect('Civic Relay A',idA,pa);
    b=await connect('Civic Relay B',idB,pb);
    const join={roomIdOrCode:room.roomId,password,strategicCommandVersion:1,lastStateVersion:0};
    await a.req('join_room',{...join,playerToken:pa});
    await b.req('join_room',{...join,playerToken:pb});
    await b.req('claim_faction',{factionId:team});
    await b.req('set_ready',{isReady:true});
    let hostState=reducer(undefined,remoteStateSynced({game:initial,authoritative:true}));
    let previous=buildOnlineGameState(hostState.game), version=1;
    assert.ok(!JSON.stringify(previous).includes(sentinel));
    a.send({type:'publish_full_state',game:previous,stateVersion:version,isPaused:true});
    const first=await b.take(x=>x.type==='game_full_sync'&&x.game?.worldSites?.byId?.[plantId],'initial full sync');
    let guest=reducer(undefined,remoteStateSynced({game:first.game,trailingDeltas:first.trailingDeltas||[]}));
    assert.equal(guest.game.worldSites.byId[plantId].civilDispatch?.mode??'normal','normal');
    const meta={battlefieldSessionId:hostState.game.battlefieldSessionId,strategicCommandVersion:1,expectedHostPlayerId:idA};
    assert.ok(getCivicConstructionForFaction(guest.game,team,'rail_works',regionId).ready);
    b.send({type:'sync_ack',stateVersion:version});
    const requested='pause-plant';
    const pausePlant={type:'SANDBOX_SET_CIVIL_FACTORY_MODE',site_id:plantId,mode:'paused',expectedRevision:0};
    b.send({type:'submit_player_operations',requestId:requested,factionId:team,actions:[pausePlant],metadata:meta});
    const relay=await a.take(x=>x.type==='relay_player_operations'&&x.actions?.[0]?.site_id===plantId,'normal player operation relay');
    assert.deepEqual(relay.actions,[pausePlant]);
    const adapter={
        getState:()=>({room:{isHost:true},game:hostState}),
        dispatch:action=>{hostState=reducer(hostState,action);},
        publishDeltaFromState(next){
            const pub=buildOnlineGameState(next);
            assert.ok(!JSON.stringify(pub).includes(sentinel));
            const delta=computeGameStateDelta(previous,pub);
            a.send({type:'publish_delta',baseVersion:version,stateVersion:version+1,delta,isPaused:true});
            previous=pub;version++;
        },
        _sendRaw:frame=>a.send(frame),
    };
    handleHostRelayedPlayerOperations(adapter,relay);
    const [delta,ack]=await Promise.all([
        b.take(x=>x.type==='game_delta_sync'&&x.stateVersion>=2,'versioned civic delta'),
        b.take(x=>x.type==='action_ack'&&x.requestId===requested,'authoritative command receipt'),
    ]);
    assert.equal(ack.ok,true,JSON.stringify(ack));
    guest=reducer(guest,remoteDeltasApplied({delta:delta.delta}));
    assert.equal(guest.game.worldSites.byId[plantId].civilDispatch.mode,'paused');
    assert.equal(getCivicConstructionForFaction(guest.game,team,'rail_works',regionId).ready,false);
    output.events.push({test:'guest order → real host admission → versioned delta',version:delta.stateVersion,
        guestMode:guest.game.worldSites.byId[plantId].civilDispatch.mode,pausedIndustrialPrerequisite:true,receipt:true});
    b.send({type:'sync_ack',stateVersion:2});
    a.send({type:'leave_room'});
    await a.take(x=>x.type==='room_left','former host departure');
    const handover=await b.take(x=>x.type==='game_full_sync'&&x.stateVersion>=2,'new authority checkpoint with trailing deltas');
    const newer=reducer(undefined,remoteStateSynced({game:handover.game,trailingDeltas:handover.trailingDeltas||[],authoritative:true}));
    assert.equal(newer.game.worldSites.byId[plantId].civilDispatch.mode,'paused');
    assert.equal(getCivicConstructionForFaction(newer.game,team,'rail_works',regionId).ready,false);
    await a.req('join_room',{...join,lastStateVersion:0,playerToken:pa});
    const back=await a.take(x=>x.type==='game_full_sync'&&x.stateVersion>=2,'former host sees same public state');
    const mirror=reducer(undefined,remoteStateSynced({game:back.game,trailingDeltas:back.trailingDeltas||[]}));
    assert.equal(mirror.game.worldSites.byId[plantId].civilDispatch.mode,'paused');
    a.send({type:'sync_ack',stateVersion:2});
    const reopen={...pausePlant,mode:'normal',expectedRevision:1};
    const reopened=reducer(newer,_applySubmitPlayerOperations({factionId:team,actions:[reopen],metadata:{...meta,expectedHostPlayerId:idB}}));
    assert.equal(reopened.game.worldSites.byId[plantId].civilDispatch.revision,2);
    const last=buildOnlineGameState(reopened.game);
    const delta3=computeGameStateDelta(previous,last);
    b.send({type:'publish_delta',baseVersion:2,stateVersion:3,delta:delta3,isPaused:true});
    const received=await a.take(m=>m.type==='game_delta_sync'&&m.stateVersion===3,'new host civic resume delta');
    const final=reducer(mirror,remoteDeltasApplied({delta:received.delta}));
    assert.equal(final.game.worldSites.byId[plantId].civilDispatch.mode,'normal');
    assert.equal(getCivicConstructionForFaction(final.game,team,'rail_works',regionId).ready,true);
    assert.ok(!JSON.stringify(final.game).includes(sentinel));
    output.events.push({test:'host leave → guest takeover → former host rejoin → civic resume',version:received.stateVersion,
        guestMode:final.game.worldSites.byId[plantId].civilDispatch.mode,railAdmissionRestored:true,
        privateCareExcluded:true});
    output.relayVersion=a.version; output.pass=true;
} catch(e){output.error=String(e); throw e;} finally{
    for(const c of [a,b])if(c?.s.readyState===1)c.s.close(1000);
    disposeBattlefieldSimulation(initial.battlefieldSessionId);
    await writeFile(resolve(out,'loopback-room-evidence.json'),JSON.stringify(output,null,2));
}
console.log(JSON.stringify(output,null,2));

