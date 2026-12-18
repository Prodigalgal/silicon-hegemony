/** Read-only local audio cursor; independent of the map's visual render signature. */
export function makeLocalCivicAudioSource(getState) {
    let previous = null;
    return () => {
        const root = getState();
        const viewingTurn = root.history?.viewingTurn ?? -1;
        const isHistory = viewingTurn >= 0 && viewingTurn < (root.history?.snapshots?.length ?? 0);
        const live = root.game?.game;
        if (root.room?.isOnline || isHistory || !live?.pixelSandboxEnabled || !live.battlefieldSessionId) {
            previous = null;
            return null;
        }
        const { battlefieldSessionId, simulationTimeMs, worldEvents } = live;
        const isPaused = Boolean(root.game.isPaused || live.isPaused);
        if (previous && previous.battlefieldSessionId === battlefieldSessionId
            && previous.worldEvents === worldEvents && previous.simulationTimeMs === simulationTimeMs
            && previous.isPaused === isPaused) return previous;
        previous = { battlefieldSessionId, simulationTimeMs, worldEvents, isPaused };
        return previous;
    };
}

export function makeCivicAudioObserverProjection() {
    let previousVisual, previousCursor, previous = null;
    return (visual, cursor) => {
        if (!cursor || cursor.battlefieldSessionId !== visual?.battlefieldSessionId) return null;
        if (previousVisual === visual && previousCursor === cursor) return previous;
        previousVisual = visual;
        previousCursor = cursor;
        // Existing site and freight marker inputs remain on the visual snapshot. Only live civic
        // event visibility and its clock bypass visual coalescing.
        previous = { pixelSandboxEnabled: visual.pixelSandboxEnabled, worldSites: visual.worldSites,
            territories: visual.territories, battlefieldSummary: visual.battlefieldSummary,
            worldEvents: cursor.worldEvents, simulationTimeMs: cursor.simulationTimeMs };
        return previous;
    };
}
