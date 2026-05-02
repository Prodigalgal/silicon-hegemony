process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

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
    await page.getByRole('button', { name: '本地游玩' }).click();

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 15000 });
    await clickStepNext();

    const factionControlCheckboxes = page.locator('input[type="checkbox"]');
    if (await factionControlCheckboxes.count() >= 2) {
        const secondFactionCheckbox = factionControlCheckboxes.nth(1);
        if (!(await secondFactionCheckbox.isChecked())) {
            await secondFactionCheckbox.check();
        }
    }

    await clickStepNext();
    await page.getByText('没有需要配置AI服务的势力。').waitFor({ timeout: 10000 });
    await clickStepNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await page.locator('button:visible').filter({ hasText: '保存配置并开始' }).click();

    const canvas = page.locator('canvas').first();
    await canvas.waitFor({ timeout: 15000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 15000 });

    const canvasCount = await page.locator('canvas').count();
    assert(canvasCount === 1, `Expected 1 canvas, got ${canvasCount}`);

    await page.getByTestId('map-zoom-level').waitFor({ timeout: 5000 });
    const initialZoomPercent = await readZoomPercent();

    await page.getByLabel('放大地图').click();
    await page.waitForTimeout(150);
    const zoomedByButtonPercent = await readZoomPercent();
    assert(
        zoomedByButtonPercent > initialZoomPercent,
        `Zoom-in button did not increase zoom: ${initialZoomPercent} -> ${zoomedByButtonPercent}`,
    );

    await page.getByLabel('重置地图缩放').click();
    await page.waitForTimeout(150);
    const resetZoomPercent = await readZoomPercent();
    assert(
        resetZoomPercent === initialZoomPercent,
        `Zoom reset did not restore default zoom: ${resetZoomPercent} !== ${initialZoomPercent}`,
    );

    await page.getByRole('application', { name: 'GPU 球体地图' }).focus();
    await page.keyboard.press('Equal');
    await page.waitForTimeout(150);
    const zoomedByKeyboardPercent = await readZoomPercent();
    assert(
        zoomedByKeyboardPercent > initialZoomPercent,
        `Keyboard zoom did not increase zoom: ${initialZoomPercent} -> ${zoomedByKeyboardPercent}`,
    );

    await page.getByLabel('重置地图缩放').click();
    await page.waitForTimeout(150);

    const box = await canvas.boundingBox();
    assert(box, 'GPU canvas bounding box is unavailable');

    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.wheel(0, -420);
    await page.waitForTimeout(150);
    const zoomedByWheelPercent = await readZoomPercent();
    assert(
        zoomedByWheelPercent > initialZoomPercent,
        `Wheel zoom did not increase zoom: ${initialZoomPercent} -> ${zoomedByWheelPercent}`,
    );

    await page.getByLabel('重置地图缩放').click();
    await page.waitForTimeout(150);

    const beforeDrag = await readCanvasSample();
    assert(beforeDrag.canvasWidth > 0 && beforeDrag.canvasHeight > 0, 'GPU canvas has invalid dimensions');
    assert(beforeDrag.brightRatio > 0.015, `GPU canvas looks blank: brightRatio=${beforeDrag.brightRatio.toFixed(4)}`);
    assert(beforeDrag.chromaRatio > 0.005, `GPU canvas has too little color detail: chromaRatio=${beforeDrag.chromaRatio.toFixed(4)}`);

    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.66, box.y + box.height * 0.45, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(350);

    const afterDrag = await readCanvasSample();
    const dragDiff = calculateSampleDifference(beforeDrag, afterDrag);
    assert(dragDiff > 0.001, `GPU globe did not visibly respond to drag: dragDiff=${dragDiff.toFixed(4)}`);

    console.log(
        `Map visual smoke passed. Canvas=${beforeDrag.canvasWidth}x${beforeDrag.canvasHeight}, ` +
        `zoom=${initialZoomPercent}->${zoomedByButtonPercent}/${zoomedByKeyboardPercent}/${zoomedByWheelPercent}, ` +
        `brightRatio=${beforeDrag.brightRatio.toFixed(4)}, ` +
        `chromaRatio=${beforeDrag.chromaRatio.toFixed(4)}, ` +
        `dragDiff=${dragDiff.toFixed(4)}`,
    );
} finally {
    await browser.close();
}
