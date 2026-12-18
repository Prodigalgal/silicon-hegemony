import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER_ACTION_GROUPS } from '../../src/game/playerActionCatalog.js';
import { actionHandlers } from '../../src/game/actionHandlers/index.js';

test('玩家操作 catalog 覆盖所有已实现 action handler', () => {
    const catalogActions = new Set(PLAYER_ACTION_GROUPS.flatMap((group) => group.actions));
    const handlerActions = Object.keys(actionHandlers);

    assert.deepEqual(
        handlerActions.filter((actionType) => !catalogActions.has(actionType)),
        [],
    );
});
