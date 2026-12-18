import { metresToWorld, SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../physicalScale.js';
import { ROAD_LOADING } from './roadLoadingLayout.js';
import { CARGO_HEIGHT_METRES } from './cargoTransferMotion.js';

export const CART_BOX_LIMIT = 6;
const UNITS_PER_BOX = 20;

// Split the existing waybill into handling units, not new inventory. Keep the
// original waybill authoritative for reservation, recovery and final credit.
export function packCart(c) {
    if (c.mode !== 'road' || c.eraIndex > 1 || !c.shipment?.cargo) return null;
    const cargo = Object.entries(c.shipment.cargo).filter(([, n]) => Number.isFinite(n) && n > 0);
    if (!cargo.length) return null;
    const total = cargo.reduce((sum, [, amount]) => sum + amount, 0);
    const capacity = Math.max(UNITS_PER_BOX, Math.ceil(total / CART_BOX_LIMIT));
    const boxes = [];
    for (const [kind, amount] of cargo) {
        let remaining = amount;
        while (remaining > 0) {
            let box = boxes.at(-1);
            if (!box || box.units >= capacity) {
                box = { units: 0, cargo: {} };
                boxes.push(box);
            }
            const n = Math.min(remaining, capacity - box.units);
            box.cargo[kind] = n;
            box.units += n;
            remaining -= n;
        }
    }
    return boxes;
}

// Two columns stacked bottom first. Keep each tier level with the previous
// box, inside the closed tailboard. Coordinates are in world units.
export function cartBoxSlot(index, scale) {
    return { x: metresToWorld(index % 2 ? 0.246 : -0.246),
        floor: ROAD_LOADING.cart.hingeY * scale + metresToWorld((index >> 1) * CARGO_HEIGHT_METRES),
        z: -0.452 * scale };
}

export function cartHandoff(points, index) {
    const { scale, accessYaw, vehicle: [cx, cy] } = points;
    const slot = cartBoxSlot(index, scale);
    // Leave room for the front edge of a level, chest-high crate when the
    // cart is pitched uphill and its upper tiers lean towards the handler.
    const z = -ROAD_LOADING.cart.rear * scale - metresToWorld(0.305);
    const sin = Math.sin(accessYaw), cos = Math.cos(accessYaw);
    return { ...points, slot, deck: [cx + (cos * slot.x + sin * z) / W, cy + (cos * z - sin * slot.x) / H] };
}

export function boxesOnBed(c) {
    const total = c.cartBoxes?.length ?? 0;
    if (!total || c.payloadDelivered || c.status === 'pickup' || c.status === 'returning' || c.status === 'awaiting_payload') return 0;
    const handling = c.cargoHandling?.operation === c.status ? c.cargoHandling : null;
    if (c.status === 'loading') return handling?.moved ?? 0;
    if (c.status !== 'unloading' || !handling) return total;
    const inHand = handling.phase === 'lift' || handling.phase === 'carryCargo' || handling.phase === 'place';
    return Math.max(0, total - handling.moved - Number(inHand));
}
