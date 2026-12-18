import React from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
    Box,
    Chip,
    IconButton,
    Stack,
    ToggleButton,
    ToggleButtonGroup,
    Tooltip,
    Typography,
} from '@mui/material';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import ForumIcon from '@mui/icons-material/Forum';
import DashboardCustomizeIcon from '@mui/icons-material/DashboardCustomize';
import BoltIcon from '@mui/icons-material/Bolt';
import AttachMoneyIcon from '@mui/icons-material/AttachMoney';
import MemoryIcon from '@mui/icons-material/Memory';
import MapIcon from '@mui/icons-material/Map';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { setPaused, simulationSpeedChanged } from '@silicon-hegemony/core/store/gameSlice.js';
import { mapThemeModeToggled, selectMapThemeMode } from '@silicon-hegemony/core/store/uiSlice.js';
import { areGameShellViewModelsEqual, selectTopCommandTelemetry } from '@silicon-hegemony/core/store/hudSnapshotSelectors.js';
import LanguageSwitcher from '../LanguageSwitcher.jsx';

const SPEED_OPTIONS = Object.freeze([
    { value: 1, label: '1×' },
    { value: 2, label: '2×' },
    { value: 4, label: '4×' },
]);

export default function TopCommandBar({
    shellViewModel,
    leftOpen,
    rightOpen,
    onToggleLeft,
    onToggleRight,
}) {
    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const isPaused = useSelector((state) => state.game.isPaused);
    const mapThemeMode = useSelector(selectMapThemeMode);
    const { humanFactionSummary, simulationDay, simulationSpeed } = useSelector(
        selectTopCommandTelemetry,
        areGameShellViewModelsEqual,
    );
    const {
        activeOperationCount,
        gameStatus,
        thinkingAiCount,
        turnNumber,
    } = shellViewModel;

    const handleSpeedSelect = (event, nextValue) => {
        if (nextValue === null) return;
        if (nextValue === 'pause') {
            dispatch(setPaused(true));
            return;
        }
        if (isPaused) {
            dispatch(setPaused(false));
        }
        dispatch(simulationSpeedChanged(Number(nextValue)));
    };

    const currentSpeedControl = isPaused ? 'pause' : (SPEED_OPTIONS.some((o) => o.value === simulationSpeed) ? simulationSpeed : 1);
    const isPlayable = gameStatus !== 'setup' && gameStatus !== 'finished';

    return (
        <Box className="game-top-bar">
            <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap">
                <Tooltip title={t('hud.toggleComms')}>
                    <IconButton
                        aria-label={t('hud.toggleComms')}
                        color={leftOpen ? 'primary' : 'default'}
                        onClick={onToggleLeft}
                        size="small"
                        sx={{
                            border: '1px solid',
                            borderColor: leftOpen ? 'rgba(56, 189, 248, 0.45)' : 'rgba(148, 163, 184, 0.2)',
                            borderRadius: '8px',
                        }}
                    >
                        <ForumIcon fontSize="small" />
                    </IconButton>
                </Tooltip>

                <Stack direction="row" spacing={1} alignItems="center">
                    <span className={`game-status-dot ${isPaused ? 'is-paused' : ''}`} />
                    <Typography variant="subtitle2" fontWeight={800} sx={{ letterSpacing: '0.03em', whiteSpace: 'nowrap' }}>
                        {t('game.statusStrip.label')}
                    </Typography>
                    <Chip
                        className="sh-mono"
                        size="small"
                        label={`${t('hud.dayLabel', { day: simulationDay })} · ${t('game.statusStrip.turn', { turn: turnNumber })}`}
                        sx={{ bgcolor: 'rgba(15, 23, 42, 0.72)', border: '1px solid rgba(148, 163, 184, 0.18)', fontSize: '0.72rem' }}
                    />
                </Stack>

                <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={currentSpeedControl}
                    onChange={handleSpeedSelect}
                    disabled={!isPlayable}
                    aria-label={t('info.gameControls')}
                    sx={{ height: 28 }}
                >
                    <ToggleButton value="pause" aria-label={t('hud.speed.pause')} sx={{ px: 1 }}>
                        {isPaused ? <PlayArrowIcon sx={{ fontSize: 16 }} /> : <PauseIcon sx={{ fontSize: 16 }} />}
                    </ToggleButton>
                    {SPEED_OPTIONS.map((option) => (
                        <ToggleButton key={option.value} value={option.value} className="sh-mono" sx={{ px: 1, fontSize: '0.72rem', fontWeight: 700 }}>
                            {option.label}
                        </ToggleButton>
                    ))}
                </ToggleButtonGroup>
            </Stack>

            <Stack direction="row" spacing={1} alignItems="center" sx={{ display: { xs: 'none', md: 'flex' } }}>
                {humanFactionSummary ? (
                    <Stack
                        direction="row"
                        spacing={1.25}
                        alignItems="center"
                        sx={{
                            px: 1.5,
                            py: 0.4,
                            borderRadius: '9px',
                            bgcolor: 'rgba(15, 23, 42, 0.75)',
                            border: `1px solid ${humanFactionSummary.color}55`,
                        }}
                    >
                        <Box sx={{ width: 8, height: 8, borderRadius: '999px', bgcolor: humanFactionSummary.color }} />
                        <Typography variant="caption" fontWeight={800} noWrap sx={{ maxWidth: 110 }}>
                            {humanFactionSummary.name}
                        </Typography>
                        <Tooltip title={t('hud.resources.ap')}>
                            <Stack direction="row" spacing={0.35} alignItems="center" className="sh-mono" sx={{ color: 'primary.light', fontSize: '0.74rem', fontWeight: 700 }}>
                                <BoltIcon sx={{ fontSize: 14 }} />
                                <span>{humanFactionSummary.actionPoints}/{humanFactionSummary.actionPointCap}</span>
                            </Stack>
                        </Tooltip>
                        <Tooltip title={t('hud.resources.money')}>
                            <Stack direction="row" spacing={0.3} alignItems="center" className="sh-mono" sx={{ color: 'warning.light', fontSize: '0.74rem', fontWeight: 700 }}>
                                <AttachMoneyIcon sx={{ fontSize: 14 }} />
                                <span>{humanFactionSummary.money.toLocaleString()}</span>
                            </Stack>
                        </Tooltip>
                        <Tooltip title={t('hud.resources.compute')}>
                            <Stack direction="row" spacing={0.35} alignItems="center" className="sh-mono" sx={{ color: 'success.light', fontSize: '0.74rem', fontWeight: 700 }}>
                                <MemoryIcon sx={{ fontSize: 14 }} />
                                <span>{humanFactionSummary.computingPower}</span>
                            </Stack>
                        </Tooltip>
                    </Stack>
                ) : (
                    <Chip size="small" label={t('hud.observerMode')} variant="outlined" />
                )}

                <Chip
                    size="small"
                    className="sh-mono"
                    label={t('game.statusStrip.aiThinking', { count: thinkingAiCount })}
                    color={thinkingAiCount > 0 ? 'secondary' : 'default'}
                    variant="outlined"
                />
                <Chip
                    size="small"
                    className="sh-mono"
                    label={t('game.statusStrip.ops', { count: activeOperationCount })}
                    variant="outlined"
                />
            </Stack>

            <Stack direction="row" spacing={1} alignItems="center">
                <Tooltip title={language === 'en' ? 'Switch Map Style (Paper Staff / Dark Ops)' : '切换素板风格（纸面军图 / 暗色沙盘）'}>
                    <Chip
                        clickable
                        size="small"
                        data-testid="toggle-map-theme-btn"
                        onClick={() => dispatch(mapThemeModeToggled())}
                        icon={mapThemeMode === 'dark_ops' ? <DarkModeIcon sx={{ fontSize: 15 }} /> : <MapIcon sx={{ fontSize: 15 }} />}
                        label={mapThemeMode === 'dark_ops'
                            ? (language === 'en' ? 'Dark Ops' : '暗色沙盘')
                            : (language === 'en' ? 'Staff Map' : '纸面军图')}
                        color={mapThemeMode === 'paper_staff' ? 'warning' : 'primary'}
                        variant="outlined"
                        sx={{ fontWeight: 700, fontSize: '0.74rem' }}
                    />
                </Tooltip>
                <LanguageSwitcher compact />
                <Tooltip title={t('hud.toggleCommand')}>
                    <IconButton
                        aria-label={t('hud.toggleCommand')}
                        color={rightOpen ? 'primary' : 'default'}
                        onClick={onToggleRight}
                        size="small"
                        sx={{
                            border: '1px solid',
                            borderColor: rightOpen ? 'rgba(56, 189, 248, 0.45)' : 'rgba(148, 163, 184, 0.2)',
                            borderRadius: '8px',
                        }}
                    >
                        <DashboardCustomizeIcon fontSize="small" />
                    </IconButton>
                </Tooltip>
            </Stack>
        </Box>
    );
}
