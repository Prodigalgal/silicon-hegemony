import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { offsetInPlane } from '../../silicon-hegemony-core/src/game/battlefield/navigation/planarCourse.js';
import { previewCivicSite } from '../../silicon-hegemony-core/src/engine/realtime/civilSandboxPlacement.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { querySovereigntyAtPlane } from '../../silicon-hegemony-core/src/game/sovereignty/sovereigntyField.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

import { quoteCivicUnitPlacement } from '../../silicon-hegemony-core/src/engine/realtime/civicUnitPlacement.js';

const url = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5272/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out = resolve(process.argv[2] ?? '.codex/p9-civic-audio-1217');
const FACTION='faction_1';
const state=new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{name:'Harbor',isHuman:true},{name:'Hill',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',
        regionCount:44,startingEra:ERA_IDS.SILICON,frontierFounding:true,pixelSandbox:true,
    }));
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
state.factions[FACTION].money=9600;
state.factions[FACTION].technology.progressByTechnologyId.smart_grid=92;
const city=Object.values(state.worldSites.byId).find(site=>site.kind===SITE.CITY&&site.ownerFactionId===FACTION);
const center=[city.planeX,city.planeY];
const stock=state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[city.regionId]].storage;
Object.assign(stock,{metal:150,industrial_materials:240,wood:240,fuel:40,stone:170,masonry:150});
const roleQuote=(role,p,count=2,spreadMetres=8)=>quoteCivicUnitPlacement(state,FACTION,p,{unitRole:role,count,spreadMetres});
const nearby=(radiusList, test)=>{
    for(const distance of radiusList) for(let index=0;index<32;index++) {
        const point=offsetInPlane(center,Math.PI*index/16,distance);
        if(test(point))return point;
    }
    return null;
};
const unitRadius=[44,35,27,21,16];
const medic=nearby(unitRadius,p=>roleQuote(ROLE.MEDIC,p).count===2);
const facility=nearby([55,49,42,35,27,21],p=>querySovereigntyAtPlane(state,...p).ownerFactionId===FACTION
    && previewCivicSite(state,{buildingType:SITE.GRANARY,placementMode:'challenge'},FACTION,p).ok);
