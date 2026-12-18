import { buildBundle } from './siteGeometryParts.js';

const WOOD = 0x775132;
const STONE = 0x867e72;
const STEEL = 0x505d61;
const DARK = 0x273339;

const box = (x, y, z, w, h, d, color, rotation = {}) => ({ type: 'box', x, y, z, w, h, d, color, ...rotation });
const cylinder = (x, y, z, r, h, color, rotation = {}) => ({ type: 'cyl', x, y, z, rt: r, rb: r, h, seg: 12, color, ...rotation });

function timberYard(kind) {
    const mill = kind === 'sawmill';
    return [
        box(-0.19, 0.30, -0.10, 0.44, 0.52, 0.36, WOOD),
        box(-0.19, 0.80, -0.10, 0.50, 0.40, 0.44, mill ? 0x626057 : 0x947347),
        box(-0.15, 0.27, 0.085, 0.16, 0.42, 0.018, 0x3b2c22),
        ...[0.08, 0.19, 0.30].map((z) => cylinder(0.24, 0.115, z, 0.052, 0.39, WOOD, { rz: Math.PI / 2 })),
        cylinder(0.23, 0.198, 0.186, 0.052, 0.37, 0x925d34, { rz: Math.PI / 2 }),
        ...(mill ? [box(0.15, 0.27, -0.16, 0.46, 0.09, 0.13, STEEL), cylinder(0.24, 0.36, -0.16, 0.10, 0.028, DARK, { rx: Math.PI / 2 })] : []),
    ];
}

function mineYard(kind) {
    const coal = kind === 'coal_mine';
    const quarry = kind === 'quarry';
    const mineral = coal ? 0x333134 : quarry ? 0xb4a68f : 0x8d6249;
    return [
        box(-0.26, 0.27, -0.04, 0.36, 0.44, 0.43, STONE),
        box(-0.26, 0.77, -0.10, 0.22, 0.46, 0.25, quarry ? mineral : STEEL),
        box(-0.26, 0.25, 0.179, 0.19, 0.37, 0.021, DARK),
        box(0.05, 0.31, -0.15, 0.49, 0.046, 0.12, STEEL, { rz: -0.25 }),
        ...[0.12, 0.24, 0.36].map((x, index) => box(x, 0.15, 0.16, 0.09, 0.14 + index * 0.035, 0.16, mineral, { ry: index * 0.25 })),
    ];
}

function oilYard(refinery) {
    return [
        box(-0.18, 0.28, -0.05, 0.24, 0.43, 0.26, STEEL),
        ...(refinery ? [
            cylinder(-0.22, 0.52, -0.17, 0.091, 0.96, STEEL),
            cylinder(0.02, 0.42, -0.16, 0.074, 0.76, 0x9fa9a4),
            cylinder(0.29, 0.32, 0.10, 0.142, 0.54, 0x9b9d93),
            cylinder(0.12, 0.42, -0.16, 0.035, 0.36, 0xbd8752, { rz: Math.PI / 2 }),
        ] : [
            box(-0.08, 0.69, -0.07, 0.066, 0.60, 0.09, DARK),
            box(0.09, 0.74, -0.07, 0.62, 0.12, 0.10, STEEL, { rz: -0.22 }),
            box(0.37, 0.69, -0.07, 0.096, 0.27, 0.14, 0xb27947),
            cylinder(0.29, 0.24, 0.19, 0.10, 0.37, STEEL),
        ]),
    ];
}

function civicPowerPlant() {
    return [
        box(-0.04, 0.30, -0.04, 0.62, 0.51, 0.43, 0x818784),
        box(-0.04, 0.58, -0.04, 0.65, 0.07, 0.46, STEEL),
        box(-0.06, 0.24, 0.184, 0.24, 0.30, 0.024, DARK),
        cylinder(-0.31, 0.49, -0.12, 0.08, 0.86, 0x917b6d),
        cylinder(-0.31, 0.93, -0.12, 0.084, 0.05, DARK),
        cylinder(0.22, 0.36, -0.17, 0.065, 0.62, 0x917b6d),
        box(0.32, 0.15, 0.12, 0.23, 0.22, 0.29, 0x59615d),
        box(0.34, 0.15, 0.25, 0.14, 0.09, 0.024, 0xcfb164),
    ];
}

