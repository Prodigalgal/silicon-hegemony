import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { createLocalRuleCommandDecision, selectLocalRuleCommandIntent } from '../../src/game/localCommandPlanner.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    COMMAND_INTENT_TYPES,
    MISSION_STATUSES,
    createMission,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { createFallbackDecision } from '../../src/services/aiFallbackDecision.js';
import * as plannerModule from '../../src/game/localCommandPlanner.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createPlannerState(factionsConfig = [
    { name: 'Faction One', isHuman: true },
    { name: 'Faction Two', isHuman: false },
]) {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState(factionsConfig));
    return { engine, state };
}

test('selectLocalRuleCommandIntent 有相邻目标和空闲战斗实体时优先输出 ASSAULT', () => {
    const { state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_alpha',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
    ]);

    const intent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });

    assert.equal(intent.type, COMMAND_INTENT_TYPES.ASSAULT);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Bravo');
    assert.equal(intent.createdBy, 'local_rules');
    assert.equal(intent.entityPolicy.count, 1);
});

test('selectLocalRuleCommandIntent 会优先为缺弹防空城市创建 SUPPLY intent', () => {
    const { state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    const alphaSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const bravoSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    alphaSettlement.factionId = 'faction_1';
    bravoSettlement.factionId = 'faction_1';
    alphaSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 18;
    bravoSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 0;
    bravoSettlement.resourceShortages = {
        [RESOURCE_TYPES.MISSILE_AMMUNITION]: { severity: 0.7, amount: 6 },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'tank_alpha',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'air_defense_bravo',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            metadata: { interceptorAmmo: 0 },
        }),
    ]);

    const intent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });

    assert.equal(intent.type, COMMAND_INTENT_TYPES.SUPPLY);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Bravo');
    assert.equal(intent.resourceType, RESOURCE_TYPES.MISSILE_AMMUNITION);
    assert.equal(intent.amount, 8);
    assert.deepEqual(intent.entityPolicy, { count: 1, assignment: 'auto' });
    assert.match(intent.reason, /运输 8 导弹/);
});

test('selectLocalRuleCommandIntent 会为燃料短缺城市创建 SUPPLY fuel intent', () => {
    const { state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    const alphaSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const bravoSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    alphaSettlement.factionId = 'faction_1';
    bravoSettlement.factionId = 'faction_1';
    alphaSettlement.storage[RESOURCE_TYPES.FUEL] = 22;
    bravoSettlement.storage[RESOURCE_TYPES.FUEL] = 0;
    bravoSettlement.resourceShortages = {
        [RESOURCE_TYPES.FUEL]: { severity: 0.75, amount: 7 },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'tank_bravo',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Bravo',
        }),
    ]);

    const intent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });

    assert.equal(intent.type, COMMAND_INTENT_TYPES.SUPPLY);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Bravo');
    assert.equal(intent.resourceType, RESOURCE_TYPES.FUEL);
    assert.equal(intent.amount, 8);
    assert.match(intent.reason, /运输 8 燃料/);
});

