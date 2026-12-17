import React from 'react';
import { Box, IconButton, Typography } from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import { useI18n } from '../../i18n/I18nContext.jsx';
import EventLogPanel from '../EventLogPanel.jsx';

export default function LeftCommsDrawer({ isOpen, onClose, turnNumber, eventLogViewModel }) {
    const { t } = useI18n();

    return (
        <Box
            className={`game-hud-panel game-hud-panel--left ${isOpen ? '' : 'is-collapsed'}`}
            aria-hidden={!isOpen}
        >
            <Box className="game-hud-drawer-header">
                <Typography variant="h6" color="secondary.light" noWrap>
                    {t('game.comms', { turn: turnNumber })}
                </Typography>
                <IconButton size="small" onClick={onClose} aria-label={t('common.close')}>
                    <ChevronLeftIcon fontSize="small" />
                </IconButton>
            </Box>
            <Box sx={{ p: 1.5, flexGrow: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                {isOpen ? (
                    <EventLogPanel
                        factions={eventLogViewModel.factions}
                        log={eventLogViewModel.log}
                        turn={eventLogViewModel.turnNumber}
                        worldEvents={eventLogViewModel.worldEvents}
                    />
                ) : null}
            </Box>
        </Box>
    );
}
