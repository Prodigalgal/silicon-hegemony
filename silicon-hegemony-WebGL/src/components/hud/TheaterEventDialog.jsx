import React, { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
    Box,
    Button,
    Chip,
    LinearProgress,
    Paper,
    Stack,
    Typography,
} from '@mui/material';
import PublicIcon from '@mui/icons-material/Public';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import {
    THEATER_EVENT_DECISION_WINDOW_MS,
    isTheaterEventOptionAvailableForEra,
} from '@silicon-hegemony/core/game/theaterEventsSystem.js';
import { getEraDefinition } from '@silicon-hegemony/core/game/eraCatalog.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectPrimaryHumanFaction } from '@silicon-hegemony/core/store/selectors.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';

export default function TheaterEventDialog() {
    const dispatch = useDispatch();
    const { language } = useI18n();
    const isEn = language === 'en';
    const humanFaction = useSelector(selectPrimaryHumanFaction);
    const activeEvent = useSelector((state) => state.game?.game?.theaterEvents?.activeEvent ?? null);
    const simNowMs = useSelector((state) => activeEvent ? Number(state.game?.game?.simulationTimeMs) || 0 : 0);
    const [submitting, setSubmitting] = useState(false);

    if (!humanFaction || humanFaction.isDefeated || !activeEvent || activeEvent.choicesByFactionId?.[humanFaction.id]) {
        return null;
    }

    const remainMs = Math.max(0, (activeEvent.expiresAtMs ?? simNowMs) - simNowMs);
    const remainSec = Math.ceil(remainMs / 1000);
    const pct = Math.max(0, Math.min(100, Math.round((remainMs / THEATER_EVENT_DECISION_WINDOW_MS) * 100)));

    const handlePick = async (option) => {
        if (submitting) return;
        setSubmitting(true);
        try {
            tacticalAudio.playOrder();
            const res = await dispatch(submitPlayerOperations({
                factionId: humanFaction.id,
                actions: [{
                    type: ACTION_TYPES.RESOLVE_THEATER_EVENT,
                    event_id: activeEvent.id,
                    option_id: option.id,
                }],
                metadata: { reason: `地缘事件抉择：${option.labelZh}` },
            }));
            if ((res?.payload?.playerOperationFeedback?.accepted ?? 0) > 0) {
                dispatch(showSnackbar({
                    message: isEn ? `Decision enacted: ${option.labelEn}` : `已执行战区抉择：${option.labelZh}`,
                    severity: 'success',
                }));
            }
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Paper
            data-testid="theater-event-dialog"
            elevation={8}
            sx={{
                position: 'absolute',
                top: 66,
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 32,
                width: { xs: 'calc(100vw - 28px)', sm: 520 },
                p: 1.6,
                borderRadius: '8px',
                border: '1px solid rgba(250, 204, 21, 0.58)',
                borderTop: '3px solid #f59e0b',
                bgcolor: 'rgba(8, 13, 22, 0.96)',
                boxShadow: '0 20px 48px rgba(2, 6, 18, 0.78)',
            }}
        >
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 0.6 }}>
                <Stack direction="row" spacing={0.75} alignItems="center">
                    <PublicIcon sx={{ fontSize: 18, color: 'warning.light' }} />
                    <Typography variant="subtitle2" className="sh-display" color="warning.light" fontWeight={800}>
                        {isEn ? activeEvent.titleEn : activeEvent.titleZh}
                    </Typography>
                </Stack>
                <Chip
                    size="small"
                    color="warning"
                    variant="outlined"
                    className="sh-mono"
                    label={isEn ? `${remainSec}s left` : `剩余 ${remainSec}s`}
                    sx={{ height: 20, fontSize: '0.66rem', fontWeight: 700 }}
                />
            </Stack>
            <LinearProgress
                variant="determinate"
                value={pct}
                color="warning"
                sx={{ height: 3, borderRadius: 2, mb: 0.85, bgcolor: 'rgba(148, 163, 184, 0.16)' }}
            />
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.1, lineHeight: 1.5 }}>
                {isEn ? activeEvent.summaryEn : activeEvent.summaryZh}
            </Typography>
            <Stack spacing={0.65}>
                {(activeEvent.options || []).map((opt) => {
                    const availableInEra = isTheaterEventOptionAvailableForEra(humanFaction, opt);
                    const requiredEra = availableInEra ? null : getEraDefinition(opt.minEraId ?? 'modern');
                    const requirement = requiredEra && (isEn
                        ? ` · Requires ${requiredEra.en}`
                        : ` · 需达到${requiredEra.zh}`);
                    return <Button
                        key={opt.id}
                        fullWidth
                        size="small"
                        variant="outlined"
                        color="primary"
                        disabled={submitting || !availableInEra || remainMs <= 0}
                        data-testid={`theater-event-opt-${opt.id}`}
                        onClick={() => handlePick(opt)}
                        sx={{
                            justifyContent: 'flex-start',
                            textAlign: 'left',
                            px: 1.2,
                            py: 0.65,
                            fontSize: '0.74rem',
                            borderColor: 'rgba(217, 168, 78, 0.35)',
                            '&:hover': { bgcolor: 'rgba(217, 168, 78, 0.14)', borderColor: 'rgba(250, 204, 21, 0.7)' },
                        }}
                    >
                        {isEn ? opt.labelEn : opt.labelZh}
                        {requirement}
                    </Button>;
                })}
            </Stack>
        </Paper>
    );
}
