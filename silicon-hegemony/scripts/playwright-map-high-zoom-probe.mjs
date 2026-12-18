process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174';
const requestedMapRuntime = (process.env.MAP_RUNTIME || process.env.NEXT_PUBLIC_MAP_RUNTIME || '').toLowerCase();
const effectiveBaseUrl = requestedMapRuntime ? withMapRuntimeQuery(baseUrl, requestedMapRuntime) : baseUrl;
const targetZoomPercent = Number(process.env.TARGET_ZOOM_PERCENT || 92);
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

await page.addInitScript((runtime) => {
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.removeItem('SILICON_HEGEMONY_CONFIG_V1');
    if (runtime) {
        window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', runtime);
    } else {
        window.localStorage.removeItem('SILICON_HEGEMONY_MAP_RUNTIME');
    }
}, requestedMapRuntime);

await page.addInitScript(() => {
    const probe = {
        rafGaps: [],
        lastRaf: performance.now(),
        reset() {
            this.rafGaps = [];
            this.lastRaf = performance.now();
        },
        read() {
            const sorted = [...this.rafGaps].sort((left, right) => left - right);
            const p95Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
            return {
                maxRafGapMs: Math.round(Math.max(0, ...this.rafGaps)),
                p95RafGapMs: Math.round(sorted[p95Index] || 0),
                sampleCount: this.rafGaps.length,
            };
        },
    };

    window.__mapHighZoomProbe = probe;
    const trackFrame = (now) => {
        const gap = now - probe.lastRaf;
        if (gap > 24) {
            probe.rafGaps.push(Math.round(gap));
        }
        probe.lastRaf = now;
        window.requestAnimationFrame(trackFrame);
    };
    window.requestAnimationFrame(trackFrame);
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
const readPerf = async () => page.evaluate(() => window.__mapHighZoomProbe.read());
const resetPerf = async () => page.evaluate(() => window.__mapHighZoomProbe.reset());
const getActualMapRuntime = (state = {}) => state.mapRuntime || 'legacy';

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
    await page.waitForTimeout(700);

    const beforeZoomState = await readMap();
    if (requestedMapRuntime) {
        assert(
            getActualMapRuntime(beforeZoomState) === requestedMapRuntime,
            `地图 runtime 不匹配：expected=${requestedMapRuntime}, actual=${getActualMapRuntime(beforeZoomState)}`,
        );
    }
    const zoomButtons = page.locator('.game-map-zoom-controls button');
    let zoomState = beforeZoomState;
    let clicks = 0;
    while ((zoomState.zoomPercent ?? 0) < targetZoomPercent && clicks < 12) {
        await zoomButtons.nth(1).click();
        clicks += 1;
        await page.waitForTimeout(120);
        zoomState = await readMap();
    }

    assert((zoomState.zoomPercent ?? 0) >= targetZoomPercent || clicks > 0, `无法进入高缩放状态：${JSON.stringify(zoomState)}`);

    const box = await canvas.boundingBox();
    assert(box, 'GPU canvas bounding box is unavailable');

    await resetPerf();
    await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.68, box.y + box.height * 0.42, { steps: 48 });
    const duringDragState = await readMap();
    await page.mouse.up();
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        return state.interactionLod === 'normal';
    }, null, { timeout: 10000 });
    await page.waitForTimeout(700);
    const afterDragState = await readMap();
    const perf = await readPerf();

    if (requestedMapRuntime === 'v2') {
        assert(
            (zoomState.totalWarEntityCount ?? 0) > 0,
            `V2 未渲染 Total War 实体层：${JSON.stringify(zoomState)}`,
        );
        assert(
            zoomState.rendersTotalWarEntities === true,
            `V2 normal LOD 应显示 Total War 实体层：${JSON.stringify(zoomState)}`,
        );
        assert(
            duringDragState.rendersTotalWarEntities === false,
            `V2 reduced LOD 应隐藏 Total War 实体层：${JSON.stringify(duringDragState)}`,
        );
    }

    if (requestedMapRuntime === 'v3') {
        assert(
            zoomState.renderMode === 'pixel-strategic-plane-v3',
            `V3 renderMode 不匹配：${JSON.stringify(zoomState)}`,
        );
        assert(
            zoomState.rendersGlobalPolygonMesh === false && zoomState.rendersFillMesh === false,
            `V3 不应渲染全球 polygon mesh：${JSON.stringify(zoomState)}`,
        );
        assert(
            (zoomState.rendererTriangles ?? 0) <= 20000,
            `V3 world high zoom triangles 超预算：${JSON.stringify(zoomState)}`,
        );
        assert(
            duringDragState.interactionLod === 'reduced',
            `V3 拖动期间应进入 reduced LOD：${JSON.stringify(duringDragState)}`,
        );
        assert(
            (zoomState.totalWarEntityCount ?? 0) > 0,
            `V3 应显示 Total War 实体点层：${JSON.stringify(zoomState)}`,
        );
        assert(
            zoomState.rendersTotalWarEntities === true,
            `V3 normal LOD 应显示实体层：${JSON.stringify(zoomState)}`,
        );
        assert(
            duringDragState.rendersTotalWarEntities === false,
            `V3 reduced LOD 应隐藏实体层：${JSON.stringify(duringDragState)}`,
        );
    }

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    const result = {
        mapRuntime: requestedMapRuntime || afterDragState.mapRuntime || 'legacy',
        beforeZoom: pickMapFields(beforeZoomState),
        zoomed: pickMapFields(zoomState),
        duringDrag: pickMapFields(duringDragState),
        afterDrag: pickMapFields(afterDragState),
        perf,
    };

    console.log(`High zoom map probe result:\n${JSON.stringify(result, null, 2)}`);
} finally {
    await browser.close();
}

