import { describeHumanFigure } from './people/humanFigure.js';
import { bindFigure } from './rig/bindFigure.js';

// Adapter for both the built-in procedural factories and the live asset registry.
export function createHumanFigure(role, era, { costume, skeleton } = {}) {
    return bindFigure(describeHumanFigure(role, era, costume), skeleton);
}
