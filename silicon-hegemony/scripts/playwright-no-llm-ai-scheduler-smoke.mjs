process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.NO_LLM_AI_SCHEDULER_SCREENSHOT_PATH
    || '.codex/no-llm-ai-scheduler-smoke.png';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleProblems = [];
const llmNetworkRequests = [];
const llmNetworkRequestDetails = [];

const assert = (condition, message) => {
    if (!condition) {
        throw new Error(message);
    }
};

page.on('pageerror', (error) => {
    consoleProblems.push(`[pageerror] ${error.message}`);
});

page.on('console', (message) => {
    const text = message.text();
    if (
        ['error', 'warning'].includes(message.type())
        && !text.includes('favicon.ico')
        && !text.includes('GPU stall due to ReadPixels')
        && !text.includes('SerializableStateInvariantMiddleware took')
        && !isIgnoredNoLlmConsoleNoise(text)
    ) {
        consoleProblems.push(`[${message.type()}] ${text}`);
    }
});

page.on('request', (request) => {
    const url = request.url();
    if (
        url.includes('/api/llm/')
        || url.includes('ai.mnnu.eu.org')
        || url.includes('api.openai.com')
    ) {
        llmNetworkRequests.push(url);
        llmNetworkRequestDetails.push(describeLlmRequest(request));
    }
});

