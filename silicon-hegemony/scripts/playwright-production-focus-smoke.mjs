process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = process.env.MAP_RUNTIME || 'v3';

const { mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const screenshotPath = process.env.PRODUCTION_FOCUS_SMOKE_SCREENSHOT_PATH
    || '.codex/production-focus-smoke.png';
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
    window.localStorage.removeItem('SILICON_HEGEMONY_CONFIG_V1');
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
            if (!(await button.isVisible().catch(() => false))) {
                continue;
            }
            const buttonText = ((await button.textContent()) || '').trim();
            if (!buttonText) {
                continue;
            }
            lastVisibleButtonTexts.push(buttonText);
            const disabled = await button.isDisabled().catch(() => false);
            if (!disabled && matcher(buttonText)) {
                await button.click();
                return buttonText;
            }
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

const readGame = async () => JSON.parse(await page.evaluate(() => window.render_game_to_text?.() || '{}'));

try {
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.goto(withMapRuntimeQuery(baseUrl, 'v3'), { waitUntil: 'domcontentloaded' });
    await clickVisibleButtonContaining('本地游玩');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await clickNext();
    const factionControlCheckboxes = page.locator('input[type="checkbox"]');
    const factionCheckboxCount = await factionControlCheckboxes.count();
    for (let index = 0; index < factionCheckboxCount; index += 1) {
        const checkbox = factionControlCheckboxes.nth(index);
        if (!(await checkbox.isChecked())) {
            await checkbox.check();
        }
    }
    // 不硬编码向导步数：步数会随「是否有 AI 势力需要配置」变化，
    // 写死 clickNext 次数会在某些配置下越过目标页导致超时（实测约 1/3 概率）。
    // 改为循环探测目标元素，直到出现「配置总览」或开局按钮。
    for (let step = 0; step < 8; step += 1) {
        if (await page.getByText('配置总览').isVisible().catch(() => false)) {
            break;
        }
        if (await page.getByText('保存配置并开始').isVisible().catch(() => false)) {
            break;
        }
        if (await page.locator('button:visible').filter({ hasText: '保存配置并开始' }).count() > 0) {
            break;
        }
        await clickNext().catch(() => {});
        await page.waitForTimeout(400);
    }
    await page.getByText('配置总览').waitFor({ timeout: 15000 });
    await clickVisibleButtonContaining('保存配置并开始');

    await page.locator('canvas').first().waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => (
        typeof window.render_game_to_text === 'function'
        && typeof window.submitPlayerOperationsForTest === 'function'
        && typeof window.advanceTime === 'function'
        // 全量世界（4000+ 地块）下开局与首轮 render 可能超过 10s，
        // 放宽到 30s 以消除间歇性超时（实测 3 次里 1 次失败）。
    ), null, { timeout: 30000 });

    const before = await readGame();
    const target = before.settlementProductionFocuses?.find((item) => (
        item.territoryId && item.focusPreset === 'balanced'
    )) ?? before.settlementProductionFocuses?.[0];
    assert(target?.territoryId, `没有可调整生产线的城市：${JSON.stringify(before.settlementProductionFocuses, null, 2)}`);

    const submitResult = await page.evaluate(({ territoryId }) => (
        window.submitPlayerOperationsForTest?.({
            factionId: 'faction_1',
            actions: [{
                type: 'ADJUST_PRODUCTION_FOCUS',
                territory_id: territoryId,
                focus_preset: 'war_supply',
            }],
            metadata: {
                reasoningSummary: '玩家 smoke 调整城市生产线取向。',
                reason: 'production focus smoke',
            },
        })
    ), {
        territoryId: target.territoryId,
    });
    assert(!submitResult?.error, `生产线取向提交失败：${JSON.stringify(submitResult, null, 2)}`);

    await page.waitForFunction(({ territoryId }) => {
        const state = JSON.parse(window.render_game_to_text?.() || '{}');
        return state.playerOperationFeedback?.accepted > 0
            && state.settlementProductionFocuses?.some((item) => (
                item.territoryId === territoryId
                && item.focusPreset === 'war_supply'
            ));
    }, {
        territoryId: target.territoryId,
        // 生产线取向在下一个 economy tick（间隔 10s）才被应用，
        // 因此这里必须留出超过一个 tick 的余量，否则会间歇性超时。
    }, { timeout: 30000 });

    await page.evaluate(() => window.advanceTime?.(30000));
    await page.waitForFunction(({ territoryId }) => {
        const state = JSON.parse(window.render_game_to_text?.() || '{}');
        return state.settlementProductionFocuses?.some((item) => (
            item.territoryId === territoryId
            && item.focus?.preset === 'war_supply'
        ))
            && state.latestEconomyEvents?.some((event) => (
                event.details?.focusPreset === 'war_supply'
                && event.details?.settlementId
            ));
    }, {
        territoryId: target.territoryId,
    }, { timeout: 10000 });

    const after = await readGame();
    const focusSummary = after.settlementProductionFocuses?.find((item) => item.territoryId === target.territoryId);
    assert(focusSummary?.focusPreset === 'war_supply', `settlement focus 未更新：${JSON.stringify(focusSummary, null, 2)}`);
    assert(focusSummary?.focus?.baseTotalSlots > 0, `production line focus summary 缺少基准槽位：${JSON.stringify(focusSummary, null, 2)}`);
    assert(focusSummary?.focus?.slotNormalizationFactor > 0, `production line focus summary 缺少归一因子：${JSON.stringify(focusSummary, null, 2)}`);
    assert(after.latestEconomyEvents?.some((event) => (
        event.category === 'economy'
        && event.details?.focusPreset === 'war_supply'
    )), `没有生产线取向 economy world event：${JSON.stringify(after.latestEconomyEvents, null, 2)}`);

    await page.screenshot({ path: screenshotPath, fullPage: false });
    if (consoleProblems.length > 0) {
        throw new Error(`生产线取向 smoke 出现控制台问题：\n${consoleProblems.join('\n')}`);
    }

    console.log(JSON.stringify({
        ok: true,
        focusPreset: focusSummary.focusPreset,
        settlementId: focusSummary.settlementId,
        territoryId: focusSummary.territoryId,
        screenshotPath,
    }, null, 2));
} finally {
    await browser.close();
}

function withMapRuntimeQuery(url, runtime) {
    if (!runtime) {
        return url;
    }
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}
