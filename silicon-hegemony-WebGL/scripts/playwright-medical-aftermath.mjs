// Run from WebGL after building/starting Next locally. The temporary browser profile has only a synthetic save.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { SOVEREIGNTY_W, SOVEREIGNTY_H, withSandboxTerrainEdits } from '../../silicon-hegemony-core/src/game/sovereignty/sovereigntyRaster.js';
import { ensureBattlefieldSimulation } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { ensureFactionTransportFleet } from '../../silicon-hegemony-core/src/game/battlefield/transportFleet.js';
import { flushMedicalStateWrites } from '../../silicon-hegemony-core/src/game/battlefield/simulation/medicalService.js';
import { LIMB_INJURY, recordMedicalTrauma } from '../../silicon-hegemony-core/src/game/battlefield/simulation/medicalWounds.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const baseUrl = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5198/silicon-hegemony');
assert.ok(['127.0.0.1', 'localhost'].includes(baseUrl.hostname), 'Use a local production server');
const out = resolve(process.argv[2] ?? '.codex/medical-aftermath');
const FACTION = 'faction_1';
const STRETCHER = process.env.MEDICAL_STRETCHER === '1';
const CIVIC = process.env.CIVIC_PROGRESSION === '1';
const POWER_ONLY = process.env.CIVIC_POWER_ONLY === '1';
const TRADE_ONLY = process.env.CIVIC_TRADE_ONLY === '1';
const PRESENTATION_ONLY = process.env.MEDICAL_PRESENTATION_ONLY === '1';
const PRESENTATION = PRESENTATION_ONLY || process.env.MEDICAL_PRESENTATION === '1';
const RECOVERY_ONLY = process.env.MEDICAL_LIGHT_DUTY === '1';

