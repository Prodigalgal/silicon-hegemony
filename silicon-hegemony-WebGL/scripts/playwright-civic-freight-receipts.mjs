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

const base=new URL(process.env.BASE_URL??'http://127.0.0.1:5264/silicon-hegemony');
assert.equal(base.hostname,'127.0.0.1');
const blockedSecond=process.env.P5_TEST_RETURN==='1';
const expectTerminalReturn=process.env.P5_EXPECT_RETURN_TERMINAL==='1';
const out=resolve(process.argv[2]??process.env.P5_EVIDENCE_DIR??(blockedSecond?'.codex/civic-freight-receipts-1217/return':'.codex/civic-freight-receipts-1217')), fid='faction_1';
const powerScenario=process.env.P6_POWER_SCENARIO==='1';
const engine=new RealtimeSimulationEngine();
const state=engine.initializeState(buildProceduralCampaignGameState([{name:'Orchard',isHuman:true},{name:'Haven',isHuman:false}],{
    pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
}));
const sim=getBattlefieldSimulation(state.battlefieldSessionId);
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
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
const sourceAfterLoad=town(origin).storage.food;
assert.equal(sourceAfterLoad,225);
if (blockedSecond) {
    // Fixture models an admitted route followed by a depot closure while it is still at departure.
    // No delivery or receipt is preseeded; the live Worker alone settles it.
    const closed=state.worldSites.byId[road.convoy.shipment.circuitNext.receivingSiteId];
    closed.hp=0;
    closed.status='ruined';
    state.worldSites.structureRevision++;
}
const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH??folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome)process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:process.env.P6_REAL_GPU==='1'?['--enable-gpu','--use-angle=d3d11']:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
await mkdir(out,{recursive:true});

