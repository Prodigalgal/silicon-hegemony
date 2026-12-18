import React, { useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import {
    Alert,
    Box,
    Button,
    Chip,
    Divider,
    Drawer,
    FormControlLabel,
    IconButton,
    Paper,
    Slider,
    Stack,
    Switch,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
    useMediaQuery,
} from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';
import CloseIcon from '@mui/icons-material/Close';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import ExitToAppIcon from '@mui/icons-material/ExitToApp';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import KeyboardIcon from '@mui/icons-material/Keyboard';
import MapIcon from '@mui/icons-material/Map';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SaveIcon from '@mui/icons-material/Save';
import SettingsIcon from '@mui/icons-material/Settings';
import VolumeUpIcon from '@mui/icons-material/VolumeUp';
import { togglePause } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import {
    mapThemeModeSet,
    selectMapThemeMode,
    showSnackbar,
} from '@silicon-hegemony/core/store/uiSlice.js';
import { writeSaveSlot } from '@silicon-hegemony/core/services/saveGameStorage.js';
import {
    areInfoPanelViewModelsEqual,
    selectInfoPanelViewModel,
} from '@silicon-hegemony/core/store/hudSnapshotSelectors.js';
import { STRATEGIC_MAP_THEMES } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { useGameClient } from '../../hooks/useGameClient.js';
import { useAccessibilityPrefs } from '../../hooks/useAccessibilityPrefs.js';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import AiControlSwitches from '../AiControlSwitches.jsx';
import { resolveCivicFxEnvironment } from '../../map-webgl3d/civicFxEnvironment.js';
import LanguageSwitcher from '../LanguageSwitcher.jsx';
import SaveLoadDialog from '../SaveLoadDialog.jsx';

function formatGameStatusLabel(t, gameStatus, isPaused) {
    if (isPaused && gameStatus !== 'finished' && gameStatus !== 'setup') {
        return t('game.status.paused');
    }
    const statusKey = `game.status.${gameStatus || 'realtime_running'}`;
    const translated = t(statusKey);
    return translated !== statusKey ? translated : gameStatus;
}

export default function SettingsDrawer({ open, entrySection, onClose, liveGameStatus, onOpenShortcuts }) {
    const gameClient = useGameClient();
    const dispatch = useDispatch();
    const store = useStore();
    const { t, language } = useI18n();
    const { prefs, updatePrefs } = useAccessibilityPrefs();
    const coarsePointer = useMediaQuery('(pointer: coarse)');
    const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
    const civicFx = resolveCivicFxEnvironment(prefs.civicFxQuality, {
        logicalCores: typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency,
        coarsePointer, prefersReducedMotion, reduceGameMotion:prefs.reducedMotion,
    });
    const fxName = level => ({
        off:language === 'en' ? 'Off' : '关闭',
        low:language === 'en' ? 'Low' : '低',
        medium:language === 'en' ? 'Medium' : '中',
        high:language === 'en' ? 'High' : '高',
    })[level];
    const fxReason = key => ({
        reduced_motion:language === 'en' ? 'reduced motion' : '减少动态效果',
        coarse_pointer:language === 'en' ? 'touch or coarse pointer' : '触屏或粗指针',
        limited_cores:language === 'en' ? 'browser reports four or fewer logical cores' : '浏览器报告的逻辑核不超过四个',
    })[key];
    const isPaused = useSelector((state) => state.game.isPaused);
    const room = useSelector(selectRoom);
    const isOnline = Boolean(room?.isOnline && gameClient?.isOnline);
    const isOnlineHost = Boolean(isOnline && room?.isHost);
    const mapThemeMode = useSelector(selectMapThemeMode);
    const { gameStatus, simulationDay } = useSelector(selectInfoPanelViewModel, areInfoPanelViewModelsEqual);
    const [saveDialogMode, setSaveDialogMode] = useState(null);
    const aiHeadingRef = React.useRef(null);
    const focusEntrySection = () => {
        if (entrySection !== 'ai') return;
        aiHeadingRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
        aiHeadingRef.current?.focus({ preventScroll: true });
    };

    const handlePauseToggle = () => {
        if (isOnline) {
            if (!isOnlineHost) return;
            void gameClient.setPaused(!isPaused);
            return;
        }
        dispatch(togglePause());
    };

    const handleReset = () => {
        if (isOnline && !isOnlineHost) return;
        onClose?.();
        gameClient?.resetGame();
    };

    const handleSaveSlot = async (slotId, name) => {
        const slot = await writeSaveSlot({
            slotId,
            name,
            state: store.getState(),
            language,
            aiConfigurations: gameClient?.getAiConfigurations?.() ?? {},
        });
        dispatch(showSnackbar({ message: t('save.saved'), severity: 'success' }));
        return slot;
    };

    const handleLoadSlot = async (slotId) => {
        await gameClient?.loadSavedGame(slotId);
        dispatch(showSnackbar({ message: t('save.loaded'), severity: 'success' }));
        onClose?.();
    };

    const handleSaveAndExit = async (slotId, name) => {
        await handleSaveSlot(slotId, name);
        onClose?.();
        gameClient?.exitToMainMenu();
    };

    const statusLabel = formatGameStatusLabel(t, gameStatus, isPaused);

    return (
        <Drawer
            anchor="right"
            open={open}
            onClose={onClose}
            slotProps={{ transition: { onEntered: focusEntrySection } }}
            PaperProps={{
                'data-testid': 'settings-drawer',
                sx: {
                    width: { xs: '100vw', sm: 416 },
                    bgcolor: 'rgba(8, 12, 19, 0.97)',
                    borderLeft: '1px solid rgba(217, 168, 78, 0.34)',
                    backdropFilter: 'blur(18px)',
                    backgroundImage: 'none',
                    color: 'text.primary',
                },
            }}
            sx={{ zIndex: 1250 }}
        >
            <Box
                sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                    px: 2,
                    py: 1.4,
                    borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
                    bgcolor: 'rgba(15, 23, 42, 0.68)',
                }}
            >
                <Stack direction="row" spacing={1} alignItems="center">
                    <SettingsIcon fontSize="small" color="primary" />
                    <Typography variant="subtitle1" fontWeight={800}>
                        {t('settings.title')}
                    </Typography>
                </Stack>
                <IconButton size="small" onClick={onClose} aria-label={t('common.close')}>
                    <CloseIcon fontSize="small" />
                </IconButton>
            </Box>

            <Box sx={{ p: 2, overflowY: 'auto', flex: 1 }}>
                <Stack spacing={2.25}>
                    <Paper
                        variant="outlined"
                        className="game-command-module"
                        sx={{ p: 1.5 }}
                    >
                        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 0.75 }}>
                            <Typography variant="subtitle2" fontWeight={800}>
                                {t('settings.section.session')}
                            </Typography>
                            <Chip
                                size="small"
                                color={isPaused ? 'warning' : 'success'}
                                variant="outlined"
                                label={t('info.realtimeStatus', { day: simulationDay, status: statusLabel })}
                            />
                        </Stack>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.25 }}>
                            {t('settings.sessionHint')}
                        </Typography>
                        <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ gap: 0.85 }}>
                            <Button
                                size="small"
                                variant="contained"
                                onClick={handlePauseToggle}
                                color={isPaused ? 'success' : 'warning'}
                                startIcon={isPaused ? <PlayArrowIcon /> : <PauseIcon />}
                                disabled={liveGameStatus === 'setup' || liveGameStatus === 'finished' || (isOnline && !isOnlineHost)}
                            >
                                {isPaused ? t('common.continue') : t('info.pause')}
                            </Button>
                            <Button
                                size="small"
                                variant="outlined"
                                color="error"
                                onClick={handleReset}
                                startIcon={<RestartAltIcon />}
                                disabled={isOnline && !isOnlineHost}
                            >
                                {isOnline ? t('online.backToLobby') : t('common.reset')}
                            </Button>
                        </Stack>
                        {isOnline ? (
                            <Stack spacing={1} sx={{ mt: 1.25 }}>
                                <Alert severity="info" sx={{ py: 0.25 }}>
                                    <Typography variant="caption">
                                        {t('online.saveDisabledHint')}
                                    </Typography>
                                </Alert>
                                {!isOnlineHost && (
                                    <Typography variant="caption" color="warning.light">
                                        {t('online.hostOnlyControl')}
                                    </Typography>
                                )}
                                <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ gap: 0.85 }}>
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        startIcon={<SyncIcon />}
                                        onClick={() => {
                                            gameClient?.requestFullSync?.();
                                            dispatch(showSnackbar({ message: t('online.resyncMap'), severity: 'info' }));
                                        }}
                                    >
                                        {t('online.resyncMap')}
                                    </Button>
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        color="warning"
                                        startIcon={<ExitToAppIcon />}
                                        onClick={() => {
                                            onClose?.();
                                            void gameClient?.leaveRoom?.();
                                        }}
                                    >
                                        {t('online.leaveRoom')}
                                    </Button>
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        color="error"
                                        startIcon={<ExitToAppIcon />}
                                        onClick={() => {
                                            onClose?.();
                                            gameClient?.exitToMainMenu?.();
                                        }}
                                    >
                                        {t('online.backToModes')}
                                    </Button>
                                </Stack>
                            </Stack>
                        ) : (
                            <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mt: 1, gap: 0.85 }}>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    startIcon={<SaveIcon />}
                                    onClick={() => setSaveDialogMode('save')}
                                >
                                    {t('save.saveGame')}
                                </Button>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    startIcon={<FolderOpenIcon />}
                                    onClick={() => setSaveDialogMode('load')}
                                >
                                    {t('save.loadGame')}
                                </Button>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    color="warning"
                                    startIcon={<ExitToAppIcon />}
                                    onClick={() => setSaveDialogMode('exit')}
                                >
                                    {t('save.exitGame')}
                                </Button>
                            </Stack>
                        )}
                    </Paper>

                    <Paper component="section" aria-labelledby="settings-ai-heading" data-testid="settings-ai-section"
                        variant="outlined" className="game-command-module" sx={{ p: 1.5, minWidth: 0 }}>
                        <Typography component="h2" variant="caption" id="settings-ai-heading" ref={aiHeadingRef} tabIndex={-1}
                            color="primary.light" fontWeight={800}
                            sx={{ display: 'block', mb: 0.75, letterSpacing: '0.06em', scrollMarginBlockStart: 12 }}>
                            {t('settings.section.ai')}
                        </Typography>
                        <AiControlSwitches />
                    </Paper>

                    <Paper variant="outlined" className="game-command-module" sx={{ p: 1.5 }}>
                        <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>
                            {t('settings.section.display')}
                        </Typography>
                        <Stack spacing={1.5}>
                            <Box>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.6 }}>
                                    {t('settings.mapTheme')}
                                </Typography>
                                <ToggleButtonGroup
                                    exclusive
                                    fullWidth
                                    size="small"
                                    value={mapThemeMode}
                                    onChange={(_, nextTheme) => {
                                        if (nextTheme) dispatch(mapThemeModeSet(nextTheme));
                                    }}
                                >
                                    <ToggleButton
                                        value={STRATEGIC_MAP_THEMES.PAPER_STAFF}
                                        data-testid="toggle-map-theme-paper-btn"
                                        sx={{ gap: 0.65 }}
                                    >
                                        <MapIcon sx={{ fontSize: 16 }} />
                                        {t('settings.mapTheme.paper_staff')}
                                    </ToggleButton>
                                    <ToggleButton
                                        value={STRATEGIC_MAP_THEMES.DARK_OPS}
                                        data-testid="toggle-map-theme-dark-btn"
                                        sx={{ gap: 0.65 }}
                                    >
                                        <DarkModeIcon sx={{ fontSize: 16 }} />
                                        {t('settings.mapTheme.dark_ops')}
                                    </ToggleButton>
                                </ToggleButtonGroup>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, fontSize: '0.7rem' }}>
                                    {t('settings.mapTheme.hint')}
                                </Typography>
                            </Box>

                            <Divider />

                            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                                <Typography variant="body2" fontWeight={600}>
                                    {t('language.label')}
                                </Typography>
                                <LanguageSwitcher compact />
                            </Box>
                        </Stack>
                    </Paper>

                    <Paper variant="outlined" className="game-command-module" sx={{ p: 1.5 }} data-testid="settings-audio-ax-section">
                        <Stack direction="row" spacing={0.8} alignItems="center" sx={{ mb: 1 }}>
                            <VolumeUpIcon fontSize="small" color="primary" />
                            <Typography variant="subtitle2" fontWeight={800}>
                                {t('settings.section.audioAx')}
                            </Typography>
                        </Stack>
                        <Stack spacing={1.25}>
                            <FormControlLabel
                                control={(
                                    <Switch
                                        size="small"
                                        checked={!prefs.soundMuted}
                                        data-testid="ax-sound-switch"
                                        onChange={(_, checked) => {
                                            updatePrefs({ soundMuted: !checked });
                                            if (checked) {
                                                setTimeout(() => tacticalAudio.playClick(), 0);
                                            }
                                        }}
                                    />
                                )}
                                label={<Typography variant="body2">{t('settings.soundEnabled')}</Typography>}
                                sx={{ m: 0, justifyContent: 'space-between', flexDirection: 'row-reverse' }}
                            />

                            <Box>
                                <Stack direction="row" justifyContent="space-between" alignItems="center">
                                    <Typography variant="caption" color="text.secondary">
                                        {t('settings.soundVolume')}
                                    </Typography>
                                    <Typography variant="caption" className="sh-mono" color="primary.light" fontWeight={700}>
                                        {Math.round((prefs.soundVolume ?? 0.35) * 100)}%
                                    </Typography>
                                </Stack>
                                <Slider
                                    size="small"
                                    min={0}
                                    max={1}
                                    step={0.05}
                                    disabled={prefs.soundMuted}
                                    value={prefs.soundVolume ?? 0.35}
                                    onChange={(_, nextVol) => updatePrefs({ soundVolume: Number(nextVol) })}
                                    onChangeCommitted={() => tacticalAudio.playClick()}
                                    aria-label={t('settings.soundVolume')}
                                />
                            </Box>

                            <Box sx={{ display: 'grid', gap: 0.5 }}>
                                <Typography component="label" htmlFor="civic-effects-quality" variant="body2">
                                    {language === 'en' ? 'Ambient and civic effects' : '环境与民生特效'}
                                </Typography>
                                <Box component="select" id="civic-effects-quality" data-testid="civic-effects-quality"
                                    value={civicFx.requested} aria-describedby="civic-fx-effective civic-fx-help"
                                    onChange={(event) => updatePrefs({ civicFxQuality: event.target.value })}
                                    sx={{ bgcolor: 'background.paper', color: 'text.primary', minHeight: 44,
                                        borderRadius: 1, px: 1, minWidth: 0 }}>
                                    {['off','low','medium','high'].map(level => (
                                        <option key={level} value={level}>{fxName(level)}
                                            {level==='medium' ? (language === 'en' ? ' (default)' : '（默认）') : ''}
                                        </option>
                                    ))}
                                </Box>
                                <Typography component="p" id="civic-fx-effective" role="status" aria-atomic="true"
                                    data-testid="civic-effects-effective" data-requested={civicFx.requested} data-effective={civicFx.effective}
                                    variant="body2" sx={{ overflowWrap:'anywhere' }}>
                                    {language === 'en' ? 'Applied: ' : '实际生效：'}{fxName(civicFx.effective)}
                                    {civicFx.reasons.length > 0 && (
                                        <>
                                            {language === 'en' ? ' · Static cues: ' : ' · 静态提示：'}
                                            {civicFx.reasons.map(fxReason).join(language==='en'?', ':'、')}
                                        </>
                                    )}
                                </Typography>
                                <Typography component="p" id="civic-fx-help" variant="caption" color="text.secondary">
                                    {language === 'en' ? 'Controls civic visual cues and decorative particles. Audio and the simulation are unchanged.'
                                        : '仅调整民生视觉提示和环境装饰粒子，不改变声音或模拟。'}
                                </Typography>
                            </Box>
                            <Divider />

                            <FormControlLabel
                                control={(
                                    <Switch
                                        size="small"
                                        checked={Boolean(prefs.reducedMotion)}
                                        data-testid="ax-reduced-motion-switch"
                                        onChange={(_, checked) => {
                                            tacticalAudio.playClick();
                                            updatePrefs({ reducedMotion: checked });
                                        }}
                                    />
                                )}
                                label={<Typography variant="body2">{t('settings.reducedMotion')}</Typography>}
                                sx={{ m: 0, justifyContent: 'space-between', flexDirection: 'row-reverse' }}
                            />

                            <FormControlLabel
                                control={(
                                    <Switch
                                        size="small"
                                        disabled={Boolean(prefs.reducedMotion)}
                                        checked={Boolean(prefs.screenShake)}
                                        data-testid="ax-screen-shake-switch"
                                        onChange={(_, checked) => {
                                            tacticalAudio.playClick();
                                            updatePrefs({ screenShake: checked });
                                        }}
                                    />
                                )}
                                label={<Typography variant="body2">{t('settings.screenShake')}</Typography>}
                                sx={{ m: 0, justifyContent: 'space-between', flexDirection: 'row-reverse' }}
                            />

                            <FormControlLabel
                                control={(
                                    <Switch
                                        size="small"
                                        checked={Boolean(prefs.highContrast)}
                                        data-testid="ax-high-contrast-switch"
                                        onChange={(_, checked) => {
                                            tacticalAudio.playClick();
                                            updatePrefs({ highContrast: checked });
                                        }}
                                    />
                                )}
                                label={<Typography variant="body2">{t('settings.highContrast')}</Typography>}
                                sx={{ m: 0, justifyContent: 'space-between', flexDirection: 'row-reverse' }}
                            />

                            <Box>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.6 }}>
                                    {t('settings.uiScale')}
                                </Typography>
                                <ToggleButtonGroup
                                    exclusive
                                    fullWidth
                                    size="small"
                                    value={prefs.uiScale || 'normal'}
                                    onChange={(_, nextScale) => {
                                        if (nextScale) {
                                            tacticalAudio.playTab();
                                            updatePrefs({ uiScale: nextScale });
                                        }
                                    }}
                                    aria-label={t('settings.uiScale')}
                                >
                                    <ToggleButton value="compact" data-testid="ax-scale-compact">
                                        {t('settings.uiScale.compact')}
                                    </ToggleButton>
                                    <ToggleButton value="normal" data-testid="ax-scale-normal">
                                        {t('settings.uiScale.default')}
                                    </ToggleButton>
                                    <ToggleButton value="large" data-testid="ax-scale-large">
                                        {t('settings.uiScale.large')}
                                    </ToggleButton>
                                </ToggleButtonGroup>
                            </Box>

                            <Button
                                fullWidth
                                size="small"
                                variant="outlined"
                                data-testid="settings-shortcuts-btn"
                                startIcon={<KeyboardIcon fontSize="small" />}
                                onClick={() => {
                                    tacticalAudio.playClick();
                                    onClose?.();
                                    onOpenShortcuts?.();
                                }}
                            >
                                {t('settings.shortcutsAction')}
                            </Button>
                        </Stack>
                    </Paper>
                </Stack>
            </Box>

            <SaveLoadDialog
                open={Boolean(saveDialogMode)}
                mode={saveDialogMode ?? 'load'}
                onClose={() => setSaveDialogMode(null)}
                onLoad={handleLoadSlot}
                onSave={saveDialogMode === 'exit' ? handleSaveAndExit : handleSaveSlot}
            />
        </Drawer>
    );
}
