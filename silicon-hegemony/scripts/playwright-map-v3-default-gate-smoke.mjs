process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const WORLD_WIDTH = 4;
const WORLD_HEIGHT = 2;
const CAMERA_ZOOM_MIN = 1;
const CAMERA_ZOOM_MAX = 8;
const CAMERA_ZOOM_DEFAULT = 1.12;
const FORBIDDEN_LEGACY_RENDER_GEOMETRY_ASSET_PATTERNS = [
    'boundary-positions-',
    'center-positions.f32.bin',
    'center-territory-indexes.u32.bin',
    'fill-positions.f32.bin',
    'fill-territory-indexes.u32.bin',
    'picking-buckets.json',
];
const targetZoomPercent = Number(process.env.TARGET_ZOOM_PERCENT || 92);
// 帧时间预算（基于**全帧**，见探针注释）。
// 实测水位：拖动+恢复窗口内全帧 p50=4ms、p95=4ms、长帧占比 0~0.5%；
// 保留余量应对 CI 抖动：p95 <= 24ms（约 42fps）且长帧占比 <= 5%。
const rafP95BudgetMs = Number(process.env.MAP_V3_DEFAULT_GATE_RAF_P95_BUDGET_MS || 24);
const rafLongFrameRatioBudget = Number(process.env.MAP_V3_DEFAULT_GATE_RAF_LONG_FRAME_RATIO || 0.05);
const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const screenshotPath = process.env.MAP_V3_DEFAULT_GATE_SCREENSHOT_PATH
    || '.codex/map-v3-default-gate-smoke.png';
const parsedBaseUrl = new URL(baseUrl);

if (parsedBaseUrl.searchParams.has('mapRuntime')) {
    throw new Error(`V3 default gate must not use ?mapRuntime override: ${baseUrl}`);
}
if (process.env.MAP_RUNTIME) {
    throw new Error('V3 default gate must not use MAP_RUNTIME override; build or code default should select V3.');
}

