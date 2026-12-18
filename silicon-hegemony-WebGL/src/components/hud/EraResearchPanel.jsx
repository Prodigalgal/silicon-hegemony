import React, { useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { civicPrerequisiteLabel } from './civicPrerequisiteLabels.js';
import { getCivicResearchFacilityStatus } from '@silicon-hegemony/core/game/civicPrerequisites.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { CIVILIAN_TECH_IDS } from '@silicon-hegemony/core/game/technologyCatalog.js';
import { getTechnologyProgressView } from '@silicon-hegemony/core/game/technologySystem.js';
import { Box, Button, ButtonBase, Chip, IconButton, LinearProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { getEraDefinition, getEraStrategicPlanById, getEraStrategicPlans } from '@silicon-hegemony/core/game/eraCatalog.js';
import {
    ERA_ADVANCE_PLAN_COUNT,
    ERA_AHEAD_RESEARCH_EFFICIENCY,
    ERA_RESEARCH_BRANCHES,
    getEraProjectEfficiency,
} from '@silicon-hegemony/core/game/eraResearchCatalog.js';
import {
    TECH_CATEGORY_GROUPS,
    describeEraResearchGraph,
    describeFullDomainResearchGraph,
    describeTechNodeDetail,
} from './civilianResearchGraph.js';
import { translateUi } from '../../i18n/translations.js';
import { tacticalAudio } from '../../services/tacticalAudio.js';

const AHEAD_RESEARCH_PERCENT = Math.round(ERA_AHEAD_RESEARCH_EFFICIENCY * 100);
const CIVILIAN_TECH_SET = new Set(CIVILIAN_TECH_IDS);

function rewardLabel(plan, english) {
    if (plan.productionKey) return english ? 'Unlocks unit production' : '解锁该兵种生产';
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

function statusChipColor(status) {
    if (status === 'completed') return '#86efac';
    if (status === 'researching') return '#7dd3fc';
    if (status === 'paused') return '#fcd34d';
    if (status === 'available') return '#93c5fd';
    return '#cbd5e1';
}

export default function EraResearchPanel({
    era,
    factionId,
    language,
    onSelect,
    onClose,
    initialView = 'era',
    onSelectTechnology = null,
}) {
    const dispatch = useDispatch();
    const state = useSelector((root) => root.game?.game);
    const [viewMode, setViewMode] = useState(initialView === 'tech' ? 'tech' : 'era');
    const [ahead, setAhead] = useState(false);
    const [branch, setBranch] = useState('foundation');
    const [selectedPlanId, setSelectedPlanId] = useState(null);
    const [techCategory, setTechCategory] = useState('all');
    const [selectedTechId, setSelectedTechId] = useState(null);
    const [submittingTech, setSubmittingTech] = useState(false);

    const english = language === 'en';
    const lang = english ? 'en' : 'zh';
    const faction = factionId ? state?.factions?.[factionId] : null;

    const catalog = useMemo(() => (era ? getEraStrategicPlans(era.index) : []), [era]);
    const aheadCatalog = useMemo(() => (era?.nextEraId
        ? getEraStrategicPlans(era.index + 1).filter(plan => getEraProjectEfficiency(era.index, plan) > 0) : []), [era]);
    const completedIds = useMemo(() => era?.plans?.completedIds ?? [], [era?.plans?.completedIds]);
    const activePlan = getEraStrategicPlanById(era?.plans?.activePlanId);
    const activeFacilityBlock = activePlan ? getCivicResearchFacilityStatus(state, factionId, activePlan.id).missing : [];
    const activeProgress = activePlan ? (era?.plans?.progressById?.[activePlan.id] ?? 0) : 0;
    const completedSet = useMemo(() => new Set(completedIds), [completedIds]);
    const currentCount = catalog.filter((plan) => completedSet.has(plan.id)).length;
    const showingAhead = ahead && aheadCatalog.length > 0;
    const selectedCatalog = showingAhead ? aheadCatalog : catalog;
    const activeEfficiency = activePlan && era ? getEraProjectEfficiency(era.index, activePlan) : 1;
    const viewedEfficiency = showingAhead ? ERA_AHEAD_RESEARCH_EFFICIENCY : 1;

    const eraGraph = useMemo(() => describeEraResearchGraph(selectedCatalog, {
        completedIds,
        activePlanId: activePlan?.id ?? null,
        progressById: era?.plans?.progressById ?? {},
        getMissingFacilities: (planId) => getCivicResearchFacilityStatus(state, factionId, planId).missing,
        aheadEfficiency: viewedEfficiency,
        branch,
        language: lang,
        resolvePlanById: getEraStrategicPlanById,
    }), [selectedCatalog, completedIds, activePlan?.id, era?.plans?.progressById, state, factionId, viewedEfficiency, branch, lang]);

    const currentBranchGroup = useMemo(
        () => eraGraph.branches.find((item) => item.id === branch) ?? { tiers: [], nodes: [] },
        [eraGraph.branches, branch],
    );

    const techCatalog = useMemo(
        () => (faction ? getTechnologyProgressView(faction, state) : []),
        [faction, state],
    );
    const techGraph = useMemo(() => describeFullDomainResearchGraph(techCatalog, {
        category: techCategory,
        getMissingFacilities: (techId) => getCivicResearchFacilityStatus(state, factionId, techId).missing,
        language: lang,
        resolveName: (id) => translateUi(lang, `technology.${id}.name`, {}, id),
    }), [techCatalog, techCategory, state, factionId, lang]);

    const activeTechNode = techGraph.currentResearchId
        ? techGraph.allById.get(techGraph.currentResearchId) ?? null
        : null;

    const handleViewModeChange = (_, nextMode) => {
        if (!nextMode) return;
        tacticalAudio.playTab();
        setViewMode(nextMode);
    };

    const jumpToEraPlan = (targetPlanId) => {
        const ref = eraGraph.allById.get(targetPlanId) ?? getEraStrategicPlanById(targetPlanId);
        if (!ref) return;
        tacticalAudio.playSelect();
        if (ref.branch && ref.branch !== branch) {
            setBranch(ref.branch);
        }
        setSelectedPlanId(targetPlanId);
    };

    const jumpToTechNode = (targetTechId) => {
        const ref = techGraph.allById.get(targetTechId);
        if (!ref) return;
        tacticalAudio.playSelect();
        if (techCategory !== 'all' && ref.category !== techCategory) {
            setTechCategory(ref.category);
        }
        setSelectedTechId(targetTechId);
    };

    const handleStartTechnology = async (techId, techLabel) => {
        if (!factionId || submittingTech) return;
        if (typeof onSelectTechnology === 'function') {
            tacticalAudio.playOrder();
            onSelectTechnology(techId, techLabel);
            return;
        }
        setSubmittingTech(true);
        try {
            const actionType = state?.pixelSandboxEnabled && CIVILIAN_TECH_SET.has(techId)
                ? ACTION_TYPES.SANDBOX_SELECT_CIVILIAN_TECH
                : ACTION_TYPES.RESEARCH_TECHNOLOGY;
            const res = await dispatch(submitPlayerOperations({
                factionId,
                actions: [{ type: actionType, technology_id: techId }],
                metadata: { reason: techLabel },
            }));
            const feedback = res?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                tacticalAudio.playCivicDenial();
                dispatch(showSnackbar({
                    message: feedback.rejectedReasons?.[0] || (english ? 'Research request rejected' : '科研指令未通过'),
                    severity: 'warning',
                }));
            } else {
                tacticalAudio.playOrder();
                dispatch(showSnackbar({
                    message: english ? `Research started: ${techLabel}` : `已启动科研：${techLabel}`,
                    severity: 'success',
                }));
            }
        } finally {
            setSubmittingTech(false);
        }
    };

    return (
        <Stack spacing={1.1} sx={{ minWidth: 0 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" gap={0.75} flexWrap="wrap">
                <Typography variant="subtitle2" fontWeight={800}>
                    {viewMode === 'tech'
                        ? translateUi(lang, 'research.mode.tech')
                        : (english ? 'Era research' : '时代科研')}
                </Typography>
                <Stack direction="row" alignItems="center" spacing={0.5}>
                    <Typography variant="caption" className="sh-mono" sx={{ color: '#f8da9d' }}>
                        {viewMode === 'tech'
                            ? `${techGraph.counts.completed} / ${techGraph.counts.total}`
                            : (era?.nextEraId
                                ? (english ? `For advancement ${currentCount} / ${ERA_ADVANCE_PLAN_COUNT}` : `晋升研究 ${currentCount} / ${ERA_ADVANCE_PLAN_COUNT}`)
                                : (english ? `Final-era research ${currentCount} / ${catalog.length}` : `终局研究 ${currentCount} / ${catalog.length}`))}
                    </Typography>
                    {onClose && (
                        <IconButton size="small" aria-label={english ? 'Close era research' : '关闭时代科研'} onClick={onClose} sx={focusStyle}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    )}
                </Stack>
            </Stack>

            {techCatalog.length > 0 && (
                <ToggleButtonGroup
                    exclusive
                    fullWidth
                    size="small"
                    aria-label={english ? 'Research view mode' : '科研视图模式'}
                    value={viewMode}
                    onChange={handleViewModeChange}
                >
                    <ToggleButton value="era" data-testid="research-mode-era" sx={{ ...focusStyle, minHeight: 36 }}>
                        {translateUi(lang, 'research.mode.era')}
                    </ToggleButton>
                    <ToggleButton value="tech" data-testid="research-mode-tech" sx={{ ...focusStyle, minHeight: 36 }}>
                        {translateUi(lang, 'research.mode.tech')} ({techGraph.counts.completed}/{techGraph.counts.total})
                    </ToggleButton>
                </ToggleButtonGroup>
            )}

            {viewMode === 'era' && (
                <>
                    {catalog.length === 0 ? (
                        <Typography variant="body2">{english ? 'The Silicon era is the final era.' : '硅基霸权是最终时代。'}</Typography>
                    ) : (
                        <>
                            {activePlan && (
                                <Box sx={{ py: 0.5 }}>
                                    <Typography variant="caption" sx={{ color: '#cbd5e1', display: 'block', mb: 0.4 }}>
                                        {english ? 'Researching · ' : '正在研究 · '}{english ? activePlan.en : activePlan.zh}
                                        {activeEfficiency < 1 ? (english ? ' · Ahead of time' : ' · 超前') : ''}
                                        {era?.plans?.activePlanOrigin === 'civic_support' ? (english ? ' · Supports civic construction' : ' · 为民用建设补前置') : ''}
                                    </Typography>
                                    {activeFacilityBlock.length > 0 && (
                                        <Typography variant="caption" role="status" sx={{ display: 'block', color: '#f8da9d' }}>
                                            {english ? 'Paused · ' : '已暂停 · '}{activeFacilityBlock.map((row) => civicPrerequisiteLabel(row, english)).join(english ? '; ' : '；')}
                                        </Typography>
                                    )}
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
                                    onChange={(_, value) => {
                                        if (value) {
                                            tacticalAudio.playTab();
                                            setAhead(value === 'ahead');
                                            setSelectedPlanId(null);
                                        }
                                    }}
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
                                <Typography variant="caption" sx={{ color: '#f8da9d' }}>
                                    {english
                                        ? `${getEraDefinition(era.index + 1).shortEn} plans progress at ${AHEAD_RESEARCH_PERCENT}% rate.`
                                        : `${getEraDefinition(era.index + 1).shortZh}时代以 ${AHEAD_RESEARCH_PERCENT}% 速度推进。`}
                                </Typography>
                            )}
                            <ToggleButtonGroup
                                exclusive
                                fullWidth
                                size="small"
                                aria-label={english ? 'Strategy branch' : '策略分支'}
                                value={branch}
                                onChange={(_, value) => {
                                    if (value) {
                                        tacticalAudio.playTab();
                                        setBranch(value);
                                    }
                                }}
                                sx={{ flexWrap: 'wrap', gap: 0.4 }}
                            >
                                {Object.entries(ERA_RESEARCH_BRANCHES).map(([id, name]) => {
                                    const bStats = eraGraph.branches.find((b) => b.id === id);
                                    return (
                                        <ToggleButton key={id} value={id} sx={{ ...focusStyle, flex: '1 1 42%', minHeight: 40, fontSize: '0.74rem' }}>
                                            {english ? name.en : name.zh}
                                            {bStats ? ` (${bStats.completedCount}/${bStats.totalCount})` : ''}
                                        </ToggleButton>
                                    );
                                })}
                            </ToggleButtonGroup>

                            <Stack spacing={0.85}>
                                {currentBranchGroup.tiers.map(({ tier, nodes: tierPlans }) => (
                                    <Box key={`era-tier-${tier}`}>
                                        <Typography variant="caption" className="sh-mono" sx={{ color: '#94a3b8', fontWeight: 700, display: 'block', mb: 0.4 }}>
                                            T{tier} · {tierPlans.length}
                                        </Typography>
                                        <Stack component="ul" spacing={0.65} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                                            {tierPlans.map((plan) => {
                                                const done = plan.completed;
                                                const active = plan.researching;
                                                const needed = plan.missingPrerequisites.map(getEraStrategicPlanById).filter(Boolean);
                                                const facilities = plan.missingFacilities;
                                                const percentage = plan.progressPercent;
                                                const isExpanded = selectedPlanId === plan.id;
                                                const detail = isExpanded ? describeTechNodeDetail(plan.id, eraGraph, { language: lang }) : null;
                                                const statusText = done
                                                    ? (english ? 'Completed' : '已完成')
                                                    : active
                                                        ? (facilities.length ? (english ? 'Paused' : '已暂停') : (english ? 'Researching' : '研究中'))
                                                        : needed.length > 0 || facilities.length > 0
                                                            ? (english ? 'Locked' : '待解锁')
                                                            : (!onSelect ? (english ? 'View only' : '仅查看') : (english ? 'Select' : '选择'));
                                                const selectable = Boolean(onSelect) && !done && !active && needed.length === 0 && facilities.length === 0;
                                                return (
                                                    <Box component="li" key={plan.id} sx={{ minWidth: 0 }}>
                                                        <Box
                                                            sx={{
                                                                borderRadius: 1,
                                                                bgcolor: active ? 'rgba(56,189,248,0.14)' : 'rgba(15,23,42,0.76)',
                                                                border: active
                                                                    ? '1px solid #7dd3fc'
                                                                    : isExpanded
                                                                        ? '1px solid rgba(147,197,253,0.65)'
                                                                        : '1px solid rgba(148,163,184,0.35)',
                                                                overflow: 'hidden',
                                                            }}
                                                        >
                                                            <Stack direction="row" alignItems="stretch">
                                                                <ButtonBase
                                                                    data-testid={`era-plan-item-${plan.id}`}
                                                                    data-active={active ? 'true' : 'false'}
                                                                    disabled={done || needed.length > 0 || facilities.length > 0}
                                                                    aria-disabled={active || undefined}
                                                                    onClick={selectable ? () => {
                                                                        tacticalAudio.playOrder();
                                                                        onSelect?.(plan.id);
                                                                    } : undefined}
                                                                    sx={{
                                                                        ...focusStyle,
                                                                        flex: 1,
                                                                        minWidth: 0,
                                                                        display: 'block',
                                                                        minHeight: 44,
                                                                        p: 0.85,
                                                                        textAlign: 'left',
                                                                        color: '#f8fafc',
                                                                    }}
                                                                >
                                                                    <Stack direction="row" justifyContent="space-between" gap={0.75}>
                                                                        <Typography variant="body2" sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>
                                                                            {english ? plan.en : plan.zh}
                                                                        </Typography>
                                                                        <Typography variant="caption" sx={{ color: statusChipColor(plan.status), flexShrink: 0 }}>
                                                                            {statusText}
                                                                        </Typography>
                                                                    </Stack>
                                                                    <Typography variant="caption" sx={{ color: '#cbd5e1', display: 'block' }}>
                                                                        {rewardLabel(plan, english)} · {done ? '100%' : `${percentage}%`}
                                                                    </Typography>
                                                                    {facilities.length > 0 && (
                                                                        <Typography variant="caption" sx={{ color: '#f8da9d', display: 'block' }}>
                                                                            {facilities.map((row) => civicPrerequisiteLabel(row, english)).join(english ? '; ' : '；')}
                                                                        </Typography>
                                                                    )}
                                                                    {needed.length > 0 && (
                                                                        <Typography variant="caption" sx={{ color: '#f8da9d', display: 'block' }}>
                                                                            {english ? 'Requires ' : '先完成 '}
                                                                            {needed.map((prerequisite) => (english ? prerequisite.en : prerequisite.zh)).join(english ? ', ' : '、')}
                                                                        </Typography>
                                                                    )}
                                                                </ButtonBase>
                                                                <ButtonBase
                                                                    type="button"
                                                                    data-testid={`era-plan-detail-toggle-${plan.id}`}
                                                                    aria-expanded={isExpanded}
                                                                    aria-label={`${english ? plan.en : plan.zh} ${translateUi(lang, 'research.detailOpen')}`}
                                                                    onClick={() => {
                                                                        tacticalAudio.playSelect();
                                                                        setSelectedPlanId(isExpanded ? null : plan.id);
                                                                    }}
                                                                    sx={{
                                                                        ...focusStyle,
                                                                        px: 0.85,
                                                                        borderLeft: '1px solid rgba(148,163,184,0.2)',
                                                                        color: '#93c5fd',
                                                                        fontSize: '0.68rem',
                                                                        flexShrink: 0,
                                                                    }}
                                                                >
                                                                    {translateUi(lang, isExpanded ? 'research.detailClose' : 'research.detailOpen')}
                                                                </ButtonBase>
                                                            </Stack>
                                                            {detail && (
                                                                <Box
                                                                    data-testid={`era-plan-detail-${plan.id}`}
                                                                    sx={{
                                                                        px: 0.9,
                                                                        py: 0.75,
                                                                        borderTop: '1px solid rgba(148,163,184,0.2)',
                                                                        bgcolor: 'rgba(6, 12, 24, 0.72)',
                                                                    }}
                                                                >
                                                                    <Stack spacing={0.55}>
                                                                        <Typography variant="caption" className="sh-mono" sx={{ color: '#cbd5e1' }}>
                                                                            T{detail.tier} · {translateUi(lang, 'research.costLabel', { cost: detail.cost })} · {detail.progressPercent}%
                                                                        </Typography>
                                                                        {detail.lockReasons.map((reason, idx) => (
                                                                            <Typography key={`${reason.kind}-${idx}`} variant="caption" sx={{ color: '#fcd34d', display: 'block' }}>
                                                                                {reason.label}
                                                                            </Typography>
                                                                        ))}
                                                                        {detail.prerequisites.length > 0 && (
                                                                            <Stack direction="row" flexWrap="wrap" alignItems="center" sx={{ gap: 0.45 }}>
                                                                                <Typography variant="caption" sx={{ color: '#94a3b8' }}>
                                                                                    {translateUi(lang, 'research.prerequisites')}:
                                                                                </Typography>
                                                                                {detail.prerequisites.map((pre) => (
                                                                                    <Chip
                                                                                        key={pre.id}
                                                                                        size="small"
                                                                                        clickable={pre.inGraph}
                                                                                        color={pre.completed ? 'success' : 'warning'}
                                                                                        variant="outlined"
                                                                                        label={pre.label}
                                                                                        onClick={pre.inGraph ? () => jumpToEraPlan(pre.id) : undefined}
                                                                                        sx={{ height: 20, fontSize: '0.64rem' }}
                                                                                    />
                                                                                ))}
                                                                            </Stack>
                                                                        )}
                                                                        {detail.dependents.length > 0 && (
                                                                            <Stack direction="row" flexWrap="wrap" alignItems="center" sx={{ gap: 0.45 }}>
                                                                                <Typography variant="caption" sx={{ color: '#94a3b8' }}>
                                                                                    {translateUi(lang, 'research.leadsTo')}:
                                                                                </Typography>
                                                                                {detail.dependents.slice(0, 4).map((dep) => (
                                                                                    <Chip
                                                                                        key={dep.id}
                                                                                        size="small"
                                                                                        clickable={dep.inGraph}
                                                                                        color="info"
                                                                                        variant="outlined"
                                                                                        label={dep.label}
                                                                                        onClick={dep.inGraph ? () => jumpToEraPlan(dep.id) : undefined}
                                                                                        sx={{ height: 20, fontSize: '0.64rem' }}
                                                                                    />
                                                                                ))}
                                                                            </Stack>
                                                                        )}
                                                                    </Stack>
                                                                </Box>
                                                            )}
                                                        </Box>
                                                    </Box>
                                                );
                                            })}
                                        </Stack>
                                    </Box>
                                ))}
                            </Stack>
                        </>
                    )}
                </>
            )}

            {viewMode === 'tech' && (
                <Stack spacing={1} data-testid="full-domain-tech-graph" sx={{ minWidth: 0 }}>
                    <Box sx={{ p: 0.75, borderRadius: 1, bgcolor: 'rgba(15, 23, 42, 0.75)', border: '1px solid rgba(56,189,248,0.28)' }}>
                        {activeTechNode ? (
                            <>
                                <Stack direction="row" justifyContent="space-between" alignItems="center" gap={0.75}>
                                    <ButtonBase
                                        type="button"
                                        onClick={() => jumpToTechNode(activeTechNode.id)}
                                        sx={{ ...focusStyle, textAlign: 'left', color: '#7dd3fc', fontSize: '0.75rem', fontWeight: 700 }}
                                    >
                                        {translateUi(lang, activeTechNode.nameKey, {}, activeTechNode.id)}
                                    </ButtonBase>
                                    <Typography variant="caption" className="sh-mono" sx={{ color: '#e2e8f0' }}>
                                        {Math.round(activeTechNode.progressPercent ?? 0)}%
                                    </Typography>
                                </Stack>
                                <LinearProgress
                                    variant="determinate"
                                    value={Math.min(100, Math.round(activeTechNode.progressPercent ?? 0))}
                                    sx={{ mt: 0.4, height: 4, borderRadius: 2 }}
                                />
                                {activeTechNode.missingFacilities?.length > 0 && (
                                    <Typography variant="caption" role="status" sx={{ display: 'block', mt: 0.35, color: '#fcd34d' }}>
                                        {translateUi(lang, 'research.status.paused')} · {activeTechNode.missingFacilities.map((row) => civicPrerequisiteLabel(row, english)).join(english ? '; ' : '；')}
                                    </Typography>
                                )}
                            </>
                        ) : (
                            <Typography variant="caption" sx={{ color: '#94a3b8' }}>
                                {translateUi(lang, 'research.noActiveProject')}
                            </Typography>
                        )}
                    </Box>

                    <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45 }} role="group" aria-label={english ? 'Filter technology domain' : '按科技大类筛选'}>
                        {TECH_CATEGORY_GROUPS.map((group) => {
                            const stats = techGraph.counts.byCategory[group.id] ?? { completed: 0, total: 0 };
                            const active = techCategory === group.id;
                            return (
                                <Chip
                                    key={group.id}
                                    data-testid={`tech-category-filter-${group.id}`}
                                    size="small"
                                    clickable
                                    color={active ? 'primary' : 'default'}
                                    variant={active ? 'filled' : 'outlined'}
                                    label={`${translateUi(lang, group.labelKey)} ${stats.completed}/${stats.total}`}
                                    onClick={() => {
                                        tacticalAudio.playTab();
                                        setTechCategory(group.id);
                                    }}
                                    sx={{ height: 24, fontSize: '0.67rem' }}
                                />
                            );
                        })}
                    </Stack>

                    {techGraph.domains.length === 0 ? (
                        <Typography variant="caption" color="text.secondary">
                            {translateUi(lang, 'research.noNodesInFilter')}
                        </Typography>
                    ) : (
                        <Stack spacing={1}>
                            {techGraph.domains.map((domainGroup) => (
                                <Box
                                    key={domainGroup.id}
                                    data-testid={`tech-domain-group-${domainGroup.id}`}
                                    sx={{
                                        p: 0.85,
                                        borderRadius: 1,
                                        bgcolor: 'rgba(10, 17, 30, 0.78)',
                                        border: '1px solid rgba(148,163,184,0.22)',
                                    }}
                                >
                                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.6 }}>
                                        <Typography variant="caption" sx={{ color: '#93c5fd', fontWeight: 800 }}>
                                            {translateUi(lang, `research.domain.${domainGroup.id}`, {}, english ? domainGroup.meta.en : domainGroup.meta.zh)}
                                        </Typography>
                                        <Typography variant="caption" className="sh-mono" sx={{ color: '#94a3b8' }}>
                                            {domainGroup.completedCount}/{domainGroup.totalCount}
                                        </Typography>
                                    </Stack>

                                    <Stack spacing={0.65}>
                                        {domainGroup.tiers.map(({ tier, nodes: tierNodes }) => (
                                            <Box key={`${domainGroup.id}-t${tier}`}>
                                                <Typography variant="caption" className="sh-mono" sx={{ color: '#64748b', fontSize: '0.62rem', display: 'block', mb: 0.3 }}>
                                                    T{tier}
                                                </Typography>
                                                <Stack spacing={0.55}>
                                                    {tierNodes.map((node) => {
                                                        const isExpanded = selectedTechId === node.id;
                                                        const nodeLabel = translateUi(lang, node.nameKey, {}, node.id);
                                                        const detail = isExpanded
                                                            ? describeTechNodeDetail(node.id, techGraph, {
                                                                language: lang,
                                                                resolveName: (id) => translateUi(lang, `technology.${id}.name`, {}, id),
                                                            })
                                                            : null;
                                                        return (
                                                            <Box
                                                                key={node.id}
                                                                sx={{
                                                                    borderRadius: 1,
                                                                    bgcolor: node.status === 'researching'
                                                                        ? 'rgba(56,189,248,0.14)'
                                                                        : node.status === 'completed'
                                                                            ? 'rgba(34,197,94,0.10)'
                                                                            : 'rgba(15,23,42,0.72)',
                                                                    border: isExpanded
                                                                        ? '1px solid #7dd3fc'
                                                                        : '1px solid rgba(148,163,184,0.28)',
                                                                    overflow: 'hidden',
                                                                }}
                                                            >
                                                                <ButtonBase
                                                                    type="button"
                                                                    data-testid={`full-tech-node-${node.id}`}
                                                                    aria-expanded={isExpanded}
                                                                    onClick={() => {
                                                                        tacticalAudio.playSelect();
                                                                        setSelectedTechId(isExpanded ? null : node.id);
                                                                    }}
                                                                    sx={{
                                                                        ...focusStyle,
                                                                        display: 'block',
                                                                        width: '100%',
                                                                        minHeight: 42,
                                                                        p: 0.75,
                                                                        textAlign: 'left',
                                                                        color: '#f8fafc',
                                                                    }}
                                                                >
                                                                    <Stack direction="row" justifyContent="space-between" alignItems="center" gap={0.75}>
                                                                        <Typography variant="body2" sx={{ fontWeight: 700, fontSize: '0.78rem', overflowWrap: 'anywhere' }}>
                                                                            {nodeLabel}
                                                                        </Typography>
                                                                        <Typography variant="caption" sx={{ color: statusChipColor(node.status), flexShrink: 0, fontWeight: 700 }}>
                                                                            {translateUi(lang, `research.status.${node.status}`, {}, node.status)}
                                                                        </Typography>
                                                                    </Stack>
                                                                    {node.prerequisites.length > 0 && (
                                                                        <Typography variant="caption" sx={{ color: '#94a3b8', display: 'block', fontSize: '0.64rem' }}>
                                                                            ↳ {translateUi(lang, 'research.prerequisites')}: {node.prerequisites.map((id) => translateUi(lang, `technology.${id}.name`, {}, id)).join(english ? ', ' : '、')}
                                                                        </Typography>
                                                                    )}
                                                                </ButtonBase>

                                                                {detail && (
                                                                    <Box
                                                                        data-testid={`full-tech-detail-${node.id}`}
                                                                        sx={{
                                                                            px: 0.85,
                                                                            py: 0.75,
                                                                            borderTop: '1px solid rgba(148,163,184,0.18)',
                                                                            bgcolor: 'rgba(5, 10, 20, 0.78)',
                                                                        }}
                                                                    >
                                                                        <Stack spacing={0.55}>
                                                                            {detail.description && (
                                                                                <Typography variant="caption" sx={{ color: '#cbd5e1', lineHeight: 1.35 }}>
                                                                                    {detail.description}
                                                                                </Typography>
                                                                            )}
                                                                            <Typography variant="caption" className="sh-mono" sx={{ color: '#94a3b8' }}>
                                                                                {translateUi(lang, 'research.costLabel', { cost: detail.cost })} · {detail.progressPercent}%
                                                                            </Typography>
                                                                            {detail.lockReasons.map((reason, idx) => (
                                                                                <Typography
                                                                                    key={`${reason.kind}-${idx}`}
                                                                                    data-testid={`full-tech-lock-${node.id}-${reason.kind}`}
                                                                                    variant="caption"
                                                                                    sx={{ color: '#fcd34d', display: 'block' }}
                                                                                >
                                                                                    {reason.label}
                                                                                </Typography>
                                                                            ))}
                                                                            {detail.modifiers.length > 0 && (
                                                                                <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.4 }}>
                                                                                    {detail.modifiers.map((mod) => (
                                                                                        <Chip
                                                                                            key={mod.key}
                                                                                            size="small"
                                                                                            color="success"
                                                                                            variant="outlined"
                                                                                            label={mod.formatted}
                                                                                            sx={{ height: 19, fontSize: '0.62rem' }}
                                                                                        />
                                                                                    ))}
                                                                                </Stack>
                                                                            )}
                                                                            {detail.risks.length > 0 && (
                                                                                <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.4 }}>
                                                                                    {detail.risks.map((risk) => (
                                                                                        <Chip
                                                                                            key={risk.key}
                                                                                            size="small"
                                                                                            color="warning"
                                                                                            variant="outlined"
                                                                                            label={risk.label}
                                                                                            sx={{ height: 19, fontSize: '0.62rem' }}
                                                                                        />
                                                                                    ))}
                                                                                </Stack>
                                                                            )}
                                                                            {detail.prerequisites.length > 0 && (
                                                                                <Stack direction="row" flexWrap="wrap" alignItems="center" sx={{ gap: 0.4 }}>
                                                                                    <Typography variant="caption" sx={{ color: '#94a3b8', fontSize: '0.64rem' }}>
                                                                                        {translateUi(lang, 'research.prerequisites')}:
                                                                                    </Typography>
                                                                                    {detail.prerequisites.map((pre) => (
                                                                                        <Chip
                                                                                            key={pre.id}
                                                                                            size="small"
                                                                                            clickable={pre.inGraph}
                                                                                            color={pre.completed ? 'success' : 'warning'}
                                                                                            variant="outlined"
                                                                                            label={pre.label}
                                                                                            onClick={pre.inGraph ? () => jumpToTechNode(pre.id) : undefined}
                                                                                            sx={{ height: 19, fontSize: '0.62rem' }}
                                                                                        />
                                                                                    ))}
                                                                                </Stack>
                                                                            )}
                                                                            {detail.dependents.length > 0 && (
                                                                                <Stack direction="row" flexWrap="wrap" alignItems="center" sx={{ gap: 0.4 }}>
                                                                                    <Typography variant="caption" sx={{ color: '#94a3b8', fontSize: '0.64rem' }}>
                                                                                        {translateUi(lang, 'research.leadsTo')}:
                                                                                    </Typography>
                                                                                    {detail.dependents.map((dep) => (
                                                                                        <Chip
                                                                                            key={dep.id}
                                                                                            size="small"
                                                                                            clickable={dep.inGraph}
                                                                                            color="info"
                                                                                            variant="outlined"
                                                                                            label={dep.label}
                                                                                            onClick={dep.inGraph ? () => jumpToTechNode(dep.id) : undefined}
                                                                                            sx={{ height: 19, fontSize: '0.62rem' }}
                                                                                        />
                                                                                    ))}
                                                                                </Stack>
                                                                            )}
                                                                            {detail.canStart && faction?.isHuman && (
                                                                                <Button
                                                                                    type="button"
                                                                                    size="small"
                                                                                    variant="contained"
                                                                                    color="primary"
                                                                                    disabled={submittingTech}
                                                                                    data-testid={`full-tech-start-${node.id}`}
                                                                                    onClick={() => handleStartTechnology(node.id, nodeLabel)}
                                                                                    sx={{ alignSelf: 'flex-start', mt: 0.25, py: 0.25, fontSize: '0.7rem' }}
                                                                                >
                                                                                    {translateUi(lang, 'research.startBtn')}
                                                                                </Button>
                                                                            )}
                                                                        </Stack>
                                                                    </Box>
                                                                )}
                                                            </Box>
                                                        );
                                                    })}
                                                </Stack>
                                            </Box>
                                        ))}
                                    </Stack>
                                </Box>
                            ))}
                        </Stack>
                    )}
                </Stack>
            )}
        </Stack>
    );
}
