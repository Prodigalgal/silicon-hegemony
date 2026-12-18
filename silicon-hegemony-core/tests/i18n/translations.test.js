import test from 'node:test';
import assert from 'node:assert/strict';
import zh from '../../src/i18n/translations.zh.js';
import en from '../../src/i18n/translations.en.js';

function extractPlaceholders(value) {
    return [...String(value).matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
        .map((match) => match[1])
        .sort();
}

test('translations.zh 与 translations.en 保持键名与占位符 1:1 一致', () => {
    const zhKeys = Object.keys(zh).sort();
    const enKeys = Object.keys(en).sort();
    assert.deepEqual(zhKeys, enKeys);

    for (const key of zhKeys) {
        assert.deepEqual(
            extractPlaceholders(zh[key]),
            extractPlaceholders(en[key]),
            `Placeholder mismatch for translation key "${key}"`,
        );
    }
});

test('translations.en 不应残留中文字符，translations.zh 关键界面条目应完成中文化', () => {
    const cjkRegex = /[\u4e00-\u9fff]/;
    for (const [key, value] of Object.entries(en)) {
        assert.equal(cjkRegex.test(value), false, `English translation key "${key}" contains CJK chars: ${value}`);
    }

    const requiredZhLocalizedKeys = [
        'game.commandCenter',
        'game.comms',
        'game.statusStrip.ops',
        'game.globalCrisis',
        'game.victory',
        'mode.badge',
        'settings.title',
        'info.tabs.overview',
        'info.tabs.ai',
        'aiIntel.rosterTitle',
        'aiIntel.decisionsTitle',
    ];
    for (const key of requiredZhLocalizedKeys) {
        assert.equal(cjkRegex.test(zh[key]), true, `Chinese translation key "${key}" must be localized in Chinese: ${zh[key]}`);
    }
});
