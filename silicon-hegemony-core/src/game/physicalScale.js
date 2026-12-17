// Tactical plane positions stay normalized for map generation and saved games.
// One world unit measures 16 metres for physical objects in the sandtable.
export const METRES_PER_WORLD_UNIT = 16;
export const WORLD_UNITS_PER_METRE = 1 / METRES_PER_WORLD_UNIT;
export const LEGACY_SANDTABLE_WORLD_W = 168;
export const LEGACY_SANDTABLE_WORLD_H = 105;
export const SANDTABLE_WORLD_W = 224;
export const SANDTABLE_WORLD_H = 140;

export function metresToWorld(metres) {
    return metres * WORLD_UNITS_PER_METRE;
}