// 必须显式启用 GPU。默认 `headless: true` 会回退到 SwiftShader **软件光栅化**，
// 实测同一拖动动作：软渲染 p50=33ms / 长帧 56%，真实 GPU p50=17ms / 长帧 2%。
// 那样测出来的帧率只反映 CPU 光栅化能力，无法用于判断游戏性能。
const browser = await chromium.launch({
    headless: true,
    args: [
        '--use-angle=d3d11',
        '--use-gl=angle',
        '--enable-gpu',
        '--ignore-gpu-blocklist',
    ],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleProblems = [];
const networkRequests = [];

page.setDefaultNavigationTimeout(30000);
page.setDefaultTimeout(20000);

const assert = (condition, message) => {
    if (!condition) {
        throw new Error(message);
    }
};

page.on('pageerror', (error) => {
    consoleProblems.push(`[pageerror] ${error.message}`);
});

page.on('request', (request) => {
    networkRequests.push(request.url());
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
    window.localStorage.removeItem('SILICON_HEGEMONY_MAP_RUNTIME');
    window.localStorage.removeItem('SILICON_HEGEMONY_CONFIG_V1');
});

await page.addInitScript(() => {
    const probe = {
        // 记录**全部**帧间隔。
        //
        // 原实现只记 gap > 24ms 的帧，再对这个离群集合取 p95 ——
        // 实测同一窗口内全帧 p50/p95 都是 4ms、离群帧仅占 0~0.5%，
        // 但"仅离群的 p95"却是 0~71ms。那样衡量的是"最差那 0.5% 的第 95 百分位"，
        // 对偶发单帧过度敏感，无法稳定反映手感。
        rafGaps: [],
        lastRaf: performance.now(),
        reset() {
            this.rafGaps = [];
            this.lastRaf = performance.now();
        },
        read() {
            const sorted = [...this.rafGaps].sort((left, right) => left - right);
            const pick = (arr, ratio) => arr[Math.min(arr.length - 1, Math.floor(arr.length * ratio))] || 0;
            const total = sorted.length;
            const longFrameCount = sorted.filter((gap) => gap > 24).length;
            return {
                maxRafGapMs: Math.round(Math.max(0, ...this.rafGaps)),
                // 全帧 p95：95% 的帧不慢于此值
                p95RafGapMs: Math.round(pick(sorted, 0.95)),
                medianRafGapMs: Math.round(pick(sorted, 0.5)),
                // 长帧（>24ms，即掉到 40fps 以下）占比：对偶发尖峰不敏感
                longFrameRatio: total > 0 ? Number((longFrameCount / total).toFixed(4)) : 0,
                longFrameCount,
                sampleCount: total,
            };
        },
    };

    window.__mapV3DefaultGateProbe = probe;
    const trackFrame = (now) => {
        const gap = now - probe.lastRaf;
        // 丢弃明显异常值（切页/GC 停顿 >2s）与零值，其余全部记录
        if (gap > 0 && gap < 2000) {
            probe.rafGaps.push(Math.round(gap));
        }
        probe.lastRaf = now;
        window.requestAnimationFrame(trackFrame);
    };
    window.requestAnimationFrame(trackFrame);
});

const clickVisibleButtonMatching = async (matcher, description, options = {}) => {
    const deadline = Date.now() + 30000;
    let lastVisibleButtonTexts = [];

    while (Date.now() < deadline) {
        const visibleButtons = page.locator('button, [role="button"]');
        const count = await visibleButtons.count();
        lastVisibleButtonTexts = [];

        for (let index = 0; index < count; index += 1) {
            const button = visibleButtons.nth(index);
            const buttonState = await button.evaluate((element) => {
                const style = window.getComputedStyle(element);
                const rect = element.getBoundingClientRect();
                return {
                    disabled: Boolean(element.disabled || element.getAttribute('aria-disabled') === 'true'),
                    text: (element.textContent || '').trim(),
                    visible: style.visibility !== 'hidden'
                        && style.display !== 'none'
                        && rect.width > 0
                        && rect.height > 0,
                };
            }).catch(() => null);
            if (!buttonState?.visible) {
                continue;
            }
            const buttonText = buttonState.text;
            if (!buttonText) {
                continue;
            }
            lastVisibleButtonTexts.push(buttonText);
            if (!buttonState.disabled && matcher(buttonText)) {
                await button.click();
                return buttonText;
            }
        }

        if (options.fallbackText) {
            const fallbackButton = page
                .locator('button, [role="button"], a')
                .filter({ hasText: options.fallbackText })
                .first();
            if (await fallbackButton.isVisible().catch(() => false)) {
                await fallbackButton.click();
                return options.fallbackText;
            }

            const fallbackText = page.getByText(options.fallbackText, { exact: false }).first();
            if (await fallbackText.isVisible().catch(() => false)) {
                await fallbackText.click();
                return options.fallbackText;
            }
        }

        await page.waitForTimeout(150);
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    throw new Error(`找不到按钮：${description}\n可见按钮：${lastVisibleButtonTexts.join(' | ')}\n当前页面：${bodyText.slice(0, 420)}`);
};

const clickVisibleButtonContaining = async (text) => (
    clickVisibleButtonMatching((buttonText) => buttonText.includes(text), text, { fallbackText: text })
);

const clickNext = async () => clickVisibleButtonMatching(
    (buttonText) => buttonText.includes('下一步') || buttonText.includes('Next'),
    '下一步/Next',
);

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

    if (typeof window.render_map_v3_to_text === 'function') {
        return parse(window.render_map_v3_to_text());
    }
    if (typeof window.__siliconHegemonyMapV3Debug === 'function') {
        return parse(window.__siliconHegemonyMapV3Debug());
    }
    if (window.__siliconHegemonyMapV3Debug) {
        return parse(window.__siliconHegemonyMapV3Debug);
    }
    if (typeof window.render_map_to_text === 'function') {
        return parse(window.render_map_to_text());
    }
    return {};
});

const readSandboxTools = async () => page.evaluate(() => {
    if (typeof window.render_map_sandbox_tools_to_text !== 'function') {
        return {};
    }
    try {
        return JSON.parse(window.render_map_sandbox_tools_to_text());
    } catch {
        return {};
    }
});

const readPerf = async () => page.evaluate(() => window.__mapV3DefaultGateProbe.read());
const resetPerf = async () => page.evaluate(() => window.__mapV3DefaultGateProbe.reset());

try {
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await clickVisibleButtonContaining('本地游玩');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await clickNext();

    const factionControlCheckboxes = page.locator('input[type="checkbox"]');
    const checkboxCount = await factionControlCheckboxes.count();
    for (let index = 0; index < checkboxCount; index += 1) {
        const checkbox = factionControlCheckboxes.nth(index);
        if (await checkbox.isVisible().catch(() => false)) {
            const disabled = await checkbox.isDisabled().catch(() => false);
            if (!disabled && !(await checkbox.isChecked())) {
                await checkbox.check();
            }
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
    await page.waitForFunction(() => typeof window.render_map_sandbox_tools_to_text === 'function', null, { timeout: 10000 });
    await page.waitForFunction(() => {
        const parse = (value) => {
            try {
                return typeof value === 'string' ? JSON.parse(value) : (value || {});
            } catch {
                return {};
            }
        };
        const map = parse(window.render_map_v3_to_text?.() || window.render_map_to_text?.());
        const tools = parse(window.render_map_sandbox_tools_to_text?.());
        return map.mapRuntime === 'v3' && Array.isArray(tools.pickTargets) && tools.pickTargets.length > 0;
    }, null, { timeout: 20000 });
    await page.waitForTimeout(500);

    const locationState = await page.evaluate(() => ({
        mapRuntimeQuery: new URLSearchParams(window.location.search).get('mapRuntime'),
        storedMapRuntime: window.localStorage.getItem('SILICON_HEGEMONY_MAP_RUNTIME'),
    }));
    assert(locationState.mapRuntimeQuery === null, `default gate 不应带 mapRuntime query：${JSON.stringify(locationState)}`);
    assert(locationState.storedMapRuntime === null, `default gate 不应写 runtime localStorage：${JSON.stringify(locationState)}`);

    const initialMap = await readMap();
    assert(initialMap.mapRuntime === 'v3', `默认入口没有进入 V3：${JSON.stringify(initialMap)}`);
    assert(initialMap.runtimeVersion === 3, `V3 runtimeVersion 异常：${JSON.stringify(initialMap)}`);
    assert(initialMap.renderMode === 'pixel-strategic-plane-v3', `V3 renderMode 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.rendersGlobalPolygonMesh === false, `V3 不应渲染全球 polygon mesh：${JSON.stringify(initialMap)}`);
    assert(initialMap.rendersFillMesh === false, `V3 不应渲染旧 fill mesh：${JSON.stringify(initialMap)}`);
    // 真实多边形图层（取代中心方块马赛克）。
    // 历史说明：这里原先是 `rendererTriangles <= 20000`，那是在 V3 只画"地块中心方块"
    // （triangles 恒为 2）时代的预算。现在 V3 主动渲染真实行政多边形（约 21.9 万三角形），
    // 该上限已过时。改为断言"多边形图层已激活且规模在预期区间"，
    // 这样既守住"确实画了真实边界"，也能挡住失控的几何膨胀。
    assert(
        initialMap.mapV3TerritoryPolygonActive === true,
        `V3 应启用真实多边形图层：${JSON.stringify({
            active: initialMap.mapV3TerritoryPolygonActive,
            triangleCount: initialMap.mapV3TerritoryPolygonTriangleCount,
        })}`,
    );
    assert(
        (initialMap.mapV3TerritoryPolygonTriangleCount ?? 0) > 150000,
        `V3 多边形三角形数过少，几何可能未加载：${initialMap.mapV3TerritoryPolygonTriangleCount}`,
    );
    // 边界是**语义层级 × 几何精度**的多档 LOD。
    // 契约（用户明确要求）：缩得很小时只画势力/国家边界，不画省界，
    // 否则全局视图下满屏线条。
    const lodOptions = initialMap.mapV3BoundaryLodOptions ?? [];
    assert(
        lodOptions.length >= 3,
        `V3 应提供多档边界 LOD：${JSON.stringify(lodOptions)}`,
    );
    assert(
        initialMap.boundaryLodKey === 'outline',
        `V3 默认（低）缩放应使用最宏观的 outline 档：${JSON.stringify({
            boundaryLodKey: initialMap.boundaryLodKey,
            options: lodOptions,
        })}`,
    );
    const outlineLod = lodOptions.find((lod) => lod.key === 'outline');
    const detailLod = lodOptions.find((lod) => lod.key === 'detail');
    assert(
        outlineLod && detailLod && outlineLod.segmentCount > 0 && detailLod.segmentCount > outlineLod.segmentCount,
        `V3 边界 LOD 规模异常（最宏观档应显著小于最精细档）：${JSON.stringify(lodOptions)}`,
    );
    // 核心语义断言：最低缩放不得包含省界（province），但必须保留海岸与国界
    assert(
        Array.isArray(outlineLod.tiers)
        && !outlineLod.tiers.includes('province')
        && outlineLod.tiers.includes('coast')
        && outlineLod.tiers.includes('nation'),
        `V3 最低缩放档不应画省界，且应保留海岸+国界：${JSON.stringify(outlineLod.tiers)}`,
    );
    assert(
        Array.isArray(detailLod.tiers) && detailLod.tiers.includes('province'),
        `V3 最精细档应包含省界：${JSON.stringify(detailLod.tiers)}`,
    );
    assert(
        (initialMap.mapV3ActiveBoundarySegmentCount ?? 0) === outlineLod.segmentCount,
        `V3 生效边界段数应与 outline 档一致：${JSON.stringify({
            active: initialMap.mapV3ActiveBoundarySegmentCount,
            outline: outlineLod.segmentCount,
        })}`,
    );
    // 低缩放边界必须比"画全部省界"时显著更少，才谈得上"不密密麻麻"
    assert(
        (initialMap.mapV3ActiveBoundarySegmentCount ?? 0) < (detailLod.segmentCount ?? 0) * 0.2,
        `V3 最低缩放边界密度应远低于最精细档：${JSON.stringify({
            active: initialMap.mapV3ActiveBoundarySegmentCount,
            detail: detailLod.segmentCount,
        })}`,
    );
    assert(
        (initialMap.mapV3EntityDrawPointCount ?? 0) <= 20000,
        `V3 默认缩放下实体绘制点数应压回预算内（否则低缩放会密密麻麻）：${JSON.stringify({
            entityDrawPoints: initialMap.mapV3EntityDrawPointCount,
        })}`,
    );
    assert(
        initialMap.centerPointCount === 0,
        `V3 多边形接管后不应再画地块中心点：${initialMap.centerPointCount}`,
    );
    assert(
        (initialMap.rendererTriangles ?? 0) <= 300000,
        `V3 初始 triangles 超预算：${JSON.stringify({
            rendererTriangles: initialMap.rendererTriangles,
            polygonTriangles: initialMap.mapV3TerritoryPolygonTriangleCount,
        })}`,
    );
    assert(initialMap.mapV3EntityGlyphStyle === 'pixel-atlas-point-sprite-shader', `V3 glyph style 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3EntityAnimationStyle === 'worldbox-pixel-sprite-shader-v1', `V3 entity animation style 不匹配：${JSON.stringify(initialMap)}`);
    assert((initialMap.mapV3EntityAnimationSummary?.active ?? 0) > 0, `V3 animated entity count 为空：${JSON.stringify(initialMap)}`);
    assert((initialMap.mapV3EntityPositionSourceCounts?.explicitPosition ?? 0) > 0, `V3 entity glyph 未消费 entity.position：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3EntityGlyphAtlas?.glyphs?.length === 8, `V3 glyph atlas metadata 异常：${JSON.stringify(initialMap.mapV3EntityGlyphAtlas)}`);
    assert(initialMap.mapV3CoverageStyle === 'pixel-plane-coverage-ring-buffer', `V3 coverage style 不匹配：${JSON.stringify(initialMap)}`);
    assert((initialMap.mapV3CoverageCounts?.total ?? 0) > 0, `V3 coverage 为空：${JSON.stringify(initialMap)}`);
    // 覆盖环线的预算。<2000 是"无多边形边界"时代的口径；现在 rendererLines 含
    // 约 23.6 万条真实行政边界段，故只看覆盖环自身的渲染计数是否在限内。
    assert(
        (initialMap.mapV3CoverageRenderedRingCount ?? 0) <= (initialMap.mapV3CoverageRingRenderLimit ?? 40),
        `V3 coverage 渲染环数超预算：${JSON.stringify({
            renderedRingCount: initialMap.mapV3CoverageRenderedRingCount,
            ringRenderLimit: initialMap.mapV3CoverageRingRenderLimit,
        })}`,
    );
    assert(initialMap.mapV3LocalDetailStyle === 'pixel-local-facility-points-v1', `V3 local detail style 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3LocalBoundaryStyle === 'pixel-local-footprint-line-v1', `V3 local boundary style 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3LocalDetailVisible === false, `V3 低缩放不应显示 local detail：${JSON.stringify(initialMap)}`);
    assert(initialMap.rendersMapV3LocalDetails === false, `V3 低缩放不应渲染 local detail：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3LocalBoundaryVisible === false, `V3 低缩放不应显示 local boundary：${JSON.stringify(initialMap)}`);
    assert(initialMap.rendersMapV3LocalBoundaries === false, `V3 低缩放不应渲染 local boundary：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3LocalCorridorStyle === 'pixel-local-infrastructure-corridor-v1', `V3 local corridor style 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3LocalCorridorVisible === false, `V3 低缩放不应显示 local corridor：${JSON.stringify(initialMap)}`);
    assert(initialMap.rendersMapV3LocalCorridors === false, `V3 低缩放不应渲染 local corridor：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3LocalDistrictStyle === 'pixel-local-district-tile-fill-v1', `V3 local district style 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3LocalDistrictVisible === false, `V3 低缩放不应显示 local district：${JSON.stringify(initialMap)}`);
    assert(initialMap.rendersMapV3LocalDistricts === false, `V3 低缩放不应渲染 local district：${JSON.stringify(initialMap)}`);
    assert((initialMap.totalWarEntityCount ?? 0) > 0, `V3 entity layer 为空：${JSON.stringify(initialMap)}`);
    assert(initialMap.rendersTotalWarEntities === true, `V3 normal LOD 应显示实体层：${JSON.stringify(initialMap)}`);
    const glyphs = initialMap.totalWarEntityGlyphs || {};
    assert(glyphs.total === initialMap.totalWarEntityCount, `V3 glyph total 不闭合：${JSON.stringify({ glyphs, initialMap })}`);
    assert((glyphs.units ?? 0) > 0 && (glyphs.buildings ?? 0) > 0, `V3 glyph 缺少单位或建筑：${JSON.stringify(glyphs)}`);

    const sandboxBefore = await readSandboxTools();
    assert(sandboxBefore.mapRuntime === 'v3', `sandbox tools runtime 不匹配：${JSON.stringify(sandboxBefore)}`);
    const screenTarget = await findClickablePickTarget(page, canvas, initialMap, sandboxBefore.pickTargets || []);
    assert(screenTarget?.territoryId, `找不到可点击 pick target：${JSON.stringify(sandboxBefore)}`);

    await page.mouse.move(screenTarget.clientX, screenTarget.clientY);
    await page.waitForTimeout(150);
    await page.mouse.click(screenTarget.clientX, screenTarget.clientY);
    await page.waitForFunction((territoryId) => {
        const state = JSON.parse(window.render_map_sandbox_tools_to_text?.() || '{}');
        return state.selectedTerritoryId === territoryId || state.lastClickedTerritoryId === territoryId;
    }, screenTarget.territoryId, { timeout: 5000 });

    const prepareResult = await page.evaluate(() => (
        window.__siliconHegemonyMapSandboxTools.prepareDeployEntity({ entityType: 'infantry' })
    ));
    assert(prepareResult.ok === true, `V3 DEPLOY_ENTITY 草案准备失败：${JSON.stringify(prepareResult)}`);
    assert(prepareResult.draft?.type === 'DEPLOY_ENTITY', `V3 草案类型异常：${JSON.stringify(prepareResult)}`);
    assert(prepareResult.draft?.params?.territory_id === screenTarget.territoryId, `V3 草案地块异常：${JSON.stringify(prepareResult)}`);

    const zoomButtons = page.locator('.game-map-zoom-controls button');
    let zoomState = await readMap();
    let clicks = 0;
    while ((zoomState.zoomPercent ?? 0) < targetZoomPercent && clicks < 12) {
        await zoomButtons.nth(1).click();
        clicks += 1;
        await page.waitForTimeout(120);
        zoomState = await readMap();
    }
    assert((zoomState.zoomPercent ?? 0) >= targetZoomPercent, `V3 无法进入高缩放：${JSON.stringify(zoomState)}`);
    assert((zoomState.dragSensitivity ?? 1) <= 0.25, `高缩放拖动灵敏度没有降低：${JSON.stringify(zoomState)}`);
    assert(zoomState.mapV3LocalDetailVisible === true, `V3 高缩放应显示 local detail：${JSON.stringify(zoomState)}`);
    assert(zoomState.rendersMapV3LocalDetails === true, `V3 高缩放应渲染 local detail：${JSON.stringify(zoomState)}`);
    assert(zoomState.mapV3LocalBoundaryStyle === 'pixel-local-footprint-line-v1', `V3 高缩放 local boundary style 不匹配：${JSON.stringify(zoomState)}`);
    assert(zoomState.mapV3LocalBoundaryVisible === true, `V3 高缩放应显示 local boundary：${JSON.stringify(zoomState)}`);
    assert(zoomState.rendersMapV3LocalBoundaries === true, `V3 高缩放应渲染 local boundary：${JSON.stringify(zoomState)}`);
    assert(zoomState.mapV3LocalCorridorStyle === 'pixel-local-infrastructure-corridor-v1', `V3 高缩放 local corridor style 不匹配：${JSON.stringify(zoomState)}`);
    assert(zoomState.mapV3LocalCorridorVisible === true, `V3 高缩放应显示 local corridor：${JSON.stringify(zoomState)}`);
    assert(zoomState.rendersMapV3LocalCorridors === true, `V3 高缩放应渲染 local corridor：${JSON.stringify(zoomState)}`);
    assert(zoomState.mapV3LocalDistrictStyle === 'pixel-local-district-tile-fill-v1', `V3 高缩放 local district style 不匹配：${JSON.stringify(zoomState)}`);
    assert(zoomState.mapV3LocalDistrictVisible === true, `V3 高缩放应显示 local district：${JSON.stringify(zoomState)}`);
    assert(zoomState.rendersMapV3LocalDistricts === true, `V3 高缩放应渲染 local district：${JSON.stringify(zoomState)}`);
    assert(
        zoomState.mapV3LocalDetailFilterMode === 'chunked-candidate-index-v1+viewport-selected-neighborhood',
        `V3 local detail filter mode 不匹配：${JSON.stringify(zoomState)}`,
    );
    assert(
        zoomState.mapV3LocalDetailIndexMode === 'chunked-candidate-index-v1',
        `V3 local detail index mode 不匹配：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalDetailIndexStats?.candidateCount ?? 0) >= (zoomState.mapV3LocalDetailPointCount ?? 0),
        `V3 local detail index candidate count 不闭合：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalDetailIndexStats?.poolCount ?? 0) >= (zoomState.mapV3LocalDetailPointCount ?? 0),
        `V3 local detail index pool count 不闭合：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalDetailIndexStats?.viewportChunkCount ?? 0) > 0,
        `V3 local detail index viewport chunk count 为空：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalDetailIndexStats?.chunkCount ?? 0) > 0,
        `V3 local detail index chunk count 为空：${JSON.stringify(zoomState)}`,
    );
    assert((zoomState.mapV3LocalDetailPointCount ?? 0) > 0, `V3 local detail point count 为空：${JSON.stringify(zoomState)}`);
    assert(
        (zoomState.mapV3LocalDetailDrawPointCount ?? 0) <= (zoomState.mapV3LocalDetailPointBudget ?? 0),
        `V3 local detail draw point 超预算：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalBoundaryDrawSegmentCount ?? 0) > 0,
        `V3 local boundary draw segment count 为空：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalBoundaryDrawSegmentCount ?? 0) <= (zoomState.mapV3LocalBoundaryLineBudget ?? 0),
        `V3 local boundary draw segment 超预算：${JSON.stringify(zoomState)}`,
    );
    assert(
        zoomState.mapV3LocalBoundaryCounts?.renderLimit === zoomState.mapV3LocalBoundaryLineBudget,
        `V3 local boundary render limit 不闭合：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalCorridorDrawSegmentCount ?? 0) > 0,
        `V3 local corridor draw segment count 为空：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalCorridorDrawSegmentCount ?? 0) <= (zoomState.mapV3LocalCorridorLineBudget ?? 0),
        `V3 local corridor draw segment 超预算：${JSON.stringify(zoomState)}`,
    );
    assert(
        zoomState.mapV3LocalCorridorCounts?.renderLimit === zoomState.mapV3LocalCorridorLineBudget,
        `V3 local corridor render limit 不闭合：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalDistrictCounts?.rendered ?? 0) > 0,
        `V3 local district tile count 为空：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalDistrictCounts?.rendered ?? 0) <= (zoomState.mapV3LocalDistrictTileBudget ?? 0),
        `V3 local district tile 超预算：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalDistrictDrawTriangleCount ?? 0) === (zoomState.mapV3LocalDistrictCounts?.triangles ?? -1),
        `V3 local district triangle count 不闭合：${JSON.stringify(zoomState)}`,
    );
    assert(
        (zoomState.mapV3LocalDistrictDrawTriangleCount ?? 0) <= (zoomState.mapV3LocalDistrictTileBudget ?? 0) * 2,
        `V3 local district triangle 超预算：${JSON.stringify(zoomState)}`,
    );

    const sandboxAtHighZoom = await readSandboxTools();
    assert(
        Array.isArray(sandboxAtHighZoom.localDetailPickTargets)
            && sandboxAtHighZoom.localDetailPickTargets.length > 0,
        `V3 高缩放 sandbox 未暴露 local detail pick targets：${JSON.stringify(sandboxAtHighZoom)}`,
    );
    const localDetailScreenTarget = await findClickablePickTarget(
        page,
        canvas,
        zoomState,
        sandboxAtHighZoom.localDetailPickTargets,
    );
    assert(localDetailScreenTarget?.id, `找不到可点击 local detail target：${JSON.stringify(sandboxAtHighZoom)}`);
    await page.mouse.move(localDetailScreenTarget.clientX, localDetailScreenTarget.clientY);
    await page.waitForTimeout(180);
    const localDetailHoverState = await readSandboxTools();
    assert(
        localDetailHoverState.hoveredLocalDetail?.id === localDetailScreenTarget.id,
        `V3 local detail hover 未记录设施：${JSON.stringify({ localDetailHoverState, localDetailScreenTarget })}`,
    );
    await page.mouse.click(localDetailScreenTarget.clientX, localDetailScreenTarget.clientY);
    await page.waitForFunction((target) => {
        const state = JSON.parse(window.render_map_sandbox_tools_to_text?.() || '{}');
        return state.lastClickedLocalDetail?.id === target.id
            && (state.selectedTerritoryId === target.territoryId || state.lastClickedTerritoryId === target.territoryId);
    }, localDetailScreenTarget, { timeout: 5000 });
    await page.waitForFunction((target) => {
        const state = JSON.parse(window.render_map_v3_to_text?.() || window.render_map_to_text?.() || '{}');
        return state.selectedTerritoryId === target.territoryId
            && state.mapV3LocalDetailSelectedTerritoryId === target.territoryId
            && (state.mapV3LocalDetailSelectedNeighborhoodCount ?? 0) > 0
            && Array.isArray(state.mapV3LocalDetailSelectedNeighborhoodChunkIds)
            && state.mapV3LocalDetailSelectedNeighborhoodChunkIds.length > 0
            && Array.isArray(state.mapV3LocalDetailPickTargets)
            && state.mapV3LocalDetailPickTargets.some((pickTarget) => (
                pickTarget.territoryId === target.territoryId
                && pickTarget.inSelectedNeighborhood === true
            ));
    }, localDetailScreenTarget, { timeout: 5000 });
    const selectedNeighborhoodState = await readMap();
    assert(
        selectedNeighborhoodState.mapV3LocalDetailSelectedTerritoryId === localDetailScreenTarget.territoryId,
        `V3 local detail selected neighborhood 未跟随点击地块：${JSON.stringify({ selectedNeighborhoodState, localDetailScreenTarget })}`,
    );
    assert(
        (selectedNeighborhoodState.mapV3LocalDetailSelectedNeighborhoodCount ?? 0) > 0,
        `V3 local detail selected neighborhood count 为空：${JSON.stringify(selectedNeighborhoodState)}`,
    );
    assert(
        (selectedNeighborhoodState.mapV3LocalDetailSelectedNeighborhoodChunkIds?.length ?? 0) > 0,
        `V3 local detail selected neighborhood chunk ids 为空：${JSON.stringify(selectedNeighborhoodState)}`,
    );
    assert(
        (selectedNeighborhoodState.mapV3LocalBoundaryCounts?.selectedNeighborhood ?? 0) > 0,
        `V3 local boundary selected neighborhood count 为空：${JSON.stringify(selectedNeighborhoodState)}`,
    );
    assert(
        (selectedNeighborhoodState.mapV3LocalCorridorCounts?.selectedNeighborhood ?? 0) > 0,
        `V3 local corridor selected neighborhood count 为空：${JSON.stringify(selectedNeighborhoodState)}`,
    );
    assert(
        (selectedNeighborhoodState.mapV3LocalDistrictCounts?.selectedNeighborhood ?? 0) > 0,
        `V3 local district selected neighborhood count 为空：${JSON.stringify(selectedNeighborhoodState)}`,
    );
    assert(
        selectedNeighborhoodState.mapV3LocalDetailSelectedNeighborhoodCount <= selectedNeighborhoodState.mapV3LocalDetailPointCount,
        `V3 local detail selected neighborhood count 超过总点数：${JSON.stringify(selectedNeighborhoodState)}`,
    );
    const localDetailPrepareResult = await page.evaluate(() => (
        window.__siliconHegemonyMapSandboxTools.prepareDeployEntity({ entityType: 'engineer' })
    ));
    assert(localDetailPrepareResult.ok === true, `V3 local detail DEPLOY_ENTITY 草案准备失败：${JSON.stringify(localDetailPrepareResult)}`);
    assert(
        localDetailPrepareResult.draft?.params?.territory_id === localDetailScreenTarget.territoryId,
        `V3 local detail 草案地块异常：${JSON.stringify({ localDetailPrepareResult, localDetailScreenTarget })}`,
    );

    const box = await canvas.boundingBox();
    assert(box, 'V3 canvas bounding box unavailable');
    // 拖拽起点不能用视口比例写死：画布上会浮着"地块详情抽屉 / 工具栏"等面板，
    // 落点若被面板盖住，pointerdown 就被面板吃掉，画布收不到事件（interactionLod 不变）。
    // 这里改成在**画布上部**取点（面板都在底部 1/3 以上区域），并断言该点确实命中画布。
    const dragStart = {
        x: box.x + box.width * 0.52,
        y: box.y + box.height * 0.30,
    };
    const dragEnd = {
        x: box.x + box.width * 0.68,
        y: box.y + box.height * 0.22,
    };
    const startTarget = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el ? { tag: el.tagName, isCanvas: el.tagName === 'CANVAS' } : null;
    }, dragStart);
    assert(
        startTarget?.isCanvas === true,
        `V3 拖拽起点未命中画布（被面板遮挡）：${JSON.stringify({ dragStart, startTarget })}`,
    );

    // ---- 阶段一：先完成"拖动 + 等状态恢复"，此阶段不计入帧率 ----
    // 原因：readMap() 会在页面主线程上 JSON.stringify 约 54KB 的 debug 对象，
    // 单次实测中位 37ms（无副作用的 evaluate 只需 1ms）。若把它放进测量窗口，
    // 窗口内会凭空多出上百毫秒主线程阻塞，p95 会被自己的诊断代码污染。
    await page.mouse.move(dragStart.x, dragStart.y);
    await page.mouse.down();
    await page.mouse.move(dragEnd.x, dragEnd.y, { steps: 48 });
    // 拖动中只需少量标量字段，用**精简探针**一次取回，
    // 避免像 readMap() 那样序列化 54KB debug 对象（实测单次 37ms 主线程阻塞）。
    const duringDragSnapshot = await page.evaluate(() => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        const sandbox = (() => {
            try {
                return JSON.parse(window.render_map_sandbox_tools_to_text?.() || '{}');
            } catch {
                return {};
            }
        })();
        return {
            map: {
                interactionLod: state.interactionLod,
                rendersAirDefenseCoverage: state.rendersAirDefenseCoverage,
                rendersRadarCoverage: state.rendersRadarCoverage,
                rendersStrikeCoverage: state.rendersStrikeCoverage,
                rendererPoints: state.rendererPoints,
                rendererDrawCalls: state.rendererDrawCalls,
                mapV3TerritoryPolygonActive: state.mapV3TerritoryPolygonActive,
                rendersMapV3LocalDetails: state.rendersMapV3LocalDetails,
                mapV3LocalBoundaryVisible: state.mapV3LocalBoundaryVisible,
                rendersMapV3LocalBoundaries: state.rendersMapV3LocalBoundaries,
                mapV3LocalCorridorVisible: state.mapV3LocalCorridorVisible,
                rendersMapV3LocalCorridors: state.rendersMapV3LocalCorridors,
                mapV3LocalDistrictVisible: state.mapV3LocalDistrictVisible,
                rendersMapV3LocalDistricts: state.rendersMapV3LocalDistricts,
                rendersAnimatedTotalWarEntities: state.rendersAnimatedTotalWarEntities,
            },
            localDetailPickTargetCount: sandbox.localDetailPickTargets?.length ?? 0,
            pickTargetCount: sandbox.pickTargets?.length ?? 0,
        };
    });
    await page.mouse.up();
    // 用精简条件轮询（只解析必需的布尔字段，仍然要 stringify 一次，
    // 所以放在测量窗口之外）
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        return state.interactionLod === 'normal';
    }, null, { timeout: 10000 });
    await page.waitForTimeout(500);

    // ---- 阶段二：纯帧率测量，期间不做任何诊断序列化 ----
    // 同时读一次 WebGL 后端：若回落到 SwiftShader（软件渲染），
    // 帧率数字不具参考价值，失败信息里要能直接看出来。
    const glRenderer = await page.evaluate(() => {
        const canvasElement = document.querySelector('canvas');
        const gl = canvasElement?.getContext?.('webgl2') || canvasElement?.getContext?.('webgl');
        const debugInfo = gl?.getExtension?.('WEBGL_debug_renderer_info');
        return debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : 'unknown';
    });
    await resetPerf();
    await page.mouse.move(dragStart.x, dragStart.y);
    await page.mouse.down();
    await page.mouse.move(dragEnd.x, dragEnd.y, { steps: 48 });
    await page.mouse.up();
    await page.waitForTimeout(800);
    const perf = await readPerf();

    // ---- 阶段三：测量结束后再取断言用的诊断快照 ----
    const duringDrag = duringDragSnapshot.map;
    const afterDrag = await readMap();
    const sandboxDuringDrag = { localDetailPickTargets: new Array(duringDragSnapshot.localDetailPickTargetCount) };
    const sandboxAfterDrag = await readSandboxTools();

    assert(duringDrag.interactionLod === 'reduced', `V3 拖动期间未进入 reduced LOD：${JSON.stringify(duringDrag)}`);
    assert((duringDrag.rendererDrawCalls ?? 999) <= 4, `V3 拖动期间 draw calls 超预算：${JSON.stringify(duringDrag)}`);
    // 拖动期间的隐藏目标是"高成本覆盖/路线/点层"。
    // 现在 rendererLines 还包含地形边界的行政线条（1 个 draw call，拖动时保留，
    // 否则拖动中地图会变成没有边界的色块）。因此改为断言这些高成本层自身的可见标志。
    assert(
        duringDrag.rendersAirDefenseCoverage === false
        && duringDrag.rendersRadarCoverage === false
        && duringDrag.rendersStrikeCoverage === false,
        `V3 拖动期间 coverage 应隐藏：${JSON.stringify({
            air: duringDrag.rendersAirDefenseCoverage,
            radar: duringDrag.rendersRadarCoverage,
            strike: duringDrag.rendersStrikeCoverage,
        })}`,
    );
    assert((duringDrag.rendererPoints ?? 999) === 0, `V3 拖动期间 entity/territory points 应隐藏：${JSON.stringify(duringDrag)}`);
    assert(
        duringDrag.mapV3TerritoryPolygonActive === true,
        `V3 拖动期间地形多边形应保持可见：${JSON.stringify(duringDrag)}`,
    );
    assert(duringDrag.rendersMapV3LocalDetails === false, `V3 拖动期间 local detail 应隐藏：${JSON.stringify(duringDrag)}`);
    assert(duringDrag.mapV3LocalBoundaryVisible === false, `V3 拖动期间 local boundary 应隐藏：${JSON.stringify(duringDrag)}`);
    assert(duringDrag.rendersMapV3LocalBoundaries === false, `V3 拖动期间 local boundary 不应渲染：${JSON.stringify(duringDrag)}`);
    assert(duringDrag.mapV3LocalCorridorVisible === false, `V3 拖动期间 local corridor 应隐藏：${JSON.stringify(duringDrag)}`);
    assert(duringDrag.rendersMapV3LocalCorridors === false, `V3 拖动期间 local corridor 不应渲染：${JSON.stringify(duringDrag)}`);
    assert(duringDrag.mapV3LocalDistrictVisible === false, `V3 拖动期间 local district 应隐藏：${JSON.stringify(duringDrag)}`);
    assert(duringDrag.rendersMapV3LocalDistricts === false, `V3 拖动期间 local district 不应渲染：${JSON.stringify(duringDrag)}`);
    assert(
        (sandboxDuringDrag.localDetailPickTargets?.length ?? 0) === 0,
        `V3 拖动期间不应暴露 local detail pick targets：${JSON.stringify(sandboxDuringDrag)}`,
    );
    assert(duringDrag.rendersAnimatedTotalWarEntities === false, `V3 拖动期间 animated entity layer 应隐藏：${JSON.stringify(duringDrag)}`);
    assert(afterDrag.interactionLod === 'normal', `V3 拖动后未恢复 normal LOD：${JSON.stringify(afterDrag)}`);
    assert(afterDrag.rendersMapV3LocalDetails === true, `V3 拖动后 local detail 应恢复：${JSON.stringify(afterDrag)}`);
    assert(afterDrag.rendersMapV3LocalBoundaries === true, `V3 拖动后 local boundary 应恢复：${JSON.stringify(afterDrag)}`);
    assert(afterDrag.rendersMapV3LocalCorridors === true, `V3 拖动后 local corridor 应恢复：${JSON.stringify(afterDrag)}`);
    assert(afterDrag.rendersMapV3LocalDistricts === true, `V3 拖动后 local district 应恢复：${JSON.stringify(afterDrag)}`);
    assert(
        (sandboxAfterDrag.localDetailPickTargets?.length ?? 0) > 0,
        `V3 拖动后 local detail pick targets 应恢复：${JSON.stringify(sandboxAfterDrag)}`,
    );
    assert(
        (perf.p95RafGapMs ?? 999) <= rafP95BudgetMs,
        `V3 high zoom drag 全帧 p95 超预算：${JSON.stringify({ ...perf, glRenderer })}`,
    );
    // 长帧占比：比单帧最大值稳定，用来兜住"偶发卡顿"这类真实退化
    assert(
        (perf.longFrameRatio ?? 1) <= rafLongFrameRatioBudget,
        `V3 high zoom drag 长帧（>24ms）占比过高：${JSON.stringify(perf)}`,
    );
    assert(
        (perf.sampleCount ?? 0) > 30,
        `V3 high zoom drag 采样帧数过少，指标不可信：${JSON.stringify(perf)}`,
    );
    // 帧率结论只有在真实 GPU 下才成立。
    // 若环境回落成 SwiftShader 软件光栅化，实测 p50 会从 6ms 恶化到 33ms、长帧 56% ——
    // 那是测试环境问题，必须显式报出来，不能当成游戏退化。
    assert(
        typeof glRenderer === 'string' && !/swiftshader|llvmpipe|software/i.test(glRenderer),
        `V3 帧率测量落在软件渲染后端上，结果不可用：${glRenderer}`,
    );

    const canvasCount = await page.locator('canvas').count();
    assert(canvasCount === 1, `V3 default gate canvas 数量异常：${canvasCount}`);
    const legacyRenderGeometryRequests = findLegacyRenderGeometryRequests(networkRequests);
    assert(
        legacyRenderGeometryRequests.length === 0,
        `默认 V3 不应请求 legacy render geometry assets：\n${legacyRenderGeometryRequests.join('\n')}`,
    );

    await page.screenshot({ path: screenshotPath, fullPage: false });

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Map V3 default gate smoke passed:\n${JSON.stringify({
        baseUrl,
        buildDefaultRuntimeSignal: process.env.NEXT_PUBLIC_MAP_RUNTIME || 'code-default-or-unknown',
        canvasCount,
        clickedTerritoryId: screenTarget.territoryId,
        clickedLocalDetail: {
            id: localDetailScreenTarget.id,
            territoryId: localDetailScreenTarget.territoryId,
            type: localDetailScreenTarget.type,
        },
        geometryRequests: summarizeGeometryRequests(networkRequests),
        legacyRenderGeometryRequestCount: legacyRenderGeometryRequests.length,
        initial: pickMapFields(initialMap),
        screenshotPath,
        sandboxDraft: prepareResult.draft,
        selectedNeighborhood: {
            chunkIds: selectedNeighborhoodState.mapV3LocalDetailSelectedNeighborhoodChunkIds,
            count: selectedNeighborhoodState.mapV3LocalDetailSelectedNeighborhoodCount,
            territoryId: selectedNeighborhoodState.mapV3LocalDetailSelectedTerritoryId,
        },
        duringDrag: pickMapFields(duringDrag),
        afterDrag: pickMapFields(afterDrag),
        perf,
    }, null, 2)}`);
} finally {
    await browser.close();
}