test('补给按优先级选可执行的需求，并考虑库存、运输车辆与借道权限', () => {
    const { engine, state } = createPlannerState();
    const factionId = 'faction_2';
    const sandbox = state.totalWarSandbox;
    const settlement = (id) => sandbox.settlements.byId[sandbox.settlements.byTerritoryId[id]];
    for (const id of ['Alpha', 'Bravo', 'Charlie']) {
        state.territories[id].owner = factionId;
        settlement(id).factionId = factionId;
        settlement(id).storage = { [RESOURCE_TYPES.MISSILE_AMMUNITION]: 0, fuel: 0, power: 0 };
        settlement(id).resourceShortages = {};
    }
    settlement('Alpha').storage.fuel = 15;
    settlement('Bravo').resourceShortages = { [RESOURCE_TYPES.MISSILE_AMMUNITION]: { severity: 1 }, fuel: { severity: 0.75 } };
    sandbox.entities = indexWorldEntities([createWorldEntity({
        id: 'truck', type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK, factionId, territoryId: 'Alpha',
    })]);

    const plan = () => createLocalRuleCommandDecision(factionId, state);
    const supply = () => plan().commandIntents.find((intent) => intent.type === COMMAND_INTENT_TYPES.SUPPLY);
    const decision = plan();
    const submitted = engine.submitAiDecision(state, factionId, decision);
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)
        .find((item) => item.type === MISSION_TYPES.SUPPLY_CONVOY);
    assert.equal(mission?.metadata.cargoManifest.resourceType, RESOURCE_TYPES.FUEL);
    assert.equal(mission.targetTerritoryId, 'Bravo');

    settlement('Alpha').storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    assert.equal(supply()?.resourceType, RESOURCE_TYPES.MISSILE_AMMUNITION);

    delete settlement('Bravo').resourceShortages[RESOURCE_TYPES.MISSILE_AMMUNITION];
    settlement('Charlie').resourceShortages = { [RESOURCE_TYPES.MISSILE_AMMUNITION]: { severity: 1 } };
    state.territories.Delta.owner = 'faction_1';
    installMockTerritoryCatalog({ adjacencyById: { Alpha: ['Bravo', 'Delta'], Bravo: ['Alpha'], Charlie: ['Delta'], Delta: ['Alpha', 'Charlie'] } });
    assert.equal(supply()?.resourceType, RESOURCE_TYPES.FUEL);

    state.factions.faction_1.allianceId = 'supply_alliance';
    state.factions[factionId].allianceId = 'supply_alliance';
    const alliedDecision = plan();
    assert.equal(alliedDecision.commandIntents[0].resourceType, RESOURCE_TYPES.MISSILE_AMMUNITION);
    const alliedSubmitted = engine.submitAiDecision(state, factionId, alliedDecision);
    const alliedMission = Object.values(alliedSubmitted.totalWarSandbox.missions.byId)
        .find((item) => item.type === MISSION_TYPES.SUPPLY_CONVOY);
    assert.deepEqual(alliedMission?.metadata.routeTerritoryIds, ['Alpha', 'Delta', 'Charlie']);

    sandbox.entities = indexWorldEntities([]);
    assert.equal(supply(), undefined);
});

test('selectLocalRuleCommandIntent 会为电力短缺城市创建 SUPPLY power intent', () => {
    const { state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    const alphaSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const bravoSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    alphaSettlement.factionId = 'faction_1';
    bravoSettlement.factionId = 'faction_1';
    alphaSettlement.storage[RESOURCE_TYPES.POWER] = 30;
    bravoSettlement.storage[RESOURCE_TYPES.POWER] = 0;
    bravoSettlement.resourceShortages = {
        [RESOURCE_TYPES.POWER]: { severity: 0.9, amount: 9 },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'air_defense_bravo',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_1',
            territoryId: 'Bravo',
        }),
    ]);

    const intent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });

    assert.equal(intent.type, COMMAND_INTENT_TYPES.SUPPLY);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Bravo');
    assert.equal(intent.resourceType, RESOURCE_TYPES.POWER);
    assert.equal(intent.amount, 8);
    assert.match(intent.reason, /运输 8 电力/);
});

test('selectLocalRuleCommandIntent 有 active SUPPLY_CONVOY 时不会重复创建同目标补给', () => {
    const { state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    const alphaSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const bravoSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    alphaSettlement.factionId = 'faction_1';
    bravoSettlement.factionId = 'faction_1';
    alphaSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 18;
    bravoSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 0;
    bravoSettlement.resourceShortages = {
        [RESOURCE_TYPES.MISSILE_AMMUNITION]: { severity: 0.8, amount: 8 },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
    ]);
    state.totalWarSandbox.missions.byId.supply_active = createMission({
        id: 'supply_active',
        type: MISSION_TYPES.SUPPLY_CONVOY,
        factionId: 'faction_1',
        status: MISSION_STATUSES.RUNNING,
        sourceTerritoryIds: ['Alpha'],
        targetTerritoryId: 'Bravo',
        assignedEntityIds: ['supply_truck_alpha'],
        metadata: { cargoManifest: { resourceType: RESOURCE_TYPES.MISSILE_AMMUNITION, requestedAmount: 8 } },
    });

    const intent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });

    assert.equal(intent.type, COMMAND_INTENT_TYPES.BUILD);
    assert.equal(intent.territoryId, 'Alpha');
});

