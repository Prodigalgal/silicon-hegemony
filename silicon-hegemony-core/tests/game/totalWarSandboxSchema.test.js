import test from 'node:test';
import assert from 'node:assert/strict';
import {
    BUILDING_ENTITY_TYPES,
    CIVILIAN_AGENT_ROLES,
    CIVILIAN_AGENT_STATES,
    CIVILIAN_JOB_STATUSES,
    CIVILIAN_JOB_TYPES,
    COMMAND_INTENT_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    TOTAL_WAR_SANDBOX_SCHEMA_VERSION,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createCivilianAgent,
    createCivilianJob,
    createEmptyTotalWarSandboxState,
    createMission,
    createOccupationState,
    createSettlement,
    createWorldEntity,
    indexCivilianAgents,
    indexCivilianJobs,
    indexSettlements,
    indexMissions,
    indexWorldEntities,
    isTotalWarSandboxStateReady,
    normalizeTotalWarSandboxState,
    summarizeSettlementForTerritory,
    summarizeTerritoryEntities,
    validateCommandIntentShape,
} from '../../src/game/totalWarSandboxSchema.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { PRODUCTION_FOCUS_PRESETS } from '../../src/game/productionFocusSystem.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

test('createEmptyTotalWarSandboxState 创建可序列化的全面战争沙盒状态根', () => {
    const sandbox = createEmptyTotalWarSandboxState();

    assert.equal(sandbox.schemaVersion, TOTAL_WAR_SANDBOX_SCHEMA_VERSION);
    assert.deepEqual(sandbox.entities, {
        byId: {},
        byTerritoryId: {},
        byFactionId: {},
    });
    assert.deepEqual(sandbox.missions, {
        byId: {},
        byFactionId: {},
        byTerritoryId: {},
    });
    assert.deepEqual(sandbox.combatEvents.recent, []);
    assert.deepEqual(sandbox.missionEvents.recent, []);
    assert.deepEqual(sandbox.occupation.byTerritoryId, {});
    assert.deepEqual(sandbox.commandIntents.recent, []);
    assert.deepEqual(sandbox.settlements, {
        byId: {},
        byTerritoryId: {},
        byFactionId: {},
    });
    assert.deepEqual(sandbox.agents, {
        byId: {},
        bySettlementId: {},
        byFactionId: {},
    });
    assert.deepEqual(sandbox.civilianJobs, {
        byId: {},
        bySettlementId: {},
        byFactionId: {},
    });
    assert.deepEqual(sandbox.civilianEvents.recent, []);
    assert.deepEqual(sandbox.economy, {
        bySettlementId: {},
        byFactionId: {},
        recent: [],
        lastTickAtMs: null,
    });
    assert.equal(sandbox.render.descriptorVersion, 1);
});

test('isTotalWarSandboxStateReady 会识别已索引沙盘并拒绝缺失索引的状态', () => {
    const sandbox = createEmptyTotalWarSandboxState();

    assert.equal(isTotalWarSandboxStateReady(sandbox), true);
    assert.equal(isTotalWarSandboxStateReady({ ...sandbox, schemaVersion: 0 }), false);
    assert.equal(isTotalWarSandboxStateReady({
        ...sandbox,
        entities: {
            byId: {},
        },
    }), false);
    assert.equal(isTotalWarSandboxStateReady({
        ...sandbox,
        missionEvents: {
            recent: {},
        },
    }), false);
});

