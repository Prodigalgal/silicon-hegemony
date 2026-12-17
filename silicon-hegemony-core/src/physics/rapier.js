import RAPIER from '@dimforge/rapier3d-deterministic-compat';

// One WASM instance for Core, render effects and test replays.
await RAPIER.init();

export const GRAVITY_METRES = 9.81;
export { RAPIER };
