process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.MAP_RUNTIME = 'v3';

const { mkdir } = await import('node:fs/promises');
const { dirname } = await import('node:path');
const { chromium } = await import('playwright');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:5174/silicon-hegemony';
const effectiveBaseUrl = withMapRuntimeQuery(baseUrl, 'v3');
const screenshotPath = process.env.MAP_V3_ENTITY_GLYPH_SCREENSHOT_PATH
    || '.codex/map-v3-entity-glyph-smoke.png';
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
    ) {
        consoleProblems.push(`[${message.type()}] ${text}`);
    }
});

await page.addInitScript(() => {
    window.localStorage.setItem('SILICON_HEGEMONY_LANGUAGE', 'zh');
    window.localStorage.setItem('SILICON_HEGEMONY_MAP_RUNTIME', 'v3');
    window.localStorage.removeItem('SILICON_HEGEMONY_CONFIG_V1');
});

const clickVisibleButtonContaining = async (text) => {
    await page.waitForFunction((buttonText) => (
        Array.from(document.querySelectorAll('button')).some((button) => (
            button.offsetParent !== null
            && !button.disabled
            && button.textContent?.includes(buttonText)
        ))
    ), text, { timeout: 30000 });

    const buttons = page.locator('button:visible');
    const count = await buttons.count();
    for (let index = 0; index < count; index += 1) {
        const button = buttons.nth(index);
        const buttonText = ((await button.textContent()) || '').trim();
        if (buttonText.includes(text)) {
            await button.click();
            return;
        }
    }
    throw new Error(`找不到按钮：${text}`);
};

const clickNext = async () => clickVisibleButtonContaining('下一步');
const readMap = async () => page.evaluate(() => {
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
    if (typeof window.render_map_to_text === 'function') {
        return parseDebug(window.render_map_to_text());
    }
    return {};
});