test('createInitialGameState 会挂载带开局实体和城市 Agent 的 totalWarSandbox 状态根', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Human', isHuman: true },
        { name: 'AI', isHuman: false },
    ]);

    assert.equal(state.totalWarSandbox.schemaVersion, TOTAL_WAR_SANDBOX_SCHEMA_VERSION);
    assert.ok(Object.keys(state.totalWarSandbox.entities.byId).length > 0);
    assert.ok(state.totalWarSandbox.entities.byTerritoryId.Alpha.length > 0);
    assert.equal(state.totalWarSandbox.occupation.byTerritoryId.Alpha.controllerFactionId, state.territories.Alpha.owner);
    assert.deepEqual(state.totalWarSandbox.missions.byId, {});

    const alphaSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    assert.ok(alphaSettlementId);
    assert.equal(state.totalWarSandbox.settlements.byId[alphaSettlementId].territoryId, 'Alpha');
    assert.equal(state.totalWarSandbox.settlements.byId[alphaSettlementId].factionId, state.territories.Alpha.owner);
    assert.ok(state.totalWarSandbox.agents.bySettlementId[alphaSettlementId].length > 0);
    assert.ok(state.totalWarSandbox.settlements.byId[alphaSettlementId].storage[RESOURCE_TYPES.POWER] > 0);
    assert.ok(state.totalWarSandbox.settlements.byId[alphaSettlementId].storage[RESOURCE_TYPES.BULLET_AMMUNITION] > 0);

    const summary = summarizeSettlementForTerritory(state.totalWarSandbox, 'Alpha');
    assert.equal(summary.id, alphaSettlementId);
    assert.equal(summary.population, state.territories.Alpha.population);
    assert.equal(summary.agentCount, state.totalWarSandbox.agents.bySettlementId[alphaSettlementId].length);
    assert.ok(summary.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] > 0);
});

test('createWorldEntity 规范化实体默认值并校验 type/category 契约', () => {
    const infantry = createWorldEntity({
        id: 'entity_1',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        position: {
            localX: 1.4,
            localY: -0.2,
            longitude: 118.5,
            latitude: 24.5,
        },
    });

    assert.equal(infantry.category, ENTITY_CATEGORIES.UNIT);
    assert.equal(infantry.state, ENTITY_STATES.IDLE);
    assert.equal(infantry.hp, 100);
    assert.equal(infantry.maxHp, 100);
    assert.deepEqual(infantry.position, {
        longitude: 118.5,
        latitude: 24.5,
        localX: 1,
        localY: 0,
        altitude: 0,
    });

    const destroyedTank = createWorldEntity({
        id: 'entity_2',
        type: VEHICLE_ENTITY_TYPES.TANK,
        hp: 0,
        state: ENTITY_STATES.DEAD,
    });
    assert.equal(destroyedTank.hp, 0);
    assert.equal(destroyedTank.maxHp, 420);

    const missileSilo = createWorldEntity({
        id: 'entity_4',
        type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
        factionId: 'faction_1',
        territoryId: 'Alpha',
    });
    assert.equal(missileSilo.category, ENTITY_CATEGORIES.BUILDING);
    assert.equal(missileSilo.maxHp, 1100);

    const mobileLauncher = createWorldEntity({
        id: 'entity_5',
        type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
    });
    assert.equal(mobileLauncher.category, ENTITY_CATEGORIES.VEHICLE);
    assert.equal(mobileLauncher.maxHp, 280);

    assert.throws(() => createWorldEntity({
        id: 'entity_3',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        category: ENTITY_CATEGORIES.VEHICLE,
    }), /category mismatch/);
});

test('indexWorldEntities 按 entity、territory、faction 建立稳定索引', () => {
    const entities = [
        createWorldEntity({
            id: 'unit_1',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'vehicle_1',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'building_1',
            type: BUILDING_ENTITY_TYPES.BARRACKS,
            factionId: 'faction_2',
            territoryId: 'Alpha',
        }),
    ];

    const indexes = indexWorldEntities(entities);

    assert.equal(indexes.byId.unit_1.type, UNIT_ENTITY_TYPES.MILITIA);
    assert.deepEqual(indexes.byTerritoryId.Alpha, ['unit_1', 'building_1']);
    assert.deepEqual(indexes.byTerritoryId.Bravo, ['vehicle_1']);
    assert.deepEqual(indexes.byFactionId.faction_1, ['unit_1', 'vehicle_1']);
    assert.deepEqual(indexes.byFactionId.faction_2, ['building_1']);
});

test('indexWorldEntities 保留死亡实体 byId 但从地块和势力索引移除', () => {
    const indexes = indexWorldEntities([
        createWorldEntity({
            id: 'dead_unit',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            state: ENTITY_STATES.DEAD,
            hp: 0,
        }),
    ]);

    assert.ok(indexes.byId.dead_unit);
    assert.equal(indexes.byTerritoryId.Alpha, undefined);
    assert.equal(indexes.byFactionId.faction_1, undefined);
});

