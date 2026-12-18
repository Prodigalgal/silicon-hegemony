import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileFactionConfigsForCount } from '../../src/components/setupScreenConfigHelpers.js';

test('reconcileFactionConfigsForCount 保留已恢复的 local_rules AI 配置', () => {
    const storedConfigs = Object.fromEntries(Array.from({ length: 8 }, (_, index) => {
        const factionId = `faction_${index + 1}`;
        return [factionId, {
            aiExecutionMode: 'local_rules',
            apiKey: '',
            baseUrl: '',
            isHuman: index === 0,
            llmEnabled: false,
            model: '',
            name: `Faction ${index + 1}`,
            providerId: 'openai_compatible',
        }];
    }));

    const reconciled = reconcileFactionConfigsForCount(storedConfigs, 8);

    assert.equal(Object.keys(reconciled).length, 8);
    assert.equal(reconciled.faction_1.isHuman, true);
    assert.equal(reconciled.faction_2.isHuman, false);
    assert.equal(reconciled.faction_2.llmEnabled, false);
    assert.equal(reconciled.faction_2.aiExecutionMode, 'local_rules');
    assert.equal(reconciled.faction_8.llmEnabled, false);
    assert.equal(reconciled.faction_8.aiExecutionMode, 'local_rules');
});
