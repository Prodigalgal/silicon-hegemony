import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const url = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5262/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out = resolve(process.argv[2] ?? '.codex/p2-civic-research-1217');
const faction = 'faction_1';
const state = new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{ name:'Harbor',isHuman:true },{ name:'Hill',isHuman:false }],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.SILICON,frontierFounding:true,pixelSandbox:true,
    }));
state.aiControls = { worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false };
state.factions[faction].technology.progressByTechnologyId.smart_grid=63;
function save(language) {
    const payload=buildSavePayload({state:{game:{game:state}},language});
    return {id:'slot_1',name:'Civic research fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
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
                if(request.pathname==='/civic-research-fixture-seed') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                if(request.pathname.endsWith('/api/mp/status')) return route.fulfill({json:{ok:false}});
                if(request.pathname.endsWith('/api/llm/openai')) return route.fulfill({json:{data:[]}});
                return route.continue();
            });
            page=await context.newPage();
            page.on('pageerror',err=>errors.push(String(err)));
            await page.goto(new URL('/civic-research-fixture-seed',url).href);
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

            const setSpeed = value => page.locator('button[value="'+value+'"]').first().click();
            const sim = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
            await setSpeed('pause');
            await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).isPaused);
            const openResearch = async () => {
                const rail=page.getByTestId('rail-tab-faction');
                const sub=page.getByTestId('faction-subtab-research');
                if (!(await sub.isVisible())) await rail.click();
                if (!(await page.getByTestId('civilian-technology-tree').isVisible())) await sub.click();
                return page.getByTestId('civilian-technology-tree');
            };
            const tree=await openResearch();
            const ids=['civic_materials_standards','modular_city_services','smart_grid','automated_logistics','ai_command_assist','semiconductor_fabrication','crisis_diplomacy'];
            for (const id of ids) await tree.getByTestId('civil-tech-'+id).waitFor();
            assert.equal(await tree.locator('h4').count(),4);
            const materials = tree.getByTestId('civil-tech-civic_materials_standards');
            await materials.click();
            const facilityDetails = tree.getByTestId('civic-tech-facilities');
            await facilityDetails.waitFor();
            const facilityLockText = await facilityDetails.textContent();
            assert.match(facilityLockText, language === 'en' ? /Masonry Kiln.*Quarry/ : /砖石窑.*采石场/);
            assert.equal(await tree.getByTestId('civil-tech-detail').getByRole('button', { name: /^(Start research|开始研究)$/ }).count(), 0);
            await page.screenshot({path:resolve(out,language+'-facility-lock.png')});
            const logistics = tree.getByTestId('civil-tech-automated_logistics');
            const smart = tree.getByTestId('civil-tech-smart_grid');
            if (mobile) await logistics.tap(); else await logistics.press('Space');
            await tree.getByTestId('civil-tech-lock').waitFor();
            assert.equal((await sim()).isPaused,true);
            const bound=await tree.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right}));
            assert.ok(bound.left>=0&&bound.right<=viewport.width&&bound.scroll<=bound.width+2,JSON.stringify(bound));
            await tree.getByTestId('civil-tech-from-smart_grid').click();
            await smart.and(tree.locator('[aria-expanded="true"]')).waitFor();
            assert.equal(await smart.evaluate(el=>el===document.activeElement),true);
            const techDetails=tree.getByTestId('civil-tech-detail');
            assert.match(await techDetails.textContent(), /95/);
            const start = techDetails.getByRole('button',{name:language==='en'?'Start research':'开始研究',exact:true});
            if(mobile) await start.tap(); else await start.press('Enter');
            const progress=tree.getByTestId('civil-tech-progress');
            await progress.waitFor();
            const seen=Number(await progress.getAttribute('value'));
            assert.ok(seen > 0 && seen < 100);
            await tree.getByTestId('civil-tech-modular_city_services').click();
            await tree.getByTestId('civil-tech-waiting').waitFor();
            await page.screenshot({path:resolve(out,language+'-current.png')});
            await page.getByTestId('open-settings-btn').click();
            const settings=page.getByTestId('settings-drawer');
            await settings.getByRole('button',{name:language==='en'?'Save Game':'保存游戏',exact:true}).click();
            await page.getByTestId('save-slot-slot_2').getByRole('button',{name:language==='en'?'Save':'保存',exact:true}).click();
            await page.getByTestId('save-slot-slot_2').waitFor({state:'hidden'});
            await settings.getByRole('button',{name:language==='en'?'Load Game':'读取游戏',exact:true}).click();
            const slot=page.getByTestId('save-slot-slot_2');
            const summary=await slot.getByTestId('save-research-summary').textContent();
            assert.match(summary,new RegExp(seen+'%'));
            assert.match(summary,/Smart Grid|电网/);
            await page.screenshot({path:resolve(out,language+'-saved.png')});
            await slot.getByRole('button',{name:language==='en'?'Load':'读取',exact:true}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready);
            if(await settings.isVisible()) { await page.keyboard.press('Escape'); await settings.waitFor({state:'hidden'}); }
            await openResearch();
            await progress.waitFor();
            assert.equal(Number(await progress.getAttribute('value')),seen);
            await logistics.click();
            await tree.getByTestId('civil-tech-lock').waitFor();
            await setSpeed('4');
            await page.waitForFunction(before=>Number(document.querySelector('[data-testid="civil-tech-progress"]')?.value)>before,
                seen,{timeout:20000});
            const advanced=Number(await progress.getAttribute('value'));
            assert.ok(advanced>seen);
            await setSpeed('pause');
            assert.deepEqual(errors,[]);
            records.push({language,mobile,workerReady:true,nodes:ids,branches:4,edges:2,savedProgress:seen,liveAdvancedProgress:advanced,
                civicFacilityLock:facilityLockText,lockedDependent:'automated_logistics',busyNondependent:'modular_city_services',summary,pageErrors:errors});
        } catch(error) {
            await page.screenshot({path:resolve(out,language+'-error.png')}).catch(()=>{});
            console.error(await page.locator('body').innerText().then(text=>text.slice(-2700)).catch(()=>''));
            throw error;
        } finally { await context.close(); }
    }
    await writeFile(resolve(out,'p2-browser-report.json'),JSON.stringify(records,null,2));
    console.log(JSON.stringify(records,null,2));
} finally { await browser.close(); }
