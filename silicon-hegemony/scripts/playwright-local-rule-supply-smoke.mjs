process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.LOCAL_RULE_SUPPLY_SCREENSHOT_PATH
    || '.codex/local-rule-supply-smoke.png';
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
                commanderName: index === 0 ? 'Local Commander' : 'Technocratic Planner',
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
            countryName: 'Germany',
            mapCountryName: '',
            mapScope: 'WORLD',
            selectionMode: 'SPECIFIC',
            startScope: 'COUNTRY',
            territoryId: '',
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

const waitForCompletedSupplyMission = async (missionId) => {
    let lastGameState = {};
    const deadline = Date.now() + 15000;

    while (Date.now() < deadline) {
        lastGameState = await readGame();
        const mission = lastGameState.missionDiagnostics?.find((candidate) => candidate.id === missionId);
        if (
            mission?.type === 'SUPPLY_CONVOY'
            && mission.status === 'completed'
            && mission.cargoReport?.ok
            && (mission.cargoReport?.transferredAmount ?? 0) > 0
        ) {
            return { gameState: lastGameState, mission };
        }
        await page.evaluate(() => window.advanceTime?.(3000));
        await page.waitForTimeout(80);
    }

    throw new Error(`本地规则补给车队未完成卸货：${JSON.stringify({
        missionId,
        latestLogisticsEvents: lastGameState.latestLogisticsEvents,
        missionDiagnostics: lastGameState.missionDiagnostics,
        latestEvents: lastGameState.latestEvents,
    }, null, 2)}`);
};

const runSupplyScenario = async ({ expectedResourceType, reason, scenario }) => {
    const requestResult = await page.evaluate((input) => window.requestLocalRuleDecisionForTest?.(input), {
        factionId: 'faction_1',
        reason,
        responseLanguage: 'zh',
        scenario,
    });
    assert(requestResult?.ok, `本地规则 decision 提交失败：${JSON.stringify(requestResult, null, 2)}`);
    assert(requestResult.decision?.commandIntents?.[0]?.type === 'SUPPLY', `本地规则未生成 SUPPLY：${JSON.stringify(requestResult, null, 2)}`);
    assert(
        requestResult.decision?.commandIntents?.[0]?.resourceType === expectedResourceType,
        `本地规则 SUPPLY resourceType 不匹配：${JSON.stringify(requestResult, null, 2)}`,
    );
    assert(requestResult.recordStatus === 'accepted', `AI decision record 未 accepted：${JSON.stringify(requestResult, null, 2)}`);
    const missionId = requestResult.missionIds?.[0];
    assert(missionId, `本地规则补给 decision 未创建 mission：${JSON.stringify(requestResult, null, 2)}`);

    const afterSubmit = await readGame();
    const submittedMission = afterSubmit.missionDiagnostics?.find((mission) => mission.id === missionId);
    assert(submittedMission?.type === 'SUPPLY_CONVOY', `提交后未创建 SUPPLY_CONVOY：${JSON.stringify({
        missionId,
        missionDiagnostics: afterSubmit.missionDiagnostics,
    }, null, 2)}`);
    assert(
        submittedMission.cargoManifest?.resourceType === expectedResourceType,
        `SUPPLY_CONVOY manifest 资源不匹配：${JSON.stringify(submittedMission, null, 2)}`,
    );

    const completion = await waitForCompletedSupplyMission(missionId);
    assert(
        completion.mission.cargoReport?.resourceType === expectedResourceType,
        `SUPPLY_CONVOY cargoReport 资源不匹配：${JSON.stringify(completion.mission, null, 2)}`,
    );
    assert(
        completion.gameState.latestLogisticsEvents?.some((event) => (
            event.category === 'logistics'
            && event.details?.cargoReport?.resourceType === expectedResourceType
            && (event.details?.cargoReport?.transferredAmount ?? 0) > 0
            && event.details?.cargoReport?.targetTerritoryId === completion.mission.targetTerritoryId
            && event.details?.cargoReport?.sourceTerritoryId === completion.mission.sourceTerritoryIds?.[0]
        )),
        `未出现 ${expectedResourceType} logistics cargo world event：${JSON.stringify({
            latestLogisticsEvents: completion.gameState.latestLogisticsEvents,
            latestEvents: completion.gameState.latestEvents,
        }, null, 2)}`,
    );

    return { completion, requestResult };
};

