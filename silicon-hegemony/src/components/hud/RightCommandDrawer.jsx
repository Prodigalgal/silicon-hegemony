import React from 'react';
import { Box, IconButton, Typography } from '@mui/material';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { useI18n } from '../../i18n/I18nContext.jsx';
import InfoPanel from '../InfoPanel.jsx';

export default function RightCommandDrawer({ isOpen, onClose, gameStatus }) {
    const { t } = useI18n();

    return (
        <Box
            className={`game-hud-panel game-hud-panel--right ${isOpen ? '' : 'is-collapsed'}`}
            aria-hidden={!isOpen}
        >
            <Box className="game-hud-drawer-header">
                <Typography variant="h6" color="primary.light" noWrap>
                    {t('game.commandCenter')}
                </Typography>
                <IconButton size="small" onClick={onClose} aria-label={t('common.close')}>
                    <ChevronRightIcon fontSize="small" />
                </IconButton>
            </Box>
            <Box sx={{ p: 1.5, flexGrow: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                <InfoPanel liveGameStatus={gameStatus} />
            </Box>
        </Box>
    );
}