test('selectLocalRuleCommandIntent 同目标刚完成 cargoReport 时会等一个 economy tick 再重试', () => {
    const { state } = createPlannerState();
    state.simulationTimeMs = 9000;
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    const alphaSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const bravoSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    alphaSettlement.factionId = 'faction_1';
    bravoSettlement.factionId = 'faction_1';
    alphaSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 18;
    bravoSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 0;
    bravoSettlement.resourceShortages = {
        [RESOURCE_TYPES.MISSILE_AMMUNITION]: { severity: 0.8, amount: 8 },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
    ]);
    state.totalWarSandbox.missions.byId.supply_completed = createMission({
        id: 'supply_completed',
        type: MISSION_TYPES.SUPPLY_CONVOY,
        factionId: 'faction_1',
        status: MISSION_STATUSES.COMPLETED,
        sourceTerritoryIds: ['Alpha'],
        targetTerritoryId: 'Bravo',
        assignedEntityIds: ['supply_truck_alpha'],
        metadata: {
            cargoManifest: { resourceType: RESOURCE_TYPES.MISSILE_AMMUNITION, requestedAmount: 8 },
            cargoReport: {
                ok: true,
                appliedAtMs: 5000,
                resourceType: RESOURCE_TYPES.MISSILE_AMMUNITION,
                transferredAmount: 8,
                sourceSettlementId: alphaSettlement.id,
                sourceTerritoryId: 'Alpha',
                targetSettlementId: bravoSettlement.id,
                targetTerritoryId: 'Bravo',
            },
        },
    });

    const duringCooldown = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });

    assert.equal(duringCooldown.type, COMMAND_INTENT_TYPES.BUILD);
    assert.equal(duringCooldown.territoryId, 'Alpha');

    state.simulationTimeMs = 16001;
    const afterCooldown = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });

    assert.equal(afterCooldown.type, COMMAND_INTENT_TYPES.SUPPLY);
    assert.equal(afterCooldown.targetTerritory, 'Bravo');
});

test('selectLocalRuleCommandIntent 没有进攻机会但有建设能力时输出 BUILD', () => {
    const { state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.territories.Alpha.civilian_factories = 0;
    state.factions.faction_1.money = 1000;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
    ]);

    const intent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });

    assert.equal(intent.type, COMMAND_INTENT_TYPES.BUILD);
    assert.equal(intent.territoryId, 'Alpha');
    assert.equal(intent.buildingType, 'civilian_factory');
    assert.equal(intent.createdBy, 'local_rules');
});

test('createLocalRuleCommandDecision 输出 submitAiDecision 可消费的 commandIntents', () => {
    const { state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
    ]);

    const decision = createLocalRuleCommandDecision('faction_1', state, {
        reasoningSummary: '本地规则测试。',
    });

    assert.equal(decision.proposals.length, 0);
    assert.equal(decision.commandIntents.length, 1);
    assert.equal(decision.commandIntents[0].type, COMMAND_INTENT_TYPES.ASSAULT);
    assert.equal(decision.memoryPatch.shortTermObjective.length > 0, true);
});

