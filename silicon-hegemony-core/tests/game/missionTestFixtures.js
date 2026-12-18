import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { createWorldEntity, indexWorldEntities, UNIT_ENTITY_TYPES } from '../../src/game/totalWarSandboxSchema.js';

export function createMissionState() {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);
    state.simulationTimeMs = 0;
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
    ]);
    return state;
}

export function syncSettlementFaction(state, territoryId) {
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId[territoryId];
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    if (settlement) {
        settlement.factionId = state.territories[territoryId]?.owner ?? settlement.factionId;
    }
    return settlement;
}
