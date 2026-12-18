import { makeCivicShuttleFrame } from './civicShuttleReplica.js';
import gameReducer from '@silicon-hegemony/core/store/gameSlice.js';
import { getEngineInstance } from '@silicon-hegemony/core/engine/engineInstance.js';
import { getBattlefieldSimulation, restoreBattlefieldForState } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { captureBattlefieldPresentation, captureBattlefieldSnapshot } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldSnapshot.js';
import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { buildCampaignCatalogAdapter } from '@silicon-hegemony/core/game/campaignMap/campaignMapGenerator.js';
import { setTerritoryCatalog } from '@silicon-hegemony/core/game/territoryCatalog.js';
import { isLocalSimulationAction } from '@silicon-hegemony/core/services/localSimulationBridge.js';
import { ownLocalSimulationInventoryForStep } from './localSimulationInventoryOwner.js';

const PUMP_MS = 25;
const FRAME_MS = 95;
const STRATEGIC_PULSE_MS = 1000;
const STEP_MS = BATTLEFIELD_STEP_DT * 1000;
const STEPS_PER_PULSE = Math.round(STRATEGIC_PULSE_MS / STEP_MS);
const MAX_STEPS_PER_PUMP = 24;
let sessionId, epoch, state, sim, timer;
let gamePublished, catalogMap, lastPollAt, pendingGameMs = 0, version = 0, sequence = 0;
let frameInFlight = null, frameAt = -Infinity, frameStep = -1, frameRevision = -1, footpathRevision = -1;
let forceFrame = false, closed = false, lastRequestId = 0;
const send = (message, transfers = []) => self.postMessage({ ...message, epoch, sessionId, producedAt: Date.now() }, transfers);
const running = () => state?.game && !state.game.isPaused && state.game.gameStatus !== 'paused' && state.game.gameStatus !== 'finished';
const rate = () => {
    const speed = Number(state.game.simulationSpeed);
    return Number.isFinite(speed) && speed > 0 ? Math.min(4, speed) : 1;
};

function syncCatalog() {
    if (catalogMap === state.game.campaignMap) return;
    catalogMap = state.game.campaignMap;
    if (catalogMap) setTerritoryCatalog(buildCampaignCatalogAdapter(catalogMap));
}

function step(elapsedWallMs) {
    let debtInput = Math.max(0, elapsedWallMs) / 1000 * rate();
    let budget = MAX_STEPS_PER_PUMP;
    while (running() && budget > 0) {
        const boundary = STEPS_PER_PULSE - (sim.stepCount % STEPS_PER_PULSE);
        const batchLimit = Math.min(budget, boundary);
        const ownedGame = ownLocalSimulationInventoryForStep(state.game, gamePublished);
        if (ownedGame !== state.game) state = { ...state, game: ownedGame };
        const steps = sim.advanceDetachedFrame(debtInput, ownedGame, batchLimit);
        debtInput = 0;
        budget -= steps;
        pendingGameMs += steps * STEP_MS;
        // Economy, resources and deferred domain commits see the same numbered simulation step,
        // regardless of timer jitter, visible frame rate, or whether the player chooses 1x/2x/4x.
        if (steps === boundary && finishStrategicPulse()) publishCommit();
        if (steps < batchLimit) break;
    }
}

function finishStrategicPulse() {
    if (pendingGameMs <= 0 || !running()) return false;
    const speed = Number(state.game.simulationSpeed) || 1;
    const wallMs = pendingGameMs / (speed > 0 ? speed : 1);
    pendingGameMs = 0;
    const game = getEngineInstance().advanceSimulation(state.game, wallMs, { battlefieldAlreadyAdvanced: true });
    state = { ...state, game, isPaused: Boolean(game.isPaused), animationQueue: game.animationQueue ?? [] };
    syncCatalog();
    return true;
}

function publishCommit({ requestId = null, ready = false, clearFaction = null } = {}) {
    const game = state.game;
    const values = {}, removed = [];
    for (const key of Object.keys(game)) if (game[key] !== gamePublished[key]) values[key] = game[key];
    for (const key of Object.keys(gamePublished)) if (!Object.hasOwn(game, key)) removed.push(key);
    gamePublished = game;
    const checkpoint = captureBattlefieldSnapshot(sim);
    send({ type: 'commit', version: ++version, values, removed, checkpoint, requestId, ready, clearFaction,
        timeSec: sim.simTimeSec, stepCount: sim.stepCount, speed: rate(), paused: !running() });
}

