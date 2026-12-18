import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
    LANGUAGES,
    LANGUAGE_STORAGE_KEY,
    interpolateTranslation,
    translations,
} from '@silicon-hegemony/core/i18n/translations.js';

const I18nContext = createContext(null);

// eslint-disable-next-line react-refresh/only-export-components
export const useI18n = () => {
    const context = useContext(I18nContext);
    if (!context) {
        throw new Error('I18n context is not available');
    }

    return context;
};

export const I18nProvider = ({ children }) => {
    const [language, setLanguageState] = useState(() => {
        if (typeof window === 'undefined') {
            return 'zh';
        }

        const storedLanguage = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
        return LANGUAGES[storedLanguage] ? storedLanguage : 'zh';
    });

    useEffect(() => {
        document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    }, [language]);

    const setLanguage = useCallback((nextLanguage) => {
        if (LANGUAGES[nextLanguage]) {
            setLanguageState(nextLanguage);
        }
    }, []);

    const t = useCallback((key, params) => {
        const template = translations[language]?.[key] ?? translations.zh[key] ?? key;
        return interpolateTranslation(template, params);
    }, [language]);

    const value = useMemo(() => ({
        language,
        languages: LANGUAGES,
        setLanguage,
        t,
    }), [language, setLanguage, t]);

    return (
        <I18nContext.Provider value={value}>
            {children}
        </I18nContext.Provider>
    );
};