test('Mission 索引与地块实体统计可替代旧 army 面板入口', () => {
    const entities = [
        createWorldEntity({
            id: 'infantry_1',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'tank_1',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'barracks_1',
            type: BUILDING_ENTITY_TYPES.BARRACKS,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'dead_militia_1',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            state: ENTITY_STATES.DEAD,
            hp: 0,
        }),
    ];
    const missions = [
        createMission({
            id: 'mission_1',
            type: MISSION_TYPES.ASSAULT_TERRITORY,
            factionId: 'faction_1',
            sourceTerritoryIds: ['Alpha'],
            targetTerritoryId: 'Bravo',
            assignedEntityIds: ['infantry_1', 'tank_1'],
            status: MISSION_STATUSES.RUNNING,
        }),
        createMission({
            id: 'mission_2',
            type: MISSION_TYPES.CONSTRUCT_BUILDING,
            factionId: 'faction_1',
            sourceTerritoryIds: ['Alpha'],
            targetTerritoryId: 'Alpha',
            status: MISSION_STATUSES.COMPLETED,
        }),
    ];
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.entities = indexWorldEntities(entities);
    sandbox.missions = indexMissions(missions);

    const summary = summarizeTerritoryEntities(sandbox, 'Alpha');

    assert.deepEqual(sandbox.missions.byTerritoryId.Alpha, ['mission_1', 'mission_2']);
    assert.equal(summary.total, 3);
    assert.equal(summary.units, 1);
    assert.equal(summary.vehicles, 1);
    assert.equal(summary.buildings, 1);
    assert.equal(summary.activeMissions, 1);
    assert.deepEqual(summary.byType, {
        infantry: 1,
        tank: 1,
        barracks: 1,
    });
});

test('Settlement、CivilianAgent 与 CivilianJob 会规范化并建立索引', () => {
    const settlement = createSettlement({
        id: 'settlement_alpha',
        factionId: 'faction_1',
        territoryId: 'Alpha',
        name: ' Alpha City ',
        population: 900000,
        housingCapacity: 700000,
        storage: {
            food: 32,
            materials: 18,
        },
        industry: {
            civilian: 2,
            logistics: 1,
        },
        productionLineFocus: {
            preset: PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY,
            weightsByLineType: {
                ammunition_workshop: 1.8,
                unknown_line: 9,
            },
            updatedAtMs: 1234,
            updatedByFactionId: 'faction_1',
        },
        safety: 120,
        expansionPressure: -5,
        jobCapacity: 3,
    });
    const agent = createCivilianAgent({
        id: 'agent_alpha_1',
        factionId: 'faction_1',
        territoryId: 'Alpha',
        settlementId: settlement.id,
        role: CIVILIAN_AGENT_ROLES.ENGINEER,
        state: CIVILIAN_AGENT_STATES.WORKING,
        jobId: 'job_1',
        needs: {
            rest: 120,
            safety: -4,
        },
        productivity: 4,
    });
    const job = createCivilianJob({
        id: 'job_1',
        type: CIVILIAN_JOB_TYPES.BUILD_HOUSING,
        status: CIVILIAN_JOB_STATUSES.RUNNING,
        factionId: 'faction_1',
        settlementId: settlement.id,
        territoryId: 'Alpha',
        assignedAgentIds: ['agent_alpha_1', 'agent_alpha_1'],
        durationMs: -1,
    });
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.settlements = indexSettlements([settlement]);
    sandbox.agents = indexCivilianAgents([agent]);
    sandbox.civilianJobs = indexCivilianJobs([job]);

    assert.equal(settlement.name, 'Alpha City');
    assert.equal(settlement.housingCapacity, 900000);
    assert.equal(settlement.safety, 100);
    assert.equal(settlement.expansionPressure, 0);
    assert.equal(settlement.productionLineFocus.preset, PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY);
    assert.equal(settlement.productionLineFocus.weightsByLineType.ammunition_workshop, 1.8);
    assert.equal(settlement.productionLineFocus.weightsByLineType.unknown_line, undefined);
    assert.equal(settlement.productionLineFocus.updatedAtMs, 1234);
    assert.deepEqual(settlement.storage, {
        [RESOURCE_TYPES.FOOD]: 32,
        [RESOURCE_TYPES.POWER]: 0,
        [RESOURCE_TYPES.GRAIN]: 0,
        [RESOURCE_TYPES.FUEL]: 0,
        [RESOURCE_TYPES.METAL]: 0,
        [RESOURCE_TYPES.WOOD]: 0,
        [RESOURCE_TYPES.LOGS]: 0,
        [RESOURCE_TYPES.ORE]: 0,
        [RESOURCE_TYPES.STONE]: 0,
        [RESOURCE_TYPES.CRUDE_OIL]: 0,
        [RESOURCE_TYPES.COAL]: 0,
        [RESOURCE_TYPES.MASONRY]: 0,
        [RESOURCE_TYPES.MACHINE_PARTS]: 0,
        [RESOURCE_TYPES.INFANTRY_EQUIPMENT]: 0,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 18,
        ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(resource => [resource, 0])),
        [RESOURCE_TYPES.MEDICINE]: 0,
        [RESOURCE_TYPES.CHIPS]: 0,
        [RESOURCE_TYPES.COMPUTE]: 0,
    });
    assert.equal(agent.needs.rest, 100);
    assert.equal(agent.needs.safety, 0);
    assert.equal(agent.productivity, 3);
    assert.equal(job.durationMs, 12000);
    assert.deepEqual(job.assignedAgentIds, ['agent_alpha_1']);
    assert.equal(sandbox.settlements.byTerritoryId.Alpha, 'settlement_alpha');
    assert.deepEqual(sandbox.agents.bySettlementId.settlement_alpha, ['agent_alpha_1']);
    assert.deepEqual(sandbox.civilianJobs.bySettlementId.settlement_alpha, ['job_1']);

    const summary = summarizeSettlementForTerritory(sandbox, 'Alpha');
    assert.equal(summary.population, 900000);
    assert.equal(summary.activeJobCount, 1);
    assert.equal(summary.runningJobCount, 1);
    assert.equal(summary.latestJobType, CIVILIAN_JOB_TYPES.BUILD_HOUSING);
});

