import React, { useEffect, useState } from 'react';
import {
    Box,
    Chip,
    CircularProgress,
    Container,
    IconButton,
    Stack,
    Tooltip,
    Typography,
} from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import GroupsIcon from '@mui/icons-material/Groups';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import VolumeUpIcon from '@mui/icons-material/VolumeUp';
import VolumeOffIcon from '@mui/icons-material/VolumeOff';
import { readSaveSlots } from '@silicon-hegemony/core/services/saveGameStorage.js';
import { resolveMultiplayerEndpoints } from '@silicon-hegemony/core/services/client/OnlineGameClient.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { useAccessibilityPrefs } from '../hooks/useAccessibilityPrefs.js';
import { tacticalAudio } from '../services/tacticalAudio.js';
import LanguageSwitcher from './LanguageSwitcher.jsx';
import SaveLoadDialog from './SaveLoadDialog.jsx';

function WarRoomCrest() {
    return (
        <Box
            component="svg"
            viewBox="0 0 64 64"
            aria-hidden="true"
            sx={{
                width: 48,
                height: 48,
                flexShrink: 0,
                filter: 'drop-shadow(0 4px 12px rgba(217, 168, 78, 0.25))',
            }}
        >
            <polygon
                points="32,3 59,18 59,46 32,61 5,46 5,18"
                fill="rgba(13, 18, 28, 0.92)"
                stroke="#d9a84e"
                strokeWidth="1.8"
            />
            <polygon
                points="32,10 52,21.5 52,42.5 32,54 12,42.5 12,21.5"
                fill="none"
                stroke="rgba(56, 217, 245, 0.45)"
                strokeWidth="1.2"
            />
            <circle cx="32" cy="32" r="9" fill="none" stroke="#d9a84e" strokeWidth="1.6" />
            <circle cx="32" cy="32" r="3" fill="#38d9f5" />
        </Box>
    );
}

function ModeCardButton({
    testId,
    primary = false,
    disabled = false,
    icon,
    title,
    description,
    badge = null,
    onClick,
}) {
    return (
        <Box
            component="button"
            type="button"
            data-testid={testId}
            disabled={disabled}
            onClick={onClick}
            className={`sh-mode-card ${primary ? 'sh-mode-card--primary' : ''}`}
            sx={{
                width: '100%',
                textAlign: 'left',
                px: 2.25,
                py: primary ? 1.8 : 1.5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 1.5,
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.5 : 1,
                color: 'inherit',
                fontFamily: 'inherit',
            }}
        >
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                <Box
                    sx={{
                        width: primary ? 42 : 38,
                        height: primary ? 42 : 38,
                        borderRadius: '5px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        bgcolor: primary ? 'rgba(217, 168, 78, 0.2)' : 'rgba(56, 217, 245, 0.1)',
                        border: primary ? '1px solid rgba(217, 168, 78, 0.5)' : '1px solid rgba(56, 217, 245, 0.24)',
                        color: primary ? 'primary.light' : 'secondary.light',
                    }}
                >
                    {icon}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography
                            variant={primary ? 'subtitle1' : 'body1'}
                            className="sh-display"
                            fontWeight={700}
                            sx={{ color: primary ? 'primary.light' : 'text.primary' }}
                        >
                            {title}
                        </Typography>
                        {badge}
                    </Stack>
                    <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ display: 'block', mt: 0.25, lineHeight: 1.4 }}
                    >
                        {description}
                    </Typography>
                </Box>
            </Stack>
            <ArrowForwardIcon
                fontSize="small"
                sx={{
                    flexShrink: 0,
                    color: primary ? 'primary.light' : 'text.secondary',
                    opacity: disabled ? 0.35 : 0.85,
                }}
            />
        </Box>
    );
}

