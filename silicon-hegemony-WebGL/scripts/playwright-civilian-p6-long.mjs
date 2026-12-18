// Local-only production playback: no hooks advance time or submit AI decisions.
import assert from 'node:assert/strict';
import { BATTLEFIELD_ROLES as ROLE } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import {existsSync,readdirSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {RealtimeSimulationEngine} from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import {buildProceduralCampaignGameState} from '../../silicon-hegemony-core/src/game/campaignMap/campaignGameInitializer.js';
import {getBattlefieldSimulation} from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import {findContinuousLandPath} from '../../silicon-hegemony-core/src/game/battlefield/continuousPathfinding.js';
import {queueTransportVehicleBuild} from '../../silicon-hegemony-core/src/game/battlefield/transportFleet.js';
import {dispatchSettlementSupplyOrder} from '../../silicon-hegemony-core/src/game/battlefield/logistics/settlementSupplyOrders.js';
import {buildSavePayload,buildSaveSummary} from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const base=new URL(process.env.BASE_URL??'http://127.0.0.1:4312/silicon-hegemony');
assert.equal(base.hostname,'127.0.0.1');
const out=resolve(process.argv[2]??'.codex/p6-live'), fid='faction_1';
const runMs=Number(process.env.P6_TEST_MS??600_000);
const powerScenario=process.env.P6_POWER_SCENARIO==='1';
const engine=new RealtimeSimulationEngine();
const state=engine.initializeState(buildProceduralCampaignGameState([{name:'Orchard',isHuman:false},{name:'Haven',isHuman:true}],{
    pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
}));
const sim=getBattlefieldSimulation(state.battlefieldSessionId);
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:true,llmStrategyEnabled:false};
state.factions[fid].money=2800;
const owned=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===fid);
const reachable=(a,b)=>a!==b&&findContinuousLandPath(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,{maxExpansions:5000}).ok;
let trip;
for(const a of owned)for(const b of owned)for(const c of owned)if(!trip&&a!==c&&reachable(a,b)&&reachable(b,c))trip=[a,b,c];
assert.ok(trip);
const [origin,first,second]=trip;
const town=s=>state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[s.regionId]];
for(const site of owned){
    const s=town(site);
    Object.assign(s.storage,{food:240,grain:130,medicine:30,fuel:0,power:55,compute:0,chips:0,
        industrial_materials:90,wood:60,masonry:60,metal:60,coal:0});
}
town(origin).storage.fuel=30;
town(first).storage.food=22;
town(second).storage.food=0;
town(second).storage.grain=0;
town(second).storage.power=0;
town(second).storage.coal=1.7;
town(second).industry={...town(second).industry,data:6,chip:1,power:0};
state.worldSites.byId['fixture-unpowered-center']={...second,id:'fixture-unpowered-center',kind:'server_node',eraTier:4,level:3,hp:100,name:'Orchard Data'};
state.worldSites.byId['fixture-housing-ruin']={...first,id:'fixture-housing-ruin',kind:'residential_block',status:'ruined',hp:0,planeX:first.planeX+.003};
const unserved=owned.find(s=>s.regionId==='sector_016');
const supplied=owned.find(s=>s.regionId==='sector_009');
const generating=owned.find(s=>s.regionId==='sector_010');
if(powerScenario){
    assert.ok(unserved&&supplied&&generating);
    // A resumed district sits in ordinary scheduler cooldown until after its
    // first real economy tick. No ready flag, test decisions or forced ticks.
    Object.assign(state.aiStates[fid],{status:'cooldown',cooldownUntilMs:12500});
    state.factions[fid].technology.completed=['smart_grid'];
    state.factions[fid].industryResearchIds=['mod_distributed_dispatch','mod_industrial_inventory'];
    for(const node of owned)Object.assign(town(node).storage,{food:200,grain:75,medicine:35,power:140,fuel:12});
    const networkDonor=town(generating), local=town(unserved), served=town(supplied);
    Object.assign(networkDonor.storage,{power:180,coal:90,industrial_materials:90});
    Object.assign(local.storage,{power:0,coal:80,fuel:6,industrial_materials:100,wood:95,masonry:95,metal:95,chips:60,compute:0});
    town(first).storage.food=64;
    town(second).storage.food=35;
    local.industry={civilian:6,power:0,logistics:18,data:24,chip:0,military:0};
    Object.assign(served.storage,{power:0,coal:0,fuel:0,industrial_materials:0,logs:0,chips:20});
    served.industry={civilian:1,power:0,logistics:0,data:1,chip:0,military:0};
    supplied.level=2;
    const facility=(site,id,kind,level,shift)=>({...site,id,kind,level,eraTier:4,status:'operational',hp:180,maxHp:180,
        isCapital:false,planeX:site.planeX+shift,planeY:site.planeY-.003});
    state.worldSites.byId['fixture-unpowered-center']=facility(supplied,'fixture-unpowered-center','server_node',1,.006);
    state.worldSites.byId['fixture-isolated-center']=facility(unserved,'fixture-isolated-center','server_node',6,.007);
    state.worldSites.byId['fixture-local-coal']=facility(unserved,'fixture-local-coal','coal_mine',5,-.010);
    state.worldSites.byId['fixture-grid-generator']=facility(generating,'fixture-grid-generator','power_plant',4,.009);
    state.worldSites.byId['fixture-grid-coal']=facility(generating,'fixture-grid-coal','coal_mine',5,-.009);
    let crew=0;
    for (let i=0;i<12;i++){
        const angle=i*(Math.PI*2/12);
        const unit=sim.spawnUnit({factionId:fid,role:ROLE.WORKER,x:unserved.planeX+Math.cos(angle)*.004,
            y:unserved.planeY+Math.sin(angle)*.004,campaignMap:state.campaignMap,ignoreFactionLimit:true});
        if(unit>=0)crew++;
    }
    assert.ok(crew>=6,'Use actual local construction labour, not prefilled progress');
    // Branch intentionally retains the two real shipments; above-zero food
    // keeps their useful arrival from masking whether the AI selects power.
    worldEconomy(state).bySettlementId={}; worldEconomy(state).byFactionId={};
    worldEconomy(state).lastTickAtMs=null;
}
state.worldSites.structureRevision=(state.worldSites.structureRevision??0)+1;
function worldEconomy(s){return s.totalWarSandbox.economy;}
const made=queueTransportVehicleBuild(sim,state,fid,'road',{immediate:true,chargeCost:false,count:2});
assert.ok(made.ok,made.error);
const road=dispatchSettlementSupplyOrder(sim,state,fid,{originTerritory:origin.regionId,targetTerritory:first.regionId,
    resource:'food',amount:9,transportMode:'road',keepReserve:true,civicFollowUp:{territoryId:second.regionId,amount:6}});
