process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.MAP_V3_ENTITY_MOVEMENT_SCREENSHOT_PATH
    || '.codex/map-v3-entity-movement-smoke.png';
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

const selectByOptionText = async (combobox, matcher, description) => {
    await combobox.click();
    return clickOptionMatching(matcher, description);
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

try {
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
        typeof window.render_map_v3_to_text === 'function'
        || typeof window.render_map_to_text === 'function'
        || Boolean(window.__siliconHegemonyMapV3Debug)
    ), null, { timeout: 10000 });

    const initialMap = await readMapV3Debug();
    assert(initialMap.mapRuntime === 'v3', `地图 runtime 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3EntityAnimationStyle === 'worldbox-pixel-sprite-shader-v1', `V3 entity animation style 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3EntityActionFrameStyle === 'octant-action-frame-shader-v1', `V3 entity action frame style 不匹配：${JSON.stringify(initialMap)}`);
    assert(initialMap.mapV3EntityDirectionStyle === 'mission-target-octant-v1', `V3 entity direction style 不匹配：${JSON.stringify(initialMap)}`);
    assert((initialMap.mapV3EntityPositionSourceCounts?.explicitPosition ?? 0) > 0, `V3 未消费 entity.position：${JSON.stringify(initialMap)}`);
    await page.waitForFunction(() => {
        const parseDebug = (value) => {
            try {
                return typeof value === 'string' ? JSON.parse(value) : (value || {});
            } catch {
                return {};
            }
        };
        const state = parseDebug(window.render_map_v3_to_text?.() || window.render_map_to_text?.());
        return state?.mapV3EntityGlyphAtlas?.source === 'asset'
            && state?.mapV3EntityGlyphAtlas?.textureLoaded === true;
    }, null, { timeout: 12000 });
    const spritesheetMap = await readMapV3Debug();
    assert(
        spritesheetMap.mapV3EntityGlyphAtlas?.imagePath === '/assets/map-v3/entities/map-v3-entity-spritesheet.png'
        && spritesheetMap.mapV3EntityGlyphAtlas?.columns === 32
        && spritesheetMap.mapV3EntityGlyphAtlas?.rows === 64,
        `V3 movement smoke 未加载真实 entity spritesheet：${JSON.stringify(spritesheetMap.mapV3EntityGlyphAtlas)}`,
    );
    assert(
        spritesheetMap.mapV3EntityLayerDrawCallBudget === 1
        && spritesheetMap.mapV3EntityMaterialCount === 1
        && spritesheetMap.mapV3EntityTextureCount === 1,
        `V3 movement smoke entity layer 预算不匹配：${JSON.stringify(spritesheetMap)}`,
    );

    await page.getByRole('tab', { name: /指挥|Command/ }).click();
    await page.getByTestId('player-action-panel').waitFor({ timeout: 10000 });

    let game = await readGame();
    const movementCandidate = game.movementCandidates?.find((item) => (
        item.fromTerritoryId?.includes('Niedersachsen')
        || item.fromName?.includes('Niedersachsen')
    )) || game.movementCandidates?.[0];
    const assaultCandidate = game.assaultCandidates?.find((item) => (
        item.fromTerritoryId?.includes('Niedersachsen')
        || item.fromName?.includes('Niedersachsen')
    )) || game.assaultCandidates?.[0];
    const actionType = movementCandidate ? 'MOVE' : 'ATTACK';
    const candidate = movementCandidate || assaultCandidate;
    assert(candidate, `没有找到可由玩家发起的相邻移动/进攻候选：${JSON.stringify({
        assaultCandidates: game.assaultCandidates,
        movementCandidates: game.movementCandidates,
    })}`);

    const playerPanel = page.getByTestId('player-action-panel');
    await page.getByTestId(`player-action-${actionType}`).click();
    const actionComboboxes = playerPanel.getByRole('combobox');
    const sourceText = await selectByOptionText(
        actionComboboxes.nth(0),
        (text) => text.includes(candidate.fromTerritoryId) || text.includes(candidate.fromName),
        candidate.fromTerritoryId,
    );
    const targetText = await selectByOptionText(
        actionComboboxes.nth(1),
        (text) => text.includes(candidate.toTerritoryId) || text.includes(candidate.toName),
        candidate.toTerritoryId,
    );
    await clickVisibleButtonContaining('添加至计划');
    await page.getByTestId('player-submit-operations').click();
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_game_to_text?.() || '{}');
        return state.playerOperationFeedback?.accepted > 0
            && (state.playerOperationFeedback?.acceptedMissionIds?.length ?? 0) > 0;
    }, null, { timeout: 10000 });

    game = await readGame();
    const acceptedMissionId = game.playerOperationFeedback?.acceptedMissionIds?.[0];
    assert(acceptedMissionId, `玩家指令没有返回 acceptedMissionIds：${JSON.stringify(game.playerOperationFeedback)}`);
    const missionDiagnostic = game.missionDiagnostics?.find((mission) => mission.id === acceptedMissionId);
    const assignedEntityId = missionDiagnostic?.assignedEntityIds?.[0] || null;
    assert(assignedEntityId, `玩家 Mission 未暴露 assigned entity：${JSON.stringify({ acceptedMissionId, missionDiagnostics: game.missionDiagnostics })}`);
    await page.evaluate((entityId) => {
        window.__siliconHegemonyMapV3TrackedEntityIds = [entityId];
    }, assignedEntityId);

    await page.evaluate(() => window.advanceTime?.(1000));
    await page.waitForFunction(({ missionId, entityId }) => {
        const parseDebug = (value) => {
            try {
                return typeof value === 'string' ? JSON.parse(value) : (value || {});
            } catch {
                return {};
            }
        };
        const map = parseDebug(window.render_map_v3_to_text?.() || window.render_map_to_text?.());
        return [
            ...(map.mapV3TrackedEntitySamples || []),
            ...(map.mapV3MovingEntitySamples || []),
        ].some((sample) => sample.missionId === missionId || sample.id === entityId);
    }, { entityId: assignedEntityId, missionId: acceptedMissionId }, { timeout: 10000 });

    const startedMap = await readMapV3Debug();
    const startSample = findTrackedEntitySample(startedMap, assignedEntityId)
        || findEntitySample(startedMap, assignedEntityId)
        || findMissionSample(startedMap, acceptedMissionId);
    assert(startSample, `V3 未暴露 running mission entity sample：${JSON.stringify(startedMap)}`);
    assert(startSample.positionSource === 'explicitPosition', `V3 moving sample 未消费 explicit position：${JSON.stringify(startSample)}`);
    assert(Number.isInteger(startSample.facingOctant), `V3 moving sample 未暴露 facingOctant：${JSON.stringify(startSample)}`);
    assert(Number.isInteger(startSample.actionCode), `V3 moving sample 未暴露 actionCode：${JSON.stringify(startSample)}`);

    const movementTrace = [startSample];
    let movedMap = startedMap;
    let movedSample = null;
    for (let attempt = 0; attempt < 10; attempt += 1) {
        await page.evaluate(() => window.advanceTime?.(750));
        await page.waitForTimeout(80);
        movedMap = await readMapV3Debug();
        const candidateSample = findTrackedEntitySample(movedMap, assignedEntityId)
            || findEntitySample(movedMap, assignedEntityId)
            || findMissionSample(movedMap, acceptedMissionId);
        if (candidateSample) {
            movementTrace.push(candidateSample);
            if (distanceBetweenSamples(startSample, candidateSample) > 0.0001) {
                movedSample = candidateSample;
                break;
            }
        }
    }
    assert(movedSample, `V3 中途未保留 moving entity sample：${JSON.stringify(movedMap)}`);
    assert(movedSample.id === startSample.id, `V3 moving sample entity id 不稳定：${JSON.stringify({ startSample, movedSample })}`);
    assert(movedSample.missionId === acceptedMissionId || actionType === 'ATTACK', `V3 moved sample missionId 异常：${JSON.stringify(movedSample)}`);
    assert(['moving', 'attacking', 'idle'].includes(movedSample.state), `${actionType} 实体 state 应处于移动、接战或完成后 idle：${JSON.stringify(movedSample)}`);
    assert(Number.isInteger(movedSample.facingOctant), `V3 moved sample 未暴露 facingOctant：${JSON.stringify(movedSample)}`);
    assert(Number.isInteger(movedSample.actionCode), `V3 moved sample 未暴露 actionCode：${JSON.stringify(movedSample)}`);
    assert(Number.isFinite(movedSample.squadMotion), `V3 moved sample 未暴露 squadMotion：${JSON.stringify(movedSample)}`);
    assert(
        ['moving', 'attacking'].includes(movedSample.state)
        || movedSample.territoryId === candidate.toTerritoryId
        || movedSample.missionId === null,
        `${actionType} idle sample 应表示 Mission 已推进到终态：${JSON.stringify({ candidate, movedSample })}`,
    );
    if (['moving', 'attacking'].includes(movedSample.state)) {
        assert((movedMap.totalWarMarchTrailCount ?? 0) > 0, `V3 未渲染行军路线：${JSON.stringify(movedMap)}`);
        assert((movedMap.mapV3EntityAnimationSummary?.moving ?? 0) > 0, `V3 animation summary 未记录 moving：${JSON.stringify(movedMap)}`);
        const expectedActionCode = movedSample.state === 'attacking' ? 2 : 1;
        assert(
            movedSample.actionCode === expectedActionCode,
            `${actionType} running sample actionCode 不匹配：${JSON.stringify({ expectedActionCode, movedSample })}`,
        );
        const expectedOctant = expectedFacingOctantTowardTarget(movedSample, candidate);
        assert(
            expectedOctant === null || octantDistance(movedSample.facingOctant, expectedOctant) <= 1,
            `${actionType} running sample facingOctant 未朝向目标：${JSON.stringify({ expectedOctant, candidate, movedSample })}`,
        );
    } else {
        assert(movedSample.territoryId === candidate.toTerritoryId, `${actionType} 完成态实体没有落到目标地块：${JSON.stringify({ candidate, movedSample })}`);
        assert([0, 1, 2].includes(movedSample.actionCode), `${actionType} 完成态 actionCode 异常：${JSON.stringify(movedSample)}`);
    }
    assert(distanceBetweenSamples(startSample, movedSample) > 0.0001, `V3 moving sample 坐标没有变化：${JSON.stringify({ startSample, movedSample })}`);
    assert((movedMap.mapV3EntityPositionSourceCounts?.explicitPosition ?? 0) > 0, `V3 中途未消费 explicit position：${JSON.stringify(movedMap)}`);
    assert(
        movedMap.mapV3EntityActionFrameSummary?.framesComputedInShader === true,
        `V3 action frames 应由 shader 计算：${JSON.stringify(movedMap.mapV3EntityActionFrameSummary)}`,
    );
    // 原断言是 `directionSummary.total === totalWarEntityCount`，但两者口径不同：
    //   totalWarEntityCount 只统计**存活真实实体**；
    //   directionSummary.total 累加 **live + visual-only**（平民/补给/残骸）全部绘制点。
    // 只要场上有视觉平民（与 P3 改动无关，是既有行为），该等式必然不成立。
    // 真正要守的是"方向统计覆盖了全部绘制点"，故与绘制点数比较。
    assert(
        movedMap.mapV3EntityDirectionSummary?.total
            === (movedMap.mapV3EntityDrawPointCount ?? movedMap.totalWarEntityCount),
        `V3 direction summary total 与绘制点数不匹配：${JSON.stringify({
            directionTotal: movedMap.mapV3EntityDirectionSummary?.total,
            drawPointCount: movedMap.mapV3EntityDrawPointCount,
            liveEntityCount: movedMap.totalWarEntityCount,
        })}`,
    );
    assert(
        movedMap.mapV3EntitySquadMotionStyle === 'worldbox-squad-micro-formation-shader-v1'
        && (movedMap.mapV3EntitySquadMotionSummary?.active ?? 0) > 0
        && movedMap.mapV3EntitySquadMotionSummary?.shaderDriven === true,
        `V3 squad motion summary 不匹配：${JSON.stringify(movedMap.mapV3EntitySquadMotionSummary)}`,
    );

    await page.screenshot({ path: screenshotPath, fullPage: false });

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Map V3 entity movement smoke passed:\n${JSON.stringify({
        acceptedMissionId,
        actionType,
        assignedEntityId,
        selected: {
            sourceText,
            targetText,
        },
        startSample,
        movedSample,
        movementTrace,
        map: pickMapFields(movedMap),
        screenshotPath,
    }, null, 2)}`);
} finally {
    await browser.close();
}

function findMissionSample(mapState = {}, missionId) {
    return (mapState.mapV3MovingEntitySamples || mapState.totalWarMovingEntitySamples || [])
        .find((sample) => sample.missionId === missionId) || null;
}

function findTrackedEntitySample(mapState = {}, entityId) {
    return (mapState.mapV3TrackedEntitySamples || mapState.totalWarTrackedEntitySamples || [])
        .find((sample) => sample.id === entityId) || null;
}

function findEntitySample(mapState = {}, entityId) {
    return (mapState.mapV3MovingEntitySamples || mapState.totalWarMovingEntitySamples || [])
        .find((sample) => sample.id === entityId) || null;
}

function distanceBetweenSamples(left = {}, right = {}) {
    const longitudeDelta = (right.longitude ?? 0) - (left.longitude ?? 0);
    const latitudeDelta = (right.latitude ?? 0) - (left.latitude ?? 0);
    return Math.hypot(longitudeDelta, latitudeDelta);
}

function expectedFacingOctantTowardTarget(sample = {}, candidate = {}) {
    const targetPosition = mapPositionFromLonLat(candidate.toLongitude, candidate.toLatitude);
    const samplePosition = mapPositionFromLonLat(sample.longitude, sample.latitude);
    if (!targetPosition || !samplePosition) {
        return null;
    }
    const dx = targetPosition.x - samplePosition.x;
    const dy = targetPosition.y - samplePosition.y;
    if (Math.hypot(dx, dy) < 0.000001) {
        return null;
    }
    const radians = Math.atan2(dy, dx);
    const normalized = ((radians % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    return Math.round(normalized / (Math.PI / 4)) % 8;
}

function mapPositionFromLonLat(longitude, latitude) {
    const numericLongitude = Number(longitude);
    const numericLatitude = Number(latitude);
    if (!Number.isFinite(numericLongitude) || !Number.isFinite(numericLatitude)) {
        return null;
    }
    const normalizedLongitude = ((numericLongitude + 180) % 360 + 360) % 360 - 180;
    return {
        x: (normalizedLongitude / 180) * 2,
        y: (Math.max(-90, Math.min(90, numericLatitude)) / 90),
    };
}

function octantDistance(left, right) {
    const delta = Math.abs(Number(left) - Number(right));
    return Math.min(delta, 8 - delta);
}

function pickMapFields(state = {}) {
    return {
        mapRuntime: state.mapRuntime,
        mapV3EntityActionFrameSummary: state.mapV3EntityActionFrameSummary,
        mapV3EntityAnimationSummary: state.mapV3EntityAnimationSummary,
        mapV3EntityDirectionSummary: state.mapV3EntityDirectionSummary,
        mapV3EntitySquadMotionStyle: state.mapV3EntitySquadMotionStyle,
        mapV3EntitySquadMotionSummary: state.mapV3EntitySquadMotionSummary,
        mapV3EntityGlyphAtlas: state.mapV3EntityGlyphAtlas,
        mapV3EntityGlyphAtlasSource: state.mapV3EntityGlyphAtlasSource,
        mapV3EntityGlyphAtlasStatus: state.mapV3EntityGlyphAtlasStatus,
        mapV3EntityLayerDrawCallBudget: state.mapV3EntityLayerDrawCallBudget,
        mapV3EntityMaterialCount: state.mapV3EntityMaterialCount,
        mapV3EntityTextureCount: state.mapV3EntityTextureCount,
        mapV3EntityPositionSourceCounts: state.mapV3EntityPositionSourceCounts,
        mapV3MovingEntitySamples: state.mapV3MovingEntitySamples,
        mapV3TrackedEntitySamples: state.mapV3TrackedEntitySamples,
        rendersTotalWarMarchTrails: state.rendersTotalWarMarchTrails,
        totalWarMarchTrailCount: state.totalWarMarchTrailCount,
        totalWarMissionRouteStyle: state.totalWarMissionRouteStyle,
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
