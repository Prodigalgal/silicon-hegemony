import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { REALTIME_RESOURCE_TUNING } from '../../src/game/constants.js';
import { TECHNOLOGY_IDS } from '../../src/game/technologyCatalog.js';
import {
    advanceTechnologyResearch,
    createInitialFactionTechnologyState,
    getAvailableTechnologyIds,
    getTechnologyAvailability,
    selectResearchTechnology,
    summarizeTechnologyState,
} from '../../src/game/technologySystem.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createTechnologyState() {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]));
    return { engine, state };
}

test('technology state helpers 会初始化并识别可研究/锁定节点', () => {
    const faction = {
        id: 'faction_1',
        technology: createInitialFactionTechnologyState(),
    };

    assert.ok(getAvailableTechnologyIds(faction).includes(TECHNOLOGY_IDS.SMART_GRID));
    assert.equal(getTechnologyAvailability(faction, TECHNOLOGY_IDS.AUTOMATED_LOGISTICS).reason, 'missing_prerequisites');
});

test('selectResearchTechnology 会设置当前研究并拒绝缺少前置的节点', () => {
    const faction = {
        id: 'faction_1',
        technology: createInitialFactionTechnologyState(),
    };

    const rejected = selectResearchTechnology(faction, TECHNOLOGY_IDS.AUTOMATED_LOGISTICS, { nowMs: 1000 });
    const accepted = selectResearchTechnology(faction, TECHNOLOGY_IDS.SMART_GRID, { nowMs: 1200 });

    assert.equal(rejected.ok, false);
    assert.equal(rejected.reason, 'missing_prerequisites');
    assert.equal(accepted.ok, true);
    assert.equal(faction.technology.researching.technologyId, TECHNOLOGY_IDS.SMART_GRID);
    assert.equal(faction.technology.researching.progress, 0);
});

test('advanceTechnologyResearch 会推进研究、完成科技并应用最小收益', () => {
    const { state } = createTechnologyState();
    const faction = state.factions.faction_1;
    faction.computing_power = 10000;
    state.territories.Alpha.server_node_level = 12;
    selectResearchTechnology(faction, TECHNOLOGY_IDS.AI_COMMAND_ASSIST, { nowMs: 0 });
    faction.technology.progressByTechnologyId[TECHNOLOGY_IDS.AI_COMMAND_ASSIST] = 108;

    const result = advanceTechnologyResearch(state, {
        nowMs: REALTIME_RESOURCE_TUNING.researchTickMs,
        tickMs: REALTIME_RESOURCE_TUNING.researchTickMs,
    });
    const summary = summarizeTechnologyState(state.factions);

    assert.ok(result.events.some((event) => event.technologyId === TECHNOLOGY_IDS.AI_COMMAND_ASSIST));
    assert.ok(faction.technology.completed.includes(TECHNOLOGY_IDS.AI_COMMAND_ASSIST));
    assert.equal(faction.technology.researching, null);
    assert.ok(faction.actionPointCap > REALTIME_RESOURCE_TUNING.actionPointCap);
    assert.equal(summary.completedCount, 1);
});
