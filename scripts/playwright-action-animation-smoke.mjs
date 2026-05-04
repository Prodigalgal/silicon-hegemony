process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleProblems = [];

await page.addInitScript(() => {
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.removeItem('SILICON_HEGEMONY_CONFIG_V1');
});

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

const clickVisibleButtonContaining = async (text) => {
    const visibleButtons = page.locator('button:visible');
    const count = await visibleButtons.count();

    for (let index = 0; index < count; index += 1) {
        const button = visibleButtons.nth(index);
        const buttonText = ((await button.textContent()) || '').trim();
        if (buttonText.includes(text)) {
            await button.click();
            return;
        }
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    throw new Error(`找不到按钮：${text}\n当前页面：${bodyText.slice(0, 360)}`);
};

const clickNext = async () => clickVisibleButtonContaining('下一步');

const chooseCountryWithMostTerritories = async () => {
    await page.getByRole('combobox').nth(2).click();
    const options = page.getByRole('option');
    const optionData = await options.evaluateAll((elements) => elements.map((element, index) => {
        const text = element.textContent || '';
        const match = text.match(/\((\d+)\)/);

        return {
            index,
            territoryCount: match ? Number.parseInt(match[1], 10) : 0,
            text,
        };
    }));
    const bestOption = optionData
        .filter((option) => option.territoryCount > 2)
        .sort((left, right) => right.territoryCount - left.territoryCount)[0];

    if (!bestOption) {
        throw new Error('没有找到可用于实时 operation 验证的多行政区国家');
    }

    await options.nth(bestOption.index).click();
    return bestOption.text;
};

try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await clickVisibleButtonContaining('本地游玩');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await page.getByRole('combobox').nth(1).click();
    await page.getByRole('option', { name: '指定' }).click();
    const selectedCountry = await chooseCountryWithMostTerritories();
    await page.getByTestId('setup-map-scope-select').click();
    await page.getByRole('option', { name: '国家聚焦地图' }).click();
    await clickNext();

    const factionControlCheckboxes = page.locator('input[type="checkbox"]');
    if (await factionControlCheckboxes.count() >= 2) {
        const secondFactionCheckbox = factionControlCheckboxes.nth(1);
        if (!(await secondFactionCheckbox.isChecked())) {
            await secondFactionCheckbox.check();
        }
    }

    await clickNext();
    await page.getByText('没有需要配置 AI 服务的势力。').waitFor({ timeout: 10000 });
    await clickNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await clickVisibleButtonContaining('保存配置并开始');

    await page.locator('canvas').first().waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.getByRole('tab', { name: '指挥' }).click();
    await page.getByTestId('player-action-panel').waitFor({ timeout: 10000 });

    const bodyText = await page.locator('body').innerText();
    if (bodyText.includes('结束回合')) {
        throw new Error('实时玩家操作面板不应显示旧的结束回合按钮');
    }

    const playerPanel = page.getByTestId('player-action-panel');
    await page.getByTestId('player-action-BUILD_CIVILIAN_FACTORY').click();
    await playerPanel.getByRole('combobox').first().click();
    await page.getByRole('option').first().click();
    await clickVisibleButtonContaining('添加至计划');

    const beforeSubmit = await page.evaluate(() => JSON.parse(window.render_game_to_text()));
    const beforeActiveOperationCount = beforeSubmit.operationCounts.running + beforeSubmit.operationCounts.queued;
    await page.getByTestId('player-submit-operations').click();
    await page.waitForFunction((previousCount) => {
        const state = JSON.parse(window.render_game_to_text());
        return state.operationCounts.running + state.operationCounts.queued > previousCount
            && state.playerOperationFeedback?.accepted > 0;
    }, beforeActiveOperationCount, { timeout: 10000 });

    await page.locator('canvas').first().screenshot({ path: '.codex/action-animation-mid.png' });
    await page.evaluate(() => window.advanceTime?.(22000));
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_game_to_text());
        return state.operationCounts.completed > 0;
    }, null, { timeout: 10000 });

    const afterCompletion = await page.evaluate(() => JSON.parse(window.render_game_to_text()));
    const canvasCount = await page.locator('canvas').count();
    if (canvasCount !== 1) {
        throw new Error(`实时 operation 验证后 canvas 数量异常：${canvasCount}`);
    }

    if (!afterCompletion.latestEvents.some((event) => String(event.title || '').includes('完成 BUILD_CIVILIAN_FACTORY'))) {
        throw new Error('玩家实时 operation 没有完成结算并生成世界事件');
    }

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Realtime action smoke passed. Country=${selectedCountry}, canvas=${canvasCount}`);
} finally {
    await browser.close();
}
