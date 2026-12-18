import { FIELD_COVER_FIRE_PHASES } from '@silicon-hegemony/core/game/battlefield/fieldCoverProfiles.js';
import { autonomyLabel } from './autonomyGoalText.js';

const COVER_PHASE_LABELS = {
    [FIELD_COVER_FIRE_PHASES.COVERED]: ['贴伏掩体', 'In cover'],
    [FIELD_COVER_FIRE_PHASES.PEEKING]: ['探身瞄准', 'Peeking to aim'],
    [FIELD_COVER_FIRE_PHASES.EXPOSED]: ['刚完成射击', 'Fired from cover'],
    [FIELD_COVER_FIRE_PHASES.SUPPRESSED]: ['受压停火', 'Pinned under fire'],
};

const COVER_WORK_LABELS = {
    queued: ['等候施工', 'Queued'],
    constructing: ['正在施工', 'Under construction'],
    completed: ['工事完工', 'Complete'],
    waiting_funds: ['等待军费', 'Awaiting funds'],
    cover_budget_exhausted: ['工事预算不足', 'Fortification budget exhausted'],
    waiting_materials: ['等待建材', 'Awaiting materials'],
    waiting_builder: ['等待工兵或工人', 'Awaiting a builder'],
    nearby_work: ['附近已有工事在建', 'Nearby work underway'],
    blocked_position: ['缺少可施工位置', 'No buildable position'],
    lost: ['工事已失效', 'Fortification lost'],
    cancelled: ['施工请求已撤销', 'Request cancelled'],
};

const MATERIAL_ORDER_LABELS = {
    waiting: ['等待仓库补料', 'Awaiting warehouse stock'],
    reserving: ['正在预留建材', 'Reserving materials'],
    reserved: ['已预留，前往仓库', 'Reserved, heading to warehouse'],
    loaded: ['已领料，前往工地', 'Loaded, heading to worksite'],
    committing: ['交付工地', 'Delivering to worksite'],
    returning: ['带料返仓', 'Returning materials'],
    releasing: ['正在归还建材', 'Releasing materials'],
};

export function getUnitTacticalStatusRows(unit, isEn, includeOrders = false) {
    const language = isEn ? 1 : 0;
    const rows = [];
    const add = (label, value) => {
        if (value) rows.push({ label: label[language], value: value[language] });
    };
    add(['掩体动作', 'Cover'], COVER_PHASE_LABELS[unit.coverFirePhase]);
    const post = unit.garrisonPost;
    if (post?.coverShortage) add(['岗位', 'Post'], ['缺少掩护', 'Needs cover']);
    else if (post?.reinforcedAtSec != null) add(['岗位', 'Post'], ['预备队补位', 'Reinforced from reserve']);
    add(['工事', 'Fortification'], COVER_WORK_LABELS[post?.coverWorkStatus]);
    add(['建材', 'Materials'], MATERIAL_ORDER_LABELS[unit.workMaterialOrder?.status]);
    if (includeOrders) {
        const task = unit.taskStatus;
        if (task?.goalId) rows.push({ label: isEn ? 'Objective' : '所属目标', value: autonomyLabel(task.task, isEn) });
        if (task?.action && task.action !== 'use_cover') rows.push({ label: isEn ? 'Action' : '当前动作', value: autonomyLabel(task.action, isEn) });
        if (task?.blockedReason) rows.push({ label: isEn ? 'Waiting for' : '当前受阻', value: autonomyLabel(task.blockedReason, isEn) });
        if (task?.targetLabel) rows.push({ label: isEn ? 'Destination' : '当前去向', value: task.targetLabel });
        else if (task?.targetKind === 'unit') rows.push({ label: isEn ? 'Vehicle' : '维修对象', value: '#' + task.targetId });
        if (task?.resumeSiteId) rows.push({ label: isEn ? 'Work to resume' : '待恢复工地', value: task.resumeSiteLabel ?? task.resumeSiteId });
        const decision = task?.decision;
        if (decision) {
            if (decision.reason !== task.blockedReason) rows.push({ label: decision.current
                ? (isEn ? 'Why' : '选择原因') : (isEn ? 'Last decision' : '最近一次决定'), value: autonomyLabel(decision.reason, isEn), kind: 'civic-decision-reason' });
            if (decision.current && decision.next) rows.push({ label: isEn ? 'Next' : '下一步',
                value: autonomyLabel(decision.next, isEn), kind: 'civic-decision-next' });
            if (decision.current && decision.previousTargetLabel) rows.push({ label: isEn ? 'Previous stop' : '上一个目标',
                value: decision.previousTargetLabel, kind: 'civic-decision-previous' });
        }
    }
    return rows;
}
