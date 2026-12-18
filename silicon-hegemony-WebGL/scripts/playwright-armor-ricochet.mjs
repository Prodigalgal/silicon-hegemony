// Local production browser verification for the 3-outcome armor ricochet scenario:
// 1) Ricochet hits friendly bystander infantry along the reflected Rapier trajectory
// 2) Ricochet is intercepted by physical field cover in front of the bystander
// 3) Ricochet grazes past a laterally offset bystander with zero damage
// Plus mid-ricochet save/load visual checkpoint verifying exact 3D shell + spark rendering.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { SOVEREIGNTY_W, SOVEREIGNTY_H, withSandboxTerrainEdits } from '../../silicon-hegemony-core/src/game/sovereignty/sovereigntyRaster.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { getGroundUnitDimensions } from '../../silicon-hegemony-core/src/game/battlefield/groundUnitDimensions.js';
import {
    IMPACT_KINDS,
    PROJECTILE_KINDS,
    WEAPON_PROJECTILE_BINDINGS,
} from '../../silicon-hegemony-core/src/game/battlefield/projectilePool.js';
import { ALTITUDE_METRES, PLANE_X_METRES, PLANE_Y_METRES } from '../../silicon-hegemony-core/src/game/battlefield/projectiles/armorBallistics.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';
import { escalateHostilitiesToWar } from '../../silicon-hegemony-core/src/game/diplomacySystem.js';

const baseUrl = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5219/silicon-hegemony');
assert.ok(['127.0.0.1', 'localhost'].includes(baseUrl.hostname), 'Use a local production server');
const out = resolve(process.argv[2] ?? '.codex/armor-ricochet-verify');

