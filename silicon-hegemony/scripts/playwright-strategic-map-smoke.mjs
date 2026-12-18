import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5199/silicon-hegemony';
const setupShotPath = '.codex/strategic-setup-preview.png';
const paperShotPath = '.codex/strategic-paper-map.png';
const darkShotPath = '.codex/strategic-dark-map.png';
const countryShotPath = '.codex/strategic-country-map.png';
const worldShotPath = '.codex/strategic-world-map.png';

const liveAiBaseUrl = process.env.LIVE_AI_TEST_BASE_URL || '';
const liveAiModel = process.env.LIVE_AI_TEST_MODEL || '';
const liveAiKey = process.env.LIVE_AI_TEST_KEY || '';
const runLiveAiTest = Boolean(liveAiBaseUrl && liveAiModel && liveAiKey);

const assert = (condition, message) => {
    if (!condition) throw new Error(message);
};

async function createCleanPage(browser, consoleProblems) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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
    const aiCheckboxes = page.locator('input[type="checkbox"]:visible');
    const cbCount = await aiCheckboxes.count();
    for (let i = 0; i < cbCount; i += 1) {
        if (await aiCheckboxes.nth(i).isChecked().catch(() => false)) {
            await aiCheckboxes.nth(i).click();
        }
    }
}

async function advanceWizardAndStart(page, { configureLiveAi = false } = {}) {
    // Step 0 -> Step 1 -> Step 2
    for (let step = 0; step < 2; step += 1) {
        await page.locator('button:visible').filter({ hasText: '下一步' }).last().click();
        await page.waitForTimeout(200);
    }

    if (configureLiveAi && runLiveAiTest) {
        await page.getByLabel(/模型名称|Model Name/).first().fill(liveAiModel);
        await page.getByLabel(/服务端点|Base URL/i).first().fill(liveAiBaseUrl);
        await page.getByLabel(/API Key|Secret/i).first().fill(liveAiKey);
        await page.locator('button:visible').filter({ hasText: '测试连接' }).first().click();
        await page.locator('.MuiAlert-standardSuccess, .MuiAlert-outlinedSuccess').first().waitFor({ timeout: 25000 });
    } else {
        await disableAllLlmSwitchesOnStep2(page);
    }

    await page.locator('button:visible').filter({ hasText: '下一步' }).last().click();
    await page.waitForTimeout(200);
    await page.locator('button:visible').filter({ hasText: '保存配置并开始' }).last().click();

    await page.getByTestId('map-runtime-strategic').waitFor({ timeout: 25000 });
    await page.waitForFunction(() => {
        if (typeof window.render_map_to_text !== 'function' || typeof window.render_game_to_text !== 'function') {
            return false;
        }
        const mapState = JSON.parse(window.render_map_to_text() || '{}');
        return mapState.mapRuntime === 'strategic' && mapState.renderedFlagCards >= 4;
    }, null, { timeout: 20000 });
}

const browser = await chromium.launch({ headless: true });
const consoleProblems = [];