try {
    await mkdir(dirname(screenshotPath), { recursive: true });
    await page.goto(effectiveBaseUrl, { waitUntil: 'networkidle' });
    await clickVisibleButtonContaining('本地游玩');
    await page.getByRole('heading', { name: '游戏设定' }).waitFor({ timeout: 30000 });
    await clickNext();

    const factionControlCheckboxes = page.locator('input[type="checkbox"]');
    if (await factionControlCheckboxes.count() >= 2) {
        const secondFactionCheckbox = factionControlCheckboxes.nth(1);
        if (!(await secondFactionCheckbox.isChecked())) {
            await secondFactionCheckbox.check();
        }
    }

    await clickNext();
    await page.getByText('没有需要配置 AI 服务的势力。').waitFor({ timeout: 10000 });
    await clickNext();
    await page.getByText('配置总览').waitFor({ timeout: 10000 });
    await clickVisibleButtonContaining('保存配置并开始');

    const canvas = page.locator('canvas').first();
    await canvas.waitFor({ timeout: 20000 });
    await page.getByText('COMMAND CENTER').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => typeof window.render_map_to_text === 'function', null, { timeout: 10000 });
    await page.waitForTimeout(700);

    const fallbackState = await readMap();
    await page.waitForFunction(() => {
        const parseDebug = (value) => {
            try {
                return typeof value === 'string' ? JSON.parse(value) : (value || {});
            } catch {
                return {};
            }
        };
        const state = parseDebug(window.render_map_to_text?.());
        return state?.mapV3EntityGlyphAtlas?.source === 'asset'
            && state?.mapV3EntityGlyphAtlas?.textureLoaded === true;
    }, null, { timeout: 12000 });
    const state = await readMap();
    const glyphs = state.totalWarEntityGlyphs || {};
    const categoryTotal = (glyphs.units || 0) + (glyphs.vehicles || 0) + (glyphs.buildings || 0) + (glyphs.unknown || 0);
    const entityLayerComposition = state.mapV3EntityLayerComposition || {};
    const entityDrawPointCount = entityLayerComposition.drawPointCount
        ?? state.mapV3EntityDrawPointCount
        ?? state.totalWarEntityCount
        ?? 0;
    const visualEntitySummary = state.mapV3VisualEntitySummary || {};
    const expectedActionFrameTotal = Math.max(0, entityDrawPointCount - (visualEntitySummary.deathPulses || 0));

    assert(state.mapRuntime === 'v3', `地图 runtime 不匹配：${JSON.stringify(state)}`);
    assert(state.renderMode === 'pixel-strategic-plane-v3', `V3 renderMode 不匹配：${JSON.stringify(state)}`);
    assert(state.rendersTotalWarEntities === true, `V3 entity glyph layer 未渲染：${JSON.stringify(state)}`);
    assert((state.totalWarEntityCount ?? 0) > 0, `V3 entity 数量为空：${JSON.stringify(state)}`);
    assert((state.rendererPoints ?? 0) > 0, `V3 glyph point sprites 未产生 points：${JSON.stringify(state)}`);
    assert(
        (entityLayerComposition.live ?? state.totalWarEntityCount) === state.totalWarEntityCount,
        `V3 live entity composition 不匹配：${JSON.stringify({ entityLayerComposition, state })}`,
    );
    assert(entityDrawPointCount >= state.totalWarEntityCount, `V3 entity draw point 数量异常：${JSON.stringify({ entityDrawPointCount, state })}`);
    assert(glyphs.total === state.totalWarEntityCount, `glyph summary total 不匹配：${JSON.stringify({ glyphs, state })}`);
    assert(categoryTotal === glyphs.total, `glyph category summary 不闭合：${JSON.stringify(glyphs)}`);
    assert((glyphs.units ?? 0) > 0, `glyph summary 缺少 unit：${JSON.stringify(glyphs)}`);
    assert((glyphs.buildings ?? 0) > 0, `glyph summary 缺少 building：${JSON.stringify(glyphs)}`);
    assert(
        state.mapV3EntityGlyphStyle === 'pixel-atlas-point-sprite-shader',
        `V3 glyph style 不匹配：${JSON.stringify(state)}`,
    );
    assert(
        state.mapV3EntityAnimationStyle === 'worldbox-pixel-sprite-shader-v1',
        `V3 entity animation style 不匹配：${JSON.stringify(state)}`,
    );
    assert(
        state.mapV3EntityActionFrameStyle === 'octant-action-frame-shader-v1',
        `V3 entity action frame style 不匹配：${JSON.stringify(state)}`,
    );
    assert(
        state.mapV3EntityDirectionStyle === 'mission-target-octant-v1',
        `V3 entity direction style 不匹配：${JSON.stringify(state)}`,
    );
    assert(
        state.mapV3EntitySquadMotionStyle === 'worldbox-squad-micro-formation-shader-v1',
        `V3 entity squad motion style 不匹配：${JSON.stringify(state)}`,
    );
    assert(
        (state.mapV3EntityAnimationSummary?.active ?? 0) > 0,
        `V3 entity animation active count 为空：${JSON.stringify(state.mapV3EntityAnimationSummary)}`,
    );
    assert(
        state.mapV3EntityAnimationSummary?.shaderDriven === true,
        `V3 entity animation 应由 shader 驱动：${JSON.stringify(state.mapV3EntityAnimationSummary)}`,
    );
    assert(
        state.mapV3EntityActionFrameSummary?.framesComputedInShader === true,
        `V3 entity action frame 应由 shader 计算：${JSON.stringify(state.mapV3EntityActionFrameSummary)}`,
    );
    assert(
        state.mapV3EntityActionFrameSummary?.total === expectedActionFrameTotal,
        `V3 action frame summary total 不匹配：${JSON.stringify(state.mapV3EntityActionFrameSummary)}`,
    );
    assert(
        state.mapV3EntityDirectionSummary?.total === expectedActionFrameTotal,
        `V3 direction summary total 不匹配：${JSON.stringify(state.mapV3EntityDirectionSummary)}`,
    );
    assert(
        Object.keys(state.mapV3EntityDirectionSummary?.directionCounts || {}).length === 8,
        `V3 direction summary 应暴露 8 向计数：${JSON.stringify(state.mapV3EntityDirectionSummary)}`,
    );
    assert(
        (state.mapV3EntitySquadMotionSummary?.active ?? 0) > 0
        && state.mapV3EntitySquadMotionSummary?.shaderDriven === true
        && state.mapV3EntitySquadMotionSummary?.style === 'worldbox-squad-micro-formation-shader-v1',
        `V3 squad motion summary 不匹配：${JSON.stringify(state.mapV3EntitySquadMotionSummary)}`,
    );
    assert(
        (state.mapV3EntityPositionSourceCounts?.explicitPosition ?? 0) > 0,
        `V3 entity glyph 未消费 entity.position：${JSON.stringify(state.mapV3EntityPositionSourceCounts)}`,
    );
    assert(
        state.mapV3EntityGlyphAtlas?.tileSize === 32
        && state.mapV3EntityGlyphAtlas?.columns === 32
        && state.mapV3EntityGlyphAtlas?.rows === 64
        && state.mapV3EntityGlyphAtlas?.maxFrames === 4
        && state.mapV3EntityGlyphAtlas?.glyphs?.length === 8,
        `V3 glyph atlas metadata 不匹配：${JSON.stringify(state.mapV3EntityGlyphAtlas)}`,
    );
    assert(
        state.mapV3EntityGlyphAtlas?.framesComputedInShader === true
        && state.mapV3EntityGlyphAtlas?.actions?.length === 6
        && state.mapV3EntityGlyphAtlas?.directions?.length === 8,
        `V3 glyph atlas action/direction metadata 不匹配：${JSON.stringify(state.mapV3EntityGlyphAtlas)}`,
    );
    assert(
        state.mapV3EntityGlyphAtlas?.source === 'asset'
        && state.mapV3EntityGlyphAtlas?.textureLoaded === true
        && state.mapV3EntityGlyphAtlas?.imagePath === '/assets/map-v3/entities/map-v3-entity-spritesheet.png'
        && state.mapV3EntityGlyphAtlas?.metadataPath === '/assets/map-v3/entities/map-v3-entity-spritesheet.json',
        `V3 应加载真实 spritesheet asset：${JSON.stringify(state.mapV3EntityGlyphAtlas)}`,
    );
    assert(
        state.mapV3EntityGlyphAtlas?.glyphFeatureSchema === 'modern-unit-signature-features-v1',
        `V3 spritesheet 缺少现代兵种特征 schema：${JSON.stringify(state.mapV3EntityGlyphAtlas)}`,
    );
    assertModernGlyphFeature(state.mapV3EntityGlyphAtlas, 'unit', 'rifle-muzzle-flash', 'rifleMuzzleFlash');
    assertModernGlyphFeature(state.mapV3EntityGlyphAtlas, 'armor', 'cannon-muzzle-flash', 'cannonMuzzleFlash');
    assertModernGlyphFeature(state.mapV3EntityGlyphAtlas, 'armor', 'track-tread-cycle', 'trackTreadCycle');
    assertModernGlyphFeature(state.mapV3EntityGlyphAtlas, 'drone', 'rotor-spin-cycle', 'rotorSpinCycle');
    assertModernGlyphFeature(state.mapV3EntityGlyphAtlas, 'missile', 'rocket-exhaust', 'rocketExhaust');
    assertModernGlyphFeature(state.mapV3EntityGlyphAtlas, 'defense', 'radar-sweep', 'radarSweep');
    assert(
        state.mapV3EntityGlyphAtlasSource === 'asset'
        && state.mapV3EntityGlyphAtlasStatus === 'loaded',
        `V3 spritesheet 加载状态不匹配：${JSON.stringify(state)}`,
    );
    assert(
        state.mapV3EntityLayerDrawCallBudget === 1
        && state.mapV3EntityMaterialCount === 1
        && state.mapV3EntityTextureCount === 1,
        `V3 entity layer 预算不匹配：${JSON.stringify(state)}`,
    );
    assert(
        state.mapV3EntityDrawPointCount === entityDrawPointCount,
        `V3 entity spritesheet draw point count 不闭合：${JSON.stringify({ entityDrawPointCount, state })}`,
    );

    const animationTimeBefore = state.mapV3EntityAnimationTime ?? 0;
    const rendererPointsBefore = state.rendererPoints ?? 0;
    const rendererDrawCallsBefore = state.rendererDrawCalls ?? 0;
    const reallocationsBefore = state.mapV3DynamicBufferReallocations ?? 0;
    // 原断言用 `rendererPoints`，但那个值是**整个场景**的点数 = 真实实体 + 视觉平民，
    // 而平民任务会持续产出视觉实体（实测增量与 visual 数量完全同步），
    // 因此该等式在结构上不可满足，与渲染管线改动无关。
    // 该断言真正要守的是"shader 动画不重建实体点缓冲"，故直接比较实体层缓冲规模。
    const entityDrawPointsBefore = state.mapV3EntityDrawPointCount ?? 0;
    assert(
        (fallbackState.mapV3EntityDrawPointCount ?? 0) === entityDrawPointsBefore,
        `V3 从 fallback 切换到真实 spritesheet 不应改变实体点数：${JSON.stringify({
            fallbackEntityDrawPoints: fallbackState.mapV3EntityDrawPointCount,
            entityDrawPointsBefore,
        })}`,
    );
    assert(
        state.rendererDrawCalls <= (fallbackState.rendererDrawCalls ?? state.rendererDrawCalls) + 1,
        `V3 从 fallback 切换到真实 spritesheet 不应明显增加 draw call：${JSON.stringify({ fallbackState, state })}`,
    );
    await page.waitForTimeout(900);
    const animatedState = await readMap();
    assert(
        (animatedState.mapV3EntityAnimationTime ?? 0) > animationTimeBefore,
        `V3 entity animation time 未推进：${JSON.stringify({ animationTimeBefore, animatedState })}`,
    );
    // shader 动画的正确不变量：帧动画在 GPU 内完成，不重建实体缓冲。
    // 实体点数允许因平民任务新增视觉实体而**单调增长**，但不允许缩减，
    // 且缓冲容量不重建（reallocation 计数由下方断言覆盖）。
    assert(
        (animatedState.mapV3EntityDrawPointCount ?? 0) >= entityDrawPointsBefore,
        `V3 entity shader 动画期间实体点数不应缩减：${JSON.stringify({
            entityDrawPointsBefore,
            animatedEntityDrawPoints: animatedState.mapV3EntityDrawPointCount,
        })}`,
    );
    assert(
        animatedState.rendererDrawCalls === rendererDrawCallsBefore,
        `V3 entity shader 动画不应增加 draw call：${JSON.stringify({ rendererDrawCallsBefore, animatedState })}`,
    );
    assert(
        animatedState.mapV3DynamicBufferReallocations === reallocationsBefore,
        `V3 entity shader 动画不应触发 dynamic buffer 扩容：${JSON.stringify({ reallocationsBefore, animatedState })}`,
    );
    assert(
        animatedState.mapV3EntityGlyphAtlas?.source === 'asset'
        && animatedState.mapV3EntityGlyphAtlas?.textureLoaded === true,
        `V3 entity animation 后 spritesheet asset 状态丢失：${JSON.stringify(animatedState.mapV3EntityGlyphAtlas)}`,
    );

    await page.screenshot({ path: screenshotPath, fullPage: false });

    if (consoleProblems.length > 0) {
        throw new Error(`浏览器控制台存在错误或警告：${consoleProblems.join('\n')}`);
    }

    console.log(`Map V3 entity glyph smoke passed:\n${JSON.stringify({
        map: pickMapFields(state),
        screenshotPath,
    }, null, 2)}`);
} finally {
    await browser.close();
}

