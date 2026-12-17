import test from 'node:test';
import assert from 'node:assert/strict';
import {
    TECHNOLOGY_DOMAINS,
    TECHNOLOGY_IDS,
    getTechnologyProfile,
    listTechnologyProfiles,
} from '../../src/game/technologyCatalog.js';

test('technologyCatalog 暴露现代大战略科技域和节点', () => {
    const profiles = listTechnologyProfiles();

    assert.ok(profiles.length >= 10);
    assert.ok(profiles.some((profile) => profile.domain === TECHNOLOGY_DOMAINS.COMPUTE_AI));
    assert.ok(profiles.some((profile) => profile.domain === TECHNOLOGY_DOMAINS.STRATEGIC_WEAPONS));
    assert.equal(getTechnologyProfile(TECHNOLOGY_IDS.SMART_GRID).cost > 0, true);
    assert.deepEqual(
        getTechnologyProfile(TECHNOLOGY_IDS.AUTOMATED_LOGISTICS).prerequisites,
        [TECHNOLOGY_IDS.SMART_GRID],
    );
});