function createFixture() {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([{ name: '蓝穹', isHuman: true }, { name: '赤铁', isHuman: false }], {
        startMode: 'PROCEDURAL_CAMPAIGN', mapSeed: 'MOTOR-POOL-LOOP-01', archetype: 'continental', regionCount: 44,
        startingEra: ERA_IDS.MODERN, frontierFounding: true, pixelSandbox: true,
    }));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    if (TRADE_ONLY) state.diplomaticTies = { ...state.diplomaticTies,
        [FACTION]: { faction_2: { type:'TRADE_AGREEMENT' } },
        faction_2: { [FACTION]: { type:'TRADE_AGREEMENT' } },
    };
    const sim = ensureBattlefieldSimulation(state);
    const city = Object.values(state.worldSites.byId).find(s => s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === FACTION);
    const gx = Math.floor((city.planeX + 0.035) * SOVEREIGNTY_W) + 6, gy = Math.floor(city.planeY * SOVEREIGNTY_H) + 7;
    const coords = (x, y) => [(gx + x + 0.5) / SOVEREIGNTY_W, (gy + y + 0.5) / SOVEREIGNTY_H];
    const ground = {};
    for (let y = -4; y <= 4; y++) for (let x = -6; x <= 12; x++) ground[(gy + y) * SOVEREIGNTY_W + gx + x] = { kind: 'land', regionId: city.regionId };
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, ground);
    const site = (id, kind, x, y) => {
        const [planeX, planeY] = coords(x, y);
        return { id, kind, name: id, ownerFactionId: FACTION, regionId: city.regionId,
            planeX, planeY, level: 1, hp: 325, maxHp: 325, status: 'operational' };
    };
    const clinic = site('试验医院', WORLD_SITE_KINDS.HOSPITAL, 8, 0);
    const yard = site('试验车库', WORLD_SITE_KINDS.MOTOR_POOL, -2, -1);
    Object.assign(state.worldSites.byId, { [clinic.id]: clinic, [yard.id]: yard });
    if (POWER_ONLY) {
        for (const [id,x] of [['验证发电甲站',3],['验证发电乙站',7]]) {
            state.worldSites.byId[id] = { ...site(id,WORLD_SITE_KINDS.POWER_PLANT,x,-3), eraTier:3 };
        }
    }
    state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
    assert.ok(sim.buildTransportVehicle(state, FACTION, 'road', { immediate: true, chargeCost: false }).ok);
    ensureFactionTransportFleet(sim, FACTION).road.crewManaged = 1;
    function spawn(role, dx, dy) {
        const [x, y] = coords(dx, dy);
        const id = sim.spawnUnit({ factionId: FACTION, role, x, y, campaignMap: state.campaignMap, exactPosition: true, ignoreFactionLimit: true });
        assert.ok(id >= 0);
        sim.aliveIndices[sim.aliveListLen++] = id;
        return id;
    }
    const patient = spawn(ROLE.CIVILIAN, RECOVERY_ONLY ? 6.2 : 0, 0);
    if (RECOVERY_ONLY) {
        state.aiControls.worldAutonomyEnabled = true;
        const helper = spawn(ROLE.CIVILIAN, 6.1, 1.05);
        const record = (slot, missingLimbs) => ({ uid: sim.unitUid[slot], missingLimbs, stabilized: true,
            rehabilitated: true, fieldKit: 0, bleedPerSec: 0, recoveredAt: 0 });
        sim.medicalWoundsByUnit.set(patient, record(patient, LIMB_INJURY.LEFT_LEG));
        sim.medicalWoundsByUnit.set(helper, record(helper, LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG));
        sim.medicalHospitals.set(clinic.id, { nextStaffAt: 10000 });
        const payload = buildSavePayload({ state: { game: { game: state } }, language: 'zh' });
        return { slots: [{ id:'slot_1', name:'出院行动与登记实测', savedAt:payload.savedAt, summary:buildSaveSummary(payload.game),
            payloadVersion:payload.payloadVersion, payload }], authority: [], patientUid:sim.unitUid[patient], medicUid:sim.unitUid[helper] };
    }
    const medic = spawn(ROLE.MEDIC, 0.12, 0.09);
    if (STRETCHER) spawn(ROLE.MEDIC, -.14, .09);
    spawn(ROLE.CIVILIAN, -1.55, -1);
    sim.hp[patient] = sim.maxHp[patient] * 0.55;
    const wound = recordMedicalTrauma(sim, patient, sim.maxHp[patient] * 0.45);
    Object.assign(wound, { fieldKit: 0, requested: true, ...(STRETCHER ? { missingLimbs: LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG } : {}) });
    const getStorage = () => state.totalWarSandbox.settlements.byId['settlement:' + city.regionId].storage;
    Object.assign(getStorage(), { medicine:40, food:40, wood:40, fuel:10, ...(POWER_ONLY?{coal:5,industrial_materials:8}:{}) });
    sim.medicalHospitals.set(clinic.id, { nextStaffAt: 10000 });
    for (let frame = 0; frame < 120; frame++) {
        sim._fixedStep(0.05, state, { deferStateWrites: true });
        flushMedicalStateWrites(sim, state);
        if (sim.medicalResponders.get(medic)?.job?.phase === 'approach') break;
    }
    assert.equal(sim.getUnitDetailSnapshot(patient, state).medical.phase, 'medic_approaching');
    const save = (id, name) => {
        const payload = buildSavePayload({ state: { game: { game: state } }, language: 'zh' });
        return { id, name, savedAt: payload.savedAt, summary: buildSaveSummary(payload.game), payloadVersion: payload.payloadVersion, payload };
    };
    const slots = [save('slot_1', POWER_ONLY ? '民用发电 · 厂级派工' : TRADE_ONLY ? '民用贸易 · 协定收益' : '救护接力 · 分诊起点')];
    if (POWER_ONLY || TRADE_ONLY) return { slots, authority: [], patientUid: sim.unitUid[patient], medicUid: sim.unitUid[medic] };
    let presentationSlot;
    if (PRESENTATION) {
        const current = { ...wound };
        Object.assign(wound, { missingLimbs: LIMB_INJURY.LEFT_ARM, lastTraumaAt: sim.simTimeSec - .2,
            aidRequest: { sinceSec: sim.simTimeSec - 1.14, reason:'limb_injury' } });
        presentationSlot = save('slot_5', '救护表现 · 等待和应答');
        sim.medicalWoundsByUnit.set(patient,current);
    }
    const authority = new Set();
    for (let frame = 0; frame < 3400; frame++) {
        sim._fixedStep(0.05, state, { deferStateWrites: true });
        flushMedicalStateWrites(sim, state);
        const car = sim.convoys.find(c => c.purpose === 'medical_evacuation');
        if (car) authority.add(car.medicalStage);
        if (!STRETCHER && car?.medicalStage === 'unloading' && car.medicalArrived && sim.embarkedFerryId[patient] === car.id) break;
        if (STRETCHER) {
            if (slots.length === 1 && car?.medicalStage === 'boarding' && car.medicalStretcherTransfer?.phase === 'sliding') {
                slots.push(save('slot_2', '担架接力 · 装车'));
            }
            if (slots.length === 2 && car?.medicalStage === 'unloading' && car.medicalStretcherTransfer?.phase === 'sliding') {
                slots.push(save('slot_3', '担架接力 · 卸车'));
                break;
            }
        }
    }
    assert.ok(['pickup', 'boarding', 'drive', 'unloading'].every(phase => authority.has(phase)), JSON.stringify([...authority]));
    if (STRETCHER) {
        assert.equal(slots.length, 3);
        assert.equal(sim.getUnitDetailSnapshot(patient, state).medical.phase, 'vehicle_stretcher_unloading');
        for(let frame=0;frame<1000;frame++){
            sim._fixedStep(0.05,state,{deferStateWrites:true});
            flushMedicalStateWrites(sim,state);
            if (sim.getUnitDetailSnapshot(patient,state)?.medical?.phase === 'hospital_treatment') break;
        }
        assert.equal(sim.getUnitDetailSnapshot(patient,state).medical.phase,'hospital_treatment');
        slots.push(save('slot_4','担架接力 · 入院'));
    } else {
        assert.equal(sim.getUnitDetailSnapshot(patient, state).medical.phase, 'vehicle_evacuation');
        slots.push(save('slot_2', '救护接力 · 车辆抵达'));
    }
    if (presentationSlot) slots.push(presentationSlot);
    return { slots, authority: [...authority], patientUid: sim.unitUid[patient], medicUid: sim.unitUid[medic] };
}

