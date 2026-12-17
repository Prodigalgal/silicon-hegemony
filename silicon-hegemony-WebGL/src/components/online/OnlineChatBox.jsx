/**
 * @file OnlineChatBox.jsx
 * @description 联机战区实时聊天室组件（供联机大厅与局内浮动通讯抽屉复用）。
 */
import React, { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import {
    Box,
    Chip,
    IconButton,
    Paper,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import SendIcon from '@mui/icons-material/Send';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import { useGameClient } from '../../hooks/useGameClient.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

export default function OnlineChatBox({ compact = false, maxHeight = 240 }) {
    const { t } = useI18n();
    const gameClient = useGameClient();
    const { chatMessages = [], isConnected } = useSelector(selectRoom);
    const [draft, setDraft] = useState('');
    const listRef = useRef(null);

    useEffect(() => {
        if (listRef.current) {
            listRef.current.scrollTop = listRef.current.scrollHeight;
        }
    }, [chatMessages.length]);

    const handleSend = () => {
        const clean = draft.trim();
        if (!clean || !gameClient?.isOnline) return;
        gameClient.sendChatMessage(clean);
        setDraft('');
    };

    return (
        <Paper
            variant="outlined"
            sx={{
                display: 'flex',
                flexDirection: 'column',
                bgcolor: 'rgba(6, 10, 18, 0.86)',
                borderColor: 'rgba(148, 163, 184, 0.22)',
                overflow: 'hidden',
            }}
        >
            {!compact && (
                <Box
                    sx={{
                        px: 1.5,
                        py: 0.9,
                        borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
                        bgcolor: 'rgba(15, 23, 42, 0.65)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                    }}
                >
                    <Typography variant="caption" className="sh-display" fontWeight={800} sx={{ color: 'primary.light', letterSpacing: '0.08em' }}>
                        {t('online.chatTitle')}
                    </Typography>
                    <Chip
                        size="small"
                        label={chatMessages.length}
                        variant="outlined"
                        sx={{ height: 18, fontSize: '0.65rem', fontFamily: 'var(--sh-font-mono)' }}
                    />
                </Box>
            )}

            <Box
                ref={listRef}
                sx={{
                    p: 1.25,
                    minHeight: compact ? 150 : 180,
                    maxHeight,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.85,
                }}
            >
                {chatMessages.length === 0 ? (
                    <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center', py: 3 }}>
                        {t('online.chatEmpty')}
                    </Typography>
                ) : (
                    chatMessages.map((msg) => (
                        <Box
                            key={msg.id}
                            sx={{
                                pl: 1,
                                borderLeft: `2px solid ${msg.color || '#38bdf8'}`,
                            }}
                        >
                            <Stack direction="row" spacing={0.6} alignItems="center" flexWrap="wrap" useFlexGap>
                                <Typography variant="caption" fontWeight={800} sx={{ color: msg.color || 'secondary.light' }}>
                                    {msg.playerName}
                                </Typography>
                                {msg.isHost && (
                                    <Chip
                                        size="small"
                                        label={t('online.hostBadge')}
                                        color="primary"
                                        variant="outlined"
                                        sx={{ height: 15, fontSize: '0.58rem' }}
                                    />
                                )}
                                {msg.factionName && (
                                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem' }}>
                                        [{msg.factionName}]
                                    </Typography>
                                )}
                            </Stack>
                            <Typography variant="body2" sx={{ fontSize: '0.8rem', wordBreak: 'break-word', mt: 0.15 }}>
                                {msg.text}
                            </Typography>
                        </Box>
                    ))
                )}
            </Box>

            <Stack
                direction="row"
                spacing={0.75}
                alignItems="center"
                sx={{
                    p: 1,
                    borderTop: '1px solid rgba(148, 163, 184, 0.16)',
                    bgcolor: 'rgba(10, 15, 26, 0.9)',
                }}
            >
                <TextField
                    size="small"
                    fullWidth
                    disabled={!isConnected}
                    placeholder={t('online.chatPlaceholder')}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            handleSend();
                        }
                    }}
                    inputProps={{ maxLength: 320, 'data-testid': 'online-chat-input' }}
                />
                <IconButton
                    size="small"
                    color="primary"
                    disabled={!isConnected || !draft.trim()}
                    onClick={handleSend}
                    aria-label={t('online.chatSend')}
                    data-testid="online-chat-send-btn"
                    sx={{
                        border: '1px solid rgba(217, 168, 78, 0.4)',
                        borderRadius: '4px',
                    }}
                >
                    <SendIcon fontSize="small" />
                </IconButton>
            </Stack>
        </Paper>
    );
}
