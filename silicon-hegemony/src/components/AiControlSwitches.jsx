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

import React from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Box, Chip, FormControlLabel, Stack, Switch, Tooltip, Typography } from '@mui/material';
import { useI18n } from '../i18n/I18nContext.jsx';
import { aiControlSwitchChanged } from '@silicon-hegemony/core/store/gameSlice.js';
import {
    AI_CONTROL_SWITCH_DESCRIPTION_KEYS,
    AI_CONTROL_SWITCH_KEYS,
    AI_CONTROL_SWITCH_LABEL_KEYS,
    normalizeAiControlSwitches,
    readAiControlSwitches,
} from '@silicon-hegemony/core/game/aiControlSwitches.js';

function AiControlSwitches() {
    const dispatch = useDispatch();
    const { t } = useI18n();
    const game = useSelector((state) => state.game.game);
    const aiControls = normalizeAiControlSwitches(readAiControlSwitches(game));

    const handleToggle = (key) => (event) => {
        dispatch(aiControlSwitchChanged({ key, enabled: event.target.checked }));
    };

    return (
        <Box>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="h6">{t('aiControls.title')}</Typography>
                <Chip
                    size="small"
                    color={aiControls.llmStrategyEnabled ? 'info' : 'success'}
                    label={aiControls.llmStrategyEnabled ? t('aiControls.modeLlm') : t('aiControls.modeLocal')}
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
                                    checked={Boolean(aiControls[key])}
                                    onChange={handleToggle(key)}
                                    sx={{ flexShrink: 0, mr: 1.25, mt: 0.15 }}
                                    inputProps={{ 'aria-label': t(AI_CONTROL_SWITCH_LABEL_KEYS[key]) }}
                                />
                            )}
                            label={(
                                <Box>
                                    <Typography variant="body2" fontWeight={600}>{t(AI_CONTROL_SWITCH_LABEL_KEYS[key])}</Typography>
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.35 }}>
                                        {t(AI_CONTROL_SWITCH_DESCRIPTION_KEYS[key])}
                                    </Typography>
                                </Box>
                            )}
                        />
                    </Tooltip>
                ))}
            </Stack>
        </Box>
    );
}

export default AiControlSwitches;
