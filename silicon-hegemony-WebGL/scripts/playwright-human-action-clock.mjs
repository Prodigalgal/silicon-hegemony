// Local acceptance only. A synthetic game save and a clean browser profile test the production sandtable's real clock.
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
import { RESIDENTIAL_DOOR_TIMING, startResidentialVisit } from '../../silicon-hegemony-core/src/game/battlefield/society/residentialVisits.js';
import { movementSpeedMetres } from '../../silicon-hegemony-core/src/game/battlefield/unitLocomotion.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const base = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5204/silicon-hegemony');
const out = resolve(process.argv[2] ?? '.codex/human-action-1x');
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
    return { uid: sim.unitUid[uidIndex], slot: { id: 'slot_1', name: '1× 人物动作本地验收',
        savedAt: payload.savedAt, summary: buildSaveSummary(payload.game), payloadVersion: payload.payloadVersion, payload } };
}

const { uid, slot } = fixture();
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
    await page.addInitScript(patientUid => {
        window.__siliconHegemonySuspendAiSchedulerForTest = true;
        // Cap real foreground frames instead of advancing or replacing the simulation clock.
        const raf = window.requestAnimationFrame.bind(window);
        let next = 1, pending = new Map(), queued = false;
        window.humanProbeFrames = 0;
        window.requestAnimationFrame = callback => {
            const index = next++;
            pending.set(index, callback);
            if (!queued) {
                queued = true;
                setTimeout(() => raf(now => {
                    queued = false;
                    const current = pending;
                    pending = new Map();
                    window.humanProbeFrames++;
                    for (const fn of current.values()) fn(now);
                }), 94);
            }
            return index;
        };
        window.cancelAnimationFrame = id => pending.delete(id);
        window.readHumanProbe = () => {
            const sessions = window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__;
            const sim = [...(sessions?.values() ?? [])].find(s => !s.isRemoteReplica && s.findUnitIdxByUid(patientUid) >= 0);
            if (!sim) return null;
            const unit = sim.findUnitIdxByUid(patientUid), visit = sim.residentialVisits.get(unit);
            return { wallMs: performance.now(), frames: window.humanProbeFrames, simSec: sim.simTimeSec, steps: sim.stepCount,
                phase: visit?.phase ?? null, door: visit?.doorOpen ?? null, vx: sim.vx[unit], vy: sim.vy[unit] };
        };
    }, uid);
    await page.goto(base.href, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('load-operation-btn').click({ timeout: 45000 });
    await page.getByTestId('save-slot-slot_1').getByRole('button', { name: /读取|载入|加载|Load/ }).click();
    await page.getByTestId('paused-banner').waitFor();
    await page.waitForFunction(() => window.readHumanProbe()?.phase === 'approach' && Boolean(window.__siliconHegemonyMapSandboxTools));
    await page.evaluate(id => window.__siliconHegemonyMapSandboxTools.selectUnit({ unitUid: id }), uid);
    await page.getByRole('button', { name: '定位视角', exact: true }).click();
    await page.evaluate(() => window.__siliconHegemonyMapSandboxTools.zoomByPercent(725));
    const read = () => page.evaluate(() => window.readHumanProbe());
    const observed = [];
    await page.evaluate(() => {
        window.humanPhaseTrace = [];
        window.humanProbeInterval = setInterval(() => {
            const sample = window.readHumanProbe();
            if (sample) window.humanPhaseTrace.push(sample);
        }, 22);
    });
    await page.getByTestId('paused-banner').click();
    await page.waitForFunction(() => window.readHumanProbe()?.steps >= 2);
    const start = await read();
    await page.waitForFunction(() => window.readHumanProbe()?.phase === 'inside', null, { timeout: 25000 });
    const finish = await read();
    const samples = await page.evaluate(() => {
        clearInterval(window.humanProbeInterval);
        return window.humanPhaseTrace;
    });
    for (const point of samples) if (point.phase && observed.at(-1) !== point.phase) observed.push(point.phase);
    const opening = samples.find(s => s.phase === 'open');
    const entered = samples.find(s => s.phase === 'enter');
    assert.ok(opening && entered, JSON.stringify(observed));
    const doorWall = (entered.wallMs - opening.wallMs) / 1000;
    const animationTime = entered.simSec - opening.simSec;
    const fps = (finish.frames - start.frames) / ((finish.wallMs - start.wallMs) / 1000);
    const liveRate = (finish.simSec - start.simSec) / ((finish.wallMs - start.wallMs) / 1000);
    const walkingSpeed = Math.max(...samples.filter(s => ['walkToDoor', 'enter', 'stepAside'].includes(s.phase))
        .map(s => movementSpeedMetres(s.vx, s.vy)));
    Object.assign(evidence, { observed, fps, liveRate, doorWall, animationTime, expectedDoorSec: RESIDENTIAL_DOOR_TIMING.open, walkingSpeed });
    assert.ok(fps < 15 && fps >= 2, JSON.stringify(evidence));
    assert.ok(liveRate >= 0.80 && liveRate <= 1.20, JSON.stringify(evidence));
    assert.ok(Math.abs(animationTime - RESIDENTIAL_DOOR_TIMING.open) <= 0.16, JSON.stringify(evidence));
    assert.ok(doorWall > 0.37 && doorWall < 1.03 && walkingSpeed >= 0.45 && walkingSpeed <= 1.60, JSON.stringify(evidence));
    await page.screenshot({ path: resolve(out, '01-residential-action-at-1x.png') });

    await page.keyboard.press('Space');
    await page.getByTestId('paused-banner').waitFor();
    const paused = await read();
    await page.waitForTimeout(620);
    const still = await read();
    assert.equal(paused.steps, still.steps);
    assert.equal(paused.phase, still.phase);
    assert.equal(paused.door, still.door);
    evidence.pausedStepDelta = still.steps - paused.steps;
    evidence.rates = {};
    evidence.rateFps = {};
    // 1x above is a high-detail stress case. Verify the speed ratios with a sparse view to avoid saturating headless SwiftShader.
    // This changes only the camera: the same entities and authoritative timeline keep running.
    await page.evaluate(() => {
        const tools = window.__siliconHegemonyMapSandboxTools;
        tools.selectUnit(null);
        tools.focusPlane(0.045, 0.050);
        tools.zoomByPercent(450);
    });
    await page.waitForTimeout(850);
    for (const speed of [2, 4]) {
        const oldClock = await read();
        await page.getByRole('button', { name: speed + 'x', exact: true }).click();
        await page.waitForFunction(steps => window.readHumanProbe()?.steps > steps, oldClock.steps);
        const before = await read();
        await page.waitForTimeout(3200);
        const after = await read();
        const ratio = (after.simSec - before.simSec) / ((after.wallMs - before.wallMs) / 1000);
        evidence.rates[speed] = ratio;
        evidence.rateFps[speed] = (after.frames - before.frames) / ((after.wallMs - before.wallMs) / 1000);
        assert.ok(ratio >= speed * 0.77 && ratio <= speed * 1.25, JSON.stringify(evidence));
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(evidence, null, 2));
} finally {
    await writeFile(resolve(out, 'wall-clock-validation.json'), JSON.stringify({ ...evidence, errors }, null, 2));
    await browser.close();
}
