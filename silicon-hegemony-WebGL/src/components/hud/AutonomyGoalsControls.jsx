import { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Box, Button, Dialog, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { autonomyLabel } from './autonomyGoalText.js';
import { civicPrerequisiteLabel } from './civicPrerequisiteLabels.js';
import { StrategicGoalForm } from './StrategicGoalForm.jsx';
import { resumableCivicSites } from '@silicon-hegemony/core/game/battlefield/autonomy/civicWorkPolicy.js';
import { RETUNABLE_CIVIL_OUTPUTS } from '@silicon-hegemony/core/game/battlefield/autonomy/productionObjectives.js';
import { usesStrategicCommand } from '@silicon-hegemony/core/game/battlefield/autonomy/strategicCommandPolicy.js';

const active = goal => goal.status === 'active' || goal.status === 'blocked';
const empty = Object.freeze([]);
const goalAction = fields => ({ type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
    requestId: globalThis.crypto?.randomUUID?.() ?? `goal-${Date.now()}-${Math.random().toString(36).slice(2)}`, ...fields });

async function sendGoal(dispatch, factionId, fields, fallback) {
    const result = await dispatch(submitPlayerOperations({ factionId, actions: [goalAction(fields)] }));
    const feedback = result.payload?.playerOperationFeedback;
    return feedback?.rejectedReasons?.[0] ?? (submitPlayerOperations.rejected.match(result) ? fallback : '');
}

function GoalProgress({ goal, english, pausedSites = 0 }) {
    const { t } = useI18n();
    const scopedRegions = useSelector(state => state.game?.game?.territories);
    const freight = goal.freight;
    let progress;
    if (pausedSites > 0 && goal.count) {
        progress = `${goal.completedCount ?? 0}/${goal.count}`;
    } else if (['hold_line', 'hold_region', 'patrol_region'].includes(goal.kind)) {
        progress = `${Math.floor(goal.heldSeconds ?? 0)}/${goal.holdSeconds} ${english ? 'seconds held' : '秒守备'}`;
    } else if (goal.kind === 'restore_settlement') {
        progress = `${english ? 'Food' : '口粮'} ${Math.floor(goal.foodStock ?? 0)}/${goal.foodTarget}`;
    } else if (goal.kind === 'production_target') {
        progress = `${t(`resources.${goal.resourceType}`)} ${goal.observedOutput ?? 0}/${goal.targetOutput} ${english ? 'per cycle' : '每周期'}`;
    } else if (goal.kind === 'stockpile_target') {
        progress = `${t(`resources.${goal.resourceType}`)} ${goal.currentStock ?? 0}/${goal.stockTarget}`;
    } else if (goal.count) {
        progress = `${goal.completedCount ?? 0}/${goal.count}${goal.pendingCount > 0 ? ` · ${english ? 'Underway' : '执行中'} ${goal.pendingCount}` : ''}`;
    }
    return <Stack spacing={0.2}>
        <Typography data-testid="autonomy-goal-progress" variant="body2">
            {autonomyLabel(goal.kind, english)}{progress ? ` · ${progress}` : ''} · {autonomyLabel(goal.reason, english)}
        </Typography>
        {goal.missingPrerequisites?.length > 0 && <Typography variant="caption" data-testid="civic-goal-prerequisites">
            {goal.missingPrerequisites.map(row => {
                const region = scopedRegions?.[row.regionId];
                const place = english ? region?.enName ?? region?.name : region?.name;
                return (place ? place + (english ? ': ' : '：') : '') + civicPrerequisiteLabel(row, english);
            }).join(english ? '; ' : '；')}
        </Typography>}
        {pausedSites > 0 && <Typography variant="caption" data-testid="civic-construction-paused">
            {english ? `Paused worksites: ${pausedSites}. Progress is kept; no new deliveries.`
                : `已停工 ${pausedSites} 处。施工进度保留，不再发起新送货。`}
        </Typography>}
        {(goal.moneyUsed > 0 || goal.cargoUsed > 0) && <Typography variant="caption">
            {english ? 'Funds' : '资金'} {goal.moneyUsed}/{goal.moneyBudget} · {english ? 'Material allocation' : '物资分配'} {goal.cargoUsed}/{goal.cargoBudget}
        </Typography>}
        {freight && (
            <Typography variant="caption" data-testid="autonomy-freight-progress">
                {english ? 'Freight transfer' : '物资接驳'} {freight.completedLegs}/{freight.totalLegs}
                {' · '}{freight.amount} {english ? 'units' : '单位'}
                {' · '}{autonomyLabel(freight.stage, english)}
            </Typography>
        )}
    </Stack>;
}

function GoalEditor({ goal, english, onSend }) {
    const [cargoBudget, setCargoBudget] = useState(goal.cargoBudget);
    const [moneyBudget, setMoneyBudget] = useState(goal.moneyBudget);
    const [priority, setPriority] = useState(goal.priority);
    const [holdSeconds, setHoldSeconds] = useState(goal.holdSeconds);
    const [deadlineSeconds, setDeadlineSeconds] = useState(goal.deadlineSeconds ?? '');
    const [foodTarget, setFoodTarget] = useState(goal.foodTarget);
    const [count, setCount] = useState(goal.count ?? '');
    const canRetune = goal.kind === 'production_target' && RETUNABLE_CIVIL_OUTPUTS.includes(goal.resourceType);
    const [output, setOutput] = useState(goal.targetOutput ?? '');
    return (
        <Stack component="form" spacing={1} onSubmit={(event) => {
            event.preventDefault();
            onSend({ goalId: goal.id, expectedRevision: goal.revision ?? 1, priority: Number(priority), cargoBudget: Number(cargoBudget),
                moneyBudget: Number(moneyBudget),
                ...(['hold_line', 'hold_region', 'patrol_region'].includes(goal.kind) ? { holdSeconds:Number(holdSeconds) } : {}),
                ...(canRetune && output !== '' && Number(output) !== goal.targetOutput ? { targetOutput:Number(output) } : {}),
                ...(deadlineSeconds !== '' ? { deadlineSeconds: Number(deadlineSeconds) } : {}),
                ...(goal.count ? { count: Number(count) } : {}),
                ...(goal.kind === 'restore_settlement' ? { foodTarget:Number(foodTarget) } : {}) });
        }}>
            <Stack direction="row" gap={1} flexWrap="wrap">
                <TextField required size="small" type="number" label={english ? 'Cargo limit' : '调拨额度'}
                    value={cargoBudget} inputProps={{ min: goal.cargoUsed, max: 100_000 }} onChange={e => setCargoBudget(e.target.value)} />
                <TextField select size="small" label={english ? 'Priority' : '优先级'} value={priority} onChange={e => setPriority(e.target.value)}>
                    <MenuItem value={1}>{english ? 'Low' : '低'}</MenuItem>
                    <MenuItem value={2}>{english ? 'Normal' : '普通'}</MenuItem>
                    <MenuItem value={3}>{english ? 'High' : '高'}</MenuItem>
                </TextField>
                <TextField size="small" type="number" label={english ? 'Time limit (seconds)' : '总时限（秒）'}
                    value={deadlineSeconds} inputProps={{ min: 5, max: 7200 }} onChange={e => setDeadlineSeconds(e.target.value)} />
                <TextField required size="small" type="number" label={english ? 'Funds limit' : '资金上限'}
                    value={moneyBudget} inputProps={{ min: goal.moneyUsed, max: 100_000 }} onChange={e => setMoneyBudget(e.target.value)} />
                {goal.count && <TextField required size="small" type="number" label={english ? 'Quantity' : '数量'}
                    value={count} inputProps={{ min: Math.max(1, (goal.completedCount ?? 0) + (goal.pendingCount ?? 0)), max: 30 }} onChange={e => setCount(e.target.value)} />}
                {['hold_line', 'hold_region', 'patrol_region'].includes(goal.kind) && <>
                    <TextField required size="small" type="number" label={english ? 'Seconds to hold' : '守备秒数'}
                        value={holdSeconds} inputProps={{ min: 1, max: deadlineSeconds || 7200 }} onChange={e => setHoldSeconds(e.target.value)} />
                </>}
                {canRetune && <TextField required size="small" type="number" label={english ? 'New output per cycle' : '新每周期产量'}
                   value={output} inputProps={{min:0,max:100000,step:'0.01'}} onChange={e=>setOutput(e.target.value)} />}
                {goal.kind === 'restore_settlement' && <TextField required size="small" type="number" label={english ? 'Food stock target' : '口粮库存目标'}
                    value={foodTarget} inputProps={{ min: 1, max: 1000 }} onChange={e => setFoodTarget(e.target.value)} />}
            </Stack>
            <Stack direction="row" gap={1}>
                <Button type="submit" size="small">{english ? 'Save settings' : '更新目标'}</Button>
                <Button size="small" color="warning" data-testid="cancel-autonomy-goal" onClick={() => onSend({ operation: 'cancel', goalId: goal.id, expectedRevision: goal.revision ?? 1 })}>
                    {english ? 'Cancel objective' : '撤回目标'}
                </Button>
            </Stack>
        </Stack>
    );
}

export function AutonomyGoalsMenu({ factionId, style, initialTerritoryId }) {
    const { language } = useI18n();
    const english = language === 'en';
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [creating, setCreating] = useState(Boolean(initialTerritoryId));
    const dispatch = useDispatch();
    const strategic = useSelector(state => usesStrategicCommand(state.game?.game));
    const snapshot = useSelector(state => state.game?.game?.battlefieldSummary?.autonomyGoals) ?? empty;
    const sites = useSelector(state => state.game?.game?.worldSites?.byId);
    const goals = snapshot.filter(goal => goal.factionId === factionId).reverse();
    const send = async (fields) => {
        setBusy(true);
        try {
            const rejection = await sendGoal(dispatch, factionId, fields, english ? 'Objective could not be updated' : '目标更新失败');
            setError(rejection);
            if (!rejection && !fields.goalId) setCreating(false);
        } finally {
            setBusy(false);
        }
    };
    return <>
        <button type="button" style={style} data-testid={initialTerritoryId ? 'territory-strategic-goals-btn' : 'sandbox-autonomy-goals-btn'} onClick={() => setOpen(true)}>
            {strategic ? (english ? 'Strategic command' : '战略指挥') : (english ? 'Objectives' : '目标')} · {goals.filter(active).length}
        </button>
        <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
            <DialogTitle>{english ? 'Faction objectives' : '势力目标'}</DialogTitle>
            <DialogContent>
                {error && <Typography role="alert" color="error">{error}</Typography>}
                {strategic && (creating
                    ? <StrategicGoalForm factionId={factionId} initialTerritoryId={initialTerritoryId} english={english} onSubmit={send} busy={busy} />
                    : <Button onClick={() => setCreating(true)} data-testid="open-strategic-objective-form">{english ? 'New objective' : '新建战略目标'}</Button>)}
                {!strategic && !goals.length && <Typography>{english ? 'Draw a defensive line or set a goal for a town.' : '可在地图画防线，或在己方城镇设置恢复目标。'}</Typography>}
                {goals.map(goal => {
                    const pausedSites = resumableCivicSites(goal, sites).length;
                    return <Box key={goal.id} sx={{ my: 1.2 }} data-testid="autonomy-goal-entry">
                        <GoalProgress goal={goal} english={english} pausedSites={pausedSites} />
                        {goal.territoryId && <Typography variant="caption">{goal.territoryId}</Typography>}
                        {active(goal) && (selected === goal.id
                            ? <GoalEditor key={goal.id} goal={goal} english={english} onSend={send} />
                            : <Button size="small" onClick={() => setSelected(goal.id)}>{english ? 'Manage' : '管理'}</Button>)}
                        {goal.missingPrerequisites?.length > 0 && <Typography variant="caption" data-testid="civic-goal-prerequisites">
            {goal.missingPrerequisites.map(row => {
                const region = scopedRegions?.[row.regionId];
                const place = english ? region?.enName ?? region?.name : region?.name;
                return (place ? place + (english ? ': ' : '：') : '') + civicPrerequisiteLabel(row, english);
            }).join(english ? '; ' : '；')}
        </Typography>}
        {pausedSites > 0 && <Button size="small" disabled={busy} data-testid="resume-civic-work"
                            onClick={() => send({ operation: 'resume', goalId: goal.id, expectedRevision: goal.revision ?? 1 })}>
                            {english ? 'Resume construction' : '恢复施工'}
                        </Button>}
                    </Box>;
                })}
            </DialogContent>
        </Dialog>
    </>;
}

export function SettlementGoalControl({ territoryId, factionId, worldSites }) {
    const { language } = useI18n();
    const english = language === 'en';
    const [open, setOpen] = useState(false);
    const [siteId, setSiteId] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const dispatch = useDispatch();
    const strategic = useSelector(state => usesStrategicCommand(state.game?.game));
    const goals = useSelector(state => state.game?.game?.battlefieldSummary?.autonomyGoals) ?? empty;
    const settlementId = useSelector(state => state.game?.game?.totalWarSandbox?.settlements?.byTerritoryId?.[territoryId]);
    if (strategic) return <AutonomyGoalsMenu factionId={factionId} initialTerritoryId={territoryId} />;
    if (!settlementId) return null;
    const goal = goals.find(item => item.territoryId === territoryId && item.factionId === factionId && active(item));
    const candidates = Object.values(worldSites?.byId ?? {}).filter(site => site.regionId === territoryId
        && site.ownerFactionId === factionId && site.status === 'constructing');
    const currentSite = candidates.some(site => site.id === siteId) ? siteId : '';
    const send = async () => {
        setBusy(true);
        try {
            const rejection = await sendGoal(dispatch, factionId, { kind: 'restore_settlement', territoryId, siteId: currentSite || null },
                english ? 'Objective could not be assigned' : '城镇恢复目标下达失败');
            setError(rejection);
            if (!rejection) setOpen(false);
        } finally {
            setBusy(false);
        }
    };
    return <Stack spacing={0.6} sx={{ mb: 1, alignItems: 'flex-start' }}>
        {error && <Typography role="alert" color="error">{error}</Typography>}
        {goal ? <GoalProgress goal={goal} english={english} /> : <>
            <Button size="small" variant="outlined" data-testid="settlement-goal-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
                {english ? 'Restore settlement' : '恢复城镇供给'}
            </Button>
            {open && <>
                <TextField size="small" select label={english ? 'Finish worksite' : '同时完成工程'} value={currentSite} onChange={e => setSiteId(e.target.value)}>
                    <MenuItem value="">{english ? 'Food supplies only' : '恢复口粮'}</MenuItem>
                    {candidates.map(site => <MenuItem key={site.id} value={site.id}>{site.name || site.id}</MenuItem>)}
                </TextField>
                <Button size="small" data-testid="submit-settlement-goal" variant="contained" disabled={busy} onClick={send}>
                    {english ? 'Assign objective' : '下达目标'}
                </Button>
            </>}
        </>}
    </Stack>;
}