await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
    window.localStorage.setItem('SILICON_HEGEMONY_CONFIG_V1', JSON.stringify({
        factionsConfig: Object.fromEntries(Array.from({ length: 8 }, (_, index) => {
            const factionId = `faction_${index + 1}`;
            return [factionId, {
                aiExecutionMode: 'local_rules',
                apiKey: '',
                baseUrl: '',
                commanderName: index === 0 ? 'Human Commander' : 'Local Rules Planner',
                customModelName: '',
                gatewayClientKey: '',
                isHuman: index === 0,
                llmEnabled: false,
                model: '',
                name: index === 0 ? 'Human Faction' : `Local Rules AI ${index + 1}`,
                providerId: 'openai_compatible',
                serviceType: 'OpenAI-Compatible',
                supplementalStrategy: '',
            }];
        })),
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

const clickVisibleButtonMatching = async (matcher, description) => {
    const deadline = Date.now() + 30000;
    let lastVisibleButtonTexts = [];

    while (Date.now() < deadline) {
        const buttons = await page.evaluate(() => (
            Array.from(document.querySelectorAll('button, [role="button"]'))
                .map((element, index) => {
                    const rect = element.getBoundingClientRect();
                    const style = window.getComputedStyle(element);
                    const text = (element.textContent || '').trim();
                    const visible = rect.width > 0
                        && rect.height > 0
                        && style.visibility !== 'hidden'
                        && style.display !== 'none';
                    const disabled = element.disabled
                        || element.getAttribute('aria-disabled') === 'true';
                    return { disabled, index, text, visible };
                })
                .filter((entry) => entry.visible && entry.text)
        ));
        lastVisibleButtonTexts = buttons.map((button) => button.text);
        const match = buttons.find((button) => !button.disabled && matcher(button.text));
        if (match) {
            await page.evaluate((index) => {
                document.querySelectorAll('button, [role="button"]')[index]?.click();
            }, match.index);
            return match.text;
        }

        await page.waitForTimeout(150);
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    throw new Error(`找不到按钮：${description}\n可见按钮：${lastVisibleButtonTexts.join(' | ')}\n当前页面：${bodyText.slice(0, 520)}`);
};

const clickVisibleButtonContaining = async (text) => (
    clickVisibleButtonMatching((buttonText) => buttonText.includes(text), text)
);

const clickNext = async () => clickVisibleButtonMatching(
    (buttonText) => buttonText.includes('下一步') || buttonText.includes('Next'),
    '下一步/Next',
);

const readGame = async () => page.evaluate(() => JSON.parse(window.render_game_to_text?.() || '{}'));

try {
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.goto(effectiveBaseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await clickVisibleButtonContaining('本地游玩');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await clickNext();
    await clickNext();
    await page.getByText('本地规则').first().waitFor({ timeout: 10000 });
    await clickNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await clickVisibleButtonContaining('保存配置并开始');

    await page.locator('canvas').first().waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => (
        typeof window.render_game_to_text === 'function'
        && typeof window.advanceTime === 'function'
    ), null, { timeout: 10000 });

    const initialGame = await readGame();
    assert(initialGame.gameStatus === 'realtime_running', `游戏未进入 realtime_running：${JSON.stringify(initialGame, null, 2)}`);
    const aiFactionIds = Object.values(initialGame.aiStates || {})
        .map((aiState) => aiState.factionId)
        .filter((factionId) => factionId && factionId !== 'faction_1');
    assert(aiFactionIds.length > 0, `开局没有 AI state：${JSON.stringify(initialGame.aiStates, null, 2)}`);

    const schedulerResult = await waitForNaturalLocalRuleDecision();
    await page.screenshot({ path: screenshotPath, fullPage: false });

    assert(llmNetworkRequests.length === 0, `LLM 关闭时不应发起外部 AI 请求：${JSON.stringify({
        llmNetworkRequestDetails,
        schedulerResult,
    }, null, 2)}`);
    if (consoleProblems.length > 0) {
        throw new Error(`浏览器出现 console/page error：\n${consoleProblems.join('\n')}`);
    }

    console.log(JSON.stringify({
        acceptedMission: schedulerResult.acceptedMission,
        aiState: schedulerResult.aiState,
        decisionRecord: schedulerResult.record,
        llmNetworkRequestCount: llmNetworkRequests.length,
        screenshotPath,
        simulationTimeMs: schedulerResult.game.simulationTimeMs,
    }, null, 2));
} finally {
    await browser.close();
}

async function waitForNaturalLocalRuleDecision() {
    let lastGameState = {};
    const deadline = Date.now() + 30000;

    while (Date.now() < deadline) {
        await page.waitForTimeout(350);
        lastGameState = await readGame();
        const result = findAcceptedLocalRuleAiDecision(lastGameState);
        if (result) {
            return result;
        }
    }

    throw new Error(`自然 AI scheduler 没有产出本地规则 Mission：${JSON.stringify({
        aiStates: lastGameState.aiStates,
        latestAiDecisionRecords: lastGameState.latestAiDecisionRecords,
        latestEvents: lastGameState.latestEvents,
        missionCounts: lastGameState.missionCounts,
        missionDiagnostics: lastGameState.missionDiagnostics,
        simulationTimeMs: lastGameState.simulationTimeMs,
    }, null, 2)}`);
}

function findAcceptedLocalRuleAiDecision(game) {
    const records = game.latestAiDecisionRecords || [];
    for (const record of records) {
        const aiState = game.aiStates?.[record.factionId];
        if (!aiState || record.factionId === 'faction_1') {
            continue;
        }
        const localRuleIntent = (record.commandIntents || []).find((intent) => (
            intent.status === 'accepted'
            && intent.missionId
            && intent.intentId?.startsWith?.('local_')
        ));
        if (!localRuleIntent) {
            continue;
        }
        const acceptedMission = (game.missionDiagnostics || [])
            .find((mission) => mission.id === localRuleIntent.missionId);
        if (!acceptedMission) {
            continue;
        }
        return {
            acceptedMission,
            aiState,
            game,
            record,
        };
    }
    return null;
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}

function isIgnoredNoLlmConsoleNoise(text) {
    return text.includes('AI服务控制器已初始化')
        || text.includes('AI配置')
        || text.includes('本地规则')
        || text.includes('LLM 策略');
}

function describeLlmRequest(request) {
    const postData = request.postData() || '';
    return {
        method: request.method(),
        postDataBytes: postData.length,
        postDataPreview: limitText(postData, 1200),
        resourceType: request.resourceType(),
        url: request.url(),
    };
}

function limitText(text, maxLength) {
    if (text.length <= maxLength) {
        return text;
    }
    return `${text.slice(0, maxLength)}...<truncated ${text.length - maxLength} chars>`;
}
