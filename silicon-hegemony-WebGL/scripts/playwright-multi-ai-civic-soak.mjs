// Production browser + actual local Worker, disposable offline saves only.
// Takes a synthetic starting save; no clock hooks, simulated input or AI decisions are injected after load.
import assert from 'node:assert/strict';
import { existsSync,readdirSync } from 'node:fs';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../silicon-hegemony-core/src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES, SOCIETY_TASK_STATES } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { RESOURCE_PROFILES } from '../../silicon-hegemony-core/src/game/economyResourceCatalog.js';
import { findContinuousLandPath } from '../../silicon-hegemony-core/src/game/battlefield/continuousPathfinding.js';
import { queueTransportVehicleBuild } from '../../silicon-hegemony-core/src/game/battlefield/transportFleet.js';
import { buildSavePayload,buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const base=new URL(process.env.BASE_URL??'http://127.0.0.1:5288/silicon-hegemony/');
assert.equal(base.hostname,'127.0.0.1');
assert.equal(base.pathname,'/silicon-hegemony/');
const out=resolve(process.argv[2]??'.codex/multi-ai-civic-soak-1217');
const runMs=Number(process.env.CIVIC_SOAK_SIM_MS??1_200_000);
assert.ok(runMs>=60_000 && runMs<=3_600_000);
// At 4x a thirty-minute simulation alone takes 450 real seconds, before I/O.
const wallLimitMs = Number(process.env.CIVIC_SOAK_WALL_MS ?? Math.max(420_000, Math.ceil(runMs / 4 * 1.5) + 60_000));
assert.ok(Number.isFinite(wallLimitMs) && wallLimitMs > 0);
const comparisonMs=Number(process.env.CIVIC_SOAK_COMPARISON_MS||0);
assert.ok(Number.isFinite(comparisonMs)&&comparisonMs>=0&&comparisonMs<=runMs);
const traceRoad=process.env.CIVIC_SOAK_TRACE_ROAD==='1';
const seed=process.env.CIVIC_SOAK_SEED??'LEGACY-ROTATION-AUDIT';
const era=process.env.CIVIC_SOAK_ERA??'silicon';
const ids=['faction_2','faction_3','faction_4'];
const game=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState(
    ['观察者','木湾','春穗','海泉'].map((name,index)=>({name,isHuman:index===0,aiExecutionMode:'local_rules',llmEnabled:false})),
    {pixelSandbox:true,startingEra:era,frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:seed}));
const sim=getBattlefieldSimulation(game.battlefieldSessionId);
assert.ok(sim);
game.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:true,llmStrategyEnabled:false};

const civilianResources=Object.values(RESOURCE_PROFILES).filter(p=>p.category!=='military').map(r=>r.id);
const civilRoles=Object.fromEntries(['WORKER','CIVILIAN','MEDIC','REPAIR_TECHNICIAN','PIONEER'].map(k=>[BATTLEFIELD_ROLES[k],k]));
const taskNames=Object.fromEntries(Object.entries(SOCIETY_TASK_STATES)
    .filter(([,id])=>[0,1,2,3,4,5,9,10,11,12,13,15,16,17,18,19].includes(id)).map(([k,v])=>[v,k]));