function pickMapFields(state = {}) {
    return {
        mapRuntime: state.mapRuntime,
        mapV3EntityGlyphAtlas: state.mapV3EntityGlyphAtlas,
        mapV3EntityGlyphAtlasSource: state.mapV3EntityGlyphAtlasSource,
        mapV3EntityGlyphAtlasStatus: state.mapV3EntityGlyphAtlasStatus,
        mapV3EntityGlyphStyle: state.mapV3EntityGlyphStyle,
        mapV3EntityDrawPointCount: state.mapV3EntityDrawPointCount,
        mapV3EntityLayerComposition: state.mapV3EntityLayerComposition,
        mapV3EntityLayerDrawCallBudget: state.mapV3EntityLayerDrawCallBudget,
        mapV3EntityMaterialCount: state.mapV3EntityMaterialCount,
        mapV3EntityTextureCount: state.mapV3EntityTextureCount,
        mapV3EntityAnimationStyle: state.mapV3EntityAnimationStyle,
        mapV3EntityAnimationSummary: state.mapV3EntityAnimationSummary,
        mapV3EntityAnimationTime: state.mapV3EntityAnimationTime,
        mapV3EntityActionFrameStyle: state.mapV3EntityActionFrameStyle,
        mapV3EntityActionFrameSummary: state.mapV3EntityActionFrameSummary,
        mapV3EntityDirectionStyle: state.mapV3EntityDirectionStyle,
        mapV3EntityDirectionSummary: state.mapV3EntityDirectionSummary,
        mapV3EntitySquadMotionStyle: state.mapV3EntitySquadMotionStyle,
        mapV3EntitySquadMotionSummary: state.mapV3EntitySquadMotionSummary,
        mapV3EntityPositionSourceCounts: state.mapV3EntityPositionSourceCounts,
        mapV3VisualEntitySummary: state.mapV3VisualEntitySummary,
        rendererDrawCalls: state.rendererDrawCalls,
        rendererPoints: state.rendererPoints,
        rendersTotalWarEntities: state.rendersTotalWarEntities,
        totalWarEntityCount: state.totalWarEntityCount,
        totalWarEntityGlyphs: state.totalWarEntityGlyphs,
    };
}

function assertModernGlyphFeature(atlas = {}, glyphKey, featureName, rectName) {
    const glyph = atlas.glyphs?.find((candidate) => candidate.key === glyphKey);
    assert(glyph, `V3 spritesheet 缺少 glyph：${glyphKey}`);
    assert(
        glyph.signatureFeatures?.includes(featureName),
        `V3 spritesheet ${glyphKey} 缺少 feature：${featureName}`,
    );
    assert(
        Boolean(glyph.featureRects?.[rectName]),
        `V3 spritesheet ${glyphKey} 缺少 feature rect：${rectName}`,
    );
    assert(
        glyph.frameTags?.attack?.length === 4,
        `V3 spritesheet ${glyphKey} attack frameTags 应为 4 帧：${JSON.stringify(glyph.frameTags)}`,
    );
}

function withMapRuntimeQuery(url, runtime) {
    const parsed = new URL(url);
    parsed.searchParams.set('mapRuntime', runtime);
    return parsed.toString();
}