test('validateCommandIntentShape 校验 AI 战略意图的最小可执行形状', () => {
    const validAssault = validateCommandIntentShape({
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
    });
    const invalidAssault = validateCommandIntentShape({
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: [],
    });
    const invalidBuild = validateCommandIntentShape({
        type: COMMAND_INTENT_TYPES.BUILD,
        factionId: 'faction_1',
        territoryId: 'Alpha',
    });
    const validStrike = validateCommandIntentShape({
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
    });

    assert.equal(validAssault.ok, true);
    assert.deepEqual(validAssault.errors, []);
    assert.equal(validStrike.ok, true);
    assert.equal(invalidAssault.ok, false);
    assert.ok(invalidAssault.errors.includes('intent.targetTerritory is required'));
    assert.ok(invalidAssault.errors.includes('intent.sourceTerritories must contain at least one territory id'));
    assert.equal(invalidBuild.ok, false);
    assert.ok(invalidBuild.errors.includes('intent.buildingType is required'));
});

test('createOccupationState 规范化占领进度', () => {
    const occupation = createOccupationState({
        territoryId: 'Alpha',
        controllerFactionId: 'faction_1',
        contested: true,
        progressByFactionId: {
            faction_1: 1.2,
            faction_2: -0.5,
        },
        updatedAtMs: 500,
    });

    assert.equal(occupation.territoryId, 'Alpha');
    assert.equal(occupation.controllerFactionId, 'faction_1');
    assert.equal(occupation.contested, true);
    assert.deepEqual(occupation.progressByFactionId, {
        faction_1: 1,
        faction_2: 0,
    });
    assert.equal(occupation.updatedAtMs, 500);
});

