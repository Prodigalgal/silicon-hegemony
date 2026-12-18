import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

export async function runCivicChecks(page, advanceWizardAndStart) {
    await advanceWizardAndStart(page, { physical: true, configureLiveAi: false });
    const controls = page.getByTestId('pixel-sandbox-command-bar');
    await controls.getByTestId('sandbox-autonomy-goals-btn').click();
    await page.getByTestId('open-strategic-objective-form').click();
    await page.getByTestId('submit-strategic-objective').click();
    const entry = page.getByTestId('autonomy-goal-entry').filter({ hasText: '增建建筑' }).first();
    await entry.waitFor({ timeout: 18_000 });
    const progress = entry.getByTestId('autonomy-goal-progress');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('[data-testid="autonomy-goal-progress"]'))
        .some(node => /增建建筑.*(执行中|实体工地|等待施工材料|等待工人)/.test(node.textContent)), null, { timeout: 35_000 });

    await entry.getByRole('button', { name: '管理' }).click();
    await entry.getByTestId('cancel-autonomy-goal').click();
    const paused = entry.getByTestId('civic-construction-paused');
    await paused.waitFor({ timeout: 12_000 });
    assert.match(await paused.textContent(), /已停工 1 处.*进度保留/);
    assert.match(await progress.textContent(), /已撤回/);
    const path = '.codex/civic-1217';
    await mkdir(path, { recursive: true });
    await page.screenshot({ path: path + '/01-战略工程撤回.png' });

    await entry.getByTestId('resume-civic-work').click();
    await paused.waitFor({ state: 'hidden', timeout: 12_000 });
    const resumed = await progress.textContent();
    assert.match(resumed, /已复工|实体工地|等待施工材料|等待工人/);
    assert.doesNotMatch(resumed, /已撤回/);
    assert.equal(await page.getByRole('alert').filter({ visible: true }).count(), 0);
    await page.screenshot({ path: path + '/02-原工程恢复.png' });
    await page.keyboard.press('Escape');

    const state = await page.evaluate(() => JSON.parse(window.render_map_to_text()));
    assert.ok(state.renderedUnitModels > 0 && state.drawCalls > 0);
    console.log(JSON.stringify({ mapRuntime: state.mapRuntime, renderedUnitModels: state.renderedUnitModels,
        drawCalls: state.drawCalls, resumed, screenshots: [path + '/01-战略工程撤回.png', path + '/02-原工程恢复.png'] }));
}
