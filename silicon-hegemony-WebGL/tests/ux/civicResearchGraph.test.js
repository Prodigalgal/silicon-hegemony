import test from 'node:test';
import assert from 'node:assert/strict';
import { CIVILIAN_TECH_IDS, listTechnologyProfiles } from '@silicon-hegemony/core/game/technologyCatalog.js';
import { CIVILIAN_TECH_EFFECTS } from '@silicon-hegemony/core/game/civilianTechnologyEffects.js';
import { civicResearchStatus, describeCivicResearchGraph } from '../../src/components/hud/civilianResearchGraph.js';

test('graph lists exactly admitted civilian nodes and authoritative downstream effects', () => {
    const all = listTechnologyProfiles();
    const { nodes, byId, nextById } = describeCivicResearchGraph(all);
    assert.deepEqual(new Set(nodes.map(n=>n.id)),new Set(CIVILIAN_TECH_IDS));
    assert.equal(new Set(nodes.map(n=>n.domain)).size,4);
    assert.ok(nodes.every(n=>CIVILIAN_TECH_EFFECTS[n.id]?.length && n.cost>0));
    assert.deepEqual(nextById.get('smart_grid'),['automated_logistics']);
    assert.deepEqual(nextById.get('ai_command_assist'),['semiconductor_fabrication']);
    assert.ok(byId.get('automated_logistics').prerequisites.includes('smart_grid'));
    assert.equal(nodes.flatMap(n=>n.prerequisites).length,2);
});

test('derived edges preserve non-adjacent and cross-domain multiple parents', () => {
    const catalog = [
        {id:'a',tier:1,domain:'food',prerequisites:[]},
        {id:'b',tier:1,domain:'power',prerequisites:[]},
        {id:'c',tier:3,domain:'space',prerequisites:['a','b','not-admitted']},
    ];
    const {byId,nextById} = describeCivicResearchGraph(catalog,new Set(['a','b','c']));
    assert.deepEqual(nextById.get('a'),['c']);
    assert.deepEqual(nextById.get('b'),['c']);
    assert.equal(byId.has('not-admitted'),false);
    assert.deepEqual(byId.get('c').prerequisites,['a','b','not-admitted']);
});

test('researching and completed remain distinct from missing prerequisites and occupied slot', () => {
    assert.equal(civicResearchStatus({available:true},null),'available');
    assert.equal(civicResearchStatus({available:true},'a'),'waiting');
    assert.equal(civicResearchStatus({missingPrerequisites:['a'],available:true},'a'),'locked');
    assert.equal(civicResearchStatus({researching:true,available:true},'a'),'researching');
    assert.equal(civicResearchStatus({completed:true},'a'),'completed');
    const missingFacilities = [{ type: 'facility', id: 'quarry', status: 'damaged' }];
    assert.equal(civicResearchStatus({ researching:true, missingFacilities }, 'a'), 'paused');
    assert.equal(civicResearchStatus({ available:true, missingFacilities }, null), 'locked');
});
