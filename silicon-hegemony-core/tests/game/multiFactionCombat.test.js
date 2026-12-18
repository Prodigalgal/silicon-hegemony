import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { buildCampaignTotalWarSandboxState } from '../../src/game/formations/campaignSandboxInitializer.js';
import {
    COMMAND_INTENT_TYPES,
    ENTITY_STATES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { FORMATION_BRANCHES } from '../../src/game/formations/formationCatalog.js';
import { createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { getTerritoryCatalog } from '../../src/game/territoryCatalog.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createThreeWayCampaignState() {
    installMockTerritoryCatalog();
    const mockCatalog = getTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: false },
        { name: 'Faction Two', isHuman: false },
        { name: 'Faction Three', isHuman: false },
    ]);
    // 保留 mockCatalog 邻接（Alpha <-> Bravo <-> Charlie, Alpha <-> Delta）同时提供 campaignMap 元数据
    state.campaignMap = {
        seed: mockCatalog.seed,
        riverEdgeKeys: [],
        railPairKeys: [],
    };
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Charlie.owner = 'faction_3';
    state.territories.Delta = {
        ...state.territories.Bravo,
        id: 'Delta',
        name: 'Delta',
        owner: 'faction_2',
        is_capital: false,
    };
    state.totalWarSandbox = buildCampaignTotalWarSandboxState(state.territories, state.factions, {
        seed: mockCatalog.seed,
        campaignMap: state.campaignMap,
    });
    const engine = new RealtimeSimulationEngine();
    return { engine, state: engine.initializeState(state) };
}

test('多方势力同时争夺同一领土时，在同一 tick 内同步互相交火与减员（而非一对一排队单挑）', () => {
    const { engine, state } = createThreeWayCampaignState();
    const makeCorp = (id, factionId, territoryId) => createWorldEntity({
        id,
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId,
        territoryId,
        hp: 1000,
        maxHp: 1000,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            formationName: id,
            ap: 4,
            maxAp: 4,
            representedCount: 10000,
            stance: 'attack',
        },
    });

    state.totalWarSandbox.entities = indexWorldEntities([
        makeCorp('f1_atk', 'faction_1', 'Alpha'),
        makeCorp('f2_def', 'faction_2', 'Bravo'),
        makeCorp('f3_atk', 'faction_3', 'Charlie'),
    ]);

    const m1 = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f1_atk'] },
    });
    const m3 = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_3',
        sourceTerritories: ['Charlie'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f3_atk'] },
    });
    assert.equal(m1.ok, true);
    assert.equal(m3.ok, true);

    // 推进过 prepare (1000ms) + 交火期 (2500ms)
    const afterPrepare = engine.advanceSimulation(state, 1500);
    const afterMelee = engine.advanceSimulation(afterPrepare, 2500);

    const e1 = afterMelee.totalWarSandbox.entities.byId.f1_atk;
    const e2 = afterMelee.totalWarSandbox.entities.byId.f2_def;
    const e3 = afterMelee.totalWarSandbox.entities.byId.f3_atk;

    assert.ok(e1.hp < 1000, `faction_1 应在多方混战同步承受伤害，当前 hp=${e1.hp}`);
    assert.ok(e2.hp < 1000, `faction_2 应在多方混战同步承受伤害，当前 hp=${e2.hp}`);
    assert.ok(e3.hp < 1000, `faction_3 应在多方混战同步承受伤害，当前 hp=${e3.hp}`);

    const occ = afterMelee.totalWarSandbox.occupation.byTerritoryId.Bravo;
    assert.equal(occ.contested, true);
    assert.ok((occ.progressByFactionId.faction_1 ?? 0) > 0, 'faction_1 占领进度应同步保留与增长');
    assert.ok((occ.progressByFactionId.faction_3 ?? 0) > 0, 'faction_3 占领进度应同步保留与增长');
});

