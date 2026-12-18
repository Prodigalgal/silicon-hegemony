import { serializeGameLoopDiagnostics } from './gameLoopDiagnostics.js';
import {
    advanceSimulation,
    gameStarted,
    submitAiDecision,
    submitPlayerOperations,
} from '../store/gameSlice.js';
import {
    prepareAiComputePowerShortageScenarioForTest,
    prepareLauncherStockpileScenarioForTest,
    preparePlannerScenarioForTest,
    prepareStrategicPowerShortageScenarioForTest,
    selectFirstFactionForTest,
} from './gameLoopResourceScenarios.js';
import { buildStrategicStrikeDiagnosticCandidates } from './gameDiagnostics.js';
import { buildAssaultDiagnosticCandidates, prepareAssaultAmmunitionShortageScenarioForTest } from './gameLoopTestScenarios.js';
import { createFallbackDecision } from '../ai/runtime/aiFallbackDecision.js';

export { serializeGameLoopDiagnostics } from './gameLoopDiagnostics.js';

export function installGameLoopTestHooks({ dispatch, store, getGameData, onManualAdvanceStart, onManualAdvanceEnd }) {
    window.render_game_to_text = () => serializeGameLoopDiagnostics(getGameData(), store.getState());
    window.advanceTime = async (ms) => {
        onManualAdvanceStart();
        try {
            const before = store.getState().game?.game?.simulationTimeMs ?? null;
            const result = await dispatch(advanceSimulation(ms));
            const afterState = store.getState().game?.game;
            return {
                after: afterState?.simulationTimeMs ?? null,
                before,
                deltaMs: ms,
                error: result?.error?.message ?? null,
                gameStatus: afterState?.gameStatus ?? null,
                isPaused: Boolean(afterState?.isPaused),
                payload: result?.payload ?? null,
                type: result?.type ?? null,
            };
        } finally {
            onManualAdvanceEnd();
        }
    };
    window.submitPlayerOperationsForTest = ({ factionId, actions, metadata } = {}) => (
        dispatch(submitPlayerOperations({ factionId, actions, metadata }))
    );
    window.injectStrategicPowerShortageForTest = (input = {}) => {
        const latestGameData = getGameData();
        const scenarioResult = prepareStrategicPowerShortageScenarioForTest(latestGameData, input);
        if (!scenarioResult.ok) {
            return scenarioResult;
        }

        dispatch(gameStarted(scenarioResult.gameState));
        const afterState = store.getState().game?.game ?? scenarioResult.gameState;
        return {
            ...scenarioResult,
            gameState: null,
            strategicStrikeCandidates: buildStrategicStrikeDiagnosticCandidates(afterState),
        };
    };
    window.injectAiComputePowerShortageForTest = (input = {}) => {
        const latestGameData = getGameData();
        const scenarioResult = prepareAiComputePowerShortageScenarioForTest(latestGameData, input);
        if (!scenarioResult.ok) {
            return scenarioResult;
        }

        dispatch(gameStarted(scenarioResult.gameState));
        const afterState = store.getState().game?.game ?? scenarioResult.gameState;
        return {
            ...scenarioResult,
            gameState: null,
            aiState: afterState.aiStates?.[scenarioResult.factionId] ?? null,
        };
    };
    window.injectAssaultAmmunitionShortageForTest = (input = {}) => {
        const latestGameData = getGameData();
        const scenarioResult = prepareAssaultAmmunitionShortageScenarioForTest(latestGameData, input);
        if (!scenarioResult.ok) {
            return scenarioResult;
        }

        dispatch(gameStarted(scenarioResult.gameState));
        const afterState = store.getState().game?.game ?? scenarioResult.gameState;
        return {
            ...scenarioResult,
            gameState: null,
            assaultCandidates: buildAssaultDiagnosticCandidates(afterState),
        };
    };
    window.injectLauncherStockpileForTest = (input = {}) => {
        const latestGameData = getGameData();
        const scenarioResult = prepareLauncherStockpileScenarioForTest(latestGameData, input);
        if (!scenarioResult.ok) {
            return scenarioResult;
        }

        dispatch(gameStarted(scenarioResult.gameState));
        const afterState = store.getState().game?.game ?? scenarioResult.gameState;
        return {
            ...scenarioResult,
            gameState: null,
            strategicStrikeCandidates: buildStrategicStrikeDiagnosticCandidates(afterState),
        };
    };
    window.requestLocalRuleDecisionForTest = async ({
        factionId,
        reason = 'Playwright local rule fallback.',
        responseLanguage = 'zh',
        scenario = null,
    } = {}) => {
        const latestGameData = getGameData();
        const effectiveFactionId = factionId || selectFirstFactionForTest(latestGameData);
        if (!latestGameData || !effectiveFactionId) {
            return { ok: false, reason: 'no playable game state or faction' };
        }

        const { gameState: plannerGameState, scenarioResult } = preparePlannerScenarioForTest(
            latestGameData,
            effectiveFactionId,
            scenario,
        );
        if (scenario && !scenarioResult?.ok) {
            return {
                ok: false,
                factionId: effectiveFactionId,
                reason: scenarioResult?.reason || `scenario ${scenario} could not be prepared`,
                scenario: scenarioResult ?? null,
            };
        }

        const decision = createFallbackDecision(
            effectiveFactionId,
            plannerGameState,
            reason,
            responseLanguage,
        );
        if (scenarioResult?.missionDurationMs) {
            decision.commandIntents = (decision.commandIntents || []).map((intent) => ({
                ...intent,
                durationMs: scenarioResult.missionDurationMs,
            }));
        }
        const result = await dispatch(submitAiDecision({ factionId: effectiveFactionId, decision }));
        const afterState = store.getState().game?.game;
        const recordId = afterState?.aiStates?.[effectiveFactionId]?.lastDecisionRecordId ?? null;
        const record = recordId ? afterState?.aiDecisionRecords?.[recordId] : null;
        return {
            ok: !result?.error,
            error: result?.error?.message ?? null,
            factionId: effectiveFactionId,
            decision,
            decisionRecordId: recordId,
            missionIds: record?.missionIds || [],
            recordStatus: record?.status ?? null,
            scenario: scenarioResult ?? null,
        };
    };
    return () => {
        delete window.render_game_to_text;
        delete window.advanceTime;
        delete window.submitPlayerOperationsForTest;
        delete window.injectStrategicPowerShortageForTest;
        delete window.injectAiComputePowerShortageForTest;
        delete window.injectAssaultAmmunitionShortageForTest;
        delete window.requestLocalRuleDecisionForTest;
        delete window.injectLauncherStockpileForTest;
    };
}