function buildScenarioSlot(slotId, name, mode, { preStepCount = 0 } = {}) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState(
        [{ name: '蓝穹', isHuman: true }, { name: '赤铁', isHuman: false }],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: 'ARMOR-RICOCHET-3OUTCOME',
            archetype: 'continental',
            regionCount: 44,
            startingEra: ERA_IDS.MODERN,
            frontierFounding: true,
            pixelSandbox: true,
        },
    ));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    assert.equal(escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1 }).ok, true);

    const sim = ensureBattlefieldSimulation(state);
    // 清理全部背景初始单位，确保对照场景只包含目标坦克、沿途人员与掩体
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    sim.aliveListLen = 0;
    sim.ragdollEvents.length = 0;
    sim.humanCostByFaction.clear();
    sim._lastSocietyConvertSec = 10_000;
    sim._lastCivilianBirthSec = 10_000;

    const city = Object.values(state.worldSites.byId).find((s) => s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === 'faction_1');
    const sites = Object.values(state.worldSites.byId);
    const elevationGrid = state.campaignMap?.heightGrid ?? state.campaignMap?.elevationGrid ?? null;
    // 选取远离全部城市与防御炮台且地势平缓的低地试验区，避免炮台误射与山体遮挡
    let gx = Math.floor(0.5 * SOVEREIGNTY_W);
    let gy = Math.floor(0.5 * SOVEREIGNTY_H);
    let bestFlatScore = Infinity;
    for (let y = 16; y < SOVEREIGNTY_H - 16; y += 2) {
        for (let x = 16; x < SOVEREIGNTY_W - 16; x += 2) {
            const px = (x + 0.5) / SOVEREIGNTY_W;
            const py = (y + 0.5) / SOVEREIGNTY_H;
            if (!sites.every((s) => Math.hypot(s.planeX - px, s.planeY - py) > 0.14)) continue;
            const centerH = elevationGrid ? (elevationGrid[y * SOVEREIGNTY_W + x] ?? 0.5) : 0.25;
            if (centerH < 0.05 || centerH > 0.45) continue;
            let relief = 0;
            if (elevationGrid) {
                for (let dy = -3; dy <= 3; dy += 1) {
                    for (let dx = -3; dx <= 3; dx += 1) {
                        relief = Math.max(relief, Math.abs((elevationGrid[(y + dy) * SOVEREIGNTY_W + (x + dx)] ?? centerH) - centerH));
                    }
                }
            }
            const score = relief * 10 + Math.abs(centerH - 0.22);
            if (score < bestFlatScore) {
                bestFlatScore = score;
                gx = x;
                gy = y;
            }
        }
    }
    const ground = {};
    for (let dy = -6; dy <= 6; dy += 1) {
        for (let dx = -6; dx <= 6; dx += 1) {
            ground[(gy + dy) * SOVEREIGNTY_W + (gx + dx)] = { kind: 'land', regionId: city.regionId };
        }
    }
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, ground);

    const tankX = (gx + 0.5) / SOVEREIGNTY_W;
    const tankY = (gy + 0.5) / SOVEREIGNTY_H;

    const tank = sim.spawnUnit({
        factionId: 'faction_2',
        role: ROLE.TANK,
        eraIndex: 3,
        x: tankX,
        y: tankY,
        campaignMap: state.campaignMap,
        exactPosition: true,
        ignoreFactionLimit: true,
    });
    assert.ok(tank >= 0);
    sim.yaw[tank] = 0;
    sim.prevYaw[tank] = 0;
    sim.turretYaw[tank] = 0;
    sim.prevTurretYaw[tank] = 0;
    sim.attackCooldown[tank] = 99;
    sim.ammo[tank] = 0;
    sim.unitFuel[tank] = 0;

    // 正前方牵制单位保持坦克朝向 yaw=0（同时打开蓝穹视角迷雾），避免受侧方单位吸引而偏转车身
    const decoy = sim.spawnUnit({
        factionId: 'faction_1',
        role: ROLE.RIFLEMAN,
        eraIndex: 3,
        x: tankX,
        y: tankY + 9 / PLANE_Y_METRES,
        campaignMap: state.campaignMap,
        exactPosition: true,
        ignoreFactionLimit: true,
    });
    assert.ok(decoy >= 0);
    sim.attackCooldown[decoy] = 99;
    sim.ammo[decoy] = 0;

    // 66° 斜角击中坦克右侧甲并稳定跳向右前方
    const incidenceRad = (66 * Math.PI) / 180;
    const speedM = 140;
    const hitLocalXM = 1.775;
    const dirXM = -Math.cos(incidenceRad);
    const dirZM = Math.sin(incidenceRad);
    const reflDirXM = -dirXM;
    const reflDirZM = dirZM;
    const pointAlongRicochet = (distM, latM = 0) => {
        const hitX = tankX + hitLocalXM / PLANE_X_METRES;
        const hitY = tankY;
        const pxM = distM * reflDirXM - latM * reflDirZM;
        const pzM = distM * reflDirZM + latM * reflDirXM;
        return [hitX + pxM / PLANE_X_METRES, hitY + pzM / PLANE_Y_METRES];
    };

    const humanRadiusM = getGroundUnitDimensions(ROLE.RIFLEMAN, 3).radius * 16;
    const [bx, by] = mode === 'graze'
        ? pointAlongRicochet(14, humanRadiusM * 2.5)
        : pointAlongRicochet(14, 0);
    const bystander = sim.spawnUnit({
        factionId: 'faction_1', // 放置友军步兵验证友军同规则受击
        role: ROLE.RIFLEMAN,
        eraIndex: 3,
        x: bx,
        y: by,
        campaignMap: state.campaignMap,
        exactPosition: true,
        ignoreFactionLimit: true,
    });
    assert.ok(bystander >= 0);
    sim.attackCooldown[bystander] = 99;
    sim.ammo[bystander] = 0;

    if (mode === 'cover') {
        const [cx, cy] = pointAlongRicochet(7.5, 0);
        state.worldSites.byId['ricochet-bunker'] = {
            id: 'ricochet-bunker',
            kind: WORLD_SITE_KINDS.CONCRETE_BUNKER,
            name: '防跳弹掩体',
            ownerFactionId: 'faction_1',
            regionId: city.regionId,
            planeX: cx,
            planeY: cy,
            modelYaw: 0,
            level: 1,
            hp: 300,
            maxHp: 300,
            status: 'operational',
        };
        state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
    }

    sim._refreshWarMask(state);
    sim._rebuildSpatialHash();
    sim._syncSiteSpatialCache(state);

    const f1 = sim.registerFaction('faction_1');
    const startX = tankX + (hitLocalXM - dirXM * 3.0) / PLANE_X_METRES;
    const startY = tankY + (0 - dirZM * 3.0) / PLANE_Y_METRES;
    const projSlot = sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.TANK_AP,
        factionIdx: f1,
        sourceRole: ROLE.TANK,
        sourceEra: 3,
        x: startX,
        y: startY,
        z: 1.0 / ALTITUDE_METRES,
        vx: (dirXM * speedM) / PLANE_X_METRES,
        vy: (dirZM * speedM) / PLANE_Y_METRES,
        vz: 0,
        gravity: WEAPON_PROJECTILE_BINDINGS.tank_ap.gravity,
        damage: 60,
        armorPiercing: 1.0,
        penetrationTier: 3,
        splashRadius: WEAPON_PROJECTILE_BINDINGS.tank_ap.splashRadius,
        maxLifeSec: 2.0,
    });
    assert.ok(projSlot >= 0);
    const shotId = sim.projectiles.projId[projSlot];

    for (let step = 0; step < preStepCount; step += 1) {
        sim._fixedStep(0.05, state, { deferStateWrites: true });
    }

    const [focusX, focusY] = pointAlongRicochet(5.5, 0);
    const payload = buildSavePayload({ state: { game: { game: state } }, language: 'zh' });
    const meta = {
        mode,
        preStepCount,
        tankUid: sim.unitUid[tank],
        tankHpBefore: sim.hp[tank],
        bystanderUid: sim.unitUid[bystander],
        bystanderHpBefore: sim.hp[bystander],
        shotId,
        focus: [focusX, focusY],
        midRicochetCount: sim.projectiles.ricochetCount[projSlot],
    };
    disposeBattlefieldSimulation(state.battlefieldSessionId);
    return {
        slot: {
            id: slotId,
            name,
            savedAt: payload.savedAt,
            summary: buildSaveSummary(payload.game),
            payloadVersion: payload.payloadVersion,
            payload,
        },
        meta,
    };
}

