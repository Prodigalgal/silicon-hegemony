import test from 'node:test';
import assert from 'node:assert/strict';
import { TECH_DOCTRINES, normalizeDoctrineId } from '../../src/game/constants.js';
import { normalizeDecisionToBatch } from '../../src/engine/AdmissionController.js';
import { handleChooseDoctrine } from '../../src/game/actionHandlers/techHandler.js';
import { buildAiDecisionRules } from '../../src/game/aiDecisionRules.js';
import { buildAiBoardContext } from '../../src/game/aiBoardContext.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

test('normalizeDoctrineId 兼容常见 LLM 拼写缺字母与别名并拒绝未知枚举', () => {
    assert.equal(normalizeDoctrineId('TECHNOCRACY'), 'TECHNOCRACY');
    assert.equal(normalizeDoctrineId('TECHOCRACY'), 'TECHNOCRACY');
    assert.equal(normalizeDoctrineId('tech_ocracy'), 'TECHNOCRACY');
    assert.equal(normalizeDoctrineId('technocrat'), 'TECHNOCRACY');
    assert.equal(normalizeDoctrineId('精英统治'), 'TECHNOCRACY');
    assert.equal(normalizeDoctrineId('INDUSTRIAL_WARFARE'), 'INDUSTRIAL_WARFARE');
    assert.equal(normalizeDoctrineId('工业战争'), 'INDUSTRIAL_WARFARE');
    assert.equal(normalizeDoctrineId('钢铁洪流'), 'INDUSTRIAL_WARFARE');
    assert.equal(normalizeDoctrineId('CYBER_INSURGENCY'), 'CYBER_INSURGENCY');
    assert.equal(normalizeDoctrineId('网络游击'), 'CYBER_INSURGENCY');
    assert.equal(normalizeDoctrineId('UNKNOWN_DOCTRINE'), 'UNKNOWN_DOCTRINE');
    assert.equal(TECH_DOCTRINES[normalizeDoctrineId('UNKNOWN_DOCTRINE')], undefined);
});

test('AdmissionController 与 handleChooseDoctrine 会自动把 TECHOCRACY 规范化为 TECHNOCRACY', () => {
    const batch = normalizeDecisionToBatch({
        proposals: [
            {
                id: 'p1',
                operationType: 'CHOOSE_DOCTRINE',
                priority: 10,
                params: { strategy: 'TECHOCRACY' },
            },
        ],
    });
    assert.equal(batch.proposals.length, 1);
    assert.equal(batch.proposals[0].action.doctrine, 'TECHNOCRACY');

    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: false },
        { name: 'Faction Two', isHuman: false },
    ]);
    handleChooseDoctrine(state, 'faction_1', batch.proposals[0].action);
    assert.equal(state.factions.faction_1.doctrine, 'TECHNOCRACY');
});

test('AI 规则与战局上下文完整暴露精确 doctrineCatalog 与 availableDoctrines', () => {
    const zhRules = buildAiDecisionRules('zh');
    const enRules = buildAiDecisionRules('en');
    assert.deepEqual(Object.keys(zhRules.doctrineCatalog), Object.keys(TECH_DOCTRINES));
    assert.equal(zhRules.doctrineCatalog.TECHNOCRACY.exactId, 'TECHNOCRACY');
    assert.ok(zhRules.instructions.some((line) => line.includes('TECHNOCRACY') && line.includes('TECHOCRACY')));
    assert.ok(enRules.instructions.some((line) => line.includes('TECHNOCRACY') && line.includes('TECHOCRACY')));

    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: false },
        { name: 'Faction Two', isHuman: false },
    ]);
    const before = buildAiBoardContext(state, state.factions.faction_1);
    assert.deepEqual(before.strategy.availableDoctrines, Object.keys(TECH_DOCTRINES));

    state.factions.faction_1.doctrine = 'TECHNOCRACY';
    const after = buildAiBoardContext(state, state.factions.faction_1);
    assert.deepEqual(after.strategy.availableDoctrines, []);
});
