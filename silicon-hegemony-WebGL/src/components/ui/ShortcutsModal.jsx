import React from 'react';
import {
    Box,
    Dialog,
    DialogContent,
    DialogTitle,
    Grid,
    IconButton,
    Stack,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import KeyboardIcon from '@mui/icons-material/Keyboard';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { GAME_HOTKEY_GROUPS } from '../../hooks/gameHotkeyResolver.js';
import KbdHint from './KbdHint.jsx';

export default function ShortcutsModal({ open, onClose }) {
    const { t } = useI18n();

    return (
        <Dialog
            open={open}
            onClose={onClose}
            maxWidth="md"
            fullWidth
            PaperProps={{
                'data-testid': 'shortcuts-modal',
                sx: {
                    bgcolor: 'rgba(8, 12, 19, 0.97)',
                    border: '1px solid rgba(217, 168, 78, 0.42)',
                    borderTop: '2px solid #d9a84e',
                },
            }}
        >
            <DialogTitle
                sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
                    py: 1.4,
                }}
            >
                <Stack direction="row" spacing={1.25} alignItems="center">
                    <KeyboardIcon color="primary" />
                    <Box>
                        <Typography variant="subtitle1" className="sh-display" fontWeight={700}>
                            {t('shortcuts.title')}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                            {t('shortcuts.subtitle')}
                        </Typography>
                    </Box>
                </Stack>
                <IconButton size="small" onClick={onClose} aria-label={t('common.close')}>
                    <CloseIcon fontSize="small" />
                </IconButton>
            </DialogTitle>

            <DialogContent sx={{ py: 2.25 }}>
                <Grid container spacing={1.75}>
                    {GAME_HOTKEY_GROUPS.map((group) => (
                        <Grid size={{ xs: 12, sm: 6 }} key={group.groupKey}>
                            <Box className="game-command-module" sx={{ height: '100%' }}>
                                <Typography
                                    variant="caption"
                                    className="sh-display"
                                    color="primary.light"
                                    sx={{ display: 'block', mb: 1, fontWeight: 700, letterSpacing: '0.08em' }}
                                >
                                    {t(group.groupKey)}
                                </Typography>
                                <Stack spacing={0.85}>
                                    {group.items.map((item) => (
                                        <Stack
                                            key={item.labelKey}
                                            direction="row"
                                            alignItems="center"
                                            justifyContent="space-between"
                                            spacing={1}
                                        >
                                            <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.8rem' }}>
                                                {t(item.labelKey)}
                                            </Typography>
                                            <Stack direction="row" spacing={0.45} flexShrink={0}>
                                                {item.keys.map((keyLabel) => (
                                                    <KbdHint key={keyLabel} keys={keyLabel} />
                                                ))}
                                            </Stack>
                                        </Stack>
                                    ))}
                                </Stack>
                            </Box>
                        </Grid>
                    ))}
                </Grid>
            </DialogContent>
        </Dialog>
    );
}
