process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { appendFile, mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.MAP_V3_MISSILE_INTERCEPT_SCREENSHOT_PATH
    || '.codex/map-v3-missile-intercept-smoke.png';
const tracePath = process.env.MAP_V3_MISSILE_INTERCEPT_TRACE_PATH
    || '.codex/map-v3-missile-intercept-trace.log';
const startedAt = Date.now();
const traceEnabled = process.env.MAP_V3_MISSILE_INTERCEPT_TRACE === '1'
    || process.env.MAP_V3_MISSILE_INTERCEPT_TRACE_FILE === '1';
const trace = async (stage) => {
    if (!traceEnabled) {
        return;
    }
    const line = `[map-v3-missile-intercept] ${Date.now() - startedAt}ms ${stage}\n`;
    if (process.env.MAP_V3_MISSILE_INTERCEPT_TRACE_FILE === '1') {
        await mkdir(dirname(tracePath), { recursive: true });
        await appendFile(tracePath, line);
    } else {
        console.log(line.trimEnd());
    }
};
const watchdog = setTimeout(async () => {
    await trace('watchdog timeout');
    process.exit(124);
}, Number(process.env.MAP_V3_MISSILE_INTERCEPT_TIMEOUT_MS || 60000));
watchdog.unref?.();

const browser = await chromium.launch({ headless: true });
const browserProcess = typeof browser.process === 'function' ? browser.process() : null;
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
        await page.waitForTimeout(200);
    }

    const gameState = await readGame();
    throw new Error(`V3 战略导弹弧线 debug 未就绪：${JSON.stringify({
        mapState: pickMapFields(lastMapState),
        playerOperationFeedback: gameState.playerOperationFeedback,
        missionCounts: gameState.missionCounts,
        strategicStrikeCandidates: gameState.strategicStrikeCandidates,
    }, null, 2)}`);
};

const waitForInterceptedMission = async (missionId) => {
    let lastGameState = {};
    const deadline = Date.now() + 12000;

    while (Date.now() < deadline) {
        lastGameState = await readGame();
        const mission = lastGameState.missionDiagnostics?.find((candidate) => candidate.id === missionId);
        const battleReport = mission?.battleReport || lastGameState.latestBattleReports?.find((report) => report.missionId === missionId);
        const interceptEvent = lastGameState.recentCombatEvents?.find((event) => (
            event.missionId === missionId && event.type === 'missile_intercepted'
        ));
        if (battleReport?.intercepted && interceptEvent?.interceptorEntityIds?.length > 0) {
            return {
                battleReport,
                gameState: lastGameState,
                interceptEvent,
                mission,
            };
        }
        await page.waitForTimeout(160);
    }

    throw new Error(`战略导弹未被防空拦截：${JSON.stringify({
        missionId,
        missionDiagnostics: lastGameState.missionDiagnostics,
        recentCombatEvents: lastGameState.recentCombatEvents,
    }, null, 2)}`);
};

const findStrategicCoverageForEntity = (gameState = {}, entityId, targetTerritoryId) => {
    const candidate = (gameState.strategicStrikeCandidates || []).find((entry) => (
        (!targetTerritoryId || entry.toTerritoryId === targetTerritoryId)
        && entry.interceptorCoverage?.some((coverage) => coverage.entityId === entityId)
    ));
    return {
        candidate,
        coverage: candidate?.interceptorCoverage?.find((coverage) => coverage.entityId === entityId) || null,
    };
};

const advanceSimulationBy = async (deltaMs) => {
    const before = await readGame();
    const targetSimulationTimeMs = (before.simulationTimeMs ?? 0) + deltaMs;
    let lastAdvanceResult = null;
    let lastGameState = before;

    for (let index = 0; index < 8; index += 1) {
        const remaining = targetSimulationTimeMs - (lastGameState.simulationTimeMs ?? 0);
        if (remaining <= 0) {
            return { advanceResult: lastAdvanceResult, gameState: lastGameState };
        }

        lastAdvanceResult = await page.evaluate((ms) => window.advanceTime?.(ms), Math.min(60000, remaining));
        await page.waitForTimeout(80);
        lastGameState = await readGame();
    }

    throw new Error(`测试推进模拟时间失败：${JSON.stringify({
        beforeSimulationTimeMs: before.simulationTimeMs,
        lastAdvanceResult,
        lastSimulationTimeMs: lastGameState.simulationTimeMs,
        targetSimulationTimeMs,
    }, null, 2)}`);
};

