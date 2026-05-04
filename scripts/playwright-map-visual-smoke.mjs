process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const setupLoadTimeoutMs = 30000;

const assert = (condition, message) => {
    if (!condition) {
        throw new Error(message);
    }
};

const clickStepNext = async () => {
    await page.locator('button:visible').filter({ hasText: '下一步' }).last().click();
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

const readZoomPercent = async () => {
    const text = await page.getByTestId('map-zoom-level').textContent();
    const value = Number.parseInt(text || '', 10);
    assert(Number.isFinite(value), `Zoom level is not readable: ${text}`);
    return value;
};

const clickZoomInUntil = async (targetPercent, maxClicks = 6) => {
    let currentPercent = await readZoomPercent();
    for (let index = 0; index < maxClicks && currentPercent < targetPercent; index += 1) {
        await page.getByLabel('放大地图').click();
        await page.waitForTimeout(120);
        currentPercent = await readZoomPercent();
    }

    return currentPercent;
};

const readMapDebugState = async () => page.evaluate(() => JSON.parse(window.render_map_to_text?.() || '{}'));

const assertScreenIconAnchorAlignment = (state, phase) => {
    assert(
        state.screenIconAnchorSampleCount > 0,
        `${phase}: no screen icon anchor projection samples: ${JSON.stringify(state)}`,
    );
    assert(
        state.screenIconMaxAnchorDelta <= 1.5,
        `${phase}: screen-space icons drifted from territory anchors: maxDelta=${state.screenIconMaxAnchorDelta}, state=${JSON.stringify(state)}`,
    );
};

const calculateRotationDifference = (before, after) => {
    const beforeRotation = Array.isArray(before?.rotation) ? before.rotation : [];
    const afterRotation = Array.isArray(after?.rotation) ? after.rotation : [];
    const sampleSize = Math.min(beforeRotation.length, afterRotation.length);
    let totalDifference = 0;

    for (let index = 0; index < sampleSize; index += 1) {
        totalDifference += Math.abs((afterRotation[index] || 0) - (beforeRotation[index] || 0));
    }

    return totalDifference;
};

const calculatePanDifference = (before, after) => {
    const beforePan = before?.countryPanOffset || {};
    const afterPan = after?.countryPanOffset || {};
    return Math.hypot(
        (afterPan.x || 0) - (beforePan.x || 0),
        (afterPan.y || 0) - (beforePan.y || 0),
    );
};

const findSelectionByClickingMap = async (canvasBox) => {
    const candidates = [
        [0.5, 0.5],
        [0.46, 0.5],
        [0.54, 0.5],
        [0.5, 0.44],
        [0.5, 0.56],
        [0.42, 0.46],
        [0.58, 0.54],
        [0.38, 0.52],
        [0.62, 0.48],
    ];

    for (const [xRatio, yRatio] of candidates) {
        await page.mouse.click(canvasBox.x + canvasBox.width * xRatio, canvasBox.y + canvasBox.height * yRatio);
        await page.waitForTimeout(120);
        const state = await readMapDebugState();
        if (state.selectedTerritoryId) {
            return { state, xRatio, yRatio };
        }
    }

    throw new Error('无法通过点击地图选中任意行政区块');
};

const findBriefTerritoryHoverPanel = async (canvasBox) => {
    const candidates = [
        [0.5, 0.5],
        [0.46, 0.5],
        [0.54, 0.5],
        [0.5, 0.44],
        [0.5, 0.56],
        [0.42, 0.46],
        [0.58, 0.54],
        [0.38, 0.52],
        [0.62, 0.48],
        [0.34, 0.5],
        [0.66, 0.5],
    ];

    for (const [xRatio, yRatio] of candidates) {
        await page.mouse.move(canvasBox.x + canvasBox.width * xRatio, canvasBox.y + canvasBox.height * yRatio);
        await page.waitForTimeout(220);
        const hoverCard = page.getByTestId('territory-hover-card');
        if (await hoverCard.count() === 0 || !(await hoverCard.first().isVisible())) {
            continue;
        }

        const hoverText = await hoverCard.first().textContent();
        if (
            hoverText?.includes('所有者')
            && hoverText.includes('驻军')
            && !hoverText.includes('地堡/防御工事')
            && !hoverText.includes('军工厂')
            && !hoverText.includes('服务器节点')
        ) {
            return hoverText;
        }
    }

    throw new Error('区块 hover 简要卡片未按新需求收敛信息密度');
};

const readTerritoryDetailsDrawer = async () => {
    const detailsDrawer = page.getByTestId('territory-details-drawer');
    await detailsDrawer.waitFor({ timeout: 5000 });
    const detailsText = await detailsDrawer.first().textContent();
    if (
        !detailsText?.includes('地堡/防御工事')
        || !detailsText.includes('军工厂')
        || !detailsText.includes('民用工厂')
        || !detailsText.includes('补给仓')
        || !detailsText.includes('服务器节点')
    ) {
        throw new Error(`地块详情抽屉未显示完整战术情报字段: ${detailsText}`);
    }

    return detailsText;
};

const clearSelectionByClickingBlankMapArea = async (canvasBox, selectedPoint) => {
    const candidates = [
        [0.04, 0.04],
        [0.96, 0.04],
        [0.04, 0.96],
        [0.96, 0.96],
        [0.08, 0.5],
        [0.92, 0.5],
        [0.5, 0.08],
        [0.5, 0.92],
    ].filter(([xRatio, yRatio]) => (
        Math.abs(xRatio - selectedPoint.xRatio) > 0.08 || Math.abs(yRatio - selectedPoint.yRatio) > 0.08
    ));

    for (const [xRatio, yRatio] of candidates) {
        await page.mouse.click(canvasBox.x + canvasBox.width * xRatio, canvasBox.y + canvasBox.height * yRatio);
        await page.waitForTimeout(120);
        const state = await readMapDebugState();
        if (state.selectedTerritoryId === null || state.selectedTerritoryId === undefined) {
            return state;
        }
    }

    const state = await readMapDebugState();
    throw new Error(`点击空白区域后仍未清空选中态：${JSON.stringify(state)}`);
};

page.on('pageerror', (error) => {
    console.error('[pageerror]', error.message);
});

page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('favicon.ico')) {
        console.error('[console:error]', message.text());
    }
});