try {
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.goto(effectiveBaseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await clickVisibleButtonContaining('本地游玩');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    // 逐步推进直到出现「配置总览」。
    // 不硬编码步数：向导步数会随"是否有 AI 势力需要配置"变化，
    // 写死 clickNext 次数会在某些配置下越过总览页导致超时（实测 flaky 原因）。
    for (let step = 0; step < 6; step += 1) {
        if (await page.getByText('配置总览').isVisible().catch(() => false)) {
            break;
        }
        if (await page.getByText('保存配置并开始').isVisible().catch(() => false)) {
            break;
        }
        await clickNext();
        // 让向导完成渲染再判断下一步。
        await page.waitForTimeout(400);
    }
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await clickVisibleButtonContaining('保存配置并开始');

    await page.locator('canvas').first().waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => (
        typeof window.render_game_to_text === 'function'
        && typeof window.requestLocalRuleDecisionForTest === 'function'
        && (
            typeof window.render_map_v3_to_text === 'function'
            || typeof window.render_map_to_text === 'function'
            || Boolean(window.__siliconHegemonyMapV3Debug)
        )
    ), null, { timeout: 10000 });

    const initialMap = await readMapV3Debug();
    assert(initialMap.mapRuntime === 'v3', `地图 runtime 不匹配：${JSON.stringify(initialMap)}`);
    assert((initialMap.totalWarEntityCount ?? 0) > 0, `V3 未暴露 Total War 实体层：${JSON.stringify(initialMap)}`);

    const ammunitionResult = await runSupplyScenario({
        expectedResourceType: 'ammunition',
        reason: 'Playwright local rule ammunition supply smoke.',
        scenario: 'supply-shortage',
    });
    const fuelResult = await runSupplyScenario({
        expectedResourceType: 'fuel',
        reason: 'Playwright local rule fuel supply smoke.',
        scenario: 'fuel-shortage',
    });
    const powerResult = await runSupplyScenario({
        expectedResourceType: 'power',
        reason: 'Playwright local rule power supply smoke.',
        scenario: 'power-shortage',
    });
    const logisticsPulse = await waitForSupplyLogisticsVisualPulse();
    await page.screenshot({ path: screenshotPath, fullPage: false });

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器出现 console/page error：\n${consoleProblems.join('\n')}`);
    }

    console.log(JSON.stringify({
        ammunitionCargoReport: ammunitionResult.completion.mission.cargoReport,
        ammunitionDecisionRecordId: ammunitionResult.requestResult.decisionRecordId,
        ammunitionMissionId: ammunitionResult.requestResult.missionIds?.[0],
        fuelCargoReport: fuelResult.completion.mission.cargoReport,
        fuelDecisionRecordId: fuelResult.requestResult.decisionRecordId,
        fuelMissionId: fuelResult.requestResult.missionIds?.[0],
        mapRuntime: initialMap.mapRuntime,
        powerCargoReport: powerResult.completion.mission.cargoReport,
        powerDecisionRecordId: powerResult.requestResult.decisionRecordId,
        powerMissionId: powerResult.requestResult.missionIds?.[0],
        supplyLogisticsPulse: logisticsPulse,
        screenshotPath,
    }, null, 2));
} finally {
    await browser.close();
}

async function waitForSupplyLogisticsVisualPulse() {
    let lastGameState = {};
    let lastMapState = {};
    const deadline = Date.now() + 15000;

    while (Date.now() < deadline) {
        await page.evaluate(() => window.advanceTime?.(30000));
        await page.waitForTimeout(120);
        lastGameState = await readGame();
        lastMapState = await readMapV3Debug();
        const summary = lastMapState.mapV3VisualEntitySummary || {};
        const sample = (lastMapState.mapV3VisualEntitySamples || [])
            .find((candidate) => (
                candidate.visualSource === 'supply_logistics_event'
                && candidate.actionCode === 3
                && candidate.actionKind === 'work'
                && (
                    candidate.logisticsEventType === 'supply_truck_loaded'
                    || candidate.logisticsEventType === 'supply_truck_unloaded'
                )
                && candidate.truckId
            ));

        if (
            (summary.supplyLogisticsPulses ?? 0) > 0
            && (summary.bySource?.supply_logistics_event ?? 0) > 0
            && (summary.byActionKind?.work ?? 0) > 0
            && sample?.isVisualOnly === true
            && sample.positionSource === 'visualDescriptor'
        ) {
            return {
                latestSupplyLogisticsEvents: lastGameState.latestSupplyLogisticsEvents,
                sample,
                summary,
            };
        }
    }

    throw new Error(`补给车装卸 visual pulse 未出现：${JSON.stringify({
        latestSupplyLogisticsEvents: lastGameState.latestSupplyLogisticsEvents,
        map: {
            mapV3VisualEntitySamples: lastMapState.mapV3VisualEntitySamples,
            mapV3VisualEntitySummary: lastMapState.mapV3VisualEntitySummary,
        },
        supplyLogisticsSummary: lastGameState.supplyLogisticsSummary,
    }, null, 2)}`);
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}

function isIgnoredExternalAiConsoleNoise(text) {
    return text.includes('ai.mnnu.eu.org')
        || text.includes('LLM')
        || text.includes('OpenAI')
        || text.includes('API key')
        || text.includes('AI 服务');
}