test('normalizeTotalWarSandboxState 会为旧存档补齐索引并丢弃损坏记录', () => {
    const normalized = normalizeTotalWarSandboxState({
        schemaVersion: 0,
        entities: {
            byId: {
                unit_1: {
                    id: 'unit_1',
                    type: UNIT_ENTITY_TYPES.INFANTRY,
                    factionId: 'faction_1',
                    territoryId: 'Alpha',
                },
                broken: {
                    id: 'broken',
                    type: 'unknown_unit',
                    factionId: 'faction_1',
                    territoryId: 'Alpha',
                },
            },
            byTerritoryId: {
                Alpha: ['stale_id'],
            },
        },
        missions: {
            byId: {
                mission_1: {
                    id: 'mission_1',
                    type: MISSION_TYPES.MOVE_TO_TERRITORY,
                    factionId: 'faction_1',
                    sourceTerritoryIds: ['Alpha', 'Alpha'],
                    targetTerritoryId: 'Bravo',
                },
                broken_mission: {
                    id: 'broken_mission',
                    type: 'UNKNOWN',
                    factionId: 'faction_1',
                },
            },
        },
        settlements: {
            byId: {
                settlement_alpha: {
                    id: 'settlement_alpha',
                    factionId: 'faction_1',
                    territoryId: 'Alpha',
                    population: 900000,
                    housingCapacity: 1000000,
                },
                broken_settlement: {
                    id: 'broken_settlement',
                    population: 1,
                },
            },
        },
        agents: {
            byId: {
                agent_alpha_1: {
                    id: 'agent_alpha_1',
                    factionId: 'faction_1',
                    territoryId: 'Alpha',
                    settlementId: 'settlement_alpha',
                    role: CIVILIAN_AGENT_ROLES.WORKER,
                },
                broken_agent: {
                    id: 'broken_agent',
                    settlementId: 'settlement_alpha',
                    role: 'unknown',
                },
            },
        },
        civilianJobs: {
            byId: {
                job_alpha_1: {
                    id: 'job_alpha_1',
                    type: CIVILIAN_JOB_TYPES.GATHER_FOOD,
                    status: CIVILIAN_JOB_STATUSES.QUEUED,
                    factionId: 'faction_1',
                    settlementId: 'settlement_alpha',
                    territoryId: 'Alpha',
                },
                broken_job: {
                    id: 'broken_job',
                    type: 'BAD',
                    settlementId: 'settlement_alpha',
                    territoryId: 'Alpha',
                },
            },
        },
        civilianEvents: {
            recent: [{ id: 'civilian_event_1' }, 'bad'],
        },
        combatEvents: {
            recent: [{ id: 'event_1' }, null, 'bad'],
        },
        occupation: {
            byTerritoryId: {
                Alpha: {
                    controllerFactionId: 'faction_1',
                    progressByFactionId: {
                        faction_1: 1.4,
                    },
                },
                Broken: null,
            },
        },
        commandIntents: {
            recent: [{ type: COMMAND_INTENT_TYPES.MOVE }, 7],
        },
        render: {
            descriptorVersion: -1,
            lastBuiltAtMs: 2000,
        },
    });

    assert.equal(normalized.schemaVersion, TOTAL_WAR_SANDBOX_SCHEMA_VERSION);
    assert.deepEqual(Object.keys(normalized.entities.byId), ['unit_1']);
    assert.deepEqual(normalized.entities.byTerritoryId.Alpha, ['unit_1']);
    assert.deepEqual(normalized.entities.byFactionId.faction_1, ['unit_1']);
    assert.deepEqual(Object.keys(normalized.missions.byId), ['mission_1']);
    assert.deepEqual(normalized.missions.byTerritoryId.Alpha, ['mission_1']);
    assert.deepEqual(normalized.missions.byTerritoryId.Bravo, ['mission_1']);
    assert.deepEqual(Object.keys(normalized.settlements.byId), ['settlement_alpha']);
    assert.equal(normalized.settlements.byTerritoryId.Alpha, 'settlement_alpha');
    assert.deepEqual(Object.keys(normalized.agents.byId), ['agent_alpha_1']);
    assert.deepEqual(normalized.agents.bySettlementId.settlement_alpha, ['agent_alpha_1']);
    assert.deepEqual(Object.keys(normalized.civilianJobs.byId), ['job_alpha_1']);
    assert.deepEqual(normalized.civilianJobs.bySettlementId.settlement_alpha, ['job_alpha_1']);
    assert.deepEqual(normalized.civilianEvents.recent, [{ id: 'civilian_event_1' }]);
    assert.deepEqual(normalized.combatEvents.recent, [{ id: 'event_1' }]);
    assert.equal(normalized.occupation.byTerritoryId.Alpha.progressByFactionId.faction_1, 1);
    assert.deepEqual(normalized.commandIntents.recent, [{ type: COMMAND_INTENT_TYPES.MOVE }]);
    assert.equal(normalized.render.descriptorVersion, 1);
    assert.equal(normalized.render.lastBuiltAtMs, 2000);
});
