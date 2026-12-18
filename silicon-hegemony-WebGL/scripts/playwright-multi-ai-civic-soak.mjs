// Production browser + actual local Worker, disposable offline saves only.
// Takes a synthetic starting save; no clock hooks, simulated input or AI decisions are injected after load.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync,readdirSync,realpathSync } from 'node:fs';
import { mkdir,open,writeFile } from 'node:fs/promises';
import { dirname,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual,parseArgs } from 'node:util';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { ERA_ORDER,getFactionEraIndex } from '../../silicon-hegemony-core/src/game/eras/eraIndex.js';
import { findNonOverlappingSiteSpot } from '../../silicon-hegemony-core/src/game/sovereignty/worldSites.js';
import { ownsRegionPoint } from '../../silicon-hegemony-core/src/game/battlefield/autonomy/strategicWorksites.js';
import { buildProceduralCampaignGameState } from '../../silicon-hegemony-core/src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation,getBattlefieldSimulation } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES, SOCIETY_TASK_STATES } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { RESOURCE_PROFILES } from '../../silicon-hegemony-core/src/game/economyResourceCatalog.js';
import { findContinuousLandPath } from '../../silicon-hegemony-core/src/game/battlefield/continuousPathfinding.js';
import { queueTransportVehicleBuild } from '../../silicon-hegemony-core/src/game/battlefield/transportFleet.js';
import { buildSavePayload,buildSaveSummary,SAVE_PAYLOAD_VERSION } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

import { CAMPAIGN_MAP_ARCHETYPES } from '../../silicon-hegemony-core/src/game/campaignMap/campaignMapFeatures.js';
import { normalizeCampaignSeed } from '../../silicon-hegemony-core/src/game/campaignMap/campaignMapPrng.js';
import { shouldPlanFactionLocally } from '../../silicon-hegemony-core/src/ai/policy/aiControlSwitches.js';
const FIXTURE_FORMAT='silicon-hegemony-civic-soak/1';
const MAX_FIXTURE_BYTES=32*1024*1024;
const SLOT_NAME='本地多AI民生长局';
const RULE_FACTIONS=['观察者','木湾','春穗','海泉'].map((name,index)=>({
    id:'faction_'+(index+1),name,isHuman:index===0,aiExecutionMode:'local_rules',llmEnabled:false,
}));
const LOCAL_CONTROLS={worldAutonomyEnabled:false,localFactionPlannerEnabled:true,llmStrategyEnabled:false};
const NATURAL_MAP={pixelSandbox:true,frontierFounding:false,regionCount:48,archetype:'coastal_rim'};
// Legacy generator input 'coastal_rim' resolves to its continental fallback.
// Record both the original request and the actual map without changing the old run.
const FIXTURE_MAP={...NATURAL_MAP,requestedArchetype:NATURAL_MAP.archetype,
    archetype:Object.values(CAMPAIGN_MAP_ARCHETYPES).includes(NATURAL_MAP.archetype)
        ? NATURAL_MAP.archetype : CAMPAIGN_MAP_ARCHETYPES.CONTINENTAL};
const VIEWPORT={width:1260,height:800};
const REPLAY_SPEED=4;
const ids=RULE_FACTIONS.filter(f=>!f.isHuman).map(f=>f.id);
const trackedRegions=['sector_015','sector_023'];
const civilianResources=Object.values(RESOURCE_PROFILES).filter(p=>p.category!=='military').map(r=>r.id);
const civilRoles=Object.fromEntries(['WORKER','CIVILIAN','MEDIC','REPAIR_TECHNICIAN','PIONEER'].map(k=>[BATTLEFIELD_ROLES[k],k]));
const taskNames=Object.fromEntries(Object.entries(SOCIETY_TASK_STATES)
    .filter(([,id])=>[0,1,2,3,4,5,9,10,11,12,13,15,16,17,18,19].includes(id)).map(([k,v])=>[v,k]));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const keysAre=(value,keys)=>object(value)&&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
const ensure=(ok,message)=>{if(!ok)throw new Error('Civic soak fixture: '+message);};

