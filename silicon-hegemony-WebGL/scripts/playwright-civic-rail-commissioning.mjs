import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';
import { ensureBattlefieldSimulation } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { findNonOverlappingSiteSpot } from '../../silicon-hegemony-core/src/game/sovereignty/worldSites.js';
import { ownsRegionPoint } from '../../silicon-hegemony-core/src/game/battlefield/autonomy/strategicWorksites.js';

const F='faction_1', RAIL='ind_high_pressure_rail', MATERIAL='civic_materials_standards';
const KINDS=['masonry_kiln','quarry','smelter','machine_works','rail_works'];
const target=new URL(process.env.BASE_URL??'http://127.0.0.1:5394/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(target.hostname));
const out=resolve(process.argv[2]??'.codex/civic-rail-completion/strategic');
await mkdir(out,{recursive:true});
const prepared=process.env.CIVIC_CHAIN_PREPARED==='1';
const stageOnly=process.env.CIVIC_CHAIN_ACTION_ONLY==='1';
const wallLimit=Number(process.env.CIVIC_CHAIN_WALL_MS??500000);
const withReload=process.env.CIVIC_CHAIN_SKIP_RELOAD!=='1';
const restorePath=process.env.CIVIC_CHAIN_RESTORE_ONLY;
const restored=restorePath?JSON.parse(await readFile(restorePath,'utf8')):null;
const state=new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{name:'河畔工程局',isHuman:true,aiExecutionMode:'local_rules',llmEnabled:false},
        {name:'北城',isHuman:false,aiExecutionMode:'local_rules',llmEnabled:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:'industrial',frontierFounding:true,pixelSandbox:true,
    }));
const sim=ensureBattlefieldSimulation(state);
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
const city=Object.values(state.worldSites.byId).find(s=>s.kind==='city'&&s.ownerFactionId===F);
const regionId=city.regionId, regionName=state.territories[regionId].name;
const fact=state.factions[F];
fact.money=12000;
fact.industryResearchIds=['prim_bronze_hearth','ind_workshop_gauges'];
const stock=state.totalWarSandbox.settlements.byId['settlement:'+regionId].storage;
Object.assign(stock,{food:330,grain:220,medicine:48,stone:290,coal:230,ore:230,wood:330,
    masonry:280,metal:270,industrial_materials:290,machine_parts:90,power:160,fuel:100});
function place(kind) {
    const pt=findNonOverlappingSiteSpot(state,{kind,factionId:F,desiredX:city.planeX,desiredY:city.planeY,
        acceptSpot:(x,y)=>ownsRegionPoint(state,F,regionId,x,y),existingSites:Object.values(state.worldSites.byId),
        allowOccupyFarmland:false,maxRingWorld:18});
    assert.ok(pt,'Could not place fixture '+kind);
    const id='industrial-start:'+kind;
    state.worldSites.byId[id]={id,kind,planeX:pt[0],planeY:pt[1],ownerFactionId:F,regionId,level:1,
        eraTier:2,status:'operational',hp:230,maxHp:230,buildProgress:1};
    return pt;
}
const warehouse=place('material_warehouse');
place('power_plant');
place('granary');
if(prepared)for(const kind of KINDS.slice(0,2))place(kind);
const initialSites=Object.keys(state.worldSites.byId);
state.worldSites.structureRevision++;
state.worldSites.revision++;
for(let i=0;i<12;i++){
    const angle=i*2.4;
    const x=warehouse[0]+.0029*Math.cos(angle), y=warehouse[1]+.0029*Math.sin(angle);
    sim.spawnUnit({factionId:F,role:BATTLEFIELD_ROLES.WORKER,x,y,campaignMap:state.campaignMap,ignoreFactionLimit:true});
}
const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
const slot={id:'slot_1',name:'民用铁路工业建设',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),
    payloadVersion:payload.payloadVersion,payload};