export default function ModeSelectionScreen({ onSetMode, onLoadSlot, isConnecting }) {
    const { t } = useI18n();
    const { prefs, toggleMuted } = useAccessibilityPrefs();
    const [saveDialogOpen, setSaveDialogOpen] = useState(false);
    const [saveCount, setSaveCount] = useState(0);
    const [mpStatus, setMpStatus] = useState(null);

    useEffect(() => {
        let cancelled = false;
        Promise.resolve().then(() => readSaveSlots()).then((slots) => {
            if (!cancelled) setSaveCount(Object.values(slots).filter((slot) => slot.payload).length);
        }).catch(() => {
            if (!cancelled) setSaveCount(null);
        });
        return () => { cancelled = true; };
    }, [saveDialogOpen]);

    useEffect(() => {
        const controller = new AbortController();
        const { apiBase } = resolveMultiplayerEndpoints();
        fetch(`${apiBase}/status`, { signal: controller.signal, cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (!controller.signal.aborted && data?.ok) {
                    setMpStatus(data);
                }
            })
            .catch(() => {});
        return () => controller.abort();
    }, []);

    return (
        <Box className="sh-backdrop-stage" sx={{ display: 'flex', alignItems: 'center', py: { xs: 2.5, md: 4 } }}>
            <Box className="sh-backdrop-grid" />
            <Container maxWidth="sm" sx={{ position: 'relative', zIndex: 1 }}>
                <Box className="sh-hero-card" sx={{ p: { xs: 2.25, sm: 3.25 } }}>
                    {/* Top Eyebrow & Language / Mute Controls */}
                    <Stack
                        direction="row"
                        justifyContent="space-between"
                        alignItems="center"
                        spacing={1.25}
                        flexWrap="wrap"
                        useFlexGap
                        sx={{
                            pb: 1.75,
                            mb: 2.5,
                            borderBottom: '1px solid rgba(217, 168, 78, 0.18)',
                        }}
                    >
                        <Stack direction="row" spacing={1} alignItems="center">
                            <Box className="game-status-dot" />
                            <Typography
                                variant="caption"
                                className="sh-mono"
                                sx={{ color: 'primary.light', letterSpacing: '0.1em', fontWeight: 700 }}
                            >
                                {t('title.eyebrow')}
                            </Typography>
                        </Stack>
                        <Stack direction="row" spacing={0.85} alignItems="center">
                            <Tooltip title={prefs.soundMuted ? t('hud.unmuteAudio') : t('hud.muteAudio')}>
                                <IconButton
                                    size="small"
                                    onClick={() => {
                                        const nextMuted = !prefs.soundMuted;
                                        toggleMuted();
                                        if (!nextMuted) {
                                            setTimeout(() => tacticalAudio.playClick(), 0);
                                        }
                                    }}
                                    aria-label={prefs.soundMuted ? t('hud.unmuteAudio') : t('hud.muteAudio')}
                                    sx={{
                                        border: '1px solid rgba(148, 163, 184, 0.24)',
                                        borderRadius: '4px',
                                        color: prefs.soundMuted ? 'text.secondary' : 'primary.light',
                                    }}
                                >
                                    {prefs.soundMuted ? <VolumeOffIcon fontSize="small" /> : <VolumeUpIcon fontSize="small" />}
                                </IconButton>
                            </Tooltip>
                            <LanguageSwitcher compact />
                        </Stack>
                    </Stack>

                    {/* Title Brand */}
                    <Stack direction="row" spacing={1.75} alignItems="center" sx={{ mb: 2.75 }}>
                        <WarRoomCrest />
                        <Box sx={{ minWidth: 0 }}>
                            <Typography
                                variant="h4"
                                className="sh-display"
                                sx={{
                                    fontWeight: 800,
                                    letterSpacing: '0.06em',
                                    fontSize: { xs: '1.4rem', sm: '1.75rem' },
                                    color: 'text.primary',
                                }}
                            >
                                {t('title.wordmark')}
                            </Typography>
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.35 }}>
                                {t('title.tagline')}
                            </Typography>
                        </Box>
                    </Stack>

                    {/* Focused Action Cards */}
                    <Stack spacing={1.25}>
                        <ModeCardButton
                            testId="start-local-btn"
                            primary
                            icon={<PlayArrowIcon />}
                            title={t('mode.local')}
                            description={t('mode.localDescription')}
                            onClick={() => {
                                tacticalAudio.playClick();
                                onSetMode('local');
                            }}
                        />

                        <ModeCardButton
                            testId="load-operation-btn"
                            disabled={saveCount === 0}
                            icon={<FolderOpenIcon />}
                            title={t('title.loadOperation')}
                            description={t('title.loadOperationDesc')}
                            badge={(
                                <Chip
                                    size="small"
                                    label={saveCount ?? '—'}
                                    color={saveCount > 0 ? 'secondary' : 'default'}
                                    variant="outlined"
                                    sx={{ height: 18, fontSize: '0.68rem', fontFamily: 'var(--sh-font-mono)' }}
                                />
                            )}
                            onClick={() => {
                                tacticalAudio.playTab();
                                setSaveDialogOpen(true);
                            }}
                        />

                        <ModeCardButton
                            testId="start-online-btn"
                            disabled={isConnecting}
                            icon={isConnecting ? <CircularProgress size={18} color="inherit" /> : <GroupsIcon />}
                            title={t('mode.online')}
                            description={t('mode.onlineDescription')}
                            badge={(
                                <Chip
                                    size="small"
                                    color={mpStatus ? 'success' : 'secondary'}
                                    variant="outlined"
                                    label={mpStatus
                                        ? t('online.serverOnline', {
                                            rooms: mpStatus.totalRooms ?? 0,
                                            players: mpStatus.connectedPlayers ?? 0,
                                        })
                                        : t('online.serverReady')}
                                    sx={{ height: 18, fontSize: '0.66rem', fontFamily: 'var(--sh-font-mono)' }}
                                />
                            )}
                            onClick={() => {
                                tacticalAudio.playClick();
                                onSetMode('online');
                            }}
                        />
                    </Stack>

                    <SaveLoadDialog
                        open={saveDialogOpen}
                        onClose={() => setSaveDialogOpen(false)}
                        mode="load"
                        onLoad={(slotId) => onLoadSlot(slotId)}
                    />
                </Box>
            </Container>
        </Box>
    );
}