function options(argv,env) {
    const {values,positionals}=parseArgs({args:argv,allowPositionals:true,options:{
        'fixture-only':{type:'boolean'},'fixture-out':{type:'string',multiple:true},'fixture-in':{type:'string',multiple:true},
    }});
    ensure(positionals.length<=1,'expected only one evidence output directory');
    const inputs=values['fixture-in']??[], outputs=values['fixture-out']??[];
    ensure(inputs.length+outputs.length<=1,'use exactly one fixture direction, once');
    const fixtureMode=inputs.length+outputs.length===1;
    ensure(!fixtureMode||Boolean((inputs[0]??outputs[0]).trim()),'fixture path cannot be empty');
    if(inputs.length&&!values['fixture-only'])
        ensure(positionals.length===1,'paired runs require a new, explicit evidence output directory');
    const runMs=Number(env.CIVIC_SOAK_SIM_MS??1_200_000);
    assert.ok(runMs>=60_000 && runMs<=3_600_000);
    // At 4x a thirty-minute simulation alone takes 450 real seconds, before I/O.
    const wallLimitMs=Number(env.CIVIC_SOAK_WALL_MS??Math.max(420_000,Math.ceil(runMs/REPLAY_SPEED*1.5)+60_000));
    assert.ok(Number.isFinite(wallLimitMs)&&wallLimitMs>0);
    const comparisonMs=Number(env.CIVIC_SOAK_COMPARISON_MS||0);
    assert.ok(Number.isFinite(comparisonMs)&&comparisonMs>=0&&comparisonMs<=runMs);
    const requestedSeed=env.CIVIC_SOAK_SEED??'LEGACY-ROTATION-AUDIT';
    const seed=fixtureMode?normalizeCampaignSeed(requestedSeed):requestedSeed;
    const era=env.CIVIC_SOAK_ERA??'silicon';
    const traceRoad=env.CIVIC_SOAK_TRACE_ROAD==='1', traceFarm=env.CIVIC_SOAK_TRACE_FARM==='1';
    const intakeOutage=env.CIVIC_SOAK_INTAKE_OUTAGE==='1';
    const traceGranaryLoss=env.CIVIC_SOAK_TRACE_GRANARY_LOSS==='1';
    ensure(!traceGranaryLoss||fixtureMode,'granary loss trace requires a paired synthetic fixture');
    if(fixtureMode){
        ensure(!intakeOutage,'paired mode accepts natural starts only, not the injected intake outage');
        ensure(/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u.test(seed),'map seed must be a synthetic seed label');
        ensure(ERA_ORDER.includes(era),'invalid starting era');
        ensure([runMs,comparisonMs,wallLimitMs].every(Number.isSafeInteger),'paired run limits must be integer milliseconds');
    }
    const config={map:{...FIXTURE_MAP,seed,startingEra:era},controls:LOCAL_CONTROLS,localRuleFactions:ids,
        run:{runMs,comparisonMs,wallLimitMs,traceRoad,traceFarm,speed:REPLAY_SPEED,viewport:VIEWPORT,reducedMotion:'reduce'}};
    return {out:resolve(positionals[0]??'.codex/multi-ai-civic-soak-1217'),fixtureOut:outputs[0],fixtureIn:inputs[0],
        fixtureOnly:values['fixture-only']===true,seed,era,runMs,wallLimitMs,comparisonMs,traceRoad,traceFarm,traceGranaryLoss,intakeOutage,config};
}

function inspectSyntheticSlot(slot,config,notes) {
    ensure(keysAre(slot,['id','name','savedAt','summary','payloadVersion','payload']),'invalid slot schema');
    const payload=slot.payload;
    ensure(keysAre(payload,['payloadVersion','savedAt','language','game','battlefield','ui','aiConfigurations']),
        'invalid payload schema');
    ensure(slot.id==='slot_1'&&slot.name===SLOT_NAME&&slot.payloadVersion===SAVE_PAYLOAD_VERSION
        && payload.payloadVersion===SAVE_PAYLOAD_VERSION&&slot.savedAt===payload.savedAt
        && typeof payload.savedAt==='string'&&Number.isFinite(Date.parse(payload.savedAt))&&payload.language==='zh',
    'not the supported synthetic start slot');
    ensure(keysAre(payload.aiConfigurations,[]),'endpoint configuration is not allowed');
    ensure(isDeepStrictEqual(payload.ui,{isPaused:true,mapMode:'POLITICAL',selectedTerritory:null}),'not a fresh start view');
    const {game,battlefield:bf}=payload;
    ensure(game?.pixelSandboxEnabled===true&&game.isPaused===true&&game.simulationTimeMs===0
        && game.simulationSpeed===1&&game.turn?.number===1,'slot must be a fresh, paused synthetic start');
    const {map}=config;
    ensure(game.campaignMap?.seed===map.seed&&game.campaignMap.archetype===map.archetype&&game.campaignMap.regionCount===map.regionCount
        && game.startLocationConfig?.mapSeed===map.seed&&game.startLocationConfig?.startingEra===map.startingEra
        && game.startLocationConfig?.archetype===map.archetype&&game.startLocationConfig?.regionCount===map.regionCount
        && game.startLocationConfig?.pixelSandbox===true&&game.startLocationConfig?.frontierFounding===false,
    'slot map seed, era or configuration does not match');
    ensure(isDeepStrictEqual(game.aiControls,config.controls)&&keysAre(game.factions,RULE_FACTIONS.map(f=>f.id))
        && RULE_FACTIONS.every(f=>{
            const actual=game.factions[f.id];
            return actual?.id===f.id&&actual.name===f.name&&actual.isHuman===f.isHuman
                && actual.era?.id===map.startingEra&&shouldPlanFactionLocally(game,f.id)===!f.isHuman;
        }), 'slot does not contain the expected three local-rule AI factions');
    ensure(isDeepStrictEqual(slot.summary,buildSaveSummary(game)),'slot summary does not match its game');
    ensure(Number.isSafeInteger(game.turnSeed)&&game.turnSeed>0,'missing or invalid strategic turn seed');
    ensure(Number.isInteger(bf?.seed)&&bf.seed>0&&bf.seed<=0xffffffff,'missing or invalid battlefield seed');
    const cursor=bf.state?._rngCursor;
    // The current RNG forms this integer before hashing it; a value beyond
    // the exact integer range is not an admissible serialized RNG cursor.
    ensure(Number.isSafeInteger(cursor)&&cursor>=1&&Number.isSafeInteger(bf.seed+cursor*2654435761),
        'missing or impossible starting battlefield RNG cursor');
    ensure(bf.version===1&&Number.isInteger(bf.capacity)&&bf.capacity>=64&&bf.capacity<=2400
        && Number.isInteger(bf.unitLength)&&bf.unitLength>0&&bf.unitLength<=bf.capacity
        && bf.state.stepCount===0&&bf.state.simTimeSec===0&&bf.state.accumulatorSec===0&&bf.state.seeded===true
        && object(bf.units)&&typeof bf.units.unitUid==='string'&&object(bf.state.maps)&&object(bf.projectiles),
    'missing or invalid opening battlefield checkpoint');
    ensure(keysAre(notes,ids)&&ids.every(id=>{
        const n=notes[id],site=game.worldSites?.byId?.[n?.fixtureMotorPoolId];
        const region=r=>typeof r==='string'&&/^sector_\d{3}$/.test(r)&&Object.hasOwn(game.territories,r);
        return keysAre(n,['name','towns','donor','need','roadPath','roadReserve','fixtureMotorPoolId'])&&n.name===game.factions[id].name
            && Array.isArray(n.towns)&&n.towns.length>=2&&n.towns.length<=map.regionCount&&n.towns.every(region)
            && n.towns.includes(n.donor)&&n.towns.includes(n.need)&&n.donor!==n.need
            && typeof n.roadPath==='boolean'&&n.roadReserve===3&&typeof n.fixtureMotorPoolId==='string'
            && site?.kind==='motor_pool'&&site.ownerFactionId===id&&site.regionId===n.donor;
    }), 'invalid synthetic scenario annotations');
    return {turnSeed:game.turnSeed,battlefieldSeed:bf.seed,rngCursor:cursor,stepCount:bf.state.stepCount,
        simTimeSec:bf.state.simTimeSec,gameTimeMs:game.simulationTimeMs};
}

