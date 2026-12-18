import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { offsetInPlane, planeDistanceMetres } from '../../silicon-hegemony-core/src/game/battlefield/navigation/planarCourse.js';
import { quoteCivicUnitPlacement } from '../../silicon-hegemony-core/src/engine/realtime/civicUnitPlacement.js';
import { previewCivicSite } from '../../silicon-hegemony-core/src/engine/realtime/civilSandboxPlacement.js';
import { findNonOverlappingSiteSpot } from '../../silicon-hegemony-core/src/game/sovereignty/sites/sitePlacement.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { querySovereigntyAtPlane } from '../../silicon-hegemony-core/src/game/sovereignty/sovereigntyField.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const url = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5254/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out = resolve(process.argv[2] ?? '.codex/p4-modern-webgl-1217');
const FACTION = 'faction_1';
const FACTORY='p4-civilian-factory';
const state = new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{ name:'Harbor',isHuman:true },{ name:'Hill',isHuman:false }], {
        startMode:'PROCEDURAL_CAMPAIGN', mapSeed:'MOTOR-POOL-LOOP-01', archetype:'continental', regionCount:44,
        startingEra:ERA_IDS.MODERN, frontierFounding:true,pixelSandbox:true,
    }));
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
const cities=Object.values(state.worldSites.byId).filter(site=>site.kind===SITE.CITY);
const city=cities.find(site=>site.ownerFactionId===FACTION);
Object.assign(state.factions[FACTION],{money:1200,industryResearchIds:['clas_post_roads']});
const stock=state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[city.regionId]].storage;
Object.assign(stock,{metal:100,machine_parts:30,industrial_materials:120,wood:120,fuel:30,stone:90,masonry:70});
const origin=[city.planeX,city.planeY];
const owned=point=>querySovereigntyAtPlane(state,...point).ownerFactionId===FACTION;
const findAnchor=(kind, notNear)=>{
    for(const radius of [46,38,32,26,18]) for(let n=0;n<24;n++) {
        const point=offsetInPlane(origin,n*Math.PI/12,radius);
        if (!owned(point) || (notNear && planeDistanceMetres(notNear,point)<28)) continue;
        const quote=previewCivicSite(state,{buildingType:kind,placementMode:'challenge'},FACTION,point);
        if(quote.ok && !quote.existing) return quote.point;
    }
    throw Error('No legitimate owned plot for '+kind);
};
// A factory in the synthetic starting map is scenario setup, not a paid map slot.
const proposedFactory=offsetInPlane(origin,Math.PI/3,36);
const pFactory=findNonOverlappingSiteSpot(state,{factionId:FACTION,kind:SITE.VEHICLE_FACTORY,
    desiredX:proposedFactory[0],desiredY:proposedFactory[1],existingSites:Object.values(state.worldSites.byId),
    requireOwnership:true,allowExactDesired:true,allowOccupyFarmland:true});
assert.ok(pFactory,'fixture needs a legitimate existing vehicle factory');
const [planeX,planeY]=pFactory;
state.worldSites.byId[FACTORY]={id:FACTORY,name:'港湾车辆厂',kind:SITE.VEHICLE_FACTORY,ownerFactionId:FACTION,
    regionId:querySovereigntyAtPlane(state,...pFactory).regionId,planeX,planeY,level:1,eraTier:3,hp:325,maxHp:325,status:'operational'};
state.worldSites.structureRevision=(state.worldSites.structureRevision??0)+1;
const pBuilding=findAnchor(SITE.RESIDENTIAL_BLOCK,pFactory);
const pWorker=[24,38,52].flatMap(radius=>Array.from({length:18},(_,i)=>
    offsetInPlane(origin,i*Math.PI/9,radius))).find(point=>
    planeDistanceMetres(point,pBuilding)>15 && quoteCivicUnitPlacement(state,FACTION,point,{unitRole:ROLE.WORKER,count:1,spreadMetres:8}).ok);