try {
    await mkdir(dirname(paperShotPath), { recursive: true });

    // === Scenario 1: Procedural Campaign + Click-to-Order + Theme Switch + Optional Live AI ===
    const procCtx = await createCleanPage(browser, consoleProblems);
    try {
        const { page } = procCtx;
        await page.getByTestId('setup-campaign-map-preview').waitFor({ timeout: 10000 });
        await page.getByTestId('setup-reroll-seed-btn').click();
        await page.waitForTimeout(180);
        await page.screenshot({ path: setupShotPath, fullPage: false });

        await advanceWizardAndStart(page, { configureLiveAi: runLiveAiTest });

        const initialMap = await page.evaluate(() => JSON.parse(window.render_map_to_text() || '{}'));
        assert(initialMap.themeKey === 'paper_staff', `默认应为纸面军图：${JSON.stringify(initialMap)}`);
        assert(initialMap.regionCount >= 40, `随机战区数量异常：${initialMap.regionCount}`);
        assert(initialMap.formationCount > 0 && initialMap.formationCount < 400, `编制数量应远小于上万小人：${initialMap.formationCount}`);
        assert(initialMap.riverCount >= 2 && initialMap.railCount > 0, `缺少水系或铁路骨架：${JSON.stringify(initialMap)}`);

        // 真实鼠标点击画布交互：点中位于主画布可视区（不被右侧抽屉遮挡）的己方兵牌 -> 点中相邻目标下达命令
        const clickPair = await page.evaluate(() => {
            const game = JSON.parse(window.render_game_to_text?.() || '{}');
            const allCandidates = [
                ...(game.assaultCandidates || []),
                ...(game.movementCandidates || []),
            ];
            const flags = window.__siliconHegemonyMapSandboxTools?.getFlagHitBoxes?.() || [];
            const isClear = (pt) => pt && pt.x >= 380 && pt.x <= 1005 && pt.y >= 95 && pt.y <= 760;

            for (const cand of allCandidates) {
                const flag = flags.find((f) => f.factionId === 'faction_1' && f.territoryId === cand.fromTerritoryId);
                const targetPt = window.__siliconHegemonyMapSandboxTools?.getRegionScreenPoint?.(cand.toTerritoryId);
                const originPt = window.__siliconHegemonyMapSandboxTools?.getRegionScreenPoint?.(cand.fromTerritoryId);
                if (flag && targetPt && isClear({ x: flag.cx, y: flag.cy }) && isClear(targetPt)) {
                    return { ok: true, flag, targetPt, originPt, targetId: cand.toTerritoryId };
                }
            }
            // 回退任意候选（关闭右侧抽屉后再点击）
            const fallback = allCandidates[0];
            if (!fallback) return { ok: false, reason: 'no_diagnostic_candidate' };
            const flag = flags.find((f) => f.factionId === 'faction_1' && f.territoryId === fallback.fromTerritoryId)
                || flags.find((f) => f.factionId === 'faction_1');
            const targetPt = window.__siliconHegemonyMapSandboxTools?.getRegionScreenPoint?.(fallback.toTerritoryId);
            const originPt = flag ? window.__siliconHegemonyMapSandboxTools?.getRegionScreenPoint?.(flag.territoryId) : null;
            return { ok: Boolean(flag && targetPt), needsCloseDrawer: true, flag, targetPt, originPt, targetId: fallback.toTerritoryId };
        });

        assert(clickPair.ok, `无法解析交互式兵牌点击坐标：${JSON.stringify(clickPair)}`);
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
        await page.waitForTimeout(180);
        await page.evaluate(async () => {
            await window.advanceTime?.(1200);
        });

        try {
            await page.waitForFunction(() => {
                const m = JSON.parse(window.render_map_to_text?.() || '{}');
                return (m.renderedArrows ?? 0) >= 1;
            }, null, { timeout: 6000 });
        } catch (err) {
            const diag = await page.evaluate(({ tx, ty }) => {
                const el = document.elementFromPoint(tx, ty);
                const game = JSON.parse(window.render_game_to_text?.() || '{}');
                return {
                    map: JSON.parse(window.render_map_to_text?.() || '{}'),
                    hitEl: el ? `${el.tagName}.${String(el.className || '')}#${el.id || ''}` : null,
                    snackbarText: document.body.innerText.slice(0, 600),
                    activeMissions: game.missionCounts,
                    opCounts: game.operationCounts,
                    feedback: game.playerOperationFeedback,
                    factions: game.factions,
                };
            }, { tx: clickPair.targetPt.x, ty: clickPair.targetPt.y });
            throw new Error(`${err.message}\nclickPair=${JSON.stringify(clickPair)}\ndiag=${JSON.stringify(diag)}`);
        }

        // 再单步推进进入交火阶段（progress >= 0.25）：产生清晰的部分战线侵蚀突出部而不致瞬间打穿全歼
        await page.evaluate(async () => {
            await window.advanceTime?.(3100);
        });

        // 选中交战目标战区，展示左下地区详情卡（战线侵蚀占比条 + 守军韧性 + 师级编制）与实时切片突出部/态势箭头同屏
        if (clickPair.targetPt) {
            await page.mouse.click(clickPair.targetPt.x, clickPair.targetPt.y);
            await page.waitForTimeout(250);
        } else if (clickPair.originPt) {
            await page.mouse.click(clickPair.originPt.x, clickPair.originPt.y);
            await page.waitForTimeout(250);
        }
        await page.mouse.move(8, 8);
        await page.waitForTimeout(180);
        const paperMapWithArrows = await page.evaluate(() => JSON.parse(window.render_map_to_text() || '{}'));
        const frontlineCardVisible = await page.getByTestId('territory-frontline-status').isVisible().catch(() => false);
        assert(
            (paperMapWithArrows.contestedCount ?? 0) >= 1 && frontlineCardVisible,
            `进行中突击战应呈现战线部分侵蚀/突出部与韧性条：map=${JSON.stringify(paperMapWithArrows)}, cardVisible=${frontlineCardVisible}`,
        );
        await page.screenshot({ path: paperShotPath, fullPage: false });

        // 切换现代暗色沙盘主题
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
                const hasSummary = Boolean(aiState?.lastDecisionSummary);
                return Boolean(aiRecord) || hasSummary;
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
                `实网 AI (faction_2) 未产出决策记录：${JSON.stringify(liveAiSummary)}`,
            );
        }

        // === Scenario 2: Single Country Staff Map (China) ===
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
            await cp.evaluate(async () => {
                const g = JSON.parse(window.render_game_to_text?.() || '{}');
                const a = g.assaultCandidates?.[0];
                const m = g.movementCandidates?.[0];
                const actions = [];
                if (a) actions.push({ type: 'ATTACK', from_territory_id: a.fromTerritoryId, to_territory_id: a.toTerritoryId });
                if (m) actions.push({ type: 'MOVE', from_territory_id: m.fromTerritoryId, to_territory_id: m.toTerritoryId });
                if (actions.length > 0) {
                    await window.submitPlayerOperationsForTest?.({ factionId: 'faction_1', actions });
                    await window.advanceTime?.(1800);
                }
            });
            await cp.mouse.move(8, 8);
            await cp.waitForTimeout(200);
            countryMapState = await cp.evaluate(() => JSON.parse(window.render_map_to_text() || '{}'));
            assert(countryMapState.regionCount >= 15 && countryMapState.regionCount < 250, `单国战区规模异常：${JSON.stringify(countryMapState)}`);
            assert((countryMapState.renderedArrows ?? 0) >= 1, `单国模式应成功部署态势箭头：${JSON.stringify(countryMapState)}`);
            await cp.screenshot({ path: countryShotPath, fullPage: false });
        } finally {
            await countryCtx.context.close();
        }

        // === Scenario 3: Global World Staff Map ===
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
            await wp.waitForTimeout(200);
            worldMapState = await wp.evaluate(() => JSON.parse(window.render_map_to_text() || '{}'));
            assert(worldMapState.regionCount >= 4000, `世界素板地区总数应超过 4000：${JSON.stringify(worldMapState)}`);
            assert(worldMapState.formationCount > 0 && worldMapState.formationCount < 350, `世界素板应保持师/军团级旗帜编制而不堆满小人：${worldMapState.formationCount}`);
            await wp.screenshot({ path: worldShotPath, fullPage: false });
        } finally {
            await worldCtx.context.close();
        }

        assert(consoleProblems.length === 0, `页面存在报错：\n${consoleProblems.join('\n')}`);
        console.log(JSON.stringify({
            paperMapWithArrows,
            countryMapState,
            worldMapState,
            liveAiSummary,
            screenshots: [setupShotPath, paperShotPath, darkShotPath, countryShotPath, worldShotPath],
        }, null, 2));
    } finally {
        await procCtx.context.close();
    }
} finally {
    await browser.close();
}
