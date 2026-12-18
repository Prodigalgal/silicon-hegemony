import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { advanceArmyProductionQueues, getFormationProductionQuote } from '../../src/game/formations/armyProductionSystem.js';
import { FORMATION_BRANCHES, isFormationEntity, isPhysicalStrategicUnit } from '../../src/game/formations/formationCatalog.js';
import { isRetiredGroundFormation } from '../../src/game/formations/pixelFormationRules.js';
import { STRATEGIC_COMMAND_REQUIRED } from '../../src/game/battlefield/autonomy/strategicCommandPolicy.js';
import { collectFormationStanceIntents } from '../../src/game/formations/formationManagement.js';
import { buildMcpFactionSnapshot } from '../../src/services/mcpFactionBridge.js';
import { generatePromptForFaction } from '../../src/game/promptGenerator.js';
import { sanitizeGameForLoad } from '../../src/services/saveGameStorage.js';
import { buildOnlineGameState } from '../../src/services/client/online/onlineGameSync.js';
import gameReducer, { remoteStateSynced } from '../../src/store/gameSlice.js';
import {
    COMMAND_INTENT_TYPES, createMission, indexMissions, MISSION_STATUSES, MISSION_TYPES, VEHICLE_ENTITY_TYPES,
} from '../../src/game/totalWarSandboxSchema.js';

const PLAYER = 'faction_1';
const AI = 'faction_2';
const setup = (pixelSandbox) => buildProceduralCampaignGameState([
    { name: 'Blue', isHuman: true },
    { name: 'Red', isHuman: false },
], {
    pixelSandbox,
    startingEra: ERA_IDS.MODERN,
    frontierFounding: false,
    regionCount: 48,
    archetype: 'coastal_rim',
    mapSeed: 'LEGACY-ROTATION-AUDIT',
});

test('像素开局不生成抽象陆军，像素单位与空海战略实体各自使用实际的指挥入口', () => {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(setup(true));
    const units = Object.values(state.totalWarSandbox.entities.byId);
    const formations = units.filter(isPhysicalStrategicUnit);
    assert.equal(units.filter(isFormationEntity).length, 0);
    assert.ok(formations.some((entity) => entity.type === VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT));
    assert.ok(formations.some((entity) => entity.type === VEHICLE_ENTITY_TYPES.WARSHIP));
    assert.ok(formations.some((entity) => entity.type === VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER));
    assert.ok(formations.every((entity) => entity.metadata.representedCount === 1
        && !('ap' in entity.metadata) && !('isFormation' in entity.metadata)));
    assert.ok(getBattlefieldSimulation(state.battlefieldSessionId).activeCount > 0);
    assert.deepEqual(collectFormationStanceIntents(state, AI), []);

    const aiHome = Object.values(state.territories).find((territory) => territory.owner === AI && territory.is_capital);
    const rules = JSON.parse(generatePromptForFaction(state.factions[AI], {}, state)).Rules;
    assert.equal(rules.commandIntentFields.MOVE, undefined);
    assert.equal(rules.commandIntentFields.ASSAULT, undefined);
    assert.equal(rules.legacyProposals, undefined);
    assert.equal(rules.commandIntentFields.GARRISON_FRONTLINE, undefined);
    assert.equal(rules.commandIntentFields.PRODUCE_FORMATION, undefined);
    assert.ok(rules.commandIntentFields.AUTONOMY_GOAL.includes('equipmentKind'));
    assert.ok(rules.equipmentKinds.includes('destroyer'));
    assert.ok(!rules.equipmentKinds.includes('infantry_division'));
    const mcp = buildMcpFactionSnapshot(state, AI);
    assert.deepEqual(mcp.rulesGuide.commandIntentFields, rules.commandIntentFields);
    assert.ok(Object.values(mcp.visibleTerritoriesById).every((area) => !('undefended' in area)));

    const ap = state.factions[AI].actionPoints;
    const money = state.factions[AI].money;
    const after = engine.submitAiDecision(state, AI, {
        commandIntents: [
            { type: COMMAND_INTENT_TYPES.PRODUCE_FORMATION, territoryId: aiHome.id, branch: FORMATION_BRANCHES.INFANTRY_DIVISION },
            { type: COMMAND_INTENT_TYPES.ASSAULT, targetTerritory: aiHome.id },
        ],
        proposals: [{ type: ACTION_TYPES.RECRUIT, territory_id: aiHome.id, policy: 'STANDARD' }],
    }, { source: 'mcp', mcpCommandId: 'legacy_ground_commands' });
    const record = Object.values(after.aiDecisionRecords).find((item) => item.mcpCommandId === 'legacy_ground_commands');
    assert.equal(record.status, 'rejected');
    assert.equal(record.rejected.length, 3);
    assert.ok(record.rejected.every((entry) => entry.reason === STRATEGIC_COMMAND_REQUIRED));
    assert.equal(after.factions[AI].actionPoints, ap);
    assert.equal(after.factions[AI].money, money);
    assert.equal(getFormationProductionQuote(after, AI, aiHome.id, FORMATION_BRANCHES.ARMORED_DIVISION).ok, false);
    after.factions[AI].money = 5000;
    advanceArmyProductionQueues(after, 50, 15_000);
    assert.ok((after.totalWarSandbox.productionQueue ?? []).every(
        (order) => !isRetiredGroundFormation({ type: order.entityType, metadata: { formationBranch: order.branch } }),
    ));
    let running = after;
    for (let i = 0; i < 36; i += 1) running = engine.advanceSimulation(running, 1000);
    assert.equal(running.tacticalTiles.railTrains.length, 0);
    assert.equal(running.tacticalTiles.pioneers.length, 0);
    assert.ok(Object.values(running.totalWarSandbox.entities.byId).every((entity) => !isRetiredGroundFormation(entity)));
});

