import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { clearMatchArchives, deleteMatchArchive } from '../../services/matchArchiveStorage.js';
import { TIER_COLORS } from './ChronicleLadder.jsx';

export function ChronicleArchives({ t, matchArchives, setSelectedArchive, setMatchArchives, selectedArchive, setActiveTab, handleExportMarkdown, handleExportJson }) {
    return (
        <Stack spacing={1.5}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="subtitle2" className="sh-display" color="primary.light" fontWeight={700}>
                    {t('chronicle.archives.title')}
                </Typography>
                {matchArchives.length > 0 && (
                    <Button
                        size="small"
                        color="error"
                        variant="text"
                        startIcon={<DeleteOutlineIcon fontSize="small" />}
                        onClick={() => {
                            tacticalAudio.playClick();
                            setSelectedArchive(null);
                            setMatchArchives(clearMatchArchives());
                        }}
                    >
                        {t('chronicle.archives.clearAllBtn')}
                    </Button>
                )}
            </Stack>

            {matchArchives.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ p: 3, textAlign: 'center', borderRadius: '6px', bgcolor: 'rgba(15, 23, 42, 0.45)', border: '1px dashed rgba(148, 163, 184, 0.24)' }}>
                    {t('chronicle.archives.empty')}
                </Typography>
            ) : (
                <Stack spacing={1}>
                    {matchArchives.map((arch) => {
                        const isCurrentSelected = selectedArchive?.matchId === arch.matchId;
                        const tierStyle = TIER_COLORS[arch.leaderTier] || TIER_COLORS.C;
                        return (
                            <Box
                                key={arch.matchId}
                                sx={{
                                    p: 1.25,
                                    borderRadius: '6px',
                                    bgcolor: isCurrentSelected ? 'rgba(56, 217, 245, 0.12)' : 'rgba(15, 23, 42, 0.58)',
                                    border: isCurrentSelected ? '1px solid rgba(56, 217, 245, 0.5)' : '1px solid rgba(148, 163, 184, 0.18)',
                                }}
                            >
                                <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
                                    <Box>
                                        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                                            <Chip
                                                size="small"
                                                color={arch.isFinished ? 'success' : 'warning'}
                                                label={arch.isFinished ? t('chronicle.archives.statusFinished') : t('chronicle.archives.statusInProgress')}
                                                sx={{ height: 19, fontSize: '0.65rem', fontWeight: 700 }}
                                            />
                                            <Typography variant="body2" fontWeight={800}>
                                                {arch.winner ? `🏆 ${arch.winner.name}` : (arch.leaderFactionName || arch.matchId)}
                                            </Typography>
                                            {arch.leaderModelLabel && (
                                                <Chip
                                                    size="small"
                                                    variant="outlined"
                                                    label={arch.leaderModelLabel}
                                                    className="sh-mono"
                                                    sx={{ height: 18, fontSize: '0.63rem' }}
                                                />
                                            )}
                                            <Chip
                                                size="small"
                                                label={`${arch.leaderTier} · ${arch.leaderScore}`}
                                                className="sh-mono"
                                                sx={{
                                                    height: 18,
                                                    fontSize: '0.63rem',
                                                    fontWeight: 800,
                                                    bgcolor: tierStyle.bg,
                                                    border: `1px solid ${tierStyle.border}`,
                                                    color: tierStyle.text,
                                                }}
                                            />
                                        </Stack>
                                        <Typography variant="caption" color="text.secondary" className="sh-mono" sx={{ display: 'block', mt: 0.4 }}>
                                            D{arch.durationDays ?? 1} · {arch.savedAtIso ? new Date(arch.savedAtIso).toLocaleString() : ''} · ID: {arch.matchId}
                                        </Typography>
                                    </Box>

                                    <Stack direction="row" spacing={0.65} alignItems="center">
                                        <Button
                                            size="small"
                                            variant="contained"
                                            color="info"
                                            onClick={() => {
                                                tacticalAudio.playClick();
                                                setSelectedArchive(arch);
                                                setActiveTab('aar');
                                            }}
                                            sx={{ fontSize: '0.7rem' }}
                                        >
                                            {t('chronicle.archives.inspectBtn')}
                                        </Button>
                                        <Button
                                            size="small"
                                            variant="outlined"
                                            color="inherit"
                                            onClick={() => handleExportMarkdown(arch)}
                                            sx={{ fontSize: '0.68rem', minWidth: 0, px: 0.9 }}
                                        >
                                            MD
                                        </Button>
                                        <Button
                                            size="small"
                                            variant="outlined"
                                            color="inherit"
                                            onClick={() => handleExportJson(arch)}
                                            sx={{ fontSize: '0.68rem', minWidth: 0, px: 0.9 }}
                                        >
                                            JSON
                                        </Button>
                                        <Button
                                            size="small"
                                            variant="outlined"
                                            color="error"
                                            onClick={() => {
                                                tacticalAudio.playClick();
                                                if (selectedArchive?.matchId === arch.matchId) {
                                                    setSelectedArchive(null);
                                                }
                                                setMatchArchives(deleteMatchArchive(arch.matchId));
                                            }}
                                            sx={{ fontSize: '0.68rem', minWidth: 0, px: 0.9 }}
                                        >
                                            {t('chronicle.archives.deleteBtn')}
                                        </Button>
                                    </Stack>
                                </Stack>
                            </Box>
                        );
                    })}
                </Stack>
            )}
        </Stack>
    );
}
