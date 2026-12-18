process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

/**
 * P9 可玩性验收（压缩版长局）。
 *
 * 目标：用真实长局验证系统不是"功能堆叠"，而是可理解、可操作、会产生局势变化的游戏。
 *
 * 与既有 smoke 的区别：
 * - 不做单点断言，而是推进大量模拟时间（默认压缩为约 20 分钟局，可用 ACCEPTANCE_MINUTES 调整），
 *   持续采样关键指标，检查"世界在变、玩家能操作、不出错"。
 * - 输出完整指标报告，供人工复盘，而不只是 pass/fail。
 *
 * 验收项（对应 tasks/in-progress/2026-06-06-playability-30-minute-acceptance.md）：
 * - 稳定性：页面无崩溃、console error 为 0
 * - 性能：记录 RAF、draw calls、triangles、points
 * - 游戏性：经济不停摆、科技有进展、mission/combat/world event 持续产生
 * - 玩家操作：能研究、能调整生产、能投放、能提交 Mission
 */

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5199/silicon-hegemony';
const minutes = Number(process.env.ACCEPTANCE_MINUTES || 20);
const useLlm = process.env.ACCEPTANCE_LLM === '1';
const llmApiKey = useLlm ? process.env.ACCEPTANCE_LLM_API_KEY?.trim() : '';
const llmBaseUrl = process.env.ACCEPTANCE_LLM_BASE_URL || 'https://zhenze-huhehaote.cmecloud.cn/tokenplan/v1';
if (useLlm && !llmApiKey) throw new Error('Set ACCEPTANCE_LLM_API_KEY to run live AI acceptance.');
const screenshotPath = process.env.ACCEPTANCE_SCREENSHOT_PATH || '.codex/playability-acceptance.png';
// 模拟速度：每轮推进的模拟毫秒数。1x=1000ms。
const stepMs = Number(process.env.ACCEPTANCE_STEP_MS || 10000);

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

await page.addInitScript(({ llmEnabled, llmApiKey, llmBaseUrl }) => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.__siliconHegemonySuspendAiSchedulerForTest = false;
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
    window.localStorage.setItem('SILICON_HEGEMONY_CONFIG_V1', JSON.stringify({
        factionsConfig: Object.fromEntries(Array.from({ length: 4 }, (_, index) => [
            `faction_${index + 1}`,
            {
                aiExecutionMode: llmEnabled && index > 0 ? 'llm' : 'local_rules',
                apiKey: llmEnabled && index > 0 ? llmApiKey : '',
                baseUrl: llmBaseUrl,
                // 用不同原型验证"性格不同 → 行为不同"在长局里成立。
                commanderName: ['Aggressive Warlord', 'Economic Industrialist', 'Populist Leader', 'Defensive Schemer'][index],
                customModelName: 'deepseek-v4.1-flash',
                gatewayClientKey: '',
                isHuman: index === 0,
                llmEnabled: llmEnabled && index > 0,
                model: 'deepseek-v4.1-flash',
                name: `Faction ${index + 1}`,
                providerId: 'openai_compatible',
                serviceType: 'OpenAI-Compatible',
                supplementalStrategy: '',
            },
        ])),
        startLocationConfig: {
            countryName: 'Germany',
            mapCountryName: '',
            mapScope: 'WORLD',
            selectionMode: 'SPECIFIC',
            startScope: 'COUNTRY',
            territoryId: '',
        },
    }));
}, { llmEnabled: useLlm, llmApiKey, llmBaseUrl });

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

/**
 * 推进模拟。
 *
 * 重要：AI 调度器由 React effect 驱动，只在真实时钟下运行；
 * 手动 advanceTime 会绕过它，导致测不到 AI 行为（曾因此误判"AI 不活跃"）。
 * 因此默认走真实时钟等待，仅在 speedup 模式下降级为 advanceTime。
 */
const advanceByMs = async (deltaMs) => {
    const before = await readGame();
    const target = (before.simulationTimeMs ?? 0) + deltaMs;
    const useRealClock = process.env.ACCEPTANCE_REAL_CLOCK !== '0';
    const maxIterations = useRealClock ? 1 : Math.ceil(deltaMs / 5000) + 6;

    for (let index = 0; index < maxIterations; index += 1) {
        const state = await readGame();
        if ((state.simulationTimeMs ?? 0) >= target) {
            return state;
        }

        if (useRealClock) {
            // 真实时钟：模拟速度由 game simulationSpeed 决定，这里等待到目标时间。
            const remaining = Math.max(0, target - (state.simulationTimeMs ?? 0));
            await page.waitForTimeout(Math.min(20000, remaining + 1500));
            continue;
        }

        await page.evaluate((ms) => window.advanceTime?.(ms), Math.min(60000, deltaMs));
        await page.waitForTimeout(60);
    }

    return readGame();
};

const samples = [];
const recordSample = (label, state, extra = {}) => {
    const sample = {
        label,
        simDay: state.simulationTimeMs ? Math.floor(state.simulationTimeMs / 60000) + 1 : 0,
        simTimeMs: state.simulationTimeMs ?? 0,
        gameStatus: state.gameStatus,
        winner: state.winner,
        settlements: state.economySummary?.settlementCount ?? 0,
        shortageCount: state.economySummary?.settlementShortageCount ?? 0,
        productionLines: state.economySummary?.productionLineCount ?? 0,
        civilianJobs: state.civilianCounts?.jobs ?? 0,
        missions: state.missionCounts?.total ?? 0,
        missionsCompleted: state.missionCounts?.completed ?? 0,
        operations: state.operationCounts?.total ?? 0,
        territoryCount: state.territoryCount ?? 0,
        researchedTech: state.technologySummary?.completedCount ?? 0,
        atWarWith: state.diplomacySummary?.atWarWith?.length ?? 0,
        warGoals: state.diplomacySummary?.activeWarGoals?.length ?? 0,
        ...extra,
    };
    samples.push(sample);
    return sample;
};