test('旧像素档清理地面编制并释放任务，在训空海单位可继续生产', () => {
    const pixel = setup(true);
    const oldSandbox = setup(false).totalWarSandbox;
    pixel.totalWarSandbox = oldSandbox;
    oldSandbox.pixelGroundFormationsRetired = true;
    assert.ok(Object.values(oldSandbox.entities.byId).some(isRetiredGroundFormation));
    const ground = Object.values(oldSandbox.entities.byId).find((entity) => entity.factionId === PLAYER && isRetiredGroundFormation(entity));
    const air = Object.values(oldSandbox.entities.byId).find((entity) => entity.factionId === PLAYER && entity.type === VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT);
    air.spatial = { planeX: 0.4, planeY: 0.5 };
    const missions = [
        createMission({ id: 'old-move', type: MISSION_TYPES.MOVE_TO_TERRITORY, status: MISSION_STATUSES.RUNNING,
            factionId: PLAYER, sourceTerritoryIds: [ground.territoryId], assignedEntityIds: [ground.id] }),
        createMission({ id: 'live-air', type: MISSION_TYPES.AIR_SORTIE, status: MISSION_STATUSES.RUNNING,
            factionId: PLAYER, sourceTerritoryIds: [air.territoryId], assignedEntityIds: [air.id] }),
    ];
    oldSandbox.missions = indexMissions(missions);
    ground.missionId = 'old-move';
    air.missionId = 'live-air';
    oldSandbox.productionQueue = [
        { id: 'old-order', factionId: PLAYER, territoryId: ground.territoryId, branch: FORMATION_BRANCHES.INFANTRY_DIVISION, costs: { money: 200, manpower: 20 } },
        { id: 'live-order', factionId: PLAYER, territoryId: air.territoryId, branch: FORMATION_BRANCHES.FIGHTER_WING, durationMs: 10000, elapsedMs: 1000, costs: { money: 200 } },
    ];
    oldSandbox.productionQueueSeq = 5;
    const loaded = sanitizeGameForLoad(pixel);
    const migrated = loaded.totalWarSandbox;
    assert.ok(!migrated.entities.byId[ground.id]);
    assert.ok(!migrated.entities.byFactionId[PLAYER].includes(ground.id));
    assert.equal(migrated.missions.byId['old-move'].status, MISSION_STATUSES.CANCELLED);
    assert.equal(migrated.missions.byId['live-air'].status, MISSION_STATUSES.RUNNING);
    assert.deepEqual(migrated.entities.byId[air.id].spatial, air.spatial);
    assert.equal(migrated.entities.byId[air.id].metadata.representedCount, 1);
    assert.equal(isFormationEntity(migrated.entities.byId[air.id]), false);
    assert.equal(isPhysicalStrategicUnit(migrated.entities.byId[air.id]), true);
    assert.equal('ap' in migrated.entities.byId[air.id].metadata, false);
    assert.deepEqual(migrated.productionQueue.map((order) => order.id), ['live-order']);
    assert.equal(migrated.productionQueueSeq, 5);
    assert.equal(loaded.factions[PLAYER].money, pixel.factions[PLAYER].money + 150);
    assert.equal(sanitizeGameForLoad(loaded).factions[PLAYER].money, loaded.factions[PLAYER].money);
    assert.ok(oldSandbox.entities.byId[ground.id]);
    const synced = JSON.parse(JSON.stringify(buildOnlineGameState(pixel)));
    const resumed = gameReducer(undefined, remoteStateSynced({ game: synced, authoritative: true })).game;
    try {
        assert.equal(resumed.totalWarSandbox.entities.byId[ground.id], undefined);
        assert.equal(resumed.totalWarSandbox.missions.byId['live-air'].status, MISSION_STATUSES.RUNNING);
        assert.equal(resumed.factions[PLAYER].money, loaded.factions[PLAYER].money);
        assert.ok(getBattlefieldSimulation(resumed.battlefieldSessionId).activeCount > 0);
    } finally {
        disposeBattlefieldSimulation(resumed.battlefieldSessionId);
    }
});
