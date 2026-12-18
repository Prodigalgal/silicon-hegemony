import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H, metresToWorld } from '../../physicalScale.js';

// Use metric/world axes, not a fixed normalized-plane offset. The point must
// remain inside the same physical work radius checked at the rail head.
export function railCivicWorkPoint(rail, index, radius, isPassable) {
    const yaw = Number(rail.headYaw) || 0;
    const side = index % 2 === 0 ? 1 : -1;
    const spread = ((index % 7) - 3) * 0.14;
    const reach = 0.14 + radius + 0.24;
    const stand = Math.max(0, reach - metresToWorld(2));
    const middle = (yaw + side * Math.PI / 2) + spread;
    for (const offset of [0, -side * 0.55, side * 0.55, Math.PI, Math.PI / 2, -Math.PI / 2]) {
        const angle = middle + offset;
        const x = rail.headX + Math.sin(angle) * stand / W;
        const y = rail.headY + Math.cos(angle) * stand / H;
        if (x >= 0 && x <= 1 && y >= 0 && y <= 1 && isPassable(x, y)) return [x, y];
    }
    return [rail.headX, rail.headY];
}
