process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174';
const requestedMapRuntime = (process.env.MAP_RUNTIME || process.env.NEXT_PUBLIC_MAP_RUNTIME || '').toLowerCase();
const effectiveBaseUrl = requestedMapRuntime ? withMapRuntimeQuery(baseUrl, requestedMapRuntime) : baseUrl;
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
    await page.waitForFunction((buttonText) => {
        return Array.from(document.querySelectorAll('button')).some((button) => (
            button.offsetParent !== null
            && !button.disabled
            && button.textContent?.includes(buttonText)
        ));
    }, text, { timeout: 30000 });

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

const assertV2NormalLodState = (state, label) => {
    assertRequestedMapRuntime(state, label);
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
    assert(
        (state.boundaryVertexCount ?? 0) > 0
        && state.renderedBoundaryVertexCount === state.boundaryVertexCount,
        `${label} V2 normal LOD 应显示边界层：${JSON.stringify(state)}`,
    );
};

const assertV2ReducedLodState = (state, label) => {
    assertRequestedMapRuntime(state, label);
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
        state.rendersFillMesh === false
        && state.rendersGlobalPolygonMesh === false
        && state.rendersWorldOverviewTexture === true,
        `${label} V3 不应回到旧 fill/polygon 热路径：${JSON.stringify(state)}`,
    );
    assert(
        state.rendersTotalWarEntities === true && (state.totalWarEntityCount ?? 0) > 0,
        `${label} V3 应渲染 Total War 实体层：${JSON.stringify(state)}`,
    );
};

const assertV3ReducedLodState = (state, label) => {
    assertRequestedMapRuntime(state, label);
    assert(
        state.mapRuntime === 'v3'
        && state.runtimeVersion === 3
        && state.renderMode === 'pixel-strategic-plane-v3',
        `${label} V3 应保持 pixel-strategic-plane-v3：${JSON.stringify(state)}`,
    );
    assert(
        state.interactionLod === 'reduced'
        && state.rendersTotalWarEntities === false
        && state.rendersTotalWarMarchTrails === false
        && state.rendersTotalWarCombatEffects === false,
        `${label} V3 reduced LOD 应隐藏实体/行军/战斗效果层：${JSON.stringify(state)}`,
    );
};

const readCanvasSample = async () => {
    const canvas = page.locator('canvas').first();
    const box = await canvas.boundingBox();
    const screenshot = await canvas.screenshot({ type: 'png' });
    const dataUrl = `data:image/png;base64,${screenshot.toString('base64')}`;

    return page.evaluate(async ({ canvasHeight, canvasWidth, source }) => {
        const sampleWidth = 96;
        const sampleHeight = 96;
        const image = new Image();

        await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = reject;
            image.src = source;
        });

        const scratch = document.createElement('canvas');
        scratch.width = sampleWidth;
        scratch.height = sampleHeight;
        const context = scratch.getContext('2d', { willReadFrequently: true });

        context.drawImage(image, 0, 0, sampleWidth, sampleHeight);

        const pixels = context.getImageData(0, 0, sampleWidth, sampleHeight).data;
        const luminance = [];
        let brightPixels = 0;
        let chromaPixels = 0;

        for (let index = 0; index < pixels.length; index += 4) {
            const red = pixels[index];
            const green = pixels[index + 1];
            const blue = pixels[index + 2];
            const maxChannel = Math.max(red, green, blue);
            const minChannel = Math.min(red, green, blue);
            const value = (red + green + blue) / 3;

            if (value > 20) {
                brightPixels += 1;
            }

            if (maxChannel - minChannel > 12) {
                chromaPixels += 1;
            }

            luminance.push(Math.round(value));
        }

        const totalPixels = sampleWidth * sampleHeight;
        return {
            canvasHeight,
            canvasWidth,
            brightRatio: brightPixels / totalPixels,
            chromaRatio: chromaPixels / totalPixels,
            luminance,
        };
    }, {
        canvasHeight: Math.round(box?.height || 0),
        canvasWidth: Math.round(box?.width || 0),
        source: dataUrl,
    });
};

const calculateSampleDifference = (before, after) => {
    const sampleSize = Math.min(before.luminance.length, after.luminance.length);
    let totalDifference = 0;

    for (let index = 0; index < sampleSize; index += 1) {
        totalDifference += Math.abs(before.luminance[index] - after.luminance[index]);
    }

    return totalDifference / sampleSize / 255;
};

const toRotationArray = (rotation) => {
    if (Array.isArray(rotation)) {
        return rotation;
    }

    if (rotation && typeof rotation === 'object') {
        return [rotation.x, rotation.y, rotation.z].filter(Number.isFinite);
    }

    return [];
};