function parseJson(text,label) {
    try { return JSON.parse(text); } catch { throw new Error('Civic soak fixture: invalid '+label+' JSON'); }
}

function decodeFixture(bytes,config) {
    ensure(bytes.length<=MAX_FIXTURE_BYTES,'fixture file is too large');
    const text=bytes.toString('utf8');
    ensure(Buffer.from(text,'utf8').equals(bytes),'fixture file must be valid UTF-8');
    const wrapped=parseJson(text,'fixture envelope');
    ensure(keysAre(wrapped,['format','bodySha256','body'])&&wrapped.format===FIXTURE_FORMAT
        && typeof wrapped.body==='string'&&typeof wrapped.bodySha256==='string','unsupported fixture format');
    ensure(digest(wrapped.body)===wrapped.bodySha256,'fixture SHA-256 mismatch');
    ensure(text===JSON.stringify({format:FIXTURE_FORMAT,bodySha256:wrapped.bodySha256,body:wrapped.body})+'\n',
        'fixture envelope does not match the exported bytes');
    const saved=parseJson(wrapped.body,'fixture body');
    ensure(keysAre(saved,['config','opening','notes','slotJson'])&&typeof saved.slotJson==='string','invalid fixture body');
    for(const key of Object.keys(config))
        ensure(isDeepStrictEqual(saved.config?.[key],config[key]),'configuration mismatch: '+key);
    ensure(keysAre(saved.config,Object.keys(config)),'unexpected fixture configuration fields');
    const slot=parseJson(saved.slotJson,'IndexedDB slot');
    const opening=inspectSyntheticSlot(slot,config,saved.notes);
    ensure(isDeepStrictEqual(opening,saved.opening),'opening seeds or checkpoint metadata do not match the slot');
    return {slot,slotJson:saved.slotJson,notes:saved.notes,fixture:{
        format:FIXTURE_FORMAT,fileBytes:bytes.length,fileSha256:digest(bytes),bodySha256:wrapped.bodySha256,
        slotSha256:digest(saved.slotJson),config,opening,
    }};
}

async function readFixture(file,config) {
    const fd=await open(file,'r');
    try {
        const info=await fd.stat();
        ensure(info.isFile()&&info.size>0&&info.size<=MAX_FIXTURE_BYTES,'fixture must be a regular file under 32 MiB');
        return decodeFixture(await fd.readFile(),config);
    } finally { await fd.close(); }
}

async function writeFixture(file,slot,notes,config) {
    const opening=inspectSyntheticSlot(slot,config,notes);
    const body=JSON.stringify({config,opening,notes,slotJson:JSON.stringify(slot)});
    const bytes=Buffer.from(JSON.stringify({format:FIXTURE_FORMAT,bodySha256:digest(body),body})+'\n','utf8');
    const verified=decodeFixture(bytes,config);
    await writeFile(file,bytes,{flag:'wx'});
    return verified.fixture;
}

