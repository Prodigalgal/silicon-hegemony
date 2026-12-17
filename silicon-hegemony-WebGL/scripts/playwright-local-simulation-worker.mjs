// Local acceptance only. Synthetic civilian scene, real application controls, and a deliberately blocked document thread.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { SOVEREIGNTY_W as W, SOVEREIGNTY_H as H, withSandboxTerrainEdits } from '../../silicon-hegemony-core/src/game/sovereignty/sovereigntyRaster.js';
import { getResidentialEntrance } from '../../silicon-hegemony-core/src/game/sovereignty/residentialEntrances.js';
import { ensureBattlefieldSimulation } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { isPassablePlanePoint } from '../../silicon-hegemony-core/src/game/battlefield/continuousPathfinding.js';
import { startResidentialVisit } from '../../silicon-hegemony-core/src/game/battlefield/society/residentialVisits.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const base = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5207/silicon-hegemony');
const out = resolve(process.argv[2] ?? '.codex/worker-split-1217');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Run against a local production build');

function fixture() {
    const engine = new RealtimeSimulationEngine();
    const factionId = 'faction_1';
    const state = engine.initializeState(createInitialGameState([{ name: '蓝穹', isHuman: true }, { name: '赤铁', isHuman: false }], {
        startMode: 'PROCEDURAL_CAMPAIGN', mapSeed: 'MOTOR-POOL-LOOP-01', archetype: 'continental', regionCount: 44,
        startingEra: ERA_IDS.MODERN, frontierFounding: true, pixelSandbox: true,
    }));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    const sim = ensureBattlefieldSimulation(state);
    const city = Object.values(state.worldSites.byId).find(s => s.kind === SITE.CITY && s.ownerFactionId === factionId);
    const site = { id: 'human-action-residence', name: '步行验收居民楼', kind: SITE.RESIDENTIAL_BLOCK, modelYaw: 0, modelExpansion: 0,
        planeX: city.planeX + 0.03, planeY: city.planeY + 0.025, ownerFactionId: factionId, regionId: city.regionId,
        level: 1, hp: 230, maxHp: 230, status: 'operational' };
    const gx = Math.floor(site.planeX * W), gy = Math.floor(site.planeY * H);
    const ground = {};
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) ground[(gy + y) * W + gx + x] = { kind: 'land', regionId: site.regionId };
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, ground);
    state.worldSites.byId[site.id] = site;
    state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
    const entrance = getResidentialEntrance(site, state.campaignMap, 3);
    assert.ok(entrance && isPassablePlanePoint(state.campaignMap, ...entrance.exterior));
    const uidIndex = sim.spawnUnit({ factionId, role: ROLE.CIVILIAN, x: entrance.exterior[0], y: entrance.exterior[1],
        campaignMap: state.campaignMap, exactPosition: true, ignoreFactionLimit: true });
    assert.ok(uidIndex >= 0);
    sim.aliveIndices[sim.aliveListLen++] = uidIndex;
    assert.ok(startResidentialVisit(sim, state, uidIndex, site, 8.0));
    const payload = buildSavePayload({ state: { game: { game: state } }, language: 'zh' });
    return { uid: sim.unitUid[uidIndex], placeX: site.planeX + 0.008, placeY: site.planeY + 0.004, slot: { id: 'slot_1', name: '后台仿真 · 居民工作站',
        savedAt: payload.savedAt, summary: buildSaveSummary(payload.game), payloadVersion: payload.payloadVersion, payload } };
}

const { uid, slot, placeX, placeY } = fixture();
const folders = ['node_modules/playwright-core/.local-browsers', '../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome = process.env.CHROME_PATH ?? folders.filter(existsSync).flatMap(folder => readdirSync(folder).map(dir =>
    resolve(folder, dir, dir.startsWith('chromium_headless_shell-') ? 'chrome-headless-shell-win64/chrome-headless-shell.exe' : 'chrome-win64/chrome.exe'))).find(existsSync);
