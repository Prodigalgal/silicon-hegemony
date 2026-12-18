process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

/**
 * 验证真实浏览器里 AI 决策是否走通新接入的 OpenAI-compatible 端点
 * （deepseek-v4.1-flash @ zhenze-huhehaote.cmecloud.cn）。
 *
 * 与其它 smoke 不同，本脚本刻意保持 LLM 开启，并等待 AI 调度器产出决策记录，
 * 用于确认「配置 -> 代理 -> 上游 -> 解析 -> 准入」整条链路可用。
 */

const endpointApiKey = process.env.AI_ENDPOINT_API_KEY?.trim();
if (!endpointApiKey) throw new Error('Set AI_ENDPOINT_API_KEY to run live AI smoke.');

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5199/silicon-hegemony';
const endpointBaseUrl = process.env.AI_ENDPOINT_BASE_URL || 'https://zhenze-huhehaote.cmecloud.cn/tokenplan/v1';
const endpointModel = process.env.AI_ENDPOINT_MODEL || 'deepseek-v4.1-flash';
const decisionWaitMs = Number(process.env.AI_DECISION_WAIT_MS || 90000);
const screenshotPath = process.env.AI_LIVE_DECISION_SCREENSHOT_PATH || '.codex/ai-live-decision-smoke.png';

const assert = (condition, message) => {
    if (!condition) {
        throw new Error(message);
    }
};

const buildFactionConfig = (index) => ({
    baseUrl: endpointBaseUrl,
    apiKey: endpointApiKey,
    commanderName: index === 0 ? 'Local Commander' : 'Technocratic Planner',
    customModelName: endpointModel,
    gatewayClientKey: '',
    // 仅人控势力，其余为 LLM 势力，确保调度器会真正发起上游请求。
    isHuman: index === 0,
    llmEnabled: index !== 0,
    aiExecutionMode: index === 0 ? 'local_rules' : 'llm',
    model: endpointModel,
    name: `Faction ${index + 1}`,
    providerId: 'openai_compatible',
    serviceType: 'OpenAI-Compatible',
    supplementalStrategy: '',
});

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const upstreamRequests = [];
const consoleProblems = [];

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
        upstreamRequests.push(request.url());
    }
});

await page.addInitScript((config) => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
    window.localStorage.setItem('SILICON_HEGEMONY_CONFIG_V1', JSON.stringify(config));
}, {
    factionsConfig: Object.fromEntries(
        Array.from({ length: 4 }, (_, index) => [`faction_${index + 1}`, buildFactionConfig(index)]),
    ),
    startLocationConfig: {
        countryName: 'Germany',
        mapCountryName: '',
        mapScope: 'WORLD',
        selectionMode: 'SPECIFIC',
        startScope: 'COUNTRY',
        territoryId: '',
    },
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

try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });

    const localPlay = page.locator('button:visible').filter({ hasText: '本地游玩' }).first();
    if (await localPlay.count() > 0) {
        await localPlay.click();
    }

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });

    // 走完配置向导进入对局；向导步骤数在不同版本会变，这里以「开始」按钮出现为准。
    for (let step = 0; step < 6; step += 1) {
        const startButtons = await page.locator('button:visible').filter({ hasText: '开始' }).count();
        if (startButtons > 0) {
            break;
        }

        await clickVisibleButtonMatching(
            (text) => text === '下一步' || text === '继续' || text === 'Next',
            `向导第 ${step + 1} 步`,
        );
    }

    await clickVisibleButtonMatching(
        (text) => text.includes('开始'),
        '开始对局',
    );

    await page.waitForFunction(() => typeof window.render_game_to_text === 'function', { timeout: 60000 });

    // 等待 AI 调度器产出至少一条决策记录，或等待到超时后判定原因。
    // 注意：render_game_to_text() 返回的是 JSON 字符串，不是对象。
    const readDebug = () => page.evaluate(() => {
        const raw = window.render_game_to_text?.();
        if (typeof raw !== 'string') {
            return null;
        }

        try {
            return JSON.parse(raw);
        } catch {
            return null;
        }
    });

    const deadline = Date.now() + decisionWaitMs;
    let latestRecords = null;
    let sawUpstreamRequest = false;
    let debugSnapshot = null;

    while (Date.now() < deadline) {
        debugSnapshot = await readDebug();
        latestRecords = debugSnapshot?.latestAiDecisionRecords ?? null;

        if (upstreamRequests.length > 0) {
            sawUpstreamRequest = true;
        }

        if (Array.isArray(latestRecords) && latestRecords.length > 0) {
            break;
        }

        await page.waitForTimeout(2000);
    }

    debugSnapshot = debugSnapshot ?? await readDebug();
    const mapRuntime = debugSnapshot?.mapRuntime ?? null;

    await page.screenshot({ path: screenshotPath, fullPage: false });

    const summary = {
        baseUrl,
        endpointBaseUrl,
        endpointModel,
        proxyRequestCount: upstreamRequests.length,
        sawUpstreamRequest,
        aiDecisionRecordCount: Array.isArray(latestRecords) ? latestRecords.length : 0,
        llmDecisionRecordCount: Array.isArray(latestRecords)
            ? latestRecords.filter((record) => (record?.sourceSystem ?? 'ai') === 'ai').length
            : 0,
        latestAiDecisionRecords: latestRecords,
        aiStates: debugSnapshot?.aiStates ?? null,
        gameStatus: debugSnapshot?.gameStatus ?? null,
        mapRuntime,
        consoleProblems,
        screenshotPath,
    };

    console.log(JSON.stringify(summary, null, 2));

    assert(sawUpstreamRequest, '未观察到任何 /api/llm/openai 代理请求，无法证明 LLM 链路被触发。');
    assert(
        Array.isArray(latestRecords) && latestRecords.length > 0,
        '等待超时：未产出任何 AI 决策记录。',
    );

    // 真实 LLM 决策的 sourceSystem 为 'ai'；回退决策会带上 local/fallback 语义。
    const llmRecords = latestRecords.filter((record) => (record?.sourceSystem ?? 'ai') === 'ai');
    assert(
        llmRecords.length > 0,
        `AI 决策未走 LLM 路径，全部为回退：${JSON.stringify(latestRecords)}`,
    );

    console.log('AI live decision smoke passed.');
} finally {
    await browser.close();
}