assert.ok(road.ok,road.error);
assert.equal(road.convoy.shipment.circuitNext?.targetTerritory,second.regionId);
if(!powerScenario)assert.equal(town(second).storage.food,0);
const convoyId=road.convoy.id;
const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
const slot={id:'slot_1',name:'P6 本地民生 10 分钟',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
if (process.argv.includes('--fixture-only')) {
    console.log(JSON.stringify({regions:trip.map(s=>s.regionId),convoyId,secondFood:town(second).storage.food,
        aiState:state.aiStates?.[fid]?.status,startMs:state.simulationTimeMs,savedStep:payload.battlefield.state.stepCount}));
    process.exit(0);
}
const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH??folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome)process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:process.env.P6_REAL_GPU==='1'?['--enable-gpu','--use-angle=d3d11']:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
await mkdir(out,{recursive:true});
const evidence={requestedSimMs:runMs,controls:state.aiControls,workers:[],samples:[],records:[],errors:[],
    setup:{seed:'LEGACY-ROTATION-AUDIT',faction:fid,regions:trip.map(s=>s.regionId),convoyId,initialSecondStock:town(second).storage.food,
        powerScenario,isolated:powerScenario?unserved.regionId:null,gridTarget:powerScenario?supplied.regionId:null,gridDonor:powerScenario?generating.regionId:null},blockedModel:[],blockedStartupCredentialProbes:[],blockedExternalOrigins:[]};