async function findClickablePickTarget(pageInstance, canvasLocator, mapState, pickTargets) {
    const box = await canvasLocator.boundingBox();
    assert(box, 'V3 canvas bounding box unavailable');

    for (const target of pickTargets) {
        const client = mapV3PickTargetToClient(target, mapState, box);
        if (!client) {
            continue;
        }
        const withinCanvas = client.clientX >= box.x + 4
            && client.clientX <= box.x + box.width - 4
            && client.clientY >= box.y + 4
            && client.clientY <= box.y + box.height - 4;
        if (!withinCanvas) {
            continue;
        }
        const hit = await pageInstance.evaluate(({ clientX, clientY }) => {
            const element = document.elementFromPoint(clientX, clientY);
            return element?.tagName || '';
        }, client);
        if (hit.toLowerCase() === 'canvas') {
            return { ...target, ...client };
        }
    }

    return null;
}

function mapV3PickTargetToClient(target, mapState, canvasBox) {
    const position = resolveMapV3PickTargetPosition(target);
    if (!position) {
        return null;
    }

    const aspect = canvasBox.width / Math.max(1, canvasBox.height);
    const visible = resolveVisibleSize(mapState, aspect);
    const cameraPosition = mapState.cameraPosition || { x: 0, y: 0 };
    const ndcX = (position.x - (cameraPosition.x || 0)) / (visible.width / 2);
    const ndcY = (position.y - (cameraPosition.y || 0)) / (visible.height / 2);

    return {
        clientX: canvasBox.x + ((ndcX + 1) / 2) * canvasBox.width,
        clientY: canvasBox.y + ((1 - ndcY) / 2) * canvasBox.height,
    };
}

