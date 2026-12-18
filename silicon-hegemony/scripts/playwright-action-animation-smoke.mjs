process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174';
const requestedMapRuntime = (process.env.MAP_RUNTIME || process.env.NEXT_PUBLIC_MAP_RUNTIME || '').toLowerCase();
const effectiveBaseUrl = requestedMapRuntime ? withMapRuntimeQuery(baseUrl, requestedMapRuntime) : baseUrl;
const screenshotPath = process.env.ACTION_SMOKE_SCREENSHOT_PATH || '.codex/action-animation-mid.png';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleProblems = [];

await page.addInitScript((runtime) => {
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.removeItem('SILICON_HEGEMONY_CONFIG_V1');
    if (runtime) {
        window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', runtime);
    } else {
        window.localStorage.removeItem('SILICON_HEGEMONY_MAP_RUNTIME');
    }
}, requestedMapRuntime);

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

const clickVisibleButtonMatching = async (matcher, description) => {
    const visibleButtons = page.locator('button:visible');
    const count = await visibleButtons.count();

    for (let index = 0; index < count; index += 1) {
        const button = visibleButtons.nth(index);
        const buttonText = ((await button.textContent()) || '').trim();
        if (matcher(buttonText)) {
            await button.click();
            return;
        }
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    throw new Error(`找不到按钮：${description}\n当前页面：${bodyText.slice(0, 360)}`);
};

const clickVisibleButtonContaining = async (text) => (
    clickVisibleButtonMatching((buttonText) => buttonText.includes(text), text)
);

const clickNext = async () => clickVisibleButtonMatching(
    (buttonText) => buttonText.includes('下一步') || buttonText.includes('Next'),
    '下一步/Next',
);

const clickOptionMatching = async (matcher, description) => {
    const options = page.getByRole('option');
    const count = await options.count();

    for (let index = 0; index < count; index += 1) {
        const option = options.nth(index);
        const optionText = ((await option.textContent()) || '').trim();
        if (matcher(optionText)) {
            await option.click();
            return optionText;
        }
    }

    const visibleOptions = await options.evaluateAll((elements) =>
        elements.map((element) => element.textContent?.trim()).filter(Boolean),
    ).catch(() => []);
    throw new Error(`找不到选项：${description}\n可见选项：${visibleOptions.join(' | ')}`);
};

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
    await page.goto(effectiveBaseUrl, { waitUntil: 'networkidle' });
    await clickVisibleButtonContaining('本地游玩');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await page.getByRole('combobox').nth(1).click();
    await clickOptionMatching(
        (optionText) => optionText.includes('指定') || optionText.includes('Specific'),
        '指定/Specific',
    );
    const selectedCountry = await chooseCountryWithMostTerritories();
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
    await page.waitForFunction(() => typeof window.render_map_to_text === 'function', null, { timeout: 10000 });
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
    const beforeActiveMissionCount = beforeSubmit.missionCounts?.active ?? 0;
    const beforeCompletedOperationCount = beforeSubmit.operationCounts.completed;
    const beforeCompletedMissionCount = beforeSubmit.missionCounts?.completed ?? 0;
    await page.getByTestId('player-submit-operations').click();
    await page.waitForFunction(({ previousOperationCount, previousMissionCount }) => {
        const state = JSON.parse(window.render_game_to_text());
        const activeOperationCount = state.operationCounts.running + state.operationCounts.queued;
        const activeMissionCount = state.missionCounts?.active ?? 0;
        const acceptedMissionCount = state.playerOperationFeedback?.acceptedMissionIds?.length ?? 0;
        return state.playerOperationFeedback?.accepted > 0
            && (
                activeOperationCount > previousOperationCount
                || activeMissionCount > previousMissionCount
                || acceptedMissionCount > 0
            );
    }, {
        previousOperationCount: beforeActiveOperationCount,
        previousMissionCount: beforeActiveMissionCount,
    }, { timeout: 10000 });

    await page.evaluate(() => window.advanceTime?.(1200));
    await page.waitForFunction(() => {
        const mapState = JSON.parse(window.render_map_to_text());
        return (mapState.totalWarConstructionSites?.total ?? 0) > 0
            && mapState.rendersTotalWarConstructionSites === true;
    }, null, { timeout: 10000 });
    const constructionMap = JSON.parse(await page.evaluate(() => window.render_map_to_text()));
    if ((constructionMap.totalWarConstructionSites?.running ?? 0) <= 0) {
        throw new Error(`BUILD 提交后地图未暴露运行中的施工现场：${JSON.stringify(constructionMap.totalWarConstructionSites)}`);
    }
    await page.screenshot({ path: screenshotPath, fullPage: false });
    await page.evaluate(() => window.advanceTime?.(20000));
    await page.waitForFunction(({ previousOperationCount, previousMissionCount }) => {
        const state = JSON.parse(window.render_game_to_text());
        return state.operationCounts.completed > previousOperationCount
            || (state.missionCounts?.completed ?? 0) > previousMissionCount;
    }, {
        previousOperationCount: beforeCompletedOperationCount,
        previousMissionCount: beforeCompletedMissionCount,
    }, { timeout: 10000 });

    const afterCompletion = await page.evaluate(() => JSON.parse(window.render_game_to_text()));
    const canvasCount = await page.locator('canvas').count();
    if (canvasCount !== 1) {
        throw new Error(`实时 operation 验证后 canvas 数量异常：${canvasCount}`);
    }

    const hasCompletionEvent = afterCompletion.latestEvents.some((event) => {
        const title = String(event.title || '');
        const summary = String(event.summary || '');
        return title.includes('完成 BUILD_CIVILIAN_FACTORY')
            || (title.includes('Mission 完成') && summary.includes('CONSTRUCT_BUILDING'));
    });
    if (!hasCompletionEvent) {
        throw new Error('玩家实时指令没有完成结算并生成世界事件');
    }

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Realtime action smoke passed. Country=${selectedCountry}, canvas=${canvasCount}`);
} finally {
    await browser.close();
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}
