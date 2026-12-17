import test from 'node:test';
import assert from 'node:assert/strict';
import gameReducer, { setPaused } from '@silicon-hegemony/core/store/gameSlice.js';
import {
    creditSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo,
} from '@silicon-hegemony/core/game/battlefield/logistics/settlementCargo.js';
import { ownLocalSimulationInventoryForStep } from '../../src/services/localSimulationInventoryOwner.js';

function gameWithTwoWarehouses() {
    return {
        territories: { donor: { id: 'donor', owner: 'harbor' }, recipient: { id: 'recipient', owner: 'harbor' } },
        isPaused: false,
        simulationTimeMs: 4500,
        totalWarSandbox: {
            settlements: {
                byTerritoryId: { donor: 'town-a', recipient: 'town-b' },
                byId: {
                    'town-a': { id: 'town-a', factionId: 'harbor', storage: { food: 100 } },
                    'town-b': { id: 'town-b', factionId: 'harbor', storage: { food: 5 } },
                },
            },
            render: { _tickSettlementChanged: false },
        },
    };
}

test('a Worker batch resumes from a frozen reducer result without writing on the previous inventory snapshot', () => {
    const oldGame = gameWithTwoWarehouses();
    const slice = { ...gameReducer(undefined, { type: '@@test' }), game: oldGame };
    const paused = gameReducer(slice, setPaused(true));
    const resumed = gameReducer(paused, setPaused(false)).game;
    assert.equal(Object.isFrozen(resumed), true);
    assert.equal(Object.isFrozen(resumed.totalWarSandbox), true);
    assert.throws(() => spendSettlementCargo(resumed, getSettlementCargoEndpoint(resumed, 'donor'), { food: 12 }), TypeError);
    const worker = ownLocalSimulationInventoryForStep(resumed, resumed);
    assert.equal(spendSettlementCargo(worker, getSettlementCargoEndpoint(worker, 'donor'), { food: 12 }), true);
    const receipt = creditSettlementCargo(worker, getSettlementCargoEndpoint(worker, 'recipient'), { food: 12 });
    assert.deepEqual(receipt, { creditedCargo: { food: 12 }, remainder: {} });
    assert.equal(getSettlementCargoEndpoint(worker, 'donor').settlement.storage.food, 88);
    assert.equal(getSettlementCargoEndpoint(worker, 'recipient').settlement.storage.food, 17);
    assert.equal(getSettlementCargoEndpoint(resumed, 'donor').settlement.storage.food, 100);
    assert.equal(getSettlementCargoEndpoint(resumed, 'recipient').settlement.storage.food, 5);
    assert.notEqual(worker.totalWarSandbox, resumed.totalWarSandbox, 'the Worker can publish inventory as a new top-level value');
    assert.equal(worker.totalWarSandbox.render._tickSettlementChanged, true);
    assert.equal(resumed.totalWarSandbox.render._tickSettlementChanged, false);
});

test('after publishing an unfrozen inventory, split the shared envelope only once before spending again', () => {
    const publishedGame = gameWithTwoWarehouses();
    const worker = ownLocalSimulationInventoryForStep(publishedGame, publishedGame);
    const recipient = getSettlementCargoEndpoint(publishedGame, 'recipient').settlement;
    assert.notEqual(worker.totalWarSandbox, publishedGame.totalWarSandbox);
    assert.equal(worker.totalWarSandbox.settlements, publishedGame.totalWarSandbox.settlements);
    assert.equal(ownLocalSimulationInventoryForStep(worker, publishedGame), worker);
    assert.ok(spendSettlementCargo(worker, getSettlementCargoEndpoint(worker, 'donor'), { food: 4 }));
    assert.equal(getSettlementCargoEndpoint(worker, 'recipient').settlement, recipient);
    assert.equal(getSettlementCargoEndpoint(publishedGame, 'donor').settlement.storage.food, 100);
    const nextBatch = ownLocalSimulationInventoryForStep(worker, worker);
    assert.ok(spendSettlementCargo(nextBatch, getSettlementCargoEndpoint(nextBatch, 'donor'), { food: 1 }));
    assert.equal(getSettlementCargoEndpoint(worker, 'donor').settlement.storage.food, 96);
    assert.equal(getSettlementCargoEndpoint(nextBatch, 'donor').settlement.storage.food, 95);
    assert.equal(nextBatch.simulationTimeMs, worker.simulationTimeMs);
});
