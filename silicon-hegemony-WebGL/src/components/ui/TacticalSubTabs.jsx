import React from 'react';
import { Box, Tab, Tabs } from '@mui/material';
import { tacticalAudio } from '../../services/tacticalAudio.js';

export default function TacticalSubTabs({
    value,
    onChange,
    items = [],
    ariaLabel = 'section sub-tabs',
    testIdPrefix = 'subtab',
    scrollable = false,
}) {
    return (
        <Box
            sx={{
                borderBottom: '1px solid rgba(217, 168, 78, 0.24)',
                bgcolor: 'rgba(6, 10, 16, 0.65)',
                borderRadius: '4px 4px 0 0',
            }}
        >
            <Tabs
                value={value}
                onChange={(_e, next) => {
                    tacticalAudio.playTab();
                    onChange?.(next);
                }}
                variant={scrollable ? 'scrollable' : 'fullWidth'}
                allowScrollButtonsMobile={scrollable}
                aria-label={ariaLabel}
                sx={{
                    minHeight: 32,
                    '& .MuiTabs-indicator': {
                        height: 2,
                        bgcolor: 'primary.main',
                    },
                    '& .MuiTab-root': {
                        minHeight: 32,
                        minWidth: 0,
                        px: 0.75,
                        py: 0.4,
                        fontSize: '0.73rem',
                        fontWeight: 700,
                        textTransform: 'none',
                        color: 'text.secondary',
                        fontFamily: 'var(--sh-font-ui)',
                    },
                    '& .MuiTab-root.Mui-selected': {
                        color: 'primary.light',
                        bgcolor: 'rgba(217, 168, 78, 0.08)',
                    },
                }}
            >
                {items.map((item) => (
                    <Tab
                        key={item.value}
                        value={item.value}
                        label={item.label}
                        data-testid={`${testIdPrefix}-${item.value}`}
                    />
                ))}
            </Tabs>
        </Box>
    );
}
