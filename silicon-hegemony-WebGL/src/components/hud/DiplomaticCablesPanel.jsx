import React, { useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
    Alert,
    Box,
    Button,
    Chip,
    Divider,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import SendIcon from '@mui/icons-material/Send';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import {
    CABLE_STANCES,
    getVisibleDiplomaticCablesForFaction,
} from '@silicon-hegemony/core/game/diplomaticCables.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';

const STANCE_OPTIONS = [
    { value: CABLE_STANCES.FRIENDLY, zh: '友好致意', en: 'Friendly', color: 'success' },
    { value: CABLE_STANCES.ALLIANCE, zh: '秘密结盟', en: 'Alliance', color: 'info' },
    { value: CABLE_STANCES.CEASEFIRE, zh: '停火斡旋', en: 'Ceasefire', color: 'primary' },
    { value: CABLE_STANCES.THREAT, zh: '威慑通牒', en: 'Ultimatum', color: 'error' },
    { value: CABLE_STANCES.DECEPTIVE, zh: '阳奉阴违', en: 'Deceptive', color: 'warning' },
];

const QUICK_TEMPLATES = [
    {
        zhLabel: '合纵夹击',
        enLabel: 'Joint Flank',
        stance: CABLE_STANCES.ALLIANCE,
        zhText: '我们面对共同强敌，提议立即签署互不侵犯条约并分南北两路夹击对手，战后按战果瓜分边境工业省！',
        enText: 'We face a common threat. Let us sign a non-aggression pact and coordinate a two-front offensive against our rival.',
    },
    {
        zhLabel: '试探停火',
        enLabel: 'Ceasefire Feelers',
        stance: CABLE_STANCES.CEASEFIRE,
        zhText: '继续拉锯只会让第三方渔翁得利。我方愿就当前战线停火休战，各自恢复后勤与经济，你意下如何？',
        enText: 'Prolonged attrition only helps third parties. I propose an immediate ceasefire along current lines so we can rebuild.',
    },
    {
        zhLabel: '严正警告',
        enLabel: 'Stern Warning',
        stance: CABLE_STANCES.THREAT,
        zhText: '立即停止在边境集结重兵！若继续挑衅，我方将动用空海力量与认知战全面反制。',
        enText: 'Halt your border buildup immediately or face full air, naval, and cyber retaliation.',
    },
];

export default function DiplomaticCablesPanel({ initialRecipients = [] }) {
    const dispatch = useDispatch();
    const { language } = useI18n();
    const isEn = language === 'en';
    const game = useSelector((state) => state.game?.game);
    const factions = useMemo(() => game?.factions || {}, [game?.factions]);
    const humanFaction = useMemo(
        () => Object.values(factions).find((f) => f?.isHuman) || null,
        [factions],
    );
    const otherFactions = useMemo(
        () => Object.values(factions).filter((f) => f && f.id !== humanFaction?.id && !f.isDefeated),
        [factions, humanFaction?.id],
    );

    const [selectedRecipients, setSelectedRecipients] = useState(
        () => (Array.isArray(initialRecipients) && initialRecipients.length > 0 ? initialRecipients : []),
    );
    const [stance, setStance] = useState(CABLE_STANCES.ALLIANCE);
    const [message, setMessage] = useState('');
    const [sending, setSending] = useState(false);

    const incomingProposals = useMemo(
        () => (Array.isArray(game?.diplomaticProposals) && humanFaction
            ? game.diplomaticProposals.filter((p) => p?.to === humanFaction.id)
            : []),
        [game?.diplomaticProposals, humanFaction],
    );

    const visibleCables = useMemo(() => {
        if (!game) return [];
        return getVisibleDiplomaticCablesForFaction(game, humanFaction?.id ?? null, {
            includeAll: !humanFaction || game.gameStatus === 'finished',
        });
    }, [game, humanFaction]);

    const toggleRecipient = (fid) => {
        setSelectedRecipients((prev) => (prev.includes(fid) ? prev.filter((id) => id !== fid) : [...prev, fid]));
    };

    const handleRespondProposal = async (proposal, response) => {
        if (!humanFaction?.id || sending) return;
        setSending(true);
        try {
            tacticalAudio.playClick();
            const res = await dispatch(submitPlayerOperations({
                factionId: humanFaction.id,
                actions: [{
                    type: ACTION_TYPES.RESPOND_DIPLOMACY,
                    from_faction_id: proposal.from,
                    proposal_type: proposal.type,
                    response,
                }],
                metadata: { reason: `${response} ${proposal.type}` },
            }));
            const feedback = res?.payload?.playerOperationFeedback;
            if ((feedback?.accepted ?? 0) > 0) {
                dispatch(showSnackbar({
                    message: isEn
                        ? `Responded ${response} to ${factions[proposal.from]?.name || proposal.from}.`
                        : `已${response === 'ACCEPT' ? '接受' : '拒绝'}来自 ${factions[proposal.from]?.name || proposal.from} 的外交提案。`,
                    severity: response === 'ACCEPT' ? 'success' : 'info',
                }));
            }
        } finally {
            setSending(false);
        }
    };

    const handleSendCable = async () => {
        if (!humanFaction?.id || selectedRecipients.length === 0 || !message.trim() || sending) return;
        setSending(true);
        try {
            tacticalAudio.playOrder();
            const isSummit = selectedRecipients.length >= 2;
            const res = await dispatch(submitPlayerOperations({
                factionId: humanFaction.id,
                actions: [{
                    type: ACTION_TYPES.SEND_DIPLOMATIC_CABLE,
                    to_faction_ids: selectedRecipients,
                    subject: isSummit
                        ? (isEn ? 'Secret Multi-Party Summit' : '多国秘密峰会密电')
                        : (isEn ? 'Encrypted Cable' : '加密外交密电'),
                    message: message.trim(),
                    stance,
                }],
                metadata: { reason: isSummit ? '发起多国秘密峰会' : '发送加密外交电报' },
            }));
            const feedback = res?.payload?.playerOperationFeedback;
            if ((feedback?.accepted ?? 0) > 0) {
                setMessage('');
                dispatch(showSnackbar({
                    message: isEn
                        ? 'Encrypted cable transmitted; AI recipients will respond on their next decision cycle!'
                        : '加密密电已发往目标大模型，对方将于下一轮推演迅速研判并回电！',
                    severity: 'success',
                }));
            } else {
                dispatch(showSnackbar({
                    message: feedback?.rejectedReasons?.[0] || (isEn ? 'Failed to send cable.' : '密电发送失败。'),
                    severity: 'warning',
                }));
            }
        } finally {
            setSending(false);
        }
    };

    return (
        <Stack spacing={1.25} data-testid="diplomatic-cables-panel">
            {humanFaction && incomingProposals.length > 0 && (
                <Box sx={{ p: 1, borderRadius: 1.2, border: '1px solid rgba(250, 204, 21, 0.5)', bgcolor: 'rgba(234, 179, 8, 0.12)' }}>
                    <Typography variant="caption" color="warning.light" fontWeight={800} sx={{ display: 'block', mb: 0.6 }}>
                        {isEn ? `Pending Diplomatic Offers (${incomingProposals.length})` : `待回应外交提案 (${incomingProposals.length})`}
                    </Typography>
                    <Stack spacing={0.75}>
                        {incomingProposals.map((p, idx) => (
                            <Stack key={`${p.from}-${p.type}-${idx}`} direction="row" alignItems="center" justifyContent="space-between" spacing={0.75}>
                                <Typography variant="caption" sx={{ fontSize: '0.72rem' }}>
                                    <strong>{factions[p.from]?.name || p.from}</strong> · {p.type === 'CEASEFIRE' ? (isEn ? 'Ceasefire' : '停火协议') : (p.type === 'TRADE_AGREEMENT' ? (isEn ? 'Trade Pact' : '贸易协定') : (isEn ? 'Non-Aggression' : '互不侵犯条约'))}
                                </Typography>
                                <Stack direction="row" spacing={0.5}>
                                    <Button size="small" variant="contained" color="success" disabled={sending} onClick={() => handleRespondProposal(p, 'ACCEPT')} sx={{ minWidth: 0, px: 0.8, py: 0.15, fontSize: '0.66rem' }}>
                                        {isEn ? 'Accept' : '接受'}
                                    </Button>
                                    <Button size="small" variant="outlined" color="error" disabled={sending} onClick={() => handleRespondProposal(p, 'REJECT')} sx={{ minWidth: 0, px: 0.8, py: 0.15, fontSize: '0.66rem' }}>
                                        {isEn ? 'Reject' : '拒绝'}
                                    </Button>
                                </Stack>
                            </Stack>
                        ))}
                    </Stack>
                </Box>
            )}

            {humanFaction ? (
                <Box sx={{ p: 1.1, borderRadius: 1.2, border: '1px solid rgba(56, 217, 245, 0.28)', bgcolor: 'rgba(15, 23, 42, 0.62)' }}>
                    <Typography variant="caption" color="secondary.light" fontWeight={800} sx={{ display: 'block', mb: 0.5 }}>
                        {isEn ? 'Compose Encrypted Cable / Secret Multi-Party Summit' : '拍发自然语言密电 / 多国秘密峰会'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.6, fontSize: '0.66rem' }}>
                        {isEn ? 'Pick 1 faction for private cable, or 2+ for a secret summit:' : '勾选 1 国为一对一密电，勾选 2 国及以上自动组建秘密峰会：'}
                    </Typography>
                    <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45, mb: 0.8 }}>
                        {otherFactions.map((f) => {
                            const active = selectedRecipients.includes(f.id);
                            return (
                                <Chip
                                    key={f.id}
                                    size="small"
                                    clickable
                                    color={active ? 'secondary' : 'default'}
                                    variant={active ? 'filled' : 'outlined'}
                                    label={f.name}
                                    onClick={() => toggleRecipient(f.id)}
                                    sx={{ height: 22, fontSize: '0.68rem', borderColor: f.color ? `${f.color}88` : undefined }}
                                />
                            );
                        })}
                    </Stack>
                    <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.4, mb: 0.75 }}>
                        {STANCE_OPTIONS.map((opt) => (
                            <Chip
                                key={opt.value}
                                size="small"
                                clickable
                                color={stance === opt.value ? opt.color : 'default'}
                                variant={stance === opt.value ? 'filled' : 'outlined'}
                                label={isEn ? opt.en : opt.zh}
                                onClick={() => setStance(opt.value)}
                                sx={{ height: 20, fontSize: '0.63rem' }}
                            />
                        ))}
                    </Stack>
                    <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.4, mb: 0.75 }}>
                        {QUICK_TEMPLATES.map((tpl) => (
                            <Button
                                key={tpl.zhLabel}
                                size="small"
                                variant="text"
                                color="primary"
                                onClick={() => {
                                    setStance(tpl.stance);
                                    setMessage(isEn ? tpl.enText : tpl.zhText);
                                }}
                                sx={{ minWidth: 0, px: 0.6, py: 0.1, fontSize: '0.64rem' }}
                            >
                                +{isEn ? tpl.enLabel : tpl.zhLabel}
                            </Button>
                        ))}
                    </Stack>
                    <TextField
                        multiline
                        minRows={2}
                        maxRows={4}
                        size="small"
                        fullWidth
                        placeholder={isEn ? 'Write a natural-language diplomatic message directly to the AI models...' : '直接用自然语言与敌/友方大模型密谈、议和、威慑或拉拢合纵...'}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        inputProps={{ maxLength: 480, 'data-testid': 'diplomatic-cable-input' }}
                        sx={{ mb: 0.8 }}
                    />
                    <Button
                        fullWidth
                        size="small"
                        variant="contained"
                        color="secondary"
                        endIcon={<SendIcon sx={{ fontSize: 14 }} />}
                        disabled={sending || selectedRecipients.length === 0 || !message.trim()}
                        data-testid="send-diplomatic-cable-btn"
                        onClick={handleSendCable}
                    >
                        {selectedRecipients.length >= 2
                            ? (isEn ? `Transmit Secret Summit (${selectedRecipients.length})` : `发送多国密谈 (${selectedRecipients.length} 国)`)
                            : (isEn ? 'Transmit Encrypted Cable' : '发送加密外交电报')}
                    </Button>
                </Box>
            ) : (
                <Alert severity="info" sx={{ py: 0.5, fontSize: '0.72rem' }}>
                    {isEn ? 'Observer mode: viewing all live AI secret cables.' : '观战上帝视角：实时窃听全部 AI 大模型间的秘密电报往来。'}
                </Alert>
            )}

            <Divider />

            <Typography variant="caption" color="primary.light" fontWeight={700}>
                {isEn ? `Diplomatic Cables Feed (${visibleCables.length})` : `加密密电收发档案 (${visibleCables.length})`}
            </Typography>
            {visibleCables.length === 0 ? (
                <Typography variant="caption" color="text.secondary">
                    {isEn ? 'No diplomatic cables exchanged yet.' : '暂无密电往来。你可以率先向任意大模型发送自然语言密电！'}
                </Typography>
            ) : (
                <Stack spacing={0.75}>
                    {visibleCables.slice(0, 20).map((c) => {
                        const isMine = humanFaction && c.fromFactionId === humanFaction.id;
                        const senderColor = factions[c.fromFactionId]?.color || '#38bdf8';
                        return (
                            <Box
                                key={c.id}
                                sx={{
                                    p: 0.9,
                                    borderRadius: 1,
                                    border: '1px solid',
                                    borderColor: c.isGroupSummit ? 'rgba(250, 204, 21, 0.4)' : 'rgba(148, 163, 184, 0.2)',
                                    borderLeft: `3px solid ${senderColor}`,
                                    bgcolor: isMine ? 'rgba(14, 116, 144, 0.14)' : 'rgba(15, 23, 42, 0.58)',
                                }}
                            >
                                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.5} sx={{ mb: 0.35 }}>
                                    <Typography variant="caption" fontWeight={800} noWrap sx={{ color: senderColor }}>
                                        {c.fromFactionName} → {(c.toFactionNames || []).join('、')}
                                    </Typography>
                                    <Stack direction="row" spacing={0.4} alignItems="center">
                                        {c.isGroupSummit && <Chip size="small" color="warning" label={isEn ? 'Summit' : '峰会'} sx={{ height: 16, fontSize: '0.58rem' }} />}
                                        <Typography variant="caption" className="sh-mono" color="text.secondary" sx={{ fontSize: '0.62rem' }}>
                                            D{c.day || 1}
                                        </Typography>
                                    </Stack>
                                </Stack>
                                <Typography variant="caption" sx={{ display: 'block', lineHeight: 1.45, color: 'text.primary', whiteSpace: 'pre-wrap' }}>
                                    {c.message}
                                </Typography>
                            </Box>
                        );
                    })}
                </Stack>
            )}
        </Stack>
    );
}
