import zh from './translations.zh.js';
import en from './translations.en.js';

export const LANGUAGE_STORAGE_KEY = 'SILICON_HEGEMONY_LANGUAGE';

export const LANGUAGES = Object.freeze({
    zh: {
        code: 'zh',
        label: '中文',
        nativeName: '简体中文',
    },
    en: {
        code: 'en',
        label: 'EN',
        nativeName: 'English',
    },
});

export const translations = {
    zh,
    en,
};

export function interpolateTranslation(template, params = {}) {
    if (typeof template !== 'string') {
        return '';
    }

    return template.replace(/\{(\w+)\}/g, (match, key) => (
        Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match
    ));
}