function kiln(kind) {
    const smelter = kind === 'smelter';
    const masonry = smelter ? 0x6e5147 : 0xa96b47;
    return [
        cylinder(-0.19, 0.32, 0.03, 0.25, 0.53, masonry),
        cylinder(-0.19, 0.66, -0.05, 0.11, 0.68, masonry),
        cylinder(-0.19, 0.97, -0.05, 0.125, 0.06, DARK),
        box(-0.19, 0.23, 0.274, 0.22, 0.21, 0.036, DARK),
        ...[0.08, 0.20, 0.32].map((x) => box(x, 0.10, 0.12, 0.10, 0.10, 0.32, smelter ? STEEL : STONE)),
    ];
}

const FACTORIES = {
    machine_works: [0x6d775f, 0.47], artillery_factory: [0x7c6456, 0.49], tank_factory: [0x626c54, 0.68],
    vehicle_factory: [0x867956, 0.45], shipyard: [0x567072, 0.58],
    aircraft_factory: [0x6f7e84, 0.70], missile_factory: [0x686477, 0.52],
};

function civicRailHall() {
    return [
        // Two actual openings, a skylit sawtooth roof and apron rails make
        // this silhouette distinct from the ordinary workshop.
        box(0, 0.36, -0.29, 0.88, 0.63, 0.08, 0x845c4d),
        box(0, 0.72, -0.095, 0.94, 0.055, 0.47, STEEL),
        ...[-0.42, 0, 0.42].map(x => box(x, 0.36, 0.14, 0.073, 0.66, 0.06, 0xa46951)),
        ...[-0.21, 0.21].flatMap(x => [
            box(x, 0.575, 0.14, 0.36, 0.081, 0.08, 0xad7a60),
            box(x, 0.786, -0.14, 0.38, 0.10, 0.15, 0x93b6ba, { rx: -0.30 }),
            ...[-0.064, 0.064].map(dx => box(x + dx, 0.068, 0.11, 0.016, 0.024, 0.48, STEEL)),
        ]),
        ...[-0.06, 0.035, 0.13, 0.225, 0.32].map(z => box(0, 0.058, z, 0.62, 0.023, 0.041, WOOD)),
        box(-0.39, 0.20, -0.10, 0.067, 0.25, 0.33, STEEL),
        box(0.39, 0.20, -0.10, 0.067, 0.25, 0.33, STEEL),
    ];
}

function workshop(kind) {
    const [wall, bay] = FACTORIES[kind];
    return [
        box(0, 0.37, -0.08, 0.87, 0.65, 0.49, wall),
        box(0, 0.73, -0.08, 0.92, 0.09, 0.52, STEEL),
        box(-0.29, 0.89, -0.14, 0.132, 0.22, 0.15, DARK),
        box(0.035, 0.32, 0.174, bay, 0.51, 0.027, DARK),
        ...[0.20, 0.32, 0.44].map((y) => box(0.035, y, 0.19, bay * 0.96, 0.016, 0.017, STEEL)),
        box(-0.32, 0.075, 0.27, 0.14, 0.05, 0.11, 0xbd9d58),
        box(0.34, 0.083, 0.23, 0.20, 0.065, 0.105, 0x62686b),
    ];
}

export function createIndustrySiteBundle(kind) {
    let equipment;
    if (kind === 'forestry_camp' || kind === 'sawmill') equipment = timberYard(kind);
    else if (kind === 'ore_mine' || kind === 'coal_mine' || kind === 'quarry') equipment = mineYard(kind);
    else if (kind === 'oil_well' || kind === 'refinery') equipment = oilYard(kind === 'refinery');
    else if (kind === 'power_plant') equipment = civicPowerPlant();
    else if (kind === 'smelter' || kind === 'masonry_kiln') equipment = kiln(kind);
    else if (kind === 'rail_works') equipment = civicRailHall();
    else equipment = workshop(kind);
    return buildBundle({
        natural: [box(0, 0.028, 0, 1, 0.056, 0.72, 0x806f5a), ...equipment],
        accent: [box(0.34, 0.14, 0.31, 0.12, 0.076, 0.028)],
    });
}
