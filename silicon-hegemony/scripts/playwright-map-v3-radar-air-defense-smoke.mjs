process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.MAP_V3_COVERAGE_SCREENSHOT_PATH
    || '.codex/map-v3-radar-air-defense-smoke.png';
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
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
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
const readMap = async () => page.evaluate(() => {
    const parseDebug = (value) => {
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

    if (typeof window.render_map_v3_to_text === 'function') {
        return parseDebug(window.render_map_v3_to_text());
    }
    if (typeof window.__siliconHegemonyMapV3Debug === 'object') {
        return window.__siliconHegemonyMapV3Debug;
    }
    if (typeof window.render_map_to_text === 'function') {
        return parseDebug(window.render_map_to_text());
    }
    return {};
});

try {
    await mkdir(dirname(screenshotPath), { recursive: true });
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
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => typeof window.render_map_to_text === 'function', null, { timeout: 10000 });
    await page.waitForFunction(() => {
        const parse = (value) => {
            try {
                return typeof value === 'string' ? JSON.parse(value) : (value || {});
            } catch {
                return {};
            }
        };
        const state = parse(window.render_map_v3_to_text?.() || window.render_map_to_text?.());
        return state.mapRuntime === 'v3' && (state.mapV3CoverageCounts?.total ?? 0) > 0;
    }, null, { timeout: 20000 });
    await page.waitForTimeout(500);

    const state = await readMap();
    const counts = state.mapV3CoverageCounts || state.totalWarCoverageCounts || {};
    const renderedCounts = state.mapV3CoverageRenderedCounts || state.totalWarCoverageRenderedCounts || counts;
    const totalByKind = (counts.radar || 0) + (counts.airDefense || 0) + (counts.strike || 0);
    const renderedTotalByKind = (renderedCounts.radar || 0) + (renderedCounts.airDefense || 0) + (renderedCounts.strike || 0);
    const radarMissileSources = (counts.radarSources?.missile_silo || 0)
        + (counts.radarSources?.mobile_missile_launcher || 0);
    const airDefenseSources = counts.airDefenseSources?.air_defense_site || 0;
    const strikeSources = (counts.strikeSources?.missile_silo || 0)
        + (counts.strikeSources?.mobile_missile_launcher || 0);

    assert(state.mapRuntime === 'v3', `地图 runtime 不匹配：${JSON.stringify(state)}`);
    assert(state.renderMode === 'pixel-strategic-plane-v3', `V3 renderMode 不匹配：${JSON.stringify(state)}`);
    assert(state.rendersTotalWarEntities === true, `V3 entity layer 未渲染：${JSON.stringify(state)}`);
    assert((state.totalWarEntityCount ?? 0) > 0, `V3 entity 数量为空：${JSON.stringify(state)}`);
    assert(state.rendersRadarCoverage === true, `V3 radar coverage 未渲染：${JSON.stringify(state)}`);
    assert(state.rendersAirDefenseCoverage === true, `V3 air-defense coverage 未渲染：${JSON.stringify(state)}`);
    assert(state.rendersStrikeCoverage === true, `V3 strike coverage 未渲染：${JSON.stringify(state)}`);
    assert(state.mapV3CoverageStyle === 'pixel-plane-coverage-ring-buffer', `V3 coverage style 不匹配：${JSON.stringify(state)}`);
    assert((counts.radar ?? 0) > 0, `coverage 缺少 radar ring：${JSON.stringify(counts)}`);
    assert((counts.airDefense ?? 0) > 0, `coverage 缺少 air-defense ring：${JSON.stringify(counts)}`);
    assert((counts.strike ?? 0) > 0, `coverage 缺少 strike ring：${JSON.stringify(counts)}`);
    assert((counts.total ?? 0) === totalByKind, `coverage kind total 不闭合：${JSON.stringify(counts)}`);
    assert((renderedCounts.total ?? 0) === renderedTotalByKind, `rendered coverage kind total 不闭合：${JSON.stringify(renderedCounts)}`);
    assert(
        (state.mapV3CoverageRenderedRingCount ?? renderedCounts.total ?? 0) <= (state.mapV3CoverageRingRenderLimit ?? 40),
        `rendered coverage ring 超出预算：${JSON.stringify(pickMapFields(state))}`,
    );
    assert(radarMissileSources > 0, `radar coverage 未关联导弹体系：${JSON.stringify(counts)}`);
    assert(airDefenseSources > 0, `air-defense coverage 未关联防空阵地：${JSON.stringify(counts)}`);
    assert(strikeSources > 0, `strike coverage 未关联导弹体系：${JSON.stringify(counts)}`);
    // 该断言的原意是"防止把海量基础设施逐个画成圆圈"。
    // 但 rendererLines 现在包含地形边界的行政线条（V3 已改为渲染真实多边形，
    // 约 23.6 万段、1 个 draw call），因此原来的 `rendererLines < 2000` 会误报。
    // 直接检查覆盖环自身的渲染规模 —— 这才是该断言真正要守的东西。
    assert(
        (state.mapV3CoverageRenderedRingCount ?? 0) <= (state.mapV3CoverageRingRenderLimit ?? 40),
        `coverage ring 数量超预算，可能把海量基础设施逐个画成圆圈：${JSON.stringify(pickMapFields(state))}`,
    );

    await page.screenshot({ path: screenshotPath, fullPage: false });

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Map V3 radar / air-defense coverage smoke passed:\n${JSON.stringify({
        map: pickMapFields(state),
        screenshotPath,
    }, null, 2)}`);
} finally {
    await browser.close();
}

function pickMapFields(state = {}) {
    return {
        mapRuntime: state.mapRuntime,
        mapV3CoverageCounts: state.mapV3CoverageCounts,
        mapV3CoverageRenderedCounts: state.mapV3CoverageRenderedCounts,
        mapV3CoverageRenderedRingCount: state.mapV3CoverageRenderedRingCount,
        mapV3CoverageRingRenderLimit: state.mapV3CoverageRingRenderLimit,
        mapV3CoverageStyle: state.mapV3CoverageStyle,
        rendererDrawCalls: state.rendererDrawCalls,
        rendererLines: state.rendererLines,
        rendererPoints: state.rendererPoints,
        rendersAirDefenseCoverage: state.rendersAirDefenseCoverage,
        rendersRadarCoverage: state.rendersRadarCoverage,
        rendersStrikeCoverage: state.rendersStrikeCoverage,
        rendersTotalWarEntities: state.rendersTotalWarEntities,
        totalWarEntityCount: state.totalWarEntityCount,
    };
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}
