import React, { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Box, Paper, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import PublicIcon from '@mui/icons-material/Public';
import LocalShippingIcon from '@mui/icons-material/LocalShipping';
import MonetizationOnIcon from '@mui/icons-material/MonetizationOn';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import CellTowerIcon from '@mui/icons-material/CellTower';
import { setMapMode } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectMapMode } from '@silicon-hegemony/core/store/selectors.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { getMapViewLegend } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import { tacticalAudio } from '../services/tacticalAudio.js';
import KbdHint from './ui/KbdHint.jsx';
import styles from './MapModeFeedback.module.css';

const CIVIC_MODE_KEYS = Object.freeze({
    POLITICAL: 'map.mode.political',
    SUPPLY: 'map.mode.supply',
    ECONOMIC: 'map.mode.economic',
});

export default function MapControls({ reducedMotion = false, civicFxQuality = 'medium' }) {
    const dispatch = useDispatch();
    const mapMode = useSelector(selectMapMode);
    const { t, language } = useI18n();
    const previousMode = useRef(mapMode);
    const [announcedMode, setAnnouncedMode] = useState(null);
    const allowMotion = !reducedMotion && civicFxQuality !== 'off';
    useEffect(() => {
        const changed = previousMode.current !== mapMode;
        previousMode.current = mapMode;
        if (!allowMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            setAnnouncedMode(null);
            return undefined;
        }
        if (!changed) return undefined;
        setAnnouncedMode(CIVIC_MODE_KEYS[mapMode] ? mapMode : null);
        // End normally on the CSS animation event. Cap lifetime if CSS or a background tab
        // never emits that event; do not time out before an overloaded browser's first frame.
        const timer = window.setTimeout(() => setAnnouncedMode(current => current === mapMode ? null : current), 2400);
        return () => window.clearTimeout(timer);
    }, [mapMode, allowMotion]);
    const legendItems = getMapViewLegend(mapMode);
    const civicModeLabel = CIVIC_MODE_KEYS[mapMode] ? t(CIVIC_MODE_KEYS[mapMode]) : null;

    const handleFormat = (event, newMode) => {
        if (newMode !== null) {
            tacticalAudio.playTab();
            dispatch(setMapMode(newMode));
        }
    };

    return (
        <Paper
            className={"game-map-controls " + styles.controls}
            data-testid="map-mode-controls"
            elevation={0}
            sx={{
                alignItems: 'center',
                display: 'flex',
                flexDirection: { xs: 'column', md: 'row' },
                gap: { xs: 0.25, md: 0.75 },
                maxWidth: '100%',
                px: 0.75,
                py: 0.35,
            }}
        >
            <ToggleButtonGroup
                value={mapMode}
                exclusive
                onChange={handleFormat}
                aria-label={t('map.modeLabel')}
                size="small"
                sx={{
                    p: 0.25,
                    gap: 0.35,
                    '& .MuiToggleButton-root': {
                        px: 0.9,
                        py: 0.45,
                        gap: 0.55,
                        border: '1px solid rgba(148, 163, 184, 0.2)',
                        borderRadius: '4px !important',
                        color: 'text.secondary',
                    },
                    '& .Mui-selected': {
                        bgcolor: 'rgba(217, 168, 78, 0.18) !important',
                        color: 'primary.light !important',
                        borderColor: 'rgba(217, 168, 78, 0.55) !important',
                    },
                }}
            >
                <Tooltip title={`${t('map.mode.political')} [Q]`}>
                    <ToggleButton className="game-map-control-button" value="POLITICAL" data-civic-map-mode="POLITICAL" aria-label={t(CIVIC_MODE_KEYS.POLITICAL)}>
                        <PublicIcon fontSize="small" />
                        <KbdHint keys="Q" />
                    </ToggleButton>
                </Tooltip>
                <Tooltip title={`${t('map.mode.supply')} [W]`}>
                    <ToggleButton className="game-map-control-button" value="SUPPLY" data-civic-map-mode="SUPPLY" aria-label={t(CIVIC_MODE_KEYS.SUPPLY)}>
                        <LocalShippingIcon fontSize="small" />
                        <KbdHint keys="W" />
                    </ToggleButton>
                </Tooltip>
                <Tooltip title={`${t('map.mode.economic')} [E]`}>
                    <ToggleButton className="game-map-control-button" value="ECONOMIC" data-civic-map-mode="ECONOMIC" aria-label={t(CIVIC_MODE_KEYS.ECONOMIC)}>
                        <MonetizationOnIcon fontSize="small" />
                        <KbdHint keys="E" />
                    </ToggleButton>
                </Tooltip>
                <Tooltip title={`${t('map.mode.military')} [T]`}>
                    <ToggleButton className="game-map-control-button" value="MILITARY" aria-label="military">
                        <MilitaryTechIcon fontSize="small" />
                        <KbdHint keys="T" />
                    </ToggleButton>
                </Tooltip>
                <Tooltip title={`${t('map.mode.cyber')} [Y]`}>
                    <ToggleButton className="game-map-control-button" value="CYBER" aria-label="cyber">
                        <CellTowerIcon fontSize="small" />
                        <KbdHint keys="Y" />
                    </ToggleButton>
                </Tooltip>
            </ToggleButtonGroup>

            <Box
                aria-label={t('map.overlayLegendLabel')}
                sx={{
                    alignItems: 'center',
                    borderLeft: { xs: 0, md: '1px solid rgba(148, 163, 184, 0.16)' },
                    borderTop: { xs: '1px solid rgba(148, 163, 184, 0.16)', md: 0 },
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 0.75,
                    px: 1,
                    py: 0.35,
                }}
            >
                {civicModeLabel ? (
                    <span className={styles.status} role="status" aria-live="polite" aria-atomic="true">
                        <span key={mapMode} className={styles.activeMode}
                            data-testid="civic-map-active-mode" data-mode={mapMode}
                            data-mode-feedback={allowMotion && announcedMode === mapMode ? 'changed' : 'initial'}
                            onAnimationEnd={event => {
                                if (event.target===event.currentTarget) setAnnouncedMode(current=>current===mapMode?null:current);
                            }}>
                            <span className={styles.legendPrefix}>{language === 'en' ? 'Lens' : '视图'}:</span>
                            {' '}{civicModeLabel}
                        </span>
                    </span>
                ) : (
                    <Typography component="span"
                        sx={{ color: 'text.secondary', fontSize: 10, fontWeight: 700, textTransform: 'uppercase' }}>
                        {t('map.overlayLegendLabel')}
                    </Typography>
                )}
                {legendItems.map((item) => (
                    <Tooltip key={item.labelKey} title={t(item.labelKey)}>
                        <Box
                            component="span"
                            sx={{
                                alignItems: 'center',
                                color: 'text.secondary',
                                display: 'inline-flex',
                                fontSize: 11,
                                gap: 0.45,
                                whiteSpace: 'nowrap',
                            }}
                        >
                            <Box
                                component="span"
                                sx={{
                                    bgcolor: item.color,
                                    borderRadius: '3px',
                                    border: '1px solid rgba(255,255,255,0.28)',
                                    display: 'inline-block',
                                    height: 9,
                                    width: 9,
                                }}
                            />
                            {t(item.labelKey)}
                        </Box>
                    </Tooltip>
                ))}
            </Box>
        </Paper>
    );
}