const economy=game.totalWarSandbox.economy;
const towns=game.totalWarSandbox.settlements;
const townsOf=fid=>Object.values(game.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===fid);
const town=site=>towns.byId[towns.byTerritoryId[site.regionId]];
const notes={};
for(const [group,fid] of ids.entries()){
    const picked=townsOf(fid);
    assert.ok(picked.length>=2,'Actual starting cities required for '+fid);
    game.factions[fid].money=3100;
    for(const site of picked){
        Object.assign(town(site).storage,{food:125,grain:55,medicine:12,
            industrial_materials:45,wood:26,masonry:25,metal:26,coal:10,fuel:9,power:35});
    }
    let pair;
    for(const a of picked)for(const b of picked)if(!pair&&a!==b&&findContinuousLandPath(
        game.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,{maxExpansions:5000}).ok)pair=[a,b];
    const [hub,needs]=pair??picked;
    Object.assign(town(hub).storage,{food:310,grain:132,medicine:24,
        industrial_materials:95,wood:75,logs:30,ore:20,stone:25,masonry:75,metal:70,coal:55,
        fuel:32,power:95,machine_parts:8});
    Object.assign(town(needs).storage,{food:group===0?0:35,grain:group===0?0:12,medicine:group===1?0:4,
        industrial_materials:group===2?1:23,wood:14,power:group===2?0:15,coal:group===2?1:8,
        fuel:5,compute:0,chips:group===2?8:0});
    if(era==='silicon'&&group===2){
        town(needs).industry={...town(needs).industry,data:5,chip:1,logistics:3};
    }
    let ix=0;
    const add=(kind,here,options={})=>{
        const id=['civic-soak',fid,kind,ix].join('-');
        const shift=.0016*(++ix);
        game.worldSites.byId[id]={...here,id,kind,name:kind,isCapital:false,
            planeX:here.planeX+Math.cos(ix*2.4)*shift,planeY:here.planeY+Math.sin(ix*2.4)*shift,
            hp:120,maxHp:120,level:1,eraTier:era==='silicon'?4:3,status:'operational',...options};
    };
    for(const kind of (group===0?['forestry_camp','sawmill','quarry','masonry_kiln','farmstead'] :
        group===1?['ore_mine','smelter','coal_mine','power_plant','civilian_factory'] :
        ['oil_well','refinery','civilian_factory','server_node']))add(kind,hub);
    add('residential_block',needs,{status:'ruined',hp:0});
    // Starting staff and a fleet reserve are fixture equipment, not AI successes.
    for(let j=0;j<4;j++){
        const a=j*Math.PI/2;
        sim.spawnUnit({factionId:fid,role:BATTLEFIELD_ROLES.WORKER,x:needs.planeX+Math.cos(a)*.0025,
            y:needs.planeY+Math.sin(a)*.0025,campaignMap:game.campaignMap,ignoreFactionLimit:true});
    }
    for(const role of [BATTLEFIELD_ROLES.MEDIC,BATTLEFIELD_ROLES.REPAIR_TECHNICIAN]){
        sim.spawnUnit({factionId:fid,role,x:hub.planeX+.002,y:hub.planeY+.002,
            campaignMap:game.campaignMap,ignoreFactionLimit:true});
    }
    const fleet=queueTransportVehicleBuild(sim,game,fid,'road',{immediate:true,chargeCost:false,count:3});
    assert.ok(fleet.ok,fleet.error);
    notes[fid]={name:game.factions[fid].name,towns:picked.map(s=>s.regionId),
        donor:hub.regionId,need:needs.regionId,roadPath:Boolean(pair),roadReserve:3};
}
game.worldSites.structureRevision=(game.worldSites.structureRevision??0)+1;
economy.bySettlementId={};economy.byFactionId={};economy.lastTickAtMs=null;
const payload=buildSavePayload({state:{game:{game}},language:'zh'});
const slot={id:'slot_1',name:'本地多AI民生长局',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),
    payloadVersion:payload.payloadVersion,payload};
const meta={seed,era,controls:game.aiControls,factions:notes,resources:civilianResources,requestedSimMs:runMs};
if(process.argv.includes('--fixture-only')) { console.log(JSON.stringify(meta)); process.exit(0); }

