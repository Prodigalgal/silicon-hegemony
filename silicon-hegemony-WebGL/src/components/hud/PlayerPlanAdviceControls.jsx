import React, { useEffect, useId, useRef, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { isLlmStrategyEnabled } from '@silicon-hegemony/core/game/aiControlSwitches.js';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { buildFactionPlanOptions, PLAYER_ENDPOINT_PLAN_SCOPES } from '@silicon-hegemony/core/game/factionPlanOptions.js';
import { isSameAiEndpoint } from '@silicon-hegemony/core/services/aiEndpointRequest.js';
import { AI_EXECUTION_MODES, allowsServerDefaultCredential, hasExplicitAiCredential, normalizeAiConfig, openAIEndpointUrl } from '@silicon-hegemony/core/services/aiProviders.js';
import { requestPlayerPlanAdvice } from '@silicon-hegemony/core/services/playerPlanAdvice.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { useGameClient } from '../../hooks/useGameClient.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

const SCOPE_LABELS = {
    research: { en: 'Research', zh: '科研' },
    construction: { en: 'Construction', zh: '建设' },
    logistics: { en: 'Logistics', zh: '后勤' },
    defense: { en: 'Defense', zh: '防御' },
};

const PLAN_LABELS = {
    CONTINUE: { en: 'Continue current plan', zh: '维持当前计划' },
    RESEARCH: { en: 'Start research', zh: '启动科研' },
    DISPATCH_LOGISTICS: { en: 'Dispatch supplies', zh: '派发补给' },
    ASSAULT_SECTOR: { en: 'Intercept a homeland threat', zh: '拦截本土威胁' },
    GARRISON_FRONTLINE: { en: 'Garrison a defensive line', zh: '驻守防线' },
    AUTONOMY_GOAL: { en: 'Assign an objective', zh: '交给本地执行目标' },
    FOUND_CITY: { en: 'Found a city', zh: '建立城市' },
    BUILD_AT_POINT: { en: 'Build a facility', zh: '建设设施' },
};

const EMPTY_SCOPES = [];

function eligibleEndpoint(gameClient, room, id, rawConfig) {
    if (!rawConfig || (room?.isOnline && !gameClient?.isMyAiResponsibility?.(id))) return null;
    const config = normalizeAiConfig(rawConfig);
    if (config.aiExecutionMode !== AI_EXECUTION_MODES.LLM) return null;
    const canUseDefault = (!room?.isOnline || room.hasServerDefaultKey) && allowsServerDefaultCredential(config.baseUrl);
    if (!hasExplicitAiCredential(config.apiKey) && !canUseDefault) return null;
    try {
        return { config, host: new URL(openAIEndpointUrl(config.baseUrl, 'chat/completions')).host };
    } catch {
        return null;
    }
}

function describePlan(option, t, isEn) {
    const label = PLAN_LABELS[option.type]?.[isEn ? 'en' : 'zh'] || option.type;
    if (!option.technologyId) return label;
    const technologyKey = `technology.${option.technologyId}.name`;
    const technologyName = t(technologyKey);
    return `${label} · ${technologyName === technologyKey ? option.technologyId : technologyName}`;
}

function adviceErrorMessage(code, isEn) {
    switch (code) {
        case 'timeout': return isEn ? 'The endpoint timed out. Try again.' : '端点响应超时，请重试。';
        case 'invalid_option': return isEn ? 'The endpoint did not select a valid candidate.' : '端点未选择有效候选。';
        case 'llm_disabled': return isEn ? 'External AI strategy is disabled for this match.' : '本局已关闭外部 AI 战略。';
        case 'unauthorized':
        case 'unavailable': return isEn ? 'Plan advice is unavailable in this match state.' : '当前对局状态无法获取计划建议。';
        default: return isEn ? 'The advice request failed.' : '获取端点建议失败。';
    }
}

function PlanAdvice({ factionId, savedScopes = EMPTY_SCOPES, savePlanScopes, savingConfig }) {
    const dispatch = useDispatch();
    const store = useStore();
    const gameClient = useGameClient();
    const { language, t } = useI18n();
    const isEn = language === 'en';
    const room = useSelector((state) => state.room);
    const isEndpointStrategyEnabled = useSelector((state) => isLlmStrategyEnabled(state.game?.game));
    const factionNames = store.getState().game?.game?.factions;
    const [localOptions, setLocalOptions] = useState(() => buildFactionPlanOptions(store.getState().game.game, factionId));
    const [draftScopes, setDraftScopes] = useState(null);
    const [scopeStatus, setScopeStatus] = useState('');
    const [endpointId, setEndpointId] = useState('');
    const [requestPending, setRequestPending] = useState(false);
    const [endpointAdvice, setEndpointAdvice] = useState(null);
    const [endpointStatus, setEndpointStatus] = useState('');
    const pendingRequest = useRef(null);

    useEffect(() => () => pendingRequest.current?.abort(), []);

    const scopes = draftScopes ?? savedScopes;
    const scopesChanged = PLAYER_ENDPOINT_PLAN_SCOPES.some((id) => scopes.includes(id) !== savedScopes.includes(id));
    const endpointChoices = Object.entries(gameClient?.getAiConfigurations?.() || {}).flatMap(([id, rawConfig]) => {
        const endpoint = eligibleEndpoint(gameClient, room, id, rawConfig);
        return endpoint ? [{ id, host: endpoint.host, model: endpoint.config.model }] : [];
    });
    const selectedId = endpointChoices.some(({ id }) => id === endpointId) ? endpointId : '';

    const saveScopes = async () => {
        const accepted = await savePlanScopes(PLAYER_ENDPOINT_PLAN_SCOPES.filter((id) => scopes.includes(id)));
        if (accepted) setDraftScopes(null);
        setScopeStatus(accepted
            ? (isEn ? 'Permissions saved.' : '授权已保存。')
            : (isEn ? 'Could not save permissions. Try again.' : '授权保存失败，请重试。'));
    };

    const requestAdvice = async () => {
        if (pendingRequest.current || !selectedId || !isEndpointStrategyEnabled) return;
        const initial = store.getState();
        const game = initial.game.game;
        const rawConfig = gameClient?.getAiConfigurations?.()?.[selectedId];
        const endpoint = eligibleEndpoint(gameClient, initial.room, selectedId, rawConfig);
        if (!endpoint) {
            setEndpointStatus(isEn ? 'The selected endpoint is no longer available.' : '所选端点已不可用。');
            return;
        }

        const controller = new AbortController();
        const initialGrant = game.theaterStaffByFactionId?.[factionId];
        pendingRequest.current = controller;
        setRequestPending(true);
        setEndpointAdvice(null);
        setEndpointStatus(isEn ? 'Waiting for endpoint advice…' : '正在等待端点建议…');

        try {
            const result = await requestPlayerPlanAdvice({ state: game, factionId, config: endpoint.config, responseLanguage: language, signal: controller.signal });
            if (controller.signal.aborted) return;
            if (!result.ok) {
                setEndpointStatus(adviceErrorMessage(result.code, isEn));
                return;
            }

            const live = store.getState();
            const liveGame = live.game.game;
            const sameSeat = live.room?.isOnline === initial.room?.isOnline
                && live.room?.roomId === initial.room?.roomId
                && live.room?.hostPlayerId === initial.room?.hostPlayerId
                && (!live.room?.isOnline || live.room.myFactionId === factionId);
            if (!sameSeat || liveGame?.battlefieldSessionId !== game.battlefieldSessionId || !liveGame?.factions?.[factionId]) {
                setEndpointStatus(isEn ? 'The match authority changed. Request fresh advice.' : '对局指挥权已变化，请重新获取建议。');
                return;
            }

            setEndpointAdvice(result);
            const scope = result.option.scope;
            const liveGrant = liveGame.theaterStaffByFactionId?.[factionId];
            const liveEndpoint = eligibleEndpoint(gameClient, live.room, selectedId, gameClient?.getAiConfigurations?.()?.[selectedId]);
            const sameEndpoint = isSameAiEndpoint(liveEndpoint?.config, endpoint.config);
            const canApply = sameEndpoint && isLlmStrategyEnabled(liveGame)
                && (!live.room?.isOnline || Boolean(initial.room?.hostPlayerId))
                && scope && initialGrant?.endpointPlanScopes?.includes(scope)
                && liveGrant?.endpointPlanScopes?.includes(scope)
                && liveGrant.endpointGrantRevision === initialGrant.endpointGrantRevision;
            if (!canApply) {
                setEndpointStatus(isEn ? 'Endpoint advice is available for review.' : '已收到端点建议，可供查阅。');
                return;
            }

            const reply = await dispatch(submitPlayerOperations({
                factionId,
                actions: [{ type: ACTION_TYPES.APPLY_FACTION_PLAN, selection: result.selection, endpoint: true }],
                metadata: {
                    reason: '应用已授权的端点阵营计划',
                    ...(live.room?.isOnline ? { expectedHostPlayerId: initial.room.hostPlayerId } : {}),
                },
            }));
            if (controller.signal.aborted) return;
            const accepted = (reply?.payload?.playerOperationFeedback?.accepted ?? 0) > 0;
            setEndpointStatus(accepted
                ? (isEn ? 'The authorized plan was accepted.' : '已受理授权范围内的计划。')
                : (isEn ? 'The game rejected this plan. Request updated advice.' : '对局未受理该计划，请重新获取建议。'));
        } catch {
            if (!controller.signal.aborted) setEndpointStatus(adviceErrorMessage(null, isEn));
        } finally {
            if (pendingRequest.current === controller) {
                pendingRequest.current = null;
                if (!controller.signal.aborted) setRequestPending(false);
            }
        }
    };

    return (
        <Stack spacing={0.75}>
            <Stack direction="row" spacing={0.5} alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap">
                <Typography variant="caption" color="primary.light" fontWeight={700}>
                    {isEn ? 'Local plan suggestions' : '本地候选建议'}
                </Typography>
                <Button size="small" onClick={() => setLocalOptions(buildFactionPlanOptions(store.getState().game.game, factionId))}>
                    {isEn ? 'Refresh local advice' : '刷新本地建议'}
                </Button>
            </Stack>
            {localOptions.length ? (
                <Box component="ul" sx={{ m: 0, pl: 2.2 }}>
                    {localOptions.map((option) => (
                        <Typography component="li" variant="caption" key={option.id}>
                            {describePlan(option, t, isEn)}
                            {option.moneyCost > 0 && ` · ${isEn ? 'Cost' : '预算'} ${option.moneyCost.toLocaleString(language)}`}
                            {option.reason && <Typography component="span" variant="caption" color="text.secondary" display="block">{option.reason}</Typography>}
                        </Typography>
                    ))}
                </Box>
            ) : <Typography variant="caption" color="text.secondary">{isEn ? 'No current candidates.' : '当前没有候选建议。'}</Typography>}
            <Box component="fieldset" disabled={savingConfig} sx={{ border: 'none', p: 0, m: 0, minWidth: 0 }}>
                <Typography component="legend" variant="caption" fontWeight={700}>
                    {isEn ? 'Allow the endpoint to submit plans for' : '允许端点提交的计划范围'}
                </Typography>
                <Stack direction="row" useFlexGap flexWrap="wrap" columnGap={1}>
                    {PLAYER_ENDPOINT_PLAN_SCOPES.map((id) => (
                        <FormControlLabel
                            key={id}
                            sx={{ m: 0 }}
                            label={<Typography variant="caption">{SCOPE_LABELS[id][isEn ? 'en' : 'zh']}</Typography>}
                            control={(
                                <Checkbox
                                    size="small"
                                    checked={scopes.includes(id)}
                                    onChange={(_, checked) => {
                                        setDraftScopes(checked ? [...scopes, id] : scopes.filter((value) => value !== id));
                                        setScopeStatus('');
                                    }}
                                />
                            )}
                        />
                    ))}
                </Stack>
                <Button size="small" variant="outlined" disabled={savingConfig || !scopesChanged} onClick={saveScopes}>
                    {isEn ? 'Save permissions' : '保存授权'}
                </Button>
            </Box>
            <Typography variant="caption" role="status" color="text.secondary">{scopeStatus}</Typography>
            {!isEndpointStrategyEnabled ? (
                <Typography variant="caption" color="text.secondary">{adviceErrorMessage('llm_disabled', isEn)}</Typography>
            ) : endpointChoices.length > 0 ? (
                <>
                    <TextField
                        select fullWidth size="small"
                        label={isEn ? 'Plan advice endpoint' : '计划建议端点'}
                        value={selectedId}
                        disabled={requestPending}
                        onChange={(event) => setEndpointId(event.target.value)}
                    >
                        {endpointChoices.map(({ id, host, model }) => (
                            <MenuItem key={id} value={id}>{factionNames?.[id]?.name || id} · {model} · {host}</MenuItem>
                        ))}
                    </TextField>
                    <Typography variant="caption" color="text.secondary">
                        {isEn ? 'Requesting sends plan candidates to the selected endpoint. Advice is submitted automatically within saved permissions.' : '获取建议会将候选计划发送到所选端点。符合已保存授权范围的建议将自动提交。'}
                    </Typography>
                    <Button size="small" variant="outlined" disabled={!selectedId || requestPending || savingConfig} onClick={requestAdvice} sx={{ alignSelf: 'flex-start' }}>
                        {isEn ? 'Request endpoint advice' : '获取端点建议'}
                    </Button>
                </>
            ) : <Typography variant="caption" color="text.secondary">{isEn ? 'No endpoint is available to this client.' : '当前客户端没有可用的模型端点。'}</Typography>}
            {endpointAdvice && (
                <Typography variant="caption" color="text.primary">
                    {describePlan(endpointAdvice.option, t, isEn)}
                    {endpointAdvice.selection.reasoningSummary && ` · ${endpointAdvice.selection.reasoningSummary}`}
                </Typography>
            )}
            <Typography variant="caption" role="status" color="text.secondary">{endpointStatus}</Typography>
        </Stack>
    );
}

export default function PlayerPlanAdviceControls(props) {
    const { language } = useI18n();
    const isEn = language === 'en';
    const [expanded, setExpanded] = useState(false);
    const adviceId = useId();

    return (
        <Box sx={{ mt: 0.75, pt: 0.6, borderTop: '1px solid rgba(148, 163, 184, 0.16)' }}>
            <Button size="small" aria-expanded={expanded} aria-controls={adviceId} onClick={() => setExpanded(!expanded)}>
                {expanded ? (isEn ? 'Hide plan advice' : '收起计划建议') : (isEn ? 'View plan advice' : '查看计划建议')}
            </Button>
            <Box id={adviceId} hidden={!expanded}>
                {expanded && <PlanAdvice {...props} />}
            </Box>
        </Box>
    );
}
