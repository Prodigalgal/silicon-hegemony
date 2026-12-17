import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialGameState } from '../../src/game/utils.js';
import { createMissionFromCommandIntent, advanceTotalWarSandboxMissions } from '../../src/game/totalWarSandboxMissionSystem.js';
import { createWorldEntity, indexWorldEntities, MISSION_STATUSES, UNIT_ENTITY_TYPES } from '../../src/game/totalWarSandboxSchema.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createDetourSandboxState() {
    // A(0,0) - B(50,0 敌占区) - C(100,0)
    // 绕行路径1：A -> D(30,60) -> E(70,60) -> C
    // 绕行路径2：A -> F(50,-60) -> C
    const ids = ['A', 'B', 'C', 'D', 'E', 'F'];
    const coords = {
        A: { lon: 0, lat: 0, px: 0.15, py: 0.50 },
        B: { lon: 50, lat: 0, px: 0.50, py: 0.50 },
        C: { lon: 100, lat: 0, px: 0.85, py: 0.50 },
        D: { lon: 30, lat: 60, px: 0.35, py: 0.20 },
        E: { lon: 70, lat: 60, px: 0.65, py: 0.20 },
        F: { lon: 50, lat: -60, px: 0.50, py: 0.82 },
    };
    const adjacencyById = {
        A: ['B', 'D', 'F'],
        B: ['A', 'C'],
        C: ['B', 'E', 'F'],
        D: ['A', 'E'],
        E: ['D', 'C'],
        F: ['A', 'C'],
    };
    installMockTerritoryCatalog({
        allTerritoryIds: ids,
        connectedTerritoryIds: ids,
        definitionsById: Object.fromEntries(ids.map((id) => [id, {
            id,
            name: id,
            regionName: id,
            countryName: 'Detourland',
            longitude: coords[id].lon,
            latitude: coords[id].lat,
            terrain: 'PLAINS',
            serverNodeLevel: 1,
            basePopulation: 1000000,
            moneyYield: 120,
        }])),
        adjacencyById,
    });

    const state = createInitialGameState([
        { name: 'Blue', isHuman: true },
        { name: 'Red', isHuman: false },
    ]);
    state.campaignMap = {
        regionIds: ids,
        adjacencyById,
        regionsById: Object.fromEntries(ids.map((id) => [id, {
            id,
            planeX: coords[id].px,
            planeY: coords[id].py,
            terrain: 'PLAINS',
        }])),
    };
    ids.forEach((id) => {
        state.territories[id].owner = id === 'B' ? 'faction_2' : 'faction_1';
        state.territories[id].longitude = coords[id].lon;
        state.territories[id].latitude = coords[id].lat;
    });
    // 默认关闭南线 F（归属敌军），迫使 A -> C 走北线 A -> D -> E -> C
    state.territories.F.owner = 'faction_2';

    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'corps_1',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'A',
            position: { longitude: 0, latitude: 0, localX: 0.5, localY: 0.5, altitude: 0 },
            metadata: { formationBranch: 'infantry_division', ap: 4, maxAp: 4, representedCount: 5000 },
        }),
    ]);
    return state;
}

test('MOVE 从 A 移动到 C 且中间 B 为敌占区时，必须沿 A->D->E->C 绕行且绝不经过 B', () => {
    const state = createDetourSandboxState();
    const res = createMissionFromCommandIntent(state, {
        type: 'MOVE',
        factionId: 'faction_1',
        sourceTerritories: ['A'],
        targetTerritory: 'C',
        entityPolicy: { count: 1, entityIds: ['corps_1'] },
    }, { nowMs: 0 });

    assert.equal(res.ok, true);
    assert.deepEqual(res.mission.metadata.routeTerritoryIds, ['A', 'D', 'E', 'C']);
    assert.ok(res.mission.metadata.durationMs > 12000, 'multi-hop detour duration should scale up beyond 1-hop 12s');

    // 启动并推进到中途 50%（此时应在 D -> E 段，latitude 接近 60，绝不在 B 的 latitude=0 上）
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    const halfMs = Math.round(res.mission.metadata.durationMs * 0.5);
    advanceTotalWarSandboxMissions(state, halfMs, { nowMs: 1000 + halfMs });

    const unitMid = state.totalWarSandbox.entities.byId.corps_1;
    assert.ok(unitMid.position.latitude > 45, `unit must march along northern detour D->E (lat=${unitMid.position.latitude}), never straight through enemy B (lat=0)`);
});

test('MOVE 绕行途中若必经地块被敌军占领：有备选友路则自动改道，彻底截断则在友好地块安全停驻', () => {
    // 场景 1：中途 E 沦陷，但南线 F 为己方控制 -> 实时动态改道经 F 绕行
    const stateReroute = createDetourSandboxState();
    const res1 = createMissionFromCommandIntent(stateReroute, {
        type: 'MOVE',
        factionId: 'faction_1',
        sourceTerritories: ['A'],
        targetTerritory: 'C',
        entityPolicy: { count: 1, entityIds: ['corps_1'] },
    }, { nowMs: 0 });
    assert.deepEqual(res1.mission.metadata.routeTerritoryIds, ['A', 'D', 'E', 'C']);

    advanceTotalWarSandboxMissions(stateReroute, 1000, { nowMs: 1000 });
    // 部队还在 A->D 段时，开放南线 F 同时敌军夺占 E
    stateReroute.territories.F.owner = 'faction_1';
    stateReroute.territories.E.owner = 'faction_2';
    advanceTotalWarSandboxMissions(stateReroute, 2000, { nowMs: 3000 });

    const updated1 = stateReroute.totalWarSandbox.missions.byId[res1.mission.id];
    assert.equal(updated1.status, MISSION_STATUSES.RUNNING);
    assert.deepEqual(updated1.metadata.routeTerritoryIds, ['A', 'F', 'C']);

    // 场景 2：中途 D 被敌占且南线 F 仍属敌军（彻底无路可通）-> 安全停驻于友方地块 A 并失败终止，绝不穿敌占区瞬移至 C
    const stateCutoff = createDetourSandboxState();
    const res2 = createMissionFromCommandIntent(stateCutoff, {
        type: 'MOVE',
        factionId: 'faction_1',
        sourceTerritories: ['A'],
        targetTerritory: 'C',
        entityPolicy: { count: 1, entityIds: ['corps_1'] },
    }, { nowMs: 0 });
    advanceTotalWarSandboxMissions(stateCutoff, 1000, { nowMs: 1000 });
    stateCutoff.territories.D.owner = 'faction_2';
    advanceTotalWarSandboxMissions(stateCutoff, 2000, { nowMs: 3000 });

    const haltedMission = stateCutoff.totalWarSandbox.missions.byId[res2.mission.id];
    assert.equal(haltedMission.status, MISSION_STATUSES.FAILED);
    assert.equal(stateCutoff.totalWarSandbox.entities.byId.corps_1.territoryId, 'A');
    assert.equal(stateCutoff.totalWarSandbox.entities.byId.corps_1.state, 'idle');
});