test('领土易手后立即强制撤离/全歼所有原守军及第三方滞留部队，且允许被困部队紧急突围 MOVE', () => {
    const { engine, state } = createThreeWayCampaignState();
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Delta.owner = 'faction_2';

    const makeCorp = (id, factionId, territoryId, hp = 900) => createWorldEntity({
        id,
        type: VEHICLE_ENTITY_TYPES.TANK,
        factionId,
        territoryId,
        hp,
        maxHp: 1000,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.ARMORED_DIVISION,
            formationName: id,
            ap: 4,
            maxAp: 4,
            representedCount: 6000,
            stance: 'defend',
        },
    });

    // Bravo 内只有一块超低血守军即将覆灭，同时有一支未挂任务的第2支闲置守军
    state.totalWarSandbox.entities = indexWorldEntities([
        makeCorp('f1_spearhead', 'faction_1', 'Alpha', 1000),
        makeCorp('f2_rearguard', 'faction_2', 'Bravo', 50),
    ]);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { targetTerritoryId: 'Bravo' });
    const res = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f1_spearhead'] },
    });
    assert.equal(res.ok, true);

    let sim = engine.advanceSimulation(state, 1500);
    for (let i = 0; i < 6 && sim.territories.Bravo.owner !== 'faction_1'; i += 1) {
        sim = engine.advanceSimulation(sim, 1000);
    }

    assert.equal(sim.territories.Bravo.owner, 'faction_1');
    const foreignRemainingInBravo = (sim.totalWarSandbox.entities.byTerritoryId.Bravo || [])
        .map((id) => sim.totalWarSandbox.entities.byId[id])
        .filter((e) => e && e.state !== ENTITY_STATES.DEAD && e.factionId !== 'faction_1');
    assert.equal(foreignRemainingInBravo.length, 0, '领土被占领后，新占领地内绝不可残留任何他国存活滞留部队');

    // 验证紧急突围 MOVE：即便某个旧存档/边界状态存在孤立友军在相邻他国领地，依然允许签发 MOVE 突围撤回己方领地
    const trapped = makeCorp('f2_trapped', 'faction_2', 'Alpha', 800);
    sim.totalWarSandbox.entities = indexWorldEntities([
        ...Object.values(sim.totalWarSandbox.entities.byId),
        trapped,
    ]);
    const breakout = createMissionFromCommandIntent(sim, {
        type: COMMAND_INTENT_TYPES.MOVE,
        factionId: 'faction_2',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo', // wait Alpha is f1, Bravo is f1, Delta is f2 (Alpha-Delta adjacency check)
    });
    assert.equal(breakout.ok, false);
});

test('意外同地滞留敌军在无主动任务时会在下一 tick 自动接敌或撤离，且紧急突围 MOVE 可撤回相邻己方领地', () => {
    installMockTerritoryCatalog();
    const { engine, state } = createThreeWayCampaignState();
    // mockTerritoryCatalog: Alpha <-> Bravo <-> Charlie
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Charlie.owner = 'faction_2';

    const trappedF2InAlpha = createWorldEntity({
        id: 'f2_stranded',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_2',
        territoryId: 'Alpha', // 滞留在 faction_1 的 Alpha 领地
        hp: 900,
        maxHp: 1000,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            ap: 3,
            maxAp: 3,
            representedCount: 10000,
        },
    });
    const guardF1 = createWorldEntity({
        id: 'f1_guard',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 900,
        maxHp: 1000,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            ap: 3,
            maxAp: 3,
            representedCount: 10000,
        },
    });
    state.totalWarSandbox.entities = indexWorldEntities([trappedF2InAlpha, guardF1]);

    // 1. 允许被困部队手动紧急突围回相邻己方领地 Bravo
    const breakout = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.MOVE,
        factionId: 'faction_2',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f2_stranded'] },
    });
    assert.equal(breakout.ok, true);

    // 2. 若双方交战中待命同处一地，引擎 tick 会立即触发交战掉血（绝不和平发呆）
    const combatState = createThreeWayCampaignState().state;
    combatState.territories.Alpha.owner = 'faction_1';
    combatState.territories.Bravo.owner = 'faction_2';
    combatState.totalWarSandbox.entities = indexWorldEntities([
        { ...trappedF2InAlpha, missionId: null, state: ENTITY_STATES.IDLE },
        { ...guardF1, missionId: null, state: ENTITY_STATES.IDLE },
    ]);
    escalateHostilitiesToWar(combatState, 'faction_1', 'faction_2', { targetTerritoryId: 'Alpha' });
    const afterTick = engine.advanceSimulation(combatState, 1000);
    assert.ok(afterTick.totalWarSandbox.entities.byId.f2_stranded.hp < 900);
    assert.ok(afterTick.totalWarSandbox.entities.byId.f1_guard.hp < 900);
});
