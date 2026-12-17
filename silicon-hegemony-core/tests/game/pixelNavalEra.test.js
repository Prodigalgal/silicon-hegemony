import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation, restoreBattlefieldForState, snapshotBattlefieldForState } from '../../src/game/battlefield/battlefieldRegistry.js';
import { attachEquipmentCrew, fillStartingEquipmentCrew } from '../../src/game/battlefield/simulation/equipmentCrew.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { getFormationProductionQuote, advanceArmyProductionQueues } from '../../src/game/formations/armyProductionSystem.js';
import { summarizeTerritoryPhysicalUnits } from '../../src/game/formations/pixelFormationRules.js';
import { FORMATION_BRANCHES } from '../../src/game/formations/formationCatalog.js';
import { createMission, createWorldEntity, indexWorldEntities, indexMissions, MISSION_TYPES, MISSION_STATUSES, VEHICLE_ENTITY_TYPES as TYPE } from '../../src/game/totalWarSandboxSchema.js';
import { generatePromptForFaction } from '../../src/game/promptGenerator.js';
import { sanitizeGameForLoad } from '../../src/services/saveGameStorage.js';
import { buildMcpFactionSnapshot } from '../../src/services/mcpFactionBridge.js';

const naval = FORMATION_BRANCHES.NAVAL_FLEET;
const owner = 'faction_4';
const ships = state => Object.values(state.totalWarSandbox.entities.byId).filter(e => e.type === TYPE.WARSHIP);
function campaign(t, startingEra) {
    const engine = new RealtimeSimulationEngine();
    const players = Array.from({ length: 4 }, (_, i) => ({ name: 'Faction ' + (i + 1), isHuman: i === 0 }));
    const state = engine.initializeState(buildProceduralCampaignGameState(players, {
        pixelSandbox: true, startingEra, frontierFounding: false, regionCount: 48,
        archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    }));
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    return state;
}

test('four coastal starts gate the patrol ship consistently in the world, territory card, AI, MCP and production', t => {
    for (const era of [ERA_IDS.PRIMITIVE, ERA_IDS.CLASSICAL, ERA_IDS.INDUSTRIAL, ERA_IDS.MODERN, ERA_IDS.SILICON]) {
        const state = campaign(t, era);
        const early = ![ERA_IDS.MODERN, ERA_IDS.SILICON].includes(era);
        const home = Object.values(state.territories).find(area => area.owner === owner && area.is_capital);
        const cards = summarizeTerritoryPhysicalUnits(state.totalWarSandbox, home.id);
        const rules = JSON.parse(generatePromptForFaction(state.factions[owner], {}, state)).Rules;
        const snapshot = buildMcpFactionSnapshot(state, owner);
        const reported = snapshot.visibleTerritoriesById[home.id].physicalUnits.filter(row => row.type === TYPE.WARSHIP);
        assert.equal(ships(state).length, early ? 0 : 4, era);
        assert.deepEqual(snapshot.rulesGuide.commandIntentFields, rules.commandIntentFields);
        assert.equal(rules.commandIntentFields.PRODUCE_FORMATION, undefined);
        assert.equal(rules.equipmentKinds.includes(naval), !early);
        assert.deepEqual(snapshot.rulesGuide.equipmentKinds, rules.equipmentKinds);
        assert.equal(reported.length, early ? 0 : 1);
        assert.deepEqual(cards.filter(row => row.type === TYPE.WARSHIP).map(row => row.formationName), early ? [] : ['近海巡逻舰']);
        if (early) {
            const quote = getFormationProductionQuote(state, owner, home.id, naval);
            assert.equal(quote.ok, false);
            assert.match(quote.error, /近海巡逻舰.*现代/);
            assert.match(quote.errorEn, /Coastal Patrol Ship/);
        } else {
            assert.equal(reported[0].formationName, '近海巡逻舰');
            assert.equal(reported[0].hull.lengthMetres, 48);
        }
    }
});