// This is serialized into the disposable Playwright page. Verify the exact
// supplied slot JSON before writing it and the structured clone read from IDB
// before visiting the production app. Neither mode uses a persistent profile.
export async function seedCivicSoakIndexedDb({slot,slotJson,slotSha256}) {
    const strict=typeof slotJson==='string';
    const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),
        byte=>byte.toString(16).padStart(2,'0')).join('');
    if(strict){
        if(await hash(slotJson)!==slotSha256)throw new Error('Fixture SHA-256 changed before IndexedDB write');
        slot=JSON.parse(slotJson);
    }
    localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
    const db=await new Promise((ok,err)=>{
        const q=indexedDB.open('silicon-hegemony-saves',1);
        q.onupgradeneeded=()=>q.result.createObjectStore('slots',{keyPath:'id'});
        q.onsuccess=()=>ok(q.result);q.onerror=()=>err(q.error);
    });
    const request=(mode,action)=>new Promise((ok,err)=>{
        const t=db.transaction('slots',mode), q=action(t.objectStore('slots'));
        t.oncomplete=()=>ok(q.result);t.onabort=()=>err(t.error??new Error('Fixture IndexedDB transaction aborted'));
    });
    try {
        if(strict&&await request('readonly',store=>store.count())!==0)
            throw new Error('Fixture loading requires an empty disposable IndexedDB');
        await request('readwrite',store=>store.put(slot));
        if(!strict)return null;
        const restored=await request('readonly',store=>store.get(slot.id));
        if(!restored||await hash(JSON.stringify(restored))!==slotSha256)
            throw new Error('Fixture IndexedDB round trip changed the slot');
        return {verified:true,slotSha256};
    } finally { db.close(); }
}

function makeSyntheticStart({seed,era,intakeOutage}) {
    const game=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState(
        RULE_FACTIONS.map(({name,isHuman,aiExecutionMode,llmEnabled})=>({name,isHuman,aiExecutionMode,llmEnabled})),
        {...NATURAL_MAP,startingEra:era,mapSeed:seed}));
    const sim=getBattlefieldSimulation(game.battlefieldSessionId);
    assert.ok(sim);
    game.aiControls={...LOCAL_CONTROLS};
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
        const eraTier=getFactionEraIndex(game.factions[fid],3);
        const add=(kind,here,options={})=>{
            const id=['civic-soak',fid,kind,ix].join('-');
            const shift=.0016*(++ix);
            game.worldSites.byId[id]={...here,id,kind,name:kind,isCapital:false,
                planeX:here.planeX+Math.cos(ix*2.4)*shift,planeY:here.planeY+Math.sin(ix*2.4)*shift,
                hp:120,maxHp:120,level:1,eraTier,status:'operational',...options};
            return game.worldSites.byId[id];
        };
        for(const kind of (group===0?['forestry_camp','sawmill','quarry','masonry_kiln','farmstead'] :
            group===1?['ore_mine','smelter','coal_mine','power_plant','civilian_factory'] :
            ['oil_well','refinery','civilian_factory',eraTier>=3?'server_node':'machine_works']))add(kind,hub);
        add('residential_block',needs,{status:'ruined',hp:0});
        if(intakeOutage&&group===1){
            // Civil scenario fixture only: primary public counter is physically
            // out of service. Initial stores and staff are disclosed as fixture
            // equipment, and none is injected during the simulation.
            const placeCivicFacility=kind=>{
                const point=findNonOverlappingSiteSpot(game,{kind,factionId:fid,existingSites:Object.values(game.worldSites.byId),
                    desiredX:needs.planeX,desiredY:needs.planeY,maxRingWorld:14,allowOccupyFarmland:false,
                    acceptSpot:(x,y)=>ownsRegionPoint(game,fid,needs.regionId,x,y)});
                assert.ok(point,'Outage fixture needs a legal operating '+kind);
                return add(kind,needs,{planeX:point[0],planeY:point[1]});
            };
            const housing=placeCivicFacility('residential_block');
            placeCivicFacility('material_warehouse'); // Can supply builders but cannot receive ordinary road rations.
            const field=placeCivicFacility('farmland');
            for(let j=0;j<3;j++){
                const actor=sim.spawnUnit({factionId:fid,role:BATTLEFIELD_ROLES.CIVILIAN,x:field.planeX+(j-1)*.00016,
                    y:field.planeY,campaignMap:game.campaignMap,ignoreFactionLimit:true});
                if(actor>=0)sim.homeSiteId[actor]=housing.id;
            }
            Object.assign(town(needs).storage,{food:0,grain:0});
            Object.assign(needs,{status:'ruined',ownerFactionId:null,hp:0});
        }
        // Scenario inventory is granted only through a real operational yard.
        // A production license is not faked: no fleet vehicle is counted as built
        // by AI, and all later actions go through the untouched live admission.
        let yard=Object.values(game.worldSites.byId).find(s=>s.kind==='motor_pool' && s.regionId===hub.regionId
            && s.ownerFactionId===fid && s.status==='operational' && (s.hp??0)>0 && !s.decommission);
        if(!yard) {
            const spot=findNonOverlappingSiteSpot(game,{kind:'motor_pool',factionId:fid,desiredX:hub.planeX,desiredY:hub.planeY,
                maxRingWorld:16,existingSites:Object.values(game.worldSites.byId),allowOccupyFarmland:false,
                acceptSpot:(x,y)=>ownsRegionPoint(game,fid,hub.regionId,x,y)});
            assert.ok(spot,'A reachable fixture motor pool requires a legal site in '+hub.regionId);
            yard=add('motor_pool',hub,{planeX:spot[0],planeY:spot[1]});
        }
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
        const fleet=queueTransportVehicleBuild(sim,game,fid,'road',{immediate:true,chargeCost:false,count:3,siteId:yard.id});
        assert.ok(fleet.ok,fleet.error);
        notes[fid]={name:game.factions[fid].name,towns:picked.map(s=>s.regionId),
            donor:hub.regionId,need:needs.regionId,roadPath:Boolean(pair),roadReserve:3,fixtureMotorPoolId:yard.id};
    }
    game.worldSites.structureRevision=(game.worldSites.structureRevision??0)+1;
    economy.bySettlementId={};economy.byFactionId={};economy.lastTickAtMs=null;
    try {
        const payload=buildSavePayload({state:{game:{game}},language:'zh'});
        const slot={id:'slot_1',name:SLOT_NAME,savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),
            payloadVersion:payload.payloadVersion,payload};
        return {slot,notes};
    } finally { disposeBattlefieldSimulation(game.battlefieldSessionId); }
}

