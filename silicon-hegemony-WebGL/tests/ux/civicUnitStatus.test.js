import test from 'node:test';
import assert from 'node:assert/strict';
import { getUnitTacticalStatusRows } from '../../src/components/hud/unitTacticalStatus.js';

test('己方单位显示实际目的地、改派原因和后续动作，其他势力不显示工单', () => {
    const unit = { taskStatus: {
        task: 'build_structures', goalId: 'goal:1', action: 'haul_materials', targetLabel: '新仓库',
        decision: { reason: 'civic_order_withdrawn', next: 'deliver_existing_batch',
            previousTargetLabel: '原工地', current: true },
    } };
    assert.deepEqual(getUnitTacticalStatusRows(unit, false, false), []);
    const rows = getUnitTacticalStatusRows(unit, false, true);
    assert.equal(rows.find(row => row.label === '当前去向')?.value, '新仓库');
    assert.equal(rows.find(row => row.kind === 'civic-decision-reason')?.value, '原工程目标已撤回');
    assert.equal(rows.find(row => row.kind === 'civic-decision-next')?.value, '转送手上这批建材，不重复领料');
    assert.equal(rows.find(row => row.kind === 'civic-decision-previous')?.value, '原工地');
    unit.taskStatus.decision.current = false;
    const english = getUnitTacticalStatusRows(unit, true, true);
    assert.equal(english.find(row => row.kind === 'civic-decision-reason').label, 'Last decision');
    assert.equal(english.some(row => row.kind === 'civic-decision-next'), false);
});

test('loaded route failure describes what happened in both languages', () => {
    const unit = {taskStatus: {action:'haul_materials', decision:{reason:'loaded_work_approach_stalled',
        next:'deliver_existing_batch', current:true}}};
    const row = english => getUnitTacticalStatusRows(unit,english,true).find(r=>r.kind==='civic-decision-reason');
    assert.match(row(false).value,/已取料.*原工地/);
    assert.match(row(true).value,/Materials collected.*after replanning/);
});

test('同一原因不会在阻塞与决定中重复显示', () => {
    const rows = getUnitTacticalStatusRows({ taskStatus: { action: 'site_work', blockedReason: 'waiting_work_face',
        decision: { reason: 'waiting_work_face', next: 'wait_for_open_work_face', current: true } } }, false, true);
    assert.equal(rows.filter(row => row.value === '合适的工位被占或不可达').length, 1);
    assert.equal(rows.find(row => row.kind === 'civic-decision-next').value, '等待附近工位腾出');
});
