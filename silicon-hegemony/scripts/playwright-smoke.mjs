process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174';
const debug = process.env.PW_DEBUG === '1';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const setupLoadTimeoutMs = 30000;

page.on('pageerror', (error) => {
    console.error('[pageerror]', error.message);
});

page.on('console', (message) => {
    if (message.type() === 'error') {
        console.error('[console:error]', message.text());
    }
});

const clickStepNext = async () => {
    await page.locator('button:visible').filter({ hasText: '下一步' }).last().click();
};

const logStepState = async (label) => {
    if (!debug) {
        return;
    }

    const visibleButtons = await page.locator('button:visible').evaluateAll((elements) =>
        elements.map((element) => element.textContent?.trim()).filter(Boolean),
    );
    const headings = await page.locator('h1, h2, h3, h4, h5, h6').evaluateAll((elements) =>
        elements.map((element) => element.textContent?.trim()).filter(Boolean),
    );
    console.log(`[${label}] headings=`, headings);
    console.log(`[${label}] buttons=`, visibleButtons);
};

try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    const localPlayButton = page.locator('button:visible').filter({ hasText: '本地游玩' }).first();
    if (await localPlayButton.count() > 0) {
        await localPlayButton.click();
    }

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: setupLoadTimeoutMs });
    await logStepState('setup');
    await clickStepNext();
    await logStepState('after-step-0');

    const factionControlCheckboxes = page.locator('input[type="checkbox"]');
    if (await factionControlCheckboxes.count() >= 2) {
        const secondFactionCheckbox = factionControlCheckboxes.nth(1);
        if (!(await secondFactionCheckbox.isChecked())) {
            await secondFactionCheckbox.check();
        }
    }

    await clickStepNext();
    await page.getByText('没有需要配置 AI 服务的势力。').waitFor({ timeout: 10000 });
    await logStepState('after-step-1');
    await clickStepNext();
    await logStepState('after-step-2');
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await page.locator('button:visible').filter({ hasText: '保存配置并开始' }).click();

    await page.locator('canvas').first().waitFor({ timeout: 15000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 15000 });

    const bodyTextAfterStart = await page.locator('body').innerText();
    if (bodyTextAfterStart.includes('结束回合') || bodyTextAfterStart.includes('End Turn')) {
        throw new Error('Realtime UI should not expose turn-based End Turn controls');
    }
    if (bodyTextAfterStart.includes('16x') || bodyTextAfterStart.includes('0.5x') || bodyTextAfterStart.includes('1x · Ops')) {
        throw new Error('Simulation speed controls should not be visible in spectator UI');
    }
    if (bodyTextAfterStart.includes('百科') || bodyTextAfterStart.includes('Codex') || bodyTextAfterStart.includes('Encyclopedia')) {
        throw new Error('Encyclopedia/Codex UI should not be visible in spectator UI');
    }

    const canvasCount = await page.locator('canvas').count();
    if (canvasCount !== 1) {
        throw new Error(`Expected 1 canvas, got ${canvasCount}`);
    }

    await page.evaluate(() => {
        window.__mapInitializingSeenAfterLanguageSwitch = false;
        window.__stopMapInitializingObserver?.();

        const inspectLoadingText = () => {
            if (document.body.innerText.includes('INITIALIZING GLOBE MAP')) {
                window.__mapInitializingSeenAfterLanguageSwitch = true;
            }
        };
        const observer = new MutationObserver(inspectLoadingText);

        observer.observe(document.body, {
            childList: true,
            characterData: true,
            subtree: true,
        });
        window.__stopMapInitializingObserver = () => observer.disconnect();
    });

    await page.getByRole('button', { name: 'English' }).last().click();
    await page.waitForTimeout(700);

    const sawMapInitializingAfterLanguageSwitch = await page.evaluate(() => {
        window.__stopMapInitializingObserver?.();
        return window.__mapInitializingSeenAfterLanguageSwitch === true;
    });
    if (sawMapInitializingAfterLanguageSwitch) {
        throw new Error('Language switch remounted the map and showed INITIALIZING GLOBE MAP');
    }
    const bodyTextAfterLanguageSwitch = await page.locator('body').innerText();
    if (bodyTextAfterLanguageSwitch.includes('百科') || bodyTextAfterLanguageSwitch.includes('Codex') || bodyTextAfterLanguageSwitch.includes('Encyclopedia')) {
        throw new Error('Encyclopedia/Codex UI should not be visible after language switch');
    }

    const canvasCountAfterLanguageSwitch = await page.locator('canvas').count();
    if (canvasCountAfterLanguageSwitch !== 1) {
        throw new Error(`Language switch should keep 1 canvas, got ${canvasCountAfterLanguageSwitch}`);
    }

    const mapRenderBeforeIdleTick = await page.evaluate(() => {
        if (typeof window.render_map_to_text !== 'function') {
            return null;
        }

        return JSON.parse(window.render_map_to_text());
    });
    await page.waitForTimeout(2200);
    const mapRenderAfterIdleTick = await page.evaluate(() => {
        if (typeof window.render_map_to_text !== 'function') {
            return null;
        }

        return JSON.parse(window.render_map_to_text());
    });
    if (!mapRenderBeforeIdleTick || !mapRenderAfterIdleTick) {
        throw new Error('Map render diagnostics are unavailable');
    }
    const idleRenderDelta = (
        mapRenderAfterIdleTick.mapRenderCount ?? 0
    ) - (
        mapRenderBeforeIdleTick.mapRenderCount ?? 0
    );
    if (idleRenderDelta > 1) {
        throw new Error(`Realtime idle ticks should not re-render the GPU map, delta=${idleRenderDelta}`);
    }

    await page.getByRole('tab', { name: 'Command' }).click();
    await page.getByTestId('player-action-panel').waitFor({ timeout: 10000 });
    await page.getByTestId('player-action-BUILD_CIVILIAN_FACTORY').click();
    const playerPanel = page.getByTestId('player-action-panel');
    await playerPanel.getByRole('combobox').first().click();
    await page.getByRole('option').first().click();
    await playerPanel.getByRole('button', { name: 'Add to Plan' }).click();
    const beforePlayerSubmit = await page.evaluate(() => JSON.parse(window.render_game_to_text()));
    const beforeActiveOperationCount = beforePlayerSubmit.operationCounts.running + beforePlayerSubmit.operationCounts.queued;
    const beforeActiveMissionCount = beforePlayerSubmit.missionCounts?.active ?? 0;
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
    const afterPlayerSubmit = await page.evaluate(() => JSON.parse(window.render_game_to_text()));
    if ((afterPlayerSubmit.playerOperationFeedback?.accepted ?? 0) < 1) {
        throw new Error('Player realtime operation submission was not accepted');
    }

    console.log(`Playwright smoke passed. Canvas count: ${canvasCount}`);
} finally {
    await browser.close();
}
