process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174';
const requestedMapRuntime = (process.env.MAP_RUNTIME || process.env.NEXT_PUBLIC_MAP_RUNTIME || '').toLowerCase();
const effectiveBaseUrl = requestedMapRuntime ? withMapRuntimeQuery(baseUrl, requestedMapRuntime) : baseUrl;
const isRuntimeV2 = (state = {}) => getActualMapRuntime(state) === 'v2';
const isRuntimeV3 = (state = {}) => getActualMapRuntime(state) === 'v3';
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
const readMapDebugState = async () => page.evaluate(() => JSON.parse(window.render_map_to_text?.() || '{}'));
const readPerfProbe = async () => page.evaluate(() => window.__militaryPerfProbe.read());
const resetPerfProbe = async (label) => page.evaluate((nextLabel) => window.__militaryPerfProbe.reset(nextLabel), label);

const getActualMapRuntime = (state = {}) => state.mapRuntime || 'legacy';

const assertRequestedMapRuntime = (state, label) => {
    if (!requestedMapRuntime) {
        return;
    }

    assert(
        getActualMapRuntime(state) === requestedMapRuntime,
        `${label} 地图 runtime 不匹配：expected=${requestedMapRuntime}, actual=${getActualMapRuntime(state)}`,
    );
};

const assertBasicRendererInfoState = (state, label) => {
    ['rendererDrawCalls', 'rendererTriangles', 'rendererLines', 'rendererPoints'].forEach((field) => {
        assert(
            Number.isFinite(state[field]) && state[field] >= 0,
            `${label} 缺少 renderer.info 基础数值 ${field}：${JSON.stringify(state)}`,
        );
    });
};

