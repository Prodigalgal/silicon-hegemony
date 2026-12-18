import { getRoadTroopProfile } from './roadTroopProfiles.js';
import { boxesOnBed } from './cartFreight.js';

// The bed, the handler and the drive model must agree about where the load is.
export function hasTransferCrate(handling) {
    return !!handling?.transfer && (handling.phase === 'lift' || handling.phase === 'carryCargo'
        || handling.phase === 'place' || (handling.phase === 'walkToCargo' && handling.transfer.pickup.support === 'ground'));
}

export function hasRoadFreight(convoy) {
    const { purpose, status, cargoHandling: handling } = convoy;
    if (purpose === 'supply' && !convoy.shipment && Number.isFinite(convoy.ammoPayload)) {
        return status !== 'pickup' && status !== 'loading' && status !== 'awaiting_payload' && convoy.ammoPayload > 0;
    }
    if (convoy.cartBoxes) return boxesOnBed(convoy) > 0;
    if (purpose === 'road_troops' || purpose === 'repair_recovery' || convoy.payloadDelivered
        || status === 'pickup' || status === 'returning' || status === 'awaiting_payload') return false;
    if (status === 'loading') return handling?.phase === 'complete';
    if (status !== 'unloading') return true;
    if (handling?.phase === 'complete') return false;
    if (!handling?.transfer) return handling?.phase !== 'carryCargo' && handling?.phase !== 'place';
    return !hasTransferCrate(handling);
}

// Normalised payload proxy. Inventory quantities are not absolute masses.
export function roadLoadFraction(convoy) {
    if (convoy.purpose === 'road_troops') {
        return Math.min(1, (convoy.carriedUnitIndices?.length ?? 0) / getRoadTroopProfile(convoy.eraIndex).seats);
    }
    if (convoy.purpose === 'repair_recovery') return convoy.status === 'enroute' && convoy.towSlack > 0 ? 1 : 0;
    if (!hasRoadFreight(convoy)) return 0;
    if (convoy.purpose === 'supply' && !convoy.shipment && Number.isFinite(convoy.ammoPayload)) {
        return Math.min(1, convoy.ammoPayload / 144);
    }
    const load = Math.max(0, Math.min(1, convoy.cargoScale ?? (convoy.cargoKind ? 1 : 0)));
    if (!convoy.cartBoxes) return load;
    const onBed = boxesOnBed(convoy);
    let loaded = 0, total = 0;
    for (const [index, box] of convoy.cartBoxes.entries()) {
        total += box.units;
        if (index < onBed) loaded += box.units;
    }
    return total ? load * loaded / total : 0;
}
