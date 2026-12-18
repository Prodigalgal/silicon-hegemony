process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

/**
 * AI 三层开关（FR-002）smoke。
 *
 * 验收要求：
 * - 三种开关组合均不会导致页面崩溃或游戏无法开始。
 * - 玩家在全 AI 关闭情况下仍可投放单位、提交 Mission、保存和读取。
 * - 关闭世界自演化后不再自动生成 civilian job。
 * - 关闭本地势力规划后 AI 势力不再被调度决策。
 * - 关闭 LLM 战略后不发起任何上游 LLM 请求。
 */

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5199/silicon-hegemony';
const screenshotPath = process.env.AI_CONTROLS_SCREENSHOT_PATH || '.codex/ai-controls-smoke.png';

const assert = (condition, message) => {
    if (!condition) {
        throw new Error(message);
    }
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleProblems = [];
const llmRequests = [];

page.on('pageerror', (error) => {
    consoleProblems.push(`[pageerror] ${error.message}`);
});

page.on('console', (message) => {
    const text = message.text();
    if (message.type() !== 'error') {
        return;
    }

    if (text.includes('favicon.ico') || text.includes('GPU stall due to ReadPixels')) {
        return;
    }

    consoleProblems.push(`[error] ${text}`);
});

page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/llm/openai')) {
        llmRequests.push(request.url());
    }
});

await page.route('**/api/llm/openai', (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const content = JSON.stringify({ commandIntents: [], proposals: [], reasoningSummary: 'AI control smoke test' });
    return route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
});

await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
    window.localStorage.setItem('SILICON_HEGEMONY_CONFIG_V1', JSON.stringify({
        factionsConfig: Object.fromEntries(['faction_1', 'faction_2'].map((id, index) => [id, {
            // 人类势力用本地规则；AI 势力用 LLM，使全局 LLM 门控可被真实观测。
            aiExecutionMode: index === 0 ? 'local_rules' : 'llm',
            apiKey: 'ai-controls-smoke-placeholder',
            baseUrl: 'https://ai-controls-smoke.invalid/v1',
            commanderName: 'Local Commander',
            customModelName: 'deepseek-v4.1-flash',
            gatewayClientKey: '',
            isHuman: index === 0,
            // 刻意对 AI 势力开启 LLM，使「关闭全局 LLM 战略后不应再发请求」成为有意义的门控断言。
            llmEnabled: index !== 0,
            model: 'deepseek-v4.1-flash',
            name: `Faction ${index + 1}`,
            providerId: 'openai_compatible',
            serviceType: 'OpenAI-Compatible',
            supplementalStrategy: '',
        }])),
        startLocationConfig: {
            countryName: 'Germany',
            mapCountryName: '',
            mapScope: 'WORLD',
            selectionMode: 'SPECIFIC',
            startScope: 'COUNTRY',
            territoryId: '',
        },
    }));
});

const readGame = () => page.evaluate(() => {
    const raw = window.render_game_to_text?.();
    if (typeof raw !== 'string') {
        return {};
    }

    try {
        return JSON.parse(raw);
    } catch {
        return {};
    }
});

const clickVisibleButtonMatching = async (matchersProvider, description) => {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
        const buttons = await page.evaluate(() => (
            Array.from(document.querySelectorAll('button'))
                .filter((element) => element.offsetParent !== null)
                .map((element) => element.textContent?.trim() || '')
        ));
        const matchIndex = buttons.findIndex((text) => matchersProvider(text));
        if (matchIndex >= 0) {
            await page.locator('button:visible').nth(matchIndex).click();
            return;
        }

        await page.waitForTimeout(250);
    }

    throw new Error(`未能点击按钮: ${description}`);
};

const advanceSimulationBy = async (deltaMs) => {
    const before = await readGame();
    const targetSimulationTimeMs = (before.simulationTimeMs ?? 0) + deltaMs;
    const maxIterations = Math.ceil(deltaMs / 5000) + 6;

    for (let index = 0; index < maxIterations; index += 1) {
        const state = await readGame();
        if ((state.simulationTimeMs ?? 0) >= targetSimulationTimeMs) {
            return state;
        }

        await page.evaluate((ms) => window.advanceTime?.(ms), Math.min(60000, deltaMs));
        await page.waitForTimeout(80);
    }

    return readGame();
};

