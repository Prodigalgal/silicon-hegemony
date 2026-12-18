process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v2';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v2');
const screenshotPath = process.env.MAP_SANDBOX_TOOLS_SCREENSHOT_PATH || '.codex/map-sandbox-tools-smoke.png';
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
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v2');
    window.localStorage.removeItem('SILICON_HEGEMONY_CONFIG_V1');
});

const clickVisibleButtonContaining = async (text) => {
    await page.waitForFunction((buttonText) => (
        Array.from(document.querySelectorAll('button')).some((button) => (
            button.offsetParent !== null
            && !button.disabled
            && button.textContent?.includes(buttonText)
        ))
    ), text, { timeout: 30000 });

    const buttons = page.locator('button:visible');
    const count = await buttons.count();
    for (let index = 0; index < count; index += 1) {
        const button = buttons.nth(index);
        const buttonText = ((await button.textContent()) || '').trim();
        if (buttonText.includes(text)) {
            await button.click();
            return;
        }
    }
    throw new Error(`找不到按钮：${text}`);
};

const clickNext = async () => clickVisibleButtonContaining('下一步');
const readMap = async () => page.evaluate(() => JSON.parse(window.render_map_to_text?.() || '{}'));
const readSandboxTools = async () => page.evaluate(() => JSON.parse(window.render_map_sandbox_tools_to_text?.() || '{}'));

try {
    await page.goto(effectiveBaseUrl, { waitUntil: 'networkidle' });
    await clickVisibleButtonContaining('本地游玩');
    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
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

    const canvas = page.locator('canvas').first();
    await canvas.waitFor({ timeout: 20000 });
    await page.waitForFunction(() => typeof window.render_map_to_text === 'function', null, { timeout: 10000 });
    await page.waitForFunction(() => typeof window.render_map_sandbox_tools_to_text === 'function', null, { timeout: 10000 });
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_map_sandbox_tools_to_text?.() || '{}');
        return Array.isArray(state.pickTargets) && state.pickTargets.length > 0;
    }, null, { timeout: 15000 });

    const mapState = await readMap();
    assert(mapState.mapRuntime === 'v2', `地图 runtime 不匹配：${JSON.stringify(mapState)}`);

    const beforeInteraction = await readSandboxTools();
    const target = beforeInteraction.pickTargets[0];
    assert(target?.territoryId, `没有可点击地块候选：${JSON.stringify(beforeInteraction)}`);

    await page.mouse.move(target.clientX, target.clientY);
    await page.waitForFunction((territoryId) => {
        const state = JSON.parse(window.render_map_sandbox_tools_to_text?.() || '{}');
        return state.hoveredTerritoryId === territoryId;
    }, target.territoryId, { timeout: 5000 });

    await page.mouse.click(target.clientX, target.clientY);
    await page.waitForFunction((territoryId) => {
        const state = JSON.parse(window.render_map_sandbox_tools_to_text?.() || '{}');
        return state.selectedTerritoryId === territoryId || state.lastClickedTerritoryId === territoryId;
    }, target.territoryId, { timeout: 5000 });

    const prepareResult = await page.evaluate(() => (
        window.__siliconHegemonyMapSandboxTools.prepareDeployEntity({ entityType: 'infantry' })
    ));
    assert(prepareResult.ok === true, `DEPLOY_ENTITY 草案准备失败：${JSON.stringify(prepareResult)}`);
    assert(prepareResult.draft?.type === 'DEPLOY_ENTITY', `草案类型异常：${JSON.stringify(prepareResult)}`);
    assert(prepareResult.draft?.params?.territory_id === target.territoryId, `草案领土异常：${JSON.stringify(prepareResult)}`);
    assert(prepareResult.draft?.params?.entity_type === 'infantry', `草案实体类型异常：${JSON.stringify(prepareResult)}`);

    const afterPrepare = await readSandboxTools();
    assert(afterPrepare.lastPreparedDeployDraft?.type === 'DEPLOY_ENTITY', `hook 未保留投放草案：${JSON.stringify(afterPrepare)}`);
    await page.screenshot({ path: screenshotPath, fullPage: false });

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Map sandbox tools smoke passed:\n${JSON.stringify({
        hoveredTerritoryId: afterPrepare.hoveredTerritoryId,
        lastClickedTerritoryId: afterPrepare.lastClickedTerritoryId,
        preparedDraft: afterPrepare.lastPreparedDeployDraft,
        selectedTerritoryId: afterPrepare.selectedTerritoryId,
        target,
    }, null, 2)}`);
} finally {
    await browser.close();
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}