function pickMapFields(state = {}) {
    return {
        mapRuntime: state.mapRuntime,
        mapV3BufferCapacities: state.mapV3BufferCapacities,
        mapV3BufferMode: state.mapV3BufferMode,
        mapV3CoverageCounts: state.mapV3CoverageCounts,
        mapV3CoverageStyle: state.mapV3CoverageStyle,
        mapV3DynamicBufferReallocations: state.mapV3DynamicBufferReallocations,
        mapV3EntityGlyphAtlas: state.mapV3EntityGlyphAtlas,
        mapV3EntityGlyphStyle: state.mapV3EntityGlyphStyle,
        cameraDistance: state.cameraDistance,
        zoomPercent: state.zoomPercent,
        cameraFov: state.cameraFov,
        interactionLod: state.interactionLod,
        boundaryLodKey: state.boundaryLodKey,
        boundaryVertexCount: state.boundaryVertexCount,
        boundaryInteractionStride: state.boundaryInteractionStride,
        renderedBoundaryVertexCount: state.renderedBoundaryVertexCount,
        fillTriangleCount: state.fillTriangleCount,
        rendersFillMesh: state.rendersFillMesh,
        rendersWorldOverviewTexture: state.rendersWorldOverviewTexture,
        rendersGpuGameplayIcons: state.rendersGpuGameplayIcons,
        rendererDrawCalls: state.rendererDrawCalls,
        rendererTriangles: state.rendererTriangles,
        rendererLines: state.rendererLines,
        rendererPoints: state.rendererPoints,
        dragSensitivity: state.dragSensitivity,
        rendersAirDefenseCoverage: state.rendersAirDefenseCoverage,
        rendersRadarCoverage: state.rendersRadarCoverage,
        rendersStrikeCoverage: state.rendersStrikeCoverage,
        rendersTotalWarEntities: state.rendersTotalWarEntities,
        rendersTotalWarMarchTrails: state.rendersTotalWarMarchTrails,
        rendersGlobalPolygonMesh: state.rendersGlobalPolygonMesh,
        rendersTotalWarCombatEffects: state.rendersTotalWarCombatEffects,
        rendersTotalWarMissileArcs: state.rendersTotalWarMissileArcs,
        renderMode: state.renderMode,
        runtimeVersion: state.runtimeVersion,
        totalWarCombatEffectCount: state.totalWarCombatEffectCount,
        totalWarEntityCount: state.totalWarEntityCount,
        totalWarMarchTrailCount: state.totalWarMarchTrailCount,
        totalWarMissileArcCount: state.totalWarMissileArcCount,
        mapRenderCount: state.mapRenderCount,
    };
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}
