import React from 'react';
import { Box, LinearProgress, Stack, Typography } from '@mui/material';

export default function TacticalStat({
    icon = null,
    label,
    value,
    tone = 'default',
    progress = null,
    sublabel = null,
    compact = false,
}) {
    const toneColor = tone === 'gold'
        ? 'primary.light'
        : tone === 'cyan'
            ? 'secondary.light'
            : tone === 'success'
                ? 'success.light'
                : tone === 'warning'
                    ? 'warning.light'
                    : tone === 'danger'
                        ? 'error.light'
                        : 'text.primary';

    return (
        <Box
            sx={{
                borderRadius: '4px',
                border: '1px solid rgba(148, 163, 184, 0.16)',
                bgcolor: 'rgba(6, 10, 16, 0.62)',
                px: compact ? 0.9 : 1.1,
                py: compact ? 0.65 : 0.85,
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                minWidth: 0,
            }}
        >
            <Stack direction="row" spacing={0.6} alignItems="center" sx={{ color: 'text.secondary', minWidth: 0 }}>
                {icon && <Box sx={{ display: 'inline-flex', flexShrink: 0, color: toneColor, fontSize: 15 }}>{icon}</Box>}
                <Typography variant="caption" noWrap sx={{ fontSize: '0.7rem', letterSpacing: '0.03em' }}>
                    {label}
                </Typography>
            </Stack>
            <Box sx={{ mt: 0.35 }}>
                <Typography
                    variant={compact ? 'body2' : 'subtitle2'}
                    className="sh-mono"
                    sx={{ color: toneColor, fontWeight: 700, textAlign: 'right' }}
                    noWrap
                >
                    {value}
                </Typography>
                {sublabel && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'right', fontSize: '0.65rem' }}>
                        {sublabel}
                    </Typography>
                )}
                {Number.isFinite(progress) && (
                    <LinearProgress
                        variant="determinate"
                        value={Math.max(0, Math.min(100, progress))}
                        color={tone === 'danger' ? 'error' : tone === 'warning' ? 'warning' : tone === 'success' ? 'success' : 'primary'}
                        sx={{ mt: 0.45, height: 3, borderRadius: 2, bgcolor: 'rgba(148, 163, 184, 0.16)' }}
                    />
                )}
            </Box>
        </Box>
    );
}
