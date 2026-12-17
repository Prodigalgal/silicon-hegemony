import React, { useRef, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import {
    Box,
    Chip,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { STAFF_POSTURES } from '@silicon-hegemony/core/game/theaterStaffSystem.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import PlayerPlanAdviceControls from './PlayerPlanAdviceControls.jsx';

const POSTURE_ITEMS = [
    { id: STAFF_POSTURES.DEFEND_LINE, zh: '本土固守', en: 'Homeland Defense', color: 'info' },
    { id: STAFF_POSTURES.BALANCED_PUSH, zh: '稳步反推', en: 'Balanced Push', color: 'success' },
    { id: STAFF_POSTURES.BLITZ_BREAKTHROUGH, zh: '装甲穿插', en: 'Blitz Push', color: 'error' },
    { id: STAFF_POSTURES.LOGISTICS_FIRST, zh: '后勤优先', en: 'Logistics', color: 'warning' },
];

export default function TheaterStaffCard() {
    const isOnline = useSelector((state) => Boolean(state.room?.isOnline));
    const roomId = useSelector((state) => state.room?.roomId);
    const hostPlayerId = useSelector((state) => state.room?.hostPlayerId);
    const sessionId = useSelector((state) => state.game?.game?.battlefieldSessionId);
    const factionId = useSelector((state) => {
        const factions = state.game?.game?.factions;
        if (state.room?.isOnline) {
            const id = state.room.myFactionId;
            return id && factions?.[id]?.isHuman ? id : null;
        }
        return Object.values(factions || {}).find((item) => item?.isHuman)?.id;
    });

    if (!factionId) return null;

    return <StaffControls key={JSON.stringify([isOnline, roomId, hostPlayerId, sessionId, factionId])} factionId={factionId} />;
}

function StaffControls({ factionId }) {
    const dispatch = useDispatch();
    const store = useStore();
    const { language } = useI18n();
    const isEn = language === 'en';
    const staffConfig = useSelector((state) => state.game?.game?.theaterStaffByFactionId?.[factionId]);
    const hasPlanAdvice = useSelector((state) => Boolean(state.game?.game?.pixelSandboxEnabled));
    const [directiveDraft, setDirectiveDraft] = useState(staffConfig?.directive || '');
    const [busy, setBusy] = useState(false);
    const configPending = useRef(false);

    const enabled = Boolean(staffConfig?.enabled);
    const posture = staffConfig?.posture || STAFF_POSTURES.DEFEND_LINE;
    const recentActions = Array.isArray(staffConfig?.recentActions) ? staffConfig.recentActions : [];

    const submitConfig = async (options, reason) => {
        if (configPending.current) return false;
        configPending.current = true;
        setBusy(true);
        try {
            const res = await dispatch(submitPlayerOperations({
                factionId,
                actions: [{ type: ACTION_TYPES.CONFIGURE_THEATER_STAFF, ...options }],
                metadata: { reason },
            }));
            return (res?.payload?.playerOperationFeedback?.accepted ?? 0) > 0;
        } finally {
            configPending.current = false;
            setBusy(false);
        }
    };

    const applyConfig = async (nextEnabled, nextPosture, nextDirective) => {
        tacticalAudio.playClick();
        const accepted = await submitConfig(
            { enabled: nextEnabled, posture: nextPosture, directive: nextDirective },
            nextEnabled ? '启用 AI 战区参谋长托管' : '关闭 AI 战区参谋长托管',
        );
        if (!accepted) return;
        dispatch(showSnackbar({
            message: nextEnabled
                ? (isEn ? `AI Chief of Staff active (${nextPosture}).` : 'AI 战区参谋长已接管前线微操（始终为你保留应急 AP）。')
                : (isEn ? 'AI Chief of Staff standing down.' : '已暂停 AI 战区参谋长，恢复全手动指挥。'),
            severity: nextEnabled ? 'success' : 'info',
        }));
    };

    const savePlanScopes = (endpointPlanScopes) => {
        const current = store.getState().game?.game?.theaterStaffByFactionId?.[factionId];
        return submitConfig({
            enabled: Boolean(current?.enabled),
            posture: current?.posture || STAFF_POSTURES.DEFEND_LINE,
            directive: current?.directive || '',
            endpointPlanScopes,
        }, '保存阵营计划端点授权');
    };

    return (
        <Box
            data-testid="theater-staff-card"
            sx={{
                p: 1.15,
                borderRadius: 1.2,
                border: '1px solid',
                borderColor: enabled ? 'rgba(56, 217, 245, 0.5)' : 'rgba(148, 163, 184, 0.22)',
                bgcolor: enabled ? 'rgba(14, 116, 144, 0.14)' : 'rgba(15, 23, 42, 0.55)',
            }}
        >
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={0.75}>
                <Stack direction="row" alignItems="center" spacing={0.6}>
                    <SmartToyIcon sx={{ fontSize: 16, color: enabled ? 'secondary.light' : 'text.secondary' }} />
                    <Typography variant="caption" fontWeight={800} color={enabled ? 'secondary.light' : 'text.primary'}>
                        {isEn ? 'AI Chief of Staff (Auto-Command)' : 'AI 战区参谋长 · 自动托管'}
                    </Typography>
                </Stack>
                <Switch
                    size="small"
                    checked={enabled}
                    disabled={busy}
                    inputProps={{
                        'data-testid': 'theater-staff-switch',
                        'aria-label': isEn ? 'AI Chief of Staff (Auto-Command)' : 'AI 战区参谋长 · 自动托管',
                    }}
                    onChange={(e) => applyConfig(e.target.checked, posture, directiveDraft)}
                />
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, mb: 0.7, fontSize: '0.66rem' }}>
                {isEn
                    ? 'Auto-intercepts homeland threats, rushes airlift/ground ammo convoys, builds bottleneck facilities, and exploits weak enemy flanks (never declares war).'
                    : '智能拦截本土威胁、急派空运/陆运补弹车队、按瓶颈补建关键设施，并捕捉交战国薄弱侧翼扩大战果（绝不擅自对和平国宣战）。'}
            </Typography>
            <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45, mb: 0.75 }}>
                {POSTURE_ITEMS.map((item) => (
                    <Chip
                        key={item.id}
                        size="small"
                        clickable
                        disabled={busy}
                        color={posture === item.id ? item.color : 'default'}
                        variant={posture === item.id ? 'filled' : 'outlined'}
                        label={isEn ? item.en : item.zh}
                        onClick={() => applyConfig(true, item.id, directiveDraft)}
                        sx={{ height: 21, fontSize: '0.64rem', fontWeight: 700 }}
                    />
                ))}
            </Stack>
            <TextField
                size="small"
                fullWidth
                placeholder={isEn ? 'Optional theater directive (e.g. hold eastern river line)...' : '可选战区指示（例如：优先死守东北重镇，余力侧翼包抄）'}
                value={directiveDraft}
                onChange={(e) => setDirectiveDraft(e.target.value)}
                onBlur={() => {
                    if (directiveDraft !== (staffConfig?.directive || '')) {
                        applyConfig(enabled, posture, directiveDraft);
                    }
                }}
                inputProps={{ maxLength: 120, style: { fontSize: '0.72rem', padding: '5px 8px' } }}
            />
            {recentActions.length > 0 && (
                <Box sx={{ mt: 0.75, pt: 0.6, borderTop: '1px solid rgba(148, 163, 184, 0.16)' }}>
                    <Typography variant="caption" color="primary.light" fontWeight={700} sx={{ display: 'block', fontSize: '0.64rem', mb: 0.35 }}>
                        {isEn ? 'Recent Staff Orders' : '参谋长近期自动处置'}
                    </Typography>
                    <Stack spacing={0.35}>
                        {recentActions.slice(0, 4).map((act, idx) => (
                            <Typography key={`${act.atMs}-${idx}`} variant="caption" color="text.secondary" sx={{ fontSize: '0.64rem', lineHeight: 1.35 }}>
                                · [D{act.day}] {act.text}
                            </Typography>
                        ))}
                    </Stack>
                </Box>
            )}
            {hasPlanAdvice && (
                <PlayerPlanAdviceControls
                    factionId={factionId}
                    savedScopes={staffConfig?.endpointPlanScopes}
                    savePlanScopes={savePlanScopes}
                    savingConfig={busy}
                />
            )}
        </Box>
    );
}