assert.ok(pWorker&&owned(pFactory)&&owned(pBuilding)&&owned(pWorker));
if(process.env.P4_FIXTURE_ONLY==='1'){
    console.log(JSON.stringify({pFactory,pBuilding,pWorker,city:city.regionId}));
    process.exit(0);
}
function save(language) {
    const payload=buildSavePayload({state:{game:{game:state}},language});
    return {id:'slot_1',name:'民用地图工具首版 · 本机',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
}
const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH??folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe')))
    .find(existsSync);
if(!chrome) process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
await mkdir(out,{recursive:true});

const results={};
const context=await browser.newContext({viewport:{width:1440,height:900}});
const errors=[];
try {
    await context.route('**/*',route=>{
        const r=new URL(route.request().url());
        if(r.origin!==url.origin)return route.abort('blockedbyclient');
        if(r.pathname==='/p4-fixture-seed')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
        if(r.pathname.endsWith('/api/mp/status'))return route.fulfill({json:{ok:false}});
        if(r.pathname.endsWith('/api/llm/openai'))return route.fulfill({json:{data:[]}});
        return route.continue();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror',err=>errors.push(String(err)));
    await page.goto(new URL('/p4-fixture-seed',url).href);
    await page.evaluate(async slot=>{
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
        const open=indexedDB.open('silicon-hegemony-saves',1);
        open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
        const db=await new Promise((done,fail)=>{open.onsuccess=()=>done(open.result);open.onerror=()=>fail(open.error);});
        await new Promise((done,fail)=>{
            const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);tx.oncomplete=done;tx.onerror=()=>fail(tx.error);
        });
        db.close();
    },save('zh'));
    await page.addInitScript(()=>{window.__siliconHegemonySuspendAiSchedulerForTest=true;});
    await page.goto(url.href);
    await page.getByTestId('load-operation-btn').click({timeout:45000});
    await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}).click();
    await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:35000});
    if(await page.getByTestId('right-command-drawer').getAttribute('aria-hidden')==='false') await page.getByTestId('right-drawer-collapse-btn').click();
    await page.getByTestId('sandbox-toolbar-expand-btn').click();
    const toolbar=page.getByTestId('sandbox-toolbar'), cancel=toolbar.getByTestId('sandbox-cancel-tool');
    const worker=toolbar.getByTestId('sandbox-tool-unit:'+ROLE.WORKER);
    const button=(name)=>toolbar.getByRole('button',{name,exact:true});
    const amount=(n)=>toolbar.locator('.game-sandbox-count-button[value="' + n + '"]');
    const money=()=>page.evaluate(fid=>window.__siliconHegemonyMapSandboxTools.getFactionsSnapshot()[fid].money,FACTION);
    const ap=()=>page.evaluate(fid=>window.__siliconHegemonyMapSandboxTools.getFactionsSnapshot()[fid].actionPoints,FACTION);
    const last=()=>page.evaluate(()=>JSON.parse(window.render_game_to_text()).latestCivicSandboxToolOutcome);
    const nextResult=(action,summary)=>{
        return page.waitForFunction(({action,summary})=>{
            const f=JSON.parse(window.render_game_to_text()).latestCivicSandboxToolOutcome;
            return f?.action===action && f.summary?.includes(summary);
        },{action,summary},{timeout:8000});
    };
    const snapshot=(name)=>page.screenshot({path:resolve(out,name+'.png')});
    const goto=async(point,toolType)=>{
        await page.evaluate(([x,y])=>{
            const map=window.__siliconHegemonyMapSandboxTools;
            for(let i=0;i<6;i++) map.zoomByPercent(100);
            map.focusPlane(x,y);
        },point);
        await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).zoomPercent>=2600,null,{timeout:14000});
        await page.waitForTimeout(500);
        const b=await page.locator('[data-testid="map-runtime-webgl3d"] canvas').first().boundingBox();
        const c={x:b.x+b.width/2,y:b.y+b.height/2};
        if(toolType) {
            await page.mouse.move(c.x-15,c.y-12);
            await page.waitForTimeout(100);
            await page.mouse.move(c.x,c.y);
            await page.waitForFunction(type=>JSON.parse(window.render_map_to_text()).civicPlacementPreview?.type===type,toolType,{timeout:7000});
        }
        return c;
    };
    const preview=()=>page.evaluate(()=>JSON.parse(window.render_map_to_text()).civicPlacementPreview);
    const advanceReal=async(durationMs)=>{
        const before=await page.evaluate(()=>JSON.parse(window.render_game_to_text()).simulationTimeMs);
        if(await page.getByTestId('paused-banner').isVisible()) await page.getByTestId('paused-banner').click();
        await page.waitForFunction(({before,durationMs})=>JSON.parse(window.render_game_to_text()).simulationTimeMs>=before+durationMs,
            {before,durationMs},{timeout:22000});
        await page.keyboard.press('Space');
        await page.getByTestId('paused-banner').waitFor({timeout:6000});
    };

    let pick=await goto(pFactory);
    const sitePanel=page.getByTestId('site-detail-panel');
    const selectCash=await money();
    for (const dy of [-12,0,-26,20,-48]) {
        if(await sitePanel.isVisible()) break;
        await page.mouse.click(pick.x,pick.y+dy);
        await page.waitForTimeout(140);
    }
    await sitePanel.waitFor({timeout:7000});
    assert.equal(await sitePanel.getAttribute('data-site-id'),FACTORY);
    assert.equal(await money(),selectCash);
    results.unarmedSelectNoCharge=true;
    await sitePanel.getByRole('button',{name:'关闭',exact:true}).click();
    if(await page.getByTestId('sandbox-toolbar-expand-btn').isVisible()) await page.getByTestId('sandbox-toolbar-expand-btn').click();
    await button('计费民生').click();
    await worker.click();
    await amount(10).click();
    pick=await goto(pWorker,'place_unit');
    const startingCash=await money();
    assert.equal((await preview()).valid,false);
    await page.mouse.click(pick.x,pick.y);
    await nextResult('place_unit','国库不足');
    await page.getByText('国库不足，未投放单位。',{exact:true}).first().waitFor({timeout:3500});
    assert.equal((await last()).ok,false);
    assert.equal(await money(),startingCash);
    results.insufficientFundsRejected=true;console.log('funds rejection visible');
    await snapshot('01-insufficient-funds');
    await page.keyboard.press('Escape');
    await cancel.waitFor({state:'hidden'});
    assert.equal(await money(),startingCash);
    results.escapeNoCharge=true;

    await button('创造').click(); await worker.click(); await amount(1).click();
    const apBefore=await ap();
    pick=await goto(pWorker,'place_unit');
    await page.mouse.click(pick.x,pick.y);
    await nextResult('place_unit','已在地图上投放');
    assert.equal((await last()).mode,'creative');
    assert.equal((await last()).cost,0);
    assert.equal(await money(),startingCash);
    assert.equal(await ap(),apBefore);
    results.creativeWorker={cost:0,actionPoints:apBefore??null};console.log('creative worker and AP checked');

    await button('计费民生').click();await worker.click();
    pick=await goto(pWorker,'place_unit');
    assert.equal((await preview()).valid,true);
    const modelCount=await page.evaluate(()=>JSON.parse(window.render_map_to_text()).renderedUnitModels);
    await page.mouse.click(pick.x,pick.y);
    await nextResult('place_unit','扣除 160');
    assert.equal(await money(),startingCash-160);
    await page.waitForFunction(count=>JSON.parse(window.render_map_to_text()).renderedUnitModels>count,modelCount,{timeout:10000});
    results.paidWorker={cost:160,extraRenderedModel:true};console.log('paid worker cost and visible model checked');
    await advanceReal(1900);

    await toolbar.locator('button[value="building"]').click();
    await toolbar.getByTestId('sandbox-tool-site:'+SITE.RESIDENTIAL_BLOCK).click();
    pick=await goto(pBuilding,'place_site');
    const sitePreview=await preview();
    assert.equal(sitePreview.valid,true,JSON.stringify(sitePreview));
    await snapshot('02-building-preview');
    const beforeBuild=await money();
    await page.mouse.click(pick.x,pick.y);
    await nextResult('place_site','已开工');
    const building=await last();
    assert.equal(building.constructionStatus,'constructing');
    assert.equal(building.cost,sitePreview.cost);
    assert.equal(await money(),beforeBuild-building.cost);
    results.paidFacility={preview:sitePreview.valid,cost:building.cost,status:building.constructionStatus};console.log('paid site preview, funds and actual worksite checked');
    await advanceReal(1900);

    await toolbar.locator('button[value="army"]').click();
    await toolbar.getByTestId('sandbox-tool-civic:road_factory').click();
    pick=await goto(pWorker,'queue_civic_road');
    const beforeWrongSite=await money();
    assert.equal((await preview()).valid,false);
    await page.mouse.click(pick.x,pick.y);await nextResult('queue_civic_road','车辆工厂');
    await page.getByText(/请选择己方已完工、已解锁且可生产货车的车辆工厂/).first().waitFor({timeout:3500});
    assert.equal((await last()).ok,false);assert.equal(await money(),beforeWrongSite);
    results.emptyFactoryPointRejected=true;
    await page.mouse.click(pick.x,pick.y,{button:'right'});
    await cancel.waitFor({state:'hidden'});
    assert.equal(await money(),beforeWrongSite); results.rightCancelNoCharge=true;
    console.log('wrong factory rejection visible; right cancel and balance checked');
    await toolbar.getByTestId('sandbox-tool-civic:road_factory').click();
    pick=await goto(pFactory,'queue_civic_road');
    let vehiclePreview;
    let vehicleClick;
    for(let cycle=0;cycle<18 && !vehicleClick;cycle++) {
        for (const dy of [-12,0,-26,18]) {
            await page.mouse.move(pick.x,pick.y+dy);
            await page.waitForTimeout(70);
            vehiclePreview=await preview();
            if(vehiclePreview?.valid && Math.hypot(vehiclePreview.anchor[0]-pFactory[0],vehiclePreview.anchor[1]-pFactory[1])<.00003) {
                vehicleClick={x:pick.x,y:pick.y+dy};break;
            }
        }
    }
    assert.ok(vehicleClick,JSON.stringify(vehiclePreview));
    pick=vehicleClick;
    const beforeTruck=await money();
    await page.mouse.click(pick.x,pick.y);
    await nextResult('queue_civic_road','已排入 1 辆民用货车');
    const truck=await last();
    assert.deepEqual({cost:truck.cost,constructionStatus:truck.constructionStatus},{cost:120,constructionStatus:'queued'});
    assert.equal(await money(),beforeTruck-120);
    results.paidCivilianTruck={preview:vehiclePreview.valid,cost:120,status:'queued'};
    const recent=await page.evaluate(()=>JSON.parse(window.render_game_to_text()).latestEvents);
    assert.ok(recent.some(event=>event.title==='民用货车生产已排队'));
    results.worldEvent=true;
    await snapshot('03-road-queue-receipt');

    assert.deepEqual(errors,[]);
    await writeFile(resolve(out,'p4-browser-trace.json'),JSON.stringify({...results,pageErrors:errors},null,2));
    console.log(JSON.stringify(results));
} finally { await context.close(); await browser.close(); }
