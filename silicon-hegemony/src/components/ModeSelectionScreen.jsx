import React, { useEffect, useState } from 'react';
import { Box, Button, Chip, CircularProgress, Container, Grid, Stack, Typography } from '@mui/material';
import PublicIcon from '@mui/icons-material/Public';
import TerminalIcon from '@mui/icons-material/Terminal';
import GroupsIcon from '@mui/icons-material/Groups';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { useI18n } from '../i18n/I18nContext.jsx';
import { readSaveSlots } from '@silicon-hegemony/core/services/saveGameStorage.js';
import LanguageSwitcher from './LanguageSwitcher.jsx';
import SaveLoadDialog from './SaveLoadDialog.jsx';

export default function ModeSelectionScreen({ onSetMode, onLoadSlot, isConnecting }) {
    const { t } = useI18n();
    const [loadOpen, setLoadOpen] = useState(false);
    const [hasSaves, setHasSaves] = useState(false);

    useEffect(() => {
        let cancelled = false;
        Promise.resolve().then(() => readSaveSlots()).then((slots) => {
            if (!cancelled) setHasSaves(Object.values(slots).some((slot) => Boolean(slot.payload)));
        }).catch(() => {
            if (!cancelled) setHasSaves(null);
        });
        return () => { cancelled = true; };
    }, [loadOpen]);

    return (
        <Box className="sh-backdrop-stage" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', p: { xs: 2, md: 4 } }}>
            <Box className="sh-backdrop-grid" />
            <Container maxWidth="md" sx={{ position: 'relative', zIndex: 2 }}>
                <Box className="sh-hero-card" sx={{ p: { xs: 3, md: 5 } }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3, gap: 1 }}>
                        <Chip
                            icon={<PublicIcon sx={{ fontSize: 16 }} />}
                            label={t('mode.badge')}
                            size="small"
                            sx={{
                                bgcolor: 'rgba(56, 189, 248, 0.12)',
                                border: '1px solid rgba(56, 189, 248, 0.34)',
                                color: 'primary.light',
                                fontFamily: 'var(--sh-font-mono)',
                                fontSize: '0.7rem',
                                letterSpacing: '0.08em',
                            }}
                        />
                        <LanguageSwitcher />
                    </Box>

                    <Box sx={{ textAlign: 'center', mb: 4.5 }}>
                        <Typography
                            variant="h2"
                            component="h1"
                            sx={{
                                fontSize: { xs: '2.1rem', md: '3rem' },
                                fontWeight: 900,
                                background: 'linear-gradient(135deg, #f8fafc 20%, #7dd3fc 65%, #38bdf8 100%)',
                                WebkitBackgroundClip: 'text',
                                WebkitTextFillColor: 'transparent',
                                mb: 1,
                            }}
                        >
                            {t('mode.title')}
                        </Typography>
                        <Typography variant="body1" color="text.secondary" sx={{ maxWidth: 560, mx: 'auto', fontSize: '1.02rem' }}>
                            {t('mode.subtitle')}
                        </Typography>
                    </Box>

                    <Grid container spacing={2.5} alignItems="stretch">
                        <Grid size={{ xs: 12, md: 6 }}>
                            <Button
                                className="sh-mode-card"
                                fullWidth
                                onClick={() => onSetMode('local')}
                                sx={{
                                    p: 3,
                                    height: '100%',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'flex-start',
                                    justifyContent: 'space-between',
                                    textAlign: 'left',
                                    color: 'text.primary',
                                }}
                            >
                                <Box sx={{ width: '100%' }}>
                                    <Box
                                        sx={{
                                            width: 44,
                                            height: 44,
                                            borderRadius: '10px',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            bgcolor: 'rgba(56, 189, 248, 0.14)',
                                            border: '1px solid rgba(56, 189, 248, 0.36)',
                                            color: 'primary.main',
                                            mb: 2,
                                        }}
                                    >
                                        <TerminalIcon />
                                    </Box>
                                    <Typography variant="h5" sx={{ fontWeight: 800, mb: 0.75 }}>
                                        {t('mode.local')}
                                    </Typography>
                                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.55 }}>
                                        {t('mode.localDescription')}
                                    </Typography>
                                </Box>
                                <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 2.5, color: 'primary.light', fontSize: '0.84rem', fontWeight: 700 }}>
                                    <span>{t('setup.next')}</span>
                                    <ArrowForwardIcon fontSize="small" />
                                </Stack>
                            </Button>
                        </Grid>

                        <Grid size={{ xs: 12, md: 6 }}>
                            <Button
                                className="sh-mode-card"
                                disabled
                                fullWidth
                                onClick={() => onSetMode('online')}
                                sx={{
                                    p: 3,
                                    height: '100%',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'flex-start',
                                    justifyContent: 'space-between',
                                    textAlign: 'left',
                                    opacity: 0.56,
                                }}
                            >
                                <Box sx={{ width: '100%' }}>
                                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
                                        <Box
                                            sx={{
                                                width: 44,
                                                height: 44,
                                                borderRadius: '10px',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                bgcolor: 'rgba(148, 163, 184, 0.12)',
                                                border: '1px solid rgba(148, 163, 184, 0.24)',
                                                color: 'text.secondary',
                                            }}
                                        >
                                            <GroupsIcon />
                                        </Box>
                                        <Chip label={t('mode.onlineBadge')} size="small" variant="outlined" />
                                    </Box>
                                    <Typography variant="h5" sx={{ fontWeight: 800, mb: 0.75 }}>
                                        {isConnecting ? t('mode.connecting') : t('mode.online')}
                                    </Typography>
                                    {isConnecting && <CircularProgress size={20} sx={{ my: 1 }} color="inherit" />}
                                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.55 }}>
                                        {t('mode.onlineDisabledDescription')}
                                    </Typography>
                                </Box>
                            </Button>
                        </Grid>
                    </Grid>

                    <Stack direction="row" justifyContent="center" sx={{ mt: 3.5, pt: 2.5, borderTop: '1px solid rgba(148, 163, 184, 0.12)' }}>
                        <Button
                            variant="contained"
                            color="primary"
                            size="large"
                            disabled={hasSaves === false}
                            startIcon={<FolderOpenIcon />}
                            onClick={() => setLoadOpen(true)}
                            sx={{ px: 3.5 }}
                        >
                            {t('save.continueGame')}
                        </Button>
                    </Stack>

                    <SaveLoadDialog
                        open={loadOpen}
                        mode="load"
                        onClose={() => setLoadOpen(false)}
                        onLoad={(slotId) => onLoadSlot(slotId)}
                    />
                </Box>
            </Container>
        </Box>
    );
}