const waitForTrackedAttackPulse = async (entityId, expectedType) => {
    let lastMapState = {};
    const deadline = Date.now() + 10000;

    while (Date.now() < deadline) {
        lastMapState = await readMapV3Debug();
        const trackedSample = findTrackedEntitySample(lastMapState, entityId)
            || findMovingEntitySample(lastMapState, entityId);
        if (
            trackedSample?.actionCode === 2
            && trackedSample.actionKind === 'attack'
            && trackedSample.actionSource === 'combat_event'
            && (!expectedType || trackedSample.type === expectedType)
            && (lastMapState.mapV3EntityActionFrameSummary?.actionCounts?.attack ?? 0) > 0
        ) {
            return { mapState: lastMapState, sample: trackedSample };
        }
        await page.waitForTimeout(100);
    }

    throw new Error(`V3 tracked entity 未进入 combat-event attack pulse：${JSON.stringify({
        entityId,
        expectedType,
        mapState: pickMapFields(lastMapState),
    }, null, 2)}`);
};

const waitForResuppliedInterceptorCoverage = async (entityId, targetTerritoryId) => {
    let lastGameState = {};
    const deadline = Date.now() + 12000;

    while (Date.now() < deadline) {
        lastGameState = await readGame();
        const { candidate: resuppliedCandidate, coverage } = findStrategicCoverageForEntity(
            lastGameState,
            entityId,
            targetTerritoryId,
        );
        const resupplyDiagnostic = (lastGameState.interceptorResupplyDiagnostics || [])
            .find((entry) => entry.resuppliedEntityIds?.includes(entityId));

        if (
            resupplyDiagnostic
            && coverage?.interceptorAmmo >= 4
            && coverage.interceptorAmmoSourceSettlementId
            && (coverage.interceptorResuppliedAtMs ?? 0) >= (resupplyDiagnostic.updatedAtMs ?? 0)
        ) {
            return {
                coverage,
                gameState: lastGameState,
                resuppliedCandidate,
                resupplyDiagnostic,
            };
        }

        await advanceSimulationBy(10000);
        await page.waitForTimeout(120);
    }

    throw new Error(`防空拦截弹未在经济 tick 后补给到 ready coverage：${JSON.stringify({
        entityId,
        interceptorResupplyDiagnostics: lastGameState.interceptorResupplyDiagnostics,
        simulationTimeMs: lastGameState.simulationTimeMs,
        strategicStrikeCandidates: lastGameState.strategicStrikeCandidates,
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
    await clickNext();
    await page.getByText('没有需要配置 AI 服务的势力。').waitFor({ timeout: 3000 }).catch(() => {});
    await clickNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await clickVisibleButtonContaining('保存配置并开始');
    await trace('game configured');

    await page.locator('canvas').first().waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => (
        typeof window.render_game_to_text === 'function'
        && (
            typeof window.render_map_v3_to_text === 'function'
            || typeof window.render_map_to_text === 'function'
            || Boolean(window.__siliconHegemonyMapV3Debug)
        )
        && typeof window.submitPlayerOperationsForTest === 'function'
    ), null, { timeout: 10000 });

    const initialMap = await readMapV3Debug();
    assert(initialMap.mapRuntime === 'v3', `地图 runtime 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.renderMode === 'pixel-strategic-plane-v3', `V3 renderMode 不匹配：${JSON.stringify(initialMap)}`);
    assert((initialMap.totalWarEntityCount ?? 0) > 0, `V3 未暴露 Total War 实体层：${JSON.stringify(initialMap)}`);

    const gameBeforeSubmit = await readGame();
    const candidate = (gameBeforeSubmit.strategicStrikeCandidates || [])
        .find((item) => (
            item.interceptorEntityIds?.length > 0
            && item.launcherEntityIds?.length > 0
            && item.interceptorCoverage?.some((coverage) => coverage.sameTerritory === false)
            && item.radarDetection?.radarEntityIds?.length > 0
        ))
        || (gameBeforeSubmit.strategicStrikeCandidates || [])
        .find((item) => item.interceptorEntityIds?.length > 0 && item.launcherEntityIds?.length > 0);
    assert(candidate, `没有可拦截的战略打击候选：${JSON.stringify(gameBeforeSubmit.strategicStrikeCandidates, null, 2)}`);
    assert(
        candidate.interceptorCoverage?.some((coverage) => coverage.sameTerritory === false),
        `战略打击候选没有跨地块防空覆盖，无法验证 coverage-based interception：${JSON.stringify(candidate, null, 2)}`,
    );
    assert(
        candidate.radarDetection?.radarEntityIds?.length > 0
            && candidate.radarDetection?.detectionKinds?.includes('radar_network'),
        `战略打击候选没有 radar network 探测授权，无法验证 radar-gated interception：${JSON.stringify(candidate, null, 2)}`,
    );
    const crossTerritoryCoverage = candidate.interceptorCoverage.find((coverage) => coverage.sameTerritory === false);
    const expectedInterceptorEntityId = crossTerritoryCoverage.entityId;
    const expectedEngagementCoverage = candidate.interceptorCoverage.slice(0, 4);
    const shortageTerritoryIds = [
        ...new Set(expectedEngagementCoverage
            .flatMap((coverage) => [
                coverage.sourceTerritoryId,
                ...(coverage.radarSourceTerritoryIds || []),
            ])
            .filter(Boolean)),
    ];
    const powerShortageInjections = [];
    for (const territoryId of shortageTerritoryIds) {
        const injection = await page.evaluate((input) => (
            window.injectStrategicPowerShortageForTest?.(input)
        ), {
            amount: 12,
            severity: 1,
            territoryId,
        });
        powerShortageInjections.push(injection);
        assert(injection?.ok, `无法注入防守方电力短缺：${JSON.stringify({ territoryId, injection }, null, 2)}`);
    }

    const gameAfterPowerShortage = await readGame();
    const selectedCandidate = (gameAfterPowerShortage.strategicStrikeCandidates || [])
        .find((item) => (
            item.fromTerritoryId === candidate.fromTerritoryId
            && item.toTerritoryId === candidate.toTerritoryId
            && item.interceptorCoverage?.some((coverage) => coverage.entityId === expectedInterceptorEntityId)
        ));
    assert(selectedCandidate, `注入电力短缺后找不到原战略打击候选：${JSON.stringify({
        candidate,
        injected: powerShortageInjections,
        strategicStrikeCandidates: gameAfterPowerShortage.strategicStrikeCandidates,
    }, null, 2)}`);
    assert(
        selectedCandidate.powerReadiness?.applies
            && selectedCandidate.powerReadiness?.modifier < 1
            && selectedCandidate.estimatedInterceptionChance < selectedCandidate.baseInterceptionChance,
        `战略打击候选未反映防守方电力短缺：${JSON.stringify(selectedCandidate, null, 2)}`,
    );
    assert(
        selectedCandidate.radarPowerQuality?.applies
            && selectedCandidate.radarPowerQuality?.modifier < 1,
        `战略打击候选未反映雷达电力短缺导致的预警质量下降：${JSON.stringify(selectedCandidate, null, 2)}`,
    );
    await trace(`candidate ${selectedCandidate.fromTerritoryId} -> ${selectedCandidate.toTerritoryId}`);

    await page.evaluate((action) => window.submitPlayerOperationsForTest?.({
        actions: [action],
        factionId: 'faction_1',
        metadata: {
            reasoningSummary: 'Playwright missile intercept smoke.',
        },
    }), {
        from_territory_id: selectedCandidate.fromTerritoryId,
        interception_policy: 'force_intercept',
        salvo_size: 3,
        to_territory_id: selectedCandidate.toTerritoryId,
        type: 'STRATEGIC_STRIKE',
        weapon_type: selectedCandidate.weaponType || 'cruise_missile',
    });
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_game_to_text?.() || '{}');
        return state.playerOperationFeedback?.accepted > 0
            && (state.playerOperationFeedback?.acceptedMissionIds?.length ?? 0) > 0;
    }, null, { timeout: 10000 });
    const submittedGameState = await readGame();
    const acceptedMissionId = submittedGameState.playerOperationFeedback?.acceptedMissionIds?.[0];
    const missionDiagnostic = submittedGameState.missionDiagnostics?.find((mission) => mission.id === acceptedMissionId);
    const launcherEntityId = missionDiagnostic?.assignedEntityIds?.[0] || selectedCandidate.launcherEntityIds?.[0];
    assert(launcherEntityId, `战略打击 Mission 未暴露发射实体：${JSON.stringify({
        acceptedMissionId,
        missionDiagnostics: submittedGameState.missionDiagnostics,
    })}`);
    await page.evaluate((entityIds) => {
        window.__siliconHegemonyMapV3TrackedEntityIds = entityIds;
    }, [launcherEntityId, expectedInterceptorEntityId]);
    await trace('order submitted');

    await page.waitForTimeout(250);
    const missileArcMap = await waitForMissileArcDebug();
    await advanceSimulationBy(12000);
    await page.waitForTimeout(80);
    const interceptResult = await waitForInterceptedMission(acceptedMissionId);
    assert(
        (interceptResult.battleReport.interceptorAmmoSpent ?? 0) > 0,
        `battleReport 未记录防空弹药消耗：${JSON.stringify(interceptResult.battleReport, null, 2)}`,
    );
    assert(
        interceptResult.battleReport.interceptSaturation?.incomingMissiles === 3,
        `battleReport 未记录 3 枚齐射饱和信息：${JSON.stringify(interceptResult.battleReport, null, 2)}`,
    );
    assert(
        interceptResult.battleReport.radarDetection?.radarEntityIds?.length > 0
            && interceptResult.battleReport.radarDetection?.detectionKinds?.includes('radar_network'),
        `battleReport 未记录 radar network 探测授权：${JSON.stringify(interceptResult.battleReport, null, 2)}`,
    );
    assert(
        interceptResult.battleReport.powerReadiness?.applies
            && interceptResult.battleReport.powerReadiness?.modifier < 1,
        `battleReport 未记录防守方电力短缺影响：${JSON.stringify(interceptResult.battleReport, null, 2)}`,
    );
    assert(
        interceptResult.battleReport.radarPowerQuality?.applies
            && interceptResult.battleReport.radarPowerQuality?.modifier < 1,
        `battleReport 未记录雷达电力短缺导致的预警质量下降：${JSON.stringify(interceptResult.battleReport, null, 2)}`,
    );
    assert(
        (interceptResult.interceptEvent.interceptorAmmoSpent ?? 0) > 0,
        `intercept event 未记录防空弹药消耗：${JSON.stringify(interceptResult.interceptEvent, null, 2)}`,
    );
    assert(
        interceptResult.interceptEvent.radarDetection?.radarEntityIds?.length > 0
            && interceptResult.interceptEvent.radarDetection?.detectionKinds?.includes('radar_network'),
        `intercept event 未记录 radar network 探测授权：${JSON.stringify(interceptResult.interceptEvent, null, 2)}`,
    );
    assert(
        interceptResult.interceptEvent.powerReadiness?.applies
            && interceptResult.interceptEvent.powerReadiness?.modifier < 1,
        `intercept event 未记录防守方电力短缺影响：${JSON.stringify(interceptResult.interceptEvent, null, 2)}`,
    );
    assert(
        interceptResult.interceptEvent.radarPowerQuality?.applies
            && interceptResult.interceptEvent.radarPowerQuality?.modifier < 1,
        `intercept event 未记录雷达电力短缺导致的预警质量下降：${JSON.stringify(interceptResult.interceptEvent, null, 2)}`,
    );
    assert(
        interceptResult.interceptEvent.interceptorEntityIds.includes(expectedInterceptorEntityId),
        `拦截事件未包含跨地块 coverage 防空实体：${JSON.stringify({
            expectedInterceptorEntityId,
            candidate,
            interceptEvent: interceptResult.interceptEvent,
        }, null, 2)}`,
    );
    await page.evaluate((entityIds) => {
        window.__siliconHegemonyMapV3TrackedEntityIds = entityIds;
    }, [launcherEntityId, expectedInterceptorEntityId]);
    const interceptorAttackPulse = await waitForTrackedAttackPulse(expectedInterceptorEntityId, 'air_defense_site');
    assert(
        interceptorAttackPulse.sample.actionEventId === interceptResult.interceptEvent.id
            || interceptorAttackPulse.sample.actionEventId?.startsWith('missile_intercepted:'),
        `V3 防空 attack sample 未关联 missile_intercepted event：${JSON.stringify({
            interceptEvent: interceptResult.interceptEvent,
            sample: interceptorAttackPulse.sample,
        })}`,
    );
    const postInterceptGameState = await readGame();
    const postInterceptCoverage = findStrategicCoverageForEntity(
        postInterceptGameState,
        expectedInterceptorEntityId,
        selectedCandidate.toTerritoryId,
    );
    const earlyResupplyDiagnostic = (postInterceptGameState.interceptorResupplyDiagnostics || [])
        .find((entry) => entry.resuppliedEntityIds?.includes(expectedInterceptorEntityId));
    assert(
        !postInterceptCoverage.coverage
            || earlyResupplyDiagnostic
            || postInterceptCoverage.coverage.interceptorAmmo < 4
            || postInterceptCoverage.coverage.interceptorCooldownUntilMs > postInterceptGameState.simulationTimeMs,
        `刚拦截完且没有补弹诊断的防空实体已经满弹可用：${JSON.stringify({
            coverage: postInterceptCoverage.coverage,
            earlyResupplyDiagnostic,
            simulationTimeMs: postInterceptGameState.simulationTimeMs,
        }, null, 2)}`,
    );
    await advanceSimulationBy(40000);
    await page.waitForTimeout(160);
    const resupplyResult = await waitForResuppliedInterceptorCoverage(
        expectedInterceptorEntityId,
        selectedCandidate.toTerritoryId,
    );

    await page.screenshot({ path: screenshotPath, fullPage: false });
    await trace('screenshot captured');

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Map V3 missile intercept smoke passed:\n${JSON.stringify({
        elapsedMs: Date.now() - startedAt,
        interceptEvent: interceptResult.interceptEvent,
        interceptorAttackSample: interceptorAttackPulse.sample,
        launcherEntityId,
        map: pickMapFields(interceptorAttackPulse.mapState || missileArcMap),
        powerReadiness: selectedCandidate.powerReadiness,
        radarPowerQuality: selectedCandidate.radarPowerQuality,
        resuppliedCoverage: resupplyResult.coverage,
        resupplyDiagnostic: resupplyResult.resupplyDiagnostic,
        selected: selectedCandidate,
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
        rendersTotalWarCombatEffects: state.rendersTotalWarCombatEffects,
        rendersTotalWarMissileArcs: state.rendersTotalWarMissileArcs,
        totalWarCombatEffectStyle: state.totalWarCombatEffectStyle,
        totalWarCombatEffectTypeCounts: state.totalWarCombatEffectTypeCounts,
        totalWarDescriptorVersion: state.totalWarDescriptorVersion,
        totalWarEntityCount: state.totalWarEntityCount,
        totalWarMissileArcCount: state.totalWarMissileArcCount,
        totalWarMissileArcStyle: state.totalWarMissileArcStyle,
        totalWarMissionRouteCount: state.totalWarMissionRouteCount,
        totalWarMissionRouteStyle: state.totalWarMissionRouteStyle,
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
