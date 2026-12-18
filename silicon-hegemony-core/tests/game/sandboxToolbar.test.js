import test from 'node:test';
import assert from 'node:assert/strict';
import uiReducer, { sandboxToolChanged, selectSandboxTool } from '../../src/store/uiSlice.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';
import {
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../../src/game/totalWarSandboxSchema.js';

function createRealtimeState() {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);
    const engine = new RealtimeSimulationEngine();
    return { engine, state: engine.initializeState(state) };
}

function countPlayerDeployed(state, territoryId, entityType) {
    return Object.values(state.totalWarSandbox.entities.byId)
        .filter((entity) => entity.metadata?.source === 'player_deploy'
            && entity.territoryId === territoryId
            && entity.type === entityType)
        .length;
}

test('_deployPlayerEntity 在 count=3 时会在目标地块生成 3 个同类型实体', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';

    const result = engine._deployPlayerEntity(state, 'faction_1', {
        count: 3,
        entityType: VEHICLE_ENTITY_TYPES.TANK,
        territoryId: 'Alpha',
    });

    assert.equal(result.ok, true);
    assert.equal(result.count, 3);
    assert.equal(result.entities.length, 3);
    assert.equal(countPlayerDeployed(state, 'Alpha', VEHICLE_ENTITY_TYPES.TANK), 3);
    assert.equal(state.totalWarSandbox.entities.byTerritoryId.Alpha.length >= 3, true);

    const ids = result.entities.map((entity) => entity.id);
    assert.equal(new Set(ids).size, 3, '生成的实体 id 必须唯一');
    result.entities.forEach((entity) => {
        assert.equal(entity.factionId, 'faction_1');
        assert.equal(entity.territoryId, 'Alpha');
        assert.equal(entity.type, VEHICLE_ENTITY_TYPES.TANK);
    });
});

test('_deployPlayerEntity 会为多个实体分配互不相同的本地点位', () => {
    const { engine, state } = createRealtimeState();

    const result = engine._deployPlayerEntity(state, 'faction_1', {
        count: 4,
        entityType: UNIT_ENTITY_TYPES.INFANTRY,
        territoryId: 'Alpha',
    });

    const positions = result.entities.map((entity) => `${entity.position.localX},${entity.position.localY}`);
    assert.equal(new Set(positions).size, 4);
});

test('_deployPlayerEntity 会把超出的 count 收敛到 5', () => {
    const { engine, state } = createRealtimeState();

    const result = engine._deployPlayerEntity(state, 'faction_1', {
        count: 99,
        entityType: UNIT_ENTITY_TYPES.MILITIA,
        territoryId: 'Alpha',
    });

    assert.equal(result.count, 5);
    assert.equal(countPlayerDeployed(state, 'Alpha', UNIT_ENTITY_TYPES.MILITIA), 5);
});

test('_deployPlayerEntity 的 count 缺省或非法时退化为 1', () => {
    const { engine, state } = createRealtimeState();

    const missingCount = engine._deployPlayerEntity(state, 'faction_1', {
        entityType: UNIT_ENTITY_TYPES.RECON,
        territoryId: 'Alpha',
    });
    assert.equal(missingCount.count, 1);

    const zeroCount = engine._deployPlayerEntity(state, 'faction_1', {
        count: 0,
        entityType: UNIT_ENTITY_TYPES.RECON,
        territoryId: 'Alpha',
    });
    assert.equal(zeroCount.count, 1);

    const invalidCount = engine._deployPlayerEntity(state, 'faction_1', {
        count: 'not-a-number',
        entityType: UNIT_ENTITY_TYPES.RECON,
        territoryId: 'Alpha',
    });
    assert.equal(invalidCount.count, 1);

    assert.equal(countPlayerDeployed(state, 'Alpha', UNIT_ENTITY_TYPES.RECON), 3);
});

test('_deployPlayerEntity 也接受 entityCount 别名并返回首个实体以保持旧调用者兼容', () => {
    const { engine, state } = createRealtimeState();

    const result = engine._deployPlayerEntity(state, 'faction_1', {
        entityCount: 2,
        entityType: VEHICLE_ENTITY_TYPES.DRONE,
        territoryId: 'Alpha',
    });

    assert.equal(result.count, 2);
    assert.equal(result.entity.id, result.entities[0].id);
    assert.equal(countPlayerDeployed(state, 'Alpha', VEHICLE_ENTITY_TYPES.DRONE), 2);
});

test('_deployPlayerEntity 在目标地块不存在或实体类型不支持时仍返回失败', () => {
    const { engine, state } = createRealtimeState();

    const missingTerritory = engine._deployPlayerEntity(state, 'faction_1', {
        count: 3,
        entityType: UNIT_ENTITY_TYPES.INFANTRY,
        territoryId: 'NoSuchTerritory',
    });
    assert.equal(missingTerritory.ok, false);
    assert.deepEqual(missingTerritory.errors, ['deploy target territory does not exist']);

    const unsupportedType = engine._deployPlayerEntity(state, 'faction_1', {
        count: 3,
        entityType: 'unsupported_entity',
        territoryId: 'Alpha',
    });
    assert.equal(unsupportedType.ok, false);
    assert.deepEqual(unsupportedType.errors, ['deploy entity type is unsupported']);
});

test('sandboxToolChanged 会写入与清除沙盒工具状态', () => {
    const armed = uiReducer(undefined, sandboxToolChanged({
        count: 3,
        entityType: UNIT_ENTITY_TYPES.INFANTRY,
    }));

    assert.deepEqual(armed.sandboxTool, {
        count: 3,
        entityType: UNIT_ENTITY_TYPES.INFANTRY,
    });
    assert.deepEqual(selectSandboxTool({ ui: armed }), {
        count: 3,
        entityType: UNIT_ENTITY_TYPES.INFANTRY,
    });

    const cleared = uiReducer(armed, sandboxToolChanged(null));
    assert.equal(cleared.sandboxTool, null);

    const clearedWithoutPayload = uiReducer(armed, sandboxToolChanged(undefined));
    assert.equal(clearedWithoutPayload.sandboxTool, null);
});

test('selectSandboxTool 在 ui 状态缺失或未装备时返回 null', () => {
    assert.equal(selectSandboxTool({}), null);
    assert.equal(selectSandboxTool({ ui: undefined }), null);
    assert.equal(selectSandboxTool({ ui: { sandboxTool: undefined } }), null);
});