const calculateRotationDifference = (before, after) => {
    const beforeRotation = toRotationArray(before?.rotation);
    const afterRotation = toRotationArray(after?.rotation);
    const sampleSize = Math.min(beforeRotation.length, afterRotation.length);
    let totalDifference = 0;

    for (let index = 0; index < sampleSize; index += 1) {
        totalDifference += Math.abs((afterRotation[index] || 0) - (beforeRotation[index] || 0));
    }

    return totalDifference;
};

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
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => typeof window.render_map_to_text === 'function', null, { timeout: 10000 });
    await page.waitForFunction((runtime) => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        if (runtime === 'v2') {
            return state.mapRuntime === 'v2'
                && state.renderMode === 'world-globe-v2'
                && state.interactionLod === 'normal'
                && state.rendersTotalWarEntities === true
                && (state.totalWarEntityCount ?? 0) > 0
                && (state.boundaryVertexCount ?? 0) > 0;
        }
        if (runtime === 'v3') {
            return state.mapRuntime === 'v3'
                && state.renderMode === 'pixel-strategic-plane-v3'
                && state.interactionLod === 'normal'
                && state.rendersTotalWarEntities === true
                && (state.totalWarEntityCount ?? 0) > 0;
        }
        if (state.mapRuntime === 'v3') {
            return state.renderMode === 'pixel-strategic-plane-v3'
                && state.interactionLod === 'normal'
                && state.rendersTotalWarEntities === true
                && (state.totalWarEntityCount ?? 0) > 0;
        }
        return state.renderMode === 'world-globe' && state.rendersGlobeBody === true;
    }, requestedMapRuntime, { timeout: 10000 });

    const gameState = await page.evaluate(() => JSON.parse(window.render_game_to_text?.() || '{}'));
    assert(
        gameState.startView?.scope !== 'COUNTRY',
        `World globe probe must start from global scope: ${JSON.stringify(gameState.startView)}`,
    );

    const beforeDragState = await readMapDebugState();
    const actualRuntime = getActualMapRuntime(beforeDragState);
    const isActualRuntimeV2 = actualRuntime === 'v2';
    const isActualRuntimeV3 = actualRuntime === 'v3';
    if (isActualRuntimeV2) {
        assertV2NormalLodState(beforeDragState, 'World globe drag 前');
    } else if (isActualRuntimeV3) {
        assertV3NormalLodState(beforeDragState, 'World globe drag 前');
    } else {
        assertRequestedMapRuntime(beforeDragState, 'World globe drag 前');
        assert(
            beforeDragState.renderMode === 'world-globe',
            `Probe should target world-globe render mode: ${JSON.stringify(beforeDragState)}`,
        );
        assert(
            beforeDragState.interactionLod === 'normal',
            `World globe should settle at normal LOD before drag: ${JSON.stringify(beforeDragState)}`,
        );
        assert(
            beforeDragState.rendersGlobeBody === true
            && beforeDragState.rendersGpuGameplayIcons === true
            && beforeDragState.rendersTotalWarEntities === true
            && beforeDragState.totalWarEntityCount > 0,
            `World globe should render globe body, gameplay icons and total-war entities before drag: ${JSON.stringify(beforeDragState)}`,
        );
        assert(
            beforeDragState.usesScreenSpaceIcons === false,
            `World globe should not use country-focus screen-space icons: ${JSON.stringify(beforeDragState)}`,
        );
        assert(
            beforeDragState.rotationDrivenByRendererRef === true,
            `World globe should expose renderer-ref rotation diagnostics: ${JSON.stringify(beforeDragState)}`,
        );
    }

    const beforeDragSample = await readCanvasSample();
    assert(beforeDragSample.canvasWidth > 0 && beforeDragSample.canvasHeight > 0, 'GPU canvas has invalid dimensions');
    assert(
        beforeDragSample.brightRatio > 0.015,
        `World globe canvas looks blank: brightRatio=${beforeDragSample.brightRatio.toFixed(4)}`,
    );
    assert(
        beforeDragSample.chromaRatio > 0.005,
        `World globe canvas has too little color detail: chromaRatio=${beforeDragSample.chromaRatio.toFixed(4)}`,
    );

    const box = await canvas.boundingBox();
    assert(box, 'GPU canvas bounding box is unavailable');

    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.78, box.y + box.height * 0.34, { steps: 28 });
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        return state.interactionLod === 'reduced';
    }, null, { timeout: 3000 });

    const duringDragState = await readMapDebugState();
    if (isActualRuntimeV2) {
        assertV2ReducedLodState(duringDragState, 'World globe drag 中');
    } else if (isActualRuntimeV3) {
        assertV3ReducedLodState(duringDragState, 'World globe drag 中');
    } else {
        assertRequestedMapRuntime(duringDragState, 'World globe drag 中');
        assert(
            duringDragState.interactionLod === 'reduced',
            `World globe should enter reduced interaction LOD while dragging: ${JSON.stringify(duringDragState)}`,
        );
        assert(
            duringDragState.rendersActionPulse === false,
            `Action pulse should be disabled during world-globe drag LOD: ${JSON.stringify(duringDragState)}`,
        );
        assert(
            duringDragState.rendersFillMesh === false
            && duringDragState.rendersGpuGameplayIcons === false
            && duringDragState.rendersTotalWarEntities === false
            && duringDragState.rendersTypedActionEffects === false,
            `World-globe reduced LOD should hide heavy fill/icon/entity/action layers during drag: ${JSON.stringify(duringDragState)}`,
        );
        assert(
            duringDragState.boundaryLodKey === 'low',
            `World-globe reduced LOD should switch to low boundary geometry: ${JSON.stringify(duringDragState)}`,
        );
        assert(
            duringDragState.boundaryInteractionStride >= 3
            && duringDragState.renderedBoundaryVertexCount < duringDragState.boundaryVertexCount,
            `World-globe reduced LOD should decimate boundary segments while dragging: ${JSON.stringify(duringDragState)}`,
        );
        assert(
            duringDragState.rotationDrivenByRendererRef === true,
            `World globe drag should still be driven by renderer-ref rotation: ${JSON.stringify(duringDragState)}`,
        );
    }

    await page.mouse.up();
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        return state.interactionLod === 'normal';
    }, null, { timeout: 3000 });
    await page.waitForTimeout(300);

    const afterDragState = await readMapDebugState();
    const afterDragSample = await readCanvasSample();
    const rotationDiff = calculateRotationDifference(beforeDragState, afterDragState);
    const dragDiff = calculateSampleDifference(beforeDragSample, afterDragSample);
    const totalRenderDelta = (afterDragState.mapRenderCount ?? 0) - (beforeDragState.mapRenderCount ?? 0);
    const duringRenderDelta = (duringDragState.mapRenderCount ?? 0) - (beforeDragState.mapRenderCount ?? 0);

    if (isActualRuntimeV2) {
        assertV2NormalLodState(afterDragState, 'World globe drag 后');
    } else if (isActualRuntimeV3) {
        assertV3NormalLodState(afterDragState, 'World globe drag 后');
    } else {
        assertRequestedMapRuntime(afterDragState, 'World globe drag 后');
        assert(
            afterDragState.renderMode === 'world-globe',
            `World globe render mode changed after drag: ${JSON.stringify(afterDragState)}`,
        );
        assert(
            afterDragState.interactionLod === 'normal',
            `World globe should return to normal LOD after drag: ${JSON.stringify(afterDragState)}`,
        );
        assert(
            afterDragState.rendersFillMesh === false
            && afterDragState.rendersGpuGameplayIcons === true
            && afterDragState.rendersTotalWarEntities === true
            && afterDragState.totalWarEntityCount > 0,
            `World globe should restore lightweight overview layers after drag: ${JSON.stringify(afterDragState)}`,
        );
    }
    const cameraDiff = Math.hypot(
        (afterDragState.cameraPosition?.x || 0) - (beforeDragState.cameraPosition?.x || 0),
        (afterDragState.cameraPosition?.y || 0) - (beforeDragState.cameraPosition?.y || 0),
    );
    assert(
        rotationDiff > 20 || dragDiff > 0.001 || cameraDiff > 0.01,
        `World/default map did not visibly respond to drag: rotationDiff=${rotationDiff.toFixed(2)}, dragDiff=${dragDiff.toFixed(4)}, cameraDiff=${cameraDiff.toFixed(4)}`,
    );
    if (!isActualRuntimeV3) {
        assert(
            duringRenderDelta <= 24,
            `World globe drag caused too many React map renders before pointerup: delta=${duringRenderDelta}, state=${JSON.stringify(duringDragState)}`,
        );
        assert(
            totalRenderDelta <= 40,
            `World globe drag caused too many React map renders overall: delta=${totalRenderDelta}, state=${JSON.stringify(afterDragState)}`,
        );
    }

    const beforeZoomSensitivity = afterDragState.dragSensitivity;
    const zoomButtons = page.locator('.game-map-zoom-controls button');
    await zoomButtons.nth(1).click();
    await zoomButtons.nth(1).click();
    await page.waitForFunction((previousSensitivity) => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        return Number.isFinite(state.dragSensitivity)
            && state.dragSensitivity < previousSensitivity;
    }, beforeZoomSensitivity, { timeout: 5000 });
    const zoomedState = await readMapDebugState();
    assert(
        zoomedState.dragSensitivity < beforeZoomSensitivity,
        `World globe drag sensitivity should decrease as zoom increases: before=${beforeZoomSensitivity}, after=${zoomedState.dragSensitivity}`,
    );

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(
        `World globe drag LOD smoke passed (${getActualMapRuntime(afterDragState)}). ` +
        `renders=${beforeDragState.mapRenderCount}->${afterDragState.mapRenderCount}, ` +
        `duringDelta=${duringRenderDelta}, totalDelta=${totalRenderDelta}, ` +
        `rotationDiff=${rotationDiff.toFixed(2)}, dragDiff=${dragDiff.toFixed(4)}`,
    );
} finally {
    await browser.close();
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}
