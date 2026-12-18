process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { appendFile, mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.MAP_V3_COMBAT_DEATH_SCREENSHOT_PATH
    || '.codex/map-v3-combat-death-smoke.png';
const tracePath = process.env.MAP_V3_COMBAT_DEATH_TRACE_PATH
    || '.codex/map-v3-combat-death-trace.log';
const startedAt = Date.now();
const traceEnabled = process.env.MAP_V3_COMBAT_DEATH_TRACE === '1'
    || process.env.MAP_V3_COMBAT_DEATH_TRACE_FILE === '1';
const trace = async (stage) => {
    if (!traceEnabled) {
        return;
    }
    const line = `[map-v3-combat-death] ${Date.now() - startedAt}ms ${stage}\n`;
    if (process.env.MAP_V3_COMBAT_DEATH_TRACE_FILE === '1') {
        await mkdir(dirname(tracePath), { recursive: true });
        await appendFile(tracePath, line);
    } else {
        console.log(line.trimEnd());
    }
};
const watchdog = setTimeout(async () => {
    await trace('watchdog timeout');
    process.exit(124);
}, Number(process.env.MAP_V3_COMBAT_DEATH_TIMEOUT_MS || 60000));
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

const waitForDestroyedCombatEvent = async (missionId, expectedTargetEntityId) => {
    let lastGameState = {};
    const deadline = Date.now() + 12000;

    while (Date.now() < deadline) {
        lastGameState = await readGame();
        const destroyedEvent = lastGameState.recentCombatEvents?.find((event) => (
            event.missionId === missionId
            && event.type === 'entity_destroyed'
            && (!expectedTargetEntityId || event.targetEntityId === expectedTargetEntityId)
        ));
        const mission = lastGameState.missionDiagnostics?.find((candidate) => candidate.id === missionId);
        const battleReport = mission?.battleReport || lastGameState.latestBattleReports?.find((report) => report.missionId === missionId);
        if (destroyedEvent && battleReport?.strategicStrike && battleReport.intercepted === false) {
            return {
                battleReport,
                destroyedEvent,
                gameState: lastGameState,
                mission,
            };
        }
        await page.waitForTimeout(160);
    }

    throw new Error(`战略打击未产生 entity_destroyed：${JSON.stringify({
        expectedTargetEntityId,
        missionId,
        missionDiagnostics: lastGameState.missionDiagnostics,
        recentCombatEvents: lastGameState.recentCombatEvents,
    }, null, 2)}`);
};

const waitForTombstoneVisualPulse = async (targetEntityId) => {
    let lastMapState = {};
    const deadline = Date.now() + 10000;

    while (Date.now() < deadline) {
        lastMapState = await readMapV3Debug();
        const summary = lastMapState.mapV3VisualEntitySummary || {};
        const composition = lastMapState.mapV3EntityLayerComposition || {};
        const sourceTotal = Object.values(summary.bySource || {}).reduce((sum, value) => sum + value, 0);
        const actionTotal = Object.values(summary.byActionKind || {}).reduce((sum, value) => sum + value, 0);
        const sample = (lastMapState.mapV3VisualEntitySamples || [])
            .find((candidate) => (
                candidate.visualSource === 'tombstone_event'
                && candidate.actionCode === 5
                && candidate.actionKind === 'death'
                && candidate.targetEntityId === targetEntityId
            ));

        if (
            summary.deathPulses > 0
            && (summary.bySource?.tombstone_event ?? 0) > 0
            && (summary.byActionKind?.death ?? 0) > 0
            && composition.visual === summary.rendered
            && composition.drawPointCount === (composition.live ?? 0) + (composition.visual ?? 0)
            && lastMapState.mapV3EntityDrawPointCount === composition.drawPointCount
            && (lastMapState.mapV3EntityPositionSourceCounts?.visualDescriptor ?? 0) === composition.visual
            && sourceTotal === summary.rendered
            && actionTotal === summary.rendered
            && sample?.isVisualOnly === true
            && sample.positionSource === 'visualDescriptor'
            && sample.state === 'dead'
            && Number.isFinite(sample.planeX)
            && Number.isFinite(sample.planeY)
        ) {
            return {
                mapState: lastMapState,
                sample,
                summary,
            };
        }

        await page.waitForTimeout(120);
    }

    throw new Error(`V3 tombstone visual death pulse 未出现：${JSON.stringify({
        targetEntityId,
        mapState: pickMapFields(lastMapState),
    }, null, 2)}`);
};

try {
    await trace('start');
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.goto(effectiveBaseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await clickVisibleButtonContaining('本地游玩');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await clickNext();
    await clickNext();
    await page.getByText('没有需要配置 AI 服务的势力。').waitFor({ timeout: 3000 }).catch(() => {});
    await clickNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await clickVisibleButtonContaining('保存配置并开始');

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
        && typeof window.advanceTime === 'function'
    ), null, { timeout: 10000 });

    const initialMap = await readMapV3Debug();
    assert(initialMap.mapRuntime === 'v3', `地图 runtime 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.renderMode === 'pixel-strategic-plane-v3', `V3 renderMode 不匹配：${JSON.stringify(initialMap)}`);
    assert((initialMap.totalWarEntityCount ?? 0) > 0, `V3 未暴露 Total War 实体层：${JSON.stringify(initialMap)}`);

    const gameBeforeSubmit = await readGame();
    const candidate = selectDestroyableStrategicStrikeCandidate(gameBeforeSubmit.strategicStrikeCandidates || []);
    assert(candidate, `没有可稳定击毁目标的战略打击候选：${JSON.stringify(gameBeforeSubmit.strategicStrikeCandidates, null, 2)}`);
    const targetPreview = selectDestroyableTargetPreview(candidate.targetEntityPreview || []);

    await page.evaluate((action) => window.submitPlayerOperationsForTest?.({
        actions: [action],
        factionId: 'faction_1',
        metadata: {
            reasoningSummary: 'Playwright combat death tombstone smoke.',
        },
    }), {
        from_territory_id: candidate.fromTerritoryId,
        interception_policy: 'force_impact',
        target_entity_id: targetPreview.entityId,
        to_territory_id: candidate.toTerritoryId,
        type: 'STRATEGIC_STRIKE',
        weapon_type: candidate.weaponType || 'cruise_missile',
    });
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_game_to_text?.() || '{}');
        return state.playerOperationFeedback?.accepted > 0
            && (state.playerOperationFeedback?.acceptedMissionIds?.length ?? 0) > 0;
    }, null, { timeout: 10000 });
    const submittedGameState = await readGame();
    const acceptedMissionId = submittedGameState.playerOperationFeedback?.acceptedMissionIds?.[0];
    const missionDiagnostic = submittedGameState.missionDiagnostics?.find((mission) => mission.id === acceptedMissionId);
    const launcherEntityId = missionDiagnostic?.assignedEntityIds?.[0] || candidate.launcherEntityIds?.[0];
    assert(launcherEntityId, `战略打击 Mission 未暴露发射实体：${JSON.stringify({
        acceptedMissionId,
        missionDiagnostics: submittedGameState.missionDiagnostics,
    })}`);
    await page.evaluate((entityIds) => {
        window.__siliconHegemonyMapV3TrackedEntityIds = entityIds;
    }, [launcherEntityId, targetPreview.entityId]);

    await advanceSimulationBy(12000);
    await page.waitForTimeout(80);
    const deathResult = await waitForDestroyedCombatEvent(acceptedMissionId, targetPreview.entityId);
    assert(
        deathResult.battleReport.destroyedEntityIds?.includes(targetPreview.entityId),
        `battleReport 未暴露 destroyed target：${JSON.stringify(deathResult.battleReport, null, 2)}`,
    );
    assert(
        deathResult.battleReport.damageDealt >= targetPreview.hp,
        `battleReport 伤害不足以击毁目标：${JSON.stringify({ battleReport: deathResult.battleReport, targetPreview }, null, 2)}`,
    );

    const tombstonePulse = await waitForTombstoneVisualPulse(targetPreview.entityId);
    await page.screenshot({ path: screenshotPath, fullPage: false });

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Map V3 combat death smoke passed:\n${JSON.stringify({
        destroyedEvent: deathResult.destroyedEvent,
        elapsedMs: Date.now() - startedAt,
        launcherEntityId,
        map: pickMapFields(tombstonePulse.mapState),
        selected: {
            fromTerritoryId: candidate.fromTerritoryId,
            target: targetPreview,
            toTerritoryId: candidate.toTerritoryId,
            weaponType: candidate.weaponType,
        },
        tombstoneSample: tombstonePulse.sample,
        visualSummary: tombstonePulse.summary,
        screenshotPath,
    }, null, 2)}`);
} finally {
    await trace('closing browser');
    await closeBrowserWithTimeout(page, browser, browserProcess, 3000);
    await trace('closed browser');
    clearTimeout(watchdog);
}

