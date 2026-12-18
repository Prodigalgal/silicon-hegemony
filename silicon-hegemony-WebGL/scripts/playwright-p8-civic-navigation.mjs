import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';


const url = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5268/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out = resolve(process.argv[2] ?? '.codex/p8-civic-navigation-1217');
// P8_CASE keeps the original language filter; P8_VIEWPORT selects a layout independently.
const languages=['zh','en'];
const layouts=[
    {layout:'desktop',viewport:{width:1440,height:900},mobile:false},
    {layout:'compact',viewport:{width:390,height:844},mobile:true},
];
const requestedLanguage=process.env.P8_CASE;
const requestedLayout=process.env.P8_VIEWPORT;
assert.ok(!requestedLanguage || languages.includes(requestedLanguage),
    'P8_CASE must be zh or en');
assert.ok(!requestedLayout || layouts.some(item=>item.layout===requestedLayout),
    'P8_VIEWPORT must be desktop or compact');
const cases=languages.filter(lang=>!requestedLanguage || requestedLanguage===lang)
    .flatMap(lang=>layouts.filter(item=>!requestedLayout || requestedLayout===item.layout)
        .map(item=>({lang,...item,caseId:lang+'-'+item.layout})));
assert.ok(cases.length>0,'No P8 navigation cases selected');
const early=process.env.P8_EARLY_PASS==='1';
const suite=early?'p8-early-navigation':'p8-civic-navigation';
const summaryName=[suite,requestedLanguage,requestedLayout].filter(Boolean).join('-')+'.json';
const FACTION='faction_1';
const state=new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{name:'Harbor',isHuman:true},{name:'Hill',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',
        regionCount:44,startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
state.factions[FACTION].money=9600;
const city=Object.values(state.worldSites.byId).find(site=>site.kind===SITE.CITY&&site.ownerFactionId===FACTION);
const stock=state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[city.regionId]].storage;
Object.assign(stock,{metal:150,industrial_materials:240,wood:240,fuel:40,stone:170,masonry:150});
function save(language) {
    const payload=buildSavePayload({state:{game:{game:state}},language});
    return {id:'slot_1',name:'Civic navigation fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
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


const evidence=[];
try {
    for(const {lang,layout,viewport,mobile,caseId} of cases) {
        const caseOut=resolve(out,suite,caseId);
        await mkdir(caseOut,{recursive:true});
        const context=await browser.newContext({viewport,hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
        const errors=[];
        const page=await context.newPage();
        const snap=name=>page.screenshot({path:resolve(caseOut,name+'.png')});
        try {
            await context.route('**/*',route=>{
                const destination=new URL(route.request().url());
                if(destination.origin!==url.origin || destination.pathname.includes('/api/'))return route.abort('blockedbyclient');
                if(destination.pathname==='/p8-navigation-fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                return route.continue();
            });
            await context.routeWebSocket('**/*',socket=>socket.close());
            page.on('pageerror',error=>errors.push(String(error)));
            await page.goto(new URL('/p8-navigation-fixture',url).href);
            await page.evaluate(async ({lang,slot})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',lang);
                const open=indexedDB.open('silicon-hegemony-saves',1);
                open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
                const db=await new Promise((done,fail)=>{open.onsuccess=()=>done(open.result);open.onerror=()=>fail(open.error);});
                await new Promise((done,fail)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=done;tx.onerror=()=>fail(tx.error);});db.close();
            },{lang,slot:save(lang)});
            await page.addInitScript(()=>{window.__siliconHegemonySuspendAiSchedulerForTest=true;});
            await page.goto(url.href);
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:lang==='en'?/Load/i:/读取|载入|加载/}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:35000});
            if(await page.getByTestId('right-command-drawer').getAttribute('aria-hidden')==='false') await page.getByTestId('right-drawer-collapse-btn').click();
            

            const drawer=page.getByTestId('right-command-drawer');
            const rail=id=>page.getByTestId('rail-tab-'+id);
            const click=action=>mobile?action.tap():action.click();
            const overview=async()=>{
                await click(rail('overview'));
                await drawer.getByTestId('civic-command-navigation').waitFor();
            };
            const closeDrawer=async()=>{
                if(mobile) await click(drawer.getByTestId('right-drawer-collapse-btn'));
                else await page.keyboard.press('Escape');
                await page.waitForFunction(()=>document.querySelector('[data-testid="right-command-drawer"]').getAttribute('aria-hidden')==='true');
            };
            const proofs={};
            const withinViewport=async locator=>{
                // Right panel and settings drawer both enter with a transition. Check the usable
                // post-transition rectangle, not the right edge of an offscreen animation frame.
                const element=await locator.elementHandle();
                try {
                    await page.waitForFunction(({node,width})=>{
                        const rect=node.getBoundingClientRect();
                        return rect.width>0 && rect.left>=-1 && rect.right<=width+1;
                    },{node:element,width:viewport.width},{timeout:4500});
                } catch {
                    assert.fail(JSON.stringify({box:await locator.boundingBox(),viewport}));
                } finally { await element.dispose(); }
            };

            await click(page.locator('button[value="1"]').first());
            await overview();
            await withinViewport(drawer.getByTestId('civic-command-navigation'));
            await snap('overview');
            const resourceLink=page.getByTestId('hud-jump-resources');
            if (!mobile) {
                await resourceLink.focus();
                await page.keyboard.press('Tab');
                assert.ok(await page.getByTestId('hud-jump-research').evaluate(node=>node===document.activeElement));
                await page.keyboard.press('Shift+Tab');
                assert.ok(await resourceLink.evaluate(node=>node===document.activeElement));
                await page.keyboard.press('Enter');
            } else await click(resourceLink);
            const ledger=page.getByTestId('faction-resource-ledger');
            await ledger.waitFor({timeout:45000});
            await withinViewport(ledger);
            const food=ledger.getByTestId('resource-ledger-toggle-food');
            if(!early) {
                assert.equal(await food.getAttribute('aria-expanded'),'false');
                const detailsId=await food.getAttribute('aria-controls');
                await food.focus();
                await page.keyboard.press('Enter');
                assert.equal(await food.getAttribute('aria-expanded'),'true');
                assert.ok(await food.evaluate(node=>node===document.activeElement));
                const details=page.locator('[id="'+detailsId+'"]');
                await details.waitFor();
                const clockState=await page.locator('button[title="1x [1]"]').getAttribute('aria-pressed');
                const pauseState=await page.getByTestId('paused-banner').isVisible();
                await page.keyboard.press('Space');
                assert.equal(await food.getAttribute('aria-expanded'),'false');
                assert.equal(await page.getByTestId('paused-banner').isVisible(),pauseState);
                assert.equal(await page.locator('button[title="1x [1]"]').getAttribute('aria-pressed'),clockState);
                assert.equal(await details.count(),1);
                await details.waitFor({state:'hidden'});
            }
            if(!mobile) await drawer.locator('[role="tabpanel"]:not([hidden])').focus();
            proofs.resources={actions:2,live:true};
            await closeDrawer();
            if(!mobile) assert.ok(await rail('faction').evaluate(node=>node===document.activeElement));

            await overview();
            await click(page.getByTestId('hud-jump-research'));
            await page.getByTestId('civilian-technology-tree').waitFor();
            await withinViewport(page.getByTestId('civilian-technology-tree'));
            proofs.research={actions:2,live:true};
            await snap('research');
            await closeDrawer();

            await overview();
            await click(page.getByTestId('hud-jump-relations'));
            const relations=page.getByTestId('diplomacy-subtab-relations');
            assert.equal(await relations.getAttribute('aria-selected') ?? await relations.getAttribute('aria-pressed'),'true');
            await withinViewport(drawer.locator('[role="tabpanel"]:not([hidden])'));
            proofs.diplomacy={actions:2,ownRelations:true};
            await closeDrawer();

            await overview();
            const autonomy=page.getByTestId('hud-jump-autonomy');
            if(!mobile) {
                await autonomy.focus();
                await page.keyboard.press('Enter');
            } else await click(autonomy);
            const settings=page.getByTestId('settings-drawer');
            await settings.waitFor();
            const ai=settings.getByTestId('settings-ai-section');
            await ai.waitFor();
            await page.waitForFunction(()=>document.activeElement?.id==='settings-ai-heading');
            await withinViewport(ai);
            assert.ok(await ai.locator('input[type="checkbox"], [role="switch"]').count()>=3);
            if(!early) {
                const aiState=ai.getByTestId('ai-autonomy-settings');
                await aiState.locator('[data-autonomy-mode="planning_off"]').waitFor();
                const local=aiState.getByTestId('ai-control-localFactionPlannerEnabled');
                const world=aiState.getByTestId('ai-control-worldAutonomyEnabled');
                const external=aiState.getByTestId('ai-control-llmStrategyEnabled');
                await local.waitFor({timeout:5000});
                await world.waitFor({timeout:5000});
                await external.waitFor({timeout:5000});
                const descriptions=await aiState.locator('input[role="switch"]').evaluateAll(inputs=>inputs.map(input=>{
                    const description=input.getAttribute('aria-describedby');
                    return {named: Boolean(input.getAttribute('aria-label')), described: Boolean(description && document.getElementById(description)?.textContent?.trim())};
                }));
                assert.deepEqual(descriptions,[{named:true,described:true},{named:true,described:true},{named:true,described:true}]);
                assert.equal(await local.isChecked(),false);
                assert.equal(await world.isChecked(),false);
                assert.equal(await external.isChecked(),false);
                if(mobile) await click(local); else {await local.focus(); await page.keyboard.press('Space');}
                await aiState.locator('[data-autonomy-mode="local_only"]').waitFor();
                assert.equal(await local.isChecked(),true);
                assert.equal(await world.isChecked(),false);
                assert.equal(await external.isChecked(),false);
            }
            proofs.settings={actions:2,anchored:true,independentControls:!early};
            await snap('ai-settings');
            if(mobile) await click(settings.getByRole('button',{name:/close|关闭/i}).first());
            else await page.keyboard.press('Escape');
            await settings.waitFor({state:'hidden'});
            if(!mobile) await page.waitForFunction(()=>document.activeElement?.getAttribute('data-testid')==='hud-jump-autonomy');

            const directory=page.getByTestId('hud-town-directory');
            await click(directory.locator('summary'));
            const town=directory.getByRole('button').first();
            await town.waitFor();
            const id=(await town.getAttribute('data-testid')).replace('hud-inspect-town-','');
            await click(town);
            const inspector=page.getByTestId('site-detail-panel');
            await inspector.waitFor();
            await withinViewport(inspector);
            assert.equal(await inspector.evaluate(node=>node===document.activeElement),true);
            await page.getByTestId('civilian-provision').waitFor();
            proofs.town={actions:3,realSiteId:id,liveSupplies:true};
            await snap('town-inspection');
            if(!mobile) {
                await page.keyboard.press('Escape');
                await inspector.waitFor({state:'hidden'});
                assert.ok(await page.getByTestId('map-runtime-webgl3d').evaluate(node=>node===document.activeElement));
                assert.equal(await page.getByTestId('paused-banner').isVisible(),false);
                await page.keyboard.press('Space');
                await page.getByTestId('paused-banner').waitFor();
                await page.keyboard.press('Space');
                await page.getByTestId('paused-banner').waitFor({state:'hidden'});
                proofs.neutralMapSpaceClocks=true;
                await page.keyboard.press('k');
                await page.waitForFunction(()=>document.querySelector('[data-testid="right-command-drawer"]').getAttribute('aria-hidden')==='false');
                proofs.commandShortcutK=true;
            }
            assert.deepEqual(errors,[]);
            evidence.push({caseId,lang,layout,mobile,viewport,proofs,errors,passed:true});
        } catch(error) {
            await snap('error').catch(()=>{});
            evidence.push({caseId,lang,layout,mobile,viewport,errors,passed:false,failure:String(error.stack??error)});
        } finally {await context.close();}
        await writeFile(resolve(caseOut,'result.json'),JSON.stringify(evidence.at(-1),null,2));
    }
    await writeFile(resolve(out,summaryName),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence,null,2));
    assert.deepEqual(evidence.map(item=>item.caseId),cases.map(item=>item.caseId));
    assert.deepEqual(evidence.filter(item=>!item.passed).map(item=>item.caseId),[],
        'One or more P8 cases failed. See the case-specific result.json and screenshots.');
} finally {await browser.close();}
