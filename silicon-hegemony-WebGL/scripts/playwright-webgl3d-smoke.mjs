import { existsSync, readdirSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

function resolveLocalChromiumExecutable() {
    const roots = [
        resolve(process.cwd(), 'node_modules/playwright-core/.local-browsers'),
        resolve(process.cwd(), '../silicon-hegemony/node_modules/playwright-core/.local-browsers'),
    ];
    for (const root of roots) {
        if (!existsSync(root)) continue;
        const dirs = readdirSync(root);
        const headlessDir = dirs.find((d) => d.startsWith('chromium_headless_shell-'));
        if (headlessDir) {
            const p = resolve(root, headlessDir, 'chrome-headless-shell-win64/chrome-headless-shell.exe');
            if (existsSync(p)) return p;
        }
        const chromeDir = dirs.find((d) => d.startsWith('chromium-'));
        if (chromeDir) {
            const p = resolve(root, chromeDir, 'chrome-win64/chrome.exe');
            if (existsSync(p)) return p;
        }
    }
    return undefined;
}

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5199/silicon-hegemony';
const paperShotPath = '.codex/webgl3d-paper-sandtable.png';
const darkShotPath = '.codex/webgl3d-dark-sandtable.png';
const topdownShotPath = '.codex/webgl3d-topdown.png';
const countryShotPath = '.codex/webgl3d-country.png';
const worldShotPath = '.codex/webgl3d-world.png';

const liveAiBaseUrl = process.env.LIVE_AI_TEST_BASE_URL || '';
const liveAiModel = process.env.LIVE_AI_TEST_MODEL || '';
const liveAiKey = process.env.LIVE_AI_TEST_KEY || '';
// Offline mode still uses the real UI, WebGL and local simulation. Stub the
// two optional services so no developer credentials or backend are needed.
const localOnly = process.argv.includes('--local-only');
const runLiveAiTest = !localOnly && Boolean(liveAiBaseUrl && liveAiModel && liveAiKey);

const assert = (condition, message) => {
    if (!condition) throw new Error(message);
};

async function createCleanPage(browser, consoleProblems) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    if (localOnly) {
        const origin = new URL(baseUrl).origin;
        await context.route('**/*', (route) => {
            const url = new URL(route.request().url());
            if (url.origin === origin && url.pathname.endsWith('/api/mp/status')) {
                return route.fulfill({ json: { ok: false } });
            }
            if (url.origin === origin && url.pathname.endsWith('/api/llm/openai')) {
                return route.fulfill({ json: { data: [] } });
            }
            if (url.origin === 'https://fonts.googleapis.com') return route.fulfill({ contentType: 'text/css', body: '' });
            if (url.origin !== origin) return route.abort('blockedbyclient');
            return route.continue();
        });
    }
    const page = await context.newPage();
    page.on('pageerror', (error) => consoleProblems.push(`[pageerror] ${error.message}`));
    page.on('console', (msg) => {
        if (msg.type() === 'error') {
            const text = msg.text();
            if (!text.includes('favicon.ico')) {
                consoleProblems.push(`[console:error] ${text}`);
            }
        }
    });
    await page.addInitScript(() => {
        window.localStorage.clear();
        window.sessionStorage.clear();
        window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    });
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('button:visible').filter({ hasText: '本地游玩' }).first().click();
    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 20000 });
    return { context, page };
}

async function disableAllLlmSwitchesOnStep2(page) {
    const localRuleButtons = page.getByRole('button', { name: '本地规则', exact: true });
    for (let i = 0; i < await localRuleButtons.count(); i += 1) {
        const button = localRuleButtons.nth(i);
        if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
    }
    const aiCheckboxes = page.locator('input[type="checkbox"]:visible');
    const cbCount = await aiCheckboxes.count();
    for (let i = 0; i < cbCount; i += 1) {
        if (await aiCheckboxes.nth(i).isChecked().catch(() => false)) {
            await aiCheckboxes.nth(i).click();
        }
    }
}