const assertRendererInfoState = (state, label) => {
    assertBasicRendererInfoState(state, label);
    const requiredNumericFields = [
        'rendererGeometries',
        'rendererTextures',
        'rendererPrograms',
    ];
    requiredNumericFields.forEach((field) => {
        assert(
            Number.isFinite(state[field]) && state[field] >= 0,
            `${label} 缺少 renderer.info 数值 ${field}：${JSON.stringify(state)}`,
        );
    });
    assert(
        state.rendererInfo && Number.isFinite(state.rendererInfo.drawCalls),
        `${label} 缺少 rendererInfo 聚合对象：${JSON.stringify(state)}`,
    );
};
const assertWorldOverviewTextureState = (state, label) => {
    assert(
        state.rendersWorldOverviewTexture === true,
        `${label} 未渲染 WORLD 远景政治纹理：${JSON.stringify(state)}`,
    );
    assert(
        state.worldOverviewTextureStrategy === 'polygon-canvas-atlas',
        `${label} WORLD 远景纹理策略异常：${JSON.stringify(state)}`,
    );
    assert(
        state.worldOverviewTextureTerritoryCount > 1000
        && state.worldOverviewTexturePolygonTerritoryCount > 1000
        && typeof state.worldOverviewTextureSize === 'string',
        `${label} WORLD 远景纹理缺少地块或尺寸诊断：${JSON.stringify(state)}`,
    );
};
const assertV2NormalLodState = (state, label) => {
    assertRequestedMapRuntime(state, label);
    assertBasicRendererInfoState(state, label);
    assert(
        state.renderMode === 'world-globe-v2',
        `${label} V2 应使用 world-globe-v2 渲染模式：${JSON.stringify(state)}`,
    );
    assert(
        state.interactionLod === 'normal',
        `${label} V2 应处于 normal LOD：${JSON.stringify(state)}`,
    );
    assert(
        (state.totalWarEntityCount ?? 0) > 0 && state.rendersTotalWarEntities === true,
        `${label} V2 normal LOD 应显示 Total War 实体层：${JSON.stringify(state)}`,
    );
    assert(
        state.rendersFillMesh === false && state.rendersWorldOverviewTexture === true,
        `${label} V2 应保持 no-fill 世界纹理路径：${JSON.stringify(state)}`,
    );
};
const assertV2ReducedLodState = (state, label) => {
    assertRequestedMapRuntime(state, label);
    assertBasicRendererInfoState(state, label);
    assert(
        state.interactionLod === 'reduced',
        `${label} V2 应进入 reduced LOD：${JSON.stringify(state)}`,
    );
    assert(
        state.rendersTotalWarEntities === false
        && state.rendersTotalWarMarchTrails === false
        && state.renderedBoundaryVertexCount === 0,
        `${label} V2 reduced LOD 应隐藏高成本实体/行军/边界层：${JSON.stringify(state)}`,
    );
    assert(
        state.rendersFillMesh === false && state.rendersWorldOverviewTexture === true,
        `${label} V2 reduced LOD 应保留 no-fill 世界纹理底图：${JSON.stringify(state)}`,
    );
};
const assertV3NormalLodState = (state, label) => {
    assertRequestedMapRuntime(state, label);
    assertBasicRendererInfoState(state, label);
    assert(
        state.mapRuntime === 'v3'
        && state.runtimeVersion === 3
        && state.renderMode === 'pixel-strategic-plane-v3',
        `${label} V3 应使用 pixel-strategic-plane-v3：${JSON.stringify(state)}`,
    );
    assert(
        state.interactionLod === 'normal',
        `${label} V3 应处于 normal LOD：${JSON.stringify(state)}`,
    );
    assert(
        state.rendersFillMesh === false && state.rendersGlobalPolygonMesh === false,
        `${label} V3 不应回退到全量 fill/polygon 热路径：${JSON.stringify(state)}`,
    );
    assert(
        state.rendersWorldOverviewTexture === true
        && state.rendersTotalWarEntities === true
        && (state.totalWarEntityCount ?? 0) > 0,
        `${label} V3 应保留像素底图和 Total War 实体层：${JSON.stringify(state)}`,
    );
    assert(
        (state.rendererDrawCalls ?? 0) <= 16
        && (state.rendererTriangles ?? 0) <= 16,
        `${label} V3 draw/triangle budget 异常：${JSON.stringify(state)}`,
    );
};
const assertV3ReducedLodState = (state, label) => {
    assertRequestedMapRuntime(state, label);
    assertBasicRendererInfoState(state, label);
    assert(
        state.mapRuntime === 'v3'
        && state.runtimeVersion === 3
        && state.renderMode === 'pixel-strategic-plane-v3',
        `${label} V3 应保持 pixel-strategic-plane-v3：${JSON.stringify(state)}`,
    );
    assert(
        state.interactionLod === 'reduced',
        `${label} V3 应进入 reduced LOD：${JSON.stringify(state)}`,
    );
    assert(
        state.rendersTotalWarEntities === false
        && state.rendersTotalWarMarchTrails === false
        && state.rendersTotalWarCombatEffects === false,
        `${label} V3 reduced LOD 应隐藏实体/行军/战斗效果层：${JSON.stringify(state)}`,
    );
    assert(
        (state.rendererDrawCalls ?? 0) <= 4
        && (state.rendererLines ?? 0) === 0
        && (state.rendererPoints ?? 0) === 0,
        `${label} V3 reduced LOD 应降到轻量 draw-call/lines/points：${JSON.stringify(state)}`,
    );
};
const assertFpsOverlayToggle = async () => {
    const toggle = page.getByTestId('fps-performance-toggle');
    await toggle.click();
    const overlay = page.getByTestId('fps-performance-overlay');
    await overlay.waitFor({ timeout: 5000 });
    await page.waitForTimeout(700);

    const visibleState = await readMapDebugState();
    const overlayText = await overlay.innerText();
    assert(visibleState.performanceOverlayVisible === true, `FPS 浮层状态未写入调试探针：${JSON.stringify(visibleState)}`);
    assert(
        overlayText.includes('FPS')
        && overlayText.includes('帧间隔')
        && overlayText.includes('Draw/面数')
        && overlayText.includes('GPU资源'),
        `FPS 浮层缺少关键指标：${overlayText}`,
    );
    assertRendererInfoState(visibleState, 'FPS 浮层开启状态');

    await toggle.click();
    await overlay.waitFor({ state: 'detached', timeout: 5000 });
    const hiddenState = await readMapDebugState();
    assert(hiddenState.performanceOverlayVisible === false, `FPS 浮层关闭状态未写入调试探针：${JSON.stringify(hiddenState)}`);
};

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
        label: '',
        longtasks: [],
        rafGaps: [],
        lastRaf: performance.now(),
        reset(nextLabel = '') {
            this.label = nextLabel;
            this.longtasks = [];
            this.rafGaps = [];
            this.lastRaf = performance.now();
        },
        read() {
            const sortedGaps = [...this.rafGaps].sort((left, right) => right - left);
            return {
                label: this.label,
                longtaskCount: this.longtasks.length,
                longtaskTotalMs: Math.round(this.longtasks.reduce((sum, item) => sum + item.duration, 0)),
                longestLongtaskMs: Math.round(Math.max(0, ...this.longtasks.map((item) => item.duration))),
                maxRafGapMs: Math.round(Math.max(0, ...this.rafGaps)),
                p95RafGapMs: Math.round(sortedGaps[Math.floor(sortedGaps.length * 0.05)] || 0),
            };
        },
    };

    window.__militaryPerfProbe = probe;
    try {
        const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
                probe.longtasks.push({
                    duration: Math.round(entry.duration),
                    start: Math.round(entry.startTime),
                });
            }
        });
        observer.observe({ entryTypes: ['longtask'] });
    } catch {
        // Chromium longtask observer may be unavailable in some automation builds.
    }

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

