import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const url = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5266/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out = resolve(process.argv[2] ?? '.codex/p7-civic-objectives-1217');
const state = new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{ name:'Amber',isHuman:true },{ name:'Bayside',isHuman:true }],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.SILICON,frontierFounding:true,pixelSandbox:true,
    }));
state.aiControls = { worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false };
state.diplomaticTies={...state.diplomaticTies,
    faction_1:{...state.diplomaticTies.faction_1,faction_2:{type:'TRADE_AGREEMENT'}},
    faction_2:{...state.diplomaticTies.faction_2,faction_1:{type:'TRADE_AGREEMENT'}}};

function save(language) {
    const payload=buildSavePayload({state:{game:{game:state}},language});
    return {id:'slot_1',name:'Civil treaty objective fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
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
const records=[];
const cases=[{language:'zh',viewport:{width:1440,height:900},mobile:false},{language:'en',viewport:{width:390,height:844},mobile:true}];
try {
    for(const {language,viewport,mobile} of cases) {
        const context=await browser.newContext({viewport,hasTouch:mobile});
        const errors=[];
        let page;
        try {
            await context.route('**/*',route=>{
                const request=new URL(route.request().url());
                if(request.origin!==url.origin) return route.abort('blockedbyclient');
                if(request.pathname==='/civic-treaty-fixture-seed') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                if(request.pathname.endsWith('/api/mp/status')) return route.fulfill({json:{ok:false}});
                if(request.pathname.endsWith('/api/llm/openai')) return route.fulfill({json:{data:[]}});
                return route.continue();
            });
            page=await context.newPage();
            page.on('pageerror',err=>errors.push(String(err)));
            await page.goto(new URL('/civic-treaty-fixture-seed',url).href);
            await page.evaluate(async ({language,slot})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',language);
                const open=indexedDB.open('silicon-hegemony-saves',1);
                open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
                const db=await new Promise((done,fail)=>{open.onsuccess=()=>done(open.result);open.onerror=()=>fail(open.error);});
                await new Promise((done,fail)=>{
                    const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=done;tx.onerror=()=>fail(tx.error);
                });db.close();
            },{language,slot:save(language)});
            await page.addInitScript(()=>{window.__siliconHegemonySuspendAiSchedulerForTest=true;});
            await page.goto(url.href,{waitUntil:'domcontentloaded'});
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,{},{timeout:35000});


            const openTrade = async () => {
                const relations=page.getByTestId('diplomacy-subtab-relations');
                if (!(await relations.isVisible())) await page.getByTestId('rail-tab-diplomacy').click();
                const row=page.getByTestId('civic-trade-policy');
                if (!(await row.isVisible())) await relations.click();
                await row.waitFor();
                const history=row.getByTestId('civic-trade-timeline');
                if (await history.getAttribute('open')===null) {
                    const toggle=history.locator('summary');
                    if(mobile) await toggle.tap(); else await toggle.press('Space');
                }
                return {row,history};
            };
            const clock = () => page.evaluate(()=>JSON.parse(window.render_game_to_text()).simulationTimeMs);
            const rate = name => page.getByRole('button',{name,exact:true}).click();
            const {row,history}=await openTrade();
            await history.getByTestId('civic-trade-history-empty').waitFor();
            const nodes=status=>history.getByTestId('civic-trade-history-row').and(history.locator('[data-status="'+status+'"]'));
            const patternPause = language==='en'?/^Pause trade income · Bayside$/:/^暂停贸易红利 · Bayside$/;
            const patternResume = language==='en'?/^Resume our trade income · Bayside$/:/^恢复本方贸易红利 · Bayside$/;
            const pauseButton=row.getByRole('button',{name:patternPause});
            const resumeButton=row.getByRole('button',{name:patternResume});
            if(mobile) await pauseButton.tap(); else await pauseButton.press('Enter');
            await nodes('active').waitFor();
            assert.match(await nodes('active').textContent(),/Amber.*Bayside/);
            const firstStart=Number(await nodes('active').getAttribute('data-began'));
            const firstEnd=Number(await nodes('active').getAttribute('data-intended-end'));
            assert.equal(firstEnd-firstStart,90000);
            await rate('4x');
            await page.waitForFunction(a=>JSON.parse(window.render_game_to_text()).simulationTimeMs>a+4500,firstStart);
            await page.locator('button[value="pause"]').first().click();
            if(mobile) await resumeButton.tap(); else await resumeButton.press('Space');
            const withdrawn=nodes('withdrawn');
            await withdrawn.waitFor();
            const withdrawnAt=Number(await withdrawn.getAttribute('data-ended'));
            assert.ok(withdrawnAt>firstStart&&withdrawnAt<firstEnd);
            assert.match(await withdrawn.textContent(),/withdrew|提前撤回/);
            if(mobile) await pauseButton.tap(); else await pauseButton.press('Enter');
            const active=nodes('active');
            await active.waitFor();
            const secondStart=Number(await active.getAttribute('data-began'));
            const secondEnd=Number(await active.getAttribute('data-intended-end'));
            assert.equal(secondEnd-secondStart,90000);
            assert.ok(secondStart>=withdrawnAt);
            const beforeSave=await clock();
            await page.getByTestId('open-settings-btn').click();
            const settings=page.getByTestId('settings-drawer');
            await settings.getByRole('button',{name:language==='en'?'Save Game':'保存游戏',exact:true}).click();
            await page.getByTestId('save-slot-slot_2').getByRole('button',{name:language==='en'?'Save':'保存',exact:true}).click();
            await page.getByTestId('save-slot-slot_2').waitFor({state:'hidden'});
            await settings.getByRole('button',{name:language==='en'?'Load Game':'读取游戏',exact:true}).click();
            await page.getByTestId('save-slot-slot_2').getByRole('button',{name:language==='en'?'Load':'读取',exact:true}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready);
            if(await settings.isVisible()) { await page.keyboard.press('Escape'); await settings.waitFor({state:'hidden'}); }
            await openTrade();
            await active.waitFor();
            await withdrawn.waitFor();
            assert.equal(Number(await active.getAttribute('data-intended-end')),secondEnd);
            assert.equal(Number(await withdrawn.getAttribute('data-ended')),withdrawnAt);
            assert.equal(await clock(),beforeSave);
            await rate('4x');
            const expired=nodes('expired');
            await expired.waitFor({timeout:60000});
            await page.locator('button[value="pause"]').first().click();
            assert.equal(Number(await expired.getAttribute('data-ended')),secondEnd);
            assert.match(await expired.textContent(),/expired|自动结束/i);
            const chronology=await history.getByTestId('civic-trade-history-row').evaluateAll(els=>els.map(el=>el.dataset.status));
            assert.deepEqual(chronology,['expired','withdrawn']);
            const bounds=await history.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right}));
            assert.ok(bounds.left>=0&&bounds.right<=viewport.width&&bounds.scroll<=bounds.width+2,JSON.stringify(bounds));
            assert.match(await history.textContent(),/cargo|freight|货运/i);
            assert.deepEqual(errors,[]);
            const worker=await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools.read().actionClock.source);
            assert.equal(worker,'worker');
            await history.screenshot({path:resolve(out,language+'-trade-objective-timeline.png')});
            records.push({language,mobile,worker,firstStart,firstEnd,withdrawnAt,secondStart,secondEnd,restoredSavedStates:true,
                chronology,pageErrors:errors});
        } catch(error) {
            await page.screenshot({path:resolve(out,language+'-error.png')}).catch(()=>{});
            console.error(await page.getByTestId('civic-trade-policy').allTextContents().catch(()=>[]));
            throw error;
        } finally { await context.close(); }
    }
    await writeFile(resolve(out,'p7-trade-objective-browser.json'),JSON.stringify(records,null,2));
    console.log(JSON.stringify(records,null,2));
} finally { await browser.close(); }