async function advanceWizardAndStart(page, { configureLiveAi = false, verifyMultiFactionScroll = false, physical = false } = {}) {
    if (verifyMultiFactionScroll) {
        // 选中 4 势力预设，验证势力配置与 AI 配置界面均可正常上下滚动且无截断
        await page.locator('.MuiChip-root').filter({ hasText: /^4$/ }).first().click();
        await page.waitForTimeout(150);
    }

    // Step 0 -> Step 1 (势力配置)
    await page.locator('button:visible').filter({ hasText: '下一步' }).last().click();
    await page.waitForTimeout(200);

    if (verifyMultiFactionScroll) {
        const step1Scroll = await page.evaluate(() => {
            const stage = document.querySelector('.sh-backdrop-stage');
            if (!stage) return null;
            const before = stage.scrollTop;
            stage.scrollTop = stage.scrollHeight;
            return {
                scrollHeight: stage.scrollHeight,
                clientHeight: stage.clientHeight,
                afterScrollTop: stage.scrollTop,
                before,
                overflowY: window.getComputedStyle(stage).overflowY,
            };
        });
        assert(
            step1Scroll && step1Scroll.overflowY === 'auto' && step1Scroll.scrollHeight > step1Scroll.clientHeight && step1Scroll.afterScrollTop > 0,
            `Step 1 势力配置未能正常纵向滚动：${JSON.stringify(step1Scroll)}`,
        );
    }

    // Step 1 -> Step 2 (AI 服务配置)
    await page.locator('button:visible').filter({ hasText: '下一步' }).last().click();
    await page.waitForTimeout(200);

    if (verifyMultiFactionScroll) {
        const step2Scroll = await page.evaluate(() => {
            const stage = document.querySelector('.sh-backdrop-stage');
            if (!stage) return null;
            stage.scrollTop = stage.scrollHeight;
            const keyInputs = Array.from(document.querySelectorAll('input[type="password"]')).map((el) => el.value);
            const after = stage.scrollTop;
            stage.scrollTop = 0;
            return {
                scrollHeight: stage.scrollHeight,
                clientHeight: stage.clientHeight,
                afterScrollTop: after,
                initialKeyValues: keyInputs,
            };
        });
        assert(
            step2Scroll && step2Scroll.scrollHeight > step2Scroll.clientHeight && step2Scroll.afterScrollTop > 0,
            `Step 2 AI 配置界面未能正常纵向滚动：${JSON.stringify(step2Scroll)}`,
        );
        assert(
            step2Scroll.initialKeyValues.every((v) => v === ''),
            `API Key 输入框不应预填伪装哨兵密码点：${JSON.stringify(step2Scroll.initialKeyValues)}`,
        );
    }

    if (configureLiveAi && runLiveAiTest) {
        await page.getByLabel(/模型名称|Model Name/).first().fill(liveAiModel);
        await page.getByLabel(/服务端点|Base URL/i).first().fill(liveAiBaseUrl);
        await page.getByLabel(/API Key|Secret/i).first().fill(liveAiKey);
        const syncAllBtn = page.locator('button:visible').filter({ hasText: '同步到全部 AI 势力' }).first();
        if (await syncAllBtn.count() > 0) {
            await syncAllBtn.click();
            await page.waitForTimeout(150);
            const syncedKeys = await page.evaluate(() => Array.from(document.querySelectorAll('input[type="password"]')).map((el) => el.value));
            assert(syncedKeys.every((v) => v === liveAiKey), `一键同步全部 AI 密钥失败：${JSON.stringify(syncedKeys)}`);
        }
        await page.locator('button:visible').filter({ hasText: '测试连接' }).first().click();
        await page.locator('.MuiAlert-standardSuccess, .MuiAlert-outlinedSuccess').first().waitFor({ timeout: 25000 });
    } else {
        await disableAllLlmSwitchesOnStep2(page);
    }

    await page.locator('button:visible').filter({ hasText: '下一步' }).last().click();
    await page.waitForTimeout(200);
    await page.locator('button:visible').filter({ hasText: '保存配置并开始' }).last().click();

    await page.getByTestId('map-runtime-webgl3d').waitFor({ timeout: 25000 });
    await page.waitForFunction((needsModels) => {
        if (typeof window.render_map_to_text !== 'function' || typeof window.render_game_to_text !== 'function') {
            return false;
        }
        const mapState = JSON.parse(window.render_map_to_text() || '{}');
        const rendered = needsModels ? mapState.renderedUnitModels > 0 : mapState.renderedFlagCards >= 4;
        return mapState.mapRuntime === 'webgl3d' && rendered && (mapState.drawCalls ?? 0) > 0;
    }, physical, { timeout: 25000 });
}

