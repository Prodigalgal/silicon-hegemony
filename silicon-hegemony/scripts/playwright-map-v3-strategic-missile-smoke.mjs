process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { appendFile, mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.MAP_V3_STRATEGIC_MISSILE_SCREENSHOT_PATH
    || '.codex/map-v3-strategic-missile-smoke.png';
const tracePath = process.env.MAP_V3_STRATEGIC_MISSILE_TRACE_PATH
    || '.codex/map-v3-strategic-missile-trace.log';
const startedAt = Date.now();
const traceEnabled = process.env.MAP_V3_STRATEGIC_MISSILE_TRACE === '1'
    || process.env.MAP_V3_STRATEGIC_MISSILE_TRACE_FILE === '1';
const trace = async (stage) => {
    if (!traceEnabled) {
        return;
    }
    const line = `[map-v3-strategic-missile] ${Date.now() - startedAt}ms ${stage}\n`;
    if (process.env.MAP_V3_STRATEGIC_MISSILE_TRACE_FILE === '1') {
        await mkdir(dirname(tracePath), { recursive: true });
        await appendFile(tracePath, line);
    } else {
        console.log(line.trimEnd());
    }
};
const watchdog = setTimeout(async () => {
    await trace('watchdog timeout');
    process.exit(124);
}, Number(process.env.MAP_V3_STRATEGIC_MISSILE_TIMEOUT_MS || 60000));
watchdog.unref?.();

await trace('launching browser');
const browser = await chromium.launch({ headless: true });
const browserProcess = typeof browser.process === 'function' ? browser.process() : null;
await trace('browser launched');
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleProblems = [];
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

page.on('console', (message) => {
    const text = message.text();
    if (
        ['error', 'warning'].includes(message.type())
        && !text.includes('favicon.ico')
        && !text.includes('GPU stall due to ReadPixels')
        && !text.includes('SerializableStateInvariantMiddleware took')
        && !isIgnoredExternalAiConsoleNoise(text)
    ) {
        consoleProblems.push(`[${message.type()}] ${text}`);
    }
});

await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
    window.localStorage.setItem('SILICON_HEGEMONY_CONFIG_V1', JSON.stringify({
        factionsConfig: Object.fromEntries(Array.from({ length: 8 }, (_, index) => {
            const factionId = `faction_${index + 1}`;
            return [factionId, {
                aiExecutionMode: 'local_rules',
                apiKey: '',
                baseUrl: 'https://ai.mnnu.eu.org/v1',
                commanderName: index === 0 ? 'Custom' : 'Technocratic Planner',
                customModelName: 'gemma-4-26b-a4b-it',
                gatewayClientKey: '',
                isHuman: true,
                llmEnabled: false,
                model: 'gemma-4-26b-a4b-it',
                name: `Faction ${index + 1}`,
                providerId: 'openai_compatible',
                serviceType: 'OpenAI-Compatible',
                supplementalStrategy: '',
            }];
        })),
        startLocationConfig: {
            countryName: '',
            mapCountryName: 'Germany',
            mapScope: 'COUNTRY',
            selectionMode: 'SPECIFIC',
            startScope: 'TERRITORY',
            territoryId: 'Niedersachsen, Germany',
        },
    }));
});

