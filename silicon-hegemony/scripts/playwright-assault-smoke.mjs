process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const requestedMapRuntime = process.env.MAP_RUNTIME || '';
const screenshotPath = process.env.ASSAULT_SMOKE_SCREENSHOT_PATH;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleProblems = [];

await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.removeItem('SILICON_HEGEMONY_CONFIG_V1');
});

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

const clickVisibleButtonMatching = async (matcher, description) => {
    const visibleButtons = page.locator('button, [role="button"]');
    const count = await visibleButtons.count();

    for (let index = 0; index < count; index += 1) {
        const button = visibleButtons.nth(index);
        if (!(await button.isVisible().catch(() => false))) {
            continue;
        }
        const buttonText = ((await button.textContent()) || '').trim();
        if (matcher(buttonText)) {
            await button.click();
            return buttonText;
        }
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    throw new Error(`找不到按钮：${description}\n当前页面：${bodyText.slice(0, 360)}`);
};

const clickVisibleButtonContaining = async (text) => (
    clickVisibleButtonMatching((buttonText) => buttonText.includes(text), text)
);

const clickNext = async () => clickVisibleButtonMatching(
    (buttonText) => buttonText.includes('下一步') || buttonText.includes('Next'),
    '下一步/Next',
);

const clickOptionMatching = async (matcher, description) => {
    const options = page.locator('[role="option"], [role="listbox"] li, .MuiMenuItem-root');
    const count = await options.count();

    for (let index = 0; index < count; index += 1) {
        const option = options.nth(index);
        const optionText = ((await option.textContent()) || '').trim();
        if (matcher(optionText)) {
            await option.click();
            return optionText;
        }
    }

    const visibleOptions = await options.evaluateAll((elements) =>
        elements.map((element) => element.textContent?.trim()).filter(Boolean),
    ).catch(() => []);
    throw new Error(`找不到选项：${description}\n可见选项：${visibleOptions.join(' | ')}`);
};

const readGame = async () => JSON.parse(await page.evaluate(() => window.render_game_to_text()));
const readMap = async () => JSON.parse(await page.evaluate(() => window.render_map_to_text()));

const selectByOptionText = async (combobox, optionText) => {
    await combobox.click();
    await clickOptionMatching((text) => text.includes(optionText), optionText);
};

const openSelectByTestId = async (testId) => {
    const root = page.getByTestId(testId);
    const nestedCombobox = root.getByRole('combobox');
    if (await nestedCombobox.count() > 0) {
        await nestedCombobox.first().click();
        return;
    }

    await root.click();
};

try {
    await page.goto(withMapRuntimeQuery(baseUrl, requestedMapRuntime), { waitUntil: 'networkidle' });
    await clickVisibleButtonContaining('本地游玩');

    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    const factionCountInput = page.getByLabel('势力数量');
    await factionCountInput.fill('8');
    await openSelectByTestId('setup-start-scope-select');
    await clickOptionMatching((text) => text.includes('行政区块'), '行政区块');
    await openSelectByTestId('setup-selection-mode-select');
    await clickOptionMatching((text) => text.includes('指定'), '指定');
    await openSelectByTestId('setup-specific-territory-select');
    await clickOptionMatching((text) => text.includes('Niedersachsen, Germany'), 'Niedersachsen, Germany');
    await openSelectByTestId('setup-map-scope-select');
    await clickOptionMatching((text) => text.includes('国家聚焦地图'), '国家聚焦地图');
    await openSelectByTestId('setup-map-country-select');
    await clickOptionMatching((text) => text.includes('Germany'), 'Germany');
    await clickNext();

    const factionControlCheckboxes = page.locator('input[type="checkbox"]');
    const factionCheckboxCount = await factionControlCheckboxes.count();
    for (let index = 0; index < factionCheckboxCount; index += 1) {
        const checkbox = factionControlCheckboxes.nth(index);
        if (!(await checkbox.isChecked())) {
            await checkbox.check();
        }
    }

    await clickNext();
    await page.getByText('没有需要配置 AI 服务的势力。').waitFor({ timeout: 10000 });
    await clickNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await clickVisibleButtonContaining('保存配置并开始');

    await page.locator('canvas').first().waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => typeof window.render_map_to_text === 'function', null, { timeout: 10000 });
    const initialMap = await readMap();
    if (requestedMapRuntime) {
        if (initialMap.mapRuntime !== requestedMapRuntime) {
            throw new Error(`地图 runtime 不匹配：expected=${requestedMapRuntime}, actual=${initialMap.mapRuntime || 'legacy'}`);
        }
    }
    const glyphs = initialMap.totalWarEntityGlyphs;
    if (!glyphs || glyphs.total <= 0) {
        throw new Error('地图未暴露 Total War 实体 glyph 摘要');
    }
    if (glyphs.units + glyphs.vehicles + glyphs.buildings + glyphs.unknown !== glyphs.total) {
        throw new Error(`Total War 实体 glyph 分类计数不一致：${JSON.stringify(glyphs)}`);
    }
    if (glyphs.units <= 0 || glyphs.buildings <= 0) {
        throw new Error(`Total War 实体 glyph 缺少兵种或建筑：${JSON.stringify(glyphs)}`);
    }
    await page.waitForFunction(
        () => typeof window.injectAssaultAmmunitionShortageForTest === 'function',
        null,
        { timeout: 10000 },
    );
    const ammunitionShortageInjection = await page.evaluate(() => (
        window.injectAssaultAmmunitionShortageForTest?.({
            amount: 24,
            fuelAmount: 24,
            fuelSeverity: 1,
            severity: 1,
        })
    ));
    if (!ammunitionShortageInjection?.ok) {
        throw new Error(`ASSAULT 源地弹药短缺注入失败：${JSON.stringify(ammunitionShortageInjection, null, 2)}`);
    }
    await page.waitForFunction(({ fromTerritoryId, toTerritoryId }) => {
        const state = JSON.parse(window.render_game_to_text?.() || '{}');
        return state.assaultCandidates?.some((candidate) => (
            candidate.fromTerritoryId === fromTerritoryId
            && candidate.toTerritoryId === toTerritoryId
        ));
    }, {
        fromTerritoryId: ammunitionShortageInjection.fromTerritoryId,
        toTerritoryId: ammunitionShortageInjection.toTerritoryId,
    }, { timeout: 10000 });

    await page.getByRole('tab', { name: '指挥' }).click();
    await page.getByTestId('player-action-panel').waitFor({ timeout: 10000 });

    let game = await readGame();
    const candidate = game.assaultCandidates?.find((item) => (
        item.fromTerritoryId === ammunitionShortageInjection.fromTerritoryId
        && item.toTerritoryId === ammunitionShortageInjection.toTerritoryId
    ));
    if (!candidate) {
        throw new Error(`没有找到注入后的相邻敌方地块进攻候选：${JSON.stringify({
            injection: ammunitionShortageInjection,
            assaultCandidates: game.assaultCandidates,
        }, null, 2)}`);
    }

    const playerPanel = page.getByTestId('player-action-panel');
    await page.getByTestId('player-action-ATTACK').click();
    const attackComboboxes = playerPanel.getByRole('combobox');
    await selectByOptionText(attackComboboxes.nth(0), candidate.fromTerritoryId);
    await selectByOptionText(attackComboboxes.nth(1), candidate.toTerritoryId);
    await clickVisibleButtonContaining('添加至计划');

    const beforeSubmit = await readGame();
    const beforeCompletedMissionCount = beforeSubmit.missionCounts?.completed ?? 0;
    await page.getByTestId('player-submit-operations').click();
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_game_to_text());
        return state.playerOperationFeedback?.accepted > 0
            && (state.playerOperationFeedback?.acceptedMissionIds?.length ?? 0) > 0;
    }, null, { timeout: 10000 });
    const submittedGameState = await readGame();
    const acceptedMissionId = submittedGameState.playerOperationFeedback?.acceptedMissionIds?.[0] ?? null;
    if (!acceptedMissionId) {
        throw new Error(`ASSAULT 提交没有返回 acceptedMissionIds：${JSON.stringify(submittedGameState.playerOperationFeedback)}`);
    }

    let movingGlyphs = null;
    let movingMapState = null;
    for (let attempt = 0; attempt < 8; attempt += 1) {
        await page.evaluate(() => window.advanceTime?.(500));
        await page.waitForTimeout(50);
        movingMapState = await readMap();
        movingGlyphs = movingMapState.totalWarEntityGlyphs;
        if (
            (movingGlyphs?.withMission ?? 0) > 0
            && (movingGlyphs?.moving ?? 0) > 0
            && (movingMapState.totalWarMarchTrailCount ?? 0) > 0
        ) {
            break;
        }
    }
    if ((movingGlyphs?.withMission ?? 0) <= 0 || (movingGlyphs?.moving ?? 0) <= 0) {
        throw new Error(`ASSAULT 提交后地图未暴露正在执行 Mission 的移动实体：${JSON.stringify(movingGlyphs)}`);
    }
    if ((movingMapState?.totalWarMarchTrailCount ?? 0) <= 0 || movingMapState?.rendersTotalWarMarchTrails !== true) {
        throw new Error(`ASSAULT 提交后地图未暴露 Mission 行军尾迹：${JSON.stringify(movingMapState)}`);
    }
    const expectedTrailStyle = movingMapState?.mapRuntime === 'v2'
        ? 'line-segment-buffer'
        : movingMapState?.mapRuntime === 'v3'
            ? 'pixel-plane-line-buffer'
            : 'ribbon-arrow';
    if (movingMapState?.totalWarMarchTrailStyle !== expectedTrailStyle) {
        throw new Error(`ASSAULT 提交后地图尾迹样式不匹配，expected=${expectedTrailStyle}：${JSON.stringify(movingMapState)}`);
    }
    if (screenshotPath) {
        await page.screenshot({ path: screenshotPath, fullPage: false });
    }
    await page.evaluate(() => window.advanceTime?.(7000));
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_game_to_text());
        return state.latestEvents.some((event) => event.category === 'combat');
    }, null, { timeout: 10000 });
    const midAssault = await readGame();
    const hasRunningCombatEvent = midAssault.latestEvents.some((event) => (
        event.category === 'combat'
        && event.details?.battleReport
        && event.details.battleReport.shotsFired > 0
    ));
    if (!hasRunningCombatEvent) {
        throw new Error('ASSAULT 运行期未生成带 battleReport 的 combat world event');
    }
    if ((midAssault.combatEventCounts?.projectileEffects ?? 0) <= 0) {
        throw new Error('ASSAULT 运行期未暴露 combat projectile/effect 计数');
    }
    if ((midAssault.latestBattleReports?.length ?? 0) <= 0) {
        throw new Error('ASSAULT 运行期未暴露最近实体战报快照');
    }
    const combatEventBattleReports = midAssault.latestEvents
        .map((event) => event.details?.battleReport)
        .filter(Boolean);
    const ammunitionReadiness = [
        ...midAssault.latestBattleReports,
        ...combatEventBattleReports,
    ].find((report) => (
        report.missionId === acceptedMissionId
        && report.ammunitionReadiness
    ))?.ammunitionReadiness
        ?? midAssault.recentCombatEvents.find((event) => (
            event.missionId === acceptedMissionId
            && event.ammunitionReadiness
        ))?.ammunitionReadiness;
    if (!ammunitionReadiness?.applies || ammunitionReadiness.damageModifier >= 1) {
        throw new Error(`ASSAULT 源地弹药短缺未降低攻击方火力：${JSON.stringify({
            acceptedMissionId,
            ammunitionReadiness,
            injection: ammunitionShortageInjection,
            latestBattleReports: midAssault.latestBattleReports,
            recentCombatEvents: midAssault.recentCombatEvents,
        }, null, 2)}`);
    }
    if (!(ammunitionReadiness.sourceTerritoryIds || []).includes(ammunitionShortageInjection.fromTerritoryId)) {
        throw new Error(`ASSAULT 弹药短缺来源地不匹配：${JSON.stringify({
            ammunitionReadiness,
            injection: ammunitionShortageInjection,
        }, null, 2)}`);
    }
    const fuelReadiness = [
        ...midAssault.latestBattleReports,
        ...combatEventBattleReports,
    ].find((report) => (
        report.missionId === acceptedMissionId
        && report.fuelReadiness
    ))?.fuelReadiness
        ?? midAssault.recentCombatEvents.find((event) => (
            event.missionId === acceptedMissionId
            && event.fuelReadiness
        ))?.fuelReadiness;
    if (!fuelReadiness?.applies || fuelReadiness.sortieModifier >= 1) {
        throw new Error(`ASSAULT 源地燃料短缺未降低装甲/载具出勤火力：${JSON.stringify({
            acceptedMissionId,
            fuelReadiness,
            injection: ammunitionShortageInjection,
            latestBattleReports: midAssault.latestBattleReports,
            recentCombatEvents: midAssault.recentCombatEvents,
        }, null, 2)}`);
    }
    if (!(fuelReadiness.sourceTerritoryIds || []).includes(ammunitionShortageInjection.fromTerritoryId)) {
        throw new Error(`ASSAULT 燃料短缺来源地不匹配：${JSON.stringify({
            fuelReadiness,
            injection: ammunitionShortageInjection,
        }, null, 2)}`);
    }
    if ((fuelReadiness.vehicleEntityIds || []).length <= 0) {
        throw new Error(`ASSAULT 燃料短缺未记录受影响载具：${JSON.stringify({
            fuelReadiness,
            injection: ammunitionShortageInjection,
        }, null, 2)}`);
    }
    const midAssaultMap = await readMap();
    if (midAssaultMap?.mapRuntime === 'v3') {
        if ((midAssaultMap.totalWarCombatEffectCount ?? 0) <= 0 || midAssaultMap.rendersTotalWarCombatEffects !== true) {
            throw new Error(`V3 ASSAULT 运行期未渲染 combat effect 层：${JSON.stringify(midAssaultMap)}`);
        }
        if ((midAssaultMap.totalWarCombatEffectLineCount ?? 0) <= 0 || (midAssaultMap.totalWarCombatEffectPointCount ?? 0) <= 0) {
            throw new Error(`V3 ASSAULT combat effect 线/点计数异常：${JSON.stringify(midAssaultMap)}`);
        }
        if (!midAssaultMap.totalWarCombatEffectStyle || !midAssaultMap.totalWarDescriptorVersion) {
            throw new Error(`V3 ASSAULT 未暴露 descriptor/effect debug 字段：${JSON.stringify(midAssaultMap)}`);
        }
        const attackSamples = [
            ...(midAssaultMap.mapV3MovingEntitySamples || []),
            ...(midAssaultMap.totalWarMovingEntitySamples || []),
        ].filter((sample) => (
            sample.actionCode === 2
            && sample.actionKind === 'attack'
            && sample.actionSource === 'combat_event'
        ));
        if (attackSamples.length <= 0 || (midAssaultMap.mapV3EntityActionFrameSummary?.actionCounts?.attack ?? 0) <= 0) {
            throw new Error(`V3 ASSAULT 未把真实 combat event 映射成像素小人 attack 帧：${JSON.stringify({
                actionFrameSummary: midAssaultMap.mapV3EntityActionFrameSummary,
                movingSamples: midAssaultMap.mapV3MovingEntitySamples,
            })}`);
        }
    }

    await page.evaluate(() => window.advanceTime?.(12000));
    await page.waitForFunction((previousCompletedMissionCount) => {
        const state = JSON.parse(window.render_game_to_text());
        return (state.missionCounts?.completed ?? 0) > previousCompletedMissionCount;
    }, beforeCompletedMissionCount, { timeout: 10000 });

    game = await readGame();
    // 优先使用专门过滤的占领事件列表；世界自演化会持续产生 civilian 事件，
    // 只从截断的 latestEvents 里找会被挤出窗口，导致偶发误判。
    const occupationEventSource = (game.latestOccupationEvents?.length ?? 0) > 0
        ? game.latestOccupationEvents
        : game.latestEvents;
    const occupationEvent = occupationEventSource.find((event) => (
        event.category === 'combat'
        && event.details?.battleReport
        && (
            event.title.includes('占领')
            || event.title.includes('争夺')
            || event.details.battleReport.captured
            || event.details.battleReport.contested
        )
    ));
    if (!occupationEvent) {
        throw new Error('ASSAULT 完成后没有生成占领/争夺 world event');
    }
    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    const canvasCount = await page.locator('canvas').count();
    if (canvasCount !== 1) {
        throw new Error(`ASSAULT smoke 后 canvas 数量异常：${canvasCount}`);
    }

    console.log(`Realtime assault smoke passed. ${candidate.fromTerritoryId} -> ${candidate.toTerritoryId}, canvas=${canvasCount}`);
} finally {
    await browser.close();
}

function withMapRuntimeQuery(url, runtime) {
    if (!runtime) {
        return url;
    }

    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}
