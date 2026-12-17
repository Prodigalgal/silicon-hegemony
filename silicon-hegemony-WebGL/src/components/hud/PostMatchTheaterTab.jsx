import React, { useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    Divider,
    LinearProgress,
    Stack,
    Typography,
} from '@mui/material';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import SkipNextIcon from '@mui/icons-material/SkipNext';
import SkipPreviousIcon from '@mui/icons-material/SkipPrevious';
import { useI18n } from '../../i18n/I18nContext.jsx';

export default function PostMatchTheaterTab({ report }) {
    const { language } = useI18n();
    const isEn = language === 'en';
    const monologues = useMemo(() => (Array.isArray(report?.monologues) ? report.monologues : []), [report?.monologues]);
    const cables = useMemo(() => (Array.isArray(report?.declassifiedCables) ? report.declassifiedCables : []), [report?.declassifiedCables]);
    const awards = useMemo(() => (Array.isArray(report?.awards) ? report.awards : []), [report?.awards]);

    // 将大模型思维链独白、已解密密电与重大里程碑统一编排成时间轴纪录片剧本
    const scenes = useMemo(() => {
        const list = [];
        monologues.forEach((m) => {
            list.push({
                id: `mono:${m.id}`,
                kind: 'monologue',
                timeMs: Number(m.timeMs) || 0,
                day: m.day || 1,
                factionName: m.factionName,
                color: m.color || '#38bdf8',
                model: m.model,
                title: isEn ? `${m.factionName} — Inner Monologue` : `${m.factionName} · 大模型真实内心独白`,
                summary: m.reasoningSummary,
                thinkingTrace: m.thinkingTrace,
                tags: m.acceptedTypes || [],
            });
        });
        cables.forEach((c) => {
            list.push({
                id: `cable:${c.id}`,
                kind: 'cable',
                timeMs: Number(c.sentAtMs) || 0,
                day: c.day || 1,
                factionName: c.fromFactionName,
                color: c.isDeceptive ? '#ef4444' : '#f59e0b',
                title: c.isDeceptive
                    ? (isEn ? `DECLASSIFIED PLOT: ${c.fromFactionName} → ${(c.toFactionNames || []).join(', ')}` : `【已解密·阳奉阴违】${c.fromFactionName} → ${(c.toFactionNames || []).join('、')}`)
                    : (isEn ? `DECLASSIFIED CABLE: ${c.fromFactionName} → ${(c.toFactionNames || []).join(', ')}` : `【已解密密电】${c.fromFactionName} → ${(c.toFactionNames || []).join('、')}`),
                summary: c.message,
                isDeceptive: Boolean(c.isDeceptive),
                isGroupSummit: Boolean(c.isGroupSummit),
                tags: [c.stance],
            });
        });
        return list.sort((a, b) => a.timeMs - b.timeMs);
    }, [cables, isEn, monologues]);

    const [sceneIdx, setSceneIdx] = useState(0);
    const [playing, setPlaying] = useState(false);

    useEffect(() => {
        if (!playing || scenes.length <= 1) return undefined;
        const timer = window.setInterval(() => {
            setSceneIdx((prev) => {
                if (prev + 1 >= scenes.length) {
                    setPlaying(false);
                    return prev;
                }
                return prev + 1;
            });
        }, 3200);
        return () => window.clearInterval(timer);
    }, [playing, scenes.length]);

    const clampedIdx = scenes.length > 0 ? Math.min(sceneIdx, scenes.length - 1) : 0;
    const activeScene = scenes[clampedIdx] || null;

    return (
        <Stack spacing={2} data-testid="post-match-theater-tab">
            {/* 1. 趣味战局勋章颁授 */}
            {awards.length > 0 && (
                <Box>
                    <Typography variant="subtitle2" className="sh-display" color="primary.light" fontWeight={800} sx={{ mb: 1 }}>
                        {isEn ? 'Match Distinctions & Awards' : '本局高光勋章颁授'}
                    </Typography>
                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' }, gap: 1 }}>
                        {awards.map((aw) => (
                            <Box
                                key={aw.id}
                                sx={{
                                    p: 1.15,
                                    borderRadius: 1.2,
                                    border: `1px solid ${aw.color || '#facc15'}55`,
                                    borderLeft: `4px solid ${aw.color || '#facc15'}`,
                                    bgcolor: 'rgba(15, 23, 42, 0.72)',
                                }}
                            >
                                <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="space-between">
                                    <Typography variant="body2" fontWeight={800}>
                                        {aw.icon} {isEn ? aw.titleEn : aw.titleZh}
                                    </Typography>
                                    <Chip size="small" label={aw.factionName} sx={{ height: 18, fontSize: '0.62rem', bgcolor: `${aw.color}33`, color: '#fff' }} />
                                </Stack>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.4, fontSize: '0.68rem' }}>
                                    {isEn ? aw.reasonEn : aw.reasonZh}
                                </Typography>
                            </Box>
                        ))}
                    </Box>
                </Box>
            )}

            {/* 2. 可播放上帝视角剧场：思维链独白 + 秘密外交剧本 */}
            <Box
                sx={{
                    p: 1.5,
                    borderRadius: 1.5,
                    border: '1px solid rgba(56, 217, 245, 0.35)',
                    bgcolor: 'rgba(6, 12, 24, 0.85)',
                }}
            >
                <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} sx={{ mb: 1 }}>
                    <Typography variant="subtitle2" className="sh-display" color="secondary.light" fontWeight={800}>
                        {isEn ? 'Omniscient Theater — LLM Inner Monologues & Declassified Plots' : '上帝视角战局剧场 · 大模型内心独白与密谋解密'}
                    </Typography>
                    {scenes.length > 0 && (
                        <Stack direction="row" spacing={0.5} alignItems="center">
                            <Button
                                size="small"
                                variant="outlined"
                                disabled={clampedIdx <= 0}
                                onClick={() => { setPlaying(false); setSceneIdx((i) => Math.max(0, i - 1)); }}
                                sx={{ minWidth: 32, px: 0.6 }}
                            >
                                <SkipPreviousIcon fontSize="small" />
                            </Button>
                            <Button
                                size="small"
                                variant="contained"
                                color="secondary"
                                startIcon={playing ? <PauseIcon fontSize="small" /> : <PlayArrowIcon fontSize="small" />}
                                onClick={() => setPlaying((p) => !p)}
                                sx={{ fontSize: '0.72rem' }}
                            >
                                {playing ? (isEn ? 'Pause' : '暂停') : (isEn ? 'Play Reel' : '自动放映')}
                            </Button>
                            <Button
                                size="small"
                                variant="outlined"
                                disabled={clampedIdx >= scenes.length - 1}
                                onClick={() => { setPlaying(false); setSceneIdx((i) => Math.min(scenes.length - 1, i + 1)); }}
                                sx={{ minWidth: 32, px: 0.6 }}
                            >
                                <SkipNextIcon fontSize="small" />
                            </Button>
                            <Chip
                                size="small"
                                className="sh-mono"
                                label={`${clampedIdx + 1} / ${scenes.length}`}
                                variant="outlined"
                                sx={{ height: 22, fontSize: '0.68rem' }}
                            />
                        </Stack>
                    )}
                </Stack>

                {activeScene ? (
                    <Box>
                        <LinearProgress
                            variant="determinate"
                            value={scenes.length > 1 ? Math.round((clampedIdx / (scenes.length - 1)) * 100) : 100}
                            color={activeScene.isDeceptive ? 'error' : 'secondary'}
                            sx={{ height: 4, borderRadius: 2, mb: 1.25, bgcolor: 'rgba(148, 163, 184, 0.16)' }}
                        />
                        <Box
                            sx={{
                                p: 1.35,
                                borderRadius: 1.2,
                                borderLeft: `4px solid ${activeScene.color}`,
                                bgcolor: activeScene.isDeceptive ? 'rgba(127, 29, 29, 0.24)' : 'rgba(15, 23, 42, 0.78)',
                            }}
                        >
                            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 0.6 }}>
                                <Typography variant="body2" fontWeight={800} sx={{ color: activeScene.color }}>
                                    [D{activeScene.day}] {activeScene.title}
                                </Typography>
                                {activeScene.model && (
                                    <Chip size="small" variant="outlined" label={activeScene.model} sx={{ height: 18, fontSize: '0.62rem' }} />
                                )}
                            </Stack>
                            {activeScene.summary && (
                                <Typography variant="body2" sx={{ mb: activeScene.thinkingTrace ? 1 : 0, lineHeight: 1.55 }}>
                                    “{activeScene.summary}”
                                </Typography>
                            )}
                            {activeScene.thinkingTrace && (
                                <Box
                                    sx={{
                                        p: 1,
                                        borderRadius: 1,
                                        bgcolor: 'rgba(2, 6, 16, 0.72)',
                                        border: '1px solid rgba(148, 163, 184, 0.18)',
                                        maxHeight: 180,
                                        overflowY: 'auto',
                                    }}
                                >
                                    <Typography variant="caption" color="primary.light" fontWeight={700} sx={{ display: 'block', mb: 0.35 }}>
                                        {isEn ? 'Raw Chain-of-Thought Excerpt:' : '原始思维链内心独白摘录：'}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.48 }}>
                                        {activeScene.thinkingTrace}
                                    </Typography>
                                </Box>
                            )}
                        </Box>
                    </Box>
                ) : (
                    <Alert severity="info" sx={{ py: 0.5 }}>
                        {isEn
                            ? 'No LLM monologues or secret diplomatic cables recorded yet in this match.'
                            : '本局尚无大模型内心独白或秘密外交电报记录。待 AI 完成决策或收发密电后即可在此一键复盘！'}
                    </Alert>
                )}
            </Box>

            <Divider />

            {/* 3. 全量已解密密电与背刺档案 */}
            <Box>
                <Typography variant="subtitle2" className="sh-display" color="warning.light" fontWeight={800} sx={{ mb: 0.8 }}>
                    {isEn ? `Declassified Secret Diplomatic Archives (${cables.length})` : `全量已解密秘密电报与背刺档案 (${cables.length})`}
                </Typography>
                {cables.length === 0 ? (
                    <Typography variant="caption" color="text.secondary">
                        {isEn ? 'No secret cables were dispatched during this match.' : '本局暂无秘密电报档案。'}
                    </Typography>
                ) : (
                    <Stack spacing={0.75}>
                        {cables.map((c) => (
                            <Box
                                key={c.id}
                                sx={{
                                    p: 1,
                                    borderRadius: 1,
                                    border: '1px solid',
                                    borderColor: c.isDeceptive ? 'rgba(239, 68, 68, 0.55)' : 'rgba(148, 163, 184, 0.2)',
                                    bgcolor: c.isDeceptive ? 'rgba(127, 29, 29, 0.2)' : 'rgba(15, 23, 42, 0.6)',
                                }}
                            >
                                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                                    <Typography variant="caption" fontWeight={800}>
                                        [D{c.day || 1}] {c.fromFactionName} → {(c.toFactionNames || []).join('、')}
                                    </Typography>
                                    <Stack direction="row" spacing={0.5}>
                                        {c.isDeceptive && <Chip size="small" color="error" label={isEn ? 'DECEPTIVE PLOT' : '阳奉阴违·背刺密谋'} sx={{ height: 18, fontSize: '0.60rem', fontWeight: 800 }} />}
                                        {c.isGroupSummit && <Chip size="small" color="warning" label={isEn ? 'SUMMIT' : '多国密谈'} sx={{ height: 18, fontSize: '0.60rem' }} />}
                                    </Stack>
                                </Stack>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.35, lineHeight: 1.45 }}>
                                    {c.message}
                                </Typography>
                            </Box>
                        ))}
                    </Stack>
                )}
            </Box>
        </Stack>
    );
}