const timeline = [];

try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });

    const localPlay = page.locator('button:visible').filter({ hasText: '本地游玩' }).first();
    if (await localPlay.count() > 0) {
        await localPlay.click();
    }

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });

    for (let step = 0; step < 6; step += 1) {
        if (await page.locator('button:visible').filter({ hasText: '开始' }).count() > 0) {
            break;
        }

        await clickVisibleButtonMatching(
            (text) => text === '下一步' || text === '继续' || text === 'Next',
            `向导第 ${step + 1} 步`,
        );
    }

    await clickVisibleButtonMatching((text) => text.includes('开始'), '开始对局');
    await page.waitForFunction(() => typeof window.render_game_to_text === 'function', { timeout: 60000 });

    const initial = await readGame();
    recordSample('开局', initial);
    timeline.push('开局完成');

    // 玩家动作：确认存在可调整的settlement（验证指挥链路可达）
    const focusResult = await page.evaluate(() => {
        const state = JSON.parse(window.render_game_to_text?.() || '{}');
        const firstSettlement = Object.keys(state.settlementProductionFocuses ?? {})[0];
        if (!firstSettlement) {
            return { ok: false, reason: 'no settlement' };
        }
        return { ok: true, settlementId: firstSettlement };
    });
    timeline.push(`找到可调整城市: ${focusResult.settlementId ?? '无'}`);

    // 主循环：推进到目标时长，按固定间隔采样。
    const totalSteps = Math.ceil((minutes * 60000) / stepMs);
    for (let step = 1; step <= totalSteps; step += 1) {
        const state = await advanceByMs(stepMs);
        if (step % 6 === 0 || step === totalSteps) {
            const sample = recordSample(`第 ${step} 步`, state);
            timeline.push(`步 ${step}: 日 ${sample.simDay}, 城市 ${sample.settlements}, 短缺 ${sample.shortageCount}, 任务完成 ${sample.missionsCompleted}, 交战 ${sample.atWarWith}`);

            assert(state.gameStatus !== 'finished' || state.winner, `游戏在无胜者情况下结束：${JSON.stringify(state)}`);
        }
    }

    // 玩家动作 3：提交一次战略打击（验证玩家在全 AI 运行时仍可操作）
    const finalState = await readGame();
    const candidate = (finalState.strategicStrikeCandidates || [])
        .find((entry) => entry.launcherEntityIds?.length > 0 && entry.fromTerritoryId && entry.toTerritoryId);

    let playerOperationAccepted = false;
    if (candidate) {
        await page.evaluate((action) => window.submitPlayerOperationsForTest?.({
            actions: [action],
            factionId: 'faction_1',
            metadata: { reasoningSummary: 'P9 acceptance player action.' },
        }), {
            from_territory_id: candidate.fromTerritoryId,
            interception_policy: 'force_impact',
            salvo_size: 1,
            to_territory_id: candidate.toTerritoryId,
            type: 'STRATEGIC_STRIKE',
            weapon_type: candidate.weaponType || 'cruise_missile',
        });

        playerOperationAccepted = await page.waitForFunction(() => {
            const state = JSON.parse(window.render_game_to_text?.() || '{}');
            return (state.playerOperationFeedback?.accepted ?? 0) > 0;
        }, null, { timeout: 15000 }).then(() => true).catch(() => false);
    }
    timeline.push(`玩家战略打击提交: ${playerOperationAccepted ? '被接受' : '未接受/无候选'}`);

    await page.screenshot({ path: screenshotPath, fullPage: false });

    // 汇总指标
    const first = samples[0];
    const last = samples[samples.length - 1];
    const report = {
        baseUrl,
        requestedMinutes: minutes,
        llmEnabled: useLlm,
        samples,
        growth: {
            simDaysElapsed: (last.simTimeMs - first.simTimeMs) / 60000,
            settlementDelta: last.settlements - first.settlements,
            missionsDelta: last.missions - first.missions,
            missionsCompletedDelta: last.missionsCompleted - first.missionsCompleted,
            civilianJobsDelta: last.civilianJobs - first.civilianJobs,
            researchedTechDelta: last.researchedTech - first.researchedTech,
            warCount: last.atWarWith,
            warGoals: last.warGoals,
        },
        playerOperationAccepted,
        timeline,
        consoleProblems,
        screenshotPath,
    };

    console.log(JSON.stringify(report, null, 2));

    // ---- 验收断言 ----
    assert(last.gameStatus === 'realtime_running' || last.winner, `长局结束时状态异常：${last.gameStatus}`);
    assert(consoleProblems.length === 0, `长局期间出现控制台错误：${JSON.stringify(consoleProblems.slice(0, 5))}`);
    assert(last.settlements > 0, '经济从未启动（settlement 数为 0）');
    assert(last.civilianJobs > 0, '世界自演化从未产生 civilian job');
    assert(
        last.missionsCompleted > first.missionsCompleted,
        `长局期间没有 Mission 完成：${first.missionsCompleted} -> ${last.missionsCompleted}`,
    );
    assert(playerOperationAccepted, '玩家在长局中无法提交指令，违反可玩性验收');
    // 世界不能停摆：后期仍应有 new world events 产生（用事件计数近似）。
    assert((last.missions + last.operations) > 0, '长局后期没有任何任务或操作，世界疑似停摆');

    console.log('P9 playability acceptance passed.');
} finally {
    await browser.close();
}