const chrome=process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe';
assert.ok(existsSync(chrome));
const browser=await chromium.launch({headless:true,executablePath:chrome,args:['--enable-gpu','--use-angle=d3d11','--enable-webgl','--ignore-gpu-blocklist']});
const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
const evidence={start:{prepared,regionId,regionName,startingEra:fact.era.index,initialRailLicense:fact.industryResearchIds.includes(RAIL),
    initialBuildings:initialSites.filter(id=>id.startsWith('industrial-start:')),
    setupFunds:fact.money,setupStock:stock,seed:state.campaignMap.seed},milestones:[],shots:[],workerURLs:[],pageErrors:[],blockedExternal:[],blockedModel:[],savedReload:null,verified:false};
async function report(){await writeFile(resolve(out,'rail-chain-evidence.json'),JSON.stringify(evidence,null,2));}
const page=await context.newPage();
page.on('pageerror',err=>evidence.pageErrors.push(String(err)));
page.on('console',msg=>{if(msg.type()==='error' && !msg.text().startsWith('Failed to load resource:'))
    evidence.pageErrors.push(msg.text());});
page.on('worker', worker=>{
    // Persist just the local asset name. No DevTools or Worker mutation.
    const u=new URL(worker.url());
    if(u.origin===target.origin && !evidence.workerURLs.includes(u.pathname))evidence.workerURLs.push(u.pathname);
});
try {
    await context.routeWebSocket('**/*',socket=>socket.close());
    await context.route('**/*',route=>{
        const u=new URL(route.request().url());
        if(u.origin!==target.origin){if(!evidence.blockedExternal.includes(u.origin))evidence.blockedExternal.push(u.origin);return route.abort('blockedbyclient');}
        if(u.pathname==='/rail-scenario-seed')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
        if(u.pathname.includes('/api/llm/')){
            const method=route.request().method();
            if(method==='GET')return route.fulfill({json:{data:[]}});
            evidence.blockedModel.push({method,path:u.pathname});return route.abort('blockedbyclient');
        }
        if(u.pathname.endsWith('/api/mp/status'))return route.fulfill({json:{ok:false}});
        return route.continue();
    });
    await context.addInitScript(()=>{window.__siliconHegemonySuspendAiSchedulerForTest=true;});
    await page.goto(new URL('/rail-scenario-seed',target).href);
    await page.evaluate(async item=>{
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
        const open=indexedDB.open('silicon-hegemony-saves',1);
        open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
        const db=await new Promise((ok,fail)=>{open.onsuccess=()=>ok(open.result);open.onerror=()=>fail(open.error);});
        await new Promise((ok,fail)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(item);
            tx.oncomplete=ok;tx.onerror=()=>fail(tx.error);});db.close();
    },restored?{...restored.slot,id:'slot_1'}:slot);
    const loadFromMain=async id=>{
        await page.goto(target.href,{waitUntil:'domcontentloaded'});
        await page.getByTestId('load-operation-btn').click({timeout:45000});
        await page.getByTestId('save-slot-'+id).getByRole('button',{name:/读取|载入|加载|Load/i}).click();
    };
    await loadFromMain('slot_1');
    const waitWorker=()=>page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read?.()?.localSimulation?.ready,null,{timeout:45000});
    await waitWorker();
    const speed=step=>page.locator('button[value="'+step+'"]').first().click();
    const photo=async name=>{await page.screenshot({path:resolve(out,name+'.png')});evidence.shots.push(name+'.png');};
    const zoom=async point=>{
        await page.evaluate(p=>{
            const m=window.__siliconHegemonyMapSandboxTools;
            m.focusPlane(...p); for(let i=0;i<3;i++)m.zoomByPercent(100);
        },point);
        await page.waitForTimeout(750);
        await page.evaluate(p=>window.__siliconHegemonyMapSandboxTools.focusPlane(...p),point);
        await page.waitForTimeout(1150);
    };
    await speed('pause');
    if(!restored) {
    const commandBar=page.getByTestId('pixel-sandbox-command-bar');
    await commandBar.getByTestId('sandbox-autonomy-goals-btn').click({timeout:20000});
    await page.getByTestId('open-strategic-objective-form').click();
    await page.getByRole('combobox',{name:'建筑类型'}).click();
    await page.getByRole('option',{name:'机车车辆厂',exact:true}).click();
    await page.getByRole('combobox',{name:'目标区域'}).click();
    await page.getByRole('option',{name:regionName,exact:true}).first().click();
    await page.keyboard.press('Escape');
    await page.getByTestId('submit-strategic-objective').click();
    await page.getByTestId('autonomy-goal-entry').first().waitFor({timeout:20000});
    await photo('01-strategic-order');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'hidden',timeout:10000});
    }
    const inspect=()=>page.evaluate(({F,RAIL,MATERIAL,KINDS,initialSites})=>{
        const m=window.__siliconHegemonyMapSandboxTools;
        const bf=[...(window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__?.values()??[])].find(c=>c.isLocalWorkerReplica);
        if(!m || !bf)return {notReady:true};
        const f=m.getFactionsSnapshot()[F];
        const sites=Object.values(m.getWorldSitesSnapshot()).filter(s=>s.ownerFactionId===F && KINDS.includes(s.kind)&&!initialSites.includes(s.id));
        const goals=[...(bf?.autonomyGoals?.values()??[])].filter(g=>g.factionId===F&&g.siteKind==='rail_works');
        const g=goals.at(-1);
        return {t:bf?.simTimeSec,step:bf?.stepCount,worker:m.read()?.actionClock?.source,era:f.era.index,money:f.money,
            materialDone:f.technology?.completed?.includes(MATERIAL),
            materialResearch:f.technology?.researching?.technologyId===MATERIAL?f.technology.researching.progress:null,
            railDone:f.era.plans?.completedIds?.includes(RAIL) || f.industryResearchIds?.includes(RAIL),
            railResearch:f.era.plans?.progressById?.[RAIL]??0,
            goal:g?{id:g.id,status:g.status,reason:g.reason??g.blockedReason,completedCount:g.completedCount,siteIds:g.siteIds,
                moneyUsed:g.moneyUsed,cargoUsed:g.cargoUsed,prerequisites:(g.missingPrerequisites??[]).map(r=>r.id??r.ids)}:null,
            sites:sites.map(s=>({id:s.id,kind:s.kind,status:s.status,material:s.materialsDelivered,required:s.materialsRequired,
                progress:s.buildProgress,point:[s.planeX,s.planeY]}))};
    },{F,RAIL,MATERIAL,KINDS,initialSites});
    async function saveReload() {
        await speed('pause');
        await page.getByTestId('paused-banner').waitFor();
        const before=await inspect();
        const rail=before.sites.find(s=>s.kind==='rail_works');
        assert.ok(rail && rail.status==='constructing',JSON.stringify(before));
        await zoom(rail.point);
        await photo('02-rail-worksite-actual');
        await page.getByTestId('open-settings-btn').click();
        const settings=page.getByTestId('settings-drawer');
        await settings.getByRole('button',{name:'保存游戏',exact:true}).click();
        const holder=page.getByTestId('save-slot-slot_2');
        await holder.getByRole('button',{name:'保存',exact:true}).click();
        await holder.waitFor({state:'hidden'});
        const saved=await page.evaluate(async ()=>{
            const opener=indexedDB.open('silicon-hegemony-saves',1);
            const db=await new Promise((ok,fail)=>{opener.onsuccess=()=>ok(opener.result);opener.onerror=()=>fail(opener.error);});
            try {
                const request=db.transaction('slots','readonly').objectStore('slots').get('slot_2');
                return await new Promise((ok,fail)=>{request.onsuccess=()=>ok(request.result);request.onerror=()=>fail(request.error);});
            } finally {db.close();}
        });
        assert.ok(saved?.payload);
        await writeFile(resolve(out,'fixture-checkpoint-private.json'),JSON.stringify({slot:saved,before,initialSites}));
        // Full navigation creates a fresh application and Worker. Waiting for
        // the same paused in-page replica after another load is not equivalent.
        await page.goto('about:blank');
        await loadFromMain('slot_2');
        await waitWorker();
        const after=await inspect();
        assert.equal(after.goal?.id,before.goal?.id);
        assert.equal(after.goal?.moneyUsed,before.goal?.moneyUsed);
        assert.equal(after.goal?.cargoUsed,before.goal?.cargoUsed);
        assert.deepEqual(after.sites.find(s=>s.id===rail.id),rail);
        evidence.savedReload={before,after};
        await report();
        await speed('4');
    }
    if(restored?.before){
        const after=await inspect(), before=restored.before;
        const rail=before.sites.find(q=>q.kind==='rail_works');
        assert.equal(after.goal?.id,before.goal.id);
        assert.equal(after.goal?.moneyUsed,before.goal.moneyUsed);
        assert.equal(after.goal?.cargoUsed,before.goal.cargoUsed);
        assert.deepEqual(after.sites.find(s=>s.id===rail.id),rail);
        evidence.savedReload={before,after,isolatedContext:true};
    }
    await speed('4');
    let last='', lastWall=0;
    const began=Date.now();
    while(Date.now()-began<wallLimit){
        const s=await inspect();
        if(evidence.pageErrors.length) throw Error('Browser failed: '+evidence.pageErrors.join(' | '));
        if(!s.goal||!s.t){await page.waitForTimeout(300);continue;}
        const key=JSON.stringify({era:s.era,s:s.sites.map(q=>[q.kind,q.status,q.material]),state:s.goal.status,count:s.goal.completedCount,
            mat:s.materialDone,rl:s.railDone});
        if(key!==last || (Date.now()-lastWall)>18000){
            evidence.milestones.push(s); last=key;lastWall=Date.now();
            console.log(JSON.stringify({t:s.t,era:s.era,railResearch:s.railResearch,materialResearch:s.materialResearch,
                status:s.goal.status,bill:s.goal.moneyUsed,stock:s.goal.cargoUsed,wait:s.goal.prerequisites,sites:s.sites.map(k=>[k.kind,k.status,k.material,k.progress])}));
            await report();
        }
        const rail=s.sites.find(q=>q.kind==='rail_works');
        if(stageOnly&&s.sites.length>0){evidence.stageOnly=true;break;}
        if(withReload&&!evidence.savedReload&&rail?.status==='constructing'&&rail.material>=1 && rail.progress<.83)await saveReload();
        if(s.goal.status==='completed'&&rail?.status==='operational'){
            await speed('pause'); await page.getByTestId('paused-banner').waitFor();
            evidence.end=await inspect();
            assert.equal(s.era,2,'Independent later-era license cannot substitute this industrial proof');
            assert.equal(s.worker,'worker');
            assert.ok(s.railDone&&s.materialDone);
            assert.equal(s.goal.moneyUsed,prepared?1380:1730);
            assert.deepEqual(s.sites.map(k=>k.kind).sort(),(prepared?KINDS.slice(2):KINDS).sort());
            assert.ok(s.sites.every(q=>q.status==='operational'&&q.material===q.required),JSON.stringify(s));
            if(withReload)assert.ok(evidence.savedReload,'Required mid-works cold reload not observed');
            await zoom(rail.point);
            await page.evaluate(p=>window.__siliconHegemonyMapSandboxTools.focusPlane(...p),rail.point);
            await page.waitForTimeout(850);
            await photo('03-rail-works-commissioned');
            evidence.verified=true; break;
        }
        await page.waitForTimeout(300);
    }
    assert.ok(stageOnly?evidence.stageOnly:evidence.verified,'Actual industrial chain did not reach completion; see milestones');
    assert.deepEqual(evidence.pageErrors,[]);
    assert.deepEqual(evidence.blockedModel,[]);
} catch(e) {
    evidence.failure=String(e);
    await page.screenshot({path:resolve(out,'diagnostic-only.png')}).catch(()=>{});
    throw e;
} finally {
    await report();
    await context.close();await browser.close();
}

