/**
 * @file AiControlSwitches.jsx
 * @description AI 三层开关的 UI 控制。
 *
 * 三个开关彼此独立，对应 GDD FR-002：
 * - 世界自演化：城市的自动运转（Agent / 日常 Job / 定居点演化）。
 * - 本地势力规划：无 LLM 时 AI 势力是否仍主动做战略决策。
 * - LLM 战略：是否把 AI 决策交给大模型。
 *
 * UI 必须说明三者的区别，因此每项都带一行说明文字。
 */

import React, { useEffect, useId, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
    Box,
    Chip,
    FormControl,
    FormControlLabel,
    InputAdornment,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    Switch,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import { useI18n } from '../i18n/I18nContext.jsx';
import { useGameClient } from '../hooks/useGameClient.js';
import { aiControlSwitchChanged } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import {
    AI_CONTROL_SWITCH_DESCRIPTION_KEYS,
    AI_CONTROL_SWITCH_KEYS,
    AI_CONTROL_SWITCH_LABEL_KEYS,
    describeAiControlSettings,
} from '@silicon-hegemony/core/game/aiControlSwitches.js';
import {
    DEFAULT_AI_REASONING_EFFORT,
    DEFAULT_AI_TIMEOUT_SEC,
    MAX_AI_TIMEOUT_SEC,
    MIN_AI_TIMEOUT_SEC,
    normalizeAiConfig,
    normalizeAiTimeoutSec,
} from '@silicon-hegemony/core/services/aiProviders.js';

const RUNTIME_EFFORT_KEYS = Object.freeze([
    'max',
    'xhigh',
    'high',
    'medium',
    'low',
    'off',
]);

function AiControlSwitches() {
    const dispatch = useDispatch();
    const gameClient = useGameClient();
    const { t } = useI18n();
    const rawAiControls = useSelector((state) => state.game?.game?.aiControls);
    const room = useSelector(selectRoom);
    const isOnline = Boolean(room?.isOnline && gameClient?.isOnline);
    const readOnly = isOnline && !room?.isHost;
    const { controls:aiControls,mode,labelKey }=describeAiControlSettings({ aiControls:rawAiControls });
    const hintId=useId();

    const firstAiCfg = Object.values(gameClient?.getAiConfigurations?.() || {})[0];
    const normalizedFirst = normalizeAiConfig(firstAiCfg || {});
    const [reasoningEffort, setReasoningEffort] = useState(normalizedFirst.reasoningEffort || DEFAULT_AI_REASONING_EFFORT);
    const [timeoutSec, setTimeoutSec] = useState(normalizedFirst.timeoutSec ?? DEFAULT_AI_TIMEOUT_SEC);

    useEffect(() => {
        const cfg = Object.values(gameClient?.getAiConfigurations?.() || {})[0];
        if (!cfg) return;
        const norm = normalizeAiConfig(cfg);
        setReasoningEffort(norm.reasoningEffort || DEFAULT_AI_REASONING_EFFORT);
        setTimeoutSec(norm.timeoutSec ?? DEFAULT_AI_TIMEOUT_SEC);
    }, [gameClient]);

    const handleToggle = (key) => (event) => {
        if (readOnly) return;
        if (isOnline) {
            void gameClient.setAiControlSwitch(key, event.target.checked);
            return;
        }
        dispatch(aiControlSwitchChanged({ key, enabled: event.target.checked }));
    };

    const handleEffortChange = (event) => {
        if (readOnly) return;
        const nextEffort = event.target.value;
        setReasoningEffort(nextEffort);
        gameClient?.updateGlobalAiRuntimeOptions?.({ reasoningEffort: nextEffort });
    };

    const handleTimeoutChange = (event) => {
        if (readOnly) return;
        const raw = Number(event.target.value);
        setTimeoutSec(event.target.value);
        if (Number.isFinite(raw) && raw >= MIN_AI_TIMEOUT_SEC) {
            const clamped = normalizeAiTimeoutSec(raw);
            gameClient?.updateGlobalAiRuntimeOptions?.({ timeoutSec: clamped });
        }
    };

    const handleTimeoutBlur = () => {
        if (readOnly) return;
        const clamped = normalizeAiTimeoutSec(timeoutSec);
        setTimeoutSec(clamped);
        gameClient?.updateGlobalAiRuntimeOptions?.({ timeoutSec: clamped });
    };

    return (
        <Box data-testid="ai-autonomy-settings">
            <Stack direction="row" alignItems="center" sx={{ mb: 1, flexWrap:'wrap', gap:1 }}>
                <Typography variant="h6">{t('aiControls.title')}</Typography>
                <Chip
                    size="small"
                    data-autonomy-mode={mode}
                    color={aiControls.llmStrategyEnabled?'info':mode==='local_only'?'success':'default'}
                    label={t(labelKey)}
                    sx={{maxWidth:'100%',height:'auto',minHeight:24,'& .MuiChip-label':{overflow:'visible',whiteSpace:'normal',py:.35}}}
                />
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                {t('aiControls.subtitle')}
            </Typography>
            <Stack spacing={0.5}>
                {AI_CONTROL_SWITCH_KEYS.map((key) => (
                    <Tooltip key={key} title={t(AI_CONTROL_SWITCH_DESCRIPTION_KEYS[key])} placement="left">
                        <FormControlLabel
                            sx={{
                                alignItems: 'flex-start',
                                mx: 0,
                                my: 0.35,
                                '& .MuiFormControlLabel-label': { flex: 1, minWidth: 0 },
                            }}
                            control={(
                                <Switch
                                    size="small"
                                    disabled={readOnly}
                                    checked={Boolean(aiControls[key])}
                                    onChange={handleToggle(key)}
                                    sx={{ flexShrink: 0, mr: 1.25, mt: 0.15 }}
                                    slotProps={{ input: { 'aria-label':t(AI_CONTROL_SWITCH_LABEL_KEYS[key]),
                                        'aria-describedby':hintId+'-'+key, 'data-testid':'ai-control-'+key } }}
                                />
                            )}
                            label={(
                                <Box>
                                    <Typography variant="body2" fontWeight={600}>{t(AI_CONTROL_SWITCH_LABEL_KEYS[key])}</Typography>
                                    <Typography id={hintId+'-'+key} variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.35 }}>
                                        {t(AI_CONTROL_SWITCH_DESCRIPTION_KEYS[key])}
                                    </Typography>
                                </Box>
                            )}
                        />
                    </Tooltip>
                ))}
            </Stack>
            {aiControls.llmStrategyEnabled && (
                <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                    <FormControl size="small" sx={{ flex: 1 }} disabled={readOnly}>
                        <InputLabel id="live-ai-reasoning-effort-label">
                            {t('settings.reasoningEffort')}
                        </InputLabel>
                        <Select
                            labelId="live-ai-reasoning-effort-label"
                            label={t('settings.reasoningEffort')}
                            value={reasoningEffort}
                            onChange={handleEffortChange}
                            data-testid="live-ai-reasoning-effort"
                        >
                            {RUNTIME_EFFORT_KEYS.map((effortValue) => (
                                <MenuItem key={effortValue} value={effortValue}>
                                    {t(`settings.effort.${effortValue}`)}
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <TextField
                        label={t('settings.timeoutSec')}
                        type="number"
                        size="small"
                        disabled={readOnly}
                        sx={{ width: 108 }}
                        value={timeoutSec}
                        onChange={handleTimeoutChange}
                        onBlur={handleTimeoutBlur}
                        inputProps={{ min: MIN_AI_TIMEOUT_SEC, max: MAX_AI_TIMEOUT_SEC, step: 10 }}
                        InputProps={{
                            endAdornment: <InputAdornment position="end">s</InputAdornment>,
                        }}
                        data-testid="live-ai-timeout-sec"
                    />
                </Stack>
            )}
        </Box>
    );
}

export default AiControlSwitches;