const scenarios = [
    buildScenarioSlot('slot_1', '跳弹场景1 · 击中沿途友军', 'hit'),
    buildScenarioSlot('slot_2', '跳弹场景2 · 掩体截住', 'cover'),
    buildScenarioSlot('slot_3', '跳弹场景3 · 身旁擦过', 'graze'),
    buildScenarioSlot('slot_4', '跳弹中段定格 · 空中与火花', 'mid', { preStepCount: 2 }),
];

const folders = [
    'node_modules/playwright-core/.local-browsers',
    '../silicon-hegemony/node_modules/playwright-core/.local-browsers',
    '../../../silicon-hegemony/node_modules/playwright-core/.local-browsers',
];
const chrome = process.env.CHROME_PATH ?? folders.filter(existsSync).flatMap((folder) => readdirSync(folder).map((dir) => resolve(
    folder,
    dir,
    dir.startsWith('chromium_headless_shell-') ? 'chrome-headless-shell-win64/chrome-headless-shell.exe' : 'chrome-win64/chrome.exe',
))).find(existsSync);
if (!chrome) process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
const { chromium } = await import('playwright');

const browser = await chromium.launch({
    headless: true,
    ...(chrome ? { executablePath: chrome } : {}),
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});

const errors = [];
const results = [];

try {
    await mkdir(out, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin === baseUrl.origin && url.pathname === '/ricochet-fixture-seed') {
            return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
        }
        if (url.origin === baseUrl.origin && url.pathname.endsWith('/api/mp/status')) return route.fulfill({ json: { ok: false } });
        if (url.origin === baseUrl.origin && url.pathname.endsWith('/api/llm/openai')) return route.fulfill({ json: { data: [] } });
        if (url.origin === 'https://fonts.googleapis.com') return route.fulfill({ contentType: 'text/css', body: '' });
        return url.origin === baseUrl.origin ? route.continue() : route.abort('blockedbyclient');
    });

    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.goto(new URL('/ricochet-fixture-seed', baseUrl).href);
    await page.evaluate(async (slotValues) => {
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
    }, scenarios.map((s) => s.slot));

    await page.addInitScript(() => {
        window.__siliconHegemonySuspendAiSchedulerForTest = true;
        const trace = {
            frames: [],
            sawRicochetProj: false,
            sawArmorRicochetImpact: false,
            impactKinds: [],
            shotAliveAfterBounce: false,
            shotFinished: false,
            targetShotId: null,
        };
        window.__ricochetTrace = trace;
        window.__resetRicochetTrace = (shotId) => {
            trace.frames.length = 0;
            trace.sawRicochetProj = false;
            trace.sawArmorRicochetImpact = false;
            trace.impactKinds.length = 0;
            trace.shotAliveAfterBounce = false;
            trace.shotFinished = false;
            trace.targetShotId = shotId;
        };
        const NativeWorker = window.Worker;
        window.Worker = class extends NativeWorker {
            constructor(url, options) {
                super(url, options);
                this.addEventListener('message', ({ data }) => {
                    if (data?.type !== 'frame' || !data.frame?.projectiles?.buffers) return;
                    const p = data.frame.projectiles;
                    const bufs = p.buffers;
                    const read = (key, Ctor, len) => (bufs[key] ? new Ctor(bufs[key].buffer, bufs[key].byteOffset, len) : null);
                    const pLen = p.projectileLength ?? 0;
                    const iLen = p.impactLength ?? 0;
                    const alive = read('alive', Uint8Array, pLen);
                    const projId = read('projId', Uint32Array, pLen);
                    const ricochetCount = read('ricochetCount', Uint8Array, pLen);
                    const impAlive = read('impAlive', Uint8Array, iLen);
                    const impKind = read('impKind', Uint8Array, iLen);
                    const impProjId = read('impProjId', Uint32Array, iLen);

                    let shotAlive = false;
                    if (alive && projId && ricochetCount) {
                        for (let i = 0; i < pLen; i += 1) {
                            if (!alive[i]) continue;
                            if (trace.targetShotId == null || projId[i] === trace.targetShotId) {
                                shotAlive = true;
                                if (ricochetCount[i] > 0) {
                                    trace.sawRicochetProj = true;
                                    trace.shotAliveAfterBounce = true;
                                }
                            }
                        }
                    }
                    if (impAlive && impKind) {
                        for (let i = 0; i < iLen; i += 1) {
                            if (!impAlive[i]) continue;
                            if (trace.targetShotId != null && impProjId && impProjId[i] && impProjId[i] !== trace.targetShotId) continue;
                            if (!trace.impactKinds.includes(impKind[i])) trace.impactKinds.push(impKind[i]);
                            if (impKind[i] === 24) trace.sawArmorRicochetImpact = true;
                        }
                    }
                    if (!shotAlive && (trace.sawRicochetProj || trace.sawArmorRicochetImpact || (data.frame.state?.stepCount ?? 0) > 6)) {
                        trace.shotFinished = true;
                    }
                    trace.frames.push({
                        step: data.frame.state?.stepCount ?? 0,
                        time: data.frame.state?.simTimeSec ?? 0,
                        shotAlive,
                        sawRicochetProj: trace.sawRicochetProj,
                        sawArmorRicochetImpact: trace.sawArmorRicochetImpact,
                    });
                });
            }
        };
    });

    for (const { slot, meta } of scenarios) {
        await page.goto(baseUrl.href, { waitUntil: 'domcontentloaded' });
        await page.evaluate((shotId) => window.__resetRicochetTrace(shotId), meta.shotId);
        await page.getByTestId('load-operation-btn').click({ timeout: 45000 });
        await page.getByTestId('save-slot-' + slot.id).getByRole('button', { name: /读取|载入|加载|Load/ }).click();
        await page.getByTestId('paused-banner').waitFor({ timeout: 45000 });
        await page.waitForFunction(
            () => Boolean(window.__siliconHegemonyMapSandboxTools?.read?.()?.actionClock?.source === 'worker'
                && window.__ricochetTrace.frames.length > 0),
            null,
            { timeout: 45000 },
        );

        // 收起右侧指挥面板并把视角聚焦并放大至战术近景，确保坦克、掩体、步兵与跳弹轨迹清晰可见
        const drawerToggle = page.getByRole('button', { name: /指挥面板/ }).first();
        if (await drawerToggle.isVisible().catch(() => false)) {
            await drawerToggle.click().catch(() => {});
        }
        await page.evaluate(([fx, fy]) => {
            window.__siliconHegemonyMapSandboxTools.focusPlane(fx, fy);
        }, meta.focus);
        await page.waitForTimeout(1400);
        await page.evaluate(() => {
            const map = window.__siliconHegemonyMapSandboxTools;
            for (let k = 0; k < 4; k += 1) map.zoomByPercent(100);
        });
        await page.waitForTimeout(1400);
        await page.evaluate(([fx, fy]) => {
            window.__siliconHegemonyMapSandboxTools.focusPlane(fx, fy);
        }, meta.focus);
        await page.waitForTimeout(900);

        if (meta.mode === 'mid') {
            assert.equal(meta.midRicochetCount, 1, 'mid checkpoint must be post-ricochet');
            await page.screenshot({ path: resolve(out, 'mid-ricochet-closeup.png') });
            const trace = await page.evaluate(() => ({
                sawRicochetProj: window.__ricochetTrace.sawRicochetProj,
                sawArmorRicochetImpact: window.__ricochetTrace.sawArmorRicochetImpact,
                impactKinds: [...window.__ricochetTrace.impactKinds],
            }));
            assert.equal(trace.sawRicochetProj, true, 'mid checkpoint Worker frame must carry ricochetCount=1');
            assert.equal(trace.sawArmorRicochetImpact, true, 'mid checkpoint Worker frame must carry ARMOR_RICOCHET impact');
            results.push({ mode: 'mid', shotId: meta.shotId, ...trace });
            continue;
        }

        await page.screenshot({ path: resolve(out, `${meta.mode}-before.png`) });

        // 解除暂停，让真实浏览器 Worker 按 20Hz 权威物理推进直到该炮弹完成跳弹与二次结算
        await page.getByTestId('paused-banner').click();
        await page.waitForFunction(
            () => window.__ricochetTrace.shotFinished,
            null,
            { timeout: 15000 },
        );
        await page.waitForTimeout(250);
        await page.screenshot({ path: resolve(out, `${meta.mode}-end.png`) });

        const tankAfter = await page.evaluate((uid) => window.__siliconHegemonyMapSandboxTools.selectUnit({ unitUid: uid }), meta.tankUid);
        const bystanderAfter = await page.evaluate((uid) => window.__siliconHegemonyMapSandboxTools.selectUnit({ unitUid: uid }), meta.bystanderUid);
        const trace = await page.evaluate(() => ({
            frameCount: window.__ricochetTrace.frames.length,
            sawRicochetProj: window.__ricochetTrace.sawRicochetProj,
            sawArmorRicochetImpact: window.__ricochetTrace.sawArmorRicochetImpact,
            impactKinds: [...window.__ricochetTrace.impactKinds],
        }));

        assert.ok(tankAfter, `${meta.mode}: 坦克应仍存在`);
        assert.equal(tankAfter.hp, meta.tankHpBefore, `${meta.mode}: 跳弹坦克血量不应减少`);
        assert.equal(trace.sawArmorRicochetImpact, true, `${meta.mode}: Worker 必须广播 ARMOR_RICOCHET(24) 事件`);
        if (meta.mode === 'hit') {
            assert.ok(
                !bystanderAfter || bystanderAfter.hp < meta.bystanderHpBefore,
                `hit: 沿途友军步兵必须受二次伤害 (before=${meta.bystanderHpBefore}, after=${bystanderAfter?.hp})`,
            );
        } else {
            assert.equal(
                bystanderAfter?.hp,
                meta.bystanderHpBefore,
                `${meta.mode}: 步兵必须零伤害 (before=${meta.bystanderHpBefore}, after=${bystanderAfter?.hp})`,
            );
        }

        results.push({
            mode: meta.mode,
            shotId: meta.shotId,
            tankHpBefore: meta.tankHpBefore,
            tankHpAfter: tankAfter.hp,
            bystanderHpBefore: meta.bystanderHpBefore,
            bystanderHpAfter: bystanderAfter?.hp ?? 0,
            impactKinds: trace.impactKinds,
            sawRicochetProj: trace.sawRicochetProj,
            sawArmorRicochetImpact: trace.sawArmorRicochetImpact,
            armorRicochetKindCode: IMPACT_KINDS.ARMOR_RICOCHET,
        });
    }

    assert.equal(errors.length, 0, `Page errors: ${errors.join('; ')}`);
    await writeFile(resolve(out, 'report.json'), JSON.stringify({ ok: true, results, errors }, null, 2));
    console.log(JSON.stringify({ ok: true, results }, null, 2));
} finally {
    await browser.close();
}