const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'});
const errors=[];
const page=await context.newPage();
await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==base.origin || url.pathname.includes('/api/')) return route.abort('blockedbyclient');
    if(url.pathname==='/civic-freight-seed') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
    return route.continue();
});
await context.routeWebSocket('**/*',socket=>socket.close());
page.on('pageerror',error=>errors.push(String(error)));
try {
    await page.goto(new URL('/civic-freight-seed',base).href);
    const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
    const slot={id:'slot_1',name:'Civilian freight fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),
        payloadVersion:payload.payloadVersion,payload};
    await page.evaluate(async slot=>{
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
        const db=await new Promise((ok,err)=>{const q=indexedDB.open('silicon-hegemony-saves',1);
            q.onupgradeneeded=()=>q.result.createObjectStore('slots',{keyPath:'id'});q.onsuccess=()=>ok(q.result);q.onerror=err;});
        await new Promise((ok,err)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
            tx.oncomplete=ok;tx.onerror=err;});
        db.close();
    },slot);
    await page.goto(base.href,{waitUntil:'domcontentloaded'});
    await page.getByTestId('load-operation-btn').click({timeout:45000});
    await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
    await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:35000});
    const site=page.getByTestId('site-detail-panel');
    const ledger=site.getByTestId('civic-freight-ledger');
    const row=leg=>ledger.getByTestId('civic-freight-leg').and(ledger.locator('[data-convoy="'+convoyId+'"][data-leg="'+leg+'"]'));
    await page.evaluate(({x,y})=>{
        const map=window.__siliconHegemonyMapSandboxTools;
        for(let i=0;i<5;i++) map.zoomByPercent(100);
        map.focusPlane(x,y);
    },{x:origin.planeX,y:origin.planeY});
    await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).zoomPercent>=2000,null,{timeout:15000});
    await page.waitForTimeout(900);
    const canvas=await page.locator('[data-testid="map-runtime-webgl3d"] canvas').first().boundingBox();
    for (const dy of [-12,0,-25,18,-48]) {
        if (await site.getAttribute('data-site-id',{timeout:500}).catch(()=>null)===origin.id) break;
        await page.mouse.click(canvas.x+canvas.width/2,canvas.y+canvas.height/2+dy);
        await page.waitForTimeout(250);
    }
    assert.equal(await site.getAttribute('data-site-id'),origin.id);
    assert.equal(await row(2).getAttribute('data-status'),'awaiting_second_stop');
    assert.match(await row(1).getByTestId('freight-manifest').textContent(),/9/);
    assert.match(await row(2).getByTestId('freight-manifest').textContent(),/6/);
    await row(1).getByTestId('civic-freight-map-link').click();
    await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).civicFreightLinkDrawn);
    await page.screenshot({path:resolve(out,'01-in-transit-link.png')});
    await row(1).getByTestId('civic-freight-map-link').click();
    await page.waitForFunction(()=>!JSON.parse(window.render_map_to_text()).civicFreightLinkDrawn);
    const initial = await row(1).getAttribute('data-status');
    await page.getByRole('button',{name:'4x',exact:true}).click();
    await row(1).getByTestId('freight-delivered').waitFor({timeout:65000});
    if (blockedSecond) {
        // Observe authoritative recovery without assuming it has reached terminal inventory accounting.
        const stage=expectTerminalReturn?'[data-status="returned"]'
            : '[data-status="returning_cargo"],[data-status="unloading_return_cargo"],[data-status="returned"]';
        await row(2).and(ledger.locator(stage)).waitFor({timeout:65000});
    } else {
        await row(2).getByTestId('freight-delivered').waitFor({timeout:65000});
    }
    await page.locator('button[value="pause"]').first().click();
    const delivered=[];
    for(const [leg,qty] of [[1,9],[2,6]]) {
        const receipt=row(leg);
        const status=await receipt.getAttribute('data-status');
        if(blockedSecond && leg===2) {
            assert.match(await receipt.textContent(),/不可达|无法到达|无法接收/);
            if(status==='returned') {
                assert.match(await receipt.getByTestId('freight-delivered').textContent(),/0/);
                assert.match(await receipt.getByTestId('freight-returned').textContent(),/6/);
                assert.match(await receipt.getByTestId('freight-lost').textContent(),/0/);
                delivered.push({leg,qty:0,returned:6,status});
            } else {
                assert.equal(await receipt.getByTestId('freight-delivered').count(),0);
                assert.match(await receipt.getByTestId('freight-manifest').textContent(),/6/);
                delivered.push({leg,qty:0,retainedOnVehicle:6,status});
            }
            continue;
        }
        assert.equal(status,'delivered');
        assert.match(await receipt.getByTestId('freight-delivered').textContent(),new RegExp(String(qty)));
        assert.match(await receipt.getByTestId('freight-returned').textContent(),/0/);
        assert.match(await receipt.getByTestId('freight-lost').textContent(),/0/);
        delivered.push({leg,qty});
    }
    assert.equal(await site.getByTestId('regional-production-dispatch').count(),1);
    assert.equal(await site.getByTestId('civic-freight-ledger').count(),1);
    await site.getByTestId('site-settlement-stock').locator('summary').click();
    await page.screenshot({path:resolve(out,'02-receipts-and-stock.png')});
    await row(2).screenshot({path:resolve(out,'03-leg-2-receipt-panel.png')});
    assert.deepEqual(errors,[]);
    const worker=await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools.read().actionClock.source);
    assert.equal(worker,'worker');
    const result={convoyId,blockedSecond,linkedOnMap:true,initial,warehouseDebited:240-sourceAfterLoad,delivered,worker,errors};
    await writeFile(resolve(out,'freight-receipts.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify(result));
} catch(error) {
    await page.screenshot({path:resolve(out,'error.png')}).catch(()=>{});
    console.log(await page.getByTestId('civic-freight-ledger').allTextContents().catch(()=>[]));
    console.log(await page.evaluate(id=>{
        const data=JSON.parse(window.render_game_to_text?.()??'{}');
        const sim=[...(window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__?.values()??[])].find(item=>item.isLocalWorkerReplica);
        const car=sim?.convoys?.find(item=>item.id===id);
        const receipts=(sim?.settlementShipmentHistory?.faction_1??[]).filter(item=>item.convoyId===id)
            .map(({circuitLeg,status,reason,deliveredCargo,returnedCargo,lostCargo})=>({circuitLeg,status,reason,deliveredCargo,returnedCargo,lostCargo}));
        return {ms:data.simulationTimeMs,receipts,active:car?{status:car.status,leg:car.shipment?.circuitLeg,recovery:car.shipmentRecovery?.reason,
            fuelStarved:car.fuelStarved,pendingSettlement:car.shipmentSettlementPending}:null};
    },convoyId).catch(()=>null));
    throw error;
} finally {await context.close();await browser.close();}
