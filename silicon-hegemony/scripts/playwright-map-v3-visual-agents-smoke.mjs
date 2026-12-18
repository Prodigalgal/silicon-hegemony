process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.MAP_V3_VISUAL_AGENTS_SCREENSHOT_PATH
    || '.codex/map-v3-visual-agents-smoke.png';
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
    ) {
        consoleProblems.push(`[${message.type()}] ${text}`);
    }
});

await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
});

const clickVisibleButtonMatching = async (matcher, description) => {
    const deadline = Date.now() + 30000;
    let lastVisibleButtonTexts = [];

    while (Date.now() < deadline) {
        const visibleButtons = page.locator('button, [role="button"]');
        const count = await visibleButtons.count();
        lastVisibleButtonTexts = [];

        for (let index = 0; index < count; index += 1) {
            const button = visibleButtons.nth(index);
            const state = await button.evaluate((element) => {
                const rect = element.getBoundingClientRect();
                const style = window.getComputedStyle(element);
                return {
                    disabled: Boolean(element.disabled || element.getAttribute('aria-disabled') === 'true'),
                    text: (element.textContent || '').trim(),
                    visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
                };
            }).catch(() => null);
            if (!state?.visible || !state.text) {
                continue;
            }
            lastVisibleButtonTexts.push(state.text);
            if (!state.disabled && matcher(state.text)) {
                await button.click();
                return state.text;
            }
        }

        await page.waitForTimeout(150);
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    throw new Error(`找不到按钮：${description}\n可见按钮：${lastVisibleButtonTexts.join(' | ')}\n当前页面：${bodyText.slice(0, 420)}`);
};

const clickVisibleButtonContaining = async (text) => clickVisibleButtonMatching(
    (buttonText) => buttonText.includes(text),
    text,
);
const clickNext = async () => clickVisibleButtonMatching(
    (buttonText) => buttonText.includes('下一步') || buttonText.includes('Next'),
    '下一步/Next',
);

const readGame = async () => page.evaluate(() => JSON.parse(window.render_game_to_text?.() || '{}'));
const readMap = async () => page.evaluate(() => {
    const parse = (value) => {
        if (!value) {
            return {};
        }
        if (typeof value === 'string') {
            try {
                return JSON.parse(value);
            } catch {
                return {};
            }
        }
        return value;
    };
    return parse(window.render_map_v3_to_text?.() || window.render_map_to_text?.());
});

try {
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.goto(effectiveBaseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await clickVisibleButtonContaining('本地游玩');
    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await clickNext();
    await clickNext();
    await page.getByText('没有需要配置 AI 服务的势力。').waitFor({ timeout: 5000 }).catch(() => {});
    await clickNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await clickVisibleButtonContaining('保存配置并开始');

    const canvas = page.locator('canvas').first();
    await canvas.waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => (
        typeof window.render_game_to_text === 'function'
        && typeof window.render_map_v3_to_text === 'function'
        && typeof window.advanceTime === 'function'
    ), null, { timeout: 15000 });

    await page.waitForFunction(() => {
        const game = JSON.parse(window.render_game_to_text?.() || '{}');
        return (game.civilianCounts?.runningJobs ?? 0) > 0;
    }, null, { timeout: 20000 }).catch(async () => {
        await page.evaluate(() => window.advanceTime?.(3000));
        await page.waitForFunction(() => {
            const game = JSON.parse(window.render_game_to_text?.() || '{}');
            return (game.civilianCounts?.runningJobs ?? 0) > 0;
        }, null, { timeout: 20000 });
    });
    await page.waitForTimeout(500);

    const game = await readGame();
    const map = await readMap();
    const summary = map.mapV3VisualEntitySummary || {};
    const composition = map.mapV3EntityLayerComposition || {};
    const samples = map.mapV3VisualEntitySamples || [];

    assert(map.mapRuntime === 'v3', `地图 runtime 不匹配：${JSON.stringify(map)}`);
    assert(map.renderMode === 'pixel-strategic-plane-v3', `V3 renderMode 不匹配：${JSON.stringify(map)}`);
    assert(map.mapV3VisualEntityStyle === 'visual-only-worldbox-agent-descriptors-v1', `visual style 不匹配：${JSON.stringify(map)}`);
    assert((game.civilianCounts?.runningJobs ?? 0) > 0, `civilian running jobs 为空：${JSON.stringify(game.civilianCounts)}`);
    assert((summary.civilianJobs ?? 0) > 0, `V3 visual summary 未渲染 civilian jobs：${JSON.stringify(summary)}`);
    assert((summary.bySource?.civilian_job ?? 0) === summary.civilianJobs, `civilian source count 不闭合：${JSON.stringify(summary)}`);
    assert((summary.byActionKind?.work ?? 0) + (summary.byActionKind?.walk ?? 0) + (summary.byActionKind?.idle ?? 0) > 0, `visual action kind 为空：${JSON.stringify(summary)}`);
    assert((composition.visual ?? 0) === summary.rendered, `entity layer composition visual 不闭合：${JSON.stringify({ composition, summary })}`);
    assert((composition.drawPointCount ?? 0) === (composition.live ?? 0) + (composition.visual ?? 0), `drawPointCount 不闭合：${JSON.stringify(composition)}`);
    assert((map.mapV3EntityDrawPointCount ?? 0) === (composition.drawPointCount ?? 0), `drawPointCount debug 不闭合：${JSON.stringify({ draw: map.mapV3EntityDrawPointCount, composition })}`);
    assert(map.mapV3EntityLayerDrawCallBudget === 1, `visual agents 不应新增 entity layer draw call：${JSON.stringify(map)}`);
    assert(samples.some((sample) => (
        sample.isVisualOnly === true
        && sample.visualSource === 'civilian_job'
        && sample.positionSource === 'visualDescriptor'
        && [0, 1, 3].includes(sample.actionCode)
        && Number.isFinite(sample.planeX)
        && Number.isFinite(sample.planeY)
    )), `缺少 civilian visual sample：${JSON.stringify(samples)}`);

    await page.screenshot({ path: screenshotPath, fullPage: false });

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Map V3 visual agents smoke passed:\n${JSON.stringify({
        baseUrl,
        civilianCounts: game.civilianCounts,
        composition,
        screenshotPath,
        samples: samples.slice(0, 4),
        summary,
    }, null, 2)}`);
} finally {
    await browser.close();
}

function withMapRuntimeQuery(url, runtime) {
    const parsedUrl = new URL(url);
    parsedUrl.searchParams.set('mapRuntime', runtime);
    return parsedUrl.toString();
}