function resolveMapV3PickTargetPosition(target = {}) {
    if (Number.isFinite(target.x) && Number.isFinite(target.y)) {
        return {
            x: target.x,
            y: target.y,
        };
    }
    return mapPositionFromLonLat(target.longitude, target.latitude);
}

function findLegacyRenderGeometryRequests(urls) {
    return uniqueStrings(urls.filter((url) => (
        url.includes('/data/geometry/')
        && FORBIDDEN_LEGACY_RENDER_GEOMETRY_ASSET_PATTERNS.some((pattern) => url.includes(pattern))
    )));
}

function summarizeGeometryRequests(urls) {
    return uniqueStrings(urls.filter((url) => url.includes('/data/geometry/')).map((url) => {
        try {
            const parsedUrl = new URL(url);
            return parsedUrl.pathname.split('/data/geometry/')[1] || parsedUrl.pathname;
        } catch {
            return url;
        }
    })).sort();
}

function uniqueStrings(values) {
    return [...new Set(values)];
}

function resolveVisibleSize(mapState, aspect) {
    const worldAspect = WORLD_WIDTH / WORLD_HEIGHT;
    let baseVisibleWidth;
    let baseVisibleHeight;
    if (aspect >= worldAspect) {
        baseVisibleHeight = WORLD_HEIGHT * 1.08;
        baseVisibleWidth = baseVisibleHeight * aspect;
    } else {
        baseVisibleWidth = WORLD_WIDTH * 1.08;
        baseVisibleHeight = baseVisibleWidth / aspect;
    }

    const zoom = Number.isFinite(mapState.cameraZoom)
        ? mapState.cameraZoom
        : CAMERA_ZOOM_MIN
            + ((mapState.zoomPercent ?? 0) / 100) * (CAMERA_ZOOM_MAX - CAMERA_ZOOM_MIN);
    return {
        height: baseVisibleHeight / Math.max(CAMERA_ZOOM_DEFAULT, zoom),
        width: baseVisibleWidth / Math.max(CAMERA_ZOOM_DEFAULT, zoom),
    };
}

