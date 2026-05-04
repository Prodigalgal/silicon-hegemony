/**
 * @file MapControls.jsx
 * @description [v1.6] 增加赛博视图。
 */
import React from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { setMapMode } from '../store/gameSlice';
import { selectMapMode } from '../store/selectors';
import { useI18n } from '../i18n/I18nContext.jsx';
import { getMapViewLegend } from '../game/mapViewMetrics.js';
import { Box, Paper, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import PublicIcon from '@mui/icons-material/Public';
import LocalShippingIcon from '@mui/icons-material/LocalShipping';
import MonetizationOnIcon from '@mui/icons-material/MonetizationOn';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import CellTowerIcon from '@mui/icons-material/CellTower'; // Cyber icon

function MapControls() {
    const dispatch = useDispatch();
    const mapMode = useSelector(selectMapMode);
    const { t } = useI18n();
    const legendItems = getMapViewLegend(mapMode);

    const handleFormat = (event, newMode) => {
        if (newMode !== null) {
            dispatch(setMapMode(newMode));
        }
    };

    return (
        <Paper
            className="game-map-controls"
            elevation={4}
            sx={{
                alignItems: 'center',
                display: 'flex',
                flexDirection: { xs: 'column', md: 'row' },
                border: (theme) => `1px solid ${theme.palette.divider}`,
                backgroundColor: 'rgba(26, 28, 32, 0.9)',
                backdropFilter: 'blur(4px)',
                borderRadius: '8px 8px 4px 4px',
                gap: { xs: 0, md: 0.75 },
                maxWidth: { xs: 'calc(100vw - 32px)', md: 'none' },
                px: { xs: 0.25, md: 0.5 },
                py: { xs: 0.25, md: 0.35 },
            }}
        >
            <ToggleButtonGroup
                value={mapMode}
                exclusive
                onChange={handleFormat}
                aria-label={t('map.modeLabel')}
                size="small"
                sx={{ p: 0.5 }}
            >
                <Tooltip title={t('map.mode.political')}>
                    <ToggleButton className="game-map-control-button" value="POLITICAL" aria-label="political"><PublicIcon /></ToggleButton>
                </Tooltip>
                <Tooltip title={t('map.mode.supply')}>
                    <ToggleButton className="game-map-control-button" value="SUPPLY" aria-label="supply"><LocalShippingIcon /></ToggleButton>
                </Tooltip>
                <Tooltip title={t('map.mode.economic')}>
                    <ToggleButton className="game-map-control-button" value="ECONOMIC" aria-label="economic"><MonetizationOnIcon /></ToggleButton>
                </Tooltip>
                <Tooltip title={t('map.mode.military')}>
                    <ToggleButton className="game-map-control-button" value="MILITARY" aria-label="military"><MilitaryTechIcon /></ToggleButton>
                </Tooltip>
                {/* [v1.6] */}
                <Tooltip title={t('map.mode.cyber')}>
                    <ToggleButton className="game-map-control-button" value="CYBER" aria-label="cyber"><CellTowerIcon /></ToggleButton>
                </Tooltip>
            </ToggleButtonGroup>
            <Box
                aria-label={t('map.overlayLegendLabel')}
                sx={{
                    alignItems: 'center',
                    borderLeft: { xs: 0, md: '1px solid rgba(255,255,255,0.11)' },
                    borderTop: { xs: '1px solid rgba(255,255,255,0.11)', md: 0 },
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 0.75,
                    maxWidth: { xs: 320, md: 620 },
                    px: 1,
                    py: 0.75,
                }}
            >
                <Typography
                    component="span"
                    sx={{
                        color: 'text.secondary',
                        fontSize: 10,
                        fontWeight: 700,
                        letterSpacing: 0,
                        textTransform: 'uppercase',
                    }}
                >
                    {t('map.overlayLegendLabel')}
                </Typography>
                {legendItems.map((item) => (
                    <Tooltip key={item.labelKey} title={t(item.labelKey)}>
                        <Box
                            component="span"
                            sx={{
                                alignItems: 'center',
                                color: 'text.secondary',
                                display: 'inline-flex',
                                fontSize: 10,
                                gap: 0.4,
                                lineHeight: 1,
                                whiteSpace: 'nowrap',
                            }}
                        >
                            <LegendSwatch color={item.color} />
                            {t(item.labelKey)}
                        </Box>
                    </Tooltip>
                ))}
            </Box>
        </Paper>
    );
}

function LegendSwatch({ color }) {
    return (
        <Box
            component="span"
            sx={{
                bgcolor: color,
                border: '1px solid rgba(255,255,255,0.28)',
                boxShadow: `0 0 10px ${color}66`,
                display: 'inline-block',
                height: 10,
                width: 10,
            }}
        />
    );
}

export default MapControls;
