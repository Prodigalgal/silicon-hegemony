process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.AI_COMPUTE_READINESS_SCREENSHOT_PATH
    || '.codex/ai-compute-readiness-smoke.png';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleProblems = [];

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
        && !isIgnoredExternalAiConsoleNoise(text)
    ) {
        consoleProblems.push(`[${message.type()}] ${text}`);
    }
});

await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.__siliconHegemonySuspendAiSchedulerForTest = true;
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
    window.localStorage.setItem('SILICON_HEGEMONY_CONFIG_V1', JSON.stringify({
        factionsConfig: Object.fromEntries(Array.from({ length: 8 }, (_, index) => {
            const factionId = `faction_${index + 1}`;
            return [factionId, {
                aiExecutionMode: 'local_rules',
                apiKey: '',
                baseUrl: 'https://ai.mnnu.eu.org/v1',
                commanderName: index === 0 ? 'Local Commander' : 'Technocratic Planner',
                customModelName: 'gemma-4-26b-a4b-it',
                gatewayClientKey: '',
                isHuman: true,
                llmEnabled: false,
                model: 'gemma-4-26b-a4b-it',
                name: `Faction ${index + 1}`,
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
    throw new Error(`找不到按钮：${description}\n可见按钮：${lastVisibleButtonTexts.join(' | ')}\n当前页面：${bodyText.slice(0, 420)}`);
};

const clickVisibleButtonContaining = async (text) => (
    clickVisibleButtonMatching((buttonText) => buttonText.includes(text), text)
);

const clickNext = async () => clickVisibleButtonMatching(
    (buttonText) => buttonText.includes('下一步') || buttonText.includes('Next'),
    '下一步/Next',
);

const readGame = async () => page.evaluate(() => JSON.parse(window.render_game_to_text?.() || '{}'));

const clickThroughToReview = async () => {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
        const saveButtonVisible = await page.getByRole('button', { name: /保存配置并开始|Save/i })
            .isVisible()
            .catch(() => false);
        if (saveButtonVisible) {
            return;
        }

        await clickNext();
        await page.waitForTimeout(150);
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    throw new Error(`没有进入配置总览：${bodyText.slice(0, 600)}`);
};

try {
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.goto(effectiveBaseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await clickVisibleButtonContaining('本地游玩');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await clickThroughToReview();
    await clickVisibleButtonContaining('保存配置并开始');

    await page.locator('canvas').first().waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => (
        typeof window.render_game_to_text === 'function'
        && typeof window.advanceTime === 'function'
        && typeof window.injectAiComputePowerShortageForTest === 'function'
    ), null, { timeout: 10000 });

    const injection = await page.evaluate(() => window.injectAiComputePowerShortageForTest?.({
        cooldownUntilMs: 1000,
        convertFactionToAi: true,
        dataCenterPowerBottleneckSeverity: 1,
        deferEconomyTicks: true,
        factionId: 'faction_2',
        gameStatus: 'diagnostic_ai_compute',
        paused: true,
        powerShortageSeverity: 1,
        simulationTimeMs: 0,
    }));
    assert(injection?.ok, `AI compute shortage 注入失败：${JSON.stringify(injection, null, 2)}`);

    await page.evaluate(() => window.advanceTime?.(1000));
    const delayed = await readGame();
    const delayedAiState = delayed.aiStates?.[injection.factionId];
    assert(delayedAiState?.status === 'idle', `基础 cooldown 到点后 AI 不应立即 ready：${JSON.stringify(delayedAiState, null, 2)}`);
    assert(delayedAiState.aiComputeReadiness?.applies === true, `AI compute readiness 未生效：${JSON.stringify(delayedAiState, null, 2)}`);
    assert(delayedAiState.aiComputeReadiness?.extraDelayMs === 12000, `AI compute extraDelayMs 不匹配：${JSON.stringify(delayedAiState, null, 2)}`);

    await page.evaluate(() => window.advanceTime?.(12000));
    const ready = await readGame();
    const readyAiState = ready.aiStates?.[injection.factionId];
    assert(readyAiState?.status === 'ready', `额外 delay 后 AI 应进入 ready：${JSON.stringify(readyAiState, null, 2)}`);
    assert(readyAiState.aiComputeReadiness?.effectiveEligibleAtMs === 13000, `effectiveEligibleAtMs 不匹配：${JSON.stringify(readyAiState, null, 2)}`);

    await page.screenshot({ path: screenshotPath, fullPage: false });

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器出现 console/page error：\n${consoleProblems.join('\n')}`);
    }

    console.log(JSON.stringify({
        delayedAiState,
        factionId: injection.factionId,
        readyAiState,
        screenshotPath,
    }, null, 2));
} finally {
    await browser.close();
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}

function isIgnoredExternalAiConsoleNoise(text) {
    return text.includes('ai.mnnu.eu.org')
        || text.includes('LLM')
        || text.includes('OpenAI')
        || text.includes('API key')
        || text.includes('AI 服务');
}