function publishFrame(now) {
    if (frameInFlight != null || (!forceFrame && (now - frameAt < FRAME_MS
        || (frameStep === sim.stepCount && frameRevision === sim.summaryRevision)))) return;
    const needsFootpath = footpathRevision !== sim.footpathRevision;
    const { frame, transfers } = captureBattlefieldPresentation(sim, { includeFootpath: needsFootpath });
    frameInFlight = ++sequence;
    frameStep = sim.stepCount;
    frameRevision = sim.summaryRevision;
    frameAt = now;
    if (needsFootpath) footpathRevision = sim.footpathRevision;
    forceFrame = false;
    send({ type: 'frame', sequence, sentAt: now, paused: !running(), frame:{...frame,civicRoadShuttles:makeCivicShuttleFrame(sim)} }, transfers);
}

function sample(now) {
    const elapsed = now - lastPollAt;
    lastPollAt = now;
    // A dedicated browser worker can still be suspended by the OS. Do not replay minutes of sleeping time.
    if (elapsed <= 1000) step(elapsed);
}

function pump() {
    if (closed) return;
    try {
        const now = performance.now();
        sample(now);
        publishFrame(now);
    } catch (error) {
        fatal(error);
    }
}

function fatal(error) {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    send({ type: 'failed', error: String(error?.message ?? error) });
}

export function handleSimulationMessage(data) {
    if (closed || !data || typeof data !== 'object') return;
    try {
        if (data.type === 'init' && !state) {
            if (!data.game?.pixelSandboxEnabled || data.game.battlefieldSessionId !== data.sessionId || !data.checkpoint) return;
            sessionId = data.sessionId;
            epoch = data.epoch;
            const game = data.game;
            state = { ...gameReducer(undefined, { type: '@@localSimulation/init' }), game,
                isPaused: Boolean(game.isPaused), animationQueue: game.animationQueue ?? [] };
            gamePublished = game;
            syncCatalog();
            sim = restoreBattlefieldForState(game, data.checkpoint);
            if (!sim) throw new Error('无法恢复单机仿真。');
            lastPollAt = performance.now();
            forceFrame = true;
            publishCommit({ ready: true });
            publishFrame(lastPollAt);
            timer = setInterval(pump, PUMP_MS);
            return;
        }
        if (data.epoch !== epoch || data.sessionId !== sessionId || !state) return;
        if (data.type === 'ackFrame') {
            if (data.sequence === frameInFlight) frameInFlight = null;
            return;
        }
        if (!Number.isSafeInteger(data.requestId) || data.requestId <= lastRequestId) return;
        if (data.type === 'save') {
            lastRequestId = data.requestId;
            sample(performance.now());
            if (finishStrategicPulse()) publishCommit();
            // Use the same persisted format as a local save. Frame interpolation never enters a save slot.
            send({ type: 'saveResult', requestId: data.requestId, game: state.game, battlefield: captureBattlefieldSnapshot(sim) });
            return;
        }
        if (data.type !== 'command' || !isLocalSimulationAction(data.action?.type)) return;
        lastRequestId = data.requestId;
        try {
            sample(performance.now());
            finishStrategicPulse();
            const { action } = data;
            if (action.type === 'game/_applyAdvanceSimulation') {
                // Explicit stepping uses the same authoritative clock, not a parallel engine path.
                let remain = Math.max(0, Math.min(60000, Number(action.payload) || 0));
                while (running() && remain > 0) {
                    const chunk = Math.min(remain, 250);
                    step(chunk);
                    remain -= chunk;
                }
                finishStrategicPulse();
            } else {
                state = gameReducer(state, action);
                syncCatalog();
                sim = getBattlefieldSimulation(sessionId);
                if (!sim) throw new Error('单机仿真实例已失效。');
            }
            const clearFaction = ['game/_applyMarkAiThinking', 'game/_applyMarkAiFailure', 'game/_applySubmitAiDecision'].includes(action.type)
                ? (typeof action.payload === 'string' ? action.payload : action.payload?.factionId) : null;
            publishCommit({ requestId: data.requestId, clearFaction });
            forceFrame = true;
            publishFrame(performance.now());
        } catch (error) {
            // A thrown mutation may have changed runtime buffers before throwing. Fall back to the last committed checkpoint.
            fatal(error);
        }
    } catch (error) {
        fatal(error);
    }
}