const { slots, authority, patientUid, medicUid } = createFixture();
const folders = ['node_modules/playwright-core/.local-browsers', '../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome = process.env.CHROME_PATH ?? folders.filter(existsSync).flatMap(folder => readdirSync(folder).map(dir =>
    resolve(folder, dir, dir.startsWith('chromium_headless_shell-') ? 'chrome-headless-shell-win64/chrome-headless-shell.exe' : 'chrome-win64/chrome.exe')))
    .find(existsSync);
if (!chrome) process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
const { chromium } = await import('playwright');
const browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}),
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
const errors = [];
const observed = [];
try {
    await mkdir(out, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === baseUrl.origin && url.pathname === '/medical-fixture-seed') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
        if (url.origin === baseUrl.origin && url.pathname.endsWith('/api/mp/status')) return route.fulfill({ json: { ok: false } });
        if (url.origin === baseUrl.origin && url.pathname.endsWith('/api/llm/openai')) return route.fulfill({ json: { data: [] } });
        if (url.origin === 'https://fonts.googleapis.com') return route.fulfill({ contentType: 'text/css', body: '' });
        return url.origin === baseUrl.origin ? route.continue() : route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    const voiceAssets = new Map();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('response',response => {
        const path=new URL(response.url()).pathname;
        if(path.includes('/audio/medical/')) voiceAssets.set(path.split('/').at(-1),response.status());
    });
    await page.goto(new URL('/medical-fixture-seed', baseUrl).href);
    await page.evaluate(async slotValues => {
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
        const database = await new Promise((done, reject) => {
            const req = indexedDB.open('silicon-hegemony-saves', 1);
            req.onupgradeneeded = () => req.result.createObjectStore('slots', { keyPath: 'id' });
            req.onsuccess = () => done(req.result);
            req.onerror = () => reject(req.error);
        });
        await new Promise((done, reject) => {
            const tx = database.transaction('slots', 'readwrite');
            for (const slot of slotValues) tx.objectStore('slots').put(slot);
            tx.oncomplete = done;
            tx.onerror = () => reject(tx.error);
        });
        database.close();
    }, slots);
    await page.addInitScript((presentation) => {
        window.__siliconHegemonySuspendAiSchedulerForTest = true;
        if (presentation && window.AudioBufferSourceNode) {
            window.fixtureMedicalPlayback = [];
            const nativeStart = window.AudioBufferSourceNode.prototype.start;
            window.AudioBufferSourceNode.prototype.start = function (...args) {
                if ([.3,.47,.61].some(d => Math.abs(d-(this.buffer?.duration ?? -1))<.003)) {
                    window.fixtureMedicalPlayback.push({ duration: this.buffer.duration, rate: this.playbackRate.value });
                }
                return nativeStart.apply(this,args);
            };
        }
        // Let the browser's real Core fallback drive the same saved simulation without SwiftShader drawing every substep.
        const nativeRequest = window.requestAnimationFrame.bind(window);
        const held = [];
        window.medicalFixtureWaitForFrame = (freeze) => {
            window.medicalFixtureRenderFrozen = freeze;
            if (!freeze) while (held.length) nativeRequest(held.shift());
        };
        window.requestAnimationFrame = (fn) => nativeRequest((time) => {
            if (window.medicalFixtureRenderFrozen) held.push(fn);
            else fn(time);
        });
    },PRESENTATION);
    const load = async id => {
        await page.goto(baseUrl.href, { waitUntil: 'domcontentloaded' });
        await page.getByTestId('load-operation-btn').click({ timeout: 45000 });
        await page.getByTestId('save-slot-' + id).getByRole('button', { name: /读取|载入|加载|Load/ }).click();
        await page.waitForFunction(() => window.__siliconHegemonyMapSandboxTools && window.advanceTime && window.render_map_to_text, null, { timeout: 45000 });
    };
    const select = (uid) => page.evaluate(unitUid => window.__siliconHegemonyMapSandboxTools.selectUnit({ unitUid }), uid);
    const medical = () => page.getByRole('region', { name: '医疗状态', exact: true });
    const take = name => page.screenshot({ path: resolve(out, name + '.png') });
    const civic = {};
    if (!RECOVERY_ONLY && !PRESENTATION_ONLY && !POWER_ONLY && !TRADE_ONLY) {
        await load('slot_1');
        const doctor = await select(medicUid);
        assert.ok(doctor?.medicalResponder?.triage?.priority);
        await medical().getByTestId('medical-triage-detail').waitFor({ timeout: 12000 });
        await take('01-triage');
        assert.equal((await select(patientUid))?.medical?.phase, 'medic_approaching');
        observed.push('medic_approaching');
        await load('slot_2');
        const focusAndVerify = async (expected, label, screenshot) => {
            const casualty = await select(patientUid);
            assert.equal(casualty?.medical?.phase, expected);
            await medical().getByRole('status').filter({ hasText: label }).waitFor({ timeout: 12000 });
            if (expected !== 'hospital_treatment' && Number.isFinite(casualty.x) && Number.isFinite(casualty.y)) {
                await page.getByRole('button', { name: '定位视角', exact: true }).click();
                await page.evaluate(() => window.__siliconHegemonyMapSandboxTools.zoomByPercent(725));
            }
            await take(screenshot);
            observed.push(expected);
        };
        if (STRETCHER) {
            await focusAndVerify('vehicle_stretcher_loading', /担架装车/, '02-stretcher-load');
            await load('slot_3');
            await focusAndVerify('vehicle_stretcher_unloading', /担架卸车/, '03-stretcher-unload');
            // Core independently advances from this unloading checkpoint through
            // admission. Load the exact admission checkpoint before the sparse
            // browser sampler can miss the stage or advance into discharge.
            await load('slot_4');
            await focusAndVerify('hospital_treatment', /住院|收治|医院/, '04-hospital-admission');
        } else {
            await focusAndVerify('vehicle_evacuation', /车辆/, '02-vehicle-evacuation');
            await page.getByTestId('paused-banner').click();
            await page.evaluate(() => window.medicalFixtureWaitForFrame(true));
            // isDrivenByRenderLoop hands authority to the regular simulation tick after 1.5 s without a render step.
            await page.waitForTimeout(1650);
            for (let tick = 0; tick < 220; tick++) {
                const nextStep = await page.evaluate(async uid => {
                    const result = await window.advanceTime(250);
                    const snapshot = window.__siliconHegemonyMapSandboxTools.selectUnit({ unitUid: uid });
                    return { advanced: result.after - result.before, error: result.error, phase: snapshot?.medical?.phase, careBlock: snapshot?.medical?.careBlock };
                }, patientUid);
                assert.ok(!nextStep.error && nextStep.advanced > 0, JSON.stringify(nextStep));
                if (nextStep.phase && observed.at(-1) !== nextStep.phase) observed.push(nextStep.phase);
                if (nextStep.phase === 'hospital_treatment') break;
            }
            await page.evaluate(() => window.medicalFixtureWaitForFrame(false));
            if (observed.includes('hospital_treatment')) {
                await select(patientUid);
                await medical().getByRole('status').filter({ hasText: /住院|收治|医院/ }).waitFor({ timeout: 12000 });
                await take('03-hospital-admission');
            }
        }
        assert.ok(observed.includes(STRETCHER ? 'vehicle_stretcher_unloading' : 'vehicle_evacuation') && observed.includes('hospital_treatment'), JSON.stringify(observed));
        if (CIVIC) {
            await load('slot_1');
            await page.waitForFunction(() => window.__siliconHegemonyMapSandboxTools.read()?.localSimulation?.ready === true,null,{timeout:22000});
            await page.getByTestId('sandbox-toolbar-expand-btn').click();
            await page.getByRole('button',{name:'计费民生',exact:true}).click();
            await page.getByTestId('sandbox-tool-unit:' + ROLE.WORKER).click();
            await page.getByText('最多扣除国库：160').waitFor();
            civic.paid = await page.evaluate(async role => {
                const tools=window.__siliconHegemonyMapSandboxTools;
                const payer='faction_1';
                const home=Object.values(tools.getWorldSitesSnapshot()).find(site=>site.kind==='city'&&site.ownerFactionId===payer);
                const before=tools.getFactionsSnapshot()[payer].money;
                const result=await tools.injectSandbox({kind:'world_edit',action:'place_unit',placementMode:'challenge',
                    unitRole:role,planeX:home.planeX,planeY:home.planeY,targetFactionId:payer,count:1});
                const feedback=result.payload?.lastSandboxFeedback;
                return {ok:feedback?.ok===true,cost:feedback?.cost,count:feedback?.count,treasuryDelta:before-result.payload?.factions?.[payer]?.money,
                    worker:tools.read()?.localSimulation?.ready===true};
            },ROLE.WORKER);
            assert.deepEqual(civic.paid,{ok:true,cost:160,count:1,treasuryDelta:160,worker:true});
            await take('05-paid-civic-placement');
            await page.getByTestId('sandbox-toolbar-collapse-btn').click();
            await page.getByTestId('rail-tab-faction').click();
            await page.getByTestId('faction-subtab-strategy').click();
            const graph=page.getByTestId('civilian-technology-tree');
            if(process.env.CIVIC_WIDE==='1') {
                await graph.getByTestId('civil-tech-semiconductor_fabrication').click();
                await graph.getByTestId('civil-tech-detail').filter({hasText:/约束/}).waitFor();
                assert.equal(await graph.getByRole('button',{name:'开始研究',exact:true}).count(),0);
                await graph.getByTestId('civil-tech-crisis_diplomacy').waitFor();
                civic.benignTechnologyNodes=await graph.locator('[data-testid^="civil-tech-"]').count()-1;
            }
            await graph.getByTestId('civil-tech-automated_logistics').click();
            await graph.getByTestId('civil-tech-detail').filter({hasText:/前置/}).waitFor();
            await graph.getByTestId('civil-tech-smart_grid').click();
            await graph.getByRole('button',{name:'开始研究',exact:true}).click();
            await page.waitForFunction(() => window.__siliconHegemonyMapSandboxTools.getFactionsSnapshot().faction_1?.technology?.researching?.technologyId==='smart_grid',
                null,{timeout:15000});
            civic.research = 'smart_grid';
            await take('06-civic-technology-tree');
        }
    }
    let presentation;
    if (PRESENTATION) {
        await load('slot_5');
        const selected=await select(patientUid);
        assert.equal(selected?.medical?.missingLimbs,LIMB_INJURY.LEFT_ARM);
        await medical().getByRole('status').filter({ hasText:/医护/ }).waitFor();
        await page.getByRole('button',{ name:'定位视角', exact:true }).click();
        assert.ok(Number.isFinite(selected.x) && Number.isFinite(selected.y));
        await page.evaluate(([x,y]) => {
            const map=window.__siliconHegemonyMapSandboxTools;
            for(let i=0;i<7;i++) map.zoomByPercent(100); // Camera caps each individual factor at 2.
            return map.focusPlane(x,y);
        },[selected.x,selected.y]);
        await page.waitForFunction(() => JSON.parse(window.render_map_to_text()).zoomPercent>=3200,null,{timeout:15000});
        await take('07-injured-waiting');
        await page.getByTestId('paused-banner').click();
        try {
            await page.waitForFunction(() => window.fixtureMedicalPlayback?.some(clip=>Math.abs(clip.duration-.47)<.003),
                null,{timeout:16000});
        } catch(error) {
            const snap=await select(patientUid);
            const diagnostic=await page.evaluate(()=>{
                const map=JSON.parse(window.render_map_to_text());
                return { zoom:map.zoomPercent, clock:map.actionClock, played:window.fixtureMedicalPlayback,
                    assets:performance.getEntriesByType('resource').filter(row=>row.name.includes('/audio/medical/')).map(row=>[row.name,row.responseStatus]) };
            });
            console.error(JSON.stringify({ phase:snap?.medical?.phase, diagnostic, errors }));
            throw error;
        }
        const played=await page.evaluate(() => window.fixtureMedicalPlayback);
        presentation={ injuredWaiting:true, replyStarted:true, played, voiceAssets:Object.fromEntries(voiceAssets) };
        assert.deepEqual(presentation.voiceAssets,{'pain.wav':200,'call.wav':200,'reply.wav':200});
    }
    if (RECOVERY_ONLY) {
        await load('slot_1');
        await page.waitForFunction(() => window.__siliconHegemonyMapSandboxTools.read()?.localSimulation?.ready === true, null,{timeout:22000});
        const patient = await select(patientUid);
        assert.equal(patient.medical.recoveryMode, 'mobility_aid');
        const assistedStart = await select(medicUid);
        assert.equal(assistedStart.medical.recoveryMode, 'assisted');
        await select(patientUid);
        await page.evaluate(({ x, y }) => {
            const map = window.__siliconHegemonyMapSandboxTools;
            for (let i=0;i<7;i++) map.zoomByPercent(100);
            map.focusPlane(x,y);
        }, patient);
        await medical().getByTestId('medical-recovery-mode').waitFor();
        await page.locator('button[value="4"]').first().click();
        await page.waitForFunction(uid => {
            const map = window.__siliconHegemonyMapSandboxTools;
            const probe = JSON.parse(window.render_map_to_text());
            return (probe.presentedMedicalModes?.['mobility-aid'] ?? 0) > 0
                && map.selectUnit({ unitUid: uid })?.taskStatus?.action === 'civil_light_duty';
        }, patientUid, {timeout:25000});
        await take('01-mobility-aid-walk');
        await page.waitForFunction(uid => window.__siliconHegemonyMapSandboxTools.selectUnit({ unitUid: uid })?.medical?.lightDutyCount > 0,
            patientUid, { timeout: 25000 });
        await page.locator('button[value="pause"]').first().click();
        const completed = await select(patientUid), assistedEnd = await select(medicUid);
        assert.ok(completed.medical.lightDutyCount >= 1);
        assert.equal(assistedEnd.medical.lightDutyCount, 0);
        assert.deepEqual([assistedEnd.x, assistedEnd.y], [assistedStart.x, assistedStart.y]);
        assert.ok(Math.hypot(completed.x - patient.x, completed.y - patient.y) > 0.0001);
        await select(patientUid);
        await medical().getByTestId('medical-recovery-mode').filter({ hasText:/已完成 1 班/ }).waitFor();
        await take('02-light-duty-completed');
        civic.recovery = { worker:true, aideRendered:true, shifted:completed.medical.lightDutyCount, assistedDidNotWalk:true };
    }
    if (POWER_ONLY) {
        await load('slot_1');
        const drawer=page.getByTestId('right-command-drawer');
        if(await drawer.getAttribute('aria-hidden')==='false') {
            await page.getByTestId('right-drawer-collapse-btn').click();
            await drawer.locator('xpath=self::*[@aria-hidden="true"]').waitFor({state:'attached'});
        }
        const plantId='验证发电甲站', otherId='验证发电乙站';
        const readPlant=(id=plantId) => page.evaluate(id=>window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot()[id],id);
        const plant=await readPlant();
        assert.equal(plant?.kind,WORLD_SITE_KINDS.POWER_PLANT);
        await page.waitForFunction(() => window.__siliconHegemonyMapSandboxTools.read()?.localSimulation?.ready === true,null,{timeout:22000});
        await page.evaluate(([x,y])=>{
            const map=window.__siliconHegemonyMapSandboxTools;
            for(let i=0;i<6;i++) map.zoomByPercent(100);
            map.focusPlane(x,y);
        },[plant.planeX,plant.planeY]);
        await page.waitForFunction(() => JSON.parse(window.render_map_to_text()).zoomPercent>=2600,null,{timeout:15000});
        const canvas=await page.locator('canvas').evaluateAll(nodes=>nodes.map(node=>{
            const r=node.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};
        }).sort((a,b)=>b.w*b.h-a.w*a.h)[0]);
        assert.ok(canvas.w>100 && canvas.h>100);
        const schedule=page.getByTestId('factory-dispatch');
        for(const [dx,dy] of [[0,-12],[0,0],[0,-25],[-15,-8],[15,-8],[0,-45],[0,22]]) {
            if(await schedule.isVisible()) break;
            await page.mouse.click(canvas.x+canvas.w/2+dx,canvas.y+canvas.h/2+dy);
            await page.waitForTimeout(200);
        }
        await schedule.waitFor({timeout:6000});
        await schedule.getByRole('button',{name:'停产',exact:true}).click();
        await page.waitForFunction(id => window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot()[id]?.civilDispatch?.mode==='paused',plantId,{timeout:12000});
        assert.equal((await readPlant(otherId)).civilDispatch?.mode ?? 'normal','normal');
        await take('08-per-power-plant-pause');
        await schedule.getByRole('button',{name:'优先',exact:true}).click();
        await page.waitForFunction(id => window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot()[id]?.civilDispatch?.mode==='priority',plantId,{timeout:12000});
        const result=await readPlant();
        civic.powerPlant={ pausedThenPrioritized:result.civilDispatch.revision===2, peerRemained: (await readPlant(otherId)).civilDispatch?.mode??'normal',
            worker: await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools.read()?.localSimulation?.ready===true) };
        assert.deepEqual(civic.powerPlant,{pausedThenPrioritized:true,peerRemained:'normal',worker:true});
    }
    if (TRADE_ONLY) {
        await load('slot_1');
        await page.waitForFunction(() => window.__siliconHegemonyMapSandboxTools.read()?.localSimulation?.ready === true,null,{timeout:22000});
        await page.getByTestId('rail-tab-diplomacy').click();
        await page.getByTestId('diplomacy-subtab-relations').click();
        const policy=page.getByTestId('civic-trade-policy');
        await policy.getByText('贸易红利生效',{exact:false}).waitFor();
        await policy.getByRole('button',{name:/暂停贸易红利/}).click();
        await policy.getByText('本方已暂停贸易红利',{exact:false}).waitFor();
        await take('09-civic-treaty-income-paused');
        await policy.getByRole('button',{name:/恢复本方贸易红利/}).focus();
        await page.keyboard.press('Enter');
        await policy.getByText('贸易红利已恢复',{exact:false}).waitFor();
        civic.tradePolicy={economicOnly:true,worker:true,paused:true,resumedByKeyboard:true};
    }
    assert.deepEqual(errors, []);
    await writeFile(resolve(out, 'browser-trace.json'), JSON.stringify({ loadedThroughSaveScreen: true,
        visualizedCheckpoints: STRETCHER && !PRESENTATION_ONLY && !POWER_ONLY && !TRADE_ONLY, authority, observed, civic, presentation }, null, 2));
    console.log(JSON.stringify({ authority, observed, civic, presentation, errors }));
} finally {
    await browser.close();
}
