import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_TYPES } from '../../src/game/constants.js';
import {
    buildFallbackUnavailableReason,
    createFallbackDecision,
} from '../../src/services/aiFallbackDecision.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

test('本地 fallback proposal 会跟随 EN 界面输出英文自然语言', () => {
    installMockTerritoryCatalog();
    const decision = createFallbackDecision(
        'faction_1',
        {
            territories: {
                Alpha: {
                    id: 'Alpha',
                    owner: 'faction_1',
                    civilian_factories: 1,
                    army: { regulars: 100, militia: 0 },
                },
            },
        },
        buildFallbackUnavailableReason('apiKey', 'Faction One', 'en'),
        'en',
    );

    assert.equal(decision.proposals[0].operationType, ACTION_TYPES.BUILD_CIVILIAN_FACTORY);
    assert.match(decision.proposals[0].reason, /No usable LLM configuration/);
    assert.match(decision.memoryPatch.shortTermObjective, /Strengthen the economy/);
    assert.match(decision.reasoningSummary, /Missing API Key for Faction One/);
});

test('本地 fallback proposal 默认保持中文自然语言', () => {
    installMockTerritoryCatalog();
    const decision = createFallbackDecision(
        'faction_1',
        {
            territories: {
                Alpha: {
                    id: 'Alpha',
                    owner: 'faction_1',
                    civilian_factories: 1,
                    army: { regulars: 100, militia: 0 },
                },
            },
        },
        buildFallbackUnavailableReason('config', 'Faction One', 'zh'),
    );

    assert.equal(decision.proposals[0].operationType, ACTION_TYPES.BUILD_CIVILIAN_FACTORY);
    assert.match(decision.proposals[0].reason, /缺少可用 LLM 配置/);
    assert.match(decision.memoryPatch.shortTermObjective, /补强经济/);
    assert.match(decision.reasoningSummary, /缺少 Faction One 的 AI 配置/);
});