const metric=()=>page.evaluate(fid=>{
    const x=JSON.parse(window.render_game_to_text());
    const w=window.__siliconHegemonyMapSandboxTools.read();
    const sim=[...window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__.values()].find(s=>s.isLocalWorkerReplica);
    return {ms:x.simulationTimeMs,speed:x.simulationSpeed,source:w.actionClock.source,steps:w.actionClock.steps,
        powerShortageSettlements:x.economySummary?.shortageCountsByResource?.power??0,
        ai:x.aiStates?.[fid]?.status,records:x.latestAiDecisionRecords.filter(r=>r.factionId===fid),
        tech:x.technologySummary.factions.find(f=>f.factionId===fid),
        goals:[...(sim?.autonomyGoals?.values()??[])].filter(g=>g.factionId===fid).map(g=>({id:g.id,kind:g.kind,
            siteKind:g.siteKind,resourceType:g.resourceType,status:g.status,territoryId:g.territoryId,createdAtSec:g.createdAtSec})),
        receipts:(sim?.settlementShipmentHistory?.[fid]??[]).filter(x=>x.mode==='road').map(x=>({id:x.convoyId,leg:x.circuitLeg,target:x.targetTerritory,food:x.deliveredCargo?.food}))};
},fid);
const context=await browser.newContext({viewport:{width:1200,height:740},serviceWorkers:'block',reducedMotion:'reduce'});
await context.routeWebSocket('**/*', socket=>{
    const url=new URL(socket.url());
    if(/openai|anthropic|llm/i.test(url.href))evidence.blockedModel.push(url.origin+url.pathname);
    socket.close();
});
const page=await context.newPage();
let phase='seeding';
try {
    await context.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(/(?:api\/llm|openai\.com|anthropic\.com|generativelanguage|\/chat\/completions)/i.test(url.href)){
            let operation=null;
            try { operation=route.request().postDataJSON()?.operation??null; } catch {}
            // Opening the public start screen can ask to populate model options
            // before a save's controls are loaded. That request is still blocked.
            const method=route.request().method();
            const record={url:url.origin+url.pathname,method,operation,phase};
            if(url.origin===base.origin && method==='GET' && url.pathname.endsWith('/api/llm/openai')
                && phase!=='live' && phase!=='paused-after-run')evidence.blockedStartupCredentialProbes.push(record);
            else evidence.blockedModel.push(record);
            return route.abort('blockedbyclient');
        }
        if(url.origin!==base.origin){
            if(!evidence.blockedExternalOrigins.includes(url.origin))evidence.blockedExternalOrigins.push(url.origin);
            return route.abort('blockedbyclient');
        }
        if(url.pathname==='/p6-fresh-seed')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
        if(url.pathname.includes('/api/'))return route.abort('blockedbyclient');
        return route.continue();
    });
    page.on('worker',w=>evidence.workers.push(new URL(w.url()).pathname));
    page.on('pageerror',e=>evidence.errors.push(String(e)));
    evidence.workerWarnings=[];
    page.on('console',msg=>{if(/LocalSimulation|worker.*(?:error|failed)/i.test(msg.text()))evidence.workerWarnings.push(msg.text());});
    await page.goto(new URL('/p6-fresh-seed',base).href);
    await page.evaluate(async slot=>{
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
        const db=await new Promise((ok,err)=>{const q=indexedDB.open('silicon-hegemony-saves',1);
            q.onupgradeneeded=()=>q.result.createObjectStore('slots',{keyPath:'id'});q.onsuccess=()=>ok(q.result);q.onerror=err;});
        await new Promise((ok,err)=>{const t=db.transaction('slots','readwrite');t.objectStore('slots').put(slot);t.oncomplete=ok;t.onerror=err;});
        db.close();
    },slot);
    phase='public-menu';
    await page.goto(base.href,{waitUntil:'domcontentloaded'});
    await page.getByTestId('load-operation-btn').click({timeout:45000});
    phase='loading-civilian-save';
    await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
    await page.getByTestId('paused-banner').waitFor();
    try {
        await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read?.()?.localSimulation?.ready===true,null,{timeout:70000});
    } catch(error) {
        evidence.failedWorkerReady=await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools?.read?.()?.localSimulation??null);
        throw error;
    }
    const start=await metric();
    assert.equal(start.source,'worker');
    assert.ok(evidence.workers.some(p=>p.includes('/_next/static/')));
    const wall=Date.now(); const decisions=new Map();
    evidence.started={ms:start.ms,steps:start.steps,wall,worker:start.source};
    phase='live';
    await page.getByRole('button',{name:'4x',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(window.render_game_to_text()).simulationSpeed===4,null,{timeout:20000});
    while(Date.now()-wall<Number(process.env.P6_WALL_MS??420_000)){
        const now=await metric();
        for(const row of now.records)decisions.set(row.id,row);
        evidence.records=[...decisions.values()];
        evidence.samples.push({...now,records:undefined,wallMs:Date.now()-wall});
        if(evidence.samples.length===1||evidence.samples.length%10===0||now.ms-start.ms>=runMs){
            console.log(JSON.stringify({watch:{sim:now.ms-start.ms,wall:Date.now()-wall,speed:now.speed,
                steps:now.steps,records:decisions.size,research:now.tech?.researching?.technologyId,
                goals:now.goals,receipts:now.receipts}}));
            await writeFile(resolve(out,'browser-progress.json'),JSON.stringify(evidence,null,2));
        }
        if(now.ms-start.ms>=runMs){
            evidence.finished={deltaMs:now.ms-start.ms,wallMs:Date.now()-wall,speed:now.speed,steps:now.steps-start.steps};
            break;
        }
        await new Promise(ok=>setTimeout(ok,1450));
    }
    await page.locator('button[value="pause"]').click();
    phase='paused-after-run';
    await page.getByTestId('paused-banner').waitFor({timeout:8000});
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-drawer').getByRole('button',{name:/保存游戏|保存存档|Save Game/i}).first().click();
    await page.getByTestId('save-slot-slot_2').getByRole('button',{name:/保存|Save/i,exact:true}).click();
    const finalSave=await page.waitForFunction(async ({fid,districts})=>{
        return new Promise(resolve=>{const r=indexedDB.open('silicon-hegemony-saves',1);r.onerror=()=>resolve(false);
            r.onsuccess=()=>{const q=r.result.transaction('slots','readonly').objectStore('slots').get('slot_2');
                q.onerror=()=>resolve(false);q.onsuccess=()=>{
                    const item=q.result?.payload;
                    r.result.close();
                    if(!item?.battlefield?.state)return resolve(false);
                    const g=item.game,b=item.battlefield.state,goals=b.maps?.autonomyGoals??b.autonomyGoals;
                    resolve({time:g.simulationTimeMs,controls:g.aiControls,faction:g.factions?.[fid]?.isHuman,
                        aiRecords:Object.values(g.aiDecisionRecords??{}).filter(r=>r.factionId===fid).map(r=>({
                            id:r.id,createdAtMs:r.createdAtMs,reason:r.reasoningSummary,source:r.sourceSystem,
                            research:r.researchSelection,accepted:(r.accepted??[]).map(x=>({kind:x.kind,type:x.type,goalId:x.goalId})),
                            commandIntents:(r.commandIntents??[]).map(x=>({type:x.type,reason:x.reason,status:x.status,kind:x.kind}))})),
                        battlefieldKeys:Object.keys(b),receipts:b.settlementShipmentHistory?.[fid]??null,
                        goals:(Array.isArray(goals) ? goals.map(x=>Array.isArray(x)?x[1]:x) : Object.values(goals??{}))
                            .filter(x=>x?.factionId===fid).map(x=>({id:x.id,kind:x.kind,siteKind:x.siteKind,territoryId:x.territoryId,
                                status:x.status,source:x.source,issuer:x.issuer,createdAtSec:x.createdAtSec,siteIds:x.siteIds})),
                        economy:districts.map(territoryId=>{
                            const world=g.totalWarSandbox;
                            const id=world?.settlements?.byTerritoryId?.[territoryId];
                            const town=world?.settlements?.byId?.[id];
                            const row=world?.economy?.bySettlementId?.[id];
                            return {territoryId,food:town?.storage?.food??null,stockPower:town?.storage?.power??null,
                                productionPower:row?.production?.power??null,demandPower:row?.demand?.power??null,
                                shortagePower:row?.shortages?.power??null,gridPower:row?.civilianGrid??null,
                                newPlants:Object.values(g.worldSites?.byId??{}).filter(s=>s.regionId===territoryId&&s.kind==='power_plant')
                                    .map(s=>({id:s.id,ownerFactionId:s.ownerFactionId,status:s.status,progress:s.buildProgress??null,materials:s.materialsDelivered??null,materialsRequired:s.materialsRequired??null,
                                        power:row?.productionLines?.factoryAssignments?.[s.id]?.output??0}))};
                        }),
                        technology:g.factions?.[fid]?.technology});
                };};});
    },{fid,districts:[...new Set([...trip.map(z=>z.regionId),...(powerScenario?[unserved.regionId,supplied.regionId,generating.regionId]:[])])]},{timeout:35000});
    evidence.acceptedSnapshot=await finalSave.jsonValue();
    console.log(JSON.stringify({finished:evidence.finished,worker:evidence.workers,llmRequests:evidence.blockedModel.length,
        records:evidence.records.length,save:{time:evidence.acceptedSnapshot.time,research:evidence.acceptedSnapshot.technology?.completed,
            goals:evidence.acceptedSnapshot.goals,receiptCount:evidence.acceptedSnapshot.receipts?.length}}));
    assert.ok(evidence.finished?.deltaMs>=runMs,'Wall deadline before required Worker progression');
    assert.equal(evidence.finished.speed,4);
    assert.ok(evidence.samples.every(x=>x.source==='worker'));
    assert.deepEqual(evidence.blockedModel,[]);
    assert.deepEqual(evidence.errors,[]);
    const actual=evidence.acceptedSnapshot;
    assert.equal(actual.faction,false);
    assert.equal(actual.controls.llmStrategyEnabled,false);
    assert.ok(evidence.records.some(r=>r.reasoningSummary),'Public diagnostics did not expose a decision reason');
    assert.ok(actual.aiRecords.length>=2,'No recurring natural AI evaluations');
    assert.ok(actual.aiRecords.some(r=>r.research)&&
        (actual.technology?.completed?.length||actual.technology?.researching),'No actually accepted civilian research');
    const recorded=actual.aiRecords.flatMap(r=>r.commandIntents);
    assert.ok(!recorded.some(i=>i.status==='rejected'&&/目标区域已有城市/.test(i.reason??'')),
        'A local founding recommendation was rejected because that city already existed');
    const physical=(actual.receipts??[]).filter(row=>row.convoyId===convoyId&&row.status==='delivered')
        .map(row=>[row.circuitLeg,row.deliveredCargo?.food]).sort((a,b)=>a[0]-b[0]);
    assert.deepEqual(physical,[[0,9],[1,6]],'The real convoy did not produce both independent receipts');
    if(powerScenario){
        const plants=actual.goals.filter(g=>g.kind==='build_structures'&&g.siteKind==='power_plant');
        assert.equal(plants.length,1,'One isolated shortage should justify precisely one actual plant');
        assert.equal(plants[0].territoryId,unserved.regionId);
        assert.equal(plants[0].source,'agent');
        assert.equal(plants[0].status,'completed');
        assert.ok(plants[0].siteIds?.length, 'The existing construction authority never opened a physical plant');
        const first=actual.aiRecords.find(r=>r.research||r.commandIntents.some(i=>i.status==='accepted'&&i.type==='AUTONOMY_GOAL'));
        assert.ok(first?.commandIntents.some(i=>i.status==='accepted'&&/电网无法补足/.test(i.reason??'')),
            'The measured isolated power shortage did not lead lower priority civilian research/builds');
        const isolated=actual.economy.find(r=>r.territoryId===unserved.regionId);
        const adjacent=actual.economy.find(r=>r.territoryId===supplied.regionId);
        assert.ok(isolated.newPlants.some(s=>s.ownerFactionId===fid&&s.status==='operational'&&s.power>0),
            'The completed plant did not actually produce electricity');
        assert.ok(adjacent.gridPower?.imported>0,'The second load was not actually served by a physical link');
        assert.equal(adjacent.shortagePower,null);
        assert.equal(adjacent.newPlants.length,0,'Adequate imports should not create a duplicate plant');
    }else{
        assert.ok(actual.goals.some(g=>g.kind==='build_structures'&&g.source==='agent'&&g.siteIds?.length&&g.status==='completed'
            && ['residential_block','hospital','power_plant','farmstead','granary','material_warehouse'].includes(g.siteKind)),
            'No actually accepted civilian construction');
        const goalReceipts=(actual.receipts??[]).filter(row=>row.goalId&&row.dispatchReason==='settlement_goal'
            && row.status==='delivered'&&(row.deliveredCargo?.food??0)>0);
        assert.ok(goalReceipts.some(row=>actual.goals.some(g=>g.id===row.goalId&&g.kind==='restore_settlement'
            &&g.source==='agent')), 'No real ration shipment resulting from natural AI admission was delivered');
        assert.equal(recorded.filter(i=>i.reason==='recovery_rebuild_housing'&&i.status==='accepted').length,1,
            'One historical ruined home should not order two replacements');
    }
    assert.ok(actual.aiRecords.every(r=>r.commandIntents.filter(i=>i.type==='AUTONOMY_GOAL'&&i.status==='accepted').length+(r.research?1:0)<=1),
        'More than one actual civilian commitment in a reevaluation');
} catch(error){
    evidence.error=String(error);throw error;
} finally {
    await writeFile(resolve(out,'browser-result.json'),JSON.stringify(evidence,null,2));
    await browser.close();
}