const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome)process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:['--enable-gpu','--use-angle=d3d11','--enable-webgl','--ignore-gpu-blocklist']});
await mkdir(out,{recursive:true});
const evidence={meta,workers:[],appErrors:[],blockedExternal:[],blockedModelCalls:[],workerErrors:[],milestones:[]};
const context=await browser.newContext({viewport:{width:1260,height:800},serviceWorkers:'block',reducedMotion:'reduce'});
await context.routeWebSocket('**/*',s=>s.close());
await context.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==base.origin){
        if(!evidence.blockedExternal.includes(url.origin))evidence.blockedExternal.push(url.origin);
        return route.abort('blockedbyclient');
    }
    if(url.pathname==='/offline-soak-init')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
    if(req.method()!=='GET'||url.pathname.includes('/api/')||!url.pathname.startsWith(base.pathname)){
        if(req.method()!=='GET') evidence.blockedModelCalls.push({method:req.method(),path:url.pathname});
        return route.abort('blockedbyclient');
    }
    return route.continue();
});

// Observes existing read-only browser message events. Never sends commands or changes Worker state.
await context.addInitScript(({ids,civilRoles,taskNames,civilianResources,traceRoad})=>{
    const keep=new Set(ids);
    const meters=0.000025;
    const buf=(bytes,T)=>new T(bytes.buffer,bytes.byteOffset,bytes.byteLength/T.BYTES_PER_ELEMENT);
    const filter=(source={})=>Object.fromEntries(civilianResources.filter(k=>Number.isFinite(source?.[k])).map(k=>[k,source[k]]));
    const simView={currentMs:0,lastFrame:-Infinity,rows:{},units:{},excluded:{},decisions:{},workerFatal:null,
        goals:{},receipts:{},convoys:{},stocks:{},tech:{},economicTicks:{},errors:[],roleSamples:{},
        shelterVisits:{},medicalEvents:{},repairs:{},sites:{},granaryTimeline:{},civilianRecovery:{},lastStep:0};
    function frame(f) {
        const s=f.state;
        if(s.simTimeSec+0.0001<simView.lastFrame+2)return;
        simView.lastFrame=s.simTimeSec;
        const mapBy=k=>new Map(s.maps[k]??[]);
        const civic=mapBy('civicDecisions'), jobs=mapBy('workMaterialOrdersByUnit'),
            medics=mapBy('medicalResponders'),techs=mapBy('repairTechnicians'),visits=mapBy('residentialVisits'),
            shelter=mapBy('civilianRefuges'),harvest=mapBy('harvestLoads'),
            repairJobs=mapBy('groundRepairByVehicle'),societyWalk=mapBy('_societyPathByUnit'),
            workBays=mapBy('receivingBays');
        const u=f.units,alive=buf(u.alive,Uint8Array),uids=buf(u.unitUid,Uint32Array),fac=buf(u.factionIdx,Uint8Array),
            role=buf(u.role,Uint8Array),x=buf(u.x,Float32Array),y=buf(u.y,Float32Array),
            task=buf(u.taskState,Uint8Array),timer=buf(u.taskTimer,Float32Array),stall=buf(u._unitStallSec,Float32Array),
            goalX=buf(u.goalX,Float32Array),goalY=buf(u.goalY,Float32Array);
        const visible={};
        for(let i=0;i<f.unitLength;i++){
            if(!alive[i]||!keep.has(s.factionIds[fac[i]]))continue;
            const fid=s.factionIds[fac[i]],kind=civilRoles[role[i]],id=uids[i];
            if(!kind){visible[fid]=(visible[fid]??0)+1;continue;}
            const current=simView.units[id]??={uid:id,factionId:fid,classSamples:{},phaseCounts:{},reasonCounts:{},
                firstSec:s.simTimeSec,samples:0,moving:0,working:0,rest:0,idle:0,waiting:0,
                maxUnchangedJobSec:0,maxStationaryWithGoalSec:0,records:[]};
            const foundJob=jobs.get(i),foundMedical=medics.get(i),foundTech=techs.get(i);
            const job=foundJob?.unitUid===id ? foundJob:null;
            const doctor=foundMedical?.uid===id ? foundMedical:null;
            const tech=foundTech?.uid===id ? foundTech:null;
            const repairTarget=tech?.target;
            const repair=repairTarget==null?null:repairJobs.get(repairTarget);
            const visit=visits.get(i),load=harvest.get(i),refuge=shelter.get(i);
            const dec=civic.get(i);
            const civil=dec?.uid===id ? dec:null;
            if(civil&&/stalled|work_route_cut|retry|reassign|train_route|harvest_intake_reselected|harvest_diverted|reclamation_plot_reselected/.test(String(civil.reason))){
                const key=[id,civil.atSec??s.simTimeSec,civil.reason].join('/');
                simView.civilianRecovery[key]={uid:id,factionId:fid,atSec:civil.atSec??s.simTimeSec,reason:civil.reason,
                    target:civil.targetId??null,next:civil.next??null};
            }
            const target=repair?.siteId??doctor?.job?.patientUid??(job?.stage==='returning'?job.returnSiteId:
                ['reserved','reserving'].includes(job?.stage)?job?.warehouseId??job?.targetSiteId:job?.targetSiteId)
                ??refuge?.siteId??s.lists.taskTargetSiteId[i]??null;
            const blocked=doctor?.job?.blockedReason??repair?.blockedReason??
                (job?.stage==='waiting'?'waiting_construction_materials':job?.stage==='returning'&&!job.returnSiteId?
                    'waiting_reachable_storage':load?.approach?.waiting?'waiting_warehouse_door':
                    load&&[5,17].includes(task[i])&&!target?'waiting_reachable_storage':
                    societyWalk.get(i)?.unreachable?'route_unreachable':
                    civil?.targetId===target&&civil?.reason==='waiting_work_face'?civil.reason:null);
            const rolePhase=doctor?.job?.phase??(doctor?.resupplyTrip?'resupply_medic':doctor?.assist!=null?'assist_medic':null)
                ??repair?.phase??job?.stage??refuge?.phase??(load?.bayKey?workBays.get(load.bayKey)?.phase:null);
            const phase=rolePhase??taskNames[task[i]]??'out_of_scope_state';
            const last=current.last;
            const moved=!!last&&Math.hypot(x[i]-last.x,y[i]-last.y)>meters;
            const doingWork=Boolean(doctor?.job||doctor?.resupplyTrip||doctor?.assist!=null||repair||load||
                ([1,2,3,4,5,9,10,11,16,17,18].includes(task[i])));
            const resting=task[i]===12||task[i]===13||Boolean(visit||refuge);
            const waiting=Boolean(blocked)||phase==='out_of_scope_state';
            if(refuge){simView.shelterVisits[id]={factionId:fid,siteId:refuge.siteId,phase:refuge.phase};}
            if(doctor?.job||doctor?.assist!=null)simView.medicalEvents[fid]=true;
            if(repair)simView.repairs[fid]=true;
            current.samples++;
            current.classSamples[kind]=(current.classSamples[kind]??0)+1;
            current.phaseCounts[String(phase)]=(current.phaseCounts[String(phase)]??0)+1;
            if(blocked)current.reasonCounts[String(blocked)]=(current.reasonCounts[String(blocked)]??0)+1;
            if(moved)current.moving++;
            if(doingWork&&!waiting)current.working++;
            if(resting)current.rest++;
            if(waiting)current.waiting++;
            if(!doingWork&&!resting&&!waiting&&!moved)current.idle++;
            const noProgress=last&&!moved&&last.phase===phase&&last.target===target&&Math.abs(last.timer-timer[i])<0.02;
            const travelGoal=Math.hypot(x[i]-goalX[i],y[i]-goalY[i])>.00015;
            current.unchangedJobSec=doingWork&&noProgress&&!waiting ? (current.unchangedJobSec??0)+s.simTimeSec-last.sec:0;
            current.stationaryGoalSec=doingWork&&noProgress&&travelGoal&&!waiting?(current.stationaryGoalSec??0)+s.simTimeSec-last.sec:0;
            current.maxUnchangedJobSec=Math.max(current.maxUnchangedJobSec,current.unchangedJobSec);
            current.maxStationaryWithGoalSec=Math.max(current.maxStationaryWithGoalSec,current.stationaryGoalSec);
            if(current.unchangedJobSec>=60 && current.records.length<5 && (!current.records.length||s.simTimeSec-current.records.at(-1).sec>=60))
                current.records.push({sec:s.simTimeSec,kind,phase,target,unchanged:current.unchangedJobSec,
                    at:[x[i],y[i]],goal:[goalX[i],goalY[i]],timer:timer[i],engineStall:stall[i],reason:blocked});
            current.last={sec:s.simTimeSec,x:x[i],y:y[i],kind,phase,target,timer:timer[i],engineStall:stall[i],reason:blocked};
        }
        for(const [fid,n] of Object.entries(visible))simView.excluded[fid]=Math.max(simView.excluded[fid]??0,n);
        for(const [fid,history] of Object.entries(s.settlementShipmentHistory??{})){
            if(!keep.has(fid))continue;
            for(const rec of history)simView.receipts[[fid,rec.convoyId,rec.circuitLeg??0,rec.settledAtMs??rec.status].join('/')]={
                factionId:fid,id:rec.convoyId,mode:rec.mode,leg:rec.circuitLeg??0,at:rec.settledAtMs,
                target:rec.targetTerritory,origin:rec.originTerritory,reason:rec.reason??null,delivered:filter(rec.deliveredCargo),
                returned:filter(rec.returnedCargo),lost:filter(rec.lostCargo)};
        }
        for(const convoy of s.convoys??[]){
            const m=convoy?.shipment;
            if(!m||!keep.has(convoy.factionId))continue;
            const history=simView.convoys[convoy.id]??={factionId:convoy.factionId,firstSec:s.simTimeSec,mode:convoy.mode,cargo:filter(m.cargo),samples:0};
            history.lastSec=s.simTimeSec;history.samples++;history.status=convoy.status;
            if(traceRoad&&convoy.mode==='road'){
                const t=history.motion??=[];
                const handling=convoy.cargoHandling;
                const handler=handling?.siteId ? mapBy('cargoHandlersBySite').get(handling.siteId) : null;
                if(!t.length||s.simTimeSec-t.at(-1).sec>=8||t.at(-1).status!==convoy.status){
                    t.push({sec:s.simTimeSec,status:convoy.status,x:convoy.x,y:convoy.y,
                        vx:convoy.vx,vy:convoy.vy,yaw:convoy.yaw,driveSpeed:convoy.driveSpeed,
                        source:m.originSiteId,destination:convoy.targetSiteId,originRegion:m.originTerritory,
                        targetRegion:m.targetTerritory,home:convoy.homeParkingSiteId,dispatchReason:m.dispatchReason,
                        currentWaypoint:convoy.waypoints?.[convoy.waypointIdx],waypointIdx:convoy.waypointIdx,
                        pathSize:convoy.waypoints?.length,point:convoy.waypoints?.at(-1),
                        handlingPhase:handling?.phase??null,moved:handling?.moved??null,
                        handler:handler?{uid:handler.uid,convoyId:handler.convoyId}:null,
                        hasBay:Boolean(handling?.points),hasFootPath:Boolean(handling?.walk?.length)});
                }
            }
        }
        for(const [key,g] of s.maps.autonomyGoals??[]){
            if(!keep.has(g.factionId))continue;
            if(!['production','logistics','transport','construction','rebuild','settlement_recovery','repair',
                'rescue','shelter','freight','build','resupply','manufacturing','power','settlement_supply'].some(k=>String(g.kind).includes(k))
                && !['civic','local_rules','civilian','recovery'].some(k=>String(g.source).includes(k)))continue;
            simView.goals[key]={id:key,factionId:g.factionId,kind:g.kind,status:g.status,siteKind:g.siteKind,
                resourceType:g.resourceType,createdAtSec:g.createdAtSec,reason:g.blockedReason??g.reason,territoryId:g.territoryId};
        }
    }
    const raw=window.Worker;
    window.Worker=new Proxy(raw,{construct(target,args,newTarget){
        const worker=Reflect.construct(target,args,newTarget);
        worker.addEventListener('message',({data:d})=>{
            try {
                if(!d||!d.sessionId)return;
                if(d.type==='failed'||d.type==='bootFailed'){simView.workerFatal={message:d.error,simMs:simView.currentMs};return;}
                if(d.type==='frame'){frame(d.frame);return;}
                if(d.type!=='commit')return;
                const v=d.values??{};
                simView.lastStep=d.stepCount;
                simView.currentMs=v.simulationTimeMs??simView.currentMs;
                if(v.aiDecisionRecords)for(const row of Object.values(v.aiDecisionRecords)){
                    if(!keep.has(row.factionId))continue;
                    simView.decisions[row.id]={id:row.id,factionId:row.factionId,system:row.sourceSystem,
                        createdAtMs:row.createdAtMs,research:row.researchSelection,
                        acceptedCivic:(row.accepted??[]).filter(a=>a.kind==='autonomy_goal'||a.type==='AUTONOMY_GOAL').length,
                        acceptedCount:(row.accepted??[]).length,
                        civilianRequests:(row.commandIntents??[]).filter(x=>x.type==='AUTONOMY_GOAL').length,
                        rejectedCount:(row.rejected??[]).length};
                }
                if(v.factions)for(const fid of ids)if(v.factions[fid]){
                    const faction=v.factions[fid];
                    simView.tech[fid]={completed:faction.technology?.completed??[],researching:faction.technology?.researching??null};
                }
                // worldSites is a committed top-level replacement. A removed site
                // must not be mistaken for a permanent 'constructing' observation.
                if(v.worldSites?.byId)for(const [id,history] of Object.entries(simView.granaryTimeline)){
                    const current=v.worldSites.byId[id], previous=history.at(-1);
                    if((!current || !keep.has(current.ownerFactionId)) && !['absent','not_our_site'].includes(previous.status)){
                        history.push({...previous,ms:simView.currentMs,status:current?'not_our_site':'absent',
                            owner:current?.ownerFactionId??null});
                        delete simView.sites[id];
                    }
                }
                if(v.worldSites)for(const site of Object.values(v.worldSites.byId??{})){
                    if(!keep.has(site.ownerFactionId)||!/city|granary|_camp|_mine|_well|quarry|sawmill|smelter|refiner|farm|server_node|residential|power|workshop|hospital|shelter|civilian_factory/.test(site.kind))continue;
                    if(site.kind==='granary'){
                        const rows=simView.granaryTimeline[site.id]??=[];
                        const row={ms:simView.currentMs,region:site.regionId,owner:site.ownerFactionId,status:site.status,
                            received:site.materialsDelivered??0,required:site.materialsRequired??0,goal:site.civilPlan?.goalId??null};
                        const previous=rows.at(-1);
                        if(!previous || ['owner','status','received','required','goal'].some(k=>row[k]!==previous[k]))rows.push(row);
                    }
                    simView.sites[site.id]={factionId:site.ownerFactionId,kind:site.kind,status:site.status,region:site.regionId,hp:site.hp};
                }
                const w=v.totalWarSandbox;
                if(!w)return;
                const eid=w.economy?.lastTickAtMs;
                if(Number.isFinite(eid)&&!simView.economicTicks[eid]){
                    simView.economicTicks[eid]=true;
                    for(const [id,row] of Object.entries(w.economy.bySettlementId??{})){
                        if(!keep.has(row.factionId))continue;
                        const key=[id,row.updatedAtMs??eid].join('/');
                        simView.rows[key]={id,factionId:row.factionId,region:row.territoryId,t:row.updatedAtMs??eid,
                            before:filter(row.stockpileBefore),after:filter(row.stockpileAfter),
                            produced:filter(row.production),used:filter(row.consumed),demand:filter(row.demand),
                            harvest:filter(row.harvestReceipts),
                            decay:filter(Object.fromEntries(Object.entries(row.storageLosses??{}).map(([k,v])=>[k,v.decay]))),
                            overflow:filter(Object.fromEntries(Object.entries(row.storageLosses??{}).map(([k,v])=>[k,v.overflow]))),
                            grid:row.civilianGrid??null, fullMillCycles:row.civilianProvision?.food?.fullMillCycles??0,
                            shortages:Object.entries(row.shortages??{}).filter(([k])=>civilianResources.includes(k))
                                .map(([r,s])=>({r,severity:s.severity,ratio:s.stockRatio,reason:s.reason})),
                            lines:(row.productionLines?.lines??[]).filter(l=>l.category!=='military')
                                .map(l=>({id:l.type??l.lineId??l.id,scheduled:l.civilUtilizedSlots??l.slots,capacity:l.slots??l.capacity,
                                    in:filter(l.inputConsumed),wanted:filter(l.inputDemand),out:filter(l.output),
                                    limited:l.schedulingLimits??null}))};
                    }
                }
                simView.stocks=Object.fromEntries(Object.entries(w.settlements?.byId??{}).filter(([,s])=>keep.has(s.factionId))
                    .map(([id,s])=>[id,{factionId:s.factionId,territory:s.territoryId,stock:filter(s.storage)}]));
            } catch(error) {if(simView.errors.length<10)simView.errors.push(error.stack??String(error));}
        });
        return worker;
    }});
    window.__multiAiCivicProbe=simView;
},{ids,civilRoles,taskNames,civilianResources,traceRoad});
const page=await context.newPage();
page.on('worker',w=>evidence.workers.push(new URL(w.url()).pathname));
page.on('pageerror',e=>evidence.appErrors.push(String(e)));
try {
    await page.goto(new URL('/offline-soak-init',base).href);
    await page.evaluate(async slot=>{
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
        const db=await new Promise((ok,err)=>{const q=indexedDB.open('silicon-hegemony-saves',1);
            q.onupgradeneeded=()=>q.result.createObjectStore('slots',{keyPath:'id'});q.onsuccess=()=>ok(q.result);q.onerror=err;});
        await new Promise((ok,err)=>{const t=db.transaction('slots','readwrite');t.objectStore('slots').put(slot);t.oncomplete=ok;t.onerror=err;});
        db.close();
    },slot);
    await page.goto(base.href,{waitUntil:'domcontentloaded'});
    await page.getByTestId('load-operation-btn').click({timeout:45000});
    await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
    await page.getByTestId('paused-banner').waitFor();
    await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready===true,null,{timeout:70000});
    const start=await page.evaluate(()=>({ms:JSON.parse(window.render_game_to_text()).simulationTimeMs,steps:window.__multiAiCivicProbe.lastStep}));
    evidence.started=start;
    assert.ok(evidence.workers.some(p=>p.includes('/_next/static/')));
    const wall=Date.now();
    await page.getByRole('button',{name:'4x',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(window.render_game_to_text()).simulationSpeed===4,null,{timeout:20000});
    await page.screenshot({path:resolve(out,'01-multi-ai-start.png')});
    for(let last=-Infinity;Date.now()-wall<wallLimitMs;){
        const m=await page.evaluate(({startMs,targetMs})=>{
            const s=window.__multiAiCivicProbe;
            return {ms:s.currentMs,steps:s.lastStep,frame:s.lastFrame,decisions:Object.keys(s.decisions).length,
                units:Object.keys(s.units).length,ticks:Object.keys(s.economicTicks).length,wallAt:Date.now(),
                receipts:Object.keys(s.receipts).length,errors:s.errors,workerFatal:s.workerFatal,
                ...(s.currentMs-startMs>=targetMs||s.workerFatal?{terminalProbe:s}:{})};
        },{startMs:start.ms,targetMs:runMs});
        const {terminalProbe}=m;
        delete m.terminalProbe;
        const delta=m.ms-start.ms;
        const measuredWallMs=m.wallAt-wall;
        if(comparisonMs>0&&!evidence.comparison&&delta>=comparisonMs&&!m.workerFatal){
            evidence.comparison={requestedMs:comparisonMs,actualMs:delta,wallMs:Date.now()-wall,
                probe:await page.evaluate(()=>window.__multiAiCivicProbe)};
            const {comparison}=evidence;
            await writeFile(resolve(out,'multi-ai-comparison-window.json'),JSON.stringify({
                meta,evidenceType:'matched-baseline-prefix',...comparison,
                finished:{deltaMs:comparison.actualMs,wallMs:comparison.wallMs,steps:m.steps-start.steps},
                workers:evidence.workers,appErrors:evidence.appErrors,
                blockedExternal:evidence.blockedExternal,blockedModelCalls:evidence.blockedModelCalls,
            }));
            // Keep the full snapshot in its own file rather than duplicating it
            // on each subsequent checkpoint.
            delete comparison.probe;
        }
        if(delta-last>=60_000||delta>=runMs||m.workerFatal||m.errors.length!==evidence.milestones.at(-1)?.errors.length){
            last=delta;
            const p={...m,delta,wallMs:measuredWallMs};console.log(JSON.stringify(p));
            evidence.milestones.push(p);
            if(evidence.milestones.length===1||evidence.milestones.length%3===0||delta>=runMs||m.workerFatal||m.errors.length>0){
                evidence.probe=terminalProbe??await page.evaluate(()=>window.__multiAiCivicProbe);
                await writeFile(resolve(out,'multi-ai-progress.json'),JSON.stringify(evidence));
            }
        }
        if(m.workerFatal){evidence.workerFailure={...m.workerFatal,wallMs:measuredWallMs,beforeSteps:m.steps-start.steps};break;}
        if(delta>=runMs){evidence.finished={deltaMs:delta,wallMs:measuredWallMs,steps:m.steps-start.steps};break;}
        await new Promise(ok=>setTimeout(ok,1000));
    }
    if(!evidence.workerFailure){
        await page.locator('button[value="pause"]').click();
        await page.getByTestId('paused-banner').waitFor({timeout:10000});
    }
    await page.screenshot({path:resolve(out,'02-multi-ai-end.png')});
    const afterPause=await page.evaluate(()=>{
        const s=window.__multiAiCivicProbe;
        return {simMs:s.currentMs,lastStep:s.lastStep,workerFatal:s.workerFatal,errors:s.errors,
            clock:window.__siliconHegemonyMapSandboxTools?.read()?.actionClock??null};
    });
    evidence.lastClock=afterPause.clock;
    evidence.afterPause=afterPause;
    evidence.analysisScope={sampleEverySimSec:2,unchangedJobSuspectAtSimSec:60,waitingForConfirmedRepairNotFailure:true};
    await writeFile(resolve(out,'multi-ai-evidence.json'),JSON.stringify(evidence,null,2));
    assert.ok(!evidence.workerFailure,evidence.workerFailure?.message);
    assert.ok(evidence.finished,'Requested simulated duration not reached');
    assert.equal(evidence.lastClock?.source,'worker','The run must still be using the authoritative Worker after pausing');
    assert.deepEqual(evidence.appErrors,[]);
    assert.deepEqual(evidence.probe.errors,[]);
    assert.deepEqual(afterPause.errors,[]);
    assert.equal(afterPause.workerFatal,null);
    assert.deepEqual(evidence.blockedModelCalls,[]);
} catch(error) {
    evidence.failure=String(error);
    await page.screenshot({path:resolve(out,'failed.png')}).catch(()=>{});
    evidence.probe=await page.evaluate(()=>window.__multiAiCivicProbe).catch(()=>null);
    await writeFile(resolve(out,'multi-ai-failure.json'),JSON.stringify(evidence));
    throw error;
} finally {
    await browser.close();
}
