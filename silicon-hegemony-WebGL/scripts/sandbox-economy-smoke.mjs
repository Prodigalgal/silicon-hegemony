import assert from 'node:assert/strict';

// BASE_URL points at an already running local game. Always use local rules,
// including on machines that have live AI credentials configured.
export async function runEconomyChecks(page, advanceWizardAndStart) {
    await page.locator('.MuiChip-root').filter({ hasText: /^4$/ }).first().click();
    await advanceWizardAndStart(page, { physical: true, configureLiveAi: false });
    await page.waitForFunction(() => window.render_map_to_text
        && JSON.parse(window.render_map_to_text()).cargoPhysics === 'rapier', null, { timeout: 16000 });
    const control = value => page.locator('button[value="' + value + '"]').first();
    await control('4').click();
    await page.waitForFunction(() => {
        const state = JSON.parse(window.render_game_to_text());
        return state.simulationSpeed === 4 && state.economySummary?.lastTickAtMs >= 20000;
    }, null, { timeout: 55000 });
    await control('pause').click();
    await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).isPaused);
    const report = await page.evaluate(() => {
        const { simulationTimeMs, economySummary } = JSON.parse(window.render_game_to_text());
        const { renderedUnitModels, drawCalls, cargoPhysics } = JSON.parse(window.render_map_to_text());
        return {
            simulationTimeMs, renderedUnitModels, drawCalls, cargoPhysics,
            factions: economySummary.factionCount, towns: economySummary.settlementCount,
            foodShortages: economySummary.shortageCountsByResource?.food ?? 0,
            lastTick: economySummary.lastTickAtMs,
        };
    });
    assert.equal(report.factions, 4);
    assert.ok(report.towns >= 4 && report.renderedUnitModels > 0 && report.drawCalls > 0);
    assert.equal(report.foodShortages, 0);
    await control('1').click();
    await page.waitForFunction(pausedAt => {
        const state = JSON.parse(window.render_game_to_text());
        return !state.isPaused && state.simulationSpeed === 1 && state.simulationTimeMs > pausedAt + 500;
    }, report.simulationTimeMs, { timeout: 14000 });
    console.log(JSON.stringify({ ...report, resumed: true }));
}
