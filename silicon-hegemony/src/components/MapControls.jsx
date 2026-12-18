import React from 'react';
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

export default function MapControls() {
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
                sx={{ p: 0.25 }}
            >
                <Tooltip title={t('map.mode.political')}>
                    <ToggleButton className="game-map-control-button" value="POLITICAL" aria-label="political">
                        <PublicIcon fontSize="small" />
                    </ToggleButton>
                </Tooltip>
                <Tooltip title={t('map.mode.supply')}>
                    <ToggleButton className="game-map-control-button" value="SUPPLY" aria-label="supply">
                        <LocalShippingIcon fontSize="small" />
                    </ToggleButton>
                </Tooltip>
                <Tooltip title={t('map.mode.economic')}>
                    <ToggleButton className="game-map-control-button" value="ECONOMIC" aria-label="economic">
                        <MonetizationOnIcon fontSize="small" />
                    </ToggleButton>
                </Tooltip>
                <Tooltip title={t('map.mode.military')}>
                    <ToggleButton className="game-map-control-button" value="MILITARY" aria-label="military">
                        <MilitaryTechIcon fontSize="small" />
                    </ToggleButton>
                </Tooltip>
                <Tooltip title={t('map.mode.cyber')}>
                    <ToggleButton className="game-map-control-button" value="CYBER" aria-label="cyber">
                        <CellTowerIcon fontSize="small" />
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
                <Typography
                    component="span"
                    sx={{ color: 'text.secondary', fontSize: 10, fontWeight: 700, textTransform: 'uppercase' }}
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
