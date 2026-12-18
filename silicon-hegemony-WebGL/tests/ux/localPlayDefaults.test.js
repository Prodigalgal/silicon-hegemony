import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_EXECUTION_MODES } from '@silicon-hegemony/core/services/aiProviders.js';
import { createInitialFactionConfig, normalizeConfigMap } from '../../src/components/setup/setupConfigState.js';
import { reconcileFactionConfigsForCount } from '../../src/components/setupScreenConfigHelpers.js';

test('new Local Play factions default to local rules without an API credential', () => {
    const factions = reconcileFactionConfigsForCount({}, 4, createInitialFactionConfig);
    assert.equal(factions.faction_1.isHuman, true);
    assert.equal(factions.faction_2.isHuman, false);
    assert.ok(Object.values(factions).every((faction) =>
        faction.aiExecutionMode === AI_EXECUTION_MODES.LOCAL_RULES && faction.llmEnabled === false));
});

test('reopening a local setup preserves explicit provider mode and new factions stay offline', () => {
    const saved = normalizeConfigMap({
        faction_1: { isHuman:true },
        faction_2: { name:'External opt-in', aiExecutionMode:AI_EXECUTION_MODES.LLM, llmEnabled:true },
        faction_3: { name:'Bridge opt-in', aiExecutionMode:AI_EXECUTION_MODES.MCP_TOKEN, llmEnabled:false },
    });
    const reconciled = reconcileFactionConfigsForCount(saved, 4, createInitialFactionConfig);
    assert.equal(reconciled.faction_2.aiExecutionMode, AI_EXECUTION_MODES.LLM);
    assert.equal(reconciled.faction_2.llmEnabled, true);
    assert.equal(reconciled.faction_3.aiExecutionMode, AI_EXECUTION_MODES.MCP_TOKEN);
    assert.equal(reconciled.faction_4.aiExecutionMode, AI_EXECUTION_MODES.LOCAL_RULES);
});

test('default names are localized only for newly created faction slots', () => {
    const newChineseFaction = (index, isHuman) => createInitialFactionConfig(index, isHuman, 'zh');
    const fresh = reconcileFactionConfigsForCount({}, 2, newChineseFaction);
    assert.equal(fresh.faction_1.name, '势力 1');
    assert.equal(fresh.faction_2.name, '势力 2');
    assert.equal(createInitialFactionConfig(0, true, 'en').name, 'Faction 1');
    const existing = {
        faction_1: { ...fresh.faction_1, name: 'Old saved name' },
        faction_2: { ...fresh.faction_2, name: '自定义名称' },
    };
    const grown = reconcileFactionConfigsForCount(existing, 3, newChineseFaction);
    assert.equal(grown.faction_1.name, 'Old saved name');
    assert.equal(grown.faction_2.name, '自定义名称');
    assert.equal(grown.faction_3.name, '势力 3');
});