try {
    await page.goto(effectiveBaseUrl, { waitUntil: 'networkidle' });
    const localPlayButton = page.locator('button:visible').filter({ hasText: '本地游玩' }).first();
    if (await localPlayButton.count() > 0) {
        await localPlayButton.click();
    }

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
    await page.waitForFunction((requestedRuntime) => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        if (requestedRuntime === 'v2' || state.mapRuntime === 'v2') {
            return state.mapRuntime === 'v2'
                && state.renderMode === 'world-globe-v2'
                && state.interactionLod === 'normal'
                && state.rendersTotalWarEntities === true
                && (state.totalWarEntityCount ?? 0) > 0;
        }
        if (requestedRuntime === 'v3' || state.mapRuntime === 'v3') {
            return state.mapRuntime === 'v3'
                && state.renderMode === 'pixel-strategic-plane-v3'
                && state.interactionLod === 'normal'
                && state.rendersTotalWarEntities === true
                && (state.totalWarEntityCount ?? 0) > 0;
        }
        return state.renderMode === 'world-globe';
    }, requestedMapRuntime, { timeout: 10000 });
    await page.waitForTimeout(600);
    const beforeSwitchState = await readMapDebugState();
    const actualIsV2 = isRuntimeV2(beforeSwitchState);
    const actualIsV3 = isRuntimeV3(beforeSwitchState);
    if (!actualIsV2 && !actualIsV3) {
        await assertFpsOverlayToggle();
    }

    if (actualIsV2) {
        assertV2NormalLodState(beforeSwitchState, '军事视图切换前');
    } else if (actualIsV3) {
        assertV3NormalLodState(beforeSwitchState, '军事视图切换前');
    } else {
        assertRequestedMapRuntime(beforeSwitchState, '军事视图切换前');
        assertRendererInfoState(beforeSwitchState, '军事视图切换前');
        assert(beforeSwitchState.renderMode === 'world-globe', `军事性能探针必须在 WORLD 地图运行：${JSON.stringify(beforeSwitchState)}`);
        assert(beforeSwitchState.fillTriangleCount >= 1000000, `探针未加载完整 fill mesh：${JSON.stringify(beforeSwitchState)}`);
        assert(beforeSwitchState.rendersFillMesh === false, `WORLD 默认视角不应渲染完整 fill mesh：${JSON.stringify(beforeSwitchState)}`);
        assertWorldOverviewTextureState(beforeSwitchState, '军事视图切换前');
    }

    await resetPerfProbe('military-switch');
    const switchStartedAt = Date.now();
    await page.evaluate(() => {
        document.querySelector('[aria-label="military"]')?.click();
    });
    await page.waitForFunction(() => document.querySelector('[aria-label="military"][aria-pressed="true"]'), null, { timeout: 5000 });
    const pressedMs = Date.now() - switchStartedAt;

    await page.waitForFunction((runtime) => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        if (runtime === 'v2') {
            return state.mapRuntime === 'v2'
                && state.renderMode === 'world-globe-v2'
                && state.interactionLod === 'normal'
                && state.rendersTotalWarEntities === true;
        }
        if (runtime === 'v3') {
            return state.mapRuntime === 'v3'
                && state.renderMode === 'pixel-strategic-plane-v3'
                && state.mapMode === 'MILITARY'
                && state.interactionLod === 'normal'
                && state.rendersTotalWarEntities === true;
        }
        return state.mapMode === 'MILITARY'
            && state.interactionLod === 'normal'
            && state.rendersFillMesh === false;
    }, requestedMapRuntime || getActualMapRuntime(beforeSwitchState), { timeout: 10000 });
    const switchState = await readMapDebugState();
    if (actualIsV2) {
        assertV2NormalLodState(switchState, '军事视图切换后');
    } else if (actualIsV3) {
        assertV3NormalLodState(switchState, '军事视图切换后');
    } else {
        assertRequestedMapRuntime(switchState, '军事视图切换后');
        assertRendererInfoState(switchState, '军事视图切换后');
    }
    await page.waitForTimeout(600);
    const switchPerf = await readPerfProbe();

    assert(pressedMs < 3500, `军事视图按钮响应过慢：${pressedMs}ms，state=${JSON.stringify(switchState)}`);
    assert(switchPerf.longestLongtaskMs < 3000, `军事视图切换出现过长主线程任务：${JSON.stringify(switchPerf)}`);
    if (actualIsV3) {
        assert(switchState.mapMode === 'MILITARY', `V3 军事视图未成功切换：${JSON.stringify(switchState)}`);
    } else if (!actualIsV2) {
        assert(switchState.mapMode === 'MILITARY', `军事视图未成功切换：${JSON.stringify(switchState)}`);
        assert(switchState.rendersFillMesh === false, `军事 WORLD 视图应保持轻量 no-fill：${JSON.stringify(switchState)}`);
        assertWorldOverviewTextureState(switchState, '军事视图切换后');
    }

    const box = await canvas.boundingBox();
    assert(box, 'GPU canvas bounding box is unavailable');

    await resetPerfProbe('military-world-drag');
    const dragStartedAt = Date.now();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.34, { steps: 48 });
    const duringDragState = await readMapDebugState();
    if (actualIsV2) {
        assertV2ReducedLodState(duringDragState, '军事视图拖动中');
    } else if (actualIsV3) {
        assertV3ReducedLodState(duringDragState, '军事视图拖动中');
    } else {
        assertRequestedMapRuntime(duringDragState, '军事视图拖动中');
        assertRendererInfoState(duringDragState, '军事视图拖动中');
    }
    await page.mouse.up();
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        return state.interactionLod === 'normal';
    }, null, { timeout: 10000 });
    const afterDragState = await readMapDebugState();
    if (actualIsV2) {
        assertV2NormalLodState(afterDragState, '军事视图拖动后');
    } else if (actualIsV3) {
        assertV3NormalLodState(afterDragState, '军事视图拖动后');
    } else {
        assertRequestedMapRuntime(afterDragState, '军事视图拖动后');
        assertRendererInfoState(afterDragState, '军事视图拖动后');
    }
    await page.waitForTimeout(600);
    const dragPerf = await readPerfProbe();
    const dragMs = Date.now() - dragStartedAt;

    if (actualIsV3) {
        assert(
            duringDragState.interactionLod === 'reduced'
            && duringDragState.rendersTotalWarEntities === false
            && duringDragState.rendersTotalWarMarchTrails === false,
            `V3 军事视图拖动期间 reduced LOD 未正确生效：${JSON.stringify(duringDragState)}`,
        );
        assert(
            afterDragState.interactionLod === 'normal'
            && afterDragState.rendersTotalWarEntities === true
            && afterDragState.totalWarEntityCount > 0,
            `V3 军事视图拖动后实体层未恢复：${JSON.stringify(afterDragState)}`,
        );
    } else if (!actualIsV2) {
        assert(
            duringDragState.interactionLod === 'reduced'
            && duringDragState.rendersFillMesh === false
            && duringDragState.rendersGpuGameplayIcons === false
            && duringDragState.rendersTotalWarEntities === false
            && duringDragState.boundaryLodKey === 'low',
            `军事视图拖动期间 reduced LOD 未正确生效：${JSON.stringify(duringDragState)}`,
        );
        assert(
            duringDragState.boundaryInteractionStride >= 3
            && duringDragState.renderedBoundaryVertexCount < duringDragState.boundaryVertexCount,
            `军事视图拖动期间边界渲染未启用交互期抽样：${JSON.stringify(duringDragState)}`,
        );
        assertWorldOverviewTextureState(duringDragState, '军事视图拖动中');
        assert(
            afterDragState.interactionLod === 'normal'
            && afterDragState.rendersFillMesh === false
            && afterDragState.rendersGpuGameplayIcons === true
            && afterDragState.rendersTotalWarEntities === true
            && afterDragState.totalWarEntityCount > 0,
            `军事视图拖动后轻量世界层未恢复：${JSON.stringify(afterDragState)}`,
        );
        assertWorldOverviewTextureState(afterDragState, '军事视图拖动后');
    }
    assert(dragMs < 15000, `军事视图 WORLD 拖动耗时过长：${dragMs}ms`);
    assert(dragPerf.p95RafGapMs < 300, `军事视图拖动帧间隔过高：${JSON.stringify(dragPerf)}`);

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    const textureSummary = actualIsV2
        ? `entities=${afterDragState.totalWarEntityCount}, renderedBoundaryVertices=${afterDragState.renderedBoundaryVertexCount}/${afterDragState.boundaryVertexCount}, `
        : actualIsV3
            ? `entities=${afterDragState.totalWarEntityCount}, v3Buffers=${JSON.stringify(afterDragState.mapV3BufferCapacities)}, `
        : `worldTexture=${afterDragState.worldOverviewTextureSize}/${afterDragState.worldOverviewTextureTerritoryCount}, ` +
            `worldTexturePolygons=${afterDragState.worldOverviewTexturePolygonTerritoryCount}, ` +
            `worldTextureCentroids=${afterDragState.worldOverviewTextureCentroidTerritoryCount}, `;

    console.log(
        `Military performance smoke passed (${getActualMapRuntime(afterDragState)}). ` +
        `pressedMs=${pressedMs}, switchLongest=${switchPerf.longestLongtaskMs}ms, ` +
        `dragMs=${dragMs}, dragP95Gap=${dragPerf.p95RafGapMs}ms, ` +
        `dragLod=${duringDragState.boundaryLodKey}/${duringDragState.rendersFillMesh ? 'fill' : 'no-fill'}, ` +
        `boundaryVertices=${duringDragState.renderedBoundaryVertexCount}/${duringDragState.boundaryVertexCount}, ` +
        textureSummary +
        `rendererDrawCalls=${afterDragState.rendererDrawCalls}, rendererTriangles=${afterDragState.rendererTriangles}`,
    );
} finally {
    await browser.close();
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}
