import { METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { BATTLEFIELD_ROLES as R } from '../battlefieldCatalog.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';

// Metres from the centre of the full team. Both crew enter from the rear,
// on separate sides of the step and clear of the wheels.
function deck(era, stance, floor, fore) {
    const dimensions = getGroundUnitDimensions(R.CHARIOT, era);
    const rear = -dimensions.length * METRES_PER_WORLD_UNIT / 2;
    const approach = -dimensions.radius * METRES_PER_WORLD_UNIT - 0.46;
    return Object.freeze({ rear, approach, stance, floor, fore, rail: fore + 0.39, step: rear + 0.13,
        stepHeight: floor / 2, stowSeconds: 0.75, duration: 2.28 + era * 0.16,
        descentSeconds: 2.55 + era * 0.16, recoverGearSeconds: 0.84 });
}

export const CHARIOT_DECKS = Object.freeze([deck(0, 0.31, 0.70, -1.14), deck(1, 0.36, 0.73, -1.25)]);
export const DECK_EXIT = Object.freeze({ side: 1.14, back: 0.25, pivot: 0.64 });

export function exitTurn(seat, fraction) {
    return (seat ? 1 : -1) * Math.atan2(DECK_EXIT.side, -DECK_EXIT.back) * ease(fraction);
}

export function chariotDeck(crew) {
    return crew?.role === R.CHARIOT && crew.openPlatform ? CHARIOT_DECKS[crew.era] : null;
}

const ease = v => v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v);

export function deckClimb(deck, seat, t) {
    const { approach, step, stepHeight, floor, fore } = deck;
    const atStep = ease((t - 0.03) / 0.49), onboard = ease((t - 0.49) / 0.48);
    const height = stepHeight * ease((t - 0.407) / 0.211) + (floor - stepHeight) * ease((t - 0.684) / 0.258);
    return { x: seat ? deck.stance : -deck.stance, z: approach + (step - approach) * atStep + (fore - step) * onboard,
        height, lean: 0.22 * Math.sin(t * Math.PI), settle: ease((t - 0.70) / 0.30) };
}
