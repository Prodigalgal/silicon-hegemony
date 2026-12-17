/**
 * @file SaveLoadDialog.jsx
 * @description 本地多槽位存档/读档对话框。
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    IconButton,
    List,
    ListItem,
    ListItemText,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import LoginIcon from '@mui/icons-material/Login';
import SaveIcon from '@mui/icons-material/Save';
import { deleteSaveSlot, readSaveSlots } from '@silicon-hegemony/core/services/saveGameStorage.js';
import { useI18n } from '../i18n/I18nContext.jsx';

function formatSavedAt(value, language) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', {
        dateStyle: 'short',
        timeStyle: 'short',
    }).format(date);
}

function getSlotTitle(slot, t) {
    return slot?.payload ? slot.name : t('save.emptySlot', { slot: slot.id.replace('slot_', '') });
}

export default function SaveLoadDialog({
    open,
    mode = 'load',
    onClose,
    onLoad,
    onSave,
}) {
    const { t, language } = useI18n();
    const [slots, setSlots] = useState({});
    const [slotName, setSlotName] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const isSaveMode = mode === 'save' || mode === 'exit';
    const title = mode === 'exit'
        ? t('save.exitTitle')
        : mode === 'save'
            ? t('save.saveTitle')
            : t('save.loadTitle');

    const slotList = useMemo(() => Object.values(slots), [slots]);

    useEffect(() => {
        if (!open) return undefined;
        let cancelled = false;
        setError('');
        setSlotName('');
        setSlots({});
        Promise.resolve().then(() => readSaveSlots()).then((nextSlots) => {
            if (!cancelled) setSlots(nextSlots);
        }).catch((readError) => {
            if (!cancelled) setError(readError.message || String(readError));
        });
        return () => { cancelled = true; };
    }, [open]);

    const handleSave = async (slotId) => {
        setBusy(true);
        try {
            setError('');
            await onSave?.(slotId, slotName);
            onClose?.();
        } catch (saveError) {
            setError(saveError.message || String(saveError));
        } finally {
            setBusy(false);
        }
    };

    const handleLoad = async (slotId) => {
        setBusy(true);
        try {
            setError('');
            await onLoad?.(slotId);
            onClose?.();
        } catch (loadError) {
            setError(loadError.message || String(loadError));
        } finally {
            setBusy(false);
        }
    };

    const handleDelete = async (slotId) => {
        setBusy(true);
        try {
            setError('');
            const emptySlot = await deleteSaveSlot(slotId);
            setSlots((current) => ({ ...current, [slotId]: emptySlot }));
        } catch (deleteError) {
            setError(deleteError.message || String(deleteError));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            onClose={busy ? undefined : onClose}
            maxWidth="sm"
            fullWidth
            PaperProps={{
                sx: {
                    bgcolor: 'rgba(6, 12, 20, 0.96)',
                    border: '1px solid rgba(0, 229, 255, 0.28)',
                    backgroundImage: 'linear-gradient(rgba(125,248,255,0.045) 1px, transparent 1px)',
                    backgroundSize: '100% 14px',
                },
            }}
        >
            <DialogTitle>{title}</DialogTitle>
            <DialogContent>
                <Stack spacing={2}>
                    {mode === 'exit' ? (
                        <Alert severity="info">{t('save.exitHint')}</Alert>
                    ) : null}

                    {isSaveMode ? (
                        <TextField
                            size="small"
                            label={t('save.slotName')}
                            value={slotName}
                            onChange={(event) => setSlotName(event.target.value)}
                            placeholder={t('save.slotNamePlaceholder')}
                            fullWidth
                        />
                    ) : null}

                    {error ? <Alert severity="error">{error}</Alert> : null}

                    <List dense sx={{ p: 0 }}>
                        {slotList.map((slot) => {
                            const hasPayload = Boolean(slot.payload);
                            const summary = slot.summary || {};
                            return (
                                <React.Fragment key={slot.id}>
                                    <ListItem
                                        data-testid={`save-slot-${slot.id}`}
                                        sx={{
                                            alignItems: 'stretch',
                                            border: '1px solid rgba(255,255,255,0.10)',
                                            bgcolor: hasPayload ? 'rgba(0,229,255,0.045)' : 'rgba(255,255,255,0.025)',
                                            mb: 1,
                                            px: 1.25,
                                            py: 1,
                                        }}
                                        secondaryAction={(
                                            <Stack direction="row" spacing={0.75}>
                                                {isSaveMode ? (
                                                    <Button
                                                        size="small"
                                                        variant="contained"
                                                        startIcon={<SaveIcon />}
                                                        disabled={busy}
                                                        onClick={() => handleSave(slot.id)}
                                                    >
                                                        {hasPayload ? t('save.overwrite') : t('common.save')}
                                                    </Button>
                                                ) : (
                                                    <Button
                                                        size="small"
                                                        variant="contained"
                                                        startIcon={<LoginIcon />}
                                                        disabled={busy || !hasPayload}
                                                        onClick={() => handleLoad(slot.id)}
                                                    >
                                                        {t('save.load')}
                                                    </Button>
                                                )}
                                                <IconButton
                                                    edge="end"
                                                    size="small"
                                                    aria-label={t('save.deleteSlot')}
                                                    disabled={busy || !hasPayload}
                                                    onClick={() => handleDelete(slot.id)}
                                                >
                                                    <DeleteIcon fontSize="small" />
                                                </IconButton>
                                            </Stack>
                                        )}
                                    >
                                        <ListItemText
                                            primaryTypographyProps={{ component: 'div' }}
                                            secondaryTypographyProps={{ component: 'div' }}
                                            primary={(
                                                <Stack direction="row" spacing={1} alignItems="center" sx={{ pr: 15 }}>
                                                    <Typography variant="subtitle2" noWrap>{getSlotTitle(slot, t)}</Typography>
                                                    {hasPayload ? <Chip size="small" label={t('save.day', { day: summary.day ?? 1 })} /> : null}
                                                </Stack>
                                            )}
                                            secondary={hasPayload ? (
                                                <Box sx={{ pr: 15 }}>
                                                    <Typography variant="caption" color="text.secondary" display="block">
                                                        {formatSavedAt(slot.savedAt, language)}
                                                    </Typography>
                                                    <Typography variant="caption" color="text.secondary" display="block">
                                                        {t('save.summary', {
                                                            faction: summary.factionName || t('common.unknown'),
                                                            territories: summary.controlledCount ?? 0,
                                                            ops: summary.activeOps ?? 0,
                                                        })}
                                                    </Typography>
                                                    {summary.technology && <Typography variant="caption" color="text.secondary" display="block" data-testid="save-research-summary">
                                                        {language === 'en' ? 'Research completed / unlocks: ' : '已研 / 已解锁：'}
                                                        {summary.technology.completed} / {summary.technology.unlocked}
                                                        {summary.technology.current && ' · ' + t(summary.technology.current.nameKey) + ' ' + summary.technology.current.percent + '%'}
                                                    </Typography>}
                                                </Box>
                                            ) : (
                                                <Typography variant="caption" color="text.secondary">
                                                    {t('save.noData')}
                                                </Typography>
                                            )}
                                        />
                                    </ListItem>
                                    <Divider sx={{ display: 'none' }} />
                                </React.Fragment>
                            );
                        })}
                    </List>
                </Stack>
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
            </DialogActions>
        </Dialog>
    );
}