const clickVisibleButtonMatching = async (matcher, description) => {
    const deadline = Date.now() + 30000;
    let lastVisibleButtonTexts = [];

    while (Date.now() < deadline) {
        const visibleButtons = page.locator('button, [role="button"]');
        const count = await visibleButtons.count();
        lastVisibleButtonTexts = [];

        for (let index = 0; index < count; index += 1) {
            const button = visibleButtons.nth(index);
            if (!(await button.isVisible().catch(() => false))) {
                continue;
            }
            const buttonText = ((await button.textContent()) || '').trim();
            if (!buttonText) {
                continue;
            }
            lastVisibleButtonTexts.push(buttonText);
            const disabled = await button.isDisabled().catch(() => false);
            if (!disabled && matcher(buttonText)) {
                await button.click();
                return buttonText;
            }
        }

        await page.waitForTimeout(150);
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    throw new Error(`找不到按钮：${description}\n可见按钮：${lastVisibleButtonTexts.join(' | ')}\n当前页面：${bodyText.slice(0, 420)}`);
};

const clickVisibleButtonContaining = async (text) => (
    clickVisibleButtonMatching((buttonText) => buttonText.includes(text), text)
);

const clickNext = async () => clickVisibleButtonMatching(
    (buttonText) => buttonText.includes('下一步') || buttonText.includes('Next'),
    '下一步/Next',
);

const collectVisibleOptions = async () => {
    const options = page.locator('[role="option"], [role="listbox"] li, .MuiMenuItem-root');
    const count = await options.count();
    const visible = [];
    for (let index = 0; index < count; index += 1) {
        const option = options.nth(index);
        if (!(await option.isVisible().catch(() => false))) {
            continue;
        }
        visible.push({
            disabled: (await option.getAttribute('aria-disabled').catch(() => null)) === 'true',
            index,
            text: ((await option.textContent()) || '').trim(),
        });
    }
    return { locator: options, visible };
};

const waitForVisibleOptions = async () => {
    await page.waitForFunction(() => (
        Array.from(document.querySelectorAll('[role="option"], [role="listbox"] li, .MuiMenuItem-root'))
            .some((option) => option.offsetParent !== null && option.textContent?.trim())
    ), null, { timeout: 10000 });
};

const clickOptionMatching = async (matcher, description) => {
    await waitForVisibleOptions();
    const { locator, visible } = await collectVisibleOptions();
    const match = visible.find((option) => !option.disabled && matcher(option.text));
    if (match) {
        await locator.nth(match.index).click();
        return match.text;
    }

    throw new Error(`找不到选项：${description}\n可见选项：${visible.map((option) => option.text).join(' | ')}`);
};

const clickFirstOptionMatching = async (matcher, description) => {
    await waitForVisibleOptions();
    const { locator, visible } = await collectVisibleOptions();
    const match = visible.find((option) => !option.disabled && matcher(option.text));
    if (match) {
        await locator.nth(match.index).click();
        return match.text;
    }

    throw new Error(`找不到可用选项：${description}\n可见选项：${visible.map((option) => option.text).join(' | ')}`);
};

const selectByOptionText = async (combobox, matcher, description) => {
    await combobox.click();
    return clickOptionMatching(matcher, description);
};

const selectFirstOption = async (combobox, matcher, description) => {
    await combobox.click();
    return clickFirstOptionMatching(matcher, description);
};

const readGame = async () => page.evaluate(() => JSON.parse(window.render_game_to_text?.() || '{}'));
const readMapV3Debug = async () => page.evaluate(() => {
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
    if (typeof window.__siliconHegemonyMapV3Debug === 'function') {
        return parseDebug(window.__siliconHegemonyMapV3Debug());
    }
    if (window.__siliconHegemonyMapV3Debug) {
        return parseDebug(window.__siliconHegemonyMapV3Debug);
    }
    if (typeof window.render_map_to_text === 'function') {
        const state = parseDebug(window.render_map_to_text());
        return state?.mapRuntime === 'v3' ? state : {};
    }
    return {};
});

const waitForMissileArcDebug = async () => {
    let lastMapState = {};
    const deadline = Date.now() + 15000;

    while (Date.now() < deadline) {
        lastMapState = await readMapV3Debug();
        if (
            lastMapState?.mapRuntime === 'v3'
            && (lastMapState.totalWarMissileArcCount ?? 0) > 0
            && lastMapState.totalWarMissileArcStyle === 'pixel-plane-arc-buffer'
        ) {
            return lastMapState;
        }
        await page.waitForTimeout(250);
    }

    const gameState = await readGame();
    throw new Error(`V3 战略导弹弧线 debug 未就绪：${JSON.stringify({
        mapState: pickMapFields(lastMapState),
        playerOperationFeedback: gameState.playerOperationFeedback,
        missionCounts: gameState.missionCounts,
        latestEvents: gameState.latestEvents,
    }, null, 2)}`);
};

const waitForTrackedAttackPulse = async (entityId) => {
    let lastMapState = {};
    const deadline = Date.now() + 10000;

    while (Date.now() < deadline) {
        lastMapState = await readMapV3Debug();
        const trackedSample = findTrackedEntitySample(lastMapState, entityId)
            || findMovingEntitySample(lastMapState, entityId);
        if (
            trackedSample?.actionCode === 2
            && trackedSample.actionKind === 'attack'
            && (lastMapState.mapV3EntityActionFrameSummary?.actionCounts?.attack ?? 0) > 0
        ) {
            return { mapState: lastMapState, sample: trackedSample };
        }
        await page.waitForTimeout(120);
    }

    throw new Error(`V3 导弹发射器未进入 attack action pulse：${JSON.stringify({
        entityId,
        mapState: pickMapFields(lastMapState),
    }, null, 2)}`);
};

try {
    await trace('start');
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.goto(effectiveBaseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await clickVisibleButtonContaining('本地游玩');
    await trace('entered local play');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await clickNext();
    await trace('setup step 1 complete');

    await clickNext();
    await page.getByText('没有需要配置 AI 服务的势力。').waitFor({ timeout: 3000 }).catch(() => {});
    await clickNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await clickVisibleButtonContaining('保存配置并开始');
    await trace('game configured');

    await page.locator('canvas').first().waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => (
        typeof window.render_map_v3_to_text === 'function'
        || typeof window.render_map_to_text === 'function'
        || Boolean(window.__siliconHegemonyMapV3Debug)
    ), null, { timeout: 10000 });

    const initialMap = await readMapV3Debug();
    assert(initialMap.mapRuntime === 'v3', `地图 runtime 不匹配：${JSON.stringify(initialMap)}`);
    assert(
        initialMap.renderMode === 'pixel-strategic-plane-v3',
        `V3 renderMode 不匹配：${JSON.stringify(initialMap)}`,
    );
    assert((initialMap.totalWarEntityCount ?? 0) > 0, `V3 未暴露 Total War 实体层：${JSON.stringify(initialMap)}`);
    await trace('map ready');

    await page.getByRole('tab', { name: /指挥|Command/ }).click();
    await page.getByTestId('player-action-panel').waitFor({ timeout: 10000 });
    await trace('command panel open');
    await page.getByTestId('player-action-STRATEGIC_STRIKE').click();
    await trace('strategic strike selected');

    await page.waitForFunction(() => (
        document.querySelectorAll('[data-testid="player-action-panel"] [role="combobox"]').length >= 3
    ), null, { timeout: 10000 });

    const playerPanel = page.getByTestId('player-action-panel');
    const strategicStrikeComboboxes = playerPanel.getByRole('combobox');
    const sourceText = await selectByOptionText(
        strategicStrikeComboboxes.nth(0),
        (text) => text.includes('Niedersachsen, Germany') || text.includes('Niedersachsen'),
        '战略打击发射地 Niedersachsen',
    );
    const targetText = await selectFirstOption(
        strategicStrikeComboboxes.nth(1),
        (text) => Boolean(text && !text.includes('Niedersachsen')),
        '战略打击目标地块',
    );
    const weaponText = await selectByOptionText(
        strategicStrikeComboboxes.nth(2),
        (text) => text.includes('巡航导弹') || text.includes('Cruise Missile') || text.includes('cruise_missile'),
        '巡航导弹/Cruise Missile',
    );
    await trace('strategic strike options selected');

    await clickVisibleButtonMatching(
        (buttonText) => buttonText.includes('添加至计划') || buttonText.includes('Add to Plan'),
        '添加至计划/Add to Plan',
    );
    await page.getByTestId('player-submit-operations').click();
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_game_to_text?.() || '{}');
        return state.playerOperationFeedback?.accepted > 0
            && (state.playerOperationFeedback?.acceptedMissionIds?.length ?? 0) > 0;
    }, null, { timeout: 10000 });
    const submittedGameState = await readGame();
    const acceptedMissionId = submittedGameState.playerOperationFeedback?.acceptedMissionIds?.[0];
    const missionDiagnostic = submittedGameState.missionDiagnostics?.find((mission) => mission.id === acceptedMissionId);
    const launcherEntityId = missionDiagnostic?.assignedEntityIds?.[0] || null;
    assert(launcherEntityId, `战略打击 Mission 未暴露发射实体：${JSON.stringify({
        acceptedMissionId,
        missionDiagnostics: submittedGameState.missionDiagnostics,
    })}`);
    await page.evaluate((entityId) => {
        window.__siliconHegemonyMapV3TrackedEntityIds = [entityId];
    }, launcherEntityId);
    await trace('order submitted');

    await page.waitForTimeout(250);
    const missileArcMap = await waitForMissileArcDebug();
    await page.evaluate(() => window.advanceTime?.(12000));
    await page.waitForTimeout(120);
    const attackPulse = await waitForTrackedAttackPulse(launcherEntityId);
    assert(
        attackPulse.sample.actionSource === 'combat_event' || attackPulse.sample.actionSource === 'mission',
        `V3 导弹 attack pulse 来源不明确：${JSON.stringify(attackPulse.sample)}`,
    );
    assert(
        attackPulse.sample.type === 'mobile_missile_launcher' || attackPulse.sample.type === 'missile_silo',
        `V3 tracked attack sample 不是导弹发射单位：${JSON.stringify(attackPulse.sample)}`,
    );
    await trace('missile arc visible');
    await page.screenshot({ path: screenshotPath, fullPage: false });
    await trace('screenshot captured');

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Map V3 strategic missile smoke passed:\n${JSON.stringify({
        elapsedMs: Date.now() - startedAt,
        selected: {
            sourceText,
            targetText,
            weaponText,
        },
        launcherEntityId,
        launcherAttackSample: attackPulse.sample,
        map: pickMapFields(attackPulse.mapState || missileArcMap),
        playerOperationFeedback: submittedGameState.playerOperationFeedback,
        screenshotPath,
    }, null, 2)}`);
} finally {
    await trace('closing browser');
    await closeBrowserWithTimeout(page, browser, browserProcess, 3000);
    await trace('closed browser');
    clearTimeout(watchdog);
}

function pickMapFields(state = {}) {
    return {
        mapRuntime: state.mapRuntime,
        mapV3EntityActionFrameSummary: state.mapV3EntityActionFrameSummary,
        mapV3MovingEntitySamples: state.mapV3MovingEntitySamples,
        mapV3TrackedEntitySamples: state.mapV3TrackedEntitySamples,
        renderMode: state.renderMode,
        rendersTotalWarMissileArcs: state.rendersTotalWarMissileArcs,
        totalWarMissileArcCount: state.totalWarMissileArcCount,
        totalWarMissileArcStyle: state.totalWarMissileArcStyle,
        totalWarMissionRouteCount: state.totalWarMissionRouteCount,
        totalWarMissionRouteStyle: state.totalWarMissionRouteStyle,
        totalWarMarchTrailCount: state.totalWarMarchTrailCount,
        totalWarMarchTrailStyle: state.totalWarMarchTrailStyle,
        totalWarDescriptorVersion: state.totalWarDescriptorVersion,
        totalWarEntityCount: state.totalWarEntityCount,
    };
}

function findTrackedEntitySample(mapState = {}, entityId) {
    return (mapState.mapV3TrackedEntitySamples || mapState.totalWarTrackedEntitySamples || [])
        .find((sample) => sample.id === entityId) || null;
}

function findMovingEntitySample(mapState = {}, entityId) {
    return (mapState.mapV3MovingEntitySamples || mapState.totalWarMovingEntitySamples || [])
        .find((sample) => sample.id === entityId) || null;
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}

function isIgnoredExternalAiConsoleNoise(text = '') {
    return text.includes('代理请求失败: fetch failed')
        || text.includes('[错误][llmService] 调用 OpenAI-Compatible 时发生错误')
        || text.includes('[错误][AIServiceController] 为势力')
        || text.includes('the server responded with a status of 502 (Bad Gateway)');
}

async function closeBrowserWithTimeout(pageInstance, browserInstance, browserProcessInstance, timeoutMs) {
    let timedOut = false;
    await Promise.race([
        (async () => {
            await pageInstance.close({ runBeforeUnload: false }).catch(() => {});
            await browserInstance.close();
        })(),
        new Promise((resolve) => {
            setTimeout(() => {
                timedOut = true;
                resolve();
            }, timeoutMs);
        }),
    ]);

    if (timedOut) {
        browserProcessInstance?.kill?.('SIGKILL');
    }
}