async function main(argv,env) {
    const opts=options(argv,env);
    const {out,runMs,wallLimitMs,comparisonMs,traceRoad,traceFarm,traceGranaryLoss,seed,era,intakeOutage}=opts;
    const fromFile=opts.fixtureIn?await readFixture(opts.fixtureIn,opts.config):null;
    const {slot,notes}=fromFile??makeSyntheticStart(opts);
    const {slotJson}=fromFile??{};
    const fixture=fromFile?.fixture??(opts.fixtureOut?await writeFixture(opts.fixtureOut,slot,notes,opts.config):null);
    const meta={seed,era,controls:slot.payload.game.aiControls,factions:notes,resources:civilianResources,
        requestedSimMs:runMs,intakeOutageFixture:intakeOutage,...(fixture?{fixture}:{}),
        ...(traceGranaryLoss?{granaryLossTrace:'worker-checkpoint-v1'}:{})};
    if(opts.fixtureOnly||opts.fixtureOut){console.log(JSON.stringify(meta));return;}

    const base=new URL(env.BASE_URL??'http://127.0.0.1:5288/silicon-hegemony/');
    assert.equal(base.hostname,'127.0.0.1');
    assert.equal(base.pathname,'/silicon-hegemony/');
    if(fixture)ensure(!base.username&&!base.password&&!base.search&&!base.hash,
        'paired candidate URL may not contain credentials, query strings or fragments');

    const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
    const chrome=process.env.CHROME_PATH??folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
        resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
    if(chrome)assert.ok(existsSync(chrome),'Configured Chromium does not exist');
    else process.env.PLAYWRIGHT_BROWSERS_PATH='0';
    const {chromium}=await import('playwright');
    const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
        args:['--enable-gpu','--use-angle=d3d11','--enable-webgl','--ignore-gpu-blocklist']});
    try {
        if(fixture){
            await mkdir(dirname(out),{recursive:true});
            await mkdir(out); // Never replace an earlier run's evidence.
        } else await mkdir(out,{recursive:true});
        const evidence={meta,workers:[],appErrors:[],blockedExternal:[],blockedModelCalls:[],workerErrors:[],milestones:[]};
        const context=await browser.newContext({viewport:VIEWPORT,serviceWorkers:'block',reducedMotion:'reduce'});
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
        await context.addInitScript(({ids,civilRoles,taskNames,civilianResources,traceRoad,traceFarm,traceGranaryLoss,trackedOwnership,verifyFixture})=>{
            const keep=new Set(ids);
            const meters=0.000025;
            const buf=(bytes,T)=>new T(bytes.buffer,bytes.byteOffset,bytes.byteLength/T.BYTES_PER_ELEMENT);
            const filter=(source={})=>Object.fromEntries(civilianResources.filter(k=>Number.isFinite(source?.[k])).map(k=>[k,source[k]]));
            const simView={currentMs:0,lastFrame:-Infinity,rows:{},units:{},excluded:{},decisions:{},workerFatal:null,
                goals:{},receipts:{},convoys:{},stocks:{},tech:{},economicTicks:{},errors:[],roleSamples:{},
                shelterVisits:{},medicalEvents:{},repairs:{},sites:{},granaryTimeline:{},civilianRecovery:{},lastStep:0};
            const farmSites={};
            const focusRegions=Object.keys(trackedOwnership);
            const workSiteKinds=new Set(['city','residential_block','farmland','farmstead','granary']);
            const emptyFarmTrace=()=>Object.fromEntries(focusRegions.map(id=>[id,{sites:{},rowWindows:[],landLedger:[],workforce:[]}]));
            simView.farmTrace=traceFarm?emptyFarmTrace():null;
            if(traceGranaryLoss)simView.granaryLoss={
                version:'worker-checkpoint-v1',goalTimeline:{},districtTimeline:{},decisions:{},commitsWithGoals:0,
            };
            // Delta fields only become evidence when a Worker commit supplies
            // them. Status alone cannot prove an operational site is a legal intake.
            const granaryContext={}, granaryCash={}, previousGranaryGoals={};
            const granaryKinds=new Set(['city','granary','supply_depot','residential_block']);
            const phaseChanged=(rows,row,at)=>{
                if(JSON.stringify(rows.at(-1)?.observed)!==JSON.stringify(row))rows.push({...at,observed:row});
            };
            function recordGranaryLoss(message,values) {
                const log=simView.granaryLoss, goals=message.checkpoint?.state?.maps?.autonomyGoals;
                if(!Array.isArray(goals))return;
                log.commitsWithGoals++;
                const at={step:message.stepCount,simSec:message.timeSec,ledgerMs:simView.currentMs};
                const seen=new Set();
                for(const [id,g] of goals){
                    const regions=g.regionIds??[g.territoryId];
                    if(!keep.has(g.factionId)||g.kind!=='build_structures'||g.siteKind!=='granary'
                        ||!regions.some(region=>focusRegions.includes(region)))continue;
                    seen.add(id);
                    const row={
                        factionId:g.factionId,regions,status:g.status,reason:g.reason,issuer:g.issuer,source:g.source,
                        revision:g.revision,moneyBudget:g.moneyBudget,moneyUsed:g.moneyUsed,cargoBudget:g.cargoBudget,cargoUsed:g.cargoUsed,
                        createdAtSec:g.createdAtSec,updatedAtSec:g.updatedAtSec,deadlineSeconds:g.deadlineSeconds,
                        dueAtSec:g.deadlineSeconds==null?null:g.createdAtSec+g.deadlineSeconds+(g.pausedDurationSec??0),
                        siteIds:g.siteIds??[],pendingCount:g.pendingCount,completedCount:g.completedCount,
                        lastOpenedSite:(g.attempts??[]).filter(a=>a.action==='open_worksite')
                            .map(a=>({id:a.targetId,atSec:a.atSec,result:a.result}))[0]??null,
                    };
                    const rows=log.goalTimeline[id]??=[];
                    previousGranaryGoals[id]=true;
                    phaseChanged(rows,row,at);
                }
                for(const id of Object.keys(previousGranaryGoals))if(!seen.has(id)){
                    phaseChanged(log.goalTimeline[id],null,at); // No longer in this checkpoint; never infer cancellation.
                    delete previousGranaryGoals[id];
                }

                if(values.factions)for(const id of ids){
                    const f=values.factions[id];
                    granaryCash[id]=f?{money:f.money??null,reserved:f.reservedMoney??0}:null;
                }
                for(const region of focusRegions){
                    const row=granaryContext[region]??={};
                    if(values.territories)row.territoryOwner=values.territories[region]?.owner??null;
                    if(values.worldSites?.byId)row.sites=Object.values(values.worldSites.byId)
                        .filter(s=>s.regionId===region&&granaryKinds.has(s.kind))
                        .sort((a,b)=>a.id.localeCompare(b.id)).map(s=>({
                            id:s.id,kind:s.kind,owner:s.ownerFactionId??null,formerOwner:s.formerOwnerFactionId??null,
                            status:s.status,hp:s.hp??null,disabled:Boolean(s.disabled),decommission:Boolean(s.decommission),
                            receiptBatches:s.materialsDelivered??null,requiredBatches:s.materialsRequired??null,
                            laborSeconds:s.constructionLaborSeconds??null,lastLaborSec:s.constructionLastWorkSec??null,
                            plan:s.civilPlan?.goalId??null,
                        }));
                    const sandbox=values.totalWarSandbox;
                    if(sandbox){
                        const id=sandbox.settlements?.byTerritoryId?.[region];
                        const town=sandbox.settlements?.byId?.[id], ledger=sandbox.economy?.bySettlementId?.[id];
                        const ration=ledger?.civilianProvision?.food;
                        row.town=town?{id:town.id,owner:town.factionId??null,food:town.storage?.food??null}:null;
                        row.ledger=ledger?{owner:ledger.factionId??null,updatedAtMs:ledger.updatedAtMs??null,
                            ration:ration?{requested:ration.requested,used:ration.used,unmet:ration.unmet}:null}:null;
                    }
                    const ownCash=granaryCash[row.territoryOwner];
                    const rows=log.districtTimeline[region]??=[];
                    phaseChanged(rows,{...row,...(ownCash!==undefined?{ownerCash:ownCash}:{})},at);
                }
            }

            const lastSample={};
            const homeCounts=(counts,fid,task)=>{
                const owner=counts[fid]??={farmers:0,workers:0,reclaiming:0,cultivating:0,loaded:0};
                if(task.kind==='CIVILIAN')owner.farmers++;
                if(task.kind==='WORKER')owner.workers++;
                if(task.phase==='CIV_RECLAIM_FARM')owner.reclaiming++;
                if(['CIV_LIFT_HARVEST','CIV_FARMING'].includes(task.phase))owner.cultivating++;
                if(task.load)owner.loaded++;
            };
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
                const traceAt=traceFarm&&s.simTimeSec>=(lastSample.frame??0)+5;
                const details=traceAt?Object.fromEntries(focusRegions.map(id=>[id,{home:{},present:{},rows:{},loads:{},workforceObserved:false}])):null;
                if(details){
                    lastSample.frame=s.simTimeSec;
                    for(const [id,plot]of mapBy('cropRows')){
                        const site=farmSites[id],target=site&&details[site.regionId];
                        if(!target)continue;
                        const rows=plot.rows??[];
                        target.rows[id]={owner:plot.fid,ready:rows.filter(r=>(r.readyAt??0)<=s.simTimeSec).length,
                            occupied:rows.filter(r=>r.worker>=0).length,sown:rows.filter(r=>Number.isFinite(r.sownAt)).length};
                    }
                }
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
                    if(details){
                        const knownHome=s.lists.homeSiteId?.[i],home=farmSites[knownHome];
                        if(home&&details[home.regionId])homeCounts(details[home.regionId].home,fid,{kind,phase,load});
                        // Presence is a fixed physical neighbourhood of the starting city,
                        // never an inferred territory owner or an admission check.
                        for(const id of focusRegions){
                            const center=farmSites['site:city:'+id];
                            if(!center)continue;
                            const sample=details[id]; sample.workforceObserved=true;
                            if(Math.hypot(x[i]-center.x,y[i]-center.y)<.026)homeCounts(sample.present,fid,{kind,phase,load});
                            if(load?.regionId===id||load?.intakeRegion===id){
                                sample.loads[id+'/'+uids[i]]={target:farmSites[target]?.regionId??null,grain:load.resource==='grain'?load.amount:0,
                                    sourceRegion:load.regionId??null,intakeRegion:load.intakeRegion??null};
                            }
                        }
                    }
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
                if(details)for(const [region,row]of Object.entries(details)){
                    const log=simView.farmTrace[region];
                    log.rowWindows.push({at:s.simTimeSec,...row});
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
                                hasBay:Boolean(handling?.points),hasFootPath:Boolean(handling?.walk?.length),
                                civicApronReady:handling?.civicApronReady??null,civicApronBlocked:handling?.civicApronBlocked??null});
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
                if(verifyFixture){
                    const post=worker.postMessage;
                    worker.postMessage=function(message,...args){
                        if(message?.type==='init'&&message.game?.pixelSandboxEnabled&&message.checkpoint){
                            const saved=message.checkpoint;
                            simView.fixtureInit={turnSeed:message.game.turnSeed,battlefieldSeed:saved.seed,
                                rngCursor:saved.state?._rngCursor,stepCount:saved.state?.stepCount,simTimeSec:saved.state?.simTimeSec,
                                gameTimeMs:message.game.simulationTimeMs};
                        }
                        return Reflect.apply(post,this,[message,...args]);
                    };
                }
                worker.addEventListener('message',({data:d})=>{
                    try {
                        if(!d)return;
                        if(d.type==='failed'||d.type==='bootFailed'){simView.workerFatal={message:d.error,simMs:simView.currentMs};return;}
                        if(!d.sessionId)return;
                        if(d.type==='frame'){frame(d.frame);return;}
                        if(d.type!=='commit')return;
                        if(verifyFixture&&d.ready&&d.checkpoint){
                            simView.fixtureWorker={battlefieldSeed:d.checkpoint.seed,rngCursor:d.checkpoint.state?._rngCursor,
                                stepCount:d.stepCount,simTimeSec:d.timeSec,paused:d.paused};
                        }
                        const v=d.values??{};
                        simView.lastStep=d.stepCount;
                        simView.currentMs=v.simulationTimeMs??simView.currentMs;
                        if(traceGranaryLoss)recordGranaryLoss(d,v);
                        if(v.aiDecisionRecords)for(const row of Object.values(v.aiDecisionRecords)){
                            if(!keep.has(row.factionId))continue;
                            if(traceGranaryLoss&&row.source==='local_rule'){
                                const granary=simView.granaryLoss;
                                const admitted=(row.accepted??[]).filter(a=>Object.hasOwn(granary.goalTimeline,a.goalId))
                                    .map(a=>({goalId:a.goalId,revision:a.revision}));
                                const review=row.civicReview;
                                granary.decisions[row.id]={factionId:row.factionId,atMs:row.createdAtMs,admitted,
                                    civicReview:review?.siteKind==='granary'?{status:review.status,goalId:review.goalId??null,
                                        reasonCode:review.reasonCode,blockedReasonCode:review.blockedReasonCode??null}:null};
                            }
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
                        if(v.territories)for(const [id,timeline] of Object.entries(simView.civicOwnershipTimeline??{})){
                            if(!Object.hasOwn(v.territories,id))continue;
                            const owner=v.territories[id]?.owner??null;
                            if(timeline.at(-1)?.owner!==owner)timeline.push({at:simView.currentMs,owner});
                        }
                        if(traceFarm&&v.worldSites?.byId){
                            const all=v.worldSites.byId;
                            for(const id of Object.keys(farmSites))if(!all[id])delete farmSites[id];
                            for(const site of Object.values(all)){
                                if(!focusRegions.includes(site.regionId)||!workSiteKinds.has(site.kind))continue;
                                farmSites[site.id]={regionId:site.regionId,owner:site.ownerFactionId??null,kind:site.kind,x:site.planeX,y:site.planeY};
                            }
                            for(const region of focusRegions){
                                const log=simView.farmTrace[region].sites, current=Object.values(all).filter(s=>s.regionId===region&&workSiteKinds.has(s.kind));
                                for(const s of current){
                                    const states=log[s.id]??=[];
                                    const row={at:simView.currentMs,kind:s.kind,owner:s.ownerFactionId??null,status:s.status,
                                        active:!s.decommission};
                                    const prev=states.at(-1);
                                    if(!prev||['status','owner','active'].some(key=>prev[key]!==row[key]))states.push(row);
                                }
                                for(const [id,states]of Object.entries(log))if(!all[id]&&states.at(-1)?.status!=='absent')
                                    states.push({...states.at(-1),at:simView.currentMs,status:'absent'});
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
                        if(traceFarm)for(const id of focusRegions){
                            const log=simView.farmTrace[id].landLedger;
                            const t=v.territories?.[id];
                            const explicit=Boolean(v.territories&&Object.hasOwn(v.territories,id));
                            const settleId=w?.settlements?.byTerritoryId?.[id];
                            const town=settleId?w.settlements.byId?.[settleId]:null;
                            const account=w?.economy?.bySettlementId?.[settleId??'settlement:'+id];
                            if(!explicit&&!w)continue;
                            const last=log.at(-1);
                            const row={at:simView.currentMs,
                                territorialOwner:explicit?t?.owner??null:last?.territorialOwner??null,
                                territoryPresent:explicit?Boolean(t):last?.territoryPresent??null,
                                ownerKeySeen:explicit?Object.hasOwn(t??{},'owner'):last?.ownerKeySeen??null,
                                settlementId:w?settleId??null:last?.settlementId??null,
                                settlementOwner:w?town?.factionId??null:last?.settlementOwner??null,
                                settlementPresent:w?Boolean(town):last?.settlementPresent??null,
                                accountPresent:w?Boolean(account):last?.accountPresent??null,
                                accountOwner:w?account?.factionId??null:last?.accountOwner??null};
                            if(!last||Object.keys(row).some(k=>k!=='at'&&row[k]!==last[k]))log.push(row);
                        }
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
            simView.civicOwnershipTimeline=Object.fromEntries(Object.entries(trackedOwnership).map(([id,owner])=>[id,[{at:0,owner}]]));
            window.__multiAiCivicProbe=simView;
        },{ids,civilRoles,taskNames,civilianResources,traceRoad,traceFarm,traceGranaryLoss,verifyFixture:Boolean(fixture),trackedOwnership:Object.fromEntries(
            trackedRegions.map(id=>[id,slot.payload.game.territories?.[id]?.owner??null]))});
        const page=await context.newPage();
        page.on('worker',w=>evidence.workers.push(new URL(w.url()).pathname));
        page.on('pageerror',e=>evidence.appErrors.push(String(e)));
        const consoleErrors=[];
        page.on('console',msg=>{if(msg.text().startsWith('[LocalSimulation]'))console.warn(msg.text());if((msg.type()==='error'||msg.text().startsWith('[LocalSimulation]'))&&consoleErrors.length<12)consoleErrors.push(msg.text());});
        try {
            await page.goto(new URL('/offline-soak-init',base).href);
            const verifiedSlot=await page.evaluate(seedCivicSoakIndexedDb,fixture
                ? {slotJson,slotSha256:fixture.slotSha256} : {slot});
            if(fixture)assert.deepEqual(verifiedSlot,{verified:true,slotSha256:fixture.slotSha256});
            await page.goto(base.href,{waitUntil:'domcontentloaded'});
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
            await page.getByTestId('paused-banner').waitFor();
            await page.waitForFunction(()=>window.__multiAiCivicProbe?.workerFatal||window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready===true,null,{timeout:70000});
            const bootFailure=await page.evaluate(()=>window.__multiAiCivicProbe?.workerFatal??null);
            assert.equal(bootFailure,null,bootFailure?.message);
            const start=await page.evaluate(()=>({ms:JSON.parse(window.render_game_to_text()).simulationTimeMs,steps:window.__multiAiCivicProbe.lastStep}));
            evidence.started=start;
            if(fixture){
                const {opening}=fixture;
                const boot=await page.evaluate(()=>{
                    const probe=window.__multiAiCivicProbe;
                    return {init:probe.fixtureInit,worker:probe.fixtureWorker};
                });
                assert.deepEqual(boot.init,opening,'The load screen must pass the exact starting seeds and cursor to the Worker');
                assert.deepEqual(boot.worker,{battlefieldSeed:opening.battlefieldSeed,rngCursor:opening.rngCursor,
                    stepCount:opening.stepCount,simTimeSec:opening.simTimeSec,paused:true},
                'Worker must hydrate the original RNG state while paused');
                assert.deepEqual(start,{ms:opening.gameTimeMs,steps:opening.stepCount});
                evidence.fixtureReadback={...verifiedSlot,worker:boot.worker,turnSeed:boot.init.turnSeed};
            }
            assert.ok(evidence.workers.some(p=>p.includes('/_next/static/')));
            const wall=Date.now();
            await page.getByRole('button',{name:REPLAY_SPEED+'x',exact:true}).click();
            await page.waitForFunction(speed=>JSON.parse(window.render_game_to_text()).simulationSpeed===speed,REPLAY_SPEED,{timeout:20000});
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
                        meta,evidenceType:fixture?'paired-fixture-prefix':'matched-baseline-prefix',...comparison,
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
            evidence.consoleErrors=consoleErrors;
            evidence.workerPresentation=await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation??null).catch(()=>null);
            await page.screenshot({path:resolve(out,'failed.png')}).catch(()=>{});
            evidence.probe=await page.evaluate(()=>window.__multiAiCivicProbe).catch(()=>null);
            await writeFile(resolve(out,'multi-ai-failure.json'),JSON.stringify(evidence));
            throw error;
        }
    } finally {
        await browser.close();
    }
}

// Generate once: --fixture-out <new.json>. Preflight without Chromium:
// --fixture-in <same.json> --fixture-only. A real run omits --fixture-only.
// CIVIC_SOAK_TRACE_GRANARY_LOSS=1 records read-only Worker checkpoints for a paired fixture.
if(process.argv[1]&&existsSync(process.argv[1])&&fileURLToPath(import.meta.url)===realpathSync(process.argv[1]))
    await main(process.argv.slice(2),process.env);
