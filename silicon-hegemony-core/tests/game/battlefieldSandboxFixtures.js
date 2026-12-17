import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { declareWar, normalizeDiplomacyRoot } from '../../src/game/diplomacySystem.js';
import assert from 'node:assert/strict';

export function createFourFactionSandboxState(seed = 'PIXEL-SANDBOX-01') {
    return buildProceduralCampaignGameState(
        [
            { name: 'Red Republic', isHuman: true },
            { name: 'Blue Union', isHuman: false },
            { name: 'Emerald Federation', isHuman: false },
            { name: 'Amber Empire', isHuman: false },
        ],
        {
            mapSeed: seed,
            regionCount: 56,
            pixelSandbox: true,
        },
        {},
        {},
    );
}

export function setWarBetween(state, factionA, factionB) {
    const res = declareWar(state, factionA, factionB, { reason: 'sandbox_test' });
    assert.equal(res.ok, true);
    const root = normalizeDiplomacyRoot(state.totalWarSandbox?.diplomacy);
    root.relations[res.relationKey] = res.relation;
    state.totalWarSandbox.diplomacy = root;
}
