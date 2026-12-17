import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';

export function createRealtimeState(factionsConfig = [
    { name: 'Faction One', isHuman: true },
    { name: 'Faction Two', isHuman: false },
]) {
    installMockTerritoryCatalog();
    const state = createInitialGameState(factionsConfig);
    const engine = new RealtimeSimulationEngine();
    return { engine, state: engine.initializeState(state) };
}