try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    const localPlayButton = page.locator('button:visible').filter({ hasText: '本地游玩' }).first();
    if (await localPlayButton.count() > 0) {
        await localPlayButton.click();
    }

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: setupLoadTimeoutMs });
    await page.waitForFunction(() => {
        const select = document.querySelector('[data-testid="setup-map-scope-select"]');
        return select
            && select.getAttribute('aria-disabled') !== 'true'
            && !select.classList.contains('Mui-disabled');
    }, null, { timeout: setupLoadTimeoutMs });
    await page.getByTestId('setup-map-scope-select').click();
    await page.getByRole('option', { name: '国家聚焦地图' }).click();
    await page.getByTestId('setup-map-country-select').waitFor({ timeout: 5000 });
    await clickStepNext();

    const factionControlCheckboxes = page.locator('input[type="checkbox"]');
    if (await factionControlCheckboxes.count() >= 2) {
        const secondFactionCheckbox = factionControlCheckboxes.nth(1);
        if (!(await secondFactionCheckbox.isChecked())) {
            await secondFactionCheckbox.check();
        }
    }

    await clickStepNext();
    await page.getByText('没有需要配置 AI 服务的势力。').waitFor({ timeout: 10000 });
    await clickStepNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await page.locator('button:visible').filter({ hasText: '保存配置并开始' }).click();

    const canvas = page.locator('canvas').first();
    await canvas.waitFor({ timeout: 15000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 15000 });

    const canvasCount = await page.locator('canvas').count();
    assert(canvasCount === 1, `Expected 1 canvas, got ${canvasCount}`);

    const textState = await page.evaluate(() => JSON.parse(window.render_game_to_text?.() || '{}'));
    assert(textState.startView?.scope === 'COUNTRY', `Country map start view did not apply: ${JSON.stringify(textState.startView)}`);
    assert(
        textState.territoryCount === textState.playableTerritoryCount && textState.territoryCount >= 4561,
        `Country map display must not constrain game territories: territoryCount=${textState.territoryCount}, playable=${textState.playableTerritoryCount}`,
    );
    assert(
        textState.mapDisplayTerritoryCount > 0 && textState.mapDisplayTerritoryCount < textState.territoryCount,
        `Country map display scope did not constrain render scope: display=${textState.mapDisplayTerritoryCount}, territoryCount=${textState.territoryCount}`,
    );
    assert(
        textState.winner === null,
        `Country map start should not immediately finish the game: winner=${textState.winner}`,
    );

    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_map_to_text?.() || '{}');
        return state.usesScreenSpaceIcons === true && state.renderedScreenIconCount > 0;
    }, null, { timeout: 5000 });
    const initialMapDebugState = await readMapDebugState();
    assert(
        initialMapDebugState.renderMode === 'country-focus',
        `Country focus should use local theater render mode: ${JSON.stringify(initialMapDebugState)}`,
    );
    assert(
        initialMapDebugState.rendersGlobeBody === false,
        `Country focus should not render the full globe body: ${JSON.stringify(initialMapDebugState)}`,
    );
    assert(
        initialMapDebugState.rendersActionPulse === false,
        `Country focus should not render red map pulse markers: ${JSON.stringify(initialMapDebugState)}`,
    );
    assert(
        initialMapDebugState.rendersGpuGameplayIcons === false,
        `Country focus should not render 3D gameplay point sprites: ${JSON.stringify(initialMapDebugState)}`,
    );
    assert(
        initialMapDebugState.usesScreenSpaceIcons === true,
        `Country focus should use screen-space icon overlay: ${JSON.stringify(initialMapDebugState)}`,
    );
    assert(
        initialMapDebugState.renderedScreenIconCount > 0,
        `Country focus should project gameplay icons into the DOM overlay: ${JSON.stringify(initialMapDebugState)}`,
    );
    assertScreenIconAnchorAlignment(initialMapDebugState, 'initial country focus');
    assert(
        initialMapDebugState.allowedTerritoryCount === textState.mapDisplayTerritoryCount,
        `Country focus allowed territory count should match display scope: ${JSON.stringify(initialMapDebugState)}`,
    );

    const initialCanvasBox = await canvas.boundingBox();
    assert(initialCanvasBox, 'GPU canvas bounding box is unavailable');
    const hoverPanelText = await findBriefTerritoryHoverPanel(initialCanvasBox);
    assert(
        hoverPanelText.includes('驻军') && !hoverPanelText.includes('经济与社会') && !hoverPanelText.includes('赛博与内政'),
        `Brief territory hover panel should avoid full grouped intel sections: ${hoverPanelText}`,
    );
    const selectedMapPoint = await findSelectionByClickingMap(initialCanvasBox);
    assert(
        selectedMapPoint.state.selectedTerritoryId,
        `Clicking a territory should set selectedTerritoryId: ${JSON.stringify(selectedMapPoint.state)}`,
    );
    const detailsText = await readTerritoryDetailsDrawer();
    assert(
        detailsText.includes('经济与社会') && detailsText.includes('赛博与内政'),
        `Clicked territory details drawer should contain full grouped intel: ${detailsText}`,
    );
    const clearedSelectionState = await clearSelectionByClickingBlankMapArea(initialCanvasBox, selectedMapPoint);
    assert(
        clearedSelectionState.selectedTerritoryId === null || clearedSelectionState.selectedTerritoryId === undefined,
        `Clicking blank map area should clear selectedTerritoryId: ${JSON.stringify(clearedSelectionState)}`,
    );
    const drawerCountAfterClear = await page.getByTestId('territory-details-drawer').count();
    assert(drawerCountAfterClear === 0, 'Clicking blank map area should close the territory details drawer');

    await page.getByTestId('map-zoom-level').waitFor({ timeout: 5000 });
    const initialZoomPercent = await readZoomPercent();

    const zoomedByButtonPercent = await clickZoomInUntil(148);
    assert(
        zoomedByButtonPercent > initialZoomPercent,
        `Zoom-in button did not increase zoom: ${initialZoomPercent} -> ${zoomedByButtonPercent}`,
    );
    assert(
        zoomedByButtonPercent >= 148,
        `Deep zoom should reach the new 150% close-view band: ${zoomedByButtonPercent}`,
    );

    await page.getByLabel('重置地图缩放').click();
    await page.waitForTimeout(150);
    const resetZoomPercent = await readZoomPercent();
    assert(
        resetZoomPercent === initialZoomPercent,
        `Zoom reset did not restore default zoom: ${resetZoomPercent} !== ${initialZoomPercent}`,
    );

    await page.getByRole('application', { name: 'GPU 球体地图' }).focus();
    for (let index = 0; index < 6; index += 1) {
        await page.keyboard.press('Equal');
    }
    await page.waitForTimeout(150);
    const zoomedByKeyboardPercent = await readZoomPercent();
    assert(
        zoomedByKeyboardPercent > initialZoomPercent,
        `Keyboard zoom did not increase zoom: ${initialZoomPercent} -> ${zoomedByKeyboardPercent}`,
    );
    assert(
        zoomedByKeyboardPercent >= 148,
        `Keyboard zoom should reach the new 150% close-view band: ${zoomedByKeyboardPercent}`,
    );

    await page.getByLabel('重置地图缩放').click();
    await page.waitForTimeout(150);

    const box = await canvas.boundingBox();
    assert(box, 'GPU canvas bounding box is unavailable');

    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.wheel(0, -2600);
    await page.waitForTimeout(150);
    const zoomedByWheelPercent = await readZoomPercent();
    assert(
        zoomedByWheelPercent > initialZoomPercent,
        `Wheel zoom did not increase zoom: ${initialZoomPercent} -> ${zoomedByWheelPercent}`,
    );
    assert(
        zoomedByWheelPercent >= 148,
        `Wheel zoom should reach the new 150% close-view band: ${zoomedByWheelPercent}`,
    );

    await page.getByLabel('重置地图缩放').click();
    await page.waitForTimeout(150);

    const beforeDrag = await readCanvasSample();
    const beforeDragMapState = await readMapDebugState();
    assert(beforeDrag.canvasWidth > 0 && beforeDrag.canvasHeight > 0, 'GPU canvas has invalid dimensions');
    assert(beforeDrag.brightRatio > 0.015, `GPU canvas looks blank: brightRatio=${beforeDrag.brightRatio.toFixed(4)}`);
    assert(beforeDrag.chromaRatio > 0.005, `GPU canvas has too little color detail: chromaRatio=${beforeDrag.chromaRatio.toFixed(4)}`);

    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.78, box.y + box.height * 0.34, { steps: 18 });
    await page.mouse.up();
    await page.waitForTimeout(500);

    const afterDrag = await readCanvasSample();
    const afterDragMapState = await readMapDebugState();
    const dragDiff = calculateSampleDifference(beforeDrag, afterDrag);
    const rotationDiff = calculateRotationDifference(beforeDragMapState, afterDragMapState);
    const panDiff = calculatePanDifference(beforeDragMapState, afterDragMapState);
    assert(
        dragDiff > 0.001 || rotationDiff > 10 || panDiff > 10,
        `GPU map did not respond to drag: dragDiff=${dragDiff.toFixed(4)}, rotationDiff=${rotationDiff.toFixed(2)}, panDiff=${panDiff.toFixed(2)}`,
    );
    assert(
        afterDragMapState.usesScreenSpaceIcons === true && afterDragMapState.renderedScreenIconCount > 0,
        `Country focus screen-space icons disappeared after drag: ${JSON.stringify(afterDragMapState)}`,
    );
    assertScreenIconAnchorAlignment(afterDragMapState, 'after country pan drag');

    console.log(
        `Map visual smoke passed. Canvas=${beforeDrag.canvasWidth}x${beforeDrag.canvasHeight}, ` +
        `zoom=${initialZoomPercent}->${zoomedByButtonPercent}/${zoomedByKeyboardPercent}/${zoomedByWheelPercent}, ` +
        `brightRatio=${beforeDrag.brightRatio.toFixed(4)}, ` +
        `chromaRatio=${beforeDrag.chromaRatio.toFixed(4)}, ` +
        `dragDiff=${dragDiff.toFixed(4)}, ` +
        `rotationDiff=${rotationDiff.toFixed(2)}, ` +
        `iconAnchorDelta=${afterDragMapState.screenIconMaxAnchorDelta}`,
    );
} finally {
    await browser.close();
}