test('createFallbackDecision 缺 LLM 时通过本地规则 command intent 创建实体 Mission', () => {
    const { engine, state } = createPlannerState();
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Alpha.owner = 'faction_1';
    state.factions.faction_2.actionPoints = 3;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'armored_car_bravo',
            type: VEHICLE_ENTITY_TYPES.ARMORED_CAR,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
    ]);

    const decision = createFallbackDecision('faction_2', state, '缺少模型配置，走本地规则。', 'zh');
    const submitted = engine.submitAiDecision(state, 'faction_2', decision);
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];
    const decisionRecord = submitted.aiDecisionRecords[submitted.aiStates.faction_2.lastDecisionRecordId];

    assert.equal(decision.commandIntents[0].createdBy, 'local_rules');
    assert.equal(mission.type, MISSION_TYPES.ASSAULT_TERRITORY);
    assert.equal(mission.createdBy, 'ai');
    assert.equal(decisionRecord.commandIntents[0].status, 'accepted');
    assert.equal(submitted.factions.faction_2.actionPoints, 2);
});

test('createFallbackDecision 缺 LLM 时可通过本地规则创建补给车队 Mission', () => {
    const { engine, state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_2';
    state.territories.Bravo.owner = 'faction_2';
    const alphaSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const bravoSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    alphaSettlement.factionId = 'faction_2';
    bravoSettlement.factionId = 'faction_2';
    alphaSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    bravoSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 0;
    bravoSettlement.resourceShortages = {
        [RESOURCE_TYPES.MISSILE_AMMUNITION]: { severity: 0.6, amount: 5 },
    };
    state.factions.faction_2.actionPoints = 3;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_2',
            territoryId: 'Alpha',
        }),
    ]);

    const decision = createFallbackDecision('faction_2', state, 'LLM 关闭，走本地规则。', 'zh');
    const submitted = engine.submitAiDecision(state, 'faction_2', decision);
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];

    assert.equal(decision.commandIntents[0].type, COMMAND_INTENT_TYPES.SUPPLY);
    assert.equal(mission.type, MISSION_TYPES.SUPPLY_CONVOY);
    assert.equal(mission.metadata.cargoManifest.resourceType, RESOURCE_TYPES.MISSILE_AMMUNITION);
    assert.equal(mission.metadata.cargoManifest.requestedAmount, 8);
    assert.equal(submitted.factions.faction_2.actionPoints, 2);
});

test('createFallbackDecision 缺 LLM 时可通过本地规则创建燃料补给车队 Mission', () => {
    const { engine, state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_2';
    state.territories.Bravo.owner = 'faction_2';
    const alphaSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const bravoSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    alphaSettlement.factionId = 'faction_2';
    bravoSettlement.factionId = 'faction_2';
    alphaSettlement.storage[RESOURCE_TYPES.FUEL] = 15;
    bravoSettlement.storage[RESOURCE_TYPES.FUEL] = 0;
    bravoSettlement.resourceShortages = {
        [RESOURCE_TYPES.FUEL]: { severity: 0.65, amount: 5 },
    };
    state.factions.faction_2.actionPoints = 3;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_2',
            territoryId: 'Alpha',
        }),
    ]);

    const decision = createFallbackDecision('faction_2', state, 'LLM 关闭，走本地规则。', 'zh');
    const submitted = engine.submitAiDecision(state, 'faction_2', decision);
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];

    assert.equal(decision.commandIntents[0].type, COMMAND_INTENT_TYPES.SUPPLY);
    assert.equal(decision.commandIntents[0].resourceType, RESOURCE_TYPES.FUEL);
    assert.equal(mission.type, MISSION_TYPES.SUPPLY_CONVOY);
    assert.equal(mission.metadata.cargoManifest.resourceType, RESOURCE_TYPES.FUEL);
    assert.equal(mission.metadata.cargoManifest.requestedAmount, 8);
    assert.equal(submitted.factions.faction_2.actionPoints, 2);
});

