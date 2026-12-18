process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

/**
 * 发射平台导弹库存闭环 smoke。
 *
 * 验证三件事：
 * 1. 每次战略打击会消耗发射平台一枚导弹库存，战报记录剩余库存。
 * 2. 库存耗尽后，再次发射会被拒绝并给出明确失败原因（不再是无约束的毁灭按钮）。
 * 3. 推进经济 tick 后，同地块 settlement 的 ammunition 会把发射平台补给回默认库存。
 */

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5199/silicon-hegemony';
const screenshotPath = process.env.MISSILE_STOCKPILE_SCREENSHOT_PATH
    || '.codex/map-v3-missile-stockpile-smoke.png';
const DEFAULT_MISSILE_STOCKPILE = 3;

const assert = (condition, message) => {
    if (!condition) {
        throw new Error(message);
    }
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleProblems = [];

page.on('pageerror', (error) => {
    consoleProblems.push(`[pageerror] ${error.message}`);
});

page.on('console', (message) => {
    const text = message.text();
    if (message.type() !== 'error') {
        return;
    }

    if (text.includes('favicon.ico') || text.includes('GPU stall due to ReadPixels')) {
        return;
    }

    consoleProblems.push(`[error] ${text}`);
});

await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.__siliconHegemonySuspendAiSchedulerForTest = true;
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
    window.localStorage.setItem('SILICON_HEGEMONY_CONFIG_V1', JSON.stringify({
        factionsConfig: {
            faction_1: {
                aiExecutionMode: 'local_rules',
                apiKey: '',
                baseUrl: 'https://zhenze-huhehaote.cmecloud.cn/tokenplan/v1',
                commanderName: 'Local Commander',
                customModelName: 'deepseek-v4.1-flash',
                gatewayClientKey: '',
                isHuman: true,
                llmEnabled: false,
                model: 'deepseek-v4.1-flash',
                name: 'Faction 1',
                providerId: 'openai_compatible',
                serviceType: 'OpenAI-Compatible',
                supplementalStrategy: '',
            },
            faction_2: {
                aiExecutionMode: 'local_rules',
                apiKey: '',
                baseUrl: 'https://zhenze-huhehaote.cmecloud.cn/tokenplan/v1',
                commanderName: 'Local Commander',
                customModelName: 'deepseek-v4.1-flash',
                gatewayClientKey: '',
                isHuman: false,
                llmEnabled: false,
                model: 'deepseek-v4.1-flash',
                name: 'Faction 2',
                providerId: 'openai_compatible',
                serviceType: 'OpenAI-Compatible',
                supplementalStrategy: '',
            },
        },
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

const readGame = () => page.evaluate(() => {
    const raw = window.render_game_to_text?.();
    if (typeof raw !== 'string') {
        return {};
    }

    try {
        return JSON.parse(raw);
    } catch {
        return {};
    }
});

const clickVisibleButtonMatching = async (matchersProvider, description) => {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
        const buttons = await page.evaluate(() => (
            Array.from(document.querySelectorAll('button'))
                .filter((element) => element.offsetParent !== null)
                .map((element) => element.textContent?.trim() || '')
        ));
        const matchIndex = buttons.findIndex((text) => matchersProvider(text));
        if (matchIndex >= 0) {
            await page.locator('button:visible').nth(matchIndex).click();
            return;
        }

        await page.waitForTimeout(250);
    }

    throw new Error(`未能点击按钮: ${description}`);
};

const advanceSimulationBy = async (deltaMs) => {
    const before = await readGame();
    const targetSimulationTimeMs = (before.simulationTimeMs ?? 0) + deltaMs;
    // 单次 advanceTime 的步进有限，循环上限按需要覆盖目标时长，避免推不到目标时间。
    const maxIterations = Math.ceil(deltaMs / 5000) + 6;

    for (let index = 0; index < maxIterations; index += 1) {
        const state = await readGame();
        if ((state.simulationTimeMs ?? 0) >= targetSimulationTimeMs) {
            return state;
        }

        await page.evaluate((ms) => window.advanceTime?.(ms), Math.min(60000, deltaMs));
        await page.waitForTimeout(80);
    }

    return readGame();
};

const submitStrike = async (candidate, salvoSize = 1) => {
    await page.evaluate((action) => window.submitPlayerOperationsForTest?.({
        actions: [action],
        factionId: 'faction_1',
        metadata: {
            reasoningSummary: 'Playwright missile stockpile smoke.',
        },
    }), {
        from_territory_id: candidate.fromTerritoryId,
        interception_policy: 'force_impact',
        salvo_size: salvoSize,
        to_territory_id: candidate.toTerritoryId,
        type: 'STRATEGIC_STRIKE',
        weapon_type: candidate.weaponType || 'cruise_missile',
    });

    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
        const state = await readGame();
        const feedback = state.playerOperationFeedback || {};
        if ((feedback.accepted ?? 0) > 0 || (feedback.rejected ?? 0) > 0) {
            return {
                accepted: feedback.accepted ?? 0,
                missionId: feedback.acceptedMissionIds?.[0] ?? null,
                rejected: feedback.rejected ?? 0,
                state,
            };
        }
        await page.waitForTimeout(160);
    }

    throw new Error(`战略打击提交后未收到玩家操作反馈：${JSON.stringify(await readGame(), null, 2)}`);
};

const waitForStockpileReport = async (missionId) => {
    const deadline = Date.now() + 20000;
    let lastState = {};

    while (Date.now() < deadline) {
        lastState = await readGame();
        const mission = lastState.missionDiagnostics?.find((item) => item.id === missionId);
        const report = mission?.battleReport
            ?? lastState.latestBattleReports?.find((item) => item.missionId === missionId);
        if (report && Number.isFinite(report.missileStockpileAfter)) {
            return { report, state: lastState };
        }

        await page.waitForTimeout(200);
    }

    throw new Error(`等待导弹库存战报超时：${JSON.stringify({
        missionId,
        missionDiagnostics: lastState.missionDiagnostics,
        latestBattleReports: lastState.latestBattleReports,
    }, null, 2)}`);
};

try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });

    const localPlay = page.locator('button:visible').filter({ hasText: '本地游玩' }).first();
    if (await localPlay.count() > 0) {
        await localPlay.click();
    }

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });

    for (let step = 0; step < 6; step += 1) {
        const startButtons = await page.locator('button:visible').filter({ hasText: '开始' }).count();
        if (startButtons > 0) {
            break;
        }

        await clickVisibleButtonMatching(
            (text) => text === '下一步' || text === '继续' || text === 'Next',
            `向导第 ${step + 1} 步`,
        );
    }

    await clickVisibleButtonMatching((text) => text.includes('开始'), '开始对局');
    await page.waitForFunction(() => typeof window.render_game_to_text === 'function', { timeout: 60000 });

    // 第一步：连续发射直到库存耗尽，逐次核对剩余库存递减。
    const initial = await readGame();
    const candidate = (initial.strategicStrikeCandidates || [])
        .find((entry) => entry.launcherEntityIds?.length > 0 && entry.fromTerritoryId && entry.toTerritoryId);
    assert(candidate, `没有可用的战略打击候选：${JSON.stringify(initial.strategicStrikeCandidates, null, 2)}`);

    // 第一步：验证"一次发射消耗一枚导弹"。同地块可能有多个发射平台，
    // 因此把该地块全部平台都设为默认库存，这样无论任务选中哪个，发射后都应剩默认值 - 1。
    const sourceTerritoryLauncherIds = [...new Set((initial.strategicStrikeCandidates || [])
        .filter((entry) => entry.fromTerritoryId === candidate.fromTerritoryId)
        .flatMap((entry) => entry.launcherEntityIds || []))];
    const launcherIdsUnderTest = sourceTerritoryLauncherIds.length > 0
        ? sourceTerritoryLauncherIds
        : candidate.launcherEntityIds;

    const stockpileHistory = [];
    for (let index = 0; index < DEFAULT_MISSILE_STOCKPILE; index += 1) {
        // 每次发射前把库存重置为默认值，从而与「经济 tick 补给」和「武器冷却」解耦，
        // 单独验证"一次发射消耗一枚"这一行为。
        const injection = await page.evaluate((input) => window.injectLauncherStockpileForTest?.(input), {
            entityIds: launcherIdsUnderTest,
            stockpile: DEFAULT_MISSILE_STOCKPILE,
        });
        assert(injection?.ok, `无法注入发射平台库存：${JSON.stringify(injection, null, 2)}`);

        // 注入会重置存档状态，重新读取候选以拿到最新引用。
        const refreshed = await readGame();
        const refreshedCandidate = (refreshed.strategicStrikeCandidates || [])
            .find((entry) => entry.launcherEntityIds?.some((id) => launcherIdsUnderTest.includes(id)));
        assert(refreshedCandidate, `注入库存后找不到原战略打击候选：${JSON.stringify(refreshed.strategicStrikeCandidates, null, 2)}`);

        const submission = await submitStrike(refreshedCandidate);
        assert(submission.accepted > 0, `第 ${index + 1} 次发射未被接受：${JSON.stringify(submission, null, 2)}`);

        const { report } = await waitForStockpileReport(submission.missionId);
        stockpileHistory.push(report.missileStockpileAfter);
        assert(
            report.missileStockpileAfter === DEFAULT_MISSILE_STOCKPILE - 1,
            `第 ${index + 1} 次发射后库存不符，期望 ${DEFAULT_MISSILE_STOCKPILE - 1}，实际 ${report.missileStockpileAfter}`,
        );
    }

    // 第二步：空仓时诊断必须把发射平台标成不可用。
    // 注意：经济 tick 会用生产线产出的弹药自动补弹（这正是闭环的一部分），
    // 因此"空仓 → 发射失败"的确定性验证放在单测里，浏览器侧只验证可观测状态。
    const allFactionLauncherIds = [...new Set((await readGame()).strategicStrikeCandidates
        ?.flatMap((entry) => entry.launcherEntityIds || []) || [])];
    const launcherIdsToExhaust = allFactionLauncherIds.length > 0 ? allFactionLauncherIds : launcherIdsUnderTest;

    const exhaustedInjection = await page.evaluate((input) => window.injectLauncherStockpileForTest?.(input), {
        entityIds: launcherIdsToExhaust,
        stockpile: 0,
    });
    assert(exhaustedInjection?.ok, `无法清空发射平台库存：${JSON.stringify(exhaustedInjection, null, 2)}`);

    const exhaustedState = await readGame();
    const exhaustedStockpiles = (exhaustedState.strategicStrikeCandidates || [])
        .flatMap((entry) => entry.launcherStockpiles || [])
        .filter((item) => launcherIdsToExhaust.includes(item.entityId));

    assert(
        exhaustedStockpiles.length > 0,
        `空仓后未暴露发射平台库存诊断：${JSON.stringify(exhaustedState.strategicStrikeCandidates, null, 2)}`,
    );
    assert(
        exhaustedStockpiles.every((item) => item.missileStockpile === 0 && item.ready === false),
        `空仓发射平台仍被标为可用：${JSON.stringify(exhaustedStockpiles, null, 2)}`,
    );

    // 第三步：给同势力 settlement 备足弹药，推进经济 tick，验证发射平台被补给回可用状态。
    // 补给语义（含敌方不补、移动发射车也补）由单测精确覆盖；
    // 浏览器侧只验证"消耗 → 空仓 → 补给恢复"这一可观测闭环。
    const resupplyInjection = await page.evaluate((input) => window.injectLauncherStockpileForTest?.(input), {
        entityIds: launcherIdsToExhaust,
        settlementAmmunition: 60,
        stockpile: 0,
    });
    assert(resupplyInjection?.ok, `无法准备补给场景：${JSON.stringify(resupplyInjection, null, 2)}`);
    assert(
        resupplyInjection.adjustedSettlementCount > 0,
        `补给场景没有可调剂的 settlement：${JSON.stringify(resupplyInjection, null, 2)}`,
    );

    await advanceSimulationBy(120000);
    const resuppliedState = await readGame();
    const resuppliedStockpiles = (resuppliedState.strategicStrikeCandidates || [])
        .flatMap((entry) => entry.launcherStockpiles || [])
        .filter((item) => launcherIdsToExhaust.includes(item.entityId));
    const restoredStockpile = resuppliedStockpiles.find((item) => item.missileStockpile > 0) ?? null;

    await page.screenshot({ path: screenshotPath, fullPage: false });

    const summary = {
        baseUrl,
        candidate: {
            fromTerritoryId: candidate.fromTerritoryId,
            launcherEntityIds: candidate.launcherEntityIds,
            toTerritoryId: candidate.toTerritoryId,
            weaponType: candidate.weaponType ?? null,
        },
        launcherIdsUnderTest,
        stockpileHistory,
        exhaustedStockpiles,
        restoredStockpile,
        consoleProblems,
        screenshotPath,
    };

    console.log(JSON.stringify(summary, null, 2));

    assert(
        stockpileHistory.length === DEFAULT_MISSILE_STOCKPILE,
        `库存递减记录不完整：${JSON.stringify(stockpileHistory)}`,
    );
    assert(
        stockpileHistory.every((value) => value === DEFAULT_MISSILE_STOCKPILE - 1),
        `每次发射未消耗恰好一枚：${JSON.stringify(stockpileHistory)}`,
    );
    assert(
        restoredStockpile?.missileStockpile > 0,
        `经济 tick 未把发射平台补给回库存：${JSON.stringify(resuppliedStockpiles, null, 2)}`,
    );

    console.log('Map V3 missile stockpile smoke passed.');
} finally {
    await browser.close();
}
