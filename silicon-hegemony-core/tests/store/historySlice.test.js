import test from 'node:test';
import assert from 'node:assert/strict';
import historyReducer, { addSnapshot, setViewingTurn } from '../../src/store/historySlice.js';

function buildSnapshot(turnNumber) {
    return {
        turn: { number: turnNumber },
        gameStatus: 'realtime_running',
        territories: {},
        factions: {},
    };
}

test('historySlice 会限制完整历史快照数量，避免实时制长局无限增长', () => {
    let state = undefined;

    for (let turn = 1; turn <= 40; turn += 1) {
        state = historyReducer(state, addSnapshot(buildSnapshot(turn)));
    }

    assert.equal(state.snapshots.length, 24);
    assert.equal(state.snapshots[0].turn.number, 17);
    assert.equal(state.snapshots.at(-1).turn.number, 40);
});

test('historySlice 裁剪快照后会保持 viewingTurn 在有效范围内', () => {
    let state = undefined;

    for (let turn = 1; turn <= 24; turn += 1) {
        state = historyReducer(state, addSnapshot(buildSnapshot(turn)));
    }
    state = historyReducer(state, setViewingTurn(23));
    state = historyReducer(state, addSnapshot(buildSnapshot(25)));

    assert.equal(state.snapshots.length, 24);
    assert.equal(state.viewingTurn, 23);
});