if (!chrome) process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
const { chromium } = await import('playwright');
const browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}),
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
await mkdir(out, { recursive: true });
const errors = [];
const evidence = {};
try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 850 } });
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === base.origin && url.pathname === '/human-action-fixture') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
        if (url.origin === base.origin && url.pathname.endsWith('/api/mp/status')) return route.fulfill({ json: { ok: false } });
        if (url.origin === base.origin && url.pathname.endsWith('/api/llm/openai')) return route.fulfill({ json: { data: [] } });
        if (url.origin === 'https://fonts.googleapis.com') return route.fulfill({ contentType: 'text/css', body: '' });
        return url.origin === base.origin ? route.continue() : route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', msg => { if (msg.text().includes('[LocalSimulation]')) evidence.workerWarning = msg.text(); });
    const workers = [];
    page.on('worker', worker => {
        workers.push(new URL(worker.url()).pathname);
        evidence.workerTargets = workers;
    });
    await page.goto(new URL('/human-action-fixture', base).href);
    await page.evaluate(async fixtureSlot => {
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
        const database = await new Promise((done, reject) => {
            const req = indexedDB.open('silicon-hegemony-saves', 1);
            req.onupgradeneeded = () => req.result.createObjectStore('slots', { keyPath: 'id' });
            req.onsuccess = () => done(req.result);
            req.onerror = () => reject(req.error);
        });
        await new Promise((done, reject) => {
            const tx = database.transaction('slots', 'readwrite');
            tx.objectStore('slots').put(fixtureSlot);
            tx.oncomplete = done;
            tx.onerror = () => reject(tx.error);
        });
        database.close();
    }, slot);
    await page.addInitScript(() => {
        window.__siliconHegemonySuspendAiSchedulerForTest = true;
        if (new URLSearchParams(location.search).has('verify-no-worker')) window.Worker = undefined;
    });
    const startUrl = new URL(base);
    const fallbackOnly = process.argv.includes('--no-worker');
    if (fallbackOnly) startUrl.searchParams.set('verify-no-worker', '1');
    const load = async id => {
        await page.goto(startUrl.href, { waitUntil: 'domcontentloaded' });
        await page.getByTestId('load-operation-btn').click({ timeout: 45000 });
        await page.getByTestId('save-slot-' + id).getByRole('button', { name: /读取|载入|加载|Load/ }).click();
        await page.getByTestId('paused-banner').waitFor();
        await page.waitForFunction(() => Boolean(window.__siliconHegemonyMapSandboxTools?.read?.()?.actionClock), null, { timeout: 45000 });
    };
    const debug = () => page.evaluate(() => window.__siliconHegemonyMapSandboxTools.read());
    await load('slot_1');
    if (fallbackOnly) {
        assert.equal((await debug()).actionClock.source, 'main');
        const paused = await debug();
        await page.getByTestId('paused-banner').click();
        await page.waitForFunction(steps => window.__siliconHegemonyMapSandboxTools.read().actionClock.steps > steps,
            paused.actionClock.steps, { timeout: 10000 });
        evidence.fallback = { source: (await debug()).actionClock.source, advanced: true };
    } else {
        await page.waitForFunction(() => window.__siliconHegemonyMapSandboxTools.read().localSimulation?.ready === true, null, { timeout: 22000 });
        assert.equal((await debug()).actionClock.source, 'worker');
        assert.ok(workers.some(path => path.includes('/_next/static/')), JSON.stringify(workers));
        const loaded = await debug();
        const resident = await page.evaluate(unitUid => window.__siliconHegemonyMapSandboxTools.selectUnit({ unitUid }), uid);
        assert.ok(resident?.alive);
        await page.getByTestId('paused-banner').click();
        await page.waitForFunction(initialStep => {
            const current = window.__siliconHegemonyMapSandboxTools.read();
            return current.localSimulation?.lastCheckpointStep > initialStep + 10 && current.actionClock.steps > initialStep;
        }, loaded.actionClock.steps, { timeout: 16000 });

        const block = await page.evaluate(() => {
            const before = window.__siliconHegemonyMapSandboxTools.read();
            const startedAt = Date.now(), finishAt = performance.now() + 2350;
            // Do not suspend or poke the worker. Prevent the document's renderer, timers and message handlers from running.
            while (performance.now() < finishAt) Math.sqrt(performance.now());
            const finishedAt = Date.now(), still = window.__siliconHegemonyMapSandboxTools.read();
            return { startedAt, finishedAt, shownBefore: before.actionClock.steps,
                shownWhileBlocked: still.actionClock.steps, workerAcknowledgedBefore: before.localSimulation.lastCheckpointStep };
        });
        assert.equal(block.shownWhileBlocked, block.shownBefore);
        await page.waitForFunction(({ startedAt, finishedAt, workerAcknowledgedBefore }) => {
            const runtime = window.__siliconHegemonyMapSandboxTools.read();
            return runtime.localSimulation?.timeline?.some(item => item.type === 'commit'
                && item.producedAt >= startedAt + 50 && item.producedAt < finishedAt - 45
                && item.receivedAt >= finishedAt && item.stepCount >= workerAcknowledgedBefore + 10);
        }, block, { timeout: 12000 });
        const resumed = await debug();
        const advancedWhileBlocked = resumed.localSimulation.timeline.filter(item => item.type === 'commit'
            && item.producedAt >= block.startedAt + 50 && item.producedAt < block.finishedAt - 45 && item.receivedAt >= block.finishedAt);
        assert.ok(advancedWhileBlocked.length >= 1);
        assert.ok(advancedWhileBlocked.every(commit => commit.stepCount % 20 === 0), JSON.stringify(advancedWhileBlocked));
        const versions = resumed.localSimulation.timeline.filter(item => item.type === 'commit').map(item => item.version);
        assert.ok(versions.every((v, i) => i === 0 || v === versions[i - 1] + 1), JSON.stringify(versions));
        evidence.block = { ...block, advancedWhileBlocked, shownAfter: resumed.actionClock.steps, contiguousCommitVersions: versions };
        evidence.productionWorker = workers;
        assert.equal(resumed.actionClock.source, 'worker');

        await page.keyboard.press('Space');
        await page.getByTestId('paused-banner').waitFor();
        const priorPause = await debug();
        await page.waitForTimeout(750);
        const stillPaused = await debug();
        assert.equal(priorPause.actionClock.steps, stillPaused.actionClock.steps);
        evidence.pauseStepDelta = stillPaused.actionClock.steps - priorPause.actionClock.steps;

        const response = await page.evaluate(async input => {
            const result = await window.__siliconHegemonyMapSandboxTools.injectSandbox(input);
            return { type: result.type, feedback: result.payload?.lastSandboxFeedback, error: result.error?.message ?? null };
        }, { kind: 'world_edit', action: 'place_unit', unitRole: ROLE.WORKER, targetFactionId: 'faction_1', planeX: placeX, planeY: placeY, count: 1 });
        assert.ok(response.feedback?.ok && response.feedback.count === 1 && response.feedback.unitUids.length === 1, JSON.stringify(response));
        const addedUid = response.feedback.unitUids[0];
        await page.waitForFunction(unitUid => {
            const s = [...window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__.values()].find(s => s.isLocalWorkerReplica);
            return s?.findUnitIdxByUid(unitUid) >= 0;
        }, addedUid);
        const newUnit = await page.evaluate(unitUid => window.__siliconHegemonyMapSandboxTools.selectUnit({ unitUid }), addedUid);
        assert.equal(newUnit.role, ROLE.WORKER);
        evidence.command = { addedUid, count: response.feedback.count, appliedWhilePaused: true };

        const currentSession = (await debug()).localSimulation.sessionId;
        await page.getByTestId('open-settings-btn').click();
        await page.getByTestId('settings-drawer').getByRole('button', { name: /保存游戏|保存存档|Save Game/i }).first().click();
        await page.getByTestId('save-slot-slot_2').getByRole('button', { name: /保存|Save/i, exact: true }).click();
        await page.waitForFunction(async () => new Promise(resolve => {
            const request = indexedDB.open('silicon-hegemony-saves', 1);
            request.onerror = () => resolve(false);
            request.onsuccess = () => {
                const db = request.result;
                const slotReq = db.transaction('slots', 'readonly').objectStore('slots').get('slot_2');
                slotReq.onsuccess = () => { const exists = !!slotReq.result?.payload?.battlefield; db.close(); resolve(exists); };
                slotReq.onerror = () => { db.close(); resolve(false); };
            };
        }), null, { timeout: 18000 });
        const persisted = await page.evaluate(async () => new Promise((resolve, reject) => {
            const req = indexedDB.open('silicon-hegemony-saves', 1);
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
                const db = req.result, get = db.transaction('slots', 'readonly').objectStore('slots').get('slot_2');
                get.onerror = () => { db.close(); reject(get.error); };
                get.onsuccess = () => {
                    const data = get.result.payload;
                    db.close();
                    resolve({ steps: data.battlefield.state.stepCount, encoding: typeof data.battlefield.units.x,
                        paused: data.game.isPaused, sessionId: data.game.battlefieldSessionId });
                };
            };
        }));
        assert.equal(persisted.steps, stillPaused.actionClock.steps);
        assert.equal(persisted.encoding, 'string');
        assert.equal(persisted.paused, true);
        await load('slot_2');
        await page.waitForFunction(previous => {
            const worker = window.__siliconHegemonyMapSandboxTools.read().localSimulation;
            return worker?.ready && worker.sessionId !== previous;
        }, currentSession);
        const reloaded = await debug();
        assert.equal(reloaded.actionClock.steps, persisted.steps);
        const sameUnit = await page.evaluate(unitUid => {
            const sim = [...window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__.values()].find(s => s.isLocalWorkerReplica);
            return [...sim.unitUid].filter(k => k === unitUid).length;
        }, addedUid);
        assert.equal(sameUnit, 1);
        evidence.save = { ...persisted, reloadedAsNewSession: true, commandUnitCopies: sameUnit };
        evidence.rates = {};
        await page.evaluate(() => {
            const tools = window.__siliconHegemonyMapSandboxTools;
            tools.selectUnit(null);
            tools.focusPlane(0.045, 0.050);
            tools.zoomByPercent(450);
        });
        for (const speed of [2, 4]) {
            await page.getByRole('button', { name: speed + 'x', exact: true }).click();
            await page.waitForFunction(rate => {
                const source = window.__siliconHegemonyMapSandboxTools.read()?.localSimulation;
                return source?.speed === rate && source?.paused === false;
            }, speed, { timeout: 12000 });
            await page.waitForFunction(rate => {
                const timeline = window.__siliconHegemonyMapSandboxTools.read()?.localSimulation?.timeline ?? [];
                const commits = timeline.filter(x => x.type === 'commit' && x.speed === rate && !x.paused);
                return commits.length >= 3 && commits.at(-1).producedAt - commits[0].producedAt >= 1200;
            }, speed, { timeout: 16000 });
            const current = await debug();
            const commits = current.localSimulation.timeline.filter(x => x.type === 'commit' && x.speed === speed && !x.paused);
            const actual = (commits.at(-1).stepCount - commits[0].stepCount) * 50 / (commits.at(-1).producedAt - commits[0].producedAt);
            evidence.rates[speed] = actual;
            assert.ok(actual >= speed * 0.73 && actual <= speed * 1.25, JSON.stringify(evidence));
        }
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(evidence, null, 2));
} finally {
    await writeFile(resolve(out, process.argv.includes('--no-worker') ? 'worker-fallback.json' : 'worker-isolation.json'),
        JSON.stringify({ ...evidence, errors }, null, 2));
    await browser.close();
}