function mapPositionFromLonLat(longitude, latitude) {
    const numericLongitude = Number(longitude);
    const numericLatitude = Number(latitude);
    if (!Number.isFinite(numericLongitude) || !Number.isFinite(numericLatitude)) {
        return null;
    }
    return {
        x: (normalizeLongitude(numericLongitude) / 180) * (WORLD_WIDTH / 2),
        y: (clamp(numericLatitude, -90, 90) / 90) * (WORLD_HEIGHT / 2),
    };
}

function normalizeLongitude(longitude) {
    const normalized = ((((longitude + 180) % 360) + 360) % 360) - 180;
    return normalized === -180 ? 180 : normalized;
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function pickMapFields(state = {}) {
    return {
        cameraPosition: state.cameraPosition,
        cameraZoom: state.cameraZoom,
        dragSensitivity: state.dragSensitivity,
        interactionLod: state.interactionLod,
        mapRuntime: state.mapRuntime,
        mapV3BufferMode: state.mapV3BufferMode,
        // 边界 LOD 契约（多档 + 当前档 + 生效段数 + 绘制点数）
        boundaryLodKey: state.boundaryLodKey,
        boundaryVertexCount: state.boundaryVertexCount,
        mapV3BoundaryLodOptions: state.mapV3BoundaryLodOptions,
        mapV3ActiveBoundarySegmentCount: state.mapV3ActiveBoundarySegmentCount,
        mapV3EntityDrawPointCount: state.mapV3EntityDrawPointCount,
        mapV3CoverageCounts: state.mapV3CoverageCounts,
        mapV3CoverageStyle: state.mapV3CoverageStyle,
        mapV3EntityGlyphStyle: state.mapV3EntityGlyphStyle,
        mapV3LocalBoundaryCounts: state.mapV3LocalBoundaryCounts,
        mapV3LocalBoundaryDrawSegmentCount: state.mapV3LocalBoundaryDrawSegmentCount,
        mapV3LocalBoundaryLineBudget: state.mapV3LocalBoundaryLineBudget,
        mapV3LocalBoundaryStyle: state.mapV3LocalBoundaryStyle,
        mapV3LocalBoundaryVisible: state.mapV3LocalBoundaryVisible,
        mapV3LocalCorridorCounts: state.mapV3LocalCorridorCounts,
        mapV3LocalCorridorDrawSegmentCount: state.mapV3LocalCorridorDrawSegmentCount,
        mapV3LocalCorridorLineBudget: state.mapV3LocalCorridorLineBudget,
        mapV3LocalCorridorStyle: state.mapV3LocalCorridorStyle,
        mapV3LocalCorridorVisible: state.mapV3LocalCorridorVisible,
        mapV3LocalDetailCounts: state.mapV3LocalDetailCounts,
        mapV3LocalDistrictCounts: state.mapV3LocalDistrictCounts,
        mapV3LocalDistrictDrawTriangleCount: state.mapV3LocalDistrictDrawTriangleCount,
        mapV3LocalDistrictStyle: state.mapV3LocalDistrictStyle,
        mapV3LocalDistrictTileBudget: state.mapV3LocalDistrictTileBudget,
        mapV3LocalDistrictVisible: state.mapV3LocalDistrictVisible,
        mapV3LocalDetailFilterMode: state.mapV3LocalDetailFilterMode,
        mapV3LocalDetailIndexMode: state.mapV3LocalDetailIndexMode,
        mapV3LocalDetailIndexStats: state.mapV3LocalDetailIndexStats,
        mapV3LocalDetailPickTargetCount: state.mapV3LocalDetailPickTargetCount,
        mapV3LocalDetailPointBudget: state.mapV3LocalDetailPointBudget,
        mapV3LocalDetailPointCount: state.mapV3LocalDetailPointCount,
        mapV3LocalDetailSelectedNeighborhoodChunkIds: state.mapV3LocalDetailSelectedNeighborhoodChunkIds,
        mapV3LocalDetailSelectedNeighborhoodCount: state.mapV3LocalDetailSelectedNeighborhoodCount,
        mapV3LocalDetailSelectedTerritoryId: state.mapV3LocalDetailSelectedTerritoryId,
        mapV3LocalDetailStyle: state.mapV3LocalDetailStyle,
        mapV3LocalDetailVisible: state.mapV3LocalDetailVisible,
        renderMode: state.renderMode,
        rendersMapV3LocalBoundaries: state.rendersMapV3LocalBoundaries,
        rendersMapV3LocalCorridors: state.rendersMapV3LocalCorridors,
        rendersMapV3LocalDistricts: state.rendersMapV3LocalDistricts,
        rendersMapV3LocalDetails: state.rendersMapV3LocalDetails,
        rendererDrawCalls: state.rendererDrawCalls,
        rendererLines: state.rendererLines,
        rendererPoints: state.rendererPoints,
        rendererTriangles: state.rendererTriangles,
        rendersGlobalPolygonMesh: state.rendersGlobalPolygonMesh,
        rendersTotalWarEntities: state.rendersTotalWarEntities,
        runtimeVersion: state.runtimeVersion,
        totalWarEntityCount: state.totalWarEntityCount,
        totalWarEntityGlyphs: state.totalWarEntityGlyphs,
        zoomPercent: state.zoomPercent,
    };
}