assert.ok(medic&&facility,JSON.stringify({medic,facility}));
function save(language) {
    const payload=buildSavePayload({state:{game:{game:state}},language});
    return {id:'slot_1',name:'Civic audio authority fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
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


const cases=[['zh',{width:1440,height:900},false],['en',{width:390,height:844},true]];
const evidence=[];
try {
    for(const [lang,viewport,mobile] of cases.filter(([lang])=>!process.env.P9_CASE || process.env.P9_CASE===lang)) {
        const context=await browser.newContext({viewport,hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
        const errors=[];
        const page=await context.newPage();
        const snap=name=>page.screenshot({path:resolve(out,lang+'-'+name+'.png')});
        try {
            await context.route('**/*',route=>{
                const destination=new URL(route.request().url());
                if(destination.origin!==url.origin || destination.pathname.includes('/api/'))return route.abort('blockedbyclient');
                if(destination.pathname==='/p9-civic-audio-fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                return route.continue();
            });
            await context.routeWebSocket('**/*',socket=>socket.close());
            page.on('pageerror',error=>errors.push(String(error)));
            await page.goto(new URL('/p9-civic-audio-fixture',url).href);
            await page.evaluate(async ({lang,slot})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',lang);
                const open=indexedDB.open('silicon-hegemony-saves',1);
                open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
                const db=await new Promise((done,fail)=>{open.onsuccess=()=>done(open.result);open.onerror=()=>fail(open.error);});
                await new Promise((done,fail)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=done;tx.onerror=()=>fail(tx.error);});db.close();
            },{lang,slot:save(lang)});
            await page.addInitScript(()=>{
                window.__siliconHegemonySuspendAiSchedulerForTest=true;
                // A passive branch off the actual final output into an analyser. Never inserts
                // a source, changes app gain, resumes the AudioContext, or routes user's OS audio.
                const nc=AudioNode.prototype.connect, np=AudioParam.prototype.setValueAtTime;
                const ns=OscillatorNode.prototype.start, params=new WeakMap(), mixes=new Map();
                const recorded={notes:[],samples:[]};
                AudioParam.prototype.setValueAtTime=function(value, at) {
                    params.set(this,value);
                    return np.call(this,value,at);
                };
                OscillatorNode.prototype.start=function(...args) {
                    recorded.notes.push({hz:params.get(this.frequency) ?? this.frequency.value,
                        at:performance.now(), state:this.context.state });
                    return ns.apply(this,args);
                };
                AudioNode.prototype.connect=function(destination,...args) {
                    const result=nc.call(this,destination,...args);
                    const ctx=this.context;
                    if (destination===ctx.destination) {
                        let mix=mixes.get(ctx);
                        if (!mix) {
                            const analyser=ctx.createAnalyser();
                            analyser.fftSize=1024;
                            mix={analyser, data:new Float32Array(analyser.fftSize), sources:new WeakSet()};
                            mixes.set(ctx,mix);
                        }
                        if (!mix.sources.has(this)) {
                            mix.sources.add(this);
                            nc.call(this,mix.analyser);
                        }
                    }
                    return result;
                };
                setInterval(()=>{
                    if (!mixes.size) return;
                    let peak=0,rms=0,running=0;
                    for(const [ctx,mix] of mixes) {
                        if(ctx.state!=='running') continue;
                        running++;
                        mix.analyser.getFloatTimeDomainData(mix.data);
                        let square=0;
                        for(const sample of mix.data) {
                            peak=Math.max(peak,Math.abs(sample));
                            square+=sample*sample;
                        }
                        rms=Math.max(rms,Math.sqrt(square/mix.data.length));
                    }
                    recorded.samples.push({at:performance.now(),peak,rms,running});
                    if(recorded.samples.length>7500) recorded.samples.shift();
                },12);
                window.__civicAudioReadout=recorded;
            });
            await page.goto(url.href);
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:35000});
            if(await page.getByTestId('right-command-drawer').getAttribute('aria-hidden')==='false') await page.getByTestId('right-drawer-collapse-btn').click();
            await page.getByTestId('sandbox-toolbar-expand-btn').click();

            const toolbar=page.getByTestId('sandbox-toolbar');
            const click=loc=>mobile?loc.tap():loc.click();
            const pickCount=toolbar.locator('.game-sandbox-count-button[value="2"]');
            const muteButton=page.getByTestId('toggle-mute-btn');
            const receipt=()=>page.evaluate(()=>JSON.parse(window.render_game_to_text()).latestCivicSandboxToolOutcome);
            const mark=()=>page.evaluate(()=>performance.now());
            const read=since=>page.evaluate(after=>{
                const readout=window.__civicAudioReadout;
                const samples=readout.samples.filter(sample=>sample.at>=after);
                return {freqs:readout.notes.filter(note=>note.at>=after).map(note=>note.hz),
                    peak:Math.max(0,...samples.map(s=>s.peak)),rms:Math.max(0,...samples.map(s=>s.rms)),
                    samples:samples.length,running:samples.some(s=>s.running>0)};
            },since);
            const idle=()=>page.waitForTimeout(420);
            const beforeGate=async()=>{await idle();return mark();};
            const after=async(action,ok,previous=null)=>{
                await page.waitForFunction(({action,ok,previous})=>{
                    const row=JSON.parse(window.render_game_to_text()).latestCivicSandboxToolOutcome;
                    return row?.action===action&&row.ok===ok&&JSON.stringify(row)!==previous;
                },{action,ok,previous:JSON.stringify(previous)},{timeout:12000});
                return receipt();
            };
            const focusPoint=async([x,y])=>{
                await page.evaluate(([x,y])=>{
                    const camera=window.__siliconHegemonyMapSandboxTools;
                    for(let i=0;i<6;i++) camera.zoomByPercent(100);
                    camera.focusPlane(x,y);
                },[x,y]);
                await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).zoomPercent>=2600,null,{timeout:16000});
                await page.waitForTimeout(600);
                const box=await page.locator('[data-testid="map-runtime-webgl3d"] canvas').first().boundingBox();
                const pos={x:box.x+box.width/2,y:box.y+box.height/2};
                assert.ok(await page.evaluate(({x,y})=>Boolean(document.elementFromPoint(x,y)?.closest('[data-testid="map-runtime-webgl3d"]')),pos));
                if(!mobile) await page.mouse.move(pos.x,pos.y);
                return pos;
            };
            const place=p=>mobile?page.touchscreen.tap(p.x,p.y):page.mouse.click(p.x,p.y);
            await click(toolbar.getByRole('button',{name:lang==='en'?'Paid civic':'计费民生',exact:true}));
            await click(toolbar.getByTestId('sandbox-placement-continuous'));
            await click(pickCount);
            await click(toolbar.getByTestId('sandbox-tool-unit:'+ROLE.MEDIC));
            if(mobile) await toolbar.getByTestId('sandbox-civic-compact').waitFor();
            const medPoint=await focusPoint(medic);
            if(!mobile) await toolbar.locator('[data-count="2"][data-valid="true"]').waitFor();
            const acceptedSince=await beforeGate();
            await place(medPoint);
            const accepted=await after('place_unit',true);
            assert.equal(accepted.count,2);
            assert.equal(accepted.cost,560);
            await idle();
            const acceptedWave=await read(acceptedSince);
            assert.ok(acceptedWave.running && acceptedWave.peak>.0004 && acceptedWave.rms>.0001,JSON.stringify(acceptedWave));
            assert.deepEqual(acceptedWave.freqs,[520,780]);
            console.log(lang,'accepted',JSON.stringify(acceptedWave));

            const refusedSince=await beforeGate();
            await place(medPoint);
            const refused=await after('place_unit',false,accepted);
            assert.equal(refused.cost,0);
            await idle();
            const refusedWave=await read(refusedSince);
            assert.ok(refusedWave.peak>.0003 && refusedWave.rms>.0001,JSON.stringify(refusedWave));
            assert.ok(refusedWave.freqs.length===1 && refusedWave.freqs[0]===365,JSON.stringify(refusedWave));
            console.log(lang,'denied',JSON.stringify(refusedWave));

            // Same authority, different admitted tool. The second denial must still reach the game silently.
            await click(muteButton);
            if(mobile) await click(toolbar.getByTestId('sandbox-civic-adjust'));
            await click(toolbar.getByRole('button',{name:lang==='en'?'Civic facilities':'民用设施',exact:true}));
            await click(toolbar.getByTestId('sandbox-tool-site:'+SITE.GRANARY));
            if(mobile) await toolbar.getByTestId('sandbox-civic-compact').waitFor();
            const sitePoint=await focusPoint(facility);
            const mutedSince=await beforeGate();
            await place(sitePoint);
            const mutedReceipt=await after('place_site',false,refused);
            assert.equal(mutedReceipt.cost,0);
            await page.waitForTimeout(660);
            const mutedWave=await read(mutedSince);
            assert.ok(mutedWave.running && mutedWave.samples>8 && mutedWave.peak<=1e-5,JSON.stringify(mutedWave));
            console.log(lang,'muted',JSON.stringify(mutedWave));
            await click(muteButton);
            if(mobile) await click(toolbar.getByTestId('sandbox-cancel-tool'));
            else await page.keyboard.press('Escape');
            const notification=page.locator('.MuiSnackbar-root');
            const dismiss=notification.getByRole('button',{name:'Close',exact:true});
            const clearNotice=async()=>{
                if(!mobile) await page.mouse.move(30,320);
                if(await dismiss.isVisible()) {
                    try { await (mobile?dismiss.tap({timeout:950}):dismiss.click({timeout:950})); }
                    catch (error) { if(error.name!=='TimeoutError') throw error; }
                }
                await notification.waitFor({state:'hidden',timeout:14000});
            };
            await clearNotice();
            const overview=page.getByTestId('rail-tab-overview');
            await click(overview);
            await click(page.getByTestId('hud-jump-research'));
            const tree=page.getByTestId('civilian-technology-tree');
            await click(tree.getByTestId('civil-tech-smart_grid'));
            const start=tree.getByTestId('civil-tech-detail').getByRole('button',
                {name:lang==='en'?'Start research':'开始研究',exact:true});
            await click(start);
            const progress=tree.getByTestId('civil-tech-progress');
            await progress.waitFor();
            const baseline=Number(await progress.getAttribute('value'));
            assert.ok(baseline>=95 && baseline<100,JSON.stringify({baseline}));
            const progressState=tree.locator('li[data-status="completed"]').filter({has:page.getByTestId('civil-tech-smart_grid')});
            await clearNotice();
            const startClock=await beforeGate();
            await click(page.locator('button[value="1"]').first());
            await progressState.waitFor({timeout:40000});
            const eventTime=await page.evaluate(()=>JSON.parse(window.render_game_to_text()).simulationTimeMs);
            await page.waitForFunction(after=>window.__civicAudioReadout.notes.some(note=>note.at>=after&&note.hz===840),
                startClock,{timeout:4500}).catch(async error=>{
                    // If simulation completed without a sound, inspect the normal Chronicle route
                    // to distinguish missing world-event propagation from a missing playback.
                    if(await overview.isVisible()) {
                        await click(overview);
                        const chronicle=page.getByTestId('hud-jump-chronicle');
                        if(await chronicle.isVisible()) {
                            await click(chronicle);
                            const text=await page.getByTestId('right-command-drawer').innerText();
                            console.log(lang,'chronicle excerpts',text.split('\n')
                                .filter(line=>/smart.grid|电网|科技|Research/i.test(line)).slice(0,12));
                        }
                    }
                    throw error;
                });
            const noteAt=await page.evaluate(after=>window.__civicAudioReadout.notes.find(note=>note.at>=after&&note.hz===840).at,startClock);
            await page.waitForTimeout(240);
            const researchWave=await read(noteAt);
            assert.equal(researchWave.freqs.filter(hz=>hz===840).length,1,JSON.stringify(researchWave));
            assert.ok(researchWave.peak>.0003 && researchWave.rms>.0001,JSON.stringify(researchWave));
            console.log(lang,'research',JSON.stringify(researchWave));

            const afterCue=await mark();
            await click(page.locator('button[value="pause"]').first());
            await page.getByTestId('paused-banner').waitFor();
            const pausedAt=await page.evaluate(()=>JSON.parse(window.render_game_to_text()).simulationTimeMs);
            assert.ok(pausedAt-eventTime<3500,JSON.stringify({pausedAt,eventTime}));
            await snap('research-cue');
            await idle();
            await click(page.locator('button[value="1"]').first());
            await page.getByTestId('paused-banner').waitFor({state:'hidden'});
            await page.waitForTimeout(1600);
            const resumeWave=await read(afterCue);
            assert.equal(resumeWave.freqs.filter(hz=>hz===840).length,0);
            const worker=await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools.read().actionClock.source);
            assert.equal(worker,'worker');
            assert.deepEqual(errors,[]);
            evidence.push({lang,mobile,acceptedWave,refusedWave,mutedWave,
                research:{id:'smart_grid',baseline,eventTime,pausedAt,wave:researchWave,resumeReplay:0},
                worker,errors});
        } catch(error) {
            await snap('error').catch(()=>{});
            console.log(JSON.stringify({lang,error:String(error),audio:await page.evaluate(()=>({
                notes:window.__civicAudioReadout?.notes.slice(-25),
                samples:window.__civicAudioReadout?.samples.slice(-5),
                receipt:JSON.parse(window.render_game_to_text?.()??'{}').latestCivicSandboxToolOutcome,
                clock:JSON.parse(window.render_game_to_text?.()??'{}').simulationTimeMs,
                research:document.querySelector('[data-testid="civil-tech-smart_grid"]')?.closest('li')?.dataset.status,
            }),null).catch(()=>null)}));
            throw error;
        } finally {await context.close();}
    }
    const tag=process.env.P9_CASE?'-'+process.env.P9_CASE:'';
    await writeFile(resolve(out,'p9-civic-audio'+tag+'.json'),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence,null,2));
} finally {await browser.close();}