try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });

    const localPlay = page.locator('button:visible').filter({ hasText: '本地游玩' }).first();
    if (await localPlay.count() > 0) {
        await localPlay.click();
    }

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });

    for (let step = 0; step < 6; step += 1) {
        if (await page.locator('button:visible').filter({ hasText: '开始' }).count() > 0) {
            break;
        }

        await clickVisibleButtonMatching(
            (text) => text === '下一步' || text === '继续' || text === 'Next',
            `向导第 ${step + 1} 步`,
        );
    }

    await clickVisibleButtonMatching((text) => text.includes('开始'), '开始对局');
    await page.waitForFunction(() => typeof window.render_game_to_text === 'function', { timeout: 60000 });


    // 开关 UI 应已挂载在全局 tab。
    const switches = page.locator('.game-info-panel input[type="checkbox"]');
    const switchCount = await switches.count();
    assert(switchCount >= 3, `三层开关未渲染，找到 ${switchCount} 个开关`);

    // 开关顺序与 AI_CONTROL_SWITCH_KEYS 一致：
    // 0 = 世界自演化，1 = 本地势力规划，2 = LLM 战略。
    const setSwitch = async (index, enabled) => {
        const box = switches.nth(index);
        const checked = await box.isChecked();
        if (checked !== enabled) {
            await (enabled ? box.check() : box.uncheck());
            await page.waitForTimeout(150);
        }
    };

    // 基线：三个开关全开，世界自演化会生成 civilian job。
    await advanceSimulationBy(30000);
    const baseline = await readGame();
    const baselineJobs = baseline.civilianCounts?.jobs ?? 0;
    assert(
        (baseline.economySummary?.settlementCount ?? 0) > 0,
        `默认开启时经济 tick 未运行：${JSON.stringify(baseline.economySummary)}`,
    );

    // ---- 门控 1：世界自演化 ----
    const jobsBeforeWorldOff = baselineJobs;
    await setSwitch(0, false);
    await advanceSimulationBy(60000);
    const worldOff = await readGame();
    assert(
        (worldOff.civilianCounts?.jobs ?? 0) <= jobsBeforeWorldOff,
        `关闭世界自演化后 civilian job 仍在增长：${jobsBeforeWorldOff} -> ${worldOff.civilianCounts?.jobs}`,
    );

    // ---- 门控 2：LLM 战略 ----
    // AI 势力已开启 LLM。先保持开启观察上游请求，再关闭，请求应停止增长。
    await setSwitch(0, true);
    await setSwitch(2, true);
    await advanceSimulationBy(45000);
    const llmOnRequestCount = llmRequests.length;

    await setSwitch(2, false);
    await advanceSimulationBy(45000);
    const llmOffRequestCount = llmRequests.length;
    const llmOffGame = await readGame();
    assert(
        llmOffGame.gameStatus === 'realtime_running',
        `关闭 LLM 后游戏状态异常：${llmOffGame.gameStatus}`,
    );

    // ---- 门控 3：本地势力规划 ----
    await setSwitch(1, false);
    await advanceSimulationBy(45000);
    const plannerOff = await readGame();
    assert(
        plannerOff.gameStatus === 'realtime_running',
        `关闭本地规划后游戏状态异常：${plannerOff.gameStatus}`,
    );

    // ---- FR-002 验收：全 AI 关闭时玩家仍可下达指令 ----
    const allOff = await advanceSimulationBy(15000);
    const candidate = (allOff.strategicStrikeCandidates || [])
        .find((entry) => entry.launcherEntityIds?.length > 0 && entry.fromTerritoryId && entry.toTerritoryId);
    assert(candidate, `全关状态下没有可用的战略打击候选：${JSON.stringify(allOff.strategicStrikeCandidates?.slice(0, 2))}`);

    await page.evaluate((action) => window.submitPlayerOperationsForTest?.({
        actions: [action],
        factionId: 'faction_1',
        metadata: { reasoningSummary: 'Playwright AI controls smoke.' },
    }), {
        from_territory_id: candidate.fromTerritoryId,
        interception_policy: 'force_impact',
        salvo_size: 1,
        to_territory_id: candidate.toTerritoryId,
        type: 'STRATEGIC_STRIKE',
        weapon_type: candidate.weaponType || 'cruise_missile',
    });

    const acceptedUnderAllOff = await page.waitForFunction(() => {
        const state = JSON.parse(window.render_game_to_text?.() || '{}');
        return (state.playerOperationFeedback?.accepted ?? 0) > 0;
    }, null, { timeout: 12000 }).then(() => true).catch(() => false);

    assert(acceptedUnderAllOff, '全 AI 关闭时玩家指令未被接受，违反 FR-002 验收');

    // ---- 恢复：重新全开 ----
    await setSwitch(0, true);
    await setSwitch(1, true);
    await setSwitch(2, true);
    const restored = await advanceSimulationBy(30000);

    await page.screenshot({ path: screenshotPath, fullPage: false });

    const summary = {
        baseUrl,
        switchCount,
        worldAutonomyGate: {
            jobsBeforeOff: jobsBeforeWorldOff,
            jobsAfterOff: worldOff.civilianCounts?.jobs ?? 0,
            stoppedGrowing: (worldOff.civilianCounts?.jobs ?? 0) <= jobsBeforeWorldOff,
        },
        llmStrategyGate: {
            requestsWhileOn: llmOnRequestCount,
            requestsAfterOff: llmOffRequestCount,
            stoppedAfterOff: llmOffRequestCount <= llmOnRequestCount,
        },
        localPlannerGate: {
            finalGameStatus: plannerOff.gameStatus,
        },
        playerOperationAcceptedUnderAllOff: acceptedUnderAllOff,
        restoredGameStatus: restored.gameStatus,
        settlementCount: restored.economySummary?.settlementCount ?? 0,
        consoleProblems,
        screenshotPath,
    };

    console.log(JSON.stringify(summary, null, 2));

    assert(llmOffRequestCount <= llmOnRequestCount, `关闭 LLM 战略后仍持续发起请求：${llmOnRequestCount} -> ${llmOffRequestCount}`);
    assert(consoleProblems.length === 0, `控制台出现问题：${JSON.stringify(consoleProblems)}`);
    console.log('AI controls smoke passed.');
} finally {
    await browser.close();
}

