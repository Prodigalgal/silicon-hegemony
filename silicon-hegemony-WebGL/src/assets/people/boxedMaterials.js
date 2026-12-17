import { RESOURCE_TYPES as R } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { mergeBoxSpecs } from '../voxelPrimitiveBuilder.js';

// Three visual courses per box. Sample the recipe by quantity, independent of
// the number of units in a logistics batch.
const standard = ['bricks', 'bricks', 'bricks'];
const layers = new WeakMap();
export function materialLayers(cargo) {
    if (!cargo) return standard;
    if (layers.has(cargo)) return layers.get(cargo);
    const kinds = Object.entries(cargo).filter(([, value]) => value > 0);
    if (!kinds.length) return standard;
    const total = kinds.reduce((sum, [, value]) => sum + value, 0);
    const result = [0, 1, 2].map(n => {
        let offset = (n + 0.5) * total / 3;
        const [key] = kinds.find(([, amount]) => (offset -= amount) < 0);
        if (key === R.WOOD) return 'boards';
        if (key === R.METAL) return 'bars';
        if (key === R.STONE) return 'stone';
        return 'bricks';
    });
    layers.set(cargo, result);
    return result;
}

export function buildMaterialLayer(kind) {
    const parts = [];
    if (kind === 'boards' || kind === 'bars') {
        const metal = kind === 'bars';
        for (let i = -2; i <= 2; i++) {
            const x = i * 0.043;
            parts.push({ x, y: 0, z: 0, w: 0.039, h: 0.054, d: 0.218,
                color: metal ? 0x667987 : i % 2 ? 0xb9743c : 0xe2a35a });
            parts.push({ x: x + 0.007, y: 0.027, z: -0.013, w: 0.004, h: 0.001, d: 0.167,
                color: metal ? 0xb3c9d4 : 0x935737 });
        }
    } else {
        for (const x of [-0.055, 0.055]) for (let i = -1; i <= 1; i++) {
            const light = (x > 0) === (i === 0);
            parts.push({ x, y: 0, z: i * 0.073, w: 0.106, h: 0.056, d: 0.069,
                color: kind === 'stone' ? (light ? 0xd0c9ae : 0xaca893) : (light ? 0xd6824c : 0xb35634) });
        }
    }
    return mergeBoxSpecs(parts, true);
}