function selectDestroyableStrategicStrikeCandidate(candidates = []) {
    return candidates.find((candidate) => (
        candidate.launcherEntityIds?.length > 0
        && selectDestroyableTargetPreview(candidate.targetEntityPreview || [])
    )) || null;
}

function selectDestroyableTargetPreview(preview = []) {
    return preview.find((entry) => entry.estimatedPinnedDestroyed)
        || preview.find((entry) => entry.estimatedDestroyed)
        || null;
}

function pickMapFields(state = {}) {
    return {
        mapRuntime: state.mapRuntime,
        mapV3EntityDrawPointCount: state.mapV3EntityDrawPointCount,
        mapV3EntityLayerComposition: state.mapV3EntityLayerComposition,
        mapV3EntityPositionSourceCounts: state.mapV3EntityPositionSourceCounts,
        mapV3VisualEntitySamples: state.mapV3VisualEntitySamples,
        mapV3VisualEntityStyle: state.mapV3VisualEntityStyle,
        mapV3VisualEntitySummary: state.mapV3VisualEntitySummary,
        renderMode: state.renderMode,
        rendersTotalWarCombatEffects: state.rendersTotalWarCombatEffects,
        totalWarCombatEffectStyle: state.totalWarCombatEffectStyle,
        totalWarCombatEffectTypeCounts: state.totalWarCombatEffectTypeCounts,
        totalWarDescriptorVersion: state.totalWarDescriptorVersion,
        totalWarEntityCount: state.totalWarEntityCount,
    };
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