const executablePath = resolveLocalChromiumExecutable();
const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});
const consoleProblems = [];

async function runMapChecks() {
    await mkdir(dirname(paperShotPath), { recursive: true });

    // === 1. Procedural 3D Sandtable + Preset Camera + Click-to-Order + GPU Erosion Shader + Dark Ops + Live AI ===
    const procCtx = await createCleanPage(browser, consoleProblems);
    try {
        const { page } = procCtx;
        await page.getByTestId('setup-campaign-map-preview').waitFor({ timeout: 10000 });
        await advanceWizardAndStart(page, { configureLiveAi: runLiveAiTest, verifyMultiFactionScroll: true });

        const canvasCount = await page.locator('[data-testid="map-runtime-webgl3d"] canvas').count();
        assert(canvasCount === 2, `Expected WebGL + Overlay 2 canvases, got ${canvasCount}`);

        const initialMap = await page.evaluate(() => JSON.parse(window.render_map_to_text() || '{}'));
        assert(initialMap.mapRuntime === 'webgl3d', `Expected webgl3d runtime: ${JSON.stringify(initialMap)}`);
        assert(initialMap.themeKey === 'paper_staff', `Expected paper_staff theme: ${JSON.stringify(initialMap)}`);
        assert(initialMap.viewPreset === 'sandtable' && initialMap.cameraPitchDeg >= 25, `Expected 3D sandtable pitch: ${JSON.stringify(initialMap)}`);
        assert(initialMap.drawCalls > 0 && initialMap.drawCalls < 80, `Draw calls too high: ${initialMap.drawCalls}`);

        // Toggle Top-down View & verify pitch settles cleanly
        await page.getByTestId('toggle-camera-preset').click();
        await page.waitForFunction(() => {
            const m = JSON.parse(window.render_map_to_text() || '{}');
            return m.viewPreset === 'topdown' && m.cameraPitchDeg <= 6;
        }, null, { timeout: 6000 });
        await page.waitForTimeout(120);
        await page.screenshot({ path: topdownShotPath, fullPage: false });

        // Switch back to 3D Sandtable view and let camera settle cleanly before picking screen coordinates
        await page.getByTestId('toggle-camera-preset').click();
        await page.waitForFunction(() => {
            const m = JSON.parse(window.render_map_to_text() || '{}');
            return m.viewPreset === 'sandtable' && m.cameraPitchDeg >= 32;
        }, null, { timeout: 6000 });
        await page.waitForTimeout(160);

        // Pick human flag + adjacent hostile/friendly target in clear viewport area and click-to-order
        const clickPair = await page.evaluate(() => {
            const game = JSON.parse(window.render_game_to_text?.() || '{}');
            const assaultCandidates = game.assaultCandidates || [];
            const fallbackCandidates = [...assaultCandidates, ...(game.movementCandidates || [])];
            const flags = window.__siliconHegemonyMapSandboxTools?.getFlagHitBoxes?.() || [];
            const isClear = (pt) => pt && pt.x >= 380 && pt.x <= 1005 && pt.y >= 95 && pt.y <= 760;

            for (const cand of assaultCandidates) {
                const flag = flags.find((f) => f.factionId === 'faction_1' && f.territoryId === cand.fromTerritoryId);
                const targetPt = window.__siliconHegemonyMapSandboxTools?.getRegionScreenPoint?.(cand.toTerritoryId);
                if (flag && targetPt && isClear({ x: flag.cx, y: flag.cy }) && isClear(targetPt)) {
                    return { ok: true, flag, targetPt, targetId: cand.toTerritoryId };
                }
            }
            const fallback = assaultCandidates[0] || fallbackCandidates[0];
            if (!fallback) return { ok: false, reason: 'no_diagnostic_candidate' };
            const flag = flags.find((f) => f.factionId === 'faction_1' && f.territoryId === fallback.fromTerritoryId)
                || flags.find((f) => f.factionId === 'faction_1');
            const targetPt = window.__siliconHegemonyMapSandboxTools?.getRegionScreenPoint?.(fallback.toTerritoryId);
            return { ok: Boolean(flag && targetPt), needsCloseDrawer: true, flag, targetPt, targetId: fallback.toTerritoryId };
        });

        assert(clickPair.ok, `Unable to resolve flag/target pair: ${JSON.stringify(clickPair)}`);
        if (clickPair.needsCloseDrawer) {
            await page.locator('.game-hud-panel--right button').first().click().catch(() => {});
            await page.waitForTimeout(220);
        }

        await page.mouse.click(clickPair.flag.cx, clickPair.flag.cy);
        await page.waitForFunction(() => {
            const m = JSON.parse(window.render_map_to_text?.() || '{}');
            return Boolean(m.selectedFormationId);
        }, null, { timeout: 6000 });
        if (clickPair.targetPt.x <= 370) {
            await page.locator('[data-testid="territory-details-drawer"] button').first().click().catch(() => {});
            await page.waitForTimeout(180);
        }

        await page.mouse.click(clickPair.targetPt.x, clickPair.targetPt.y);
        await page.waitForTimeout(200);
        await page.evaluate(async () => {
            await window.advanceTime?.(1200);
        });
        try {
            await page.waitForFunction(() => {
                const m = JSON.parse(window.render_map_to_text?.() || '{}');
                return (m.renderedArrows ?? 0) >= 1;
            }, null, { timeout: 8000 });
        } catch (err) {
            const diag = await page.evaluate(({ tx, ty }) => {
                const el = document.elementFromPoint(tx, ty);
                const game = JSON.parse(window.render_game_to_text?.() || '{}');
                return {
                    map: JSON.parse(window.render_map_to_text?.() || '{}'),
                    hitEl: el ? `${el.tagName}.${String(el.className || '')}#${el.id || ''}` : null,
                    feedback: game.playerOperationFeedback,
                    missionCounts: game.missionCounts,
                    opCounts: game.operationCounts,
                    assaultCandidates: game.assaultCandidates?.slice(0, 3),
                };
            }, { tx: clickPair.targetPt.x, ty: clickPair.targetPt.y });
            throw new Error(`${err.message}\nconsoleProblems=${JSON.stringify(consoleProblems)}\nclickPair=${JSON.stringify(clickPair)}\ndiag=${JSON.stringify(diag)}`);
        }

        // Re-click target first and advance until this specific target enters frontline contest (accounts for terrain march duration)
        await page.mouse.click(clickPair.targetPt.x, clickPair.targetPt.y);
        await page.waitForTimeout(200);
        await page.mouse.move(8, 8);

        let frontlineCardVisible = false;
        for (let step = 0; step < 12; step += 1) {
            await page.evaluate(async () => {
                await window.advanceTime?.(700);
            });
            await page.waitForTimeout(80);
            frontlineCardVisible = await page.getByTestId('territory-frontline-status').isVisible().catch(() => false);
            const m = await page.evaluate(() => JSON.parse(window.render_map_to_text?.() || '{}'));
            if (frontlineCardVisible && (m.contestedCount ?? 0) >= 1) break;
        }
        await page.waitForTimeout(180);

        const paperMapWithArrows = await page.evaluate(() => JSON.parse(window.render_map_to_text() || '{}'));
        frontlineCardVisible = await page.getByTestId('territory-frontline-status').isVisible().catch(() => false);
        assert(
            (paperMapWithArrows.contestedCount ?? 0) >= 1 && frontlineCardVisible,
            `Expected contested GPU frontline + card: map=${JSON.stringify(paperMapWithArrows)}, cardVisible=${frontlineCardVisible}`,
        );
        await page.screenshot({ path: paperShotPath, fullPage: false });

        // Switch theme to Dark Ops
        await page.getByTestId('toggle-map-theme-btn').click();
        await page.waitForFunction(() => {
            const m = JSON.parse(window.render_map_to_text?.() || '{}');
            return m.themeKey === 'dark_ops';
        }, null, { timeout: 8000 });
        await page.mouse.move(8, 8);
        await page.waitForTimeout(250);
        await page.screenshot({ path: darkShotPath, fullPage: false });

        let liveAiSummary = null;
        if (runLiveAiTest) {
            await page.evaluate(async () => {
                await window.advanceTime?.(4500);
            });
            await page.waitForFunction(() => {
                const g = JSON.parse(window.render_game_to_text?.() || '{}');
                const aiState = g.aiStates?.faction_2;
                if (aiState?.lastError) {
                    throw new Error(`AI faction_2 error: ${aiState.lastError}`);
                }
                const aiRecord = (g.latestAiDecisionRecords || []).find((r) => r.factionId === 'faction_2');
                return Boolean(aiRecord) || Boolean(aiState?.lastDecisionSummary);
            }, null, { timeout: 55000 });
            liveAiSummary = await page.evaluate(() => {
                const g = JSON.parse(window.render_game_to_text?.() || '{}');
                return {
                    aiState: g.aiStates?.faction_2,
                    aiRecords: (g.latestAiDecisionRecords || []).filter((r) => r.factionId === 'faction_2'),
                };
            });
            assert(
                (liveAiSummary.aiRecords?.length ?? 0) >= 1 || Boolean(liveAiSummary.aiState?.lastDecisionSummary),
                `Live AI did not produce decision record: ${JSON.stringify(liveAiSummary)}`,
            );
        }

        // === 2. Single Country 3D Sandtable (China) ===
        const countryCtx = await createCleanPage(browser, consoleProblems);
        let countryMapState = null;
        try {
            const cp = countryCtx.page;
            await cp.getByTestId('setup-mode-country').click();
            await cp.getByTestId('setup-map-country-select').waitFor({ timeout: 25000 });
            await cp.waitForFunction(() => {
                const el = document.querySelector('[data-testid="setup-map-country-select"]');
                return el && el.getAttribute('aria-disabled') !== 'true';
            }, null, { timeout: 25000 });
            await cp.waitForTimeout(300);

            await advanceWizardAndStart(cp, { configureLiveAi: false });
            await cp.locator('.game-hud-panel--right button').first().click().catch(() => {});
            await cp.evaluate(async () => {
                const g = JSON.parse(window.render_game_to_text?.() || '{}');
                const a = g.assaultCandidates?.[0];
                const m = g.movementCandidates?.[0];
                const actions = [];
                if (a) actions.push({ type: 'ATTACK', from_territory_id: a.fromTerritoryId, to_territory_id: a.toTerritoryId });
                if (m) actions.push({ type: 'MOVE', from_territory_id: m.fromTerritoryId, to_territory_id: m.toTerritoryId });
                if (actions.length > 0) {
                    await window.submitPlayerOperationsForTest?.({ factionId: 'faction_1', actions });
                    await window.advanceTime?.(1400);
                    await window.advanceTime?.(1800);
                }
            });
            await cp.mouse.move(8, 8);
            await cp.waitForTimeout(350);
            countryMapState = await cp.evaluate(() => JSON.parse(window.render_map_to_text() || '{}'));
            assert(countryMapState.regionCount >= 15 && countryMapState.regionCount < 250, `Country count mismatch: ${JSON.stringify(countryMapState)}`);
            assert((countryMapState.renderedArrows ?? 0) >= 1, `Country 3D arrows expected: ${JSON.stringify(countryMapState)}`);
            assert(
                (countryMapState.indicatorsDebug?.arrows || []).every((a) => a.srcId && a.dstId && a.srcId !== a.dstId && a.factionId),
                `Unexpected invalid/neutral arrow on China: ${JSON.stringify(countryMapState.indicatorsDebug)}`,
            );
            assert((countryMapState.contestedCount ?? 0) >= 1, `Country dynamic frontline erosion expected on China: ${JSON.stringify(countryMapState)}`);
            await cp.screenshot({ path: countryShotPath, fullPage: false });
        } finally {
            await countryCtx.context.close();
        }

        // === 3. Global World 3D Sandtable (4500+ batched single-mesh regions) ===
        const worldCtx = await createCleanPage(browser, consoleProblems);
        let worldMapState = null;
        try {
            const wp = worldCtx.page;
            await wp.getByTestId('setup-mode-world').click();
            await wp.waitForFunction(() => {
                const el = document.querySelector('[data-testid="setup-start-scope-select"]');
                return el && el.getAttribute('aria-disabled') !== 'true';
            }, null, { timeout: 25000 });
            await wp.waitForTimeout(300);

            await advanceWizardAndStart(wp, { configureLiveAi: false });
            await wp.locator('.game-hud-panel--right button').first().click().catch(() => {});
            await wp.evaluate(async () => {
                const g = JSON.parse(window.render_game_to_text?.() || '{}');
                const a = g.assaultCandidates?.[0];
                if (a) {
                    await window.submitPlayerOperationsForTest?.({
                        factionId: 'faction_1',
                        actions: [{ type: 'ATTACK', from_territory_id: a.fromTerritoryId, to_territory_id: a.toTerritoryId }],
                    });
                    await window.advanceTime?.(1800);
                }
            });
            await wp.mouse.move(8, 8);
            await wp.waitForTimeout(700);
            worldMapState = await wp.evaluate(() => JSON.parse(window.render_map_to_text() || '{}'));
            assert(worldMapState.regionCount >= 4000, `World region count < 4000: ${JSON.stringify(worldMapState)}`);
            assert(worldMapState.drawCalls > 0 && worldMapState.drawCalls < 80, `World draw calls too high: ${worldMapState.drawCalls}`);
            assert(worldMapState.formationCount > 0 && worldMapState.formationCount < 350, `Unexpected formation count: ${worldMapState.formationCount}`);
            await wp.screenshot({ path: worldShotPath, fullPage: false });
        } finally {
            await worldCtx.context.close();
        }

        assert(consoleProblems.length === 0, `Console/page errors detected:\n${consoleProblems.join('\n')}`);
        console.log(JSON.stringify({
            paperMapWithArrows,
            countryMapState,
            worldMapState,
            liveAiSummary,
            screenshots: [topdownShotPath, paperShotPath, darkShotPath, countryShotPath, worldShotPath],
        }, null, 2));
    } finally {
        await procCtx.context.close();
    }
}

try {
    if (process.argv.includes('--civic') || process.argv.includes('--economy')) {
        const civic = process.argv.includes('--civic');
        const run = civic ? (await import('./sandbox-civic-smoke.mjs')).runCivicChecks
            : (await import('./sandbox-economy-smoke.mjs')).runEconomyChecks;
        const { context, page } = await createCleanPage(browser, consoleProblems);
        try {
            await run(page, advanceWizardAndStart);
            assert(!consoleProblems.length, consoleProblems.join('\n'));
        } finally {
            await context.close();
        }
    } else {
        await runMapChecks();
    }
} finally {
    await browser.close();
}
