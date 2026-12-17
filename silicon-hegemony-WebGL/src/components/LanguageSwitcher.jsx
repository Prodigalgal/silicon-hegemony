import React from 'react';
import { Box, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import TranslateIcon from '@mui/icons-material/Translate';
import { useI18n } from '../i18n/I18nContext.jsx';

const LanguageSwitcher = ({ compact = false }) => {
    const { language, languages, setLanguage, t } = useI18n();

    return (
        <Box sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
            {!compact && (
                <Typography variant="caption" color="text.secondary">
                    {t('language.label')}
                </Typography>
            )}
            <Tooltip title={t('language.switchTo')}>
                <ToggleButtonGroup
                    exclusive
                    onChange={(event, nextLanguage) => {
                        if (nextLanguage) {
                            setLanguage(nextLanguage);
                        }
                    }}
                    size="small"
                    value={language}
                    aria-label={t('language.label')}
                >
                    {Object.values(languages).map((item) => (
                        <ToggleButton
                            key={item.code}
                            value={item.code}
                            aria-label={item.nativeName}
                            sx={compact ? { px: 1.1, gap: 0.45, fontSize: '0.72rem', fontWeight: 700 } : undefined}
                        >
                            {compact && item.code === language && <TranslateIcon sx={{ fontSize: 14 }} />}
                            <span>{compact ? (item.code === 'zh' ? '中文' : 'EN') : item.label}</span>
                        </ToggleButton>
                    ))}
                </ToggleButtonGroup>
            </Tooltip>
        </Box>
    );
};

export default LanguageSwitcher;
