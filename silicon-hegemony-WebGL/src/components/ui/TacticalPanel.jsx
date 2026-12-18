import React from 'react';
import { Box, Stack, Typography } from '@mui/material';

export default function TacticalPanel({
    title,
    subtitle,
    accent = 'gold',
    rightSlot = null,
    children,
    compact = false,
    className = '',
    sx = {},
    ...boxProps
}) {
    const frameModifier = accent === 'cyan'
        ? 'sh-frame--cyan'
        : accent === 'crimson'
            ? 'sh-frame--crimson'
            : '';

    return (
        <Box
            className={`sh-frame ${frameModifier} ${className}`.trim()}
            sx={{
                p: compact ? 1 : 1.35,
                bgcolor: 'rgba(12, 17, 26, 0.82)',
                ...sx,
            }}
            {...boxProps}
        >
            {(title || subtitle || rightSlot) && (
                <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                    spacing={1}
                    sx={{ mb: compact ? 0.75 : 1 }}
                >
                    <Box sx={{ minWidth: 0 }}>
                        {title && (
                            <Typography
                                variant="caption"
                                className="sh-display"
                                sx={{
                                    display: 'block',
                                    color: accent === 'cyan'
                                        ? 'secondary.light'
                                        : accent === 'crimson'
                                            ? 'error.light'
                                            : accent === 'emerald'
                                                ? 'success.light'
                                                : 'primary.light',
                                    fontWeight: 700,
                                    letterSpacing: '0.08em',
                                    textTransform: 'uppercase',
                                }}
                                noWrap
                            >
                                {title}
                            </Typography>
                        )}
                        {subtitle && (
                            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', fontSize: '0.68rem' }}>
                                {subtitle}
                            </Typography>
                        )}
                    </Box>
                    {rightSlot}
                </Stack>
            )}
            {children}
        </Box>
    );
}
