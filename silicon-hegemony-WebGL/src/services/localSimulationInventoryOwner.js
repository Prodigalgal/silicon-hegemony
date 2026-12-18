/**
 * A detached simulation step may replace the sandbox inventory envelope. A Redux
 * reducer can freeze it, and a commit can borrow it as its reference baseline.
 * Give the current Worker step a writable envelope in either case. Inventory
 * transactions already copy the changed settlement and its storage; sharing
 * untouched branches keeps fixed-step work and commit diffs small.
 */
export function ownLocalSimulationInventoryForStep(game, lastPublishedGame) {
    const inventoryRoot = game?.totalWarSandbox;
    if (!inventoryRoot) return game;
    const borrowed = inventoryRoot === lastPublishedGame?.totalWarSandbox;
    const copyInventoryRoot = borrowed || Object.isFrozen(inventoryRoot);
    if (!copyInventoryRoot && !Object.isFrozen(game)) return game;
    return {
        ...game,
        totalWarSandbox: copyInventoryRoot ? { ...inventoryRoot } : inventoryRoot,
    };
}
