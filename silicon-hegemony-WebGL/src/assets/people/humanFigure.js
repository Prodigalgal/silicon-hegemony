import { humanWardrobe } from './wardrobe.js';
import { createFigureParts } from './figureParts.js';
import { buildFigureAnatomy } from './figureAnatomy.js';
import { buildFaceAndHeadwear } from './faceAndHeadwear.js';
import { buildRoleKit } from './roleKits.js';
import { buildFigureProps } from './figureProps.js';

export function describeHumanFigure(role, era, costume = {}) {
    const look = { ...humanWardrobe(role, era), ...costume };
    const parts = createFigureParts();
    const arms = buildFigureAnatomy(parts, look);
    buildFaceAndHeadwear(parts, look);
    buildRoleKit(parts, look, arms);
    const heldProp = buildFigureProps(parts, look, arms);
    return { role, era, hat: look.hat, shoulders: look.halfShoulder * 2, stance: look.heavy ? 0.214 : 0.188,
        heavy: look.heavy, heldProp, layers: parts.layers };
}
