import React, { useState } from 'react';
import { useSelector } from 'react-redux';
import { civicPrerequisiteLabel } from './civicPrerequisiteLabels.js';
import { getCivicResearchFacilityStatus } from '@silicon-hegemony/core/game/civicPrerequisites.js';
import { Box, ButtonBase, IconButton, LinearProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { getEraDefinition, getEraStrategicPlanById, getEraStrategicPlans } from '@silicon-hegemony/core/game/eraCatalog.js';
import {
    ERA_ADVANCE_PLAN_COUNT,
    ERA_AHEAD_RESEARCH_EFFICIENCY,
    ERA_RESEARCH_BRANCHES,
    getEraResearchEfficiency,
} from '@silicon-hegemony/core/game/eraResearchCatalog.js';

const AHEAD_RESEARCH_PERCENT = Math.round(ERA_AHEAD_RESEARCH_EFFICIENCY * 100);

function rewardLabel(plan, english) {
    const { attackBonus, economicOutput, gdpMult, researchSpeed, treasuryBonus } = plan.bonus;
    if (treasuryBonus) return english ? `Treasury +${treasuryBonus}` : `国库 +${treasuryBonus}`;
    if (attackBonus) {
        const percent = Math.round(attackBonus * 1000) / 10;
        return english ? `Strategic attack +${percent}%` : `战略攻击 +${percent}%`;
    }
    if (researchSpeed) return english ? `Research speed +${Math.round(researchSpeed * 1000) / 10}%` : `策略研究速度 +${Math.round(researchSpeed * 1000) / 10}%`;
    const output = economicOutput || (gdpMult ? Math.round(plan.cost * 1.4) : 0);
    return english ? `Era economic progress +${output}` : `时代经济进度 +${output}`;
}

const focusStyle = { '&.Mui-focusVisible': { outline: '2px solid #93c5fd', outlineOffset: -2 } };

export default function EraResearchPanel({ era, factionId, language, onSelect, onClose }) {
    const state = useSelector(root => root.game?.game);
    const [ahead, setAhead] = useState(false);
    const [branch, setBranch] = useState('foundation');
    const english = language === 'en';
    const catalog = getEraStrategicPlans(era.index);
    const aheadCatalog = era.nextEraId ? getEraStrategicPlans(era.index + 1) : [];
    const completed = new Set(era.plans?.completedIds ?? []);
    const activePlan = getEraStrategicPlanById(era.plans?.activePlanId);
    const activeFacilityBlock = activePlan ? getCivicResearchFacilityStatus(state, factionId, activePlan.id).missing : [];
    const activeProgress = activePlan ? (era.plans?.progressById?.[activePlan.id] ?? 0) : 0;
    const currentCount = catalog.filter((plan) => completed.has(plan.id)).length;
    const showingAhead = ahead && aheadCatalog.length > 0;
    const selectedCatalog = showingAhead ? aheadCatalog : catalog;
    const branchPlans = selectedCatalog.filter((plan) => plan.branch === branch);
    const activeEfficiency = activePlan ? getEraResearchEfficiency(era.index, activePlan.eraIndex) : 1;

    if (catalog.length === 0) {
        return <Typography variant="body2">{english ? 'The Silicon era is the final era.' : '硅基霸权是最终时代。'}</Typography>;
    }

    return (
        <Stack spacing={1.1}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
                <Typography variant="subtitle2">{english ? 'Era research' : '时代科研'}</Typography>
                <Stack direction="row" alignItems="center" spacing={0.5}>
                    <Typography variant="caption" sx={{ color: '#f8da9d' }}>
                        {era.nextEraId
                            ? (english ? `For advancement ${currentCount} / ${ERA_ADVANCE_PLAN_COUNT}` : `晋升研究 ${currentCount} / ${ERA_ADVANCE_PLAN_COUNT}`)
                            : (english ? `Final-era research ${currentCount} / ${catalog.length}` : `终局研究 ${currentCount} / ${catalog.length}`)}
                    </Typography>
                    <IconButton size="small" aria-label={english ? 'Close era research' : '关闭时代科研'} onClick={onClose} sx={focusStyle}>
                        <CloseIcon fontSize="small" />
                    </IconButton>
                </Stack>
            </Stack>
            {activePlan && (
                <Box sx={{ py: 0.5 }}>
                    <Typography variant="caption" sx={{ color: '#cbd5e1', display: 'block', mb: 0.4 }}>
                        {english ? 'Researching · ' : '正在研究 · '}{english ? activePlan.en : activePlan.zh}
                        {activeEfficiency < 1 ? (english ? ' · Ahead of time' : ' · 超前') : ''}
                        {era.plans?.activePlanOrigin === 'civic_support' ? (english ? ' · Supports civic construction' : ' · 为民用建设补前置') : ''}
                    </Typography>
                    {activeFacilityBlock.length > 0 && <Typography variant="caption" role="status" sx={{ display: 'block', color: '#f8da9d' }}>
                        {english ? 'Paused · ' : '已暂停 · '}{activeFacilityBlock.map(row => civicPrerequisiteLabel(row, english)).join(english ? '; ' : '；')}
                    </Typography>}
                    <LinearProgress
                        variant="determinate"
                        aria-label={english ? 'Research progress' : '研究进度'}
                        value={Math.min(99, Math.round((activeProgress / activePlan.cost) * 100))}
                    />
                </Box>
            )}
            {aheadCatalog.length > 0 && (
                <ToggleButtonGroup
                    exclusive
                    fullWidth
                    size="small"
                    aria-label={english ? 'Research era' : '研究所属时代'}
                    value={showingAhead ? 'ahead' : 'current'}
                    onChange={(_, value) => { if (value) setAhead(value === 'ahead'); }}
                >
                    <ToggleButton value="current" sx={{ ...focusStyle, minHeight: 40 }}>
                        {english ? 'Current era' : '本时代'}
                    </ToggleButton>
                    <ToggleButton value="ahead" sx={{ ...focusStyle, minHeight: 40 }}>
                        {english ? 'Ahead of time' : '超前研究'}
                    </ToggleButton>
                </ToggleButtonGroup>
            )}
            {showingAhead && (
                <Typography variant="body2" sx={{ color: '#f8da9d' }}>
                    {english
                        ? `${getEraDefinition(era.index + 1).shortEn} plans progress at ${AHEAD_RESEARCH_PERCENT}% of your current rate. Completed plans count in that era.`
                        : `${getEraDefinition(era.index + 1).shortZh}时代策略以当前速度的 ${AHEAD_RESEARCH_PERCENT}% 研究，成果在进入该时代时计入。`}
                </Typography>
            )}
            <ToggleButtonGroup
                exclusive
                fullWidth
                size="small"
                aria-label={english ? 'Strategy branch' : '策略分支'}
                value={branch}
                onChange={(_, value) => { if (value) setBranch(value); }}
                sx={{ flexWrap: 'wrap', gap: 0.4 }}
            >
                {Object.entries(ERA_RESEARCH_BRANCHES).map(([id, name]) => (
                    <ToggleButton key={id} value={id} sx={{ ...focusStyle, flex: '1 1 42%', minHeight: 40 }}>
                        {english ? name.en : name.zh}
                    </ToggleButton>
                ))}
            </ToggleButtonGroup>
            <Stack component="ul" spacing={0.65} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {branchPlans.map((plan) => {
                    const done = completed.has(plan.id);
                    const active = activePlan?.id === plan.id;
                    const needed = plan.prerequisites.filter((id) => !completed.has(id)).map(getEraStrategicPlanById);
                    const facilities = done ? [] : getCivicResearchFacilityStatus(state, factionId, plan.id).missing;
                    const progress = era.plans?.progressById?.[plan.id] ?? 0;
                    const percentage = Math.min(99, Math.round((progress / plan.cost) * 100));
                    const status = done ? (english ? 'Completed' : '已完成')
                        : active ? (facilities.length ? (english ? 'Paused' : '已暂停') : (english ? 'Researching' : '研究中'))
                            : needed.length > 0 || facilities.length > 0 ? (english ? 'Locked' : '待解锁') : (english ? 'Select' : '选择');
                    return (
                        <Box component="li" key={plan.id}>
                            <ButtonBase
                                data-testid={`era-plan-item-${plan.id}`}
                                data-active={active ? 'true' : 'false'}
                                disabled={done || needed.length > 0 || facilities.length > 0}
                                aria-disabled={active || undefined}
                                onClick={active ? undefined : () => onSelect(plan.id)}
                                sx={{
                                    ...focusStyle,
                                    display: 'block',
                                    width: '100%',
                                    minHeight: 44,
                                    p: 0.85,
                                    textAlign: 'left',
                                    borderRadius: 1,
                                    color: '#f8fafc',
                                    bgcolor: active ? 'rgba(56,189,248,0.14)' : 'rgba(15,23,42,0.76)',
                                    border: active ? '1px solid #7dd3fc' : '1px solid rgba(148,163,184,0.35)',
                                }}
                            >
                                <Stack direction="row" justifyContent="space-between" gap={1}>
                                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{english ? plan.en : plan.zh}</Typography>
                                    <Typography variant="caption" sx={{ color: done ? '#86efac' : '#cbd5e1' }}>{status}</Typography>
                                </Stack>
                                <Typography variant="caption" sx={{ color: '#cbd5e1', display: 'block' }}>
                                    {rewardLabel(plan, english)} · {done ? '100%' : `${percentage}%`}
                                </Typography>
                                {facilities.length > 0 && <Typography variant="caption" sx={{ color: '#f8da9d', display: 'block' }}>
                                    {facilities.map(row => civicPrerequisiteLabel(row, english)).join(english ? '; ' : '；')}
                                </Typography>}
                                {needed.length > 0 && (
                                    <Typography variant="caption" sx={{ color: '#f8da9d', display: 'block' }}>
                                        {english ? 'Requires ' : '先完成 '}{needed.map((prerequisite) => english ? prerequisite.en : prerequisite.zh).join(english ? ', ' : '、')}
                                    </Typography>
                                )}
                            </ButtonBase>
                        </Box>
                    );
                })}
            </Stack>
        </Stack>
    );
}
