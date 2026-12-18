// Browser wiring is injected by the WebGL application. The game core, SSR and online host keep their existing clock.
let activeController = null;

const LOCAL_SIMULATION_ACTIONS = new Set([
    'game/_applyAdvanceSimulation',
    'game/_applySubmitPlayerOperations', 'game/_applySandboxInjection',
    'game/_applyMarkAiThinking', 'game/_applyMarkAiFailure', 'game/_applySubmitAiDecision',
    'game/togglePause', 'game/setPaused', 'game/simulationSpeedChanged', 'game/aiControlSwitchChanged',
    'game/prepareFactionTurn', 'game/animationCompleted', 'game/aiThinkingProgressUpdated',
]);

export const isLocalSimulationAction = type => LOCAL_SIMULATION_ACTIONS.has(type);

export function setLocalSimulationController(controller) {
    activeController = controller;
    return () => { if (activeController === controller) activeController = null; };
}

export function getLocalSimulationController(sessionId) {
    return activeController?.owns(sessionId) ? activeController : null;
}

const NON_WORKER_WORLD_REPLACEMENTS = new Set(['game/gameStarted', 'game/gameLoadedFromSave', 'game/resetGame',
    'game/startGame/fulfilled', 'game/remoteStateSynced']);

export const localSimulationMiddleware = ({ getState }) => next => action => {
    if (NON_WORKER_WORLD_REPLACEMENTS.has(action?.type)) activeController?.beforeWorldReplacement?.(action);
    if (LOCAL_SIMULATION_ACTIONS.has(action?.type)) {
        const state = getState();
        const owner = !state.room?.isOnline && getLocalSimulationController(state.game?.game?.battlefieldSessionId);
        if (owner) return owner.dispatch(action);
    }
    return next(action);
};