test('createFallbackDecision 缺 LLM 时可通过本地规则创建电力补给车队 Mission', () => {
    const { engine, state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_2';
    state.territories.Bravo.owner = 'faction_2';
    const alphaSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const bravoSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    alphaSettlement.factionId = 'faction_2';
    bravoSettlement.factionId = 'faction_2';
    alphaSettlement.storage[RESOURCE_TYPES.POWER] = 20;
    bravoSettlement.storage[RESOURCE_TYPES.POWER] = 0;
    bravoSettlement.resourceShortages = {
        [RESOURCE_TYPES.POWER]: { severity: 0.7, amount: 6 },
    };
    state.factions.faction_2.actionPoints = 3;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_2',
            territoryId: 'Alpha',
        }),
    ]);

    const decision = createFallbackDecision('faction_2', state, 'LLM 关闭，走本地规则。', 'zh');
    const submitted = engine.submitAiDecision(state, 'faction_2', decision);
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];

    assert.equal(decision.commandIntents[0].type, COMMAND_INTENT_TYPES.SUPPLY);
    assert.equal(decision.commandIntents[0].resourceType, RESOURCE_TYPES.POWER);
    assert.equal(mission.type, MISSION_TYPES.SUPPLY_CONVOY);
    assert.equal(mission.metadata.cargoManifest.resourceType, RESOURCE_TYPES.POWER);
    assert.equal(mission.metadata.cargoManifest.requestedAmount, 8);
    assert.equal(submitted.factions.faction_2.actionPoints, 2);
});

test('本地规则会输出可研究的科技选择', () => {
    const { state } = createPlannerState();

    const decision = createLocalRuleCommandDecision('faction_2', state, { responseLanguage: 'zh' });
    assert.ok(decision.researchSelection, '本地规则应给出科技选择');
    assert.equal(typeof decision.researchSelection, 'string');

    // 选中的科技必须确实可研究（未完成）。
    const technology = state.factions.faction_2.technology ?? {};
    assert.equal(
        (technology.completed ?? []).includes(decision.researchSelection),
        false,
        '不应选择已完成的科技',
    );
});

test('已在研究中的势力不会拿到新的科技选择', () => {
    const { state } = createPlannerState();
    // 模拟"上一轮已开始研究"：确保 selectNextTechnologyForFaction 仍返回可选项，
    // 而决策层不会覆盖——覆盖保护由引擎的 _applyAiResearchSelection 负责。
    const { selectNextTechnologyForFaction } = plannerModule;

    state.factions.faction_2.technology = {
        completed: [],
        researching: { technologyId: 'modular_city_services', progress: 10, cost: 85 },
        progressByTechnologyId: { modular_city_services: 10 },
        unlocked: [],
        modifiers: {},
    };

    const next = selectNextTechnologyForFaction(state.factions.faction_2);
    assert.notEqual(next, 'modular_city_services', '不应重复选择正在研究的科技');
});

test('交战且敌方边境仅剩建筑无守军时，本地规则果断长驱直入发起 ASSAULT 而非盖民厂', () => {
    const { state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.territories.Alpha.civilian_factories = 0;
    state.territories.Bravo.civilian_factories = 0;
    state.factions.faction_1.money = 1200;
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { targetTerritoryId: 'Charlie' });
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_bravo',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'charlie_air_defense',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
        }),
    ]);

    const intent = selectLocalRuleCommandIntent('faction_1', state, {
        responseLanguage: 'zh',
        aiConfig: { commanderName: 'Economic Industrialist' },
    });

    assert.equal(intent.type, COMMAND_INTENT_TYPES.ASSAULT);
    assert.deepEqual(intent.sourceTerritories, ['Bravo']);
    assert.equal(intent.targetTerritory, 'Charlie');
});

test('交战期间一线无空闲部队而后方留有主力时，本地规则自动签发 MOVE 向一线前调增援', () => {
    const { state } = createPlannerState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.factions.faction_1.money = 0;
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { targetTerritoryId: 'Charlie' });
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_alpha_rear',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
    ]);

    const intent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });

    assert.equal(intent.type, COMMAND_INTENT_TYPES.MOVE);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Bravo');
});