test('loading a v2 early start removes the automatic ship, returns crew, cancels its voyage and preserves explicit placements', t => {
    const state = campaign(t, ERA_IDS.PRIMITIVE);
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    const home = Object.values(state.territories).find(area => area.owner === owner && area.is_capital);
    const sandbox = state.totalWarSandbox;
    const id = `formation:${owner}:${home.id}:nav:01`;
    const legacy = createWorldEntity({ id, factionId: owner, territoryId: home.id, type: TYPE.WARSHIP, hp: 1280, maxHp: 1280,
        metadata: { physicalUnit: true, formationBranch: naval, formationName: '通用战舰', representedCount: 1 } });
    const manual = { ...legacy, id: 'sandbox:manual', metadata: { ...legacy.metadata, source: 'sandbox_god_mode', directAction: true } };
    const paid = { ...legacy, id: 'trained:paid', metadata: { ...legacy.metadata, source: 'army_production' } };
    const voyage = createMission({ id: 'old-voyage', type: MISSION_TYPES.NAVAL_OPERATION, factionId: owner,
        status: MISSION_STATUSES.RUNNING, sourceTerritoryIds: [home.id], assignedEntityIds: [id],
        progress: 0.5, metadata: { navalVoyagesById: { [id]: {} } } });
    legacy.missionId = voyage.id;
    sandbox.pixelUnitSchemaVersion = 2;
    sandbox.entities = indexWorldEntities([...Object.values(sandbox.entities.byId), legacy, manual, paid]);
    sandbox.missions = indexMissions([voyage]);
    sandbox.productionQueue = [{ id: 'old-order', territoryId: home.id, factionId: owner, branch: naval,
        elapsedMs: 2450, durationMs: 3000, costs: { money: 125 }, zhTitle: '通用战舰' }];
    const crew = attachEquipmentCrew(sim, id, { stations: ['captain'], enclosed: true }, { strategic: true, underway: true,
        factionIdx: sim.registerFaction(owner), era: 0, anchor: { x: home.planeX, y: home.planeY, yaw: 0 } });
    assert.equal(fillStartingEquipmentCrew(sim, state, id, crew), 1);
    const index = crew.members[0].index;
    const intel = { formationContactsByFaction: { faction_1: [{ id, branch: naval, factionId: owner }] } };
    sim._factionIntel = intel;
    state.battlefieldSummary = { ...state.battlefieldSummary, strategicCrews: { [id]: { aboard: 1 } }, factionIntel: intel };
    const snapshot = snapshotBattlefieldForState(state);
    const migrated = sanitizeGameForLoad(state);
    const world = migrated.totalWarSandbox;
    assert.equal(world.pixelUnitSchemaVersion, 4);
    assert.equal(world.entities.byId[id], undefined);
    assert.equal(world.entities.byFactionId[owner].includes(id), false);
    assert.equal(world.entities.byTerritoryId[home.id].includes(id), false);
    assert.equal(world.missions.byId[voyage.id].status, MISSION_STATUSES.CANCELLED);
    assert.equal(migrated.battlefieldSummary.strategicCrews[id], undefined);
    assert.deepEqual(migrated.battlefieldSummary.factionIntel.formationContactsByFaction.faction_1, []);
    assert.deepEqual(ships(migrated).map(row => row.id), [manual.id, paid.id]);
    assert.equal(world.productionQueue[0].zhTitle, '近海巡逻舰');
    assert.equal(world.productionQueue[0].status, 'paused');
    const restored = restoreBattlefieldForState(migrated, snapshot, { newSession: true });
    t.after(() => disposeBattlefieldSimulation(migrated.battlefieldSessionId));
    assert.equal(restored.equipmentCrews.has(id), false);
    assert.equal(restored.embarkedFerryId[index], -1);
    assert.ok(restored.alive[index]);
    assert.deepEqual(restored._factionIntel.formationContactsByFaction.faction_1, []);
    advanceArmyProductionQueues(migrated, 10000, 20);
    assert.equal(world.productionQueue[0].elapsedMs, 2450);
    assert.equal(ships(migrated).length, 2);
    assert.equal(ships(sanitizeGameForLoad(migrated)).length, 2);
    assert.equal(ships(state).length, 3);
    assert.equal(state.totalWarSandbox.productionQueue[0].elapsedMs, 2450);
});
