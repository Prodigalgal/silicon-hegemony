import * as THREE from 'three';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { AIRCRAFT_MOTION_PROFILES as AIR, SHIP_MOTION_PROFILES as SHIP } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';
import { SITE_MODEL_DIMENSIONS } from '@silicon-hegemony/core/game/sovereignty/siteDimensions.js';

const [airbaseWidth, airbaseHeight] = SITE_MODEL_DIMENSIONS['site.airbase'];

// Width (X), height above deck or ground (Y), and length (Z), in metres.
// Reference dimensions for the game's vehicle classes and scenery variants.
export const ASSET_METRE_DIMENSIONS = Object.freeze({
    'tactical_unit.infantry': [3.1, 1.7, 4],
    'tactical_unit.armor': [3.5, 2.7, 8.4],
    'tactical_unit.artillery': [3.2, 3.0, 7.7],
    'tactical_unit.support': [2.65, 3.1, 6.0],
    'tactical_unit.aircraft': AIR.fighter_aircraft.dimensions,
    'tactical_unit.carrier_fighter': AIR.carrier_fighter.dimensions,
    'tactical_unit.bomber': AIR.bomber_aircraft.dimensions,
    'tactical_unit.naval': SHIP.warship.dimensions,
    'tactical_unit.strategic_ship': SHIP.strategic_ship.dimensions,
    'tactical_unit.destroyer': SHIP.destroyer.dimensions,
    'tactical_unit.submarine': SHIP.submarine.dimensions,
    'tactical_unit.carrier': SHIP.carrier.dimensions,
    'tactical_unit.anti_submarine_ship': SHIP.anti_submarine_ship.dimensions,
    'tactical_unit.helicopter': AIR.helicopter.dimensions,
    'tactical_unit.mobile_missile_launcher': [3.05, 3.45, 9.4],
    'structure.capital_citadel': [30, 22, 30],
    'structure.fortification': [12, 4.3, 14],
    'structure.air_defense': [12, 7.2, 12],
    'structure.missile_silo': [10, 5, 10],
    'structure.military_factory': [25, 12, 20],
    'structure.civilian_factory': [20, 9, 16],
    'structure.supply_depot': [14, 6, 12],
    'structure.server_node': [16, 11, 14],
    'structure.airbase': [airbaseWidth, airbaseHeight, airbaseWidth * 0.5],
    'structure.naval_base': [22, 9, 23],
    'structure.urban_district': [16, 13.2, 15],
    'structure.rail_station': [12, 6, 8],
    'projectile.missile.tactical': [0.88, 0.88, 6.1],
    'projectile.missile.sam': [0.62, 0.62, 3.9],
    'projectile.arrow.wood': [0.07, 0.07, 0.77],
    'projectile.crossbow.bolt': [0.068, 0.068, 0.5],
    'projectile.javelin.spear': [0.075, 0.075, 1.9],
    'projectile.boulder.rock': [0.53, 0.42, 0.5],
    'projectile.rocket.at': [0.15, 0.15, 0.68],
    'projectile.railgun.slug': [0.062, 0.062, 0.34],
});

export function measureGeometryBundle(bundle, slots) {
    const bounds = new THREE.Box3();
    for (const slot of slots) {
        const geometry = bundle[slot];
        if (!geometry?.getAttribute('position')?.count) continue;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        bounds.union(geometry.boundingBox);
    }
    return bounds;
}

export function getMetricGeometryScale(bundle, assetId, slots, targetDimensions = ASSET_METRE_DIMENSIONS[assetId]) {
    if (!targetDimensions) return null;
    const bounds = measureGeometryBundle(bundle, slots);
    if (bounds.isEmpty()) return null;
    const size = bounds.getSize(new THREE.Vector3());
    const [width, height, length] = targetDimensions.map(metresToWorld);
    const scale = new THREE.Vector3(width / Math.max(1e-5, size.x), height / Math.max(1e-5, size.y), length / Math.max(1e-5, size.z));
    return { scale, groundOffset: -bounds.min.y * scale.y };
}
